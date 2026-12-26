import * as THREE from 'three/webgpu';
import { hardLathe } from '../../../engine/artifacts/kit';
import { Spring } from '../../../engine/physics';
import type { WorldTarget } from '../../../engine/worlds/types';
import { easeOutExpo, FLOOR } from '../page';
import { DIAGNOSIS_EYE } from '../pages';
import { Block, brick, carve, loft, type Oval, type Vec3 } from '../solids';
import { type Backstage, LAYER, type SetFrame, type StageSet, type Touch } from './set';

/**
 * La diagnosi: un piede a blocchi e, dentro la striscia nera e cremisi, le sue ossa riprese dalla stessa camera: combaciano.
 * La striscia resta tre secondi e mezzo come nella mod. La pellicola la percorre, trova il mignolo, mira le articolazioni e dà il
 * responso; poi la striscia si accorcia in una lastra che si sposta con la mano.
 */
const STAY = 3.5;
/** La pellicola parte, trova il dito, chiude il mirino: secondi. */
const SCAN = { from: 0.3, long: 1.05 };
const LOCK = 1.5;
/** Mezza altezza della striscia, mezza altezza e mezza larghezza della lastra: frazioni dell'altezza della tavola. */
const STRIP = 0.15;
const FILM = { high: 0.19, wide: 0.235 };
/** La striscia sale verso destra di sei gradi, come nella mod. */
const RISE = Math.tan(0.1047);

/** Le cinque dita, dall'alluce al mignolo: dove nascono, quanto sono lunghe e grosse, quanto si aprono a ventaglio. */
const TOES = [
  { x: 0.92, z: -0.66, long: 1.06, wide: 0.5, fan: -0.05 },
  { x: 1.04, z: -0.2, long: 0.94, wide: 0.33, fan: 0 },
  { x: 0.98, z: 0.15, long: 0.86, wide: 0.31, fan: 0.05 },
  { x: 0.86, z: 0.49, long: 0.78, wide: 0.31, fan: 0.12 },
  { x: 0.64, z: 0.83, long: 0.84, wide: 0.34, fan: 0.22 },
] as const;
type Toe = (typeof TOES)[number];
const LITTLE = 4;
/** Dove si toccano le ossa del mignolo, lungo il dito: fuse in una sola articolazione, oppure sciolte in due. */
const JOINTS = { 1: [0.48], 2: [0.36, 0.68] } as const;

/** Dove passa l'osso, contando dall'attaccatura: fa la gobba sulla nocca e scende alla punta. */
const along = ({ long }: Toe, t: number): Vec3 => [long * t, 0.09 * Math.sin(Math.min(1, Math.max(0, t) * 1.15) * Math.PI) - 0.05 * t, 0];

function bone(a: Vec3, b: Vec3, thick: number): THREE.BufferGeometry {
  const profile = [[0, 0.5], [0.05, 0.95], [0.16, 0.98], [0.32, 0.6], [0.5, 0.52], [0.68, 0.6], [0.85, 0.94], [0.95, 0.9], [1, 0.45]] as const;
  return loft(
    profile.map(([t, k]): Oval => ({ at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], wide: thick * k, high: thick * k * 0.92 })),
    14,
  );
}

/** Le falangi di un dito, da un'articolazione alla successiva. */
function phalanges(toe: Toe, joints: readonly number[], gap: number): Block {
  const block = new Block();
  const cuts = [0.02 - gap, ...joints, 0.97 + gap];
  cuts.slice(1).forEach((t, k) => block.add(bone(along(toe, cuts[k]! + gap), along(toe, t - gap), toe.wide * 0.29), 'chalk'));
  return block;
}

export class Foot implements StageSet {
  readonly group = new THREE.Group();
  /** Articolazioni nella lastra: una = c'è un potere, due = non c'è. */
  private joints: 1 | 2 = 1;
  private readonly toes: { group: THREE.Group; lift: Spring }[];
  private readonly films: Record<1 | 2, THREE.Group>;
  private readonly rings: readonly [THREE.Mesh, THREE.Mesh];
  /** Quanto la mano ha spostato la lastra dal dito, in altezze di tavola; `to` è dove la vuole. */
  private readonly off = new THREE.Vector2();
  private readonly to = new THREE.Vector2();
  /** Il mignolo sulla pagina. */
  private readonly knot = new THREE.Vector3();
  private since = 0;
  private isLocked = false;

  constructor(private readonly back: Backstage) {
    const { props } = back.inks;
    const place = (mesh: THREE.Mesh, layer: number): THREE.Mesh => {
      mesh.layers.mask = layer;
      return mesh;
    };
    const sole: Oval[] = [
      { at: [-1.62, 0.02, 0], wide: 0.4, high: 0.24 },
      { at: [-1.3, 0.16, 0], wide: 0.5, high: 0.4 },
      { at: [-0.7, 0.26, 0.01], wide: 0.57, high: 0.52 },
      { at: [-0.1, 0.14, 0.02], wide: 0.72, high: 0.39 },
      { at: [0.45, 0.01, 0.03], wide: 0.95, high: 0.25 },
      { at: [0.74, -0.05, 0.03], wide: 0.98, high: 0.12 },
    ];
    const flesh = new Block()
      .add(carve(sole), 'chalk')
      .add(brick(0.92, 1, 0.88, 0.05), 'chalk', { at: [-1.04, 1, 0] })
      .add(brick(0.3, 0.3, 0.12, 0.05), 'chalk', { at: [-0.98, 0.78, 0.45] })
      .add(brick(1.04, 0.2, 1, 0.03), 'accent', { at: [-1.04, 1.56, 0] })
      .add(brick(1.16, 3, 1.12, 0.03), 'gunmetal', { at: [-1.04, 3.1, 0] });
    this.group.add(place(flesh.mesh(props), LAYER.props));

    const frame = new Block()
      .add(bone([-1.1, 3, 0], [-1.02, 0.95, 0], 0.24), 'chalk')
      .add(new THREE.SphereGeometry(1, 18, 12), 'chalk', { at: [-1.22, 0.16, 0], scale: [0.4, 0.3, 0.27] })
      .add(new THREE.SphereGeometry(1, 16, 12), 'chalk', { at: [-0.78, 0.5, 0], scale: [0.32, 0.24, 0.28] });
    TOES.forEach(({ x, z, wide }, i) => {
      const root: Vec3 = [-0.3 - i * 0.03, 0.26 - i * 0.05, z * 0.5];
      frame.add(new THREE.SphereGeometry(1, 12, 8), 'chalk', { at: [root[0] - 0.17, root[1] + 0.03, root[2]], scale: [0.17, 0.15, 0.13] });
      frame.add(bone(root, [x - 0.06, 0, z], wide * 0.31), 'chalk');
    });
    this.group.add(place(frame.mesh(props), LAYER.bones));

    this.toes = TOES.map((toe, i) => {
      const { x, z, long, wide, fan } = toe;
      /** Due pezzi, con la piega in mezzo: il secondo ha il polpastrello e l'unghia. */
      const slice = (t: number, w: number, h: number): Oval => ({ at: along(toe, t), wide: (wide / 2) * w, high: (wide / 2) * h });
      const skin = new Block()
        .add(carve([slice(-0.42, 0.72, 0.5), slice(-0.06, 0.92, 0.94), slice(0.3, 0.92, 0.92), slice(0.47, 0.88, 0.8)]), 'chalk')
        .add(carve([slice(0.49, 0.9, 0.82), slice(0.62, 1.02, 0.98), slice(0.86, 1, 0.9), slice(1.03, 0.62, 0.5)]), 'chalk');
      const [nx, ny] = along(toe, 0.84);
      skin.add(brick(long * 0.25, 0.05, wide * 0.62, 0.02), 'chalk', { at: [nx, ny + (wide / 2) * 0.93, 0], rot: [0, 0, -0.3] });
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      group.rotation.y = -fan;
      group.add(place(skin.mesh(props), LAYER.props));
      if (i !== LITTLE) group.add(place(phalanges(toe, i === 0 ? [0.5] : [0.42, 0.72], 0.025).mesh(props), LAYER.bones));
      this.group.add(group);
      return { group, lift: new Spring({ stiffness: 170, damping: 9 }) };
    });
    const little = TOES[LITTLE];
    const film = (count: 1 | 2): THREE.Group => {
      // Le articolazioni hanno sempre il loro colore, anche quando la fiala diventa grigia: sono il responso.
      const dots = new Block();
      for (const t of JOINTS[count]) dots.add(new THREE.SphereGeometry(0.075, 16, 10), 'accent', { at: along(little, t) });
      const marks = place(dots.mesh(props), LAYER.bones);
      marks.userData.dyed = 1;
      const both = new THREE.Group();
      both.add(place(phalanges(little, JOINTS[count], 0.06).mesh(props), LAYER.bones), marks);
      this.toes[LITTLE]!.group.add(both);
      return both;
    };
    this.films = { 1: film(1), 2: film(2) };
    const ring = (): THREE.Mesh => {
      const flat = hardLathe([[0.135, -0.01], [0.17, -0.01], [0.17, 0.01], [0.135, 0.01], [0.135, -0.01]], 28).rotateX(Math.PI / 2);
      const mesh = place(new Block().add(flat, 'accent').mesh(props), LAYER.bones);
      mesh.userData.dyed = 1;
      this.toes[LITTLE]!.group.add(mesh);
      return mesh;
    };
    this.rings = [ring(), ring()];
  }

  open(): void {
    this.off.set(0, 0);
    this.to.set(0, 0);
    this.isLocked = false;
    for (const { lift } of this.toes) lift.snap(0);
    this.show(1);
  }

  close(): void {
    this.back.press.strip.value.w = 0;
  }

  /** Cambia lastra: la mano, o le parole della scheda. */
  private show(joints: 1 | 2): void {
    const { emit, flood, signal } = this.back;
    if (joints !== this.joints) {
      emit({ type: 'sfx', id: 'plate_slide', gain: 0.6 });
      this.toes[LITTLE]!.lift.kick(3.4);
    }
    this.joints = joints;
    for (const count of [1, 2] as const) this.films[count].visible = count === joints;
    flood(joints === 1 ? 1 : 0);
    signal('--pu-joints', joints);
  }

  /** Il dito si muove, e le ossa con lui; il mirino guarda sempre chi legge. */
  private move({ dt, time, isCalm, onTwos }: SetFrame): void {
    const lock = easeOutExpo(THREE.MathUtils.clamp((this.since - LOCK) / 0.4, 0, 1));
    this.toes.forEach(({ group, lift }, i) => {
      // Ogni tanto si alzano una dopo l'altra: è un piede, non un calco.
      lift.target = Math.max(0, Math.sin(time * 1.5 - i * 0.42)) ** 12 * 0.2;
      lift.step(dt);
      if (onTwos || isCalm) group.rotation.z = isCalm ? 0 : lift.value;
    });
    this.rings.forEach((ring, k) => {
      const t = JOINTS[this.joints][k];
      ring.visible = t !== undefined && lock > 0;
      if (t === undefined || lock === 0) return;
      ring.position.set(...along(TOES[LITTLE], t));
      ring.lookAt(DIAGNOSIS_EYE[0], DIAGNOSIS_EYE[1], DIAGNOSIS_EYE[2]);
      ring.scale.setScalar(4 - 3 * lock);
    });
  }

  step(frame: SetFrame): void {
    const { dt, since, cue, isCalm } = frame;
    this.since = isCalm ? STAY + 1 : since;
    if (cue === 'una' && this.joints !== 1) this.show(1);
    if (cue === 'due' && this.joints !== 2) this.show(2);
    this.move(frame);
    const { press, layout, atlas, stamp, signal, emit } = this.back;
    const { x, w, h } = layout.area;
    // La scheda conta gli stessi tre secondi e mezzo.
    signal('--pu-tenths', Math.floor(Math.min(this.since, STAY) * 10 + 0.001));
    if (!this.isLocked && this.since > LOCK) {
      this.isLocked = true;
      if (since < STAY) emit({ type: 'sfx', id: 'press_stamp', gain: 0.45, rate: 1.3 });
    }
    // La striscia passa dal mignolo, dovunque cada sulla pagina: così vale per ogni forma della tavola.
    const { knot, off } = this;
    atlas.project(1, this.group.localToWorld(knot.set(TOES[LITTLE].x + 0.42, 0.03, TOES[LITTLE].z + 0.09)));
    const mid = x + w / 2;
    const reach = w / 2 - h * 0.012;
    // Da striscia a lastra: si accorcia dai due capi e si alza, senza spostarsi dal dito.
    const shrink = easeOutExpo(THREE.MathUtils.clamp((this.since - STAY) / 0.45, 0, 1));
    off.lerp(this.to, isCalm ? 1 : Math.min(1, dt * 16));
    press.strip.value.set(
      THREE.MathUtils.lerp(mid, knot.x + off.x * h, shrink),
      THREE.MathUtils.lerp(knot.y + (knot.x - mid) * RISE, knot.y + off.y * h, shrink),
      THREE.MathUtils.lerp(reach, FILM.wide * h, shrink),
      THREE.MathUtils.lerp(STRIP, FILM.high, shrink) * h,
    );
    const scan = THREE.MathUtils.smootherstep(this.since, SCAN.from, SCAN.from + SCAN.long);
    const middle = THREE.MathUtils.lerp(FILM.wide * h - reach, knot.x - mid, scan) * (1 - shrink);
    const wide = FILM.wide * h * THREE.MathUtils.lerp(easeOutExpo(THREE.MathUtils.clamp(this.since / 0.3, 0, 1)), 1.05, shrink);
    press.film.value.set(middle - wide, middle + wide, isCalm ? 0 : this.since * 0.55);
    // Il rumore della lama all'arrivo, poi il responso: quante articolazioni, stampato sull'angolo della pellicola.
    const slam = (from: number): number => 1.7 - 0.7 * easeOutExpo(Math.min(1, (this.since - from) / 0.16));
    stamp(1, shrink === 0 && this.since > 0.12 ? 'zan' : null, 0.79, 0.62, 0.27 * slam(0.12), -0.1);
    const [u, v] = [(knot.x - x + (off.x - FILM.wide * 0.93) * h) / w, (knot.y / h + off.y - THREE.MathUtils.lerp(STRIP, FILM.high, shrink) * 0.8) * FLOOR];
    stamp(2, this.isLocked ? (this.joints === 1 ? 'uno' : 'due') : null, u, v, 0.115 * slam(LOCK), -0.1);
  }

  /** Le dita si alzano di scatto, dall'alluce al mignolo. */
  jolt(power: number): void {
    this.toes.forEach(({ lift }, i) => lift.kick(power * (3.4 + i * 0.9)));
  }

  private isOver({ u, v }: Touch): boolean {
    const { x, w, h } = this.back.layout.area;
    const { knot, off } = this;
    return this.since > STAY + 0.4 && Math.abs(x + u * w - knot.x - off.x * h) < FILM.wide * h && Math.abs((v / FLOOR) * h - knot.y - off.y * h) < FILM.high * h;
  }

  /** La lastra, o prima di lei la striscia da un bordo all'altro. */
  covers(touch: Touch): boolean {
    const { x, w, h } = this.back.layout.area;
    const { knot } = this;
    return this.isOver(touch) || (this.since < STAY && Math.abs((touch.v / FLOOR) * h - knot.y + (x + touch.u * w - knot.x) * RISE) < STRIP * h);
  }

  over(touch: Touch): WorldTarget | null {
    return this.isOver(touch) ? { id: 'lastra', label: this.joints === 1 ? 'Sposta o cambia lastra' : 'Sposta o rimetti la prima', kind: 'press' } : null;
  }

  grab(touch: Touch): boolean {
    return this.isOver(touch);
  }

  drag(dx: number, dy: number): void {
    const { x, w, h } = this.back.layout.area;
    const { knot, to } = this;
    const [left, top] = [(x - knot.x) / h, -knot.y / h];
    to.set(THREE.MathUtils.clamp(to.x + dx / h, left + 0.1, left + w / h - 0.1), THREE.MathUtils.clamp(to.y - dy / h, top + 0.13, top + 0.87));
  }

  drop(isTap: boolean): void {
    if (isTap) this.show(this.joints === 1 ? 2 : 1);
  }

  dispose(): void {
    this.group.traverse((piece) => {
      if (piece instanceof THREE.Mesh) piece.geometry.dispose();
    });
  }
}
