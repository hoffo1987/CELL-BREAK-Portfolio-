import * as THREE from 'three/webgpu';
import { extrude } from '../../../engine/artifacts/kit';
import { clamp, Spring } from '../../../engine/physics';
import type { WorldTarget } from '../../../engine/worlds/types';
import { ICON_OF_POWER, ICONS } from '../icons';
import { asked } from '../link';
import { GAUGES_APART, GAUGES_AT } from '../pages';
import { SLANT } from '../powers';
import { Block, flat, pixels } from '../solids';
import { type Backstage, LAYER, type SetFrame, type StageSet, type Touch } from './set';

/**
 * Il costo: gli indicatori veri della mod, scolpiti. Il termometro va da -100 a +100, la barra del voltaggio finisce nella zona
 * di cortocircuito, il peso sostenuto è una fila di dieci blocchi che si alzano. Si trascinano, e la fiala prende il potere
 * dell'indicatore che si tocca: a sinistra dello zero ghiaccio, a destra fuoco.
 */
const [LONG, TALL] = [7.6, 1.9];
/** La parte che si riempie: dove comincia, quanto è lunga e quanto è alta. */
const RAIL = { from: -2.35, long: 5.3, high: 0.52, y: -0.22 };
/** Il termometro ha i numeri sotto: in alto a sinistra, sul telefono, c'è il tasto per uscire. */
const HEAT_RAIL = { from: -2.6, long: 5.2, y: 0.21 };
/** Da dove comincia la zona di cortocircuito. */
const DANGER = 0.86;
const BLOCKS = 10;
const FOLLOW = { stiffness: 210, damping: 19 };
const HEAT = 0;
const VOLT = 1;
const LOAD = 2;
/** Potere della fiala per ogni strumento; il termometro ne ha due, secondo il lato. */
const POWER_OF = { cold: 1, hot: 2, volt: 0, load: 3 } as const;
/** Dove si fermano quando nessuno li tocca. */
const START = [-0.35, 0.62, 0.64] as const;
/** Le parole della scheda che li mandano a fondo scala; `freddo` porta il termometro dall'altra parte. */
const FULL = ['caldo', 'corto', 'pesi'] as const;

/** Le cifre del termometro, a pixel come tutto nella mod. */
const DIGITS = {
  cold: ['....#..##...##.', '...##.#..#.#..#', '##..#.#..#.#..#', '....#.#..#.#..#', '....#..##...##.'],
  zero: ['.##.', '#..#', '#..#', '#..#', '.##.'],
  hot: ['.....#..##...##.', '.#..##.#..#.#..#', '###..#.#..#.#..#', '.#...#.#..#.#..#', '.....#..##...##.'],
} as const;

/** Una figura e il punto della piastra in cui è stampata. */
type Stamp = readonly [THREE.BufferGeometry, number, number];

/** Parallelogramma inclinato di dodici gradi, con l'angolo in basso a sinistra in `x, y`. */
const slanted = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w + h * SLANT, y + h], [x + h * SLANT, y + h]];

export class Gauges implements StageSet {
  readonly group = new THREE.Group();
  private readonly bodies: THREE.Mesh[] = [];
  private readonly fills: THREE.Mesh[];
  private readonly pointer: THREE.Mesh;
  private readonly spark: THREE.Mesh;
  private readonly blocks: { mesh: THREE.Mesh; lift: Spring }[];
  private readonly values = START.map((value) => new Spring(FOLLOW, value));
  /** Dove li ha lasciati la mano. */
  private readonly own: number[] = [...START];
  private held = -1;
  /** Nella tavola dei materiali si guardano e basta. */
  private isLead = true;
  private isDanger = false;
  private lastLoad = 0;
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly point = new THREE.Vector3();

  constructor(private readonly back: Backstage) {
    const { props } = back.inks;
    /** La piastra nera di uno strumento, con ciò che ci sta stampato sopra e il filo del potere a sinistra. */
    const slab = (icon: number, prints: readonly Stamp[] = []): Block => {
      const l = (TALL / 2) * SLANT;
      const [w, h, cut] = [LONG / 2, TALL / 2, 0.28];
      const outline: [number, number][] = [[-w - l + cut, -h], [w - l, -h], [w + l, h - cut], [w + l - cut, h], [-w + l, h], [-w - l, -h + cut]];
      const block = new Block().add(extrude(outline, 0.34, 0.03), 'rubber', { at: [0, 0, -0.17] });
      // Un filo di carta segue il bordo: nero su nero non si leggerebbe la forma. Le stampe vanno subito dopo il pezzo che le porta.
      const inner = (k: number): [number, number][] => outline.map(([x, y]) => [x * (1 - k / w), y * (1 - k / h)]);
      block.add(flat(inner(0.075), inner(0.115)), 'chalk', { at: [0, 0, 0.006], isPrint: true });
      for (const [geometry, x, y] of prints) block.add(geometry, 'chalk', { at: [x, y, 0.006], isPrint: true });
      if (icon >= 0) block.addIcon(ICONS[icon]!, 'chalk', 'rubber', 0.5, { at: [-w + 0.78, 0, 0.006] });
      return block.add(extrude(slanted(-w - 0.02, -h + 0.16, 0.2, TALL - 0.32), 0.05, 0), 'accent', { at: [0.02, 0, 0.03] });
    };
    /** Righe oblique da stampare in una zona di pericolo. */
    const hatch = (x: number, count: number, y: number): Stamp[] => {
      const h = RAIL.high;
      return Array.from({ length: count }, (_, i) => [flat([[0, 0], [0.08, 0], [0.08 + h * 0.9, h], [h * 0.9, h]]), x + 0.17 * i, y - h / 2]);
    };

    // --- termometro
    const { from, long } = HEAT_RAIL;
    const ticks = Array.from({ length: 9 }, (_, i) => {
      const tall = i % 4 === 0 ? 0.19 : 0.11;
      return [new THREE.PlaneGeometry(0.06, tall), from + (long * i) / 8, HEAT_RAIL.y - 0.31 - tall / 2] as const;
    });
    const words = ([[DIGITS.cold, 0.5], [DIGITS.zero, long / 2], [DIGITS.hot, long - 0.5]] as const).map(([word, x]) => [pixels(word, 0.092, 0), from + x, -0.56] as const);
    const heat = slab(-1, [...ticks, ...words]);
    heat.add(extrude([[from, -0.26], [from + long, -0.26], [from + long, 0.26], [from, 0.26]], 0.05, 0), 'chalk', { at: [0, HEAT_RAIL.y, 0.03] });
    const ends = [...hatch(from + 0.02, 6, HEAT_RAIL.y), ...hatch(from + long - 1.45, 6, HEAT_RAIL.y)];
    for (const [geometry, x, y] of ends) heat.add(geometry, 'rubber', { at: [x, y, 0.06], isPrint: true });
    for (const [x, icon] of [[-3.12, ICON_OF_POWER[1]], [3.1, ICON_OF_POWER[2]]] as const) {
      heat.add(new THREE.CylinderGeometry(0.42, 0.42, 0.1, 28), 'chalk', { at: [x, HEAT_RAIL.y, 0.07], rot: [Math.PI / 2, 0, 0] });
      heat.addIcon(ICONS[icon]!, 'rubber', 'chalk', 0.3, { at: [x, HEAT_RAIL.y, 0.124] });
    }
    // --- voltaggio
    const volt = slab(ICON_OF_POWER[0], hatch(RAIL.from + RAIL.long * DANGER + 0.02, 4, RAIL.y));
    volt.add(extrude(slanted(RAIL.from, RAIL.y - RAIL.high / 2, RAIL.long * DANGER, RAIL.high), 0.05, 0), 'chalk', { at: [0, 0, 0.03] });
    volt.add(extrude(slanted(RAIL.from + RAIL.long * DANGER - 0.04, RAIL.y - 0.4, 0.08, 0.86), 0.08, 0), 'chalk', { at: [0, 0, 0.09] });
    // --- peso sostenuto
    const load = slab(ICON_OF_POWER[3]);
    load.add(extrude(slanted(RAIL.from - 0.06, RAIL.y - 0.32, RAIL.long + 0.12, 0.1), 0.6, 0), 'chalk', { at: [0, 0, 0.28] });

    this.bodies = [heat, volt, load].map((block) => block.mesh(props));
    // Il riempimento parte da zero e si allunga: la scala fa da livello.
    const half = RAIL.high / 2 - 0.02;
    this.fills = [
      new Block().add(extrude([[0, -0.24], [1, -0.24], [1, 0.24], [0, 0.24]], 0.12, 0), 'accent').mesh(props),
      new Block().add(extrude([[0, -half], [1, -half], [1, half], [0, half]], 0.14, 0), 'accent').mesh(props),
    ];
    this.pointer = new Block()
      .add(extrude([[-0.24, 0.45], [0.24, 0.45], [0.07, 0.16], [0.07, -0.42], [-0.07, -0.42], [-0.07, 0.16]], 0.12, 0.012), 'chalk')
      .mesh(props);
    const zig = [
      [0.02, 0.08], [0.1, -0.12], [0.18, 0.13], [0.28, -0.05], [0.36, 0.15], [0.45, 0.1],
      [0.53, -0.13], [0.62, 0.05], [0.7, 0.14], [0.8, -0.1], [0.88, 0.12], [0.98, -0.02],
    ] as const;
    const line = [...zig.map(([x, y]) => [x, y + 0.05] as const), ...zig.map(([x, y]) => [x, y - 0.05] as const).reverse()];
    this.spark = new Block().add(extrude(line, 0.04, 0), 'chalk').mesh(props);
    this.blocks = Array.from({ length: BLOCKS }, (_, i) => {
      const w = RAIL.long / BLOCKS;
      const mesh = new Block().add(extrude(slanted(RAIL.from + i * w + 0.03, 0, w - 0.07, RAIL.high), 0.46, 0.015), 'chalk', { tag: 1 }).mesh(props);
      return { mesh, lift: new Spring({ stiffness: 320, damping: 17 }) };
    });

    const rows = [
      [this.bodies[HEAT]!, this.fills[0]!, this.pointer],
      [this.bodies[VOLT]!, this.fills[1]!, this.spark],
      [this.bodies[LOAD]!, ...this.blocks.map(({ mesh }) => mesh)],
    ];
    rows.forEach((meshes, i) => {
      const row = new THREE.Group();
      row.position.y = -i * GAUGES_APART;
      for (const mesh of meshes) mesh.layers.mask = LAYER.props;
      row.add(...meshes);
      this.group.add(row);
    });
    this.group.position.x = GAUGES_AT;
  }

  open({ isCalm, isAgain, page }: SetFrame): void {
    this.isLead = page === 'costo';
    this.held = -1;
    this.isDanger = false;
    if (isAgain) return;
    START.forEach((value, i) => {
      this.own[i] = value;
      this.values[i]!.snap(isCalm ? value : 0);
    });
  }

  close(): void {
    this.held = -1;
  }

  step({ dt, since, cue, state, isCalm }: SetFrame): void {
    const { values, own } = this;
    // Il righello della scheda: chi lo trascina muove questo.
    if (asked.heat !== null) {
      this.warm(asked.heat);
      asked.heat = null;
    }
    // Quando la fiala si carica, l'indicatore del suo potere la segue. Il filo di carica che prende voltando pagina non conta.
    const mine = state.power === POWER_OF.volt ? VOLT : state.power === POWER_OF.load ? LOAD : HEAT;
    values.forEach((spring, i) => {
      const isFollowing = i === mine && state.charge > 0.03 && this.held !== i;
      const sign = i === HEAT && state.power === POWER_OF.cold ? -1 : 1;
      if (isFollowing) own[i] = sign * state.charge;
      const pointed = cue === 'freddo' && i === HEAT ? -1 : cue === FULL[i] ? 1 : 0;
      // Arrivano uno dopo l'altro, dall'alto.
      spring.target = pointed || (since > 0.3 + i * 0.22 || isCalm ? own[i]! : 0);
      if (isCalm) spring.snap(spring.target);
      spring.step(dt);
    });
    const heat = clamp(values[HEAT]!.value, -1, 1);
    const middle = HEAT_RAIL.from + HEAT_RAIL.long / 2;
    const reach = (heat * HEAT_RAIL.long) / 2;
    this.fills[0]!.position.set(middle + Math.min(0, reach), HEAT_RAIL.y, 0.07);
    this.fills[0]!.scale.x = Math.max(0.001, Math.abs(reach));
    this.pointer.position.set(middle + reach, HEAT_RAIL.y, 0.2);
    const volt = clamp(values[VOLT]!.value, 0, 1);
    this.fills[1]!.position.set(RAIL.from + 0.05, RAIL.y, 0.1);
    this.fills[1]!.scale.x = Math.max(0.001, volt * RAIL.long);
    // La scarica corre sopra alla barra; trema solo dentro alla zona di cortocircuito.
    const isDanger = volt > DANGER;
    this.spark.position.set(RAIL.from + 0.1, RAIL.y + (isDanger && !isCalm ? Math.sin(since * 40) * 0.05 : 0), 0.2);
    this.spark.scale.set(Math.max(0.001, volt * RAIL.long * 0.94), isDanger ? 1.7 : 1, 1);
    if (isDanger !== this.isDanger) {
      this.isDanger = isDanger;
      if (isDanger) this.back.emit({ type: 'sfx', id: 'wire_spark', gain: 0.55 });
    }
    const load = clamp(values[LOAD]!.value, 0, 1);
    const count = Math.round(load * BLOCKS);
    this.blocks.forEach(({ mesh, lift }, i) => {
      lift.target = i < count ? 1 : 0;
      if (isCalm) lift.snap(lift.target);
      const t = lift.step(dt);
      mesh.userData.lit = i < count ? 1 : 0;
      mesh.position.set(t * 0.42 * SLANT, RAIL.y - 0.2 + t * 0.42, 0.28);
    });
    if (count !== this.lastLoad) {
      this.lastLoad = count;
      if (this.held === LOAD) this.back.emit({ type: 'sfx', id: 'wood_block', gain: 0.5, rate: 0.7 + count * 0.05 });
    }
    const { signal, stamp } = this.back;
    signal('--pu-heat', Math.round(heat * 100));
    if (isDanger && this.isLead) stamp(1, 'trrr', 0.55, 0.3, 0.22, -0.12);
    else stamp(1, null);
  }

  /** Gli aghi saltano e i pesi sobbalzano in fila; il valore vero non cambia. */
  jolt(power: number): void {
    this.values.forEach((spring, i) => spring.kick((i === HEAT ? 1 : -1) * power * 3));
    this.blocks.forEach(({ lift }, i) => lift.kick(power * (3 + i * 0.7)));
  }

  /** Lo strumento di una vignetta: sulla pagina sono le tre piccole, nell'ordine. */
  private readonly rowOf = (panel: number): number => (this.isLead && panel >= 1 && panel <= 3 ? panel - 1 : -1);

  over({ panel }: Touch): WorldTarget | null {
    const row = this.rowOf(panel);
    return row < 0 ? null : { id: `indicatore:${row}`, label: ['Trascina la temperatura', 'Trascina il voltaggio', 'Trascina il peso'][row]!, kind: 'press' };
  }

  grab(touch: Touch): boolean {
    this.held = this.rowOf(touch.panel);
    if (this.held < 0) return false;
    this.follow(touch);
    return true;
  }

  drag(_dx: number, _dy: number, touch: Touch): void {
    this.follow(touch);
  }

  drop(): void {
    this.held = -1;
  }

  /** Porta il valore sotto la mano, e nella fiala il potere che misura. */
  private follow({ inner }: Touch): void {
    if (!inner.ray.intersectPlane(this.plane, this.point)) return;
    const x = this.point.x - GAUGES_AT;
    if (this.held === HEAT) {
      this.warm(clamp(((x - HEAT_RAIL.from) / HEAT_RAIL.long) * 2 - 1, -1, 1));
      return;
    }
    this.own[this.held] = clamp((x - RAIL.from) / RAIL.long, 0, 1);
    this.pick(this.held === VOLT ? POWER_OF.volt : POWER_OF.load);
  }

  private warm(heat: number): void {
    this.own[HEAT] = heat;
    if (Math.abs(heat) > 0.04) this.pick(heat < 0 ? POWER_OF.cold : POWER_OF.hot);
  }

  private pick(power: number): void {
    const { rig } = this.back;
    if ((rig.root.userData.plus as { power: number }).power !== power) rig.onControl(`potere:${power}`, 'down');
  }

  dispose(): void {
    for (const mesh of [...this.bodies, ...this.fills, this.pointer, this.spark, ...this.blocks.map((block) => block.mesh)]) mesh.geometry.dispose();
  }
}
