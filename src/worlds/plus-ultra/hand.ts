import * as THREE from 'three/webgpu';
import type { WorldHand, WorldTarget } from '../../engine/worlds/types';
import type { Atlas } from './atlas';
import type { Layout } from './layout';
import { FLOOR } from './page';
import type { Paper } from './paper';
import type { StageSet, Touch } from './sets/set';

/** Quanto si tiene premuto prima che la carta cominci a caricarsi, e quanto ci mette a essere carica: secondi. */
const HOLD = { wait: 0.2, full: 1.05 };
/** Di quanto si deve spostare la mano, in altezze di schermo, perché sia un voltare pagina e non un colpo. */
const PULL = 0.045;
/** Il foglio è più leggero della mano: mezza tavola di strada lo gira tutto. */
const REACH = 2;
/** Dopo tanti colpi si è capito, e la scritta accanto al cursore se ne va. */
const LESSONS = 2;

export interface HandHost {
  /** I pezzi di scena della pagina: il primo che risponde ha la mano. */
  readonly sets: readonly StageSet[];
  /** Falso quando la mano ha altro da fare: oggetto smontato, scoppio in corso. */
  readonly isFree: boolean;
  /** La fiala non esce dalla sua vignetta: nelle altre è nascosta, e non la si può toccare. */
  readonly isTight: boolean;
  /** Colpo in un punto della pagina. `power` 0-1. */
  strike(x: number, y: number, power: number, touch: Touch): void;
  /** Comincia a voltare verso la pagina dopo (1) o prima (-1). Falso se non ce n'è. */
  pull(step: 1 | -1): boolean;
  /** L'angolo del foglio, in coordinate di pagina. */
  follow(x: number, y: number): void;
  /** La mano lascia il foglio: `isDone` = la pagina gira, altrimenti torna giù. */
  letGo(isDone: boolean): void;
}

/**
 * La mano sulla carta: un tocco la colpisce, tenendo premuto si carica, tirando di lato si volta pagina,
 * toccando una vignetta piccola la si tira fuori dalla fila. Le cose vive della tavola vengono prima.
 */
export class PaperHand implements WorldHand {
  /** Quanto è carico il colpo, 0-1. */
  charge = 0;
  private mode: 'niente' | 'pezzo' | 'carta' | 'foglio' = 'niente';
  private held = 0;
  private lessons = 0;
  private panel = -1;
  private taken: StageSet | null = null;
  private grabbed = -1;
  private step: 1 | -1 = 1;
  /** Dove la mano è scesa e dove sta, in coordinate di pagina. */
  private readonly start = new THREE.Vector2();
  private readonly now = new THREE.Vector2();
  private speed = 0;
  private readonly point = new THREE.Vector3();
  private readonly touch: Touch = { ray: null as unknown as THREE.Raycaster, u: 0, v: 0, panel: -1, inner: new THREE.Raycaster() };
  /** Secondi da quando la mano ha lasciato la pagina: chi cambia colore parte da lì. */
  quiet = 9;

  constructor(
    private readonly host: HandHost,
    private readonly layout: Layout,
    private readonly atlas: Atlas,
    private readonly paper: Paper['values'],
    private readonly camera: THREE.PerspectiveCamera,
  ) {}

  /** Il punto della pagina sotto la mano. */
  get at(): THREE.Vector2 {
    return this.now;
  }

  /** `panel` si dà mentre si trascina: vale la camera della vignetta da cui si è partiti, anche fuori dai suoi bordi. */
  private locate(ray: THREE.Raycaster, panel?: number): Touch {
    const { point, camera, touch, now, layout } = this;
    point.copy(ray.ray.origin).add(ray.ray.direction).project(camera);
    now.set((point.x * 0.5 + 0.5) * camera.aspect, 0.5 - point.y * 0.5);
    const { x, y, w, h } = layout.area;
    touch.ray = ray;
    touch.u = (now.x - x) / w;
    touch.v = ((now.y - y) / h) * FLOOR;
    touch.panel = panel ?? layout.at(now.x, now.y);
    if (touch.panel >= 0) this.atlas.through(touch.panel, now.x, now.y, touch.inner);
    return touch;
  }

  /** Sta trascinando un pezzo di scena. */
  get isBusy(): boolean {
    return this.mode === 'pezzo';
  }

  private get isOnSheet(): boolean {
    const { x, z, w } = this.paper.leaf.value;
    return this.now.x > x && this.now.x < z && this.now.y < w;
  }

  /** La vignetta piccola sotto la mano: quelle con una camera loro si possono ingrandire. */
  private small(): number {
    const { panel } = this.touch;
    return panel > 0 && this.layout.panels[panel]!.view ? panel : -1;
  }

  /** Qualcosa nasconde la fiala in quel punto. Ciò che si vede davanti è ciò che si tocca. */
  covers(ray: THREE.Raycaster): boolean {
    if (!this.host.isFree) return false;
    const touch = this.locate(ray);
    if (this.layout.raised >= 0 ? touch.panel === this.layout.raised : this.host.isTight && touch.panel !== 0) return true;
    for (const set of this.host.sets) if (set.covers?.(touch)) return true;
    return false;
  }

  over(ray: THREE.Raycaster): WorldTarget | null {
    if (!this.host.isFree) return null;
    const touch = this.locate(ray);
    if (!this.isOnSheet) return null;
    for (const set of this.host.sets) {
      const target = set.over?.(touch);
      if (target) return target;
    }
    if (this.small() >= 0) return { id: 'vignetta', label: this.layout.raised >= 0 ? 'Rimetti a posto la vignetta' : 'Ingrandisci la vignetta', kind: 'press' };
    return this.lessons < LESSONS ? { id: 'carta', label: 'Colpisci la carta', kind: 'press' } : null;
  }

  down(ray: THREE.Raycaster): boolean {
    if (!this.host.isFree) return false;
    const touch = this.locate(ray);
    if (!this.isOnSheet) return false;
    this.start.copy(this.now);
    this.held = 0;
    this.speed = 0;
    this.quiet = 0;
    this.panel = this.small();
    this.taken = null;
    for (const set of this.host.sets) this.taken ??= set.grab?.(touch) ? set : null;
    // Chi non si trascina vuole solo il tocco: tenendo premuto o tirando di lato, lì sotto c'è ancora la carta.
    this.mode = this.taken?.drag ? 'pezzo' : 'carta';
    this.grabbed = touch.panel;
    return true;
  }

  move(ray: THREE.Raycaster, dx: number, dy: number): void {
    const touch = this.locate(ray, this.mode === 'pezzo' ? this.grabbed : undefined);
    this.speed = this.speed * 0.7 + dx * 0.3;
    if (this.mode === 'pezzo') {
      this.taken?.drag?.(dx, dy, touch);
      return;
    }
    const [px, py] = [this.now.x - this.start.x, this.now.y - this.start.y];
    if (this.mode === 'carta' && this.charge < 0.3 && Math.abs(px) > PULL && Math.abs(px) > Math.abs(py) * 1.3) {
      this.step = px < 0 ? 1 : -1;
      this.charge = 0;
      this.mode = this.host.pull(this.step) ? 'foglio' : 'niente';
    }
    if (this.mode === 'foglio') this.pose();
  }

  private pose(): void {
    const { x: left, z: right, w: bottom } = this.paper.leaf.value;
    const from = this.step === 1 ? right : left * 2 - right;
    const [dx, dy] = [this.now.x - this.start.x, this.now.y - this.start.y];
    const x = Math.min(right - 0.001, Math.max(left * 2 - right, from + dx * REACH));
    this.host.follow(x, Math.min(bottom, bottom + dy - Math.min(0.2, Math.abs(dx) * 0.4)));
  }

  up(ray: THREE.Raycaster, isTap: boolean): void {
    this.locate(ray);
    const { mode } = this;
    this.mode = 'niente';
    if (mode === 'pezzo') this.taken?.drop?.(isTap);
    else if (mode === 'foglio') {
      const { x: left, z: right } = this.paper.leaf.value;
      const share = ((this.start.x - this.now.x) * this.step * REACH) / ((right - left) * 2);
      const isFlung = this.speed * this.step < -0.006;
      this.host.letGo(isFlung || share > 0.36);
    } else if (mode === 'carta') {
      const power = this.charge;
      this.charge = 0;
      if (isTap && power < 0.05 && this.taken) this.taken.drop?.(true);
      else if (isTap && power < 0.05 && this.panel >= 0) this.layout.raise(this.layout.raised === this.panel ? -1 : this.panel);
      else if (isTap || power > 0.05) {
        this.lessons += 1;
        this.host.strike(this.now.x, this.now.y, power < 0.05 ? 0.34 : 0.42 + power * 0.58, this.touch);
      }
    }
  }

  /** Il browser si è ripreso il dito: il gesto non vale, e il foglio torna giù. */
  cancel(): void {
    const { mode } = this;
    this.mode = 'niente';
    this.charge = 0;
    if (mode === 'foglio') this.host.letGo(false);
    else if (mode === 'pezzo') this.taken?.drop?.(false);
  }

  /** La pagina è cambiata sotto la mano: il gesto a metà non vale più. */
  release(): void {
    if (this.mode === 'carta' || this.mode === 'pezzo') this.mode = 'niente';
    this.charge = 0;
  }

  update(dt: number): void {
    const { grip } = this.paper;
    if (this.mode === 'niente') this.quiet += dt;
    if (this.mode === 'carta') {
      this.held += dt;
      this.charge = THREE.MathUtils.clamp((this.held - HOLD.wait) / HOLD.full, 0, 1);
    }
    // Lasciando, le linee si ritirano in un attimo invece di sparire.
    const shown = this.charge > grip.value.z ? this.charge : Math.max(this.charge, grip.value.z - dt * 9);
    if (this.charge > 0) grip.value.set(this.now.x, this.now.y, shown, 0);
    else grip.value.z = shown;
  }
}
