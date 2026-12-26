import * as THREE from 'three/webgpu';
import { extrude } from '../../../engine/artifacts/kit';
import { Spring } from '../../../engine/physics';
import type { WorldTarget } from '../../../engine/worlds/types';
import { ICON_OF_POWER, ICONS } from '../icons';
import { DEAL_AT, PAGES, thirds } from '../pages';
import { POWERS, SLANT } from '../powers';
import { Block } from '../solids';
import { fingers, KNUCKLES, palm } from './limbs';
import type { Ring } from './ring';
import { type Backstage, LAYER, type SetFrame, type StageSet, type Touch } from './set';

/**
 * Il patto: tre vignette alte, una per scheda della schermata vera. A sinistra si ritenta (il rullo), in mezzo si sceglie fra
 * tre poteri, a destra il proprio finisce in una fiala e passa di mano. Quella che si guarda si allarga e le altre si stringono.
 */
const STEP = 1.42;
const SWING = { stiffness: 190, damping: 15 };
/** Le parole della scheda che chiamano una vignetta, nell'ordine in cui stanno sulla pagina. */
const CUES = ['ritenta', 'scegli', 'passa'] as const;
/** La vignetta di ogni scelta: la grande, con la fiala vera, è l'ultima. */
const PANEL_OF = [1, 2, 0] as const;
/** Quanto è grande una mano: abbastanza da chiudersi sul selettore, che è il pezzo più largo. */
const HAND = 1.08;

const CUTS = [thirds(0.56, 0.78), thirds(0.25, 0.71), thirds(0.25, 0.5)] as const;

/** Una mano sulla fiala: il braccio e, a parte, le dita che si aprono. */
interface Hand {
  arm: THREE.Group;
  curl: THREE.Mesh;
}

export class Deal implements StageSet {
  readonly group = new THREE.Group();
  /** Una scheda per potere; ne sono in tavola solo tre, quelle che la fiala non ha. */
  private readonly cards: { mesh: THREE.Mesh; out: Spring; seat: number }[];
  /** Le due mani seguono la fiala: chi la gira gira anche loro. */
  private readonly hands = new THREE.Group();
  /** Dentro, l'asse della fiala: l'oggetto pende di dodici gradi e dondola, e le mani che lo stringono con lui. */
  private readonly grip = new THREE.Group();
  private readonly body: THREE.Object3D;
  private readonly giver: Hand;
  private readonly taker: Hand;
  private readonly reach = new Spring({ stiffness: 70, damping: 13 });
  /** Lo spavento di un colpo sulla carta: le schede sbandano, le mani stringono. */
  private readonly fright = new Spring({ stiffness: 240, damping: 9 });
  private chosen = -1;
  private hovered = -1;
  /** Secondi dall'ultima volta che il cursore era sulla pagina: `over` non avvisa quando se ne va. */
  private sinceOver = 9;
  private open3 = -1;
  private tapped = -1;
  private lastCue: string | null = null;

  constructor(
    private readonly back: Backstage,
    private readonly ring: Ring,
  ) {
    const { props } = back.inks;
    const outline = (w: number, h: number): [number, number][] => {
      const lean = (h / 2) * SLANT;
      return [[-w / 2 - lean, -h / 2], [w / 2 - lean, -h / 2], [w / 2 + lean, h / 2], [-w / 2 + lean, h / 2]];
    };
    this.cards = POWERS.map((_, i) => {
      const tag = i + 1;
      const mesh = new Block()
        .add(extrude(outline(2.05, 1.2), 0.16, 0.02), 'rubber')
        .add(extrude(outline(1.9, 1.07), 0.03, 0), 'chalk', { at: [0, 0, 0.09], tag })
        .addIcon(ICONS[ICON_OF_POWER[i]!]!, 'rubber', 'chalk', 0.4, { at: [0.14, 0, 0.11], tag })
        .add(extrude(outline(0.16, 1.07), 0.04, 0), 'accent', { at: [-0.78, 0, 0.1] })
        .mesh(props);
      mesh.layers.mask = LAYER.props;
      mesh.position.x = DEAL_AT;
      return { mesh, out: new Spring(SWING), seat: 0 };
    });
    // Una mano porge la fiala dal basso, l'altra, la stessa capovolta, scende a prenderla.
    const hand = (turn: number): Hand => {
      const arm = new THREE.Group();
      const curl = fingers().mesh(props);
      curl.position.set(...KNUCKLES);
      const rest = palm().mesh(props);
      arm.add(rest, curl);
      for (const mesh of [rest, curl]) mesh.userData.bright = 0.25;
      arm.rotation.z = turn;
      arm.scale.setScalar(HAND);
      this.grip.add(arm);
      return { arm, curl };
    };
    this.body = back.rig.root.getObjectByName('selettore-dado')!.parent!;
    this.hands.add(this.grip);
    this.giver = hand(0);
    this.taker = hand(Math.PI);
    this.group.add(...this.cards.map(({ mesh }) => mesh), this.hands);
  }

  open({ state }: SetFrame): void {
    this.chosen = -1;
    this.hovered = -1;
    this.open3 = -1;
    this.tapped = -1;
    this.lastCue = null;
    this.back.signal('--pu-open', -1);
    this.reach.snap(0);
    this.fright.snap(0);
    let seat = 0;
    this.cards.forEach((card, i) => {
      card.mesh.visible = i !== state.power;
      card.mesh.userData.lit = 0;
      card.out.snap(0);
      if (card.mesh.visible) card.seat = seat++;
    });
  }

  close(): void {
    this.chosen = -1;
  }

  private choose(card: number): void {
    this.chosen = card;
    for (const [i, { mesh }] of this.cards.entries()) mesh.userData.lit = i === card ? card + 1 : 0;
    this.back.rig.onControl(`potere:${card}`, 'down');
    this.back.emit({ type: 'sfx', id: 'ui_confirm', gain: 0.6 });
  }

  step({ dt, since, cue, isCalm, onTwos, tick12 }: SetFrame): void {
    if (cue !== this.lastCue) {
      this.lastCue = cue;
      if (cue !== null) this.tapped = -1;
      if (cue === 'ritenta') this.ring.spin(9);
    }
    this.sinceOver += dt;
    if (this.sinceOver > 0.5) this.hovered = -1;
    const asked = this.tapped >= 0 ? this.tapped : CUES.indexOf(cue as (typeof CUES)[number]);
    if (asked !== this.open3) {
      this.open3 = asked;
      this.back.layout.morph(asked < 0 ? PAGES.patto.panels : CUTS[asked]!);
      this.back.signal('--pu-open', asked);
    }
    const shock = this.fright.step(dt);
    this.cards.forEach(({ mesh, out, seat }, i) => {
      out.target = i === this.chosen ? 1 : i === this.hovered ? 0.55 : 0;
      if (isCalm) out.snap(out.target);
      const t = out.step(dt);
      const drift = isCalm ? 0 : Math.sin(since * 0.9 + seat * 2.1) * 0.05;
      const sway = shock * (seat % 2 === 0 ? 0.3 : -0.3);
      mesh.position.set(DEAL_AT + (seat - 1) * -0.16, (1 - seat) * STEP + drift, t * 1.25);
      if (onTwos || isCalm) mesh.rotation.set(-0.1, 0.24 - t * 0.24 + sway, ((tick12 >> 2) % 2 === 0 ? 0.008 : -0.008) * (isCalm ? 0 : 1) + sway * 0.5);
    });
    // La fiala passa di mano: chi la prende arriva al tappo e chiude le dita, poi chi la porgeva le apre e si ritira.
    this.reach.target = this.open3 === 2 ? 1 : 0;
    if (isCalm) this.reach.snap(this.reach.target);
    const t = this.reach.step(dt);
    const come = THREE.MathUtils.smoothstep(t, 0, 0.55);
    const shut = THREE.MathUtils.smoothstep(t, 0.4, 0.62);
    const free = THREE.MathUtils.smoothstep(t, 0.6, 0.78);
    const gone = THREE.MathUtils.smoothstep(t, 0.7, 1);
    const wait = isCalm ? 0 : (Math.sin(since * 1.4) * 0.05 + shock * 0.35) * (1 - come);
    this.taker.arm.position.set(0.1 - come * 0.1 + wait * 0.5, 2 - come * 0.84 + wait, 0);
    this.taker.curl.rotation.y = -0.95 * (1 - shut);
    this.giver.arm.position.set(-gone * 0.75, -1.12 - gone * 1.1, 0);
    this.grip.position.y = this.body.position.y;
    this.grip.rotation.z = this.body.rotation.z;
    this.giver.curl.rotation.y = -1.05 * free;
    this.back.rig.root.matrixWorld.decompose(this.hands.position, this.hands.quaternion, this.hands.scale);
  }

  jolt(power: number): void {
    this.fright.kick(power * 14);
  }

  /** Quale delle tre schede sta sotto il raggio. */
  private cardAt({ panel, inner }: Touch): number {
    if (panel !== PANEL_OF[1]) return -1;
    let best = -1;
    let near = Infinity;
    this.cards.forEach(({ mesh }, i) => {
      if (!mesh.visible) return;
      const hit = inner.intersectObject(mesh, false)[0];
      if (hit && hit.distance < near) [best, near] = [i, hit.distance];
    });
    return best;
  }

  over(touch: Touch): WorldTarget | null {
    this.hovered = this.cardAt(touch);
    this.sinceOver = 0;
    if (this.hovered >= 0) return { id: `scheda:${this.hovered}`, label: `Scegli ${POWERS[this.hovered]!.name.toLowerCase()}`, kind: 'press' };
    if (touch.panel === PANEL_OF[0]) return { id: 'ritenta', label: 'Ritenta la sorte', kind: 'press' };
    if (touch.panel === PANEL_OF[1]) return { id: 'scegli', label: 'Scegli fra tre', kind: 'press' };
    return touch.panel === PANEL_OF[2] ? { id: 'passa', label: 'Passa la fiala', kind: 'press' } : null;
  }

  private pressed: { panel: number; card: number } = { panel: -1, card: -1 };
  grab(touch: Touch): boolean {
    this.pressed.panel = touch.panel;
    this.pressed.card = this.cardAt(touch);
    return touch.panel >= 0;
  }

  drop(isTap: boolean): void {
    if (!isTap) return;
    const { panel, card } = this.pressed;
    const pick = PANEL_OF.indexOf(panel as (typeof PANEL_OF)[number]);
    if (card >= 0) this.choose(card);
    else if (pick === 0) this.ring.spin(9 + Math.random() * 3);
    // La ruota e le schede si possono toccare più volte: solo la terza si apre e si chiude.
    this.tapped = pick === 2 && this.tapped === 2 ? -1 : pick;
    this.back.emit({ type: 'sfx', id: 'paper_slide', gain: 0.5 });
  }

  dispose(): void {
    this.group.traverse((piece) => {
      if (piece instanceof THREE.Mesh) piece.geometry.dispose();
    });
  }
}
