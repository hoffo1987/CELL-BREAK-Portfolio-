import * as THREE from 'three/webgpu';
import type { WorldTarget } from '../../../engine/worlds/types';
import { FLOOR, SHAPE } from '../page';
import { fist } from './limbs';
import type { Backstage, SetFrame, StageSet, Touch } from './set';

/**
 * Il colpo: un pugno a blocchi che arriva da dentro la pagina e la crepa. Quarantotto linee dai bordi dello schermo,
 * un attimo di fermo immagine in cui restano solo bianco, nero e colore. Chi colpisce la carta si prende la risposta.
 */
/** Quando parte il primo pugno, quanto ci mette ad arrivare e quanto dura il fermo: secondi. */
const FIRST = 0.42;
const FLIGHT = 0.1;
const HOLD = 0.17;
/** Distanza della faccia del pugno dalla camera: ritratto, a segno, fermo in guardia. */
const DEPTH = { back: 6.2, hit: 1.75, guard: 2.9 };
/** Raggio del buco che apre nella carta, in unità mondo alla distanza della guardia: poco più del pugno. */
const HOLE = 0.72;

export class Punch implements StageSet {
  readonly group = new THREE.Group();
  private readonly arm: THREE.Mesh;
  /** Secondi dall'inizio del pugno in corso, -1 se il braccio è fermo in guardia. */
  private clock = -1;
  private depth = DEPTH.back;
  private hasLanded = true;
  private isFirst = true;
  private power = 1;
  private cue: string | null = null;
  /** Dove va a segno, in coordinate della tavola. */
  private u = 0.4;
  private v = 0.42;
  private readonly front = new THREE.Vector3();
  private readonly shoulder = new THREE.Vector3();
  private readonly ray = new THREE.Vector3();
  private readonly reach = new THREE.Sphere();

  constructor(
    private readonly back: Backstage,
    /** Il pugno ha sfondato la carta: buco largo `hollow` altezze di pagina, crepa, scossa, parola. */
    private readonly land: (u: number, v: number, power: number, isKept: boolean, hollow: number) => void,
  ) {
    this.arm = fist().mesh(back.inks.props);
    // Viene avanti a tutto, anche alle linee: come la fiala, esce dalla sua vignetta.
    this.arm.userData.front = -99;
    this.group.add(this.arm);
  }

  open({ isCalm, isAgain }: SetFrame): void {
    this.cue = null;
    const isStill = isCalm || isAgain;
    this.clock = isStill ? -1 : -FIRST;
    this.hasLanded = isStill;
    this.depth = isStill ? DEPTH.guard : DEPTH.back;
    // La pagina è tornata giù con la sua crepa: il pugno è già in guardia dove aveva colpito.
    if (isAgain) return;
    this.u = 0.36;
    this.v = 0.43;
    this.power = 1;
    this.isFirst = true;
    if (isCalm) this.arrive();
  }

  close(): void {
    this.clock = -1;
    this.back.press.rays.value = 0;
    this.back.press.freeze.value = 0;
  }

  /** Chi legge ha colpito la carta: il pugno risponde nello stesso punto. */
  answer(u: number, v: number, power: number): void {
    this.u = u;
    this.v = v;
    this.power = power;
    this.isFirst = false;
    this.clock = 0;
    this.hasLanded = false;
  }

  private arrive(): void {
    const { fov } = this.back.camera;
    this.land(this.u, this.v, this.power, this.isFirst, (HOLE * this.size) / (2 * DEPTH.guard * Math.tan((fov * Math.PI) / 360)));
  }

  /** Quanto la tavola è più piccola di quella per cui è misurato il pugno: sul telefono sta più lontano, o la riempirebbe da solo. */
  private get size(): number {
    const { w, h } = this.back.layout.area;
    return Math.min(1, h / FLOOR, w / (FLOOR * SHAPE));
  }

  /** Sta partendo: non è ancora arrivato sulla carta. */
  get isComing(): boolean {
    return !this.hasLanded;
  }

  step({ dt, isCalm, since, cue }: SetFrame): void {
    const { rays, freeze } = this.back.press;
    if (cue !== this.cue) {
      this.cue = cue;
      // Indicando la vita parte il colpo più forte che c'è: la barra della scheda scende fin dove può, e non oltre.
      if (cue === 'vita') this.answer(0.4, 0.42, 1);
    }
    if (this.clock !== -1 || !this.hasLanded) {
      this.clock += dt;
      const t = this.clock / FLIGHT;
      if (t >= 1 && !this.hasLanded) {
        this.hasLanded = true;
        this.arrive();
      }
      const after = this.clock - FLIGHT - HOLD * this.power;
      if (t < 0) this.depth = DEPTH.back;
      else if (t < 1) this.depth = THREE.MathUtils.lerp(this.isFirst ? DEPTH.back : DEPTH.guard + 1.2, DEPTH.hit, t * t);
      else if (after > 0) this.depth = THREE.MathUtils.lerp(DEPTH.hit, DEPTH.guard, 1 - Math.exp(-after * 7));
      freeze.value = t >= 1 && after < 0 && !isCalm ? 1 : 0;
      if (after > 1) this.clock = -1;
    }
    // Col movimento ridotto il pugno non si butta addosso a chi legge: restano la crepa, la parola e la vita tolta.
    if (isCalm) this.depth = DEPTH.guard;
    const isIn = this.hasLanded && this.clock >= 0;
    const goal = isIn || cue === 'linee' ? 1 : this.clock === -1 && this.hasLanded ? 0.62 : 0;
    rays.value = isCalm ? 0.62 : THREE.MathUtils.damp(rays.value, goal, isIn ? 40 : 3.2, dt);
    this.pose(isCalm ? 0 : since);
  }

  /** Il braccio esce dal fondo in basso a sinistra e la sua faccia copre il punto da colpire. */
  private pose(time: number): void {
    const { camera, layout } = this.back;
    const { x, y, w, h } = layout.area;
    const { size } = this;
    const sway = this.clock === -1 ? 1 : 0;
    // Il polso sta più in basso delle nocche: così è il pugno intero a stare in mezzo al buco.
    const px = (x + (this.u + Math.sin(time * 1.3) * 0.006 * sway) * w + 0.045 * size) / camera.aspect;
    const py = y + ((this.v + Math.cos(time * 1.7) * 0.006 * sway) / FLOOR) * h - 0.04 * size;
    const through = (nx: number, ny: number, far: number, into: THREE.Vector3): void => {
      this.ray.set(nx * 2 - 1, 1 - ny * 2, 0.5).unproject(camera).sub(camera.position).normalize();
      into.copy(camera.position).addScaledVector(this.ray, far);
    };
    through(px, py, this.depth / size, this.front);
    through(px * 0.55 - 0.02, py * 0.35 + 0.72, 9.5 / size, this.shoulder);
    this.group.position.copy(this.front);
    this.group.up.copy(camera.up).applyQuaternion(camera.quaternion);
    this.group.lookAt(this.front.multiplyScalar(2).sub(this.shoulder));
    this.group.rotateZ(0.16);
  }

  over({ ray }: Touch): WorldTarget | null {
    return ray.ray.intersectsSphere(this.reach.set(this.group.position, 0.62)) ? { id: 'pugno', label: 'Fai partire il pugno', kind: 'press' } : null;
  }

  dispose(): void {
    this.arm.geometry.dispose();
  }
}
