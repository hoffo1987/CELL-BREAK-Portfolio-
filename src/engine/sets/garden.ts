import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp as clampNode,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  Fn,
  hash,
  instanceIndex,
  int,
  length,
  max,
  min,
  mix,
  mod,
  modelWorldMatrix,
  mrt,
  normalize,
  normalLocal,
  normalWorld,
  packNormalToRGB,
  positionGeometry,
  positionView,
  select,
  sin,
  smoothstep,
  step,
  uniform,
  uniformArray,
  userData,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { SfxId } from '../../data/audioManifest';
import { getMoment, HOURS, SEASONS } from '../../worlds/garden/state';
import { type FloatNode, LAYER, type Vec2Node, type Vec3Node, type Vec4Node } from '../celPipeline';
import { type SlotName, slotIndex } from '../palette';
import { clamp, random, type SetPiece, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * GARDEN ABOVE THE CLOUDS, "Sedici giardini": un arcipelago verticale di isole a cubi sopra un mare di nuvole montato come
 * le vecchie onde di teatro, e una fila di torii che sale verso un sole quadrato. Ogni cubo sa quattro colori e quattro
 * luci: stagione e ora sono un'onda che parte dall'oggetto e gira il set cubo per cubo, cielo compreso.
 */

type Vec3 = readonly [number, number, number];
type Pair = readonly [number, number];
type Four<T> = readonly [T, T, T, T];
/** Slot e tono. */
type Tint = readonly [SlotName, number];
/** Il colore di una faccia in primavera, estate, autunno e inverno. */
type Skin = Four<Tint>;
/** Che colore ha un cubo su una faccia: `r` è il suo caso, `level` 0-7 quanta luce prende nella massa di cui fa parte. */
type Kind = (side: number, r: number, level: number) => Skin;
/** Ciò che le facce di un blocco hanno in comune: `mass` le tiene unite nel disegno, `move` lo legge il movimento del materiale. */
interface Mark {
  mass: number;
  glow?: number;
  lamp?: number;
  move?: Pair;
}

const f = (node: unknown): FloatNode => node as FloatNode;
const v2 = (node: unknown): Vec2Node => node as Vec2Node;
const v3 = (node: unknown): Vec3Node => node as Vec3Node;
const v4 = (node: unknown): Vec4Node => node as Vec4Node;

/** 1 finché `x` è sotto `low`, 0 sopra `high`. */
const fade = (low: FloatNode | number, high: FloatNode | number, x: unknown): FloatNode => f(float(1).sub(smoothstep(low, high, f(x))));

/** Il punto del set che a riposo, in 16:9, cade in quel punto dello schermo (frazioni, y verso il basso). */
function spot(x: number, y: number, z: number): Vec3 {
  const half = (7.1 - z) * Math.tan((19 * Math.PI) / 180);
  return [(x - 0.5) * 2 * half * (16 / 9), (0.5 - y) * 2 * half, z];
}

/** Il cielo del kit: quanto è lontano e quanto misura metà della sua altezza. */
const SKY_Z = -31;
const SKY_HALF = (7.1 - SKY_Z) * Math.tan((19 * Math.PI) / 180);

// ------------------------------------------------------------------ cubi

const [RIGHT, LEFT, TOP] = [0, 1, 2];
const SIDES: readonly Vec3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];
/** I quattro angoli di ogni faccia, in senso antiorario visti da fuori. */
const CORNERS = SIDES.map(([nx, ny, nz]) => {
  const u: Vec3 = [ny !== 0 ? 1 : nz, 0, ny !== 0 ? 0 : -nx];
  const v: Vec3 = [ny * u[2] - nz * u[1], nz * u[0] - nx * u[2], nx * u[1] - ny * u[0]];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]): Vec3 => [nx + u[0] * a! + v[0] * b!, ny + u[1] * a! + v[1] * b!, nz + u[2] * a! + v[2] * b!]);
});
/** Da dove si può guardare il set: al centro, sporgendosi, dal telefono. Le facce girate dall'altra parte non si costruiscono. */
const EYES: readonly Vec3[] = [
  [-1.1, 0.5, 7],
  [1.1, -0.5, 7],
  [0.6, -0.9, 13],
  [-0.6, 0.5, 13],
];
/** Unità al secondo dell'onda che cambia stagione e ora. */
const WAVE = 11;
const STRIDE = 24;

/** Raccoglie facce dipinte. `at` e `yaw` dicono dove starà il pezzo: servono al ritardo dell'onda e a scartare ciò che non si vede. */
class Blocks {
  private data = new Float32Array(STRIDE * 4 * 512);
  private count = 0;
  private readonly index: number[] = [];
  private readonly cos: number;
  private readonly sin: number;

  /** `cull`: un pezzo fermo perde tutte le facce nascoste, uno che scorre solo quelle dietro, uno che gira nessuna. */
  constructor(
    private readonly at: Vec3 = [0, 0, 0],
    yaw = 0,
    private readonly cull: 'still' | 'slides' | 'turns' = 'still',
  ) {
    this.cos = Math.cos(yaw);
    this.sin = Math.sin(yaw);
  }

  /** Secondi prima che l'onda raggiunga un cubo. */
  delay(x: number, y: number, z: number, r: number): number {
    const [wx, wz] = [this.at[0] + x * this.cos + z * this.sin, this.at[2] - x * this.sin + z * this.cos];
    return Math.hypot(wx, this.at[1] + y, wz) / WAVE + r * 0.45;
  }

  sees(x: number, y: number, z: number, side: number): boolean {
    if (this.cull === 'turns') return true;
    if (this.cull === 'slides' && side < 2) return true;
    const [nx, ny, nz] = SIDES[side]!;
    const [wx, wz] = [this.at[0] + x * this.cos + z * this.sin, this.at[2] - x * this.sin + z * this.cos];
    const [dx, dz] = [nx * this.cos + nz * this.sin, -nx * this.sin + nz * this.cos];
    return EYES.some(([ex, ey, ez]) => (ex - wx) * dx + (ey - this.at[1] - y) * ny + (ez - wz) * dz > -0.05);
  }

  /** Una faccia di un cubo con centro in `c` e mezzi lati `h`. `shade` è la luce ai quattro angoli. */
  face(c: Vec3, h: Vec3, side: number, skin: Skin, shade: Four<number>, delay: number, { mass, glow = 0, lamp = 0, move = [0, 0] }: Mark): void {
    if ((this.count + 4) * STRIDE > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    const n = SIDES[side]!;
    const first = this.count;
    const { data } = this;
    for (let i = 0; i < 4; i++) {
      const corner = CORNERS[side]![i]!;
      let o = this.count++ * STRIDE;
      for (let k = 0; k < 3; k++) data[o++] = c[k]! + corner[k]! * h[k]!;
      for (let k = 0; k < 3; k++) data[o++] = n[k]!;
      for (let k = 0; k < 3; k++) data[o++] = c[k]!;
      data[o++] = delay;
      for (const [slot] of skin) data[o++] = slotIndex(slot);
      for (const [, tone] of skin) data[o++] = tone;
      data[o++] = shade[i]!;
      data[o++] = glow;
      data[o++] = lamp;
      data[o++] = mass;
      data[o++] = move[0];
      data[o] = move[1];
    }
    // La diagonale segue l'angolo più scuro, altrimenti l'ombra si spezza.
    const [a, b, d, e] = shade;
    for (const i of a + d >= b + e ? [0, 1, 2, 0, 2, 3] : [1, 2, 3, 1, 3, 0]) this.index.push(first + i);
  }

  /** Un blocco solo, per estremi. `foot` è la luce che resta in basso. */
  block(from: Vec3, to: Vec3, kind: Kind, mark: Mark, { r = 0.5, foot = 1, level = 4 } = {}): this {
    const c: Vec3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
    const h: Vec3 = [Math.abs(to[0] - from[0]) / 2, Math.abs(to[1] - from[1]) / 2, Math.abs(to[2] - from[2]) / 2];
    const delay = this.delay(c[0], c[1], c[2], r);
    for (let side = 0; side < 6; side++) {
      const n = SIDES[side]!;
      if (!this.sees(c[0] + n[0] * h[0], c[1] + n[1] * h[1], c[2] + n[2] * h[2], side)) continue;
      const shade = CORNERS[side]!.map((corner) => (corner[1] < 0 ? foot : 1)) as unknown as Four<number>;
      this.face(c, h, side, kind(side, r, level), shade, delay, mark);
    }
    return this;
  }

  /** Un blocco per centro e misure. */
  box(at: Vec3, size: Vec3, kind: Kind, mark: Mark, look?: { r?: number; foot?: number; level?: number }): this {
    const [x, y, z] = [size[0] / 2, size[1] / 2, size[2] / 2];
    return this.block([at[0] - x, at[1] - y, at[2] - z], [at[0] + x, at[1] + y, at[2] + z], kind, mark, look);
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const packed = new THREE.InterleavedBuffer(this.data.slice(0, this.count * STRIDE), STRIDE);
    let offset = 0;
    for (const [name, size] of [['position', 3], ['normal', 3], ['aCube', 4], ['aSlots', 4], ['aTones', 4], ['aBake', 4], ['aMove', 2]] as const) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(packed, size, offset));
      offset += size;
    }
    geometry.setIndex(this.index);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Una griglia di cubi: tiene solo le facce scoperte e scurisce gli angoli chiusi. */
class Grid {
  private readonly cells: Uint16Array;
  private readonly kinds: Kind[] = [];

  constructor(
    private readonly from: Vec3,
    private readonly size: Vec3,
  ) {
    this.cells = new Uint16Array(size[0] * size[1] * size[2]);
  }

  private slot(x: number, y: number, z: number): number {
    const [i, j, k] = [x - this.from[0], y - this.from[1], z - this.from[2]];
    const [sx, sy, sz] = this.size;
    return i < 0 || j < 0 || k < 0 || i >= sx || j >= sy || k >= sz ? -1 : i + sx * (j + sy * k);
  }

  has(x: number, y: number, z: number): boolean {
    const at = this.slot(x, y, z);
    return at >= 0 && this.cells[at]! > 0;
  }

  put(x: number, y: number, z: number, kind: Kind, level = 4): void {
    const at = this.slot(x, y, z);
    if (at < 0) return;
    let id = this.kinds.indexOf(kind);
    if (id < 0) id = this.kinds.push(kind) - 1;
    this.cells[at] = id * 8 + clamp(Math.round(level), 0, 7) + 1;
  }

  fill(from: Vec3, to: Vec3, kind: Kind, level = 4): void {
    for (let x = from[0]; x <= to[0]; x++) for (let y = from[1]; y <= to[1]; y++) for (let z = from[2]; z <= to[2]; z++) this.put(x, y, z, kind, level);
  }

  /** Scrive le facce in `out`: `u` è il lato di un cubo, `mark` dice il segno di ogni massa. */
  emit(out: Blocks, u: number, rnd: () => number, mark: (kind: Kind) => Mark, place: { lamps?: readonly Vec3[]; origin?: Vec3 } = {}): void {
    const { lamps = [], origin = [0, 0, 0] } = place;
    const [sx, sy, sz] = this.size;
    const half: Vec3 = [u / 2, u / 2, u / 2];
    const marks = this.kinds.map(mark);
    let at = -1;
    for (let k = 0; k < sz; k++)
      for (let j = 0; j < sy; j++)
        for (let i = 0; i < sx; i++) {
          const value = this.cells[++at]!;
          if (value === 0) continue;
          const [x, y, z] = [i + this.from[0], j + this.from[1], k + this.from[2]];
          const id = (value - 1) >> 3;
          const r = rnd();
          const c: Vec3 = [origin[0] + (x + 0.5) * u, origin[1] + (y + 0.5) * u, origin[2] + (z + 0.5) * u];
          let delay = -1;
          for (let side = 0; side < 6; side++) {
            const n = SIDES[side]!;
            if (this.has(x + n[0], y + n[1], z + n[2])) continue;
            const m: Vec3 = [c[0] + (n[0] * u) / 2, c[1] + (n[1] * u) / 2, c[2] + (n[2] * u) / 2];
            if (!out.sees(m[0], m[1], m[2], side)) continue;
            if (delay < 0) delay = out.delay(c[0], c[1], c[2], r);
            let light = 0;
            for (const lamp of lamps) {
              const d = Math.hypot(lamp[0] - m[0], lamp[1] - m[1], lamp[2] - m[2]);
              const facing = ((lamp[0] - m[0]) * n[0] + (lamp[1] - m[1]) * n[1] + (lamp[2] - m[2]) * n[2]) / Math.max(d, 0.01);
              light += Math.max(0, 1 - d / 2.4) ** 1.5 * clamp(facing * 0.8 + 0.4, 0, 1);
            }
            const shade = CORNERS[side]!.map((corner) => this.corner(x, y, z, n, corner)) as unknown as Four<number>;
            out.face(c, half, side, this.kinds[id]!(side, r, (value - 1) & 7), shade, delay, light > 0 ? { ...marks[id]!, lamp: Math.min(1, light) } : marks[id]!);
          }
        }
  }

  /** Quanta luce arriva in un angolo di una faccia: conta i tre cubi che lo chiudono. */
  private corner(x: number, y: number, z: number, n: Vec3, corner: Vec3): number {
    const [a, b] = n[0] !== 0 ? [1, 2] : n[1] !== 0 ? [0, 2] : [0, 1];
    const one: [number, number, number] = [n[0], n[1], n[2]];
    const two: [number, number, number] = [n[0], n[1], n[2]];
    const both: [number, number, number] = [n[0], n[1], n[2]];
    one[a] = both[a] = corner[a]!;
    two[b] = both[b] = corner[b]!;
    const s1 = this.has(x + one[0], y + one[1], z + one[2]);
    const s2 = this.has(x + two[0], y + two[1], z + two[2]);
    if (s1 && s2) return 0.25;
    return [1, 0.78, 0.55][Number(s1) + Number(s2) + Number(this.has(x + both[0], y + both[1], z + both[2]))] ?? 0.55;
  }
}

// ------------------------------------------------------------------ pelli

const every = (slot: SlotName, tone = 0): Skin => [[slot, tone], [slot, tone], [slot, tone], [slot, tone]];
const pick = <T,>(list: readonly T[], at: number): T => list[clamp(Math.floor(at * list.length), 0, list.length - 1)]!;
const SNOW: Tint = ['chalk', -0.02];

/** Lo stesso colore in più toni, dal più scuro. */
const tones = (slot: SlotName, ...values: readonly number[]): readonly Tint[] => values.map((tone): Tint => [slot, tone]);
const PETALS = tones('accent', -0.84, -0.66, -0.42, -0.18, 0.02, 0.22, 0.46, 0.74);
const GREENS = tones('tint1', -0.75, -0.6, -0.46, -0.32, -0.18, -0.04, 0.1, 0.3);
const EMBERS = [...tones('tint2', -0.5, -0.3, -0.12, 0.06), ...tones('copper', -0.05), ...tones('tint3', -0.12, 0.06, 0.28)];
const FROST: readonly Tint[] = [...tones('gunmetal', -0.2, 0.05, 0.34), ['steel', -0.22], ['glass', -0.22], ['steel', 0.05], ['glass', 0.25], ['chalk', 0]];
const LACQUER = [...tones('tint2', -0.72, -0.56, -0.36, -0.16, 0, 0.12), ...tones('accent', -0.14, 0.14)];
const PINE = [...tones('board', -0.3, -0.05), ...tones('tint1', -0.72, -0.6, -0.46, -0.3)];

/** Una chioma: il livello sceglie il tono, il caso mescola appena le tessere. */
const leaves = (spring: readonly Tint[], summer: readonly Tint[], autumn: readonly Tint[]): Kind => (_side, r, level) => {
  const at = clamp((level + 0.5) / 8 + (r - 0.5) * 0.12, 0, 0.999);
  return [pick(spring, at), pick(summer, at), pick(autumn, at), pick(FROST, at)];
};
const blossom = leaves(PETALS, GREENS, EMBERS);
const maple = leaves(LACQUER, GREENS, EMBERS);
const needles: Kind = (side, r, level) => {
  const tint = pick(PINE, clamp((level + 0.5) / 8 + (r - 0.5) * 0.3, 0, 0.999));
  return [tint, tint, tint, side === TOP ? SNOW : tint];
};
const lawn: Kind = (side, r) =>
  side === TOP
    ? [['tint1', -0.06 + r * 0.26], ['tint1', -0.34 + r * 0.24], ['tint3', -0.26 + r * 0.26], ['chalk', -0.06 + r * 0.1]]
    : [['tint1', -0.24 - r * 0.14], ['tint1', -0.5 - r * 0.12], ['copper', -0.2 - r * 0.12], ['chalk', -0.14]];
const soil: Kind = (_side, r) => every('copper', -0.42 - r * 0.24);
/** La roccia ha strati chiari e scuri: la massa resta scura, prugna. */
const rock: Kind = (side, r, level) =>
  level > 5 ? every('gunmetal', (side === LEFT ? -0.12 : -0.34) + r * 0.16) : every('body', (side === LEFT ? 0.16 : level > 3 ? 0.06 : -0.12) - r * 0.14);
const vine: Kind = (_side, r) => [['tint1', -0.3 - r * 0.2], ['tint1', -0.55 - r * 0.15], ['copper', -0.4], ['steel', -0.3]];
const bark: Kind = (side, r) => every('body', (side === TOP ? 0.14 : side === LEFT ? 0.02 : -0.14) - r * 0.16);
const paving: Kind = (side, r) => {
  const tint: Tint = ['cream', (side === TOP ? -0.12 : -0.36) - r * 0.18];
  return [tint, tint, tint, side === TOP ? SNOW : tint];
};
/** Quanto cambia il tono di una faccia che guarda a destra (in ombra) o a sinistra (in luce). */
const turned = (side: number, right: number, left: number): number => (side === RIGHT ? right : side === LEFT ? left : 0);
/** Nuvole: cresta bianca, fronte rosa, base rosa scuro. Così ogni fila stacca da quella dietro. D'inverno l'orlo gela. */
const cloud: Kind = (side, r, level) => {
  if (side === TOP) return level > 3 ? every('chalk', -0.02) : every('accent', 0.8);
  const tone = -0.96 + (level / 7) * 1.28 + (r - 0.5) * 0.09 + turned(side, -0.28, 0.2);
  const tint: Tint = ['accent', tone];
  return [tint, ['accent', tone + 0.06], level > 4 ? tint : ['copper', tone * 0.7 + 0.12], level > 5 ? ['steel', tone * 0.5 + 0.12] : ['accent', tone * 0.85 + 0.1]];
};
/** La fila davanti sta in ombra, come una ribalta: chiude il quadro in basso e fa spiccare la nuvola che si apre. */
const shadedCloud: Kind = (side, r, level) => {
  if (side === TOP) return level > 3 ? [['accent', 0.1], ['accent', 0.14], ['accent', 0.04], ['chalk', -0.16]] : every('accent', -0.45);
  const tone = -1.28 + (level / 7) * 0.78 + (r - 0.5) * 0.1 + turned(side, -0.2, 0.24);
  return [['accent', tone], ['accent', tone + 0.04], ['accent', tone - 0.04], ['accent', tone + 0.1]];
};
/** Le torri di cumuli lontane stanno dietro al titolo: più scure, altrimenti le lettere bianche ci si perdono. */
const farCloud: Kind = (side, r, level) => every('accent', -0.62 + (level / 7) * 0.86 + (level > 6 ? 0.2 : 0) + (r - 0.5) * 0.08 + turned(side, -0.2, 0.12));
const water: Kind = (_side, r) => {
  const tint = pick<Tint>([['chalk', 0], ['secondary', 0.62], ['glass', 0], ['secondary', 0.42], ['secondary', 0.2], ['glass', -0.2]], r);
  return [tint, tint, tint, pick<Tint>([['chalk', 0], ['glass', 0.3], ['glass', -0.05], ['steel', 0.2]], r)];
};
/** Un colore solo, tutto l'anno. Con `snowy` d'inverno la neve si posa sopra. */
const plain = (slot: SlotName, tone = 0, snowy = false): Kind => (side) => {
  const tint: Tint = [slot, side === TOP ? tone + 0.1 : side === RIGHT ? tone - 0.12 : tone];
  return [tint, tint, tint, snowy && side === TOP ? SNOW : tint];
};

// ------------------------------------------------------------------ costruzioni

type Random = (min?: number, max?: number) => number;

/** Un'isola sospesa: prato che cola, una riga di terra e una punta di roccia a gradoni. Misure in cubi. */
function islet(grid: Grid, rx: number, rz: number, deep: number, rnd: Random, vines = 0.05): void {
  const phase = [rnd(0, 6), rnd(0, 6), rnd(0, 6)] as const;
  const edge = (x: number, z: number): number => {
    const a = Math.atan2(z / rz, x / rx);
    const wobble = Math.sin(a * 2 + phase[0]) * 0.07 + Math.sin(a * 3 + phase[1]) * 0.06 + Math.sin(a * 5 + phase[2]) * 0.04;
    return (Math.abs(x / rx) ** 2.5 + Math.abs(z / rz) ** 2.5) ** 0.4 + wobble;
  };
  for (let x = -rx - 1; x <= rx + 1; x++)
    for (let z = -rz - 1; z <= rz + 1; z++) {
      if (edge(x, z) > 1) continue;
      grid.put(x, -1, z, lawn);
      // La roccia va a colonne di due cubi: da lontano si legge la massa, non il singolo cubo.
      const [bx, bz] = [Math.floor(x / 2) * 2 + 1, Math.floor(z / 2) * 2 + 1];
      const d = Math.min(1, edge(bx, bz));
      const depth = Math.round((1.4 + (1 - d ** 1.5) * deep * (0.82 + 0.3 * Math.sin(bx * 0.9 + phase[1]) * Math.cos(bz * 0.8 + phase[2]))) / 2) * 2;
      const isRim = edge(x + Math.sign(x), z) > 1 || edge(x, z + 1) > 1;
      const drip = isRim && rnd() < 0.3 ? 1 : 0;
      for (let y = 1; y <= depth + 1; y++) grid.put(x, -1 - y, z, y <= drip ? lawn : y <= 1 + drip ? soil : rock, y < 4 ? 7 : y % 6 < 2 ? 6 : y % 6 < 4 ? 4 : 2);
      if (isRim && z > 0 && rnd() < vines) for (let y = 0, long = rnd(2, 6); y < long; y++) grid.put(x, -2 - y, z + (edge(x, z + 1) > 1 ? 1 : 0), vine);
    }
}

/** Un mucchio di chioma: centro, raggi e quanto è più chiaro o più scuro degli altri. */
type Lobe = readonly [x: number, y: number, z: number, rx: number, ry: number, rz: number, light?: number];

/** Una chioma fatta di mucchi: ognuno ha la sua luce, così i volumi si leggono uno per uno. L'ultimo mucchio sta davanti. */
function crown(grid: Grid, lobes: readonly Lobe[], kind: Kind, power = 3): void {
  // La sagoma va a blocchi di due cubi: gradini grandi e poche linee, mentre le tessere restano piccole.
  const coarse = (v: number): number => Math.floor(v / 2) * 2 + 1;
  for (const [cx, cy, cz, rx, ry, rz, light = 0] of lobes)
    for (let x = Math.floor(cx - rx) - 1; x <= cx + rx + 1; x++)
      for (let y = Math.floor(cy - ry) - 1; y <= cy + ry + 1; y++)
        for (let z = Math.floor(cz - rz) - 1; z <= cz + rz + 1; z++) {
          const [dx, dy, dz] = [(coarse(x) - cx) / rx, (coarse(y) - cy) / ry, (coarse(z) - cz) / rz];
          if (Math.abs(dx) ** power + Math.abs(dy) ** power + Math.abs(dz) ** power > 1) continue;
          grid.put(x, y, z, kind, 3.25 + light + (((y + 0.5 - cy) / ry) * 1.1 - ((x + 0.5 - cx) / rx) * 0.55) * 4.4);
        }
}

/** Un torii largo `w`: due pali, la traversa, l'architrave nero con le punte in su. L'origine è a terra, al centro. `aMove` = quanto salta ogni parte. */
function gate(out: Blocks, w: number, mass: number, at: Vec3 = [0, 0, 0], tone = 0): void {
  const [t, h] = [w * 0.085, w * 1.02];
  const [x0, y0, z0] = at;
  const red = plain('tint2', tone);
  const black = plain('rubber', 0.04, true);
  const put = (x: number, y: number, dx: number, dy: number, dz: number, kind: Kind, id: number, glow = 0): void => {
    // Pali e traversa partono insieme, l'architrave si stacca come un cappello.
    const leap = y > h * 1.02 ? 1.5 : id === 3 ? 1.2 : 1;
    out.box([x0 + x, y0 + y, z0], [dx, dy, dz], kind, { mass: mass + id, glow, lamp: 0.16, move: [leap, 0] });
  };
  for (const side of [-1, 1]) {
    put(side * w * 0.38, h / 2, t * 2, h, t * 2, red, 0);
    put(side * w * 0.38, w * 0.05, t * 3, w * 0.1, t * 3, black, 1);
    put(side * w * 0.62, h * 1.15, w * 0.2, h * 0.14, t * 3.3, black, 1);
    // Due lanterne di carta: la sera si accendono una dopo l'altra, su per la scala.
    put(side * w * 0.17, h * 0.53, w * 0.13, w * 0.17, w * 0.13, plain('cream', 0.1), 3, 1);
    put(side * w * 0.17, h * 0.63, w * 0.15, w * 0.035, w * 0.15, black, 1);
  }
  put(0, h * 0.71, w * 0.94, h * 0.1, t * 1.4, red, 0);
  put(0, h * 0.855, t * 1.8, h * 0.2, t, plain('tint3'), 2);
  put(0, h * 0.98, w * 1.1, h * 0.1, t * 2.2, red, 0);
  put(0, h * 1.08, w * 1.2, h * 0.1, t * 3.2, black, 1);
}

/** Un blocco sospeso: prato, terra e due gradini di roccia. */
function slab(out: Blocks, at: Vec3, w: number, d: number, mass: number, lamp = 0): void {
  const [x, y, z] = at;
  const h = w / 2;
  out.block([x - h, y - w * 0.12, z - d / 2], [x + h, y, z + d / 2], lawn, { mass, lamp }, { r: 0.4 });
  out.block([x - h * 0.94, y - w * 0.27, z - d * 0.47], [x + h * 0.94, y - w * 0.12, z + d * 0.47], soil, { mass: mass + 1 }, { r: 0.3 });
  out.block([x - h * 0.72, y - w * 0.48, z - d * 0.36], [x + h * 0.66, y - w * 0.27, z + d * 0.36], rock, { mass: mass + 1 }, { level: 7 });
  out.block([x - h * 0.42, y - w * 0.68, z - d * 0.2], [x + h * 0.3, y - w * 0.48, z + d * 0.2], rock, { mass: mass + 1 }, { level: 3 });
}

/** Una pagoda lontana: `floors` piani che si stringono. */
function tower(out: Blocks, at: Vec3, w: number, floors: number, mass: number): void {
  let [y, side] = [at[1], w];
  for (let i = 0; i < floors; i++) {
    out.box([at[0], y + side * 0.2, at[2]], [side * 0.62, side * 0.4, side * 0.62], plain('tint2', -0.14), { mass });
    for (const k of [-1, 0, 1]) {
      const pane: Vec3 = [at[0] + k * side * 0.17, y + side * 0.2, at[2] + side * 0.32];
      out.box(pane, [side * 0.09, side * 0.2, 0.02], plain('cream', 0.1), { mass: mass + 2, glow: 1 });
    }
    out.box([at[0], y + side * 0.45, at[2]], [side * 1.12, side * 0.1, side * 1.12], plain('secondary', -0.34, true), { mass: mass + 1 });
    out.box([at[0], y + side * 0.54, at[2]], [side * 0.8, side * 0.09, side * 0.8], plain('secondary', -0.18, true), { mass: mass + 1 });
    y += side * 0.57;
    side *= 0.86;
  }
  out.box([at[0], y + w * 0.3, at[2]], [w * 0.05, w * 0.6, w * 0.05], plain('tint3', -0.05), { mass: mass + 2 });
}

/** Un pino a palchi su un'isoletta lontana, con la sua punta di roccia. */
function hermit(out: Blocks, at: Vec3, w: number, mass: number, kind: Kind): void {
  slab(out, at, w, w * 0.8, mass);
  out.box([at[0] - w * 0.08, at[1] + w * 0.3, at[2]], [w * 0.09, w * 0.6, w * 0.09], bark, { mass: mass + 2 });
  for (const [dx, y, s, level] of [[0.14, 0.42, 0.62, 3], [-0.2, 0.64, 0.6, 5], [0.02, 0.86, 0.42, 7]] as const)
    out.box([at[0] + dx * w, at[1] + y * w, at[2]], [s * w, w * 0.13, s * w * 0.7], kind, { mass: mass + 3 }, { level });
}

/** Una lanterna di pietra: la sera la finestrella si accende. */
function stoneLantern(out: Blocks, [x, y, z]: Vec3, s: number, mass: number): void {
  const stone = plain('gunmetal', 0.12, true);
  out.box([x, y + s * 0.06, z], [s * 0.5, s * 0.12, s * 0.5], stone, { mass });
  out.box([x, y + s * 0.3, z], [s * 0.17, s * 0.4, s * 0.17], stone, { mass });
  out.box([x, y + s * 0.66, z], [s * 0.4, s * 0.32, s * 0.4], stone, { mass });
  out.box([x, y + s * 0.66, z + s * 0.2], [s * 0.2, s * 0.2, 0.02], plain('cream', 0.1), { mass: mass + 1, glow: 1 });
  out.box([x, y + s * 0.87, z], [s * 0.66, s * 0.1, s * 0.66], stone, { mass });
  out.box([x, y + s * 0.98, z], [s * 0.3, s * 0.12, s * 0.3], stone, { mass });
}

/** Un numero tra 0 e 1 sempre uguale per lo stesso seme. */
const rndOf = (seed: number): number => Math.abs(Math.sin(seed * 127.1) * 43758.5) % 1;

/**
 * Una carpa di stoffa, con la bocca nell'origine e la coda verso destra: è gonfia davanti e si assottiglia.
 * `aMove` = quanto si è lontani dalla bocca (0-1), fase.
 */
function carp(out: Blocks, [x, y, z]: Vec3, long: number, high: number, skin: readonly [Kind, Kind], phase: number, mass: number): void {
  const profile = [0.86, 1, 1, 0.94, 0.84, 0.7, 0.54, 0.4];
  const part = (d: number, dy: number, dz: number, size: Vec3, kind: Kind, id: number): void => {
    out.box([x + d * long, y + dy, z + dz], size, kind, { mass: mass + id, move: [d, phase] }, { r: rndOf(d + dy) });
  };
  const step = 0.82 / profile.length;
  profile.forEach((h, i) => {
    const d = (i + 0.5) * step;
    part(d, 0, 0, [step * long, h * high, h * high * 0.72], skin[i % 2]!, 0);
    if (i > 1) part(d, -h * high * 0.42, 0, [step * long, h * high * 0.26, h * high * 0.74], plain('chalk', 0), 0);
  });
  part(0, 0, 0, [long * 0.05, high * 1.02, high * 0.86], plain('tint3', 0.05), 1);
  part(-0.03, 0, 0, [0.01, high * 0.66, high * 0.5], plain('rubber', 0), 1);
  for (const side of [-1, 1]) {
    part(0.17, high * 0.12, side * high * 0.36, [high * 0.42, high * 0.42, 0.03], plain('chalk', 0), 2);
    part(0.175, high * 0.12, side * high * 0.38, [high * 0.2, high * 0.2, 0.03], plain('rubber', 0), 3);
    part(0.36, -high * 0.18, side * high * 0.44, [long * 0.13, high * 0.2, 0.03], skin[1], 1);
    part(0.88, side * high * 0.2, 0, [long * 0.12, high * 0.26, high * 0.16], skin[0], 0);
    part(0.965, side * high * 0.36, 0, [long * 0.09, high * 0.3, high * 0.14], skin[1], 0);
  }
  part(0.4, high * 0.56, 0, [long * 0.22, high * 0.16, high * 0.14], skin[1], 0);
}

/** Un'ala aperta di gru, verso `side`: quattro tavole, le ultime penne nere. `aMove` = distanza dal corpo, lato. */
function wing(out: Blocks, side: number, mass: number, at: Vec3 = [0, 0, 0], s = 1): void {
  for (let k = 0; k < 4; k++) {
    const reach = 0.14 + k * 0.18;
    const wide = [0.36, 0.38, 0.32, 0.22][k]!;
    const mark: Mark = { mass, move: [(reach - 0.05) * s, side] };
    const z = at[2] + side * reach * s;
    out.box([at[0] - k * 0.03 * s, at[1], z], [wide * s, 0.035 * s, 0.18 * s], plain('chalk', -k * 0.04), mark);
    const tip = at[0] - (wide / 2 + 0.05 + k * 0.03) * s;
    out.box([tip, at[1], z], [0.12 * s, 0.032 * s, 0.17 * s], plain(k > 1 ? 'rubber' : 'steel'), { ...mark, mass: mass + 1 });
  }
}

export function create({ kit, materials, rig, emit, reducedMotion }: SetContext): HubSet {
  const u = materials.uniforms;
  const rnd = random(16);

  // ---------------------------------------------------------------- stagione, ora e onda
  const oneHot = (i: number, into = new THREE.Vector4()): THREE.Vector4 => into.set(Number(i === 0), Number(i === 1), Number(i === 2), Number(i === 3));
  const seasonFrom = uniform(oneHot(0));
  const seasonTo = uniform(oneHot(0));
  const seasonAge = uniform(99);
  const hourFrom = uniform(oneHot(1));
  const hourTo = uniform(oneHot(1));
  const hourAge = uniform(99);
  /** Secondi dall'arrivo: i cubi si montano uno per uno. */
  const born = uniform(99);
  const clock = uniform(0);
  /** Il tempo del vento: corre quando si alza una raffica. */
  const breeze = uniform(0);
  /** Quanto è forte la raffica: gonfia le carpe, piega le chiome, ingrossa i petali. */
  const gust = uniform(0);
  /** Il puntatore sul piano dell'oggetto, e quanto è presente. */
  const finger = uniform(new THREE.Vector4());
  /** L'onda di un colpo nel mare di nuvole: da dove, da quanto e quanto forte. */
  const ripple = uniform(new THREE.Vector4(0, 0, 99, 0));

  const blend = (weights: Vec4Node, colors: Four<Vec3Node>): Vec3Node =>
    v3(colors[0].mul(weights.x).add(colors[1].mul(weights.y)).add(colors[2].mul(weights.z)).add(colors[3].mul(weights.w)));
  const palette = (tints: Four<Tint>): Four<Vec3Node> => tints.map(([slot, tone]) => kit.tone(slot, tone)) as unknown as Four<Vec3Node>;
  const white = v3(vec3(1));
  const veiled = (slot: SlotName, tone: number, amount: number): Vec3Node => v3(mix(white, kit.tone(slot, tone), amount));
  /** Alba, giorno, tramonto e notte moltiplicano ogni colore. Le facce in alto prendono il cielo, quelle in piedi l'ombra colorata. */
  const skylight: Four<Vec3Node> = [veiled('tint3', 0.55, 0.6), white, veiled('tint3', 0.22, 0.9), v3(kit.tone('steel', -0.28).mul(0.95))];
  const sidelight: Four<Vec3Node> = [
    veiled('copper', 0.62, 0.55),
    white,
    v3(mix(veiled('gunmetal', 0.22, 0.72), kit.tone('accent', -0.2), 0.3)),
    v3(kit.tone('gunmetal', 0.02)),
  ];
  const airs: Four<Vec3Node> = [
    v3(mix(kit.tone('tint3', 0.62), kit.tone('accent', 0.55), 0.45)),
    kit.tone('accent', -0.02),
    v3(mix(kit.tone('copper', 0.1), kit.tone('accent', -0.3), 0.55)),
    v3(mix(kit.tone('body', 0.05), kit.tone('accent', -0.5), 0.42)),
  ];

  /** Il colore del sole, o della luna. */
  const faces: Four<Tint> = [['tint3', 0.44], ['tint3', 0.06], ['tint2', 0.16], ['accent', 0.42]];
  /** Dove sta in ogni ora: x, y e mezzo lato, in mezze altezze dello schermo. */
  const DISCS: Four<Vec3> = [
    [-0.12, 0.06, 0.56],
    [-0.05, 0.27, 0.71],
    [-0.02, 0.08, 0.7],
    [0, 0.36, 0.5],
  ];
  const discFrom = uniform(new THREE.Vector3(...DISCS[1]));
  const discTo = uniform(new THREE.Vector3(...DISCS[1]));

  // ---------------------------------------------------------------- vernice dei cubi
  const cube = attribute<'vec4'>('aCube', 'vec4');
  const bake = attribute<'vec4'>('aBake', 'vec4');
  const move = attribute<'vec2'>('aMove', 'vec2');

  interface Matter {
    /** Un movimento proprio: riceve centro del cubo e scarto del vertice, in coordinate del pezzo. */
    move?: (center: Vec3Node, offset: Vec3Node) => Vec3Node;
    /** Il movimento porta i cubi lontano da dove sono costruiti: il puntatore li cerca dove sono arrivati. */
    wanders?: boolean;
    /** Prende l'ombra dell'oggetto. */
    shadow?: boolean;
    /** Sotto il sole si accende la scia, come sul mare: un cubo sì e uno no. */
    glade?: boolean;
    /** Luce accesa da fuori, 0-1, oltre a quella della sera. */
    light?: FloatNode;
    /** Resta com'è mentre l'arrivo monta i cubi. */
    whole?: boolean;
    /** Quanto sta comunque in luce: le figure bianche restano bianche anche girandosi. */
    bright?: number;
  }

  /** 0-1: quanto un punto del set sta vicino alla linea che va dall'occhio al puntatore. */
  const nearness = (world: Vec3Node): FloatNode => {
    const ray = finger.xyz.sub(cameraPosition);
    const reach = world.z.sub(cameraPosition.z).div(min(ray.z, -0.01));
    return f(fade(0.1, 1.2, length(world.xy.sub(cameraPosition.xy.add(ray.xy.mul(reach)))).div(max(reach, 0.01))).mul(finger.w));
  };

  /** Il materiale di tutto ciò che è fatto di cubi. */
  const matter = (options: Matter = {}): THREE.MeshBasicNodeMaterial => {
    const seasonFlip = step(cube.w, seasonAge);
    const hourFlip = step(cube.w, hourAge);
    const season = v4(mix(seasonFrom, seasonTo, seasonFlip));
    const hour = v4(mix(hourFrom, hourTo, hourFlip));
    const crest = (age: FloatNode, flip: FloatNode): FloatNode => f(clampNode(float(1).sub(age.sub(cube.w).div(0.5)), 0, 1).mul(flip));
    const flash = f(max(crest(f(seasonAge), f(seasonFlip)), crest(f(hourAge), f(hourFlip))));

    // Intorno al puntatore i cubi si staccano dalla massa: si sporgono, ognuno del suo, e prendono il loro contorno.
    const world = modelWorldMatrix.mul(vec4(options.wanders ? options.move!(v3(cube.xyz), v3(vec3(0))) : cube.xyz, 1)).xyz;
    const near = nearness(v3(world));
    const own = fract(cube.w.mul(43.7));
    const touch = near.mul(own.mul(0.8).add(0.2));
    const seed = bake.w.add(step(0.3, near).mul(own).mul(40));
    // Chiazze d'ombra che attraversano piano l'arcipelago, un cubo alla volta: qualche nuvola passa davanti al sole.
    const patches = sin(world.x.mul(0.52).add(clock.mul(0.34)))
      .add(sin(world.z.mul(0.42).sub(world.x.mul(0.23)).add(clock.mul(0.21))))
      .add(sin(world.y.mul(0.47).sub(clock.mul(0.15))));
    const overcast = step(0.95, patches.add(own.mul(0.3))).mul(1 - (options.bright ?? 0));
    const grow = clampNode(born.sub(cube.w.mul(0.3)).div(0.28), 0, 1);
    const built = options.whole ? float(1) : grow.mul(float(1).add(sin(grow.mul(Math.PI)).mul(0.35)));
    const size = float(1).add(flash.mul(flash).mul(0.5)).add(touch.mul(0.6)).mul(built);
    const offset = v3(positionGeometry.sub(cube.xyz).mul(size));
    const position = options.move ? options.move(v3(cube.xyz), offset) : v3(cube.xyz.add(offset));

    const slot = int(dot(attribute<'vec4'>('aSlots', 'vec4'), season).add(0.5));
    const tone = f(dot(attribute<'vec4'>('aTones', 'vec4'), season).add(flash.mul(0.5)).add(touch.mul(0.3)).sub(overcast.mul(0.3)));
    const sun = mix(blend(hour, sidelight), blend(hour, skylight), step(0.5, attribute<'vec3'>('normal', 'vec3').y));
    const light = v3(mix(sun, white, (options.bright ?? 0) * 0.7));
    const band = (bank: typeof u.palLit, name: string): Vec3Node => v3(varying(v3(materials.shift(v3(bank.element(slot)), tone).mul(light)), name));
    const lit = band(u.palLit, 'vCubeLit');
    const mid = band(u.palMid, 'vCubeMid');
    const shade = band(u.palShade, 'vCubeShade');
    const air = v3(varying(blend(hour, airs), 'vCubeAir'));

    // La scia corre dal sole all'occhio, e lo segue quando ci si sporge.
    const sunX = mix(discFrom, discTo, hourFlip).x.mul(SKY_HALF);
    const middle = mix(sunX, cameraPosition.x, world.z.sub(SKY_Z).div(cameraPosition.z.sub(SKY_Z)));
    const aside = abs(world.x.sub(middle)).div(float(7.1).sub(world.z).mul(0.3443));
    // Da vicino brillano solo le creste, lontano la scia prende tutto.
    const crests = mix(fade(-13, -4, world.z).mul(0.4).add(0.12), 0.95, step(0.5, attribute<'vec3'>('normal', 'vec3').y));
    const glint = step(float(1).sub(fade(0.16, 0.62, aside).mul(1.02)), fract(cube.w.mul(17.3))).mul(crests);
    const sunny = v3(varying(blend(hour, palette(faces)), 'vCubeSunny'));
    // Tre numeri in un viaggio solo: dal vertice al frammento WebGPU fa passare sedici cose in tutto.
    const traits = v3(varying(v3(vec3(seed, dot(hour, vec4(0.35, 0, 0.8, 1)), options.glade ? glint : 0)), 'vCubeTraits'));
    const [evening, trail] = [traits.y, traits.z];

    const color = Fn(() => {
      // La grana sta sulla faccia, e ogni cubo ne prende un pezzo suo: sembrano tessere dipinte una per una.
      const n = abs(normalLocal);
      const p = positionGeometry;
      const flat = select(n.y.greaterThan(0.5), p.xz, select(n.x.greaterThan(0.5), p.zy, p.xy));
      const wide = kit.grain(v2(flat.mul(0.15).add(fract(cube.w.mul(7.31))))).toVar();
      const fine = kit.grain(v2(flat.mul(vec2(0.5, 0.62)).add(fract(cube.w.mul(3.77))))).toVar();
      const ndl = dot(normalize(normalWorld), normalize(u.keyLightDir)).add(options.bright ?? 0).add(wide.g.sub(0.5).mul(0.26)).add(fine.g.sub(0.5).mul(0.18));
      const toon = mix(mix(shade, mid, smoothstep(-0.2, -0.12, ndl)), lit, smoothstep(0.24, 0.32, ndl)).toVar();
      const wash = wide.r.sub(0.5).mul(0.2).add(fine.g.sub(0.5).mul(0.16)).add(1);
      const dry = smoothstep(0.7, 0.88, fine.g).mul(smoothstep(0.24, 0.32, ndl)).mul(0.1);
      // Gli angoli chiusi si scuriscono a gradini, col confine mosso dal pennello.
      const corner = bake.x.add(fine.r.sub(0.5).mul(0.3));
      const deep = float(1).sub(smoothstep(0.5, 0.62, corner)).mul(0.5).add(float(1).sub(smoothstep(0.8, 0.9, corner)).mul(0.22));
      const gloom = v3(mix(shade, kit.tone('accent', -0.55).mul(0.8), 0.4));
      let painted = mix(mix(toon.mul(wash), lit.mul(1.3).add(0.08), dry.mul(1.6)), gloom, deep);
      if (options.shadow) painted = mix(painted, gloom, materials.castShadow(f(fine.g)).mul(0.62));
      const far = positionView.z.negate().sub(u.back).sub(10).div(21).add(wide.r.sub(0.5).mul(0.05)).clamp(0, 1);
      let airy = mix(painted, air, far.pow(0.75).mul(0.88));
      if (options.glade) airy = mix(airy, sunny.mul(wash).mul(1.08), trail.mul(0.8));
      const warm = kit.tone('tint3', 0.12);
      const lamplit = airy.add(warm.mul(lit.add(0.12)).mul(bake.z.mul(evening).mul(1.5)));
      const on = options.light ? clampNode(bake.y.mul(evening).add(options.light), 0, 1) : bake.y.mul(evening);
      return mix(lamplit, warm.mul(1.25).add(0.05), on);
    })();
    const material = kit.custom(v3(color), { airy: false, position });
    material.mrtNode = materials.layer('set', f(traits.x));
    return material;
  };

  const solid = matter();
  /** Le file di nuvole: ogni cubo scorre e, uscito da un lato, rientra dall'altro. `aMove` = velocità, giro. */
  const drift = matter({
    wanders: true,
    glade: true,
    shadow: true,
    whole: true,
    move: (center, offset) => {
      const span = move.y;
      const x = mod(center.x.add(clock.mul(move.x)).add(span.mul(0.5)), span).sub(span.mul(0.5));
      const far = length(vec2(x, center.z).sub(ripple.xy));
      const swell = exp(far.sub(ripple.z.mul(9)).pow(2).mul(-0.7)).mul(ripple.w);
      // Sotto il puntatore le colonne salgono come i tasti di un organo, ognuna del suo.
      const key = fract(center.x.mul(7.13).add(center.z.mul(3.71)));
      const lift = nearness(v3(vec3(x, center.yz))).mul(key).mul(center.z.mul(-0.09).add(0.8));
      return v3(vec3(x, center.y.add(swell).add(lift), center.z).add(offset));
    },
  });
  /** Le chiome: il vento le muove, uno scossone le fa vibrare cubo per cubo. */
  const shaken = f(userData('shaken', 'float'));
  const leafy = matter({
    move: (center, offset) => {
      const id = fract(cube.w.mul(91.7)).mul(6.283);
      const tremble = vec3(sin(id.add(clock.mul(31))), cos(id.mul(3).add(clock.mul(27))), sin(id.mul(5).add(clock.mul(23)))).mul(shaken).mul(0.16);
      // Il vento si calcola sui vertici, che due cubi vicini hanno in comune: così la chioma non si apre in fessure.
      const at = center.add(offset.mul(shaken.mul(0.22).add(1)));
      const sway = sin(clock.mul(0.9).add(at.y.mul(0.5)).add(at.x.mul(0.3))).mul(at.y.max(0)).mul(gust.mul(0.03).add(0.014)).mul(u.wind.x);
      return v3(at.add(tremble).add(vec3(sway, 0, 0)));
    },
  });
  /** L'acqua cade a scatti di un cubetto, ogni colonna col suo passo. `aMove` = quota da cui parte, lunghezza del salto. */
  const [CUBE, DROP] = [0.3, 0.15];
  const falling = matter({
    move: (center, offset) => {
      const pace = fract(center.x.mul(5.37)).mul(5).add(9);
      const fall = mod(move.x.sub(center.y).add(floor(clock.mul(pace)).mul(DROP)), move.y);
      const melt = fade(f(move.y.mul(0.76)), move.y, fall);
      return v3(vec3(center.x, move.x.sub(fall), center.z).add(offset.mul(melt)));
    },
  });

  /** I torii: ogni parte sale di `hop` per il suo peso, il blocco sotto resta dov'è. */
  const hop = f(userData('hop', 'float'));
  const hopping = matter({ move: (center, offset) => v3(center.add(offset).add(vec3(0, hop.mul(move.x), 0))) });

  const show = (piece: SetPiece, blocks: Blocks, material: THREE.Material = solid): THREE.Mesh => {
    const mesh = piece.mesh(blocks.geometry(), material);
    mesh.frustumCulled = false;
    Object.assign(mesh.userData, { shaken: 0, flap: 0, hop: 0 });
    return mesh;
  };
  /** Un segno nuovo per il disegno. Con `n` ne prende altrettanti di fila e restituisce il primo. */
  const mass = (n = 1): number => {
    const first = kit.nextSeed();
    for (let i = 1; i < n; i++) kit.nextSeed();
    return first;
  };
  /** Un segno per ogni pelle che la massa contiene. */
  const masses = (): ((kind: Kind) => Mark) => {
    const known = new Map<Kind, Mark>();
    const ground = { mass: mass() };
    known.set(soil, ground).set(rock, ground);
    return (kind) => {
      if (!known.has(kind)) known.set(kind, { mass: mass() });
      return known.get(kind)!;
    };
  };

  // ---------------------------------------------------------------- cielo a tessere
  const TILE = 0.074;
  const skies: Four<Four<Tint>> = [
    [['tint3', 0.7], ['copper', 0.62], ['accent', 0.5], ['accent', 0.2]],
    [['accent', 0.62], ['accent', 0.2], ['accent', -0.14], ['accent', -0.42]],
    [['tint3', 0.3], ['copper', 0.24], ['accent', -0.12], ['accent', -0.6]],
    [['accent', -0.6], ['body', 0.12], ['body', -0.16], ['rubber', 0.02]],
  ];
  const rings: Four<Tint> = [['chalk', 0], ['tint3', 0.55], ['tint3', 0.2], ['accent', -0.35]];
  /** Da quanto il sole ha risposto ai torii: gli aloni si allargano. */
  const pulse = uniform(99);
  kit.sky({
    stops: [{ at: 0, slot: 'accent' }],
    over: (at) => {
      const cell = floor(at.div(TILE)).toVar();
      const mid = cell.add(0.5).mul(TILE).toVar();
      const r = hash(cell.x.add(200).add(cell.y.add(200).mul(401))).toVar();
      const flip = step(length(mid).mul(0.9).add(0.35).add(r.mul(0.35)), hourAge).toVar();
      const hour = v4(mix(hourFrom, hourTo, flip)).toVar();
      const broad = kit.grain(v2(mid.mul(vec2(0.17, 0.3))));
      const height = mid.y.add(broad.r.sub(0.5).mul(0.3)).add(broad.g.sub(0.5).mul(0.16)).add(0.12);
      const level = floor(height.mul(9)).div(9).toVar();
      const stop = (i: number): Vec3Node => blend(hour, palette(skies.map((sky) => sky[i]!) as unknown as Four<Tint>));
      const color = mix(mix(mix(stop(0), stop(1), smoothstep(0, 0.34, level)), stop(2), smoothstep(0.3, 0.62, level)), stop(3), smoothstep(0.62, 1.02, level)).toVar();
      // Le stelle sono tessere piccole, e respirano piano.
      const lucky = fract(r.mul(57.3)).toVar();
      const twinkle = sin(clock.mul(0.7).add(lucky.mul(40))).mul(0.5).add(0.5);
      const inner = abs(at.div(TILE).sub(cell).sub(0.5));
      const star = step(max(inner.x, inner.y), twinkle.mul(0.1).add(0.12)).mul(step(0.88, r)).mul(smoothstep(0.05, 0.3, mid.y)).mul(hour.w);
      color.assign(mix(color, kit.tone('tint3', 0.6), star));

      const disc = mix(discFrom, discTo, flip).toVar();
      const from = mid.sub(disc.xy).div(disc.z).toVar();
      const away = abs(from);
      const square = f(max(max(away.x, away.y), away.x.add(away.y).mul(0.6))).toVar();
      const ring = blend(hour, palette(rings));
      for (const [reach, amount] of [[2.05, 0.14], [1.66, 0.2], [1.3, 0.34]] as const) color.assign(mix(color, ring, float(1).sub(step(reach, square)).mul(amount)));
      // Il sole si scioglie in basso, tessera per tessera; la luna resta intera.
      const melted = step(fade(-1.1, -0.15, from.y).mul(1.1), r.mul(0.86).add(0.1));
      const whole = max(melted, hour.w);
      const face = mix(blend(hour, palette(faces)), ring, step(0.9, lucky).mul(0.4).add(fade(-0.8, 0.2, from.y).mul(0.35)));
      color.assign(mix(color, face, float(1).sub(step(1, square)).mul(whole)));
      const front = square.sub(1).sub(pulse.mul(1.5));
      color.assign(mix(color, kit.tone('tint3', 0.7), exp(front.mul(front).mul(-26)).mul(fade(0.6, 1.6, pulse)).mul(0.75)));
      const stroke = kit.grain(v2(at.mul(vec2(0.42, 0.6)).add(r.mul(0.21))));
      return v3(color.mul(stroke.g.sub(0.5).mul(0.16).add(r.sub(0.5).mul(0.05)).add(1)));
    },
  });

  // ---------------------------------------------------------------- mare di nuvole
  /** Una fila di cumuli a gradoni: `cell` è il lato dei cubi, `tall` l'altezza dei cumuli in cubi, `heaps` quanti in un giro. */
  const row = (out: Blocks, z: number, y: number, cell: number, columns: number, heaps: number, tall: number, speed: number, kind: Kind, low = 4): void => {
    const terraces = 5;
    const grid = new Grid([-columns / 2, -low, -terraces], [columns, low + tall + 3, terraces]);
    // Ogni cumulo è una cupola grande con due guance più basse e una pancia davanti.
    const domes: { at: number; wide: number; high: number; front: boolean }[] = [];
    for (let i = 0; i < heaps; i++) {
      const at = ((i + 0.5 + rnd(-0.16, 0.16)) / heaps) * columns;
      const [wide, high] = [(columns / heaps) * rnd(0.3, 0.42), tall * rnd(0.6, 1)];
      domes.push({ at, wide, high, front: false });
      for (const side of [-1, 1]) domes.push({ at: at + side * wide * rnd(0.7, 1), wide: wide * rnd(0.55, 0.8), high: high * rnd(0.35, 0.6), front: rnd() < 0.6 });
      domes.push({ at: at + wide * rnd(-0.5, 0.5), wide: wide * rnd(0.5, 0.7), high: high * rnd(0.3, 0.46), front: true });
    }
    for (let i = 0; i < columns; i++)
      for (let k = 0; k < terraces; k++) {
        let crest = 0;
        for (const dome of domes) {
          if (dome.front ? k < 1 : k > 2) continue;
          const d = Math.abs(((i + 0.5 - dome.at + columns * 1.5) % columns) - columns / 2) / dome.wide;
          if (d < 1) crest = Math.max(crest, dome.high * Math.sqrt(1 - d * d) * (dome.front ? 1.1 - k * 0.14 : 1 - k * 0.1));
        }
        const top = Math.round(crest) - (k === terraces - 1 ? 1 : 0);
        for (let j = -low; j <= top; j++) grid.put(i - columns / 2, j, k - terraces, kind, 7 - (top - j) * 2.6);
      }
    const mark: Mark = { mass: mass(), move: [speed, columns * cell] };
    grid.emit(out, cell, rnd, () => mark, { origin: [0, y, z] });
  };
  const sea = (name: string, delay: number, entrance: 'rise' | 'back', rows: (out: Blocks) => void): void => {
    const piece = kit.piece(name, { entrance, delay, loose: 0 });
    const out = new Blocks([0, 0, 0], 0, 'slides');
    rows(out);
    show(piece, out, drift);
  };
  sea('nuvole-lontane', 0.3, 'back', (out) => {
    row(out, -26, -2.4, 0.95, 72, 6, 6, 0.05, farCloud);
    row(out, -22, -3, 0.8, 72, 7, 5, 0.09, farCloud);
    row(out, -17, -3.2, 0.6, 76, 8, 5, 0.14, cloud);
  });
  sea('nuvole', 0.18, 'rise', (out) => {
    row(out, -12.6, -3.5, 0.48, 76, 8, 5, 0.2, cloud);
    row(out, -9.2, -3.7, 0.4, 74, 8, 5, 0.27, cloud);
    row(out, -6.4, -3.95, 0.33, 76, 9, 6, 0.36, cloud);
  });
  sea('nuvole-vicine', 0.05, 'rise', (out) => {
    row(out, -4.3, -3.75, 0.28, 80, 8, 7, 0.46, cloud);
    row(out, -1.8, -3.22, 0.22, 84, 8, 4, 0.6, shadedCloud);
    // Questa si vede solo dal telefono, dove l'inquadratura scende di più.
    row(out, 0.6, -4.15, 0.3, 48, 6, 4, 0.8, shadedCloud, 7);
  });

  // ---------------------------------------------------------------- isole
  /** Ciò che galleggia: respira piano, e si allontana quando si alzano i piani della pagoda. */
  const floating: { groups: THREE.Group[]; phase: number; amount: number; spread: Vec3 }[] = [];
  const adrift = (groups: THREE.Group[], amount: number, spread: Vec3): void => void floating.push({ groups, phase: rnd(0, 6), amount, spread });

  interface Isle {
    at: Vec3;
    yaw: number;
    delay: number;
    u?: number;
    apart?: Vec3;
    /** Etichetta del tocco: toccare il prato scuote l'albero che ci cresce sopra. */
    tap?: string;
  }
  /** Riempie un'isola: `fall` vi scava una cascata. Restituisce le luci che la sera la rischiarano. */
  type Builder = (grid: Grid, out: Blocks, fall: (x: number, wide: number, long: number) => void) => readonly Vec3[] | void;
  const island = (name: string, { at, yaw, delay, u: side = CUBE, apart = [0, 0, 0], tap }: Isle, build: Builder): SetPiece => {
    const piece = kit.piece(name, { at, rot: [0, yaw, 0], entrance: 'rise', delay, apart, loose: 0.7, tap });
    const out = new Blocks(at, yaw);
    const grid = new Grid([-16, -18, -12], [40, 44, 24]);
    const flows = new Blocks(at, yaw);
    let isWet = false;
    const wet = mass();
    const lamps = build(grid, out, (x, wide, long) => {
      isWet = true;
      // L'acqua scorre in un solco del prato e salta dal punto più sporgente del bordo.
      let z = 11;
      while (z > -10 && !Array.from({ length: wide }, (_, i) => grid.has(x + i, -1, z - 1)).some(Boolean)) z--;
      grid.fill([x, -1, z - 6], [x + wide - 1, -1, z - 1], water);
      const [columns, rows] = [Math.round((wide * side) / DROP), Math.round((long * CUBE) / DROP)];
      const w = (wide * side) / columns;
      for (let i = 0; i < columns; i++)
        for (let j = 0; j < rows; j++) {
          if (j > 3 && rnd() < 0.04 + (j / rows) * 0.34) continue;
          const drop: Vec3 = [x * side + (i + 0.5) * w, (-j - 0.5) * DROP, (z + 0.42) * side];
          flows.box(drop, [w * 0.98, DROP, side * 0.84], water, { mass: wet, move: [-0.5 * DROP, rows * DROP] }, { r: rnd() });
        }
    });
    grid.emit(out, side, rnd, masses(), { lamps: lamps ?? [] });
    show(piece, out);
    if (isWet) show(piece, flows, falling);
    return piece;
  };
  const trees: { piece: SetPiece; mesh: THREE.Mesh; shake: Spring; home: Vec3; reach: Vec3 }[] = [];
  const canopy = (name: string, { at, yaw, delay, tap }: Isle, lobes: readonly Lobe[], kind: Kind, lanterns: readonly Vec3[], power?: number): SetPiece => {
    const piece = kit.piece(name, { at, rot: [0, yaw, 0], entrance: 'grow', delay, loose: 1.3, tap });
    const out = new Blocks(at, yaw);
    const low = [0, 1, 2].map((k) => Math.floor(Math.min(...lobes.map((l) => l[k]! - l[k + 3]!))) - 1) as [number, number, number];
    const high = [0, 1, 2].map((k) => Math.ceil(Math.max(...lobes.map((l) => l[k]! + l[k + 3]!))) + 1) as [number, number, number];
    const grid = new Grid(low, [high[0] - low[0], high[1] - low[1], high[2] - low[2]]);
    crown(grid, lobes, kind, power);
    const lit = lanterns.map(([x, y, z]): Vec3 => [x * CUBE, y * CUBE, z * CUBE]);
    grid.emit(out, CUBE, rnd, masses(), { lamps: lit });
    const [paper, iron] = [mass(), mass()];
    for (const [x, y, z] of lit) {
      out.box([x, y, z], [0.3, 0.36, 0.3], plain('tint2', 0.06), { mass: paper, glow: 0.9 });
      for (const side of [-1, 1]) out.box([x, y + side * 0.2, z], [0.22, 0.06, 0.22], plain('rubber', 0.05), { mass: iron });
      out.box([x, y + 0.55, z], [0.03, 0.7, 0.03], plain('rubber', 0.05), { mass: iron });
      out.box([x, y - 0.3, z], [0.05, 0.16, 0.05], plain('tint3', 0), { mass: iron });
    }
    const mesh = show(piece, out, leafy);
    // Da dove partono i petali quando la si scuote: il centro e le misure della chioma.
    const [x, y] = [((low[0] + high[0]) / 2) * CUBE, ((low[1] + high[1]) / 2) * CUBE];
    const home: Vec3 = [at[0] + x * Math.cos(yaw), at[1] + y, at[2] - x * Math.sin(yaw)];
    trees.push({ piece, mesh, shake: new Spring({ stiffness: 90, damping: 5 }), home, reach: [(high[0] - low[0]) * CUBE, (high[1] - low[1]) * CUBE, 1.6] });
    return piece;
  };
  /** Un ramo a gradini tra due punti. */
  const branch = (grid: Grid, a: Vec3, b: Vec3, thick = 1): void => {
    const steps = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    for (let i = 0; i <= steps; i++) {
      const at = [0, 1, 2].map((k) => Math.round(a[k]! + ((b[k]! - a[k]!) * i) / steps)) as [number, number, number];
      grid.fill(at, [at[0] + thick - 1, at[1] + thick - 1, at[2]], bark);
    }
  };

  // Il ciliegio gigante, a sinistra: un ramo attraversa il sole.
  const cherryPlace: Isle = { at: spot(0.075, 0.645, -7.3), yaw: 0.14, delay: 0.12, apart: [-0.9, 0, 0], tap: 'Scuoti il ciliegio' };
  const cherryIsle = island('isola-ciliegio', cherryPlace, (grid, out, fall) => {
    islet(grid, 10, 7, 8, rnd);
    grid.fill([-1, 0, -1], [2, 1, 1], bark);
    grid.fill([-1, 2, -1], [1, 9, 1], bark);
    branch(grid, [1, 5, 1], [7, 11, 1], 2);
    branch(grid, [7, 11, 1], [22, 19, 0], 1);
    branch(grid, [-1, 4, 1], [-8, 9, 1], 2);
    fall(5, 2, 11);
    stoneLantern(out, [2.2, 0, 1.3], 0.62, mass(2));
    return [[2.2, 0.5, 1.6], [1.62, 1.08, 1.2], [2.58, 1.6, 0.9], [0.72, 1.38, 1.5]];
  });
  const cherryTree = canopy('ciliegio', { ...cherryPlace, delay: 0.3 }, [
    // Dietro, in ombra.
    [1, 13.4, -3, 9.4, 5.6, 3, -2],
    [9, 16.4, -3, 5.4, 3.6, 3, -1.6],
    // I mucchi grandi.
    [-6, 16.6, 0, 6, 4.4, 4],
    [3.6, 18.6, 0, 5.8, 3.8, 4, 0.4],
    [-5.4, 9.4, 1, 5.2, 3, 4, -0.3],
    [3.2, 11.4, 1.6, 4.4, 3, 3.4],
    [9.4, 14, 0.8, 3.4, 2.4, 2.8, -0.2],
    [11.4, 19.4, 0, 4, 2.7, 3.2, 0.3],
    // Il ramo che attraversa il sole.
    [16.4, 21, 0, 3.3, 2.3, 2.8],
    [21, 21.4, 0, 2.8, 1.9, 2.4, 0.2],
    [24.6, 19.8, 0, 1.8, 1.3, 1.6],
    // Ciuffi che pendono.
    [7.4, 9, 2.4, 2.2, 1.4, 2, -0.6],
    [-0.8, 6.8, 3, 2.6, 1.5, 2, -0.6],
    [14.6, 16.4, 1.6, 1.8, 1.2, 1.6, -0.4],
    [19.6, 18.2, 1, 1.4, 1.1, 1.4, -0.4],
  ], blossom, [[5.4, 3.6, 4], [8.6, 5.4, 3], [2.4, 4.6, 5]]);
  adrift([cherryIsle.group, cherryTree.group], 0.07, [-1.3, 0.35, 0]);

  // L'acero a palchi, a destra.
  const maplePlace: Isle = { at: spot(0.9, 0.635, -7.8), yaw: -0.46, delay: 0.16, apart: [0.9, 0, 0], tap: "Scuoti l'acero" };
  const mapleIsle = island('isola-acero', maplePlace, (grid, out, fall) => {
    islet(grid, 9, 7, 8, rnd);
    grid.fill([-1, 0, -1], [1, 3, 0], bark);
    grid.fill([-1, 4, -1], [0, 16, 0], bark);
    branch(grid, [0, 3, 0], [5, 6, 1]);
    branch(grid, [-1, 6, 0], [-6, 8, 1]);
    branch(grid, [0, 9, 0], [5, 11, 0]);
    fall(1, 2, 10);
    stoneLantern(out, [-0.36, 0, 1.5], 0.58, mass(2));
    return [[-0.36, 0.5, 1.8], [-1.02, 1.26, 1.2], [-2.64, 1.3, 0.9], [1.08, 1.08, 1.2]];
  });
  const mapleTree = canopy('acero', { ...maplePlace, delay: 0.34 }, [
    [4.4, 6.8, 1, 5.4, 1.8, 4, -0.9],
    [-6, 9.2, 1, 5.6, 1.9, 4.2, -0.4],
    [4.8, 11.8, 0, 5.8, 1.9, 4.2, -0.1],
    [-3.8, 14.6, 0, 5.2, 2, 3.8, 0.2],
    [2, 17.8, 0, 4.2, 1.9, 3, 0.5],
    [-11, 6.6, 2, 1.9, 1.1, 1.8, -0.6],
    [-9.4, 13.2, 1, 1.7, 1.1, 1.6],
  ], maple, [[-3.4, 4.2, 4], [-8.8, 4.4, 3], [3.6, 3.6, 4]], 4);
  adrift([mapleIsle.group, mapleTree.group], 0.06, [1.3, 0.45, 0]);

  // L'isola alta, sopra il titolo: se ne vede la pancia, e l'acqua che cade fino al mare.
  const highPlace: Isle = { at: spot(0.685, 0.085, -13.5), yaw: -0.3, delay: 0.2, u: 0.36, apart: [0.5, 0.6, 0] };
  const highIsle = island('isola-alta', highPlace, (grid, out, fall) => {
    islet(grid, 8, 5, 9, rnd, 0.08);
    stoneLantern(out, [0.9, 0, 1.1], 0.9, mass(2));
    grid.fill([-5, 0, -1], [-5, 3, -1], bark);
    crown(grid, [[-3.6, 3.4, -1, 3, 1.2, 2.4], [-6, 5.4, -1, 3, 1.2, 2.4], [5.6, 0.8, 0, 2, 1.2, 2]], needles, 4);
    fall(-3, 2, 36);
  });

  // ---------------------------------------------------------------- lontananze
  const farther = kit.piece('lontananze', { entrance: 'back', delay: 0.34, loose: 0.3 });
  {
    const out = new Blocks();
    tower(out, spot(0.735, 0.6, -24.5), 3.4, 5, mass(3));
    tower(out, spot(0.225, 0.62, -26), 3, 4, mass(3));
    hermit(out, spot(0.64, 0.565, -20.5), 2.2, mass(4), needles);
    hermit(out, spot(0.79, 0.3, -21), 2.6, mass(4), blossom);
    hermit(out, spot(0.583, 0.125, -24), 2.2, mass(4), needles);
    show(farther, out);
  }

  // ---------------------------------------------------------------- i torii che salgono verso il sole
  const stairs: readonly (readonly [x: number, y: number, z: number, w: number])[] = [
    [0.238, 0.9, -3.1, 1.16],
    [0.262, 0.785, -5, 1.3],
    [0.287, 0.69, -7.2, 1.42],
    [0.313, 0.607, -9.6, 1.55],
    [0.34, 0.535, -12.2, 1.7],
    [0.368, 0.465, -15, 1.85],
    [0.398, 0.395, -18, 2],
    [0.43, 0.325, -21, 2.1],
  ];
  const gates = stairs.map(([x, y, z, w], i) => {
    const at = spot(x, y, z);
    const yaw = -0.16;
    const enter = { entrance: 'drop', delay: 0.22 + i * 0.07, loose: 1.4, apart: [-0.35, 0, 0] } as const;
    const piece = kit.piece(`torii-${i}`, { at, rot: [0, yaw, 0], ...enter, tap: 'Fai saltare i torii' });
    const out = new Blocks(at, yaw);
    slab(out, [0, 0, 0], w * 1.24, w, mass(2), 0.6);
    out.block([-w * 0.2, 0, -w * 0.5], [w * 0.2, w * 0.035, w * 0.5], paving, { mass: mass(), lamp: 0.9 }, { r: rnd() });
    gate(out, w, mass(4), [0, 0, 0], (i % 2) * -0.06);
    const next = stairs[i + 1];
    if (next) {
      // Un sasso a metà strada verso il prossimo.
      const b = spot(next[0], next[1], next[2]);
      const [dx, dy, dz] = [(b[0] - at[0]) * 0.52, (b[1] - at[1]) * 0.5, (b[2] - at[2]) * 0.5];
      const [lx, lz] = [dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw)];
      out.box([lx, dy, lz], [w * 0.5, w * 0.12, w * 0.34], paving, { mass: mass() }, { r: rnd() });
      out.box([lx, dy - w * 0.12, lz], [w * 0.36, w * 0.14, w * 0.24], rock, { mass: mass() }, { level: 5 });
    }
    const mesh = show(piece, out, hopping);
    adrift([piece.group], 0.05 + i * 0.012, [-0.3 - i * 0.12, 0.2 + i * 0.3, 0]);
    return { piece, mesh, w, hop: 0, speed: 0, dip: 0 };
  });

  // ---------------------------------------------------------------- la gru di vedetta, in piedi sulla nuvola a fisarmonica
  /** Dov'è la nuvola, quanto è larga una fetta e di quanto si scosta quando si apre. La gru sta sulla prima: il resto spunta oltre la targhetta. */
  const PUFF = spot(0.392, 1.098, -0.7);
  const [SLICE, SPREAD, PERCH] = [0.24, 0.2, 0.97];
  const perch: Vec3 = [PUFF[0] - 3 * SLICE, PUFF[1] + PERCH, PUFF[2] + 0.02];
  const guard = kit.piece('gru', { at: perch, rot: [0, -0.35, 0], entrance: 'drop', delay: 0.5, loose: 1.5, tap: 'Fai ballare la gru' });
  const flapping = f(userData('flap', 'float'));
  /** Piume: il corpo sta fermo, le ali hanno un angolo solo che si piega di più verso la punta. */
  const winged = matter({
    whole: true,
    bright: 0.55,
    move: (center, offset) => {
      const reach = move.x;
      const at = center.add(offset);
      const angle = flapping.mul(reach.mul(0.9).add(0.55)).mul(step(0.001, reach));
      const span = at.z.abs();
      return v3(vec3(at.x.sub(reach.mul(0.1)), at.y.add(sin(angle).mul(span)), at.z.mul(cos(angle).mul(0.9).add(0.1))));
    },
  });
  {
    const out = new Blocks([0, 0, 0], 0, 'turns');
    const [white, black, red] = [mass(), mass(), mass()];
    const box = (at: Vec3, size: Vec3, slot: SlotName, tone: number, id: number): Blocks => out.box(at, size, plain(slot, tone), { mass: id });
    box([0.02, 0.14, 0.03], [0.032, 0.28, 0.032], 'rubber', 0.1, black);
    box([0.07, 0.24, -0.04], [0.032, 0.1, 0.032], 'rubber', 0.1, black);
    box([0.02, 0.19, -0.04], [0.13, 0.03, 0.032], 'rubber', 0.1, black);
    box([-0.02, 0.37, 0], [0.34, 0.17, 0.2], 'chalk', 0, white);
    box([0.14, 0.41, 0], [0.12, 0.15, 0.16], 'chalk', 0, white);
    box([-0.05, 0.4, 0.11], [0.28, 0.11, 0.03], 'steel', 0.35, red);
    box([-0.22, 0.35, 0], [0.16, 0.12, 0.17], 'rubber', 0.06, black);
    box([-0.31, 0.31, 0], [0.09, 0.09, 0.11], 'rubber', 0.06, black);
    show(guard, out, winged);
  }
  const guardNeck = guard.moving('collo', [0.17, 0.44, 0]);
  {
    const out = new Blocks([0, 0, 0], 0, 'turns');
    const [white, black, red] = [mass(), mass(), mass()];
    const box = (at: Vec3, size: Vec3, slot: SlotName, tone: number, id: number): Blocks => out.box(at, size, plain(slot, tone), { mass: id });
    box([0.02, 0.05, 0], [0.07, 0.12, 0.07], 'rubber', 0.06, black);
    box([0.055, 0.15, 0], [0.065, 0.12, 0.065], 'rubber', 0.06, black);
    box([0.04, 0.23, 0], [0.06, 0.08, 0.06], 'chalk', 0, white);
    box([0.07, 0.3, 0], [0.14, 0.09, 0.09], 'chalk', 0, white);
    box([0.06, 0.357, 0], [0.1, 0.035, 0.08], 'tint2', 0, red);
    box([0.21, 0.29, 0], [0.16, 0.03, 0.03], 'tint3', -0.25, black);
    for (const side of [-1, 1]) box([0.09, 0.31, side * 0.047], [0.025, 0.025, 0.006], 'rubber', 0, red);
    show(guardNeck, out, winged);
  }
  const guardWings = guard.moving('ali', [0.0, 0.44, 0]);
  {
    const out = new Blocks([0, 0, 0], 0, 'turns');
    const id = mass(2);
    for (const side of [-1, 1]) wing(out, side, id, [0, 0, 0], 0.72);
    show(guardWings, out, winged);
    guardWings.group.scale.setScalar(0.001);
  }
  const guardHop = { y: 0, speed: 0 };
  const guardLook = new Spring({ stiffness: 90, damping: 12 });
  const guardBow = new Spring({ stiffness: 130, damping: 9 });

  // Le gru in volo: una grande passa sotto il titolo, tre piccole girano in alto davanti al sole.
  const flyer = kit.piece('gru-in-volo', { entrance: 'none', loose: 0 });
  const flyerOut = new Blocks([0, 0, 0], 0, 'turns');
  {
    const out = flyerOut;
    const [white, black, red] = [mass(), mass(), mass()];
    const box = (at: Vec3, size: Vec3, slot: SlotName, id: number): Blocks => out.box(at, size, plain(slot, 0), { mass: id });
    box([0, 0, 0], [0.56, 0.17, 0.19], 'chalk', white);
    box([0.32, 0.02, 0], [0.14, 0.13, 0.14], 'chalk', white);
    box([0.5, 0.05, 0], [0.26, 0.075, 0.075], 'rubber', black);
    box([0.68, 0.08, 0], [0.14, 0.09, 0.09], 'chalk', white);
    box([0.67, 0.135, 0], [0.1, 0.03, 0.08], 'tint2', red);
    box([0.82, 0.07, 0], [0.16, 0.035, 0.035], 'tint3', black);
    box([-0.32, -0.01, 0], [0.12, 0.11, 0.15], 'rubber', black);
    for (const side of [-1, 1]) box([-0.52, -0.05, side * 0.04], [0.36, 0.028, 0.028], 'rubber', black);
    const id = mass(2);
    for (const side of [-1, 1]) wing(out, side, id, [0.04, 0.06, 0]);
  }
  const birdShape = flyerOut.geometry();
  const birds = [1.9, 1, 0.84, 0.9].map((size, i) => {
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(birdShape, winged);
    mesh.frustumCulled = false;
    mesh.userData.flap = 0;
    group.scale.setScalar(size);
    group.visible = false;
    group.add(mesh);
    flyer.group.add(group);
    return { group, mesh, i };
  });

  // ---------------------------------------------------------------- isoletta: la lanterna dei sedici giardini, le carpe e il ponte
  const isletPlace: Isle = { at: spot(0.708, 0.752, -5.6), yaw: -0.12, delay: 0.24, u: 0.2, apart: [0.6, 0, 0] };
  const isletPiece = island('isoletta', isletPlace, (grid, out) => {
    islet(grid, 5, 4, 6, rnd, 0.08);
    const id = mass(3);
    // Il palo delle carpe, con la girandola d'oro.
    out.box([0.36, 1.2, -0.2], [0.07, 2.4, 0.07], plain('copper', -0.1), { mass: id });
    out.box([0.36, 2.44, -0.2], [0.17, 0.17, 0.17], plain('tint3', 0.1), { mass: id + 1 });
    for (const y of [1.66, 1.06, 0.56]) out.box([0.45, y, -0.2], [0.16, 0.025, 0.025], plain('rubber', 0), { mass: id + 2 });
  });
  /** Le carpe si gonfiano a ondate e ondeggiano dalla bocca alla coda. */
  const silk = matter({
    move: (center, offset) => {
      const [d, phase] = [move.x, move.y];
      const puff = min(sin(clock.mul(1.7).add(phase)).mul(0.5).add(0.5).mul(u.wind.x.min(1.4)).add(gust), 1.4);
      const at = center.add(offset.mul(vec3(1, puff.mul(0.34).add(0.72), puff.mul(0.34).add(0.72))));
      const wave = sin(d.mul(5).sub(clock.mul(5.2)).add(phase)).mul(d).mul(0.13);
      return v3(at.add(vec3(d.mul(-0.05), wave.sub(d.mul(d).mul(float(1).sub(puff)).mul(0.3)), cos(d.mul(4).sub(clock.mul(4.3)).add(phase)).mul(d).mul(0.14))));
    },
  });
  const carps = kit.piece('carpe', { at: isletPlace.at, rot: [0, isletPlace.yaw, 0], entrance: 'grow', delay: 0.42, loose: 1.2, apart: [0.6, 0, 0] });
  {
    const out = new Blocks(isletPlace.at, isletPlace.yaw, 'turns');
    const id = mass(4);
    carp(out, [0.55, 1.66, -0.2], 1.75, 0.47, [plain('rubber', 0.1), plain('body', 0.16)], 0, id);
    carp(out, [0.55, 1.06, -0.2], 1.42, 0.39, [plain('tint2', 0.04), plain('tint2', -0.3)], 1.9, id);
    carp(out, [0.55, 0.56, -0.2], 0.96, 0.28, [plain('secondary', 0.16), plain('secondary', -0.2)], 3.7, id);
    show(carps, out, silk);
  }

  // Quattro piani e quattro finestre: sedici giardini. Il piano è la stagione, la finestra è l'ora; restano accese quelle già viste.
  const lit16 = Array.from({ length: 16 }, () => 0);
  const known = Array.from({ length: 16 }, () => 0);
  const panes = uniformArray(lit16, 'float');
  const glowing = matter({ light: f(varying(f(f(panes.element(int(move.x.add(0.5)))).mul(move.y)), 'vPane')) });
  const lanternAt: Vec3 = [isletPlace.at[0] - 0.42, isletPlace.at[1], isletPlace.at[2] + 0.1];
  const lantern = kit.piece('lanterna', { at: lanternAt, rot: [0, 0.16, 0], entrance: 'rise', delay: 0.3, loose: 1.2, tap: 'Apri la lanterna', apart: [0.6, 0, 0] });
  const FLOOR = 0.36;
  const storeys = [0, 1, 2, 3].map((i) => {
    const part = lantern.moving(`piano-${i}`, [0, i * FLOOR, 0]);
    const out = new Blocks(isletPlace.at, 0.16, 'turns');
    const [wall, pane, roof, core] = [mass(), mass(), mass(), mass()];
    const w = 0.66 - i * 0.05;
    out.box([0, 0.14, 0], [w, 0.28, w], plain('rubber', 0.14), { mass: wall });
    for (const x of [-1, 1]) for (const z of [-1, 1]) out.box([x * w * 0.49, 0.14, z * w * 0.49], [0.05, 0.28, 0.05], plain('rubber', 0.08), { mass: roof });
    for (let k = 0; k < 4; k++) {
      const across = (k - 1.5) * w * 0.225;
      const mark: Mark = { mass: pane, glow: 0.4, move: [i * 4 + k, 1] };
      for (const side of [-1, 1]) out.box([across * side, 0.14, (w / 2 + 0.006) * side], [w * 0.18, 0.2, 0.02], plain('cream', 0.12), mark);
      out.box([-w / 2 - 0.006, 0.14, -across], [0.02, 0.2, w * 0.18], plain('cream', 0.05), mark);
      out.box([w / 2 + 0.006, 0.14, across], [0.02, 0.2, w * 0.18], plain('cream', -0.05), mark);
    }
    out.box([0, 0.3, 0], [w * 1.36, 0.055, w * 1.36], plain('rubber', 0.1, true), { mass: roof });
    out.box([0, 0.342, 0], [w * 1.08, 0.04, w * 1.08], plain('tint2', 0, true), { mass: roof });
    for (const x of [-1, 1]) out.box([x * w * 0.68, 0.225, w * 0.68], [0.05, 0.1, 0.05], plain('tint3', 0), { mass: core });
    // Il cuore di luce: si vede solo quando il piano si alza.
    out.box([0, -0.1, 0], [w * 0.52, 0.22, w * 0.52], plain('tint3', 0.35), { mass: core, glow: 1 });
    if (i === 3) {
      out.box([0, 0.4, 0], [w * 0.7, 0.1, w * 0.7], plain('rubber', 0.1, true), { mass: roof });
      out.box([0, 0.55, 0], [0.06, 0.26, 0.06], plain('tint3', 0.05), { mass: core });
    }
    show(part, out, glowing);
    return { part, open: new Spring({ stiffness: 170, damping: 11 }) };
  });

  // Il ponte rosso ad arco, in cielo: va dall'isola alta a un isolotto nascosto tra i fiori, e si staglia sul sole.
  const bridgeFrom = spot(0.45, 0.13, -13.5);
  const bridgeTo = spot(0.612, 0.122, -13.5);
  const bridge = kit.piece('ponte', { at: bridgeFrom, entrance: 'drop', delay: 0.46, loose: 1, apart: [0.5, 0.6, 0] });
  {
    const out = new Blocks(bridgeFrom);
    const [deck, rail, cap] = [mass(), mass(), mass()];
    const long = bridgeTo[0] - bridgeFrom[0];
    const N = 16;
    const height = (t: number): number => (bridgeTo[1] - bridgeFrom[1]) * t + Math.round(Math.sin(t * Math.PI) * 7) * 0.1;
    for (let i = 0; i < N; i++) {
      const t = (i + 0.5) / N;
      const y = height(t);
      out.box([t * long, y - 0.05, 0], [long / N + 0.01, 0.26, 0.9], plain('tint2', i % 2 ? -0.12 : -0.02, true), { mass: deck });
      for (const side of [-1, 1]) {
        out.box([t * long, y + 0.46, side * 0.44], [long / N + 0.03, 0.09, 0.09], plain('tint2', 0.04, true), { mass: rail });
        if (i % 3 !== 0) continue;
        out.box([t * long, y + 0.3, side * 0.44], [0.12, 0.58, 0.12], plain('tint2', -0.05), { mass: rail });
        out.box([t * long, y + 0.64, side * 0.44], [0.16, 0.13, 0.16], plain('tint3', 0), { mass: cap, glow: 1 });
      }
    }
    slab(out, [-0.7, 0.04, 0], 1.6, 1.5, mass(2));
    show(bridge, out);
  }
  adrift([highIsle.group, bridge.group], 0.1, [0.4, 1.1, 0]);
  adrift([isletPiece.group, carps.group, lantern.group], 0.05, [0.7, 0.22, 0]);

  // ---------------------------------------------------------------- la nuvola a fisarmonica
  const bellows = new Spring({ stiffness: 110, damping: 8 });
  const opened = uniform(0);
  const folding = matter({
    shadow: true,
    glade: true,
    whole: true,
    move: (center, offset) => {
      const pleat = move.y;
      const x = center.x.add(move.x.mul(opened).mul(SPREAD));
      const y = center.y.add(cos(move.x.mul(0.5)).mul(opened).mul(0.3));
      return v3(vec3(x, y, center.z).add(offset.mul(vec3(pleat.mul(opened).mul(SPREAD / 0.016).add(1), 1, 1))));
    },
  });
  const puff = kit.piece('nuvola', { at: PUFF, entrance: 'rise', delay: 0.2, loose: 1.5, tap: 'Apri la nuvola' });
  {
    const out = new Blocks(PUFF, 0, 'turns');
    const cell = 0.12;
    const id = mass();
    const fold = mass();
    const heights = [8, 6, 8, 7, 8, 6, 4];
    heights.forEach((high, i) => {
      const grid = new Grid([0, 0, 0], [2, 9, 4]);
      for (let k = 0; k < 4; k++) {
        const top = Math.round(high * [0.7, 1, 0.8, 0.5][k]!);
        for (let x = 0; x < 2; x++) for (let y = 0; y < top; y++) grid.put(x, y, k, cloud, 7 - (top - 1 - y) * 1.1);
      }
      grid.emit(out, cell, rnd, () => ({ mass: id, move: [i - 3, 0] }), { origin: [(i - 3.5) * SLICE, 0, -2 * cell] });
      if (i === 6) return;
      // Le pieghe colorate restano nascoste finché la nuvola è chiusa.
      const h = Math.min(high, heights[i + 1]!) * cell * 0.74;
      const slot = (['tint2', 'tint3', 'secondary'] as const)[i % 3]!;
      out.box([(i - 2.5) * SLICE, h / 2, -0.04], [0.016, h, cell * 1.6], plain(slot), { mass: fold, move: [i - 2.5, 1] });
    });
    show(puff, out, folding);
  }
  // Dentro ci dorme una carpa.
  const koi = puff.moving('carpa', [0, 0.5, 0]);
  {
    const out = new Blocks([0, 0, 0], 0, 'turns');
    const id = mass(4);
    carp(out, [-0.42, 0, 0], 0.92, 0.3, [plain('chalk', 0), plain('tint2', 0)], 0.6, id);
    show(koi, out, silk);
    koi.group.visible = false;
  }
  let koiAge = 9;

  // ---------------------------------------------------------------- petali, lucciole, foglie, fiocchi
  /** Da quanto ogni chioma si è scossa. */
  const bursts = uniform(new THREE.Vector2(99, 99));
  const flakeTints: Four<readonly [Tint, Tint]> = [
    [['accent', 0.62], ['accent', 0]],
    [['tint3', 0.5], ['tint3', 0.2]],
    [['tint2', 0.05], ['tint3', 0.1]],
    [['chalk', 0.1], ['glass', 0.4]],
  ];
  const chance = (k: number): FloatNode => f(hash(instanceIndex.add(k * 977)));
  const tumble = (p: Vec3Node, a: FloatNode, b: FloatNode): Vec3Node => {
    const y = p.y.mul(cos(a)).sub(p.z.mul(sin(a)));
    const z = p.y.mul(sin(a)).add(p.z.mul(cos(a)));
    return v3(vec3(p.x.mul(cos(b)).sub(y.mul(sin(b))), p.x.mul(sin(b)).add(y.mul(cos(b))), z));
  };
  const flakeSeason = v4(mix(seasonFrom, seasonTo, step(chance(9).mul(1.6), seasonAge)));
  const flakeHour = v4(mix(hourFrom, hourTo, step(chance(9).mul(1.6), hourAge)));
  /** `bright`: quanto resta chiaro anche di notte. */
  const flakeColor = (bright = 0): Vec3Node => {
    const pair = (i: 0 | 1): Vec3Node => blend(flakeSeason, palette(flakeTints.map((tint) => tint[i]) as unknown as Four<Tint>));
    const outside = mix(mix(blend(flakeHour, sidelight), blend(flakeHour, skylight), 0.6), white, bright);
    const lightHere = mix(outside, vec3(1.15), flakeSeason.y);
    return v3(varying(v3(mix(pair(0), pair(1), step(0.55, chance(8))).mul(lightHere).mul(abs(normalLocal.z).mul(0.24).add(0.84))), 'vFlake'));
  };
  /** Un petalo a pixel: tre stecche di due cubetti, quella in mezzo più bassa. Fa la tacca in cima e la punta sotto. */
  const petal = (s: number): THREE.BufferGeometry => {
    const out = new Blocks([0, 0, 0], 0, 'turns');
    const c = s * 0.36;
    for (const k of [-1, 0, 1]) out.box([k * c, c * (k === 0 ? -0.5 : 0.5), 0], [c, c * 2, c * 0.4], plain('accent'), { mass: 1 });
    return out.geometry();
  };
  const swarm = (name: string, count: number, size: number, material: THREE.Material): void => {
    const mesh = new THREE.InstancedMesh(petal(size), material, count);
    const still = new THREE.Matrix4();
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, still);
    mesh.name = name;
    mesh.frustumCulled = false;
    kit.piece(name, { entrance: 'none', loose: 0 }).group.add(mesh);
  };
  interface Whirl {
    position: Vec3Node;
    normal: Vec3Node;
  }
  /** Un petalo che si rigira: dove finisce ogni vertice, e da che parte guarda la sua faccia. */
  const whirl = (scale: FloatNode, roll: FloatNode, spin: FloatNode, at: Vec3Node): Whirl => {
    const facing = tumble(v3(attribute<'vec3'>('normal', 'vec3')), roll, spin);
    const seen = v3(varying(v3(cameraViewMatrix.mul(vec4(facing, 0)).xyz), 'vPetalNormal'));
    return { position: v3(tumble(v3(positionGeometry.mul(scale)), roll, spin).add(at)), normal: v3(normalize(seen)) };
  };
  /** Un petalo davanti all'oggetto, ripassato a china: senza la sua vera normale il contorno lo riempie di nero. */
  const inked = ({ position, normal }: Whirl): THREE.Material => {
    const material = kit.custom(flakeColor(0.5), { airy: false, position });
    material.mrtNode = mrt({ partId: vec4(vec3(chance(20), chance(21), chance(22)), 0), normal: vec4(packNormalToRGB(normal), LAYER.front) });
    return material;
  };
  /** Cadono in diagonale; le lucciole dell'estate invece salgono. `low` tiene i più vicini sotto il titolo. */
  const falls = (near: number, far: number, low: boolean): Whirl => {
    const z = mix(near, far, chance(1));
    const half = float(7.1).sub(z).mul(0.3443);
    const life = fract(chance(3).add(breeze.mul(mix(0.04, 0.09, chance(2)))));
    const y = half.mul(1.15).mul(float(1).sub(life.mul(2))).mul(float(1).sub(flakeSeason.y.mul(2)));
    const x = half.mul(chance(4).mul(4.6).sub(2.6).add(life.sub(0.5).mul(1.2))).add(sin(breeze.mul(1.3).add(chance(6).mul(6.28))).mul(0.16));
    const scale = mix(0.65, 1.25, chance(7)).mul(dot(flakeSeason, vec4(1, 0.6, 1.1, 0.8))).mul(gust.mul(0.5).add(1)).mul(low ? fade(-0.92, -0.8, y) : 1);
    const [roll, spin] = [f(sin(chance(5).mul(6.28).add(breeze.mul(1.6)))), f(chance(6).mul(6.28).add(breeze.mul(1.1)))];
    return whirl(f(scale), roll, spin, v3(vec3(x, y, z)));
  };
  swarm('petali', 190, 0.13, kit.veil(flakeColor(), float(1), { position: falls(-1.6, -13, false).position }));
  swarm('petali-vicini', 18, 0.15, inked(falls(2.4, 0.9, true)));
  // La nuvola di petali di una chioma scossa, metà per albero: esplode verso chi guarda e passa davanti a tutto, carta nera compresa.
  {
    const isMaple = step(0.5, fract(float(instanceIndex).mul(0.5)));
    const box = (i: number, k: 'home' | 'reach'): Vec3Node => v3(vec3(...trees[i]![k]));
    const home = mix(box(0, 'home'), box(1, 'home'), isMaple);
    const reach = mix(box(0, 'reach'), box(1, 'reach'), isMaple);
    const age = max(mix(bursts.x, bursts.y, isMaple).sub(chance(11).mul(0.55)), 0);
    const from = home.add(reach.mul(vec3(chance(12), chance(13), chance(14)).sub(vec3(0.5, 0.75, -0.4))).mul(0.8));
    const across = age.mul(chance(15).mul(2).add(0.6)).mul(mix(1, -1, isMaple)).add(sin(age.mul(3).add(chance(17).mul(6.28))).mul(0.2));
    const drop = age.mul(1.5).sub(age.mul(age).mul(chance(16).mul(0.5).add(0.75)));
    const go = vec3(across, drop, age.mul(chance(18).mul(2.2).add(1.5)));
    const scale = smoothstep(0, 0.14, age).mul(fade(2.8, 3.6, age)).mul(mix(0.6, 1.3, chance(19)));
    const [roll, spin] = [f(sin(age.mul(3.4).add(chance(5).mul(6.28)))), f(age.mul(2.3).add(chance(6).mul(6.28)))];
    swarm('nuvola-di-petali', 220, 0.3, inked(whirl(f(scale), roll, spin, v3(from.add(go)))));
  }

  // ---------------------------------------------------------------- regia
  let season = 0;
  let hour = 1;
  let quiet = 0;
  let now = 0;
  const seen = new Set<number>();
  const agenda: { at: number; run: () => void }[] = [];
  /** Fa succedere qualcosa tra `wait` secondi. */
  const later = (wait: number, run: () => void): void => void agenda.push({ at: now + wait, run });
  const play = (id: SfxId, gain: number, rate = 1): void => emit({ type: 'sfx', id, gain, rate });

  /** Accende la finestra del giardino di adesso e lascia un lume in quelli già visti. */
  const mark = (): void => {
    const here = season * 4 + hour;
    const isLast = seen.size === 15 && !seen.has(here);
    seen.add(here);
    for (let i = 0; i < 16; i++) known[i] = i === here ? 1 : seen.has(i) ? 0.45 : 0;
    if (!isLast) return;
    // Visti tutti e sedici: la lanterna è piena, e il set festeggia.
    openLantern();
    runGates(0);
    later(0.6, bloom);
  };
  /** Stagione e ora si leggono dal giardino: se sono cambiate parte l'onda. Una alla volta, così il set non sfarfalla. */
  const follow = (instant: boolean): void => {
    const moment = getMoment();
    const [nextSeason, nextHour] = [SEASONS.indexOf(moment.season), HOURS.indexOf(moment.hour)];
    if ((nextSeason === season && nextHour === hour && !instant) || (quiet > 0 && !instant)) return;
    const age = instant || reducedMotion ? 99 : 0;
    quiet = 1.2;
    if (nextSeason !== season || instant) {
      oneHot(instant ? nextSeason : season, seasonFrom.value);
      oneHot((season = nextSeason), seasonTo.value);
      seasonAge.value = age;
    }
    if (nextHour !== hour || instant) {
      oneHot(instant ? nextHour : hour, hourFrom.value);
      discFrom.value.set(...DISCS[instant ? nextHour : hour]!);
      oneHot((hour = nextHour), hourTo.value);
      discTo.value.set(...DISCS[hour]!);
      hourAge.value = age;
    }
    later(age === 0 ? 0.55 : 0, mark);
  };

  /** Una raffica: i petali corrono, la gru grande attraversa il set. */
  let gale = 0;
  let flight = 9;
  let nextFlight = 7;
  let direction = 1;
  const takeOff = (): void => {
    if (flight < 6 || reducedMotion) return;
    flight = 0;
    direction = -direction;
    nextFlight = 15;
    play('wind_gust', 0.16, 1.7);
  };
  const jumpGuard = (force: number): void => {
    guardHop.speed = Math.max(guardHop.speed, force);
  };
  const shakeTree = (i: number, force: number): void => {
    trees[i]!.shake.kick(force);
    if (reducedMotion) return;
    if (i === 0) bursts.value.x = 0;
    else bursts.value.y = 0;
  };
  /** La fioritura intera: tutte e due le chiome, la raffica e la gru grande. */
  const bloom = (): void => {
    gale = reducedMotion ? 0 : 1.4;
    shakeTree(0, 14);
    shakeTree(1, 14);
    jumpGuard(4);
    flight = 9;
    takeOff();
    play('wind_gust', 0.5, 0.8);
  };
  const openLantern = (): void => {
    storeys.forEach(({ open }, i) => {
      later(i * 0.17, () => {
        open.target = 1;
        play('wood_block', 0.5, 0.9 + i * 0.16);
      });
      later(2.5 + (3 - i) * 0.13, () => {
        open.target = 0;
        play('wood_block', 0.32, 1.3 - (3 - i) * 0.12);
      });
    });
  };
  /** I torii saltano uno dopo l'altro a partire da quello toccato: è uno xilofono, e in cima il sole risponde. */
  const runGates = (from: number): void => {
    gates.forEach((item, i) => {
      const steps = Math.abs(i - from);
      later(steps * 0.095, () => {
        item.speed = 4.7;
        play('wood_block', 0.55 - steps * 0.045, 0.8 + i * 0.1);
      });
    });
    // La gru sta lì accanto: salta di spavento.
    later(from * 0.095 + 0.16, () => jumpGuard(3.6));
    later((gates.length - 1 - from) * 0.095 + 0.2, () => {
      pulse.value = 0;
      play('bronze_bell', 0.24, 1.2);
    });
  };
  let shakes = 0;
  let lastShake = -9;

  // Quanto sono alzati i piani della pagoda dell'oggetto, 0-1.
  const roof = rig.parts.find((part) => part.id === 'piano-5')?.object.children[0] ?? null;
  const parting = new Spring({ stiffness: 60, damping: 12 });
  let isParted = false;

  return {
    air: { slot: 'accent', tone: 0.4, from: 11, to: 36, max: 0.82 },
    shadow: 0.8,
    wind: 1,
    update({ dt, time, onTwos, pointer, gaze, presence, since }) {
      now += dt;
      for (let i = agenda.length - 1; i >= 0; i--) {
        if (agenda[i]!.at > now) continue;
        const [due] = agenda.splice(i, 1);
        due!.run();
      }
      quiet -= dt;
      seasonAge.value += dt;
      hourAge.value += dt;
      pulse.value += dt;
      ripple.value.z += dt;
      follow(false);

      // Torii e gru saltano con la gravità, non con una molla: ricadono e fanno toc.
      const calm = reducedMotion ? 0.25 : 1;
      for (const item of gates) {
        if (item.hop === 0 && item.speed <= 0) continue;
        item.hop += item.speed * dt * calm;
        item.speed -= 15 * dt;
        if (item.hop > 0) continue;
        item.dip = Math.min(item.dip, item.speed * 0.03);
        [item.hop, item.speed] = [0, item.speed < -2.4 ? item.speed * -0.3 : 0];
      }
      if (guardHop.y > 0 || guardHop.speed > 0) {
        guardHop.y += guardHop.speed * dt * calm;
        guardHop.speed -= (guardHop.speed < 0 ? 6 : 11) * dt;
        if (guardHop.y <= 0) [guardHop.y, guardHop.speed] = [0, 0];
      }
      for (const { shake } of trees) shake.step(dt);
      for (const { open } of storeys) open.step(dt);
      opened.value = clamp(bellows.step(dt), -0.1, 1.4);
      guardBow.step(dt);
      guardLook.step(dt);
      gale = Math.max(0, gale - dt * 0.35);
      breeze.value += reducedMotion ? 0 : dt * (1 + gale * 9);
      bursts.value.x += dt;
      bursts.value.y += dt;
      koiAge += dt;
      flight += dt;
      if (!reducedMotion && (nextFlight -= dt) < 0) takeOff();

      // Alzando i piani dell'oggetto l'arcipelago si allontana e la lanterna si apre con loro.
      const lift = roof ? clamp(roof.position.y / 0.5, 0, 1) : 0;
      parting.target = lift;
      parting.step(dt);
      if (lift > 0.5 !== isParted) {
        isParted = lift > 0.5;
        storeys.forEach(({ open }, i) => later(i * 0.1, () => void (open.target = isParted ? 1 : 0)));
      }
      if (!onTwos) return;

      born.value = reducedMotion ? 99 : since;
      clock.value = reducedMotion ? 0 : Math.floor(time * 12) / 12;
      gust.value = gale;
      finger.value.set(pointer.x, pointer.y, pointer.z, reducedMotion ? 0 : presence);
      for (const { groups, phase, amount, spread } of floating) {
        const bob = reducedMotion ? 0 : Math.sin(time * 0.55 + phase) * amount;
        for (const group of groups) group.position.set(spread[0] * parting.value, spread[1] * parting.value + bob, spread[2] * parting.value);
      }
      for (const item of gates) {
        // Il blocco affonda quando il torii ci ricade sopra.
        item.dip *= 0.72;
        item.piece.group.position.y += item.dip * item.w - (item.hop > 0 ? 0.05 : 0);
        item.mesh.userData.hop = item.hop * item.w;
      }
      for (const { mesh, piece, shake } of trees) {
        mesh.userData.shaken = clamp(Math.abs(shake.value) * calm, 0, 1.6);
        piece.group.rotation.z = shake.value * 0.035 * calm;
      }
      for (let i = 0; i < storeys.length; i++) {
        const { part, open } = storeys[i]!;
        let y = i * FLOOR;
        for (let k = 0; k <= i; k++) y += Math.max(-0.02, storeys[k]!.open.value) * (k === 0 ? 0.12 : 0.2);
        part.group.position.y = y;
        // Un quarto di giro, un piano di qua e uno di là: è quadrata, e chiusa torna uguale.
        part.group.rotation.y = (open.value * Math.PI * (i % 2 ? 1 : -1)) / 2;
        for (let k = i * 4; k < i * 4 + 4; k++) lit16[k] = Math.max(known[k]!, clamp(open.value, 0, 1));
      }

      // La gru guarda il puntatore; se balla si inchina, apre le ali e salta.
      const airborne = clamp(guardHop.y * 3 + (guardHop.speed > 0 ? 0.6 : 0), 0, 1);
      // Salta verso sinistra, così la testa non finisce dietro l'oggetto.
      guard.group.position.set(-opened.value * SPREAD * 3 - guardHop.y * 0.34, guardHop.y + puff.group.position.y, 0);
      guardWings.group.scale.setScalar(Math.max(0.001, airborne));
      guardWings.group.children[0]!.userData.flap = Math.sin(time * 19) * 0.9 + 0.2;
      guardLook.target = (gaze.x * 0.9 + 0.1) * presence;
      const idle = reducedMotion ? 0 : Math.sin(time * 0.8) * 0.08 + (Math.sin(time * 0.31) > 0.8 ? 0.5 : 0);
      guardNeck.group.rotation.set(0, -guardLook.value * 1.1, clamp(gaze.y * 0.35 * presence, -0.4, 0.3) - idle * (1 - presence) - guardBow.value * 0.9);
      guard.group.rotation.z = -guardBow.value * 0.22;

      // In volo.
      const wings = Math.sin(time * 7.5);
      const big = birds[0]!;
      const t = flight / 5.4;
      big.group.visible = t < 1;
      if (t < 1) {
        const x = direction * (t * 2 - 1) * 11.5;
        big.group.position.set(x, -1.75 + Math.sin(t * Math.PI) * 0.9 + wings * 0.06, -6.4 + Math.cos(t * Math.PI) * 0.8 * direction);
        big.group.rotation.set(direction * 1.02, direction > 0 ? 0.22 : Math.PI + 0.22, Math.cos(t * Math.PI) * 0.2);
        big.mesh.userData.flap = wings * 0.5 + 0.1;
      }
      const fly = reducedMotion ? 0 : time;
      const across = ((fly * 0.42 + 9) % 30) - 15;
      for (const { group, mesh, i } of birds) {
        if (i === 0) continue;
        group.visible = true;
        group.position.set(across - Math.abs(i - 2) * 1.5, 7.35 + (i - 2) * 0.55 + Math.sin(fly * 0.7 + i) * 0.16, -19);
        group.rotation.set(1, 0.15, 0.06);
        mesh.userData.flap = Math.sin(fly * 5.2 + i * 0.9) * 0.5 + 0.1;
      }

      // La carpa della nuvola: un salto ad arco, muso avanti.
      const jump = koiAge / 1.25;
      koi.group.visible = jump > 0 && jump < 1;
      if (koi.group.visible) {
        const arc = 4 * jump * (1 - jump);
        koi.group.position.set(0.25 - jump * 1.3, 0.45 + arc * 1.2, 0.25);
        koi.group.rotation.set(0.1, 0, (jump - 0.5) * 2.1);
      }
      puff.group.position.y = reducedMotion ? 0 : Math.sin(time * 0.9) * 0.05;
    },
    onEvent() {
      follow(false);
    },
    onImpact(origin, strength) {
      ripple.value.set(origin.x, origin.z, 0, reducedMotion ? 0 : 0.7 * strength);
      if (strength > 0.25) for (const { shake } of trees) shake.kick(5 * strength);
      if (strength > 0.4) jumpGuard(3.4 * strength);
    },
    onTap(name) {
      if (name.startsWith('torii-')) runGates(Number(name.slice(6)));
      else if (name.endsWith('ciliegio') || name.endsWith('acero')) {
        shakeTree(name.endsWith('ciliegio') ? 0 : 1, 15);
        play('wind_gust', 0.42, 1.25);
        shakes = now - lastShake < 3 ? shakes + 1 : 1;
        lastShake = now;
        if (shakes < 3) return;
        // Chi insiste scatena la fioritura intera.
        shakes = 0;
        bloom();
      } else if (name === 'nuvola') {
        bellows.target = 1;
        koiAge = -0.22;
        jumpGuard(4.4);
        play('paper_slide', 0.6, 0.8);
        later(0.24, () => play('glass_clink', 0.2, 0.7));
        later(1.5, () => {
          bellows.target = 0;
          play('paper_slide', 0.45, 1.1);
        });
      } else if (name === 'lanterna') {
        openLantern();
        play('lantern_door', 0.4);
      } else if (name === 'gru') {
        guardBow.kick(9);
        later(0.42, () => {
          jumpGuard(4.2);
          play('wind_gust', 0.2, 1.8);
        });
        later(1.2, () => guardBow.kick(6));
      }
    },
    onEnter() {
      // Ciò che era rimasto aperto a metà si richiude: chi doveva farlo non c'è più.
      agenda.length = 0;
      bellows.target = 0;
      isParted = false;
      for (const { open } of storeys) open.target = 0;
      follow(true);
      [nextFlight, flight, koiAge] = [5, 9, 9];
    },
  };
}
