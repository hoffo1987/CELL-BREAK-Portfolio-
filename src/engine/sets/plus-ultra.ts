import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraProjectionMatrix, cos, cross, dot, float, floor, Fn, fract, fwidth, hash, int, length, mix, mod, normalLocal,
  normalWorld, positionLocal, positionWorld, select, sin, smoothstep, step, uniform, uniformArray, userData, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { SfxId } from '../../data/audioManifest';
import { SLANT, type VialState } from '../../worlds/plus-ultra/powers';
import { box, circlePoints, cylinder, extrude, softLathe, torus, tube } from '../artifacts/kit';
import { type FloatNode, type Vec2Node, type Vec3Node, type Vec4Node, writeCelAttribute } from '../celPipeline';
import { type SlotName, slotIndex } from '../palette';
import { clamp, random, type SetKit, type SetPiece, Spring } from './kit';
import type { HubSet, SetContext, SetFrame } from './types';

/**
 * PLUS ULTRA, "Il colpo stampato": l'istante congelato di un colpo tremendo in fondo a una strada. I palazzi si aprono
 * come petali, l'asfalto si solleva a raggiera, la raggiera è stampata a retino e quattordici carte-potere le girano
 * intorno come i rulli di una slot machine. Il quindicesimo tocco non ha potere: tutto cade, silenzio, e il colpo riparte.
 */

type Vec3 = readonly [number, number, number];
type Point = [number, number];
type Random = ReturnType<typeof random>;
type Ink = readonly [SlotName, number];
const { PI, hypot, max, min } = Math;
const TAU = PI * 2;

const ROAD = -2.2;
/** Metà carreggiata: oltre ci sono i marciapiedi, più alti di un gradino. */
const KERB = 3.4;
const STEP = 0.14;
/** Dove è caduto il colpo: in fondo alla strada, sul punto di fuga. */
const HIT = { x: 0, y: -0.25, z: -13 } as const;
/** Il giro delle carte, attorno al titolo: centro e mezzi lati. */
const BELT = { y: 1.62, z: -6.9, x: 5.7, h: 2.62 } as const;
/** Quanto dura il silenzio dopo il quindicesimo tocco, caduta compresa. */
const SILENCE = 1.9;
/** Il ritmo della molla, in radianti al secondo: rimbalza tutto a tempo. */
const BEAT = 8.2;

const lerp = THREE.MathUtils.lerp;
/** Rimbalza contro l'arrivo invece di passarlo. */
const bounce = (value: number): number => 1 - Math.abs(1 - value);

// ------------------------------------------------------------------ geometrie con attributi in più

const matrix = new THREE.Matrix4();
const place = new THREE.Vector3();
const turn = new THREE.Quaternion();
const euler = new THREE.Euler();
const size = new THREE.Vector3();

interface Finish {
  at?: Vec3;
  rot?: Vec3;
  scale?: number | Vec3;
  tone?: number;
  glow?: number;
  outline?: number;
}
/** Un attributo in più: uguale per tutto il solido, o calcolato vertice per vertice. */
type Extra = Record<string, readonly number[] | ((p: THREE.Vector3) => readonly number[])>;

/** Raccoglie solidi già dipinti insieme agli attributi con cui i materiali di questo file li muovono. */
class Heap {
  private readonly parts: THREE.BufferGeometry[] = [];

  constructor(private readonly kit: SetKit) {}

  add(geometry: THREE.BufferGeometry, slot: SlotName, finish: Finish, extra: Extra = {}): this {
    const { at = [0, 0, 0], rot = [0, 0, 0], scale = 1, tone = 0, glow = 0, outline } = finish;
    if (typeof scale === 'number') size.setScalar(scale);
    else size.set(...scale);
    geometry.applyMatrix4(matrix.compose(place.set(...at), turn.setFromEuler(euler.set(...rot)), size));
    writeCelAttribute(geometry, slot, outline ?? this.kit.nextSeed(), glow, tone);
    const position = geometry.getAttribute('position');
    for (const [name, value] of Object.entries(extra)) {
      const read = (i: number): readonly number[] => (typeof value === 'function' ? value(place.fromBufferAttribute(position, i)) : value);
      const { length: width } = read(0);
      const data = new Float32Array(position.count * width);
      for (let i = 0; i < position.count; i++) data.set(read(i), i * width);
      geometry.setAttribute(name, new THREE.BufferAttribute(data, width));
    }
    if (!geometry.index) geometry.setIndex(Array.from({ length: position.count }, (_, i) => i));
    geometry.deleteAttribute('uv');
    this.parts.push(geometry);
    return this;
  }

  /** Fonde tutto. `aHome` tiene i vertici com'erano, per lo shader; `position` ha la posa di riposo, che è quella che si tocca. */
  build(pose?: (p: THREE.Vector3, read: (name: string, item: number) => number) => void): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts, false);
    for (const part of this.parts) part.dispose();
    this.parts.length = 0;
    const at = merged.getAttribute('position') as THREE.BufferAttribute;
    merged.setAttribute('aHome', at.clone());
    const p = new THREE.Vector3();
    if (pose) {
      for (let i = 0; i < at.count; i++) {
        pose(p.fromBufferAttribute(at, i), (name, item) => merged.getAttribute(name).getComponent(i, item));
        at.setXYZ(i, p.x, p.y, p.z);
      }
    }
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    return merged;
  }
}

/** Molle in fila, una per pezzo: avanzano insieme, senza oggetti da creare. */
class Row {
  readonly value: Float32Array;
  readonly speed: Float32Array;
  readonly target: Float32Array;

  constructor(
    count: number,
    start: number,
    private readonly stiffness: number,
    private readonly damping: number,
  ) {
    this.value = new Float32Array(count).fill(start);
    this.target = new Float32Array(count).fill(start);
    this.speed = new Float32Array(count);
  }

  step(dt: number): void {
    const { value, speed, target, stiffness, damping } = this;
    const h = min(dt, 0.1) / 3;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < value.length; i++) {
        speed[i] = speed[i]! + ((target[i]! - value[i]!) * stiffness - speed[i]! * damping) * h;
        value[i] = value[i]! + speed[i]! * h;
      }
    }
  }

  /** Tutte ferme all'arrivo. */
  settle(): void {
    this.value.set(this.target);
    this.speed.fill(0);
  }
}

// ------------------------------------------------------------------ materiali

const home = attribute<'vec3'>('aHome', 'vec3');
const own = (name: string): FloatNode => userData(name, 'float') as unknown as FloatNode;

/** Retino a 45 gradi: `amount` 0-1 è quanto coprono i puntini. */
function stipple(at: Vec2Node, cell: number, amount: FloatNode): FloatNode {
  const p = at.div(cell);
  const grid = vec2(p.x.add(p.y), p.y.sub(p.x)).mul(Math.SQRT1_2);
  const d = length(fract(grid).sub(0.5)).toVar();
  const aa = fwidth(d).max(0.001);
  const r = amount.clamp(0, 1).mul(0.74);
  return smoothstep(r.sub(aa), r.add(aa), d).oneMinus().mul(step(0.01, amount)) as unknown as FloatNode;
}

interface Moved {
  /** Dove finisce ogni vertice; senza, lo decide l'istanza. */
  position?: Vec3Node;
  /** 0-1: il gelo che si allarga dal colpo. */
  frost?: FloatNode;
  /** Il gelo prende tutto il solido, non solo le facce in su. */
  isWhole?: boolean;
}

/** La vernice dei set, con i vertici mossi da qui: stesse bande, stesso pennello, stessi contorni di `paint`. */
function paintMoved(kit: SetKit, name: string, { position, frost, isWhole = false }: Moved): THREE.MeshBasicNodeMaterial {
  const { materials } = kit;
  const u = materials.uniforms;
  const cel = attribute<'vec4'>('aCel', 'vec4');
  const slot = int(cel.x.add(0.5));
  const band = (bank: typeof u.palLit, label: string): Vec3Node =>
    varying(materials.shift(bank.element(slot) as unknown as Vec3Node, cel.w as unknown as FloatNode), label) as unknown as Vec3Node;
  const glow = varying(cel.z, 'vGlow').mul(userData('glow', 'float') as unknown as FloatNode) as unknown as FloatNode;
  let [lit, mid, shade] = [band(u.palLit, 'vLit'), band(u.palMid, 'vMid'), band(u.palShade, 'vShade')];
  if (frost) {
    const far = length(positionWorld.xz.sub(vec2(HIT.x, HIT.z)));
    const rough = kit.grain(positionWorld.xz.mul(0.13) as unknown as Vec2Node).r.sub(0.5).mul(7);
    const spread = frost.mul(26).sub(far).add(rough).clamp(0, 1);
    const ice = isWhole ? spread : spread.mul(smoothstep(0.35, 0.5, normalWorld.y));
    lit = mix(lit, kit.tone('tint2', 0.72), ice) as unknown as Vec3Node;
    mid = mix(mid, kit.tone('tint2', 0.1), ice) as unknown as Vec3Node;
    shade = mix(shade, kit.tone('tint2', 0, 'mid'), ice) as unknown as Vec3Node;
  }
  const material = new THREE.MeshBasicNodeMaterial();
  material.name = name;
  if (position) material.positionNode = position;
  material.colorNode = materials.painted(lit, mid, shade, glow);
  material.mrtNode = materials.layer('set', varying(cel.y, 'vSeed') as unknown as FloatNode);
  return kit.owns(material);
}

// ------------------------------------------------------------------ la raggiera

/** Normali tutte verso chi guarda, per `length` numeri di posizione. */
const facing = (length: number): THREE.BufferAttribute => new THREE.BufferAttribute(new Float32Array(length).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3);

/** Quattro fogli di carta uno sull'altro, dal più lontano: punte, raggio delle valli e raggio delle punte. */
const SHEETS = [
  { spikes: 21, inner: 4.5, outer: 7.5 },
  { spikes: 18, inner: 3.6, outer: 6.1 },
  { spikes: 15, inner: 2.6, outer: 4.5 },
  { spikes: 12, inner: 1.4, outer: 2.5 },
] as const;
/** Punti per ogni punta: bastano per una fiamma o una bolla. */
const FACETS = 16;

/** Ogni foglio ha dietro la sua ombra di stampa, fuori registro come nei giornalini. */
function burstGeometry(): THREE.BufferGeometry {
  const spike: number[] = [];
  const press: number[] = [];
  const position: number[] = [];
  const index: number[] = [];
  SHEETS.forEach(({ spikes, inner, outer }, sheet) => {
    for (const shadow of [1, 0]) {
      const z = sheet * 0.24 - shadow * 0.1;
      const center = position.length / 3;
      const count = spikes * FACETS;
      position.push(0, 0, z);
      spike.push(sheet, 0, -1, spikes);
      for (let i = 0; i < count; i++) {
        const u = (i % FACETS) / FACETS;
        const a = ((Math.floor(i / FACETS) + u) / spikes) * TAU;
        const r = inner + (outer - inner) * (1 - Math.abs(2 * u - 1));
        position.push(Math.sin(a) * r, Math.cos(a) * r, z);
        spike.push(sheet, Math.floor(i / FACETS), u, spikes);
        index.push(center, center + 1 + ((i + 1) % count), center + 1 + i);
      }
      for (let i = 0; i <= count; i++) press.push(shadow);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('normal', facing(position.length));
  geometry.setAttribute('aSpike', new THREE.BufferAttribute(new Float32Array(spike), 4));
  geometry.setAttribute('aPress', new THREE.BufferAttribute(new Float32Array(press), 1));
  geometry.setIndex(index);
  return geometry;
}

// ------------------------------------------------------------------ la strada

interface Slab {
  points: Point[];
  x: number;
  z: number;
  /** Distanza dal colpo. */
  far: number;
  isWalk: boolean;
}

/** Ritaglia un poligono convesso con la retta `nx·x + nz·z <= d`. */
function clip(points: readonly Point[], nx: number, nz: number, d: number): Point[] {
  const out: Point[] = [];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const da = nx * a[0] + nz * a[1] - d;
    const db = nx * b[0] + nz * b[1] - d;
    if (da <= 0) out.push(a);
    if (da * db < 0) out.push([a[0] + ((b[0] - a[0]) * da) / (da - db), a[1] + ((b[1] - a[1]) * da) / (da - db)]);
  });
  return out;
}

/** Positiva se il contorno, visto dall'alto, gira nel verso che fa guardare la faccia in su. */
const area = (points: readonly Point[]): number =>
  points.reduce((sum, [x, z], i) => {
    const [x1, z1] = points[(i + 1) % points.length]!;
    return sum + (z * x1 - x * z1) / 2;
  }, 0);

/** La parte di `shape` dentro un altro poligono convesso, tutti e due col verso di `area` positiva. */
function inside(shape: readonly Point[], frame: readonly Point[]): Point[] {
  let out = [...shape];
  frame.forEach((a, i) => {
    const b = frame[(i + 1) % frame.length]!;
    const nx = a[1] - b[1];
    const nz = b[0] - a[0];
    if (out.length > 2) out = clip(out, nx, nz, nx * a[0] + nz * a[1]);
  });
  return out.length > 2 && area(out) > 0.015 ? out : [];
}

/** Lastra dal contorno convesso, più stretta sotto. */
function plate(points: readonly Point[], top: number, bottom: number, taper = 1): THREE.BufferGeometry {
  const n = points.length;
  const cx = points.reduce((s, p) => s + p[0], 0) / n;
  const cz = points.reduce((s, p) => s + p[1], 0) / n;
  const low = points.map(([x, z]): Point => [cx + (x - cx) * taper, cz + (z - cz) * taper]);
  const p: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    p.push(points[0]![0], top, points[0]![1], points[i]![0], top, points[i]![1], points[i + 1]![0], top, points[i + 1]![1]);
    p.push(low[0]![0], bottom, low[0]![1], low[i + 1]![0], bottom, low[i + 1]![1], low[i]![0], bottom, low[i]![1]);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [a, b, c, d] = [points[i]!, points[j]!, low[j]!, low[i]!];
    p.push(a[0], top, a[1], d[0], bottom, d[1], b[0], top, b[1], b[0], top, b[1], d[0], bottom, d[1], c[0], bottom, c[1]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** La carreggiata si rompe a ragnatela intorno al colpo: crepe a raggi e ad anelli, mai dritte. */
function fracture(rnd: Random): Slab[] {
  // Gli ultimi due anelli si vedono solo dal telefono, che guarda da più lontano.
  const rings = [3.1, 4.7, 6.6, 8.9, 11.4, 15.6, 20.5, 27];
  const rays = 12;
  const spread = 1.36;
  const node = rings.map((r, j) =>
    Array.from({ length: rays + 1 }, (_, i): Point => {
      const a = -spread + ((i + rnd(-0.28, 0.28) + (j % 2) * 0.3) / rays) * spread * 2;
      const far = r * rnd(0.93, 1.07);
      return [HIT.x + Math.sin(a) * far, HIT.z + Math.cos(a) * far];
    }),
  );
  const slabs: Slab[] = [];
  const keep = (points: Point[], isWalk: boolean): void => {
    if (points.length < 3 || Math.abs(area(points)) < 0.3) return;
    const x = points.reduce((s, p) => s + p[0], 0) / points.length;
    const z = points.reduce((s, p) => s + p[1], 0) / points.length;
    const far = hypot(x - HIT.x, z - HIT.z);
    // Vicino al colpo le crepe sono voragini, davanti a chi guarda sono fili.
    const shrink = 1 - clamp((0.46 - far * 0.022) / Math.sqrt(Math.abs(area(points))), 0.06, 0.34);
    const cut = points.map(([px, pz]): Point => [x + (px - x) * shrink, z + (pz - z) * shrink]);
    slabs.push({ points: area(cut) > 0 ? cut : cut.reverse(), x, z, far, isWalk });
  };
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < rays; i++) {
      const cell = [node[j]![i]!, node[j + 1]![i]!, node[j + 1]![i + 1]!, node[j]![i + 1]!];
      keep(clip(clip(cell, 1, 0, KERB), -1, 0, KERB), false);
      keep(clip(cell, -1, 0, -KERB - 0.1), true);
      keep(clip(cell, 1, 0, -KERB - 0.1), true);
    }
  }
  return slabs;
}

/** Sotto l'oggetto e il gatto: lì i lastroni restano quasi in piano. */
const isUnder = (x: number, z: number): boolean => Math.abs(x) < 3 && z > -3.7;

/** Il salto di un lastrone toccato: quanto sale, di quanto arretra e di quanto s'impenna (0 = capriola intera). */
interface Leap {
  high: number;
  back: number;
  rear: number;
}

/** Il titolo resta intero: chi può gli passa dietro e vola alto, chi gli sta davanti sale solo fin sotto le lettere. */
function leapOf({ points, x, z, isWalk }: Slab, [ax, az]: Point, lift: number, angle: number): Leap {
  // Sotto l'oggetto si alza solo il lato lontano, e non oltre i piedi del gatto.
  if (isUnder(x, z)) return { high: 0.12, back: 0, rear: 0.16 };
  const back = max(0, z + 5 + max(...points.map(([px, pz]) => hypot(px - x, pz - z))));
  if (back < 1.9) return { high: 1.9, back, rear: 0 };
  // Mezza larghezza di traverso all'asse su cui gira: di taglio, a un quarto di capriola, si alza di tanto.
  const half = max(...points.map(([px, pz]) => Math.abs((px - x) * az - (pz - z) * ax)));
  const free = -0.1 - ROAD - lift - (isWalk ? STEP : 0);
  if (free > half) return { high: (free - half) / 0.9, back: 0, rear: 0 };
  return { high: 0.2, back: 0, rear: clamp(Math.asin((free - 0.2) / half) - angle, 0.1, 0.6) };
}

// ------------------------------------------------------------------ i palazzi

interface Tower {
  at: Vec3;
  yaw: number;
  /** Celle in larghezza, altezza e profondità, e lato della cella. */
  cells: readonly [number, number, number];
  cell: number;
  /** Quanto pende dalla base e quanto s'incurva verso la cima. */
  lean: number;
  bend: number;
  wall: Ink;
  trim: Ink;
  windows: 'quadre' | 'alte' | 'nastro';
  roof?: 'serbatoio' | 'antenna';
  /** Righe della tenda del negozio al piano terra. */
  awning?: SlotName;
  /** Da dove comincia a sbriciolarsi: più è basso, più ne manca. */
  crumble: number;
  delay: number;
}

const TOWERS: readonly Tower[] = [
  {
    at: [-8.7, ROAD, -8.3], yaw: 0.5, cells: [3, 7, 3], cell: 1.1, lean: 0.2, bend: 0.8, crumble: 1.08, delay: 0.1,
    wall: ['secondary', -0.05], trim: ['cream', -0.1], windows: 'quadre', awning: 'tint2',
  },
  {
    at: [-5.75, ROAD, -11.6], yaw: 0.22, cells: [3, 7, 2], cell: 1.08, lean: 0.16, bend: 0.72, crumble: 1.08, delay: 0.04,
    wall: ['tint1', -0.1], trim: ['cream', 0], windows: 'nastro', awning: 'secondary',
  },
  {
    at: [-6.7, ROAD, -16.6], yaw: 0, cells: [3, 8, 2], cell: 1.1, lean: 0.12, bend: 0.55, crumble: 1.22, delay: 0.14,
    wall: ['secondary', -0.15], trim: ['tint3', 0], windows: 'alte', roof: 'antenna',
  },
  {
    at: [-4.9, ROAD, -21], yaw: -0.2, cells: [3, 9, 2], cell: 1.05, lean: 0.06, bend: 0.34, crumble: 1.35, delay: 0.2,
    wall: ['tint1', -0.1], trim: ['cream', -0.1], windows: 'quadre', roof: 'serbatoio',
  },
  {
    at: [4.7, ROAD, -21.5], yaw: 0.2, cells: [3, 9, 2], cell: 1.05, lean: 0.06, bend: 0.36, crumble: 1.35, delay: 0.22,
    wall: ['secondary', -0.1], trim: ['cream', -0.1], windows: 'alte', roof: 'antenna',
  },
  {
    at: [6.9, ROAD, -17], yaw: 0, cells: [3, 8, 2], cell: 1.1, lean: 0.13, bend: 0.56, crumble: 1.22, delay: 0.16,
    wall: ['tint1', -0.05], trim: ['cream', 0], windows: 'nastro', roof: 'serbatoio',
  },
  {
    at: [6, ROAD, -11.9], yaw: -0.22, cells: [3, 7, 2], cell: 1.08, lean: 0.17, bend: 0.74, crumble: 1.08, delay: 0.06,
    wall: ['secondary', 0], trim: ['cream', 0], windows: 'quadre', awning: 'tint1',
  },
  {
    at: [9, ROAD, -8.6], yaw: -0.5, cells: [3, 7, 3], cell: 1.1, lean: 0.21, bend: 0.82, crumble: 1.08, delay: 0.12,
    wall: ['tint1', -0.15], trim: ['cream', 0], windows: 'alte', awning: 'tint3',
  },
];

/** Porta un punto della casa dritta dove finisce quando la casa s'incurva come un petalo. `side` è il verso dell'esterno. */
function curve(p: THREE.Vector3, side: number, bend: number, tall: number): void {
  const a = (bend * p.y) / tall || 1e-4;
  const along = p.y / a;
  const x = side * p.x;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  p.set(side * (along * (1 - c) + x * c), along * s - x * s, p.z);
}

// ------------------------------------------------------------------ i quattordici poteri

/** Una linea spezzata fatta di asticelle, abbastanza lunghe da toccarsi. */
function stroke(path: readonly Point[], width: number): Point[][] {
  return path.slice(1).map(([x1, y1], i) => {
    const [x0, y0] = path[i]!;
    const l = (hypot(x1 - x0, y1 - y0) * 2) / width;
    const [ux, uy] = [(x1 - x0) / l, (y1 - y0) / l];
    return [[x0 - ux + uy, y0 - uy - ux], [x1 + ux + uy, y1 + uy - ux], [x1 + ux - uy, y1 + uy + ux], [x0 - ux - uy, y0 - uy + ux]];
  });
}

const arc = (cx: number, cy: number, r: number, from: number, to: number, parts = 8): Point[] =>
  Array.from({ length: parts + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / parts;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });

function spun(points: readonly Point[], angle: number): Point[] {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return points.map(([x, y]) => [x * c - y * s, x * s + y * c]);
}

/** Una penna o una foglia: dal punto `a` al punto `b`. */
function feather([x0, y0]: Point, [x1, y1]: Point, width: number): Point[] {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const l = hypot(dx, dy);
  const at = (t: number, w: number): Point => [x0 + dx * t - (dy / l) * w * width, y0 + dy * t + (dx / l) * w * width];
  return [at(0, -0.3), at(0.35, -0.5), at(0.8, -0.42), at(1, 0), at(0.8, 0.42), at(0.35, 0.5), at(0, 0.3)];
}

const FLAME: Point[] = [
  [-0.34, -0.95], [-0.68, -0.55], [-0.66, 0], [-0.44, 0.3], [-0.36, 0], [-0.2, 0.42], [0.06, 0.98],
  [0.2, 0.42], [0.36, 0.1], [0.5, 0.46], [0.7, -0.05], [0.66, -0.6], [0.34, -0.95],
];
const BOLT: Point[] = [[0.22, 0.98], [-0.62, -0.12], [-0.08, -0.12], [-0.3, -0.98], [0.62, 0.22], [0.08, 0.22], [0.6, 0.98]];

/** Un segno dell'icona, in un riquadro -1..1: `cut` = bucato, si vede il pannello. */
interface Mark {
  shape: readonly Point[];
  cut?: boolean;
}
const marks = (...shapes: readonly (readonly Point[])[]): Mark[] => shapes.map((shape) => ({ shape }));

/** Le icone delle carte: forme astratte, inventate qui. */
const ICONS = {
  fiamma: () => [...marks(FLAME), { shape: FLAME.map(([x, y]) => [x * 0.45, y * 0.45 - 0.4]), cut: true }],
  ghiaccio: () => {
    const arm: Point[][] = [[[0, 0], [0, 0.9]], [[0, 0.5], [0.24, 0.74]], [[0, 0.5], [-0.24, 0.74]]];
    return [0, 1, 2, 3, 4, 5].flatMap((k) => marks(...arm.flatMap((path) => stroke(spun(path, (k * TAU) / 6), 0.15))));
  },
  fulmine: () => marks(BOLT),
  molla: () =>
    marks(
      ...stroke([[-0.6, -0.66], [0.55, -0.4], [-0.55, -0.14], [0.55, 0.12], [-0.55, 0.38], [0.6, 0.64]], 0.17),
      ...stroke([[-0.6, -0.86], [0.6, -0.86]], 0.2),
      ...stroke([[-0.6, 0.86], [0.6, 0.86]], 0.2),
    ),
  ingranaggio: () => {
    const teeth = Array.from({ length: 32 }, (_, i): Point => {
      const r = i % 4 < 2 ? 0.92 : 0.68;
      const a = ((i + 0.5) / 32) * TAU;
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
    return [...marks(teeth), { shape: circlePoints(0.3, 14), cut: true }];
  },
  ala: () =>
    marks(
      feather([-0.7, -0.5], [0.3, -0.75], 0.4),
      feather([-0.75, -0.35], [0.72, -0.28], 0.42),
      feather([-0.8, -0.15], [0.9, 0.28], 0.46),
      feather([-0.85, 0], [0.85, 0.88], 0.5),
    ),
  onda: () => {
    const crest = (y: number): Point[] => Array.from({ length: 13 }, (_, i) => [-0.84 + i * 0.14, y + Math.sin(i * 0.78) * 0.19]);
    return marks(...[-0.55, 0, 0.55].flatMap((y) => stroke(crest(y), 0.2)));
  },
  pugno: () => {
    const fingers = [-0.6, -0.2, 0.2, 0.6].map((x, i): Point[] => {
      const top = 0.76 - Math.abs(i - 1.4) * 0.07;
      return [[x - 0.18, -0.1], [x + 0.18, -0.1], [x + 0.18, top - 0.14], [x + 0.1, top], [x - 0.1, top], [x - 0.18, top - 0.14]];
    });
    const palm: Point[] = [[-0.78, -0.62], [-0.5, -0.86], [0.52, -0.86], [0.78, -0.6], [0.78, -0.16], [-0.78, -0.16]];
    const thumb: Point[] = [[-0.82, -0.12], [0.3, -0.12], [0.42, -0.26], [0.3, -0.42], [-0.82, -0.42]];
    return marks(...fingers, palm, thumb);
  },
  occhio: () => [
    ...marks([...arc(0, -0.62, 1.08, 0.64, PI - 0.64), ...arc(0, 0.62, 1.08, PI + 0.64, TAU - 0.64)]),
    { shape: circlePoints(0.36, 18), cut: true },
    ...marks(circlePoints(0.15, 12)),
  ],
  scudo: () => {
    const half: Point[] = [[0.3, 0.7], [0.72, 0.66], [0.66, -0.1], [0.4, -0.6]];
    const rim: Point[] = [[0, 0.92], ...half, [0, -0.95], ...half.map(([x, y]): Point => [-x, y]).reverse()];
    return [...marks(rim), { shape: [[-0.4, 0.4], [0, 0.55], [0.4, 0.4], [0.32, -0.12], [0, -0.55], [-0.32, -0.12]], cut: true }];
  },
  vento: () =>
    marks(
      ...stroke([[-0.85, 0.32], ...arc(0.35, 0.58, 0.26, -PI / 2, PI * 0.9)], 0.17),
      ...stroke([[-0.85, -0.04], ...arc(0.6, 0.18, 0.22, -PI / 2, PI * 0.8)], 0.17),
      ...stroke([[-0.6, -0.4], ...arc(0.2, -0.64, 0.24, PI / 2, -PI * 0.9)], 0.17),
    ),
  terra: () => marks([[-0.95, -0.8], [-0.5, 0.1], [-0.16, -0.8]], [[-0.42, -0.8], [0.02, 0.92], [0.46, -0.8]], [[0.2, -0.8], [0.6, 0.35], [0.95, -0.8]]),
  peso: () => marks([[-0.86, -0.82], [0.86, -0.82], [0.56, 0.2], [-0.56, 0.2]], ...stroke(arc(0, 0.46, 0.3, 0, TAU, 14), 0.16)),
  misura: () => {
    const arrow: Point[][] = [[[0.16, 0.16], [0.62, 0.62]], [[0.84, 0.3], [0.84, 0.84]], [[0.3, 0.84], [0.84, 0.84]]];
    return [0, 1, 2, 3].flatMap((k) => marks(...arrow.flatMap((path) => stroke(spun(path, (k * PI) / 2), 0.17))));
  },
} satisfies Record<string, () => Mark[]>;
type PowerId = keyof typeof ICONS;

/** Carte-potere: `last` = quanto dura l'effetto, in secondi. */
interface Power {
  id: PowerId;
  label: string;
  last: number;
  panel: Ink;
  ink: Ink;
}
const POWERS: readonly Power[] = [
  { id: 'fiamma', label: 'Accendi le crepe', last: 2.8, panel: ['tint1', 0], ink: ['accent', 0.3] },
  { id: 'ghiaccio', label: 'Ferma il tempo', last: 2.8, panel: ['tint2', 0], ink: ['chalk', 0] },
  { id: 'fulmine', label: 'Chiama il fulmine', last: 1.5, panel: ['accent', 0], ink: ['rubber', 0] },
  { id: 'molla', label: 'Fai rimbalzare i palazzi', last: 2.6, panel: ['tint3', 0], ink: ['board', -0.1] },
  { id: 'ingranaggio', label: 'Fai girare la ruota', last: 2.6, panel: ['steel', 0], ink: ['rubber', 0] },
  { id: 'ala', label: 'Fai galleggiare tutto', last: 3, panel: ['secondary', 0], ink: ['chalk', 0] },
  { id: 'onda', label: "Manda un'onda", last: 1.7, panel: ['tint2', -0.35], ink: ['chalk', 0] },
  { id: 'pugno', label: 'Colpisci ancora', last: 1.6, panel: ['accent', 0.1], ink: ['secondary', 0] },
  { id: 'occhio', label: 'Sveglia la città', last: 3.4, panel: ['tint3', 0], ink: ['chalk', 0] },
  { id: 'scudo', label: 'Alza lo scudo', last: 2.6, panel: ['tint1', 0.05], ink: ['cream', 0] },
  { id: 'vento', label: 'Soffia forte', last: 2.4, panel: ['cream', 0], ink: ['tint2', -0.45] },
  { id: 'terra', label: 'Solleva la strada', last: 2.4, panel: ['copper', 0.1], ink: ['board', -0.3] },
  { id: 'peso', label: 'Raddoppia il peso', last: 2.2, panel: ['gunmetal', 0], ink: ['accent', 0] },
  { id: 'misura', label: 'Scambia gatto e auto', last: 2.8, panel: ['secondary', 0.05], ink: ['tint2', 0.3] },
];
/** Ciò che un effetto fa spuntare: quello delle carte, più la gravità, che è solo della fiala. */
type Sign = PowerId | 'gravita';
/** I quattro effetti della fiala, nel suo ordine. */
const ECHOES = ['fulmine', 'ghiaccio', 'fiamma', 'gravita'] as const satisfies readonly Sign[];

/** Una carta: pannello inclinato di 12 gradi, bordo bianco, retino in basso e un'icona. Dietro, il dorso con la raggiera. */
function buildCard(kit: SetKit, card: SetPiece, { id, panel, ink }: Power): void {
  const lean = (w: number, h: number): Point[] => [[-w - h * SLANT, -h], [w - h * SLANT, -h], [w + h * SLANT, h], [-w + h * SLANT, h]];
  const face = kit.nextSeed();
  const drawn = kit.nextSeed();
  card.add(extrude(lean(0.44, 0.6), 0.09, 0.015), 'chalk');
  card.add(extrude(lean(0.35, 0.5), 0.02, 0), panel[0], { at: [0, 0, 0.05], tone: panel[1], outline: face });
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 7; i++) {
      const [x, y] = [-0.3 + i * 0.1 + (row % 2) * 0.05, -0.46 + row * 0.085];
      if (x > 0.34) continue;
      const tone = panel[1] > 0 ? panel[1] - 0.3 : panel[1] + 0.35;
      card.add(new THREE.CircleGeometry(0.04 - row * 0.008, 7), panel[0], { at: [x + y * SLANT, y, 0.062], tone, outline: face });
    }
  }
  for (const { shape, cut } of ICONS[id]() as Mark[]) {
    const put = shape.map(([x, y]): Point => [x * 0.27 + (y * 0.36 + 0.03) * SLANT, y * 0.36 + 0.03]);
    if (cut) card.add(extrude(put, 0.03, 0), panel[0], { at: [0, 0, 0.078], tone: panel[1] });
    else card.add(extrude(put, 0.024, 0), ink[0], { at: [0, 0, 0.074], tone: ink[1], outline: drawn });
  }
  const star = Array.from({ length: 22 }, (_, i): Point => {
    const r = i % 2 === 0 ? 1 : 0.55;
    return [-Math.sin((i / 22) * TAU) * r * 0.3, Math.cos((i / 22) * TAU) * r * 0.42];
  });
  card.add(extrude(lean(0.35, 0.5), 0.02, 0), 'accent', { at: [0, 0, -0.05] });
  card.add(extrude(star.map(([x, y]): Point => [x + y * SLANT, y]), 0.02, 0), 'secondary', { at: [0, 0, -0.066] });
}

/** Il nastro su cui girano le carte: un rettangolo ad angoli tondi, letto a passi uguali. */
function beltPath(stops: number): Float32Array {
  const fine = 1440;
  const at = (i: number): Point => {
    const a = (i / fine) * TAU;
    const soft = (v: number): number => Math.sign(v) * Math.abs(v) ** 0.62;
    return [soft(Math.sin(a)) * BELT.x, soft(Math.cos(a)) * BELT.h];
  };
  const reach = [0];
  for (let i = 1; i <= fine; i++) {
    const [[x0, y0], [x1, y1]] = [at(i - 1), at(i)];
    reach.push(reach[i - 1]! + hypot(x1 - x0, y1 - y0));
  }
  const path = new Float32Array(stops * 2);
  let k = 0;
  for (let i = 0; i < stops; i++) {
    while (reach[k]! < (i / stops) * reach[fine]!) k++;
    path.set(at(k), i * 2);
  }
  return path;
}

// ------------------------------------------------------------------ le figure

/** Un'utilitaria paffuta, muso verso +x. I fari sono due occhi spalancati. */
function buildCar(car: SetPiece): SetPiece[] {
  const hull: Point[] = [[-0.98, -0.2], [0.94, -0.2], [1.04, -0.06], [1, 0.16], [0.86, 0.27], [0.5, 0.34], [-0.84, 0.36], [-1.02, 0.24], [-1.06, 0]];
  const cabin: Point[] = [[-0.84, 0.32], [0.52, 0.32], [0.26, 0.76], [0.08, 0.86], [-0.42, 0.86], [-0.66, 0.74]];
  car.add(extrude(hull, 0.92, 0.07), 'tint2');
  car.add(extrude(cabin, 0.78, 0.06), 'chalk', { tone: -0.04 });
  for (const z of [-1, 1]) {
    car.add(extrude([[0.02, 0.4], [0.4, 0.4], [0.2, 0.7], [0.02, 0.74]], 0.03, 0), 'body', { at: [0, 0, z * 0.45] });
    car.add(extrude([[-0.68, 0.4], [-0.08, 0.4], [-0.08, 0.74], [-0.4, 0.74], [-0.56, 0.66]], 0.03, 0), 'body', { at: [0, 0, z * 0.45] });
    car.add(extrude([[-0.4, 0.4], [-0.26, 0.4], [-0.12, 0.74], [-0.26, 0.74]], 0.03, 0), 'tint2', { at: [0, 0, z * 0.462], tone: 0.5 });
    car.add(box(2.02, 0.07, 0.04, 0.01), 'chalk', { at: [-0.01, 0.06, z * 0.53] });
    car.add(box(0.14, 0.035, 0.05, 0.01), 'steel', { at: [-0.16, 0.2, z * 0.53] });
    for (const x of [-0.6, 0.6]) car.add(cylinder(0.36, 0.36, 0.05, 20, 0), 'rubber', { at: [x, -0.18, z * 0.5], rot: [PI / 2, 0, 0], tone: -0.2 });
    // Faro, pupilla e palpebra: guarda dove sta cadendo.
    car.add(cylinder(0.17, 0.17, 0.1, 20, 0.02), 'steel', { at: [1.0, 0.14, z * 0.29], rot: [0, 0, -PI / 2], tone: 0.3 });
    car.add(cylinder(0.135, 0.135, 0.05, 18, 0), 'chalk', { at: [1.06, 0.14, z * 0.29], rot: [0, 0, -PI / 2], glow: 0.7 });
    car.add(cylinder(0.055, 0.055, 0.05, 12, 0), 'rubber', { at: [1.075, 0.1, z * 0.27], rot: [0, 0, -PI / 2] });
    car.add(box(0.05, 0.12, 0.16, 0.01), 'signal', { at: [-1.06, 0.12, z * 0.34] });
  }
  car.add(box(0.05, 0.36, 0.64, 0), 'body', { at: [0.41, 0.56, 0], rot: [0, 0, 0.54] });
  car.add(box(0.05, 0.3, 0.6, 0), 'body', { at: [-0.77, 0.56, 0], rot: [0, 0, -0.38] });
  for (const x of [-1.07, 1.07]) car.add(box(0.1, 0.11, 0.94, 0.03), 'steel', { at: [x, -0.15, 0], tone: 0.2 });
  car.add(extrude(circlePoints(0.11, 12), 0.04, 0), 'rubber', { at: [1.05, 0.0, 0], rot: [0, PI / 2, 0], scale: [1.2, 0.8, 1] });
  return [-0.6, 0.6].map((x, i) => {
    const axle = car.moving(`ruote-${i}`, [x, -0.2, 0]);
    for (const z of [-0.46, 0.46]) {
      axle.add(cylinder(0.29, 0.29, 0.2, 22, 0.04), 'rubber', { at: [0, 0, z], rot: [PI / 2, 0, 0], tone: 0.1 });
      axle.add(cylinder(0.15, 0.15, 0.22, 14, 0.02), 'steel', { at: [0, 0, z], rot: [PI / 2, 0, 0], tone: 0.2 });
      for (const a of [0, PI / 2]) axle.add(box(0.24, 0.05, 0.23, 0), 'body', { at: [0, 0, z], rot: [0, 0, a] });
    }
    return axle;
  });
}

/** Un gatto seduto sul suo pezzo d'asfalto a mezz'aria: è l'unico che non si scompone. */
function buildCat(kit: SetKit, cat: SetPiece): SetPiece {
  const fur = kit.nextSeed();
  const ball = (r: number): THREE.BufferGeometry => new THREE.SphereGeometry(r, 12, 8);
  const chunk = Array.from({ length: 7 }, (_, i): Point => {
    const a = (-i / 7) * TAU;
    const r = 0.62 + ((i * 37) % 10) * 0.018;
    return [Math.cos(a) * r, Math.sin(a) * r * 0.78];
  });
  cat.add(plate(chunk, 0, -0.16, 0.96), 'gunmetal', { tone: -0.05 });
  cat.add(plate(chunk.map(([x, z]) => [x * 0.9, z * 0.9]), -0.16, -0.52, 0.45), 'tint1');
  cat.add(softLathe([[0, 0], [0.25, 0], [0.32, 0.1], [0.3, 0.3], [0.21, 0.5], [0.12, 0.6], [0, 0.62]], 20), 'tint3', { scale: [1, 1, 0.9], outline: fur });
  cat.add(ball(0.18), 'chalk', { at: [0, 0.3, 0.19], scale: [0.95, 1.3, 0.55] });
  for (const x of [-1, 1]) {
    cat.add(ball(0.16), 'tint3', { at: [x * 0.24, 0.12, 0.1], scale: [0.8, 0.85, 1.15], outline: fur });
    cat.add(ball(0.09), 'chalk', { at: [x * 0.11, 0.05, 0.31], scale: [1, 0.66, 1.2] });
  }
  const tail: Vec3[] = [[0.12, 0.08, -0.2], [0.42, 0.06, -0.16], [0.56, 0.22, -0.08], [0.48, 0.42, -0.04], [0.58, 0.6, -0.04]];
  cat.add(tube(tail, 0.065, 16, 8), 'tint3', { tone: -0.05, sway: (_, y) => clamp(y - 0.1, 0, 1) * 0.5 });
  cat.add(torus(0.17, 0.035, TAU, 20), 'secondary', { at: [0, 0.56, 0.02], rot: [PI / 2 - 0.12, 0, 0] });
  cat.add(ball(0.055), 'accent', { at: [0, 0.5, 0.2] });
  const head = cat.moving('testa', [0, 0.78, 0.05]);
  head.add(ball(0.29), 'tint3', { scale: [1.16, 0.92, 0.92], outline: fur });
  for (const x of [-1, 1]) {
    head.add(new THREE.ConeGeometry(0.13, 0.26, 4), 'tint3', { at: [x * 0.2, 0.28, 0], rot: [0, PI / 4, -x * 0.26], scale: [1, 1, 0.7], outline: fur });
    head.add(new THREE.ConeGeometry(0.075, 0.16, 4), 'chalk', { at: [x * 0.195, 0.25, 0.05], rot: [0, PI / 4, -x * 0.26], scale: [1, 1, 0.6] });
    // Occhi a mezz'asta: annoiato.
    head.add(ball(0.085), 'chalk', { at: [x * 0.13, 0.03, 0.22], scale: [1.1, 1, 0.5] });
    head.add(ball(0.045), 'rubber', { at: [x * 0.125, 0.005, 0.262], scale: [1, 1.1, 0.5] });
    head.add(box(0.21, 0.09, 0.05, 0.01), 'tint3', { at: [x * 0.13, 0.085, 0.262], rot: [-0.1, x * 0.25, 0], tone: -0.18 });
    head.add(ball(0.075), 'chalk', { at: [x * 0.055, -0.09, 0.25], scale: [1, 0.75, 0.6], outline: 5 });
  }
  head.add(ball(0.032), 'secondary', { at: [0, -0.045, 0.3], scale: [1.3, 0.8, 0.8] });
  return head;
}

/** Semaforo sradicato col suo zoccolo di cemento. L'origine è a metà del palo. */
function buildLights(piece: SetPiece): void {
  piece.add(cylinder(0.06, 0.06, 1.7, 10, 0), 'gunmetal', { at: [0, -0.1, 0] });
  piece.add(new THREE.DodecahedronGeometry(0.34, 0), 'cream', { at: [0, -1.05, 0], scale: [1, 0.8, 1], tone: -0.1 });
  piece.add(box(0.5, 1.16, 0.3, 0.06), 'accent', { at: [0, 1.1, 0], tone: 0.05 });
  piece.add(box(0.4, 1.04, 0.08, 0.03), 'rubber', { at: [0, 1.1, 0.14] });
  (['signal', 'accent', 'tint2'] as const).forEach((slot, i) => {
    const isOn = i === 0;
    piece.add(cylinder(0.125, 0.125, 0.06, 16, 0.01), slot, { at: [0, 1.43 - i * 0.33, 0.19], rot: [PI / 2, 0, 0], glow: isOn ? 1 : 0, tone: isOn ? 0 : -0.25 });
    piece.add(box(0.32, 0.035, 0.18, 0), 'rubber', { at: [0, 1.58 - i * 0.33, 0.25], rot: [0.2, 0, 0] });
  });
}

/** Quanto è alto lo zampillo su cui sta l'idrante. */
const JET = 0.9;
/** Un idrante sparato in aria dallo zampillo, fermo a metà: rende l'acqua e l'idrante, che si muovono da soli. */
function buildHydrant(piece: SetPiece): { water: SetPiece; body: SetPiece } {
  const ball = (r: number): THREE.BufferGeometry => new THREE.SphereGeometry(r, 8, 6);
  const water = piece.moving('acqua');
  const column: Point[] = [[0, 0], [0.46, 0], [0.27, 0.08], [0.18, 0.26], [0.16, 0.5], [0.22, 0.66], [0.38, 0.68], [0.47, 0.76], [0.4, 0.86], [0.2, JET], [0, JET]];
  water.add(softLathe(column, 16), 'tint2', { tone: 0.1 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.3;
    const [x, z] = [Math.cos(a), Math.sin(a)];
    water.add(ball(i % 2 === 0 ? 0.13 : 0.1), 'chalk', { at: [x * 0.42, 0.8, z * 0.42], scale: [1, 0.8, 1] });
    // Gocce che ricadono, a pera.
    const [far, y] = [0.62 + (i % 3) * 0.12, 0.66 - (i % 3) * 0.2];
    water.add(new THREE.ConeGeometry(0.075, 0.24, 7).translate(0, 0.1, 0), 'tint2', { at: [x * far, y, z * far], tone: 0.2 });
    water.add(ball(0.078), 'tint2', { at: [x * far, y - 0.03, z * far], tone: 0.2 });
  }
  const body = piece.moving('corpo', [0, JET, 0]);
  body.add(cylinder(0.24, 0.24, 0.07, 14, 0.01), 'secondary', { at: [0, 0.035, 0], tone: -0.15 });
  body.add(cylinder(0.155, 0.17, 0.44, 14, 0.01), 'secondary', { at: [0, 0.28, 0], tone: 0.15 });
  body.add(cylinder(0.21, 0.21, 0.07, 14, 0.01), 'accent', { at: [0, 0.52, 0] });
  body.add(new THREE.SphereGeometry(0.17, 14, 5, 0, TAU, 0, PI / 2), 'secondary', { at: [0, 0.55, 0], tone: 0.15 });
  body.add(cylinder(0.045, 0.055, 0.1, 6, 0), 'accent', { at: [0, 0.76, 0] });
  for (const side of [-1, 1]) {
    body.add(cylinder(0.075, 0.075, 0.16, 10, 0), 'secondary', { at: [side * 0.2, 0.36, 0], rot: [0, 0, PI / 2] });
    body.add(cylinder(0.1, 0.1, 0.06, 10, 0.01), 'accent', { at: [side * 0.29, 0.36, 0], rot: [0, 0, PI / 2] });
  }
  body.add(cylinder(0.12, 0.12, 0.1, 12, 0.01), 'accent', { at: [0, 0.32, 0.17], rot: [PI / 2, 0, 0] });
  return { water, body };
}

export function create({ kit, rig, emit, reducedMotion }: SetContext): HubSet {
  const rnd = random(48);
  /** Numero del disegno: sei al secondo, quattro a rotazione. */
  const drawing = uniform(0);
  const swell = uniform(1);
  /** Quanto conta ogni tipo di raggiera: punte, zigzag, onde, bolle. */
  const kinds = uniform(new THREE.Vector4(1, 0, 0, 0));
  /** Linee cinetiche: 1 = risucchiate al centro, negativo = sparate fuori. */
  const pull = uniform(0);
  /** Quanto entrano dai bordi le linee d'inchiostro dei colpi pesanti. */
  const rush = uniform(0);
  /** La luce nelle crepe: si spegne quando il colpo non c'è. */
  const ember = uniform(1);
  const frost = uniform(0);
  /** Dove guardano gli occhi dei palazzi. */
  const look = uniform(new THREE.Vector2());
  /** Di quanto si è spostato il gatto, e con lui ciò che gli spunta addosso. */
  const catShift = uniform(new THREE.Vector3());

  // ---------------------------------------------------------------- cielo: anelli d'aria intorno al colpo
  kit.sky({
    stops: [{ at: -1, slot: 'accent' }],
    over: (at) => {
      const from = at.sub(vec2(0, -0.02)).toVar();
      const broad = kit.grain(at.mul(vec2(0.16, 0.22)) as unknown as Vec2Node).toVar();
      const brush = kit.grain(at.mul(vec2(0.42, 0.6)) as unknown as Vec2Node).toVar();
      const far = length(from).add(broad.g.sub(0.5).mul(0.14)).toVar();
      const amber = stipple(at, 0.036, far.sub(0.62).div(0.7) as unknown as FloatNode);
      const burnt = stipple(at, 0.036, far.sub(1.3).div(0.9) as unknown as FloatNode);
      const color = mix(mix(kit.tone('accent'), kit.tone('accent', 0, 'mid'), amber), kit.tone('accent', 0, 'shade'), burnt);
      return color.mul(broad.r.sub(0.5).mul(0.14).add(brush.g.sub(0.5).mul(0.1)).add(1)) as unknown as Vec3Node;
    },
  });

  // ---------------------------------------------------------------- linee cinetiche
  const STROKES = 48;
  const wedge = new THREE.BufferGeometry();
  {
    const at: number[] = [];
    for (let i = 0; i < STROKES; i++) for (const corner of [0, 1, -1]) at.push(i, corner, 0);
    wedge.setAttribute('position', new THREE.BufferAttribute(new Float32Array(at), 3));
    wedge.setAttribute('normal', facing(at.length));
  }
  /** Cunei tutt'intorno, ridisegnati a ogni scatto. `place` mette ogni vertice, date la sua direzione, la sorte 0-1 del cuneo e se sta in fondo. */
  const strokesAt = (place: (way: Vec2Node, dice: FloatNode, isBase: FloatNode) => Vec3Node): Vec3Node =>
    Fn(() => {
      const [i, corner] = [positionLocal.x, positionLocal.y];
      const roll = hash(i.mul(7).add(drawing.mul(97)).add(3));
      const angle = i.add(hash(i.add(500)).mul(0.7)).add(roll.sub(0.5).mul(0.3)).div(STROKES).mul(TAU);
      const wide = hash(i.mul(3).add(drawing.mul(31)).add(900)).mul(0.036).add(0.012);
      const a = angle.add(corner.mul(wide)).toVar();
      const dice = hash(i.mul(5).add(drawing.mul(61)).add(40)).toVar();
      return place(vec2(sin(a), cos(a)) as unknown as Vec2Node, dice as unknown as FloatNode, abs(corner) as unknown as FloatNode);
    })() as unknown as Vec3Node;
  const inSky = strokesAt((way, dice, isBase) => {
    const tip = dice.mul(5).add(7.6).mul(float(1).sub(pull.max(0).mul(0.72)).add(pull.negate().max(0).mul(2.4)));
    return vec3(way.mul(mix(tip, float(46), isBase)), 0) as unknown as Vec3Node;
  });
  const lines = kit.piece('linee', { at: [HIT.x, HIT.y, -28], entrance: 'none', loose: 0 });
  lines.mesh(wedge, kit.custom(kit.tone('accent', -0.12, 'shade'), { airy: false, position: inSky })).frustumCulled = false;
  // Davanti a tutto, incollate ai bordi dello schermo: entrano quando si picchia forte o si carica. Accanto alle lettere restano corte.
  const inFront = strokesAt((way, dice, isBase) => {
    const edge = way.div(abs(way.x).max(abs(way.y))).toVar();
    const free = mix(float(0.06), float(0.24), smoothstep(-0.05, -0.4, edge.y)).add(step(0.99, edge.y).mul(0.12)).add(step(edge.y, -0.99).mul(0.18));
    const tip = float(1.04).sub(rush.mul(free).mul(dice.mul(0.6).add(0.4)).mul(1.5));
    const half = vec2(1).div(cameraProjectionMatrix.mul(vec4(1, 1, 0, 0)).xy).mul(cameraPosition.z.sub(1.5));
    return vec3(cameraPosition.xy.add(edge.mul(half).mul(mix(tip, float(1.8), isBase))), 1.5) as unknown as Vec3Node;
  });
  const ink = kit.piece('linee-colpo', { entrance: 'none', loose: 0 });
  const isWhite = varying(step(0.62, hash(positionLocal.x.add(77))), 'vWhite');
  const inkColor = mix(kit.tone('accent'), kit.tone('chalk'), isWhite) as unknown as Vec3Node;
  const inkMesh = ink.mesh(wedge.clone(), kit.custom(inkColor, { layer: 'front', airy: false, position: inFront }));
  inkMesh.frustumCulled = false;
  inkMesh.visible = false;

  // ---------------------------------------------------------------- raggiera
  const burst = kit.piece('raggiera', { at: [HIT.x, HIT.y, HIT.z], entrance: 'none', loose: 0.4 });
  const reach = uniformArray(SHEETS.map(({ inner, outer }) => new THREE.Vector2(inner, outer)), 'vec2');
  const spike = attribute<'vec4'>('aSpike', 'vec4');
  const press = attribute<'float'>('aPress', 'float');
  const sheet = spike.x;
  const spikeAt = Fn(() => {
    const i = spike.y as unknown as FloatNode;
    const u = spike.z;
    const n = spike.w;
    const bounds = reach.element(int(sheet)) as unknown as Vec2Node;
    // `dice` è la sorte fissa di ogni punta, `boil` quella che cambia a ogni disegno.
    const dice = (k: FloatNode, salt: number): FloatNode => hash(k.mul(17).add(sheet.mul(331)).add(salt)) as unknown as FloatNode;
    const boil = (k: FloatNode, salt: number): FloatNode => dice(k.add(drawing.mul(211)) as unknown as FloatNode, salt);
    const ray = (a: FloatNode, r: FloatNode): Vec2Node => vec2(sin(a), cos(a)).mul(r) as unknown as Vec2Node;
    const valley = (k: FloatNode): Vec2Node => {
      const a = k.add(dice(k, 1).sub(0.5).mul(0.42)).add(boil(k, 2).sub(0.5).mul(0.16)).div(n).mul(TAU);
      return ray(a as unknown as FloatNode, bounds.x.mul(dice(k, 3).mul(0.2).add(0.9)) as unknown as FloatNode);
    };
    const next = mod(i.add(1), n) as unknown as FloatNode;
    const tri = float(1).sub(abs(u.mul(2).sub(1))).toVar();
    const isAfter = step(0.5, u);
    const v0 = valley(i).toVar();
    const v1 = valley(next).toVar();
    const long = dice(i, 5);
    const tipR = bounds.y.mul(long.mul(long).mul(0.5).add(0.74)).mul(boil(i, 6).mul(0.1).add(0.95));
    const tipA = i.add(0.5).add(dice(i, 7).sub(0.5).mul(0.5)).add(boil(i, 8).sub(0.5).mul(0.14)).div(n).mul(TAU);
    const tip = ray(tipA as unknown as FloatNode, tipR as unknown as FloatNode).toVar();
    const from = mix(v0, v1, isAfter).toVar();
    const straight = mix(from, tip, tri).toVar();
    const out = straight.normalize().toVar();
    const side = vec2(out.y, out.x.negate()).toVar();
    const hand = isAfter.mul(2).sub(1);
    const depth = bounds.y.sub(bounds.x).toVar();
    // Zigzag: i fianchi della punta sono seghettati come una saetta.
    const saw = abs(fract(tri.mul(2)).sub(0.5)).mul(4).sub(1).mul(tri.mul(tri.oneMinus()).mul(4)).mul(depth).mul(0.2);
    const zigzag = straight.sub(side.mul(saw).mul(hand));
    // Onde: la punta si piega di lato, come una lingua di fuoco.
    const flame = straight.add(side.mul(sin(tri.mul(PI)).mul(0.34).sub(tri.mul(tri).mul(0.62)).mul(depth)));
    // Bolle: mezze lune gonfie tra una valle e l'altra.
    const heart = v0.add(v1).mul(0.58).toVar();
    const half = length(v1.sub(v0)).mul(0.5);
    const dome = heart.normalize().mul(sin(u.mul(PI))).mul(half).mul(long.mul(0.7).add(0.9));
    const bubble = heart.add(v0.mul(1.16).sub(heart).mul(cos(u.mul(PI)))).add(dome);
    const p = straight.mul(kinds.x).add(zigzag.mul(kinds.y)).add(flame.mul(kinds.z)).add(bubble.mul(kinds.w));
    const slip = vec2(0.11, -0.14).mul(press);
    return vec3(p.mul(step(0, u)).add(slip).mul(swell), positionLocal.z);
  })() as unknown as Vec3Node;
  const vSheet = varying(sheet, 'vSheet');
  const vPress = varying(press, 'vPress');
  const paper = Fn(() => {
    const at = positionLocal.xy.toVar();
    const far = length(at).div(swell.max(0.01)).toVar();
    const grain = kit.grain(at.mul(0.05) as unknown as Vec2Node).toVar();
    const is = (k: number): FloatNode => step(abs(vSheet.sub(k)), 0.5) as unknown as FloatNode;
    const dots = (from: number, to: number): FloatNode => stipple(at as unknown as Vec2Node, 0.34, far.sub(to).div(from - to) as unknown as FloatNode);
    // Il foglio in fondo prende la tinta dell'effetto scelto sulla fiala.
    const tinted = kit.tone('tint1').mul(kinds.x).add(kit.tone('tint2').mul(kinds.y)).add(kit.tone('signal').mul(kinds.z)).add(kit.tone('tint3').mul(kinds.w));
    const back = mix(tinted, kit.tone('accent'), dots(4.3, 7.4));
    const middle = mix(kit.tone('accent'), kit.tone('accent', 0.42), dots(3, 5.8));
    const near = mix(kit.tone('accent', 0.38), kit.tone('chalk'), dots(1.3, 3.9));
    const color = back.mul(is(0)).add(middle.mul(is(1))).add(near.mul(is(2))).add(kit.tone('chalk').mul(is(3)));
    // Il secondo inchiostro, che sborda sotto ogni foglio.
    const second = mix(kit.tone('tint1'), kit.tone('secondary'), is(0));
    return mix(color, second, vPress).mul(grain.r.sub(0.5).mul(0.12).add(grain.g.sub(0.5).mul(0.08)).add(1));
  })() as unknown as Vec3Node;
  const burstPaint = kit.custom(paper, { airy: false, position: spikeAt });
  burstPaint.mrtNode = kit.materials.layer('set', vSheet.mul(3).add(61) as unknown as FloatNode);
  burst.mesh(burstGeometry(), burstPaint).frustumCulled = false;

  /** L'anello d'aria di un'onda d'urto. */
  const ring = kit.piece('anello', { at: [HIT.x, HIT.y, HIT.z + 2], entrance: 'none', loose: 0 });
  const ringMesh = ring.mesh(new THREE.RingGeometry(0.93, 1, 72), kit.custom(kit.tone('chalk'), { airy: false }));
  ringMesh.visible = false;

  // ---------------------------------------------------------------- sotto la strada: la luce del colpo
  const glare = new THREE.MeshBasicNodeMaterial();
  glare.name = 'set-luce';
  {
    const at = positionLocal.xz.sub(vec2(HIT.x, HIT.z)).toVar();
    const far = length(at).toVar();
    const angle = at.x.atan(at.y).div(TAU).mul(64);
    const ray = hash(floor(angle).add(300)).mul(2.4).sub(1.2);
    const dark = stipple(positionLocal.xz as unknown as Vec2Node, 0.3, far.add(ray).sub(10).div(12) as unknown as FloatNode);
    const pale = stipple(positionLocal.xz as unknown as Vec2Node, 0.3, float(10).sub(far.add(ray)).div(6) as unknown as FloatNode);
    const lit = mix(mix(kit.tone('accent'), kit.tone('tint1'), dark), kit.tone('accent', 0.6), pale);
    const seen = mix(kit.tone('accent', -0.5, 'shade'), lit, ember) as unknown as Vec3Node;
    glare.colorNode = kit.materials.painted(seen, kit.tone('accent', 0, 'mid'), kit.tone('accent', 0, 'shade'), ember.mul(0.6) as unknown as FloatNode, 0.6);
    glare.mrtNode = kit.flat('set', 90);
  }
  const under = kit.piece('luce', { at: [0, ROAD, 0], entrance: 'none', loose: 0 });
  under.mesh(new THREE.PlaneGeometry(90, 60).rotateX(-PI / 2).translate(0, -0.35, -24), kit.owns(glare));

  // ---------------------------------------------------------------- i lastroni
  const slabs = fracture(rnd);
  const leaps: Leap[] = [];
  /** Apertura, giro in più, alzata, arretramento: quello che lo shader legge per ogni lastrone. */
  const states = slabs.map(() => new THREE.Vector4(1, 0, 0, 0));
  const stateOf = uniformArray(states, 'vec4');
  const heap = new Heap(kit);
  const beams = Array.from({ length: 19 }, (_, i): Point[] => {
    const a = -1.2 + ((i + rnd(-0.22, 0.22)) / 18) * 2.4;
    const w = rnd(0.026, 0.056);
    const at = (angle: number, r: number): Point => [HIT.x + Math.sin(angle) * r, HIT.z + Math.cos(angle) * r];
    return [at(a, rnd(2.6, 4.6)), at(a - w, 28), at(a + w, 28)];
  });
  slabs.forEach((slab, i) => {
    const { points, x, z, far, isWalk } = slab;
    const near = clamp((far - 3.4) / 9.5, 0, 1);
    const u = [(x - HIT.x) / far, (z - HIT.z) / far] as const;
    // Ai lati si impennano, sotto l'oggetto e il gatto restano quasi in piano.
    const wildness = isUnder(x, z) ? 0.55 : 1.3;
    const angle = ((1 - near) ** 1.05 * rnd(0.6, 1.05) + rnd(0.03, 0.12)) * wildness;
    const lift = ((1 - near) * rnd(0.3, 1.2) + rnd(0, 0.12)) * wildness;
    const skew = rnd(-0.5, 0.5);
    const axis: Point = [u[1] * Math.cos(skew) - u[0] * Math.sin(skew), -u[0] * Math.cos(skew) - u[1] * Math.sin(skew)];
    leaps.push(leapOf(slab, axis, lift, angle));
    const extra = { aPivot: [x, 0, z, i], aTilt: [...axis, angle, lift], aRay: [0] };
    const top = isWalk ? STEP : 0;
    const smaller = (k: number): Point[] => points.map(([px, pz]): Point => [x + (px - x) * k, z + (pz - z) * k]);
    const crust = isWalk ? 0.07 : 0.18;
    heap.add(plate(points, top, top - crust, 0.98), isWalk ? 'accent' : 'gunmetal', { tone: isWalk ? 0.12 : rnd(-0.2, -0.04) }, extra);
    heap.add(plate(smaller(0.95), top - crust, top - 0.55 - rnd(0, 0.35), 0.62), 'tint1', { tone: rnd(-0.1, 0.1) }, extra);
    const paintAt = (shape: Point[], slot: SlotName, tone: number, high: number, isRay = 0): void => {
      const cut = inside(shape, points);
      if (cut.length > 2) heap.add(plate(cut, top + high, top), slot, { tone, outline: 7 }, { ...extra, aRay: [isRay] });
    };
    const rect = (x0: number, x1: number, z0: number, z1: number): Point[] => [[x0, z0], [x0, z1], [x1, z1], [x1, z0]];
    if (isWalk) {
      // Mattonelle, e il cordolo chiaro verso la strada.
      for (let s = 0; s < 14; s++) paintAt(rect(-14, 14, -13 + s * 1.15, -12.94 + s * 1.15), 'copper', 0, 0.006);
      for (const side of [-1, 1]) {
        for (let s = 4.6; s < 11; s += 1.2) paintAt(rect(side * s - 0.03, side * s + 0.03, -13, 4), 'copper', 0, 0.006);
        paintAt(rect(side * (KERB + 0.22) - 0.14, side * (KERB + 0.22) + 0.14, -13, 4), 'chalk', 0, 0.012);
      }
      return;
    }
    for (const beam of beams) paintAt(beam, 'accent', 0, 0.008, 1);
    for (let s = -3; s <= 3; s++) paintAt(rect(s * 0.96 - 0.27, s * 0.96 + 0.27, -3.3, -0.9), 'chalk', -0.05, 0.014);
    for (let d = 0; d < 5; d++) paintAt(rect(-0.09, 0.09, -5.4 - d * 1.9, -4.3 - d * 1.9), 'chalk', -0.05, 0.014);
    for (const side of [-1, 1]) paintAt(rect(side * 3.05 - 0.07, side * 3.05 + 0.07, -13, -4), 'chalk', -0.05, 0.014);
  });
  const slabAt = Fn(() => {
    const pivot = attribute<'vec4'>('aPivot', 'vec4');
    const tilt = attribute<'vec4'>('aTilt', 'vec4');
    const state = stateOf.element(int(pivot.w.add(0.5))) as unknown as Vec4Node;
    const axis = vec3(tilt.x, 0, tilt.y).toVar();
    const angle = tilt.z.mul(state.x).add(state.y).toVar();
    const c = cos(angle).toVar();
    const s = sin(angle).toVar();
    const spin = (v: Vec3Node): Vec3Node =>
      v.mul(c).add(cross(axis, v).mul(s)).add(axis.mul(dot(axis, v)).mul(c.oneMinus())) as unknown as Vec3Node;
    normalLocal.assign(spin(normalLocal as unknown as Vec3Node));
    // Senza colpo i raggi dipinti sull'asfalto rientrano nella lastra.
    const rel = home.sub(pivot.xyz).sub(vec3(0, attribute<'float'>('aRay', 'float').mul(ember.oneMinus()).mul(0.06), 0));
    return pivot.xyz.add(spin(rel as unknown as Vec3Node)).add(vec3(0, tilt.w.mul(state.x).add(state.z), state.w));
  })() as unknown as Vec3Node;
  const road = kit.piece('strada', { at: [0, ROAD, 0], entrance: 'none', loose: 0, tap: 'Fai saltare il lastrone' });
  const roadMesh = road.mesh(
    heap.build((p, read) => {
      const [px, pz] = [read('aPivot', 0), read('aPivot', 2)];
      p.set(p.x - px, p.y, p.z - pz).applyAxisAngle(size.set(read('aTilt', 0), 0, read('aTilt', 1)), read('aTilt', 2));
      p.set(p.x + px, p.y + read('aTilt', 3), p.z + pz);
    }),
    paintMoved(kit, 'set-lastroni', { position: slabAt, frost: frost as unknown as FloatNode }),
  );
  roadMesh.userData.glow = 0;
  roadMesh.frustumCulled = false;

  // ---------------------------------------------------------------- palazzi
  const petalAt = Fn(() => {
    const p = home.add(attribute<'vec3'>('aFly', 'vec3').mul(own('fly').max(0))).toVar();
    const side = own('side');
    const raw = own('bend').mul(p.y).div(own('tall')).toVar();
    const a = select(abs(raw).lessThan(0.0005), float(0.0005), raw).toVar();
    const c = cos(a).toVar();
    const s = sin(a).toVar();
    const along = p.y.div(a);
    const x = p.x.mul(side);
    const n = normalLocal.toVar();
    normalLocal.assign(vec3(n.x.mul(c).add(n.y.mul(s).mul(side)), n.y.mul(c).sub(n.x.mul(s).mul(side)), n.z));
    return vec3(side.mul(along.mul(c.oneMinus()).add(x.mul(c))), along.mul(s).sub(x.mul(s)), p.z);
  })() as unknown as Vec3Node;
  const masonry = paintMoved(kit, 'set-palazzi', { position: petalAt, frost: frost as unknown as FloatNode });

  /** Un fusto che s'incurva: palazzo o lampione. `bend` è quanto s'incurva a riposo. */
  interface Stem {
    piece: SetPiece;
    mesh: THREE.Mesh;
    side: number;
    lean: number;
    bend: number;
    far: number;
    /** Dove sta il piede, sulla pianta. */
    foot: Point;
    /** Secondi in cui resta dritto perché lo si è toccato. */
    hold: number;
    /** È in aria dopo un salto: quando torna giù fa tremare la strada. */
    isUp: boolean;
    seen: number;
    open: Spring;
    squash: Spring;
    hop: Spring;
  }
  function plant(piece: SetPiece, bricks: Heap, at: Vec3, side: number, lean: number, bend: number, tall: number, i: number): Stem {
    const geometry = bricks.build((p, read) => {
      p.set(p.x + read('aFly', 0), p.y + read('aFly', 1), p.z + read('aFly', 2));
      curve(p, side, bend, tall);
    });
    const mesh = piece.mesh(geometry, masonry);
    Object.assign(mesh.userData, { glow: 1, fly: 1, side, bend, tall });
    mesh.frustumCulled = false;
    piece.group.rotation.z = -side * lean;
    const soft = 62 + (i % 4) * 12;
    return {
      piece, mesh, side, lean, bend, hold: 0, isUp: false, seen: 0,
      far: hypot(at[0] - HIT.x, at[2] - HIT.z),
      foot: [at[0], at[2]],
      open: new Spring({ stiffness: soft, damping: 7.5 }, 1),
      squash: new Spring({ stiffness: 190, damping: 9 }, 1),
      hop: new Spring({ stiffness: 130, damping: 8 }),
    };
  }

  const stems = TOWERS.map(({ at, yaw, cells: [w, h, d], cell, lean, bend, wall, trim, windows, roof, awning, crumble, delay }, t) => {
    const side = Math.sign(at[0]);
    const tall = h * cell;
    const base: Vec3 = [at[0], at[1] - 0.05, at[2]];
    const piece = kit.piece(`palazzo-${t}`, { at: base, rot: [0, yaw, 0], entrance: 'fold', delay, loose: 0.5, tap: 'Raddrizza il palazzo' });
    const bricks = new Heap(kit);
    const [wallSeed, frameSeed, paneSeed, trimSeed] = [kit.nextSeed(), kit.nextSeed(), kit.nextSeed(), kit.nextSeed()];
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        for (let k = 0; k < d; k++) {
          const c: Vec3 = [(i - (w - 1) / 2) * cell, (j + 0.5) * cell, (k - (d - 1) / 2) * cell];
          const out = (side * c[0]) / (w * cell) + 0.5;
          const gone = clamp((out * 0.75 + (j / h) * 1.15 + rnd(-0.12, 0.12) - crumble) / 0.55, 0, 1);
          const isFront = k === d - 1;
          const isInner = side < 0 ? i === w - 1 : i === 0;
          const isShell = isFront || k === 0 || i === 0 || i === w - 1 || j === h - 1;
          if (!isShell && gone === 0 && j < h - 3) continue;
          /** Cubo che vola via da `heart` girando su sé stesso: più è lontano dal muro, più è piccolo. */
          const loose = (heart: Vec3, force: number, shrink: number, spin: number): Extra => {
            const fly = new THREE.Vector3(side * rnd(0.35, 1.25), rnd(0.1, 0.9), rnd(-0.3, 0.8)).multiplyScalar(force);
            const tumble = new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(-1, 1) * spin, rnd(-1, 1) * spin, rnd(-1, 1) * spin));
            const v = new THREE.Vector3();
            return {
              aFly: (p) => {
                const [x, y, z] = [p.x, p.y, p.z];
                v.set(x - heart[0], y - heart[1], z - heart[2]).applyQuaternion(tumble).multiplyScalar(1 - shrink);
                return [heart[0] + fly.x + v.x - x, heart[1] + fly.y + v.y - y, heart[2] + fly.z + v.z - z];
              },
            };
          };
          if (gone > 0.42 && rnd() > 0.45) {
            const half = cell / 2;
            for (let q = 0; q < 8; q++) {
              const part: Vec3 = [c[0] + ((q & 1) - 0.5) * half, c[1] + (((q >> 1) & 1) - 0.5) * half, c[2] + ((q >> 2) - 0.5) * half];
              const pick = rnd();
              const slot = pick > 0.86 ? 'accent' : pick > 0.7 ? trim[0] : wall[0];
              const tone = wall[1] + rnd(-0.1, 0.15);
              bricks.add(new THREE.BoxGeometry(half, half, half), slot, { at: part, tone }, loose(part, gone ** 1.2 * 4.4, 0.1 + gone * 0.45, gone * 1.6));
            }
            continue;
          }
          const extra = loose(c, gone ** 1.4 * 2.6, gone * 0.5, gone * 1.2);
          bricks.add(new THREE.BoxGeometry(cell, cell, cell), wall[0], { at: c, tone: wall[1], outline: gone > 0 ? undefined : wallSeed }, extra);
          if (!isFront && !isInner) continue;
          /** Attacca un pezzo alla facciata, nelle misure della cella: `u` verso destra, `v` verso l'alto, `proud` in fuori. */
          const stick = (geometry: THREE.BufferGeometry, slot: SlotName, u: number, v: number, proud: number, finish: Finish = {}): void => {
            const y = c[1] + v * cell;
            const out = cell / 2 + proud;
            if (isFront) bricks.add(isInner ? geometry.clone() : geometry, slot, { ...finish, at: [c[0] + u * cell, y, c[2] + out] }, extra);
            if (isInner) bricks.add(geometry, slot, { ...finish, at: [c[0] - side * out, y, c[2] + side * u * cell], rot: [0, (-side * PI) / 2, 0] }, extra);
          };
          const pane = (u: number, v: number, wide: number, high: number, slot: SlotName, tone: number, glow: number, outline: number, proud: number): void =>
            stick(new THREE.PlaneGeometry(wide * cell, high * cell), slot, u, v, proud, { tone, glow, outline });
          const isLit = rnd() > 0.34;
          const glass: readonly [SlotName, number, number] = isLit ? ['accent', 0.25, 0.8] : rnd() > 0.5 ? ['tint2', -0.3, 0] : ['body', 0, 0];
          if (j === 0) {
            if (!awning) continue;
            // Il negozio: porta in mezzo, vetrine ai lati, tenda a righe.
            if (i === 1 && isFront) {
              pane(0, -0.06, 0.56, 0.88, 'body', -0.1, 0, frameSeed, 0.015);
              pane(0, -0.02, 0.42, 0.72, 'accent', 0.3, 0.8, paneSeed, 0.03);
            } else {
              pane(0, 0, 0.9, 0.66, 'body', -0.1, 0, frameSeed, 0.015);
              pane(0, 0, 0.78, 0.54, 'accent', 0.35, 0.9, paneSeed, 0.03);
              pane(-0.16, -0.12, 0.2, 0.3, trim[0], -0.35, 0, trimSeed, 0.04);
              pane(0.16, -0.16, 0.26, 0.2, awning, -0.2, 0, trimSeed, 0.04);
            }
            for (let s = 0; s < 4; s++) {
              const strip = new THREE.BoxGeometry(cell / 4, 0.05, 0.5).rotateX(0.62).translate(0, 0, 0.18);
              stick(strip, s % 2 === 0 ? 'chalk' : awning, -0.375 + s * 0.25, 0.42, 0);
            }
            continue;
          }
          if (windows === 'quadre') {
            pane(0, 0.02, 0.66, 0.74, 'body', -0.1, 0, frameSeed, 0.015);
            for (const u of [-0.14, 0.14]) pane(u, 0.02, 0.24, 0.62, ...glass, paneSeed, 0.03);
            pane(0, -0.39, 0.8, 0.09, trim[0], trim[1], 0, trimSeed, 0.045);
          } else if (windows === 'alte') {
            for (const u of [-0.24, 0.24]) {
              pane(u, 0, 0.32, 0.86, 'body', -0.1, 0, frameSeed, 0.015);
              pane(u, 0, 0.22, 0.76, ...glass, paneSeed, 0.03);
            }
          } else {
            pane(0, 0, 1, 0.5, 'body', -0.1, 0, frameSeed, 0.015);
            pane(0, 0, 0.88, 0.38, ...glass, paneSeed, 0.03);
            pane(0, 0.36, 1, 0.08, trim[0], trim[1], 0, trimSeed, 0.045);
          }
          const luck = rnd();
          if (luck < 0.1) {
            stick(new THREE.BoxGeometry(0.42, 0.28, 0.2), 'steel', 0.12, -0.3, 0.1, { tone: 0.1 });
            stick(new THREE.CircleGeometry(0.09, 10), 'body', 0.2, -0.3, 0.215);
          } else if (luck < 0.24) {
            stick(new THREE.BoxGeometry(0.78, 0.14, 0.2), 'copper', 0, -0.4, 0.1, { tone: -0.2 });
            const bush = kit.nextSeed();
            for (let f = 0; f < 5; f++) {
              const isPink = f % 2 === 0;
              stick(new THREE.IcosahedronGeometry(0.1, 0), isPink ? 'tint3' : 'tint2', -0.26 + f * 0.13, isPink ? -0.3 : -0.25, 0.12, { outline: bush });
            }
          } else if (luck < 0.34 && isFront) {
            stick(new THREE.BoxGeometry(0.96, 0.07, 0.34), trim[0], 0, -0.44, 0.17, { tone: trim[1] });
            stick(new THREE.BoxGeometry(0.96, 0.04, 0.03), 'rubber', 0, -0.12, 0.32);
            for (let b = 0; b < 6; b++) stick(new THREE.BoxGeometry(0.03, 0.34, 0.03), 'rubber', -0.4 + b * 0.16, -0.27, 0.32, { outline: 9 });
          }
        }
      }
    }
    const still = { aFly: [0, 0, 0] };
    const inner = -side * ((w - 1) / 2) * cell;
    bricks.add(new THREE.BoxGeometry(cell * 1.12, 0.16, d * cell + 0.16), trim[0], { at: [inner - side * 0.04, tall + 0.02, 0], tone: trim[1] }, still);
    if (roof === 'serbatoio') {
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        bricks.add(new THREE.BoxGeometry(0.07, 0.7, 0.07), 'rubber', { at: [inner + x * 0.32, tall + 0.35, z * 0.32] }, still);
      }
      bricks.add(cylinder(0.55, 0.5, 0.95, 14, 0), 'copper', { at: [inner, tall + 1.1, 0] }, still);
      bricks.add(new THREE.ConeGeometry(0.66, 0.45, 14), 'tint1', { at: [inner, tall + 1.78, 0], tone: -0.2 }, still);
    } else if (roof === 'antenna') {
      bricks.add(new THREE.BoxGeometry(0.09, 2.2, 0.09), 'rubber', { at: [inner, tall + 1.1, 0] }, still);
      for (const [y, l] of [[1.1, 1.1], [1.5, 0.8], [1.9, 0.5]] as const) {
        bricks.add(new THREE.BoxGeometry(l, 0.07, 0.07), 'rubber', { at: [inner, tall + y, 0] }, still);
      }
    }
    return plant(piece, bricks, at, side, lean, bend, tall, t);
  });
  const TOWER_COUNT = stems.length;

  // ---------------------------------------------------------------- lampioni piegati come fili d'erba
  for (const [i, at] of ([[-5.1, ROAD + STEP, -6.3], [6.7, ROAD + STEP, -7.3]] as const).entries()) {
    const side = Math.sign(at[0]);
    const piece = kit.piece(`lampione-${i}`, { at, rot: [0, side * 0.5, 0], entrance: 'fold', delay: 0.06, loose: 0.8 });
    const parts = new Heap(kit);
    const still = { aFly: [0, 0, 0] };
    parts.add(cylinder(0.14, 0.2, 0.3, 12, 0.02), 'gunmetal', { at: [0, 0.15, 0], tone: -0.2 }, still);
    parts.add(new THREE.CylinderGeometry(0.055, 0.075, 2.7, 9, 14), 'gunmetal', { at: [0, 1.6, 0], tone: -0.2 }, still);
    parts.add(new THREE.BoxGeometry(0.8, 0.08, 0.1), 'gunmetal', { at: [side * 0.32, 2.94, 0], tone: -0.2 }, still);
    parts.add(new THREE.BoxGeometry(0.62, 0.16, 0.3), 'gunmetal', { at: [side * 0.62, 2.9, 0], tone: -0.1 }, still);
    parts.add(new THREE.BoxGeometry(0.52, 0.1, 0.24), 'accent', { at: [side * 0.62, 2.79, 0], tone: 0.5, glow: 1 }, still);
    stems.push(plant(piece, parts, at, side, 0.1, 1.9, 3, i));
  }

  // ---------------------------------------------------------------- la città in fondo
  const skyline = kit.piece('orizzonte', { at: [0, ROAD, 0], entrance: 'rise', delay: 0.02, loose: 0.2 });
  for (let i = 0; i < 26; i++) {
    const x = -23 + i * 1.84 + rnd(-0.4, 0.4);
    const h = 2.4 + Math.abs(x) * 0.2 + rnd(-0.7, 1.4);
    const w = rnd(1.5, 2.3);
    const z = -25.5 - rnd(0, 1.6);
    const slot = (['secondary', 'tint1', 'board'] as const)[i % 3]!;
    const middle = h / 2 - 0.3;
    const lean = -x * 0.012;
    skyline.add(new THREE.BoxGeometry(w, h, 1.4), slot, { at: [x, middle, z], rot: [0, 0, lean], tone: -0.1 });
    for (let k = 0; k < 5; k++) {
      const [u, v] = [((k % 2) - 0.5) * w * 0.46, h * 0.86 - Math.floor(k / 2) * 0.85 - 0.6];
      if (rnd() < 0.25) continue;
      skyline.add(new THREE.PlaneGeometry(0.42, 0.5), 'accent', { at: [x + u - lean * (v - middle), v, z + 0.72], rot: [0, 0, lean], tone: 0.2, glow: 0.5 });
    }
  }

  // ---------------------------------------------------------------- le carte
  const CARDS = POWERS.length;
  const STOPS = 12;
  const belt = beltPath(CARDS * STOPS);
  const cards = POWERS.map((power, i) => {
    const card = kit.piece(`carta-${power.id}`, { at: [0, BELT.y, BELT.z], entrance: 'grow', delay: 0.26 + (i % 5) * 0.03, loose: 0.6, tap: power.label });
    buildCard(kit, card, power);
    return {
      card,
      flip: new Spring({ stiffness: 70, damping: 10 }),
      pop: new Spring({ stiffness: 150, damping: 11 }),
      fall: new Spring({ stiffness: 60, damping: 8 }),
    };
  });

  // ---------------------------------------------------------------- cose che volano: in aria e a terra
  interface Flyer {
    piece: SetPiece;
    /** Com'è girato in volo e com'è girato a terra. */
    air: THREE.Euler;
    lying: THREE.Euler;
    /** Da dove vola a dove si posa. */
    down: THREE.Vector3;
    up: Spring;
    roll: Spring;
  }
  function flyer(piece: SetPiece, air: Vec3, down: Vec3, lying: Vec3): Flyer {
    piece.group.rotation.set(...air);
    return {
      piece,
      air: new THREE.Euler(...air),
      lying: new THREE.Euler(...lying),
      down: new THREE.Vector3(...down),
      up: new Spring({ stiffness: 60, damping: 7 }, 1),
      roll: new Spring({ stiffness: 42, damping: 7 }),
    };
  }
  const CAR: Vec3 = [-4.15, -1.14, -6.2];
  const car = kit.piece('auto', { at: CAR, entrance: 'grow', delay: 0.2, loose: 1.2, apart: [-0.8, 0.1, 0], tap: "Fai girare l'auto" });
  const axles = buildCar(car);
  // A testa in giù, con lo zoccolo strappato in cima: le tre luci stanno dritte tra l'oggetto e il bordo della fascia.
  const SIGNAL: Vec3 = [3.6, 0.02, -5.8];
  const signal = kit.piece('semaforo', { at: SIGNAL, entrance: 'grow', delay: 0.24, loose: 1.2, apart: [0.8, 0.1, 0] });
  buildLights(signal);
  const flyers = [
    flyer(car, [0.24, -2.42, -0.36], [1.35, ROAD + 0.49 - CAR[1], -1.4], [0, -1.35, 0]),
    flyer(signal, [0.12, -0.3, 2.9], [0.2, ROAD + STEP + 1.2 - SIGNAL[1], -0.4], [0, -0.3, 0]),
  ] as const;

  /** Di quanto è sollevato il marciapiede sotto l'idrante quando il colpo c'è. */
  const SHELF = 0.3;
  const hydrant = kit.piece('idrante', { at: [5.35, ROAD + STEP + SHELF, -5.4], entrance: 'grow', delay: 0.28, loose: 0.8, apart: [0.4, 0, 0] });
  const { water, body: plug } = buildHydrant(hydrant);

  const CAT: Vec3 = [-2.3, -1.86, -2.6];
  const cat = kit.piece('gatto', { at: CAT, entrance: 'grow', delay: 0.3, loose: 0, apart: [-0.5, -0.1, 0.4], tap: 'Saluta il gatto' });
  const catHead = buildCat(kit, cat);

  // ---------------------------------------------------------------- macerie sospese
  const BITS = 190;
  const bits = {
    home: new Float32Array(BITS * 3),
    at: new Float32Array(BITS * 3),
    speed: new Float32Array(BITS * 3),
    axis: Array.from({ length: BITS }, () => new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize()),
    size: new Float32Array(BITS * 3),
    phase: new Float32Array(BITS),
    seen: new Uint8Array(BITS),
  };
  const chunk = new THREE.BoxGeometry(1, 1, 1);
  const bitCel = new Float32Array(BITS * 4);
  const BIT_SLOTS: readonly Ink[] = [
    ['secondary', 0], ['tint1', 0], ['board', 0.15], ['gunmetal', -0.1], ['cream', 0], ['tint1', -0.2],
    ['accent', 0], ['secondary', -0.15], ['gunmetal', 0.1], ['tint2', 0], ['chalk', 0], ['tint3', 0],
  ];
  /** Intorno a gatto, auto, semaforo e carte niente macerie, o ne sporcano la sagoma: centro e raggio visti dallo schermo. */
  const KEEP_CLEAR: readonly (readonly [number, number, number, number])[] = [
    [CAT[0], CAT[1] + 0.35, CAT[2], 0.075], [...CAR, 0.075], [SIGNAL[0] - 0.24, SIGNAL[1] - 1.06, SIGNAL[2], 0.062],
    ...cards.map((_, i): [number, number, number, number] => [belt[i * STOPS * 2]!, BELT.y + belt[i * STOPS * 2 + 1]!, BELT.z, 0.055]),
  ];
  const crowds = (x: number, y: number, z: number): boolean =>
    KEEP_CLEAR.some(([cx, cy, cz, r]) => hypot(x / (7.1 - z) - cx / (7.1 - cz), y / (7.1 - z) - cy / (7.1 - cz)) < r);
  for (let i = 0; i < BITS; i++) {
    // Tre zone: l'anello attorno alla raggiera, la fascia sotto il titolo, qualche scheggia vicina ai lati.
    const zone = i % 10;
    let [x, y, z, s] = [0, 0, 0, 0];
    if (zone < 6) {
      const a = rnd(0, TAU);
      z = rnd(-12, -6.4);
      const r = rnd(3.4, 7.4) * (0.62 - z * 0.034);
      [x, y, s] = [Math.sin(a) * r * 1.25, max(ROAD + 0.5, Math.cos(a) * r + 0.6), rnd(0.1, 0.34)];
    } else if (zone < 9) {
      z = rnd(-9, -4.9);
      [x, y, s] = [rnd(1.3, 5.4) * (i % 2 === 0 ? 1 : -1), rnd(-1.85, -0.75), rnd(0.08, 0.24)];
    } else {
      z = rnd(-4, -0.5);
      [x, y, s] = [rnd(2.9, 4.6) * (i % 20 === 9 ? 1 : -1), rnd(-1.95, -1.25), rnd(0.05, 0.12)];
    }
    while (crowds(x, y, z)) x += x < 0 ? -0.3 : 0.3;
    bits.home.set([x, y, z], i * 3);
    bits.size.set([s * rnd(0.8, 1.7), s * rnd(0.7, 1), s], i * 3);
    bits.phase[i] = rnd(0, TAU);
    const [slot, tone] = BIT_SLOTS[Math.floor(rnd(0, BIT_SLOTS.length - 0.01))]!;
    bitCel.set([slotIndex(slot), kit.nextSeed(), 0, tone], i * 4);
  }
  bits.at.set(bits.home);
  chunk.setAttribute('aCel', new THREE.InstancedBufferAttribute(bitCel, 4));
  const rubble = new THREE.InstancedMesh(chunk, paintMoved(kit, 'set-macerie', { frost: frost as unknown as FloatNode, isWhole: true }), BITS);
  rubble.userData.glow = 0;
  rubble.frustumCulled = false;
  rubble.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const dust = kit.piece('macerie', { entrance: 'none', loose: 0 });
  dust.group.add(rubble);

  // ---------------------------------------------------------------- ciò che i poteri fanno spuntare
  const SPROUTS = [
    'fiamma', 'ghiaccio', 'occhio', 'fulmine', 'scudo', 'pugno', 'molla', 'vento', 'terra', 'peso', 'ala', 'onda', 'gravita',
  ] as const satisfies readonly Sign[];
  /** Per ogni potere: quanto è cresciuto, e di quanto è spostato tutto insieme (zeri espliciti: un Vector4 nasce con w = 1). */
  const amounts = SPROUTS.map(() => new THREE.Vector4(0, 0, 0, 0));
  const sprouts = new Heap(kit);
  /** `late` 0-1 lo fa aspettare, `flutter` lo agita, `gaze` lo fa guardare in giro, `rides` = 1 segue il gatto. */
  interface Growth {
    late?: number;
    flutter?: number;
    gaze?: number;
    rides?: number;
  }
  /** Un solido che cresce da `root` quando il suo potere è in corso. */
  function sprout(kind: (typeof SPROUTS)[number], root: Vec3, geometry: THREE.BufferGeometry, slot: SlotName, finish: Finish, growth: Growth = {}): void {
    const { late = 0, flutter = 0, gaze = 0, rides = 0 } = growth;
    sprouts.add(geometry, slot, finish, { aRoot: [...root, SPROUTS.indexOf(kind)], aLive: [late, flutter, gaze, rides] });
  }
  const cracks = slabs.filter(({ x, z, far }) => far > 3.4 && z < -1.2 && Math.abs(x) < 6.4 && !(Math.abs(x) < 1.7 && z > -3));
  cracks.forEach(({ points, x, z, far }, i) => {
    // A metà di un lato, appena fuori dalla lastra: dentro la crepa.
    const [a, b] = [points[i % points.length]!, points[(i + 1) % points.length]!];
    const at: Vec3 = [x + ((a[0] + b[0]) / 2 - x) * 1.08, ROAD - 0.1, z + ((a[1] + b[1]) / 2 - z) * 1.08];
    const late = clamp((far - 3) / 11, 0, 1);
    const tall = rnd(0.55, 0.95);
    const flip = i % 2 === 0 ? 1 : -1;
    for (const [k, slot, tone] of [[1, 'tint1', 0], [0.66, 'accent', 0], [0.36, 'accent', 0.6]] as const) {
      const tongue = extrude(FLAME.map(([u, v]): Point => [u * flip * 0.62 * k * tall, (v * 0.95 + 0.92) * k * tall]), 0.05, 0);
      sprout('fiamma', at, tongue, slot, { at: [at[0], at[1], at[2] + (1 - k) * 0.12], tone, glow: 0.8 }, { late, flutter: tall });
    }
    if (i % 2 === 1) return;
    const root: Vec3 = [x, ROAD, z];
    for (let s = 0; s < 4; s++) {
      const h = (s === 0 ? 0.95 : rnd(0.35, 0.65)) * tall * 1.5;
      const spike = new THREE.CylinderGeometry(0, 0.17 * h + 0.05, h, 5).translate(0, h / 2, 0).toNonIndexed();
      spike.computeVertexNormals();
      const finish: Finish = { at: [x + (s - 1.5) * 0.17, ROAD, z + (s % 2) * 0.14], rot: [rnd(-0.2, 0.3), 0, (1.5 - s) * 0.34], tone: 0.3 + s * 0.12 };
      sprout('ghiaccio', root, spike, s === 2 ? 'chalk' : 'tint2', finish, { late });
    }
  });
  /** Sulla colonna di schermo del gatto: lì davanti lo si copre, e dietro non ci si vede. */
  const meetsCat = (x: number, z: number): boolean => Math.abs(x / (7.1 - z) - CAT[0] / (7.1 - CAT[2])) < 0.07;
  /** Un occhio da fumetto rivolto a chi guarda. */
  const eye = (at: Vec3, r: number, late: number): void => {
    const [x, y, z] = at;
    const pupil: Growth = { late, gaze: r * 0.42 };
    sprout('occhio', at, extrude(circlePoints(r, 20), 0.08, 0), 'chalk', { at, scale: [1, 1.14, 1], glow: 0.35 }, { late });
    sprout('occhio', at, extrude(circlePoints(r * 0.48, 14), 0.04, 0), 'rubber', { at: [x, y, z + 0.06], scale: [0.9, 1.14, 1], tone: -0.3 }, pupil);
    sprout('occhio', at, new THREE.CircleGeometry(r * 0.15, 8), 'chalk', { at: [x - r * 0.16, y + r * 0.22, z + 0.095], glow: 1 }, pupil);
  };
  const pair = (at: Vec3, r: number, late: number): void => [-1, 1].forEach((s) => eye([at[0] + s * r * 1.12, at[1], at[2]], r, late));
  stems.slice(0, TOWER_COUNT).forEach(({ side, lean, bend }, t) => {
    const { at, yaw, cells: [w, h, d], cell } = TOWERS[t]!;
    for (const level of t % 4 < 2 ? [0.2, 0.62] : [0.45, 0.7]) {
      const p = new THREE.Vector3(-side * w * cell * 0.12, h * cell * level, (d * cell) / 2 + 0.3);
      curve(p, side, bend, h * cell);
      p.applyAxisAngle(size.set(0, 0, 1), -side * lean).applyAxisAngle(size.set(0, 1, 0), yaw);
      pair([p.x + at[0], p.y + at[1], p.z + at[2] + 0.35], 0.52, clamp(t / 8 + level * 0.3, 0, 1));
    }
  });
  slabs
    .filter(({ x, z, far, isWalk }) => !isWalk && far > 5 && z < -3 && Math.abs(x) > 1.6)
    .forEach(({ x, z }, i) => pair([meetsCat(x, z) ? x - 0.9 : x, ROAD + 0.62, z + 0.2], 0.2 + (i % 3) * 0.06, (i % 5) / 5));
  // La saetta: dal bordo alto dello schermo fino alla strada, contorno giallo e cuore bianco.
  {
    /** Una spezzata che si assottiglia: larga `w` all'inizio, `rise` stacca i due bordi. */
    const taper = (path: readonly Point[], w: number, thin: number, rise: number): Point[] => [
      ...path.map(([x, y], i): Point => [x - w * (1 - i * thin), y]),
      ...path.map(([x, y], i): Point => [x + w * (1 - i * thin), y + (i === path.length - 1 ? 0 : rise)]).reverse(),
    ];
    const joints: Point[] = [[0.9, 10.6], [-0.5, 8.2], [0.55, 7.7], [-0.75, 5.2], [0.35, 4.6], [-0.6, 2.4], [0.3, 1.9], [-0.1, 0]];
    const at: Vec3 = [-3.6, ROAD, -7.4];
    const cloud: Vec3 = [at[0] + 0.9, ROAD + 10.6, at[2]];
    sprout('fulmine', cloud, extrude(taper(joints, 0.6, 0.113, 0.16), 0.12, 0), 'accent', { at, glow: 0.9 }, { flutter: 0.2 });
    sprout('fulmine', cloud, extrude(taper(joints, 0.29, 0.113, 0.16), 0.12, 0), 'chalk', { at: [at[0], at[1], at[2] + 0.1], glow: 1 }, { flutter: 0.2 });
    // Da lì corre sull'asfalto fino a chi guarda, passando ai lati del gatto.
    for (const [x, z] of [[-3.1, -0.6], [-0.5, -0.7], [1.9, -1.2], [4, -2.4], [-6.6, -3]] as const) {
      const [dx, dz] = [x - at[0], z - at[2]];
      const l = hypot(dx, dz);
      const path = Array.from({ length: 9 }, (_, i): Point => {
        const [t, jag] = [i / 8, i % 8 === 0 ? 0 : (i % 2 === 0 ? 0.36 : -0.36) * rnd(0.7, 1.2)];
        return [at[0] + dx * t - (dz / l) * jag, -(at[2] + dz * t + (dx / l) * jag)];
      });
      for (const [w, slot, y] of [[0.3, 'accent', 0], [0.14, 'chalk', 0.06]] as const) {
        // Segue l'asfalto, che verso il colpo è più alto.
        const strip = extrude(taper(path, w, 0.1, 0.05), 0.05, 0).rotateX(-PI / 2);
        const p = strip.getAttribute('position');
        for (let v = 0; v < p.count; v++) {
          const far = hypot(p.getX(v), p.getZ(v) - HIT.z);
          p.setY(v, p.getY(v) + ROAD + 0.2 + y + clamp(1.1 - (far - 5) * 0.16, 0, 1));
        }
        sprout('fulmine', at, strip, slot, { glow: 1 }, { late: 0.5, flutter: 0.16 });
      }
    }
  }
  // I colpi: stelle da fumetto sparse per la strada.
  const HITS: readonly (readonly [number, number, number, number])[] = [
    [-3.5, -1.15, -5, 0.8], [3.5, -1.3, -5, 0.72], [-1.9, 4.45, -7.4, 0.9], [2.6, 4.3, -7.4, 0.8],
    [-6.3, 0.6, -7, 1.1], [6.4, 0.9, -7, 1.05], [-2.5, -1.75, -1.7, 0.36], [2.7, -1.8, -1.9, 0.38],
  ];
  HITS.forEach(([x, y, z, r], i) => {
    for (const [k, slot] of [[1.12, 'secondary'], [0.94, 'accent'], [0.58, 'chalk']] as const) {
      const star = Array.from({ length: 22 }, (_, s): Point => {
        const [a, out] = [(s / 22) * TAU + i, r * k * (s % 2 === 0 ? 1 : 0.6)];
        return [Math.sin(a) * out, Math.cos(a) * out];
      });
      sprout('pugno', [x, y, z], extrude(star, 0.05, 0), slot, { at: [x, y, z + (1.12 - k) * 0.24], glow: 0.7 }, { late: (i % 4) / 4 });
    }
  });
  // Lo scudo: celle esagonali su una cupola davanti alla città.
  {
    const cell = extrude(circlePoints(0.98, 6), 0.16, 0, [circlePoints(0.76, 6).reverse()]);
    for (let q = -4; q <= 4; q++) {
      for (let r = max(-4, -q - 4); r <= min(4, -q + 4); r++) {
        const [u, v] = [1.5 * q, Math.sqrt(3) * (r + q / 2)];
        const away = hypot(u, v);
        if (away < 1) continue;
        const [slope, around] = [away * 0.172, Math.atan2(v, u)];
        const way = new THREE.Vector3(Math.sin(slope) * Math.cos(around), Math.sin(slope) * Math.sin(around), Math.cos(slope));
        const at: Vec3 = [way.x * 7.6, way.y * 5.6 + 0.2, way.z * 5.4 - 12.4];
        if (at[1] < ROAD - 0.6) continue;
        const { x, y, z } = euler.setFromQuaternion(turn.setFromUnitVectors(place.set(0, 0, 1), way));
        const tone = 0.15 + ((q * 3 + r * 5) % 3) * 0.14;
        sprout('scudo', at, cell.clone(), 'tint2', { at, rot: [x, y, z], tone, glow: 0.5 }, { late: clamp(away / 8, 0, 1) });
      }
    }
    cell.dispose();
  }
  // Le molle: sotto l'auto, il gatto, il semaforo e i palazzi davanti.
  const coils: (readonly [number, number, number, number])[] = [
    [CAR[0] + 0.1, CAR[2] + 0.1, 0.42, 1], [CAT[0], CAT[2], 0.36, 0.46], [SIGNAL[0] - 0.24, SIGNAL[2] + 0.1, 0.34, 0.8],
  ];
  for (const { at, awning } of TOWERS) if (awning) coils.push([at[0], at[2], 1.2, 1.5]);
  for (const [x, z, r, h] of coils) {
    const root: Vec3 = [x, ROAD + 0.06, z];
    const turns = clamp(Math.round(h / r) + 0.5, 2.5, 3.5);
    const coil = Array.from({ length: 33 }, (_, i): Vec3 => {
      const a = (i / 32) * turns * TAU;
      return [Math.cos(a) * r, (i / 32) * h, Math.sin(a) * r];
    });
    const growth: Growth = { late: 1, rides: z === CAT[2] ? 1 : 0 };
    sprout('molla', root, tube(coil, r * 0.1 + 0.008, 64, 5), 'secondary', { at: root, tone: 0.1 }, growth);
    for (const y of [0, h]) sprout('molla', root, cylinder(r * 1.12, r * 1.12, 0.06, 14, 0), 'chalk', { at: [x, root[1] + y, z] }, growth);
  }
  // Il vento: riccioli di gesso che attraversano la strada.
  const GUSTS: readonly (readonly [number, number, number, number])[] = [
    [-0.6, -0.95, -5, 2.6], [2.2, -1.5, -4.3, 2.1], [-3.4, -1.6, -3.3, 2], [-5, -0.8, -5.1, 2.4],
    [0.4, 3.55, -7.6, 3.4], [-4.4, 4.2, -7.6, 3], [5, 3.9, -7.6, 3], [5.6, 0.6, -7.6, 3],
  ];
  for (const [x, y, z, l] of GUSTS) {
    const r = l * 0.13;
    const curl: Vec3[] = [[-l, 0.05, 0], [-l * 0.66, -0.06, 0], [-l * 0.33, 0.04, 0]];
    for (let k = 0; k <= 12; k++) {
      const [a, tight] = [-PI / 2 + (k / 12) * PI * 1.9, r * (1 - k / 24)];
      curl.push([Math.cos(a) * tight, r + Math.sin(a) * tight, 0]);
    }
    sprout('vento', [x, y, z], tube(curl, 0.03 + l * 0.011, 48, 5), 'chalk', { at: [x, y, z], glow: 0.8 }, { late: 1 });
  }
  // Il peso: cade in testa al gatto.
  {
    const at: Vec3 = [CAT[0] + 0.03, CAT[1] + 0.64, CAT[2] - 0.05];
    const growth: Growth = { late: 1, rides: 1 };
    sprout('peso', at, extrude([[-0.36, 0], [0.36, 0], [0.25, 0.42], [-0.25, 0.42]], 0.3, 0.03), 'gunmetal', { at, tone: -0.15 }, growth);
    sprout('peso', at, extrude([[-0.23, 0.1], [0.23, 0.1], [0.17, 0.3], [-0.17, 0.3]], 0.04, 0), 'accent', { at: [at[0], at[1], at[2] + 0.18] }, growth);
    sprout('peso', at, torus(0.11, 0.04, TAU, 16), 'steel', { at: [at[0], at[1] + 0.5, at[2]] }, growth);
  }
  // La terra: montagne con la punta bianca, e una colonna di roccia sotto il gatto.
  const PEAKS: readonly (readonly [number, number, number, number])[] = [
    [-3.15, -3.3, 1.15, 0.42], [-1.95, -5.4, 1.75, 0.6], [2.5, -3.7, 1.2, 0.44], [3.1, -6.4, 2.3, 0.8],
    [4.7, -5.6, 2, 0.7], [-5.3, -5.5, 2.2, 0.76], [-7, -6.6, 3.2, 1.1], [7.1, -6.4, 3.2, 1.1],
  ];
  PEAKS.forEach(([x, z, h, r], i) => {
    const root: Vec3 = [x, ROAD - 0.1, z];
    for (const [part, slot] of [[1, i % 2 === 0 ? 'secondary' : 'tint1'], [0.4, 'chalk']] as const) {
      const cone = new THREE.CylinderGeometry(0, r * part * 1.04, h * part, 6).translate(0, h * (1 - part / 2) + (1 - part) * 0.05, 0).toNonIndexed();
      cone.computeVertexNormals();
      sprout('terra', root, cone, slot, { at: root, rot: [0, i, 0] }, { late: (i % 4) / 4 });
    }
  });
  const pillar = new THREE.CylinderGeometry(0.42, 0.56, 1, 7).toNonIndexed();
  pillar.computeVertexNormals();
  sprout('terra', [CAT[0], ROAD - 0.4, CAT[2]], pillar, 'tint1', { at: [CAT[0], ROAD + 0.1, CAT[2]] }, { rides: 1 });
  // Lo scudo del gatto, piantato a terra: lui sbircia da dietro.
  {
    const at: Vec3 = [CAT[0] - 0.2, CAT[1] - 0.42, CAT[2] + 0.56];
    const [rim, core] = ICONS.scudo() as [Mark, Mark];
    for (const [{ shape }, k, slot, z] of [[rim, 0.5, 'tint2', 0], [rim, 0.42, 'chalk', 0.03], [core, 0.5, 'secondary', 0.06]] as const) {
      const layer = extrude(shape.map(([x, y]): Point => [x * k, y * k + 0.45]), 0.06, 0);
      sprout('scudo', at, layer, slot, { at: [at[0], at[1], at[2] + z] }, { late: 0.3, rides: 1 });
    }
  }
  // Le ali: al gatto e all'auto.
  const wing = (at: Vec3, side: number, big: number, high: number, rides: number): void =>
    ([[0.5, 1, 0.3], [0.86, 0.74, 0.32], [1, 0.4, 0.32], [0.86, 0.06, 0.28]] as const).forEach(([u, v, w], i) => {
      const plume = extrude(feather([0, 0], [side * u * big, v * big * high], w * big), 0.05, 0);
      sprout('ala', at, plume, 'chalk', { at: [at[0], at[1], at[2] - i * 0.035], glow: 0.4 }, { late: 0.6, rides });
    });
  for (const s of [-1, 1]) wing([CAT[0] + s * 0.2, CAT[1] + 0.74, CAT[2] - 0.22], s, 0.66, 0.9, 1);
  wing([CAR[0] + 0.45, CAR[1] + 0.42, CAR[2] + 0.62], 1, 0.95, 0.6, 0);
  wing([CAR[0] - 0.5, CAR[1] + 0.62, CAR[2] - 0.2], -1, 0.95, 0.6, 0);
  // La gravità della fiala: sassi rosa che si staccano da terra.
  for (let i = 0; i < 40; i++) {
    const s = rnd(0.14, 0.4);
    const [x, y, z] = [rnd(1.7, 5.6) * (i % 2 === 0 ? 1 : -1), ROAD - rnd(0, 0.8), rnd(-6.8, -1.6)];
    const at: Vec3 = [meetsCat(x, z) ? x - 1.5 : x, y, z];
    const late = rnd(0, 0.6);
    const rot: Vec3 = [rnd(-0.6, 0.6), rnd(-0.8, 0.8), rnd(-0.6, 0.6)];
    sprout('gravita', at, new THREE.BoxGeometry(s, s, s), 'tint3', { at, rot, tone: rnd(-0.1, 0.3), glow: 0.25 }, { late });
  }
  // L'onda: due quinte di mare da teatro che corrono verso chi guarda.
  for (const row of [0, 1]) {
    const at: Vec3 = [0, ROAD, HIT.z + 3.4 + row * 0.55];
    const late = row * 0.3;
    const crest = (i: number, shape: readonly Point[]): Point[] => shape.map(([u, v]) => [(i - 4 + row * 0.5 + u) * 1.25, v * 1.75 - row * 0.3]);
    const wave: Point[] = [[0, 0.28], [0.3, 0.36], [0.58, 0.58], [0.84, 0.8], [1.06, 0.76], [1.18, 0.56], [1, 0.62], [0.87, 0.54], [0.86, 0.4], [0.93, 0.3]];
    const foam: Point[] = [[0.6, 0.6], [0.84, 0.8], [1.06, 0.76], [1.18, 0.56], [1, 0.65], [0.86, 0.68], [0.74, 0.6]];
    const sea = Array.from({ length: 8 }, (_, i) => crest(i, wave)).flat();
    sprout('onda', at, extrude([[sea[0]![0], -0.5], ...sea, [sea.at(-1)![0], -0.5]], 0.06, 0), 'tint2', { at, tone: row * 0.35 - 0.35 }, { late });
    for (let i = 0; i < 8; i++) sprout('onda', at, extrude(crest(i, foam), 0.05, 0), 'chalk', { at: [0, ROAD, at[2] + 0.05], glow: 0.3 }, { late });
  }
  const growthOf = uniformArray(amounts, 'vec4');
  const sproutAt = Fn(() => {
    const root = attribute<'vec4'>('aRoot', 'vec4');
    const live = attribute<'vec4'>('aLive', 'vec4');
    const state = (growthOf.element(int(root.w.add(0.5))) as unknown as Vec4Node).toVar();
    // Prima quelli vicini al colpo, poi gli altri: tutti finiscono insieme.
    const grown = state.x.mul(1.7).sub(live.x.mul(0.7)).clamp(0, 1.25).toVar();
    const wide = grown.sqrt();
    const rel = home.sub(root.xyz).mul(vec3(wide, grown, wide)).toVar();
    const along = rel.y.sub(rel.z).toVar();
    const dice = hash(floor(along.mul(1.4)).add(drawing.mul(53)).add(floor(root.x.mul(9)).add(200)));
    const shiver = dice.sub(0.5).mul(live.y).mul(abs(along).clamp(0, 1));
    const stare = vec3(look.x, look.y, 0).mul(live.z).mul(step(0.3, grown));
    return root.xyz.add(state.yzw).add(catShift.mul(live.w)).add(rel).add(vec3(shiver, 0, 0)).add(stare);
  })() as unknown as Vec3Node;
  const wonders = kit.piece('poteri', { entrance: 'none', loose: 0 });
  const wonderMesh = wonders.mesh(sprouts.build(), paintMoved(kit, 'set-poteri', { position: sproutAt }));
  wonderMesh.userData.glow = 1;
  wonderMesh.frustumCulled = false;
  wonderMesh.visible = false;

  // ---------------------------------------------------------------- regia: ciò che si muove e perché
  const vial = rig.root.userData.plus as VialState | undefined;
  const { back } = kit.materials.uniforms;
  /** 1 sul telefono: si vede una striscia sola, il giro delle carte si stringe e il gatto si sposta dove c'è posto. */
  const onPhone = (): number => clamp((back.value - 2.4) / 2, 0, 1);
  const lamp = { at: [0, -0.6, -11] as const, radius: 7.5, slot: 'glow' as SlotName };
  /** I tipi di raggiera nell'ordine degli effetti della fiala: punte, zigzag, lingue di fuoco, bolle. */
  const KINDS = [new THREE.Vector4(1, 0, 0, 0), new THREE.Vector4(0, 1, 0, 0), new THREE.Vector4(0, 0, 1, 0), new THREE.Vector4(0, 0, 0, 1)] as const;
  /** Il suono di ogni carta: campione, volume, altezza. */
  const VOICES: Record<PowerId, readonly [SfxId, number, number]> = {
    fiamma: ['wind_gust', 0.6, 0.8],
    ghiaccio: ['crystal_break', 0.6, 1.2],
    fulmine: ['wire_spark', 0.8, 1],
    molla: ['press_stamp', 0.6, 1.3],
    ingranaggio: ['crown_tick', 0.6, 0.8],
    ala: ['wind_gust', 0.5, 1.4],
    onda: ['wind_gust', 0.6, 0.7],
    pugno: ['impact_cut', 0.8, 1],
    occhio: ['mask_swap', 0.6, 1],
    scudo: ['medal_ring', 0.5, 0.8],
    vento: ['wind_gust', 0.9, 1],
    terra: ['bone_crack', 0.7, 0.6],
    peso: ['bronze_bell', 0.6, 0.6],
    misura: ['plate_slide', 0.6, 0.7],
  };
  const SIGNS: readonly Sign[] = [...POWERS.map(({ id }) => id), 'gravita'];
  /** Quanto è in corso ogni potere, 0-1. */
  const level = Object.fromEntries(SIGNS.map((id) => [id, new Spring({ stiffness: 110, damping: 14 })])) as Record<Sign, Spring>;
  /** Il potere della carta girata per ultima. */
  const play = { id: null as PowerId | null, card: -1, since: 0, last: 0 };
  /** Un effetto senza carta: quando la fiala cambia potere o scoppia il set le risponde, un palazzo che ricade fa stelle. */
  const echo = { sign: 'fulmine' as Sign, since: 0, left: 0 };
  /** L'onda d'urto in viaggio: si allarga da `HIT` e sveglia ciò che incontra. */
  const front = { radius: 99, force: 0, id: 0, isShown: false };

  const open = new Row(slabs.length, 1, 95, 9.5);
  const lift = new Row(slabs.length, 0, 80, 8);
  const awake = new Uint8Array(slabs.length).fill(1);
  const slabSeen = new Uint8Array(slabs.length);
  /** 0-1 mentre il lastrone è in aria per un tocco, -1 a terra. */
  const flight = new Float32Array(slabs.length).fill(-1);
  const wild = slabs.map(() => rnd(0.5, 1.4));
  /** Quanto può alzarsi: sotto l'oggetto poco, o lo coprirebbe. */
  const room = slabs.map(({ x, z }) => (isUnder(x, z) ? 0.38 : 1));

  const burstSize = new Spring({ stiffness: 120, damping: 8.5 }, 1);
  const tug = new Spring({ stiffness: 70, damping: 9 });
  const wheel = new Spring({ stiffness: 120, damping: 12 });
  const spread = new Spring({ stiffness: 90, damping: 8 });
  /** Lo zampillo dell'idrante: 0 = rubinetto chiuso. */
  const jet = new Spring({ stiffness: 70, damping: 6 }, 1);
  const catHop = new Spring({ stiffness: 120, damping: 9 });
  const catSpin = new Spring({ stiffness: 60, damping: 9 });
  const headTurn = new Spring({ stiffness: 60, damping: 12 });
  const headTilt = new Spring({ stiffness: 60, damping: 12 });
  const springs = [
    ...Object.values(level), burstSize, tug, wheel, spread, jet, catHop, catSpin, headTurn, headTilt,
    ...cards.flatMap(({ flip, pop, fall }) => [flip, pop, fall]),
    ...stems.flatMap((stem) => [stem.open, stem.squash, stem.hop]),
    ...flyers.flatMap(({ up, roll }) => [up, roll]),
  ];

  /** 1 = il colpo c'è, 0 = strada quieta. */
  let goal = 1;
  /** Secondi di quiete che restano prima che il colpo riparta. */
  let quiet = 0;
  /** La quiete del quindicesimo tocco: tutto è caduto, anche le carte. */
  let isDropped = false;
  let taps = 0;
  /** Il tempo della città: il gelo lo ferma. */
  let clock = 0;
  /** Secondi al prossimo scatto della ruota delle carte. */
  let nextStep = 1.6;
  let lastCard = 0;
  let sinceClick = 0;
  let wasCharge = 0;
  let wasPower = vial?.power ?? 0;
  let wasShake = 0;
  let wasBurst = -1;
  /** 0-1: quanto la carica della fiala sta risucchiando la città. */
  let suck = 0;
  /** 0-1: la scossa della fiala agitata. */
  let quake = 0;
  /** Quanto ha girato la raggiera con l'ingranaggio. */
  let cog = 0;
  /** Le linee d'inchiostro appena entrate dai bordi: da 1 si ritirano a 0. */
  let slam = 0;

  const sfx = (id: SfxId, gain = 0.6, rate = 1): void => emit({ type: 'sfx', id, gain, rate });

  function shockwave(force: number): void {
    front.radius = 0;
    front.force = force;
    front.isShown = true;
    front.id = (front.id % 250) + 1;
  }

  /** Il colpo: tutto si riapre, a partire dal centro. */
  function strike(force: number): void {
    goal = 1;
    burstSize.kick(force * 7);
    tug.kick(-force * 9);
    spread.kick(force * 2.4);
    jet.kick(force * 5);
    slam = max(slam, min(1, force * 0.75));
    shockwave(force);
  }

  /** Strada quieta, come un istante prima. */
  function calm(seconds: number, isDrop: boolean): void {
    goal = 0;
    quiet = seconds;
    isDropped = isDrop;
    front.force = 0;
    awake.fill(0);
    play.id = null;
    echo.left = 0;
  }

  /** Un effetto breve senza la sua carta. */
  function answer(sign: Sign, seconds: number): void {
    echo.sign = sign;
    echo.since = 0;
    echo.left = seconds;
  }

  function perform(card: number): void {
    const { id, last } = POWERS[card]!;
    Object.assign(play, { id, card, last, since: 0 });
    sfx(...VOICES[id]);
    if (id === 'fulmine') {
      sfx('bone_crack', 0.6, 0.8);
      stems[1]!.squash.kick(-7);
      slabs.forEach(({ x, z }, i) => lift.speed[i]! += max(0, 3.2 - hypot(x + 3.7, z + 7.6)) * 3);
    } else if (id === 'onda') shockwave(0.7);
    else if (id === 'pugno') {
      strike(1.5);
      emit({ type: 'impact', strength: 0.7 });
    } else if (id === 'ingranaggio') {
      // Gira tutto quello che può girare.
      if (reducedMotion) wheel.target += 4;
      catSpin.target += TAU * 2;
      flyers[0].roll.target += TAU;
    }
  }

  /** Il lastrone più vicino al punto toccato, tra quelli ammessi. */
  function nearestSlab(point: THREE.Vector3, accepts: (slab: Slab) => boolean): number {
    let [best, least] = [0, Infinity];
    slabs.forEach((slab, i) => {
      const away = hypot(slab.x - point.x, slab.z - point.z);
      if (away < least && accepts(slab)) [best, least] = [i, away];
    });
    return best;
  }

  function tossSlab(point: THREE.Vector3): void {
    const tossed = [nearestSlab(point, () => true)];
    const { x, z } = slabs[tossed[0]!]!;
    // Sotto l'oggetto è un'altalena: lui s'impenna appena e fa volare quello dietro, dove si vede.
    if (isUnder(x, z)) tossed.push(nearestSlab(point, (slab) => !isUnder(slab.x, slab.z) && Math.abs(Math.abs(slab.x) - 2.4) < 0.8));
    if (tossed.some((i) => flight[i]! >= 0)) return;
    for (const i of tossed) flight[i] = 0;
    sfx('bone_crack', 0.5, 0.9);
  }

  /** Qualcosa di pesante ricade in `x, z`: sobbalzano i lastroni e le macerie vicine, il gatto, l'auto e il semaforo. */
  function land(x: number, z: number, reach: number, force: number): void {
    sfx('press_stamp', 0.6, 0.8);
    slabs.forEach((slab, i) => {
      const near = max(0, 1 - hypot(slab.x - x, slab.z - z) / reach);
      lift.speed[i]! += near * force * max(0.6, room[i]!);
    });
    for (let o = 0; o < bits.at.length; o += 3) {
      const near = max(0, 1 - hypot(bits.at[o]! - x, bits.at[o + 2]! - z) / (reach * 1.3));
      bits.speed[o + 1]! += near * force * 0.8;
    }
    catHop.kick(6 + force * 0.3);
    flyers.forEach(({ up, roll }, i) => {
      up.kick(force / 3);
      roll.kick(force * (i === 0 ? -0.27 : 0.27));
    });
  }

  /** L'oggetto racconta la sua carica: finché sale, la città è risucchiata; quando si ferma, tutto riparte verso fuori. */
  function followVial(dt: number): void {
    if (!vial || dt === 0) return;
    const isBursting = vial.burst >= 0;
    const isRising = !isBursting && vial.charge > wasCharge + 1e-4;
    if (isBursting && wasBurst < 0) {
      strike(1.6);
      answer(ECHOES[vial.power]!, 2);
      suck = 0;
    } else if (isRising) suck = min(1, max(suck, vial.charge));
    else if (suck > 0) {
      if (suck > 0.18) {
        strike(0.5 + suck);
        sfx('wind_gust', 0.5 + suck * 0.3, 1.1);
      }
      suck = 0;
    }
    if (vial.shake > wasShake + 0.4) {
      quake = reducedMotion ? 0 : 1;
      slabs.forEach(({ far }, i) => lift.speed[i]! += rnd(0, 13) * (1 - far * 0.03) * max(0.5, room[i]!));
      stems.forEach(({ hop }) => hop.kick(rnd(7, 15)));
      flyers.forEach(({ roll }, i) => roll.kick(i === 0 ? 5 : -6));
      cards.forEach(({ flip }, i) => flip.kick(i % 2 === 0 ? 7 : -7));
      catHop.kick(6);
    }
    if (vial.power !== wasPower) {
      // Un giro intero di slot machine, e una carta in più.
      wheel.target += CARDS + 1;
      spread.kick(1.2);
      burstSize.kick(3);
      answer(ECHOES[vial.power]!, 1.3);
    }
    wasPower = vial.power;
    wasShake = vial.shake;
    wasBurst = vial.burst;
    wasCharge = vial.charge;
  }

  /** I conti alla rovescia: il silenzio, il potere in corso, le scosse che si spengono. */
  function tick(dt: number): void {
    if (quiet > 0) {
      quiet -= dt;
      if (quiet <= 0) {
        strike(isDropped ? 1.7 : 1.15);
        if (isDropped) {
          sfx('impact_cut', 0.9);
          emit({ type: 'impact', strength: 0.9 });
        }
        isDropped = false;
      }
    }
    if (play.id) {
      play.since += dt;
      if (play.since > play.last) {
        if (play.id === 'ghiaccio') sfx('crystal_break', 0.7, 0.8);
        play.id = null;
      }
    }
    echo.since += dt;
    echo.left = max(0, echo.left - dt);
    front.radius = min(99, front.radius + dt * 26);
    quake = max(0, quake - dt * 1.4);
    slam = max(0, slam - dt * 1.8);
  }

  /** Dove vuole andare ogni cosa: qui si spostano solo i bersagli delle molle. */
  function aim({ dt, audio, gaze, pointer, presence }: SetFrame): void {
    for (const id of SIGNS) level[id].target = play.id === id || (echo.left > 0 && echo.sign === id) ? 1 : 0;
    const { ala, ghiaccio, gravita, ingranaggio, molla, onda, peso, pugno, terra } = level;
    const airborne = ala.value + gravita.value * 0.8;
    const pace = 1 - clamp(ghiaccio.value, 0, 1);
    if (!reducedMotion) {
      clock += dt * pace;
      cog += dt * ingranaggio.value * 3.2;
      if (ingranaggio.target > 0) wheel.target += dt * 20 * max(0, 1 - play.since / 2.2);
      else if (goal > 0 && pace > 0.5) {
        nextStep -= dt;
        if (nextStep <= 0) {
          nextStep = 1.5;
          wheel.target = Math.round(wheel.target) + 1;
        }
      }
    }
    // Ogni carta che passa a tutta velocità fa uno scatto, come i rulli veri.
    const passing = Math.floor(wheel.value + 0.5);
    sinceClick += dt;
    if (passing !== lastCard && Math.abs(wheel.velocity) > 9 && sinceClick > 0.07) {
      sfx('dial_click', 0.3, 0.9 + (passing % 3) * 0.08);
      sinceClick = 0;
    }
    lastCard = passing;

    burstSize.target = goal * (1 - suck * 0.5) * (1 + audio.bass * 0.1 - peso.value * 0.3 + pugno.value * 0.3);
    tug.target = suck;
    cards.forEach(({ pop, fall }, i) => {
      pop.target = play.id && play.card === i ? 1 : ingranaggio.target * 0.5;
      fall.target = isDropped ? 1 : 0;
    });
    stems.forEach((stem) => {
      stem.hold = max(0, stem.hold - dt);
      if (stem.hop.value > 1) stem.isUp = true;
      else if (stem.isUp && stem.hop.value <= 0.05) {
        stem.isUp = false;
        land(stem.foot[0], stem.foot[1], 11, 15);
        if (echo.left === 0) answer('pugno', 0.5);
      }
      stem.open.target = stem.hold > 0 ? 0 : goal * (1 + terra.value * 0.2 - peso.value * 0.3) - suck * 0.7;
      stem.squash.target = 1 - peso.value * 0.42 + audio.bass * 0.05;
      if (front.force > 0 && stem.seen !== front.id && stem.far * 0.6 < front.radius) {
        stem.seen = front.id;
        stem.open.kick(front.force * 3.4);
      }
    });
    flyers.forEach(({ up }) => (up.target = goal === 0 || peso.target > 0 ? 0 : 1 + airborne * 0.4));
    jet.target = goal === 0 || peso.target > 0 ? 0 : 1 + airborne * 0.5 - suck * 0.5;
    headTurn.target = presence * clamp((pointer.x + 2.4) * 0.34, -0.8, 1) + gaze.x * 0.1;
    headTilt.target = presence * clamp(-(pointer.y + 1) * 0.12, -0.3, 0.25);

    // Il punto della strada sotto il puntatore: lì i lastroni si alzano un poco.
    const reach = pointer.y < -0.35 ? ROAD / pointer.y : 0;
    const [hx, hz] = [pointer.x * reach, 7.1 * (1 - reach)];
    slabs.forEach(({ x, z, far }, i) => {
      if (front.force > 0 && slabSeen[i] !== front.id && far < front.radius) {
        slabSeen[i] = front.id;
        awake[i] = 1;
        lift.speed[i]! += front.force * wild[i]! * (5.2 - far * 0.22) * max(0.5, room[i]!);
      }
      open.target[i] = awake[i]! * (1 + terra.value * 0.5 - peso.value * 0.85);
      const under = reach > 0 && far > 3 ? presence * max(0, 1 - hypot(x - hx, z - hz) / 1.9) * 0.34 : 0;
      const crown = terra.value * max(0, 1.9 - far * 0.13) * wild[i]!;
      const ripple = onda.value * max(0, Math.sin(far * 0.95 - clock * 9)) * 0.75;
      const jolt = room[i]! < 1 ? 0 : molla.value * max(0, Math.sin(clock * BEAT + i * 2.1)) * 0.6;
      lift.target[i] = (under + crown + ripple + jolt + airborne * (0.35 + wild[i]! * 0.55)) * room[i]! - peso.value * 0.12;
      if (flight[i]! < 0) return;
      flight[i] = flight[i]! + dt / 0.95;
      if (flight[i]! >= 1) {
        flight[i] = -1;
        // Chi sta sotto l'oggetto ricade insieme a quello che ha lanciato: il tonfo è uno solo.
        if (!isUnder(x, z)) land(x, z, 6, 7);
      }
    });
  }

  function settle(dt: number): void {
    if (reducedMotion) {
      for (const spring of springs) spring.snap(spring.target);
      open.settle();
      lift.settle();
      return;
    }
    for (const spring of springs) spring.step(dt);
    open.step(dt);
    lift.step(dt);
  }

  /** Raggiera, linee e luci. */
  function poseSky({ gaze }: SetFrame): void {
    drawing.value = Math.floor(clock * 6) % 4;
    swell.value = max(0, burstSize.value);
    pull.value = tug.value - (1 - goal) * 1.6;
    rush.value = reducedMotion ? 0 : max(slam, suck * 0.7);
    inkMesh.visible = rush.value > 0.02;
    ember.value = lerp(ember.value, goal, reducedMotion ? 1 : 0.45);
    frost.value = clamp(level.ghiaccio.value, 0, 1);
    burst.group.position.set(gaze.x * -0.35, gaze.y * -0.2, 0);
    burst.group.scale.y = 1 - level.peso.value * 0.3;
    burst.group.rotation.z = -cog;
    const kind = play.id === 'fiamma' ? 2 : play.id === 'ghiaccio' ? 1 : (vial?.power ?? 0);
    kinds.value.lerp(KINDS[kind]!, reducedMotion ? 1 : 0.4);
    ringMesh.visible = front.isShown && front.radius < 17 && !reducedMotion;
    ringMesh.scale.setScalar(max(0.01, front.radius));
    lamp.radius = 7.5 * clamp(0.35 + burstSize.value * 0.65, 0.35, 1.3);
  }

  /** Lastroni, palazzi e lampioni. `jitter` è la scossa della fiala agitata: su e giù a ogni scatto. */
  function poseStreet(jitter: number): void {
    leaps.forEach(({ high, back, rear }, i) => {
      const t = flight[i]!;
      const rise = t < 0 ? 0 : reducedMotion ? 0.5 : 4 * t * (1 - t);
      const tumble = t < 0 ? 0 : rear > 0 || reducedMotion ? rise * (rear || 0.3) : TAU * t * t * (3 - 2 * t);
      // Arretra subito e torna tardi: quando è alto è già dietro alle lettere.
      const slide = -back * min(1, rise * 1.35);
      states[i]!.set(open.value[i]! + jitter * 0.4 * wild[i]!, tumble, lift.value[i]! + rise * high + jitter * 0.08 * wild[i]!, slide);
    });
    const { molla, vento } = level;
    stems.forEach(({ piece, mesh, side, lean, bend, open: petal, squash, hop }, i) => {
      const beat = Math.sin(clock * BEAT - i * 0.7);
      const tall = max(0.2, squash.value + molla.value * beat * 0.24);
      const wide = 1 / Math.sqrt(tall);
      const gust = vento.value * (1 + Math.sin(clock * 8 + i) * 0.16);
      const { userData } = mesh;
      userData.fly = max(0, petal.value);
      userData.bend = bend * petal.value + side * gust * 0.5 + jitter * 0.16;
      userData.glow = lerp(userData.glow as number, goal === 0 ? 0.12 : 1, reducedMotion ? 1 : 0.4);
      piece.group.rotation.z = -side * lean * petal.value - gust * 0.2 + jitter * 0.07;
      piece.group.position.y = max(0, hop.value * 0.4) + molla.value * max(0, beat) * 1.1;
      piece.group.scale.set(wide, tall, wide);
    });
  }

  /** Dal posto dell'auto a quello tra le zampe del gatto gigante. */
  const TOY = new THREE.Vector3(CAT[0] - CAR[0] + 0.16, CAT[1] - CAR[1] + 0.2, CAT[2] - CAR[2] + 0.98);
  /** Auto, semaforo e gatto. */
  function poseFigures(): void {
    const { ala, gravita, misura, molla, peso, terra, vento } = level;
    const beat = Math.sin(clock * BEAT);
    flyers.forEach(({ piece, air, lying, down, up, roll }, i) => {
      const rise = up.value;
      const drop = rise < 1 ? bounce(1 - rise) : 0;
      const sway = Math.sin(clock * 0.8 + i * 2.1);
      const high = sway * 0.07 * rise + max(0, rise - 1) * 0.6 + molla.value * (0.05 + beat * 0.45);
      piece.group.position.set(down.x * drop + vento.value * 0.8, down.y * drop + high, down.z * drop);
      piece.group.rotation.set(
        lerp(air.x, lying.x, drop) + sway * 0.05 * rise + roll.value,
        lerp(air.y, lying.y, drop) + vento.value * 0.8,
        lerp(air.z, lying.z, drop) - Math.sin(clock * 0.6 + i) * 0.04 * rise,
      );
    });
    // L'idrante balla in cima allo zampillo; se l'acqua manca, si posa.
    const flow = max(0.02, jet.value * (1 + Math.sin(clock * 2.6) * 0.07));
    water.group.scale.set(0.4 + min(1, flow) * 0.6, flow, 0.4 + min(1, flow) * 0.6);
    const tipsy = min(1, flow);
    hydrant.group.position.y = -SHELF * (1 - tipsy);
    plug.group.position.y = JET * flow + molla.value * max(0, beat) * 0.5;
    plug.group.rotation.set(
      Math.sin(clock * 1.7) * 0.14 * tipsy,
      0.4 + Math.sin(clock * 0.6) * 0.9 * tipsy,
      (0.2 + Math.sin(clock * 1.3) * 0.16) * tipsy - vento.value * 0.5,
    );
    for (const axle of axles) axle.group.rotation.z = -clock * 0.9 - flyers[0].roll.value * 3;
    const away = onPhone();
    catShift.value.set(3.42 * away, 0.05 * away, 3.4 * away);
    const lifted = max(0, catHop.value) * 0.45 + (ala.value + gravita.value * 0.8) * 0.3 + terra.value * 0.6 + molla.value * (0.46 + beat * 0.22);
    cat.group.position.copy(catShift.value);
    cat.group.position.y += Math.sin(clock * 0.9) * 0.06 + lifted;
    // Le misure scambiate: il gatto si fa gigante e l'auto diventa un giocattolo tra le sue zampe.
    const swap = misura.value;
    const toy = car.group;
    toy.position.lerp(size.copy(TOY).add(cat.group.position), swap);
    toy.rotation.set(lerp(toy.rotation.x, 0, swap), lerp(toy.rotation.y, -0.5, swap), lerp(toy.rotation.z, 0, swap));
    toy.scale.setScalar(1 - swap * 0.58);
    const huge = 1 + swap * 0.62;
    // Si schiaccia quando il peso gli arriva in testa, non prima.
    const press = clamp((peso.value - 0.9) * 10, 0, 1.2);
    cat.group.scale.set(huge * (1 + press * 0.22), huge * (1 - press * 0.44), huge * (1 + press * 0.22));
    cat.group.rotation.set(0, 0.22 + catSpin.value, Math.sin(clock * 0.7) * 0.03);
    catHead.group.rotation.set(headTilt.value, headTurn.value, Math.sin(clock * 0.45) * 0.06);
  }

  /** Ciò che i poteri fanno spuntare: quanto è cresciuto e dov'è arrivato. */
  function poseSigns({ pointer, presence }: SetFrame): void {
    look.value.set(clamp(pointer.x / 4, -1, 1) * presence, clamp(pointer.y / 2.4, -1, 1) * presence);
    const { since } = play;
    let any = 0;
    SPROUTS.forEach((id, i) => {
      const state = amounts[i]!;
      const { value } = level[id];
      const isMine = play.id === id;
      any = max(any, value);
      state.x = value;
      if (id === 'occhio' && !reducedMotion && since > 0.9 && since % 1.1 < 0.17) state.x *= 0.12;
      else if (id === 'molla') state.x *= 0.78 + Math.sin(clock * BEAT) * 0.28;
      else if (id === 'ala') state.x *= 0.88 + Math.sin(clock * 11) * 0.14;
      else if (id === 'vento' && isMine) state.y = reducedMotion ? 0 : since * 8 - 9;
      else if (id === 'onda' && isMine) state.w = reducedMotion ? 3.4 : Math.sin(min(1, since / 1.5) * PI * 0.5) * 6.2;
      else if (id === 'gravita') state.z = reducedMotion ? 1.7 : 1.7 * (1 - Math.exp(-echo.since * 2.2));
      else if (id === 'peso') {
        // Non cresce: cade già intero dietro al titolo, e viene avanti solo quando è sotto le lettere.
        state.x = value > 0.02 ? 1 : 0;
        state.z = max(0, 1 - value) * 5.5;
        state.w = -(2.6 + catShift.value.z) * min(1, state.z / 0.55);
      }
    });
    wonderMesh.visible = any > 0.01;
  }

  const UP = new THREE.Vector3(0, 1, 0);
  /** Le macerie: molle a tre assi scritte in fila, con il pavimento. `isStill` le mette subito al loro posto. */
  function poseBits(step: number, isStill: boolean): void {
    const { home: rest, at, speed, axis, size: big, phase, seen } = bits;
    const floating = level.ala.value + level.gravita.value;
    const gust = level.vento.value;
    const shield = level.scudo.value;
    const isHeavy = goal === 0 || level.peso.value > 0.4;
    const pace = 1 - clamp(level.ghiaccio.value, 0, 1);
    const pullIn = suck * 0.86;
    const h = (step * pace) / 2;
    const k = isHeavy ? 0 : 13 + suck * 30;
    const c = isHeavy ? 0.4 : 5.4;
    for (let i = 0; i < BITS; i++) {
      const o = i * 3;
      const ph = phase[i]!;
      const floorY = ROAD + big[o + 1]! / 2;
      let gx = rest[o]! + Math.sin(clock * 0.35 + ph) * 0.16 + gust * (2.2 + Math.sin(ph) * 1.4);
      let gy = rest[o + 1]! + Math.sin(clock * 0.47 + ph * 1.7) * 0.2 + floating * (1 + Math.sin(ph * 3) * 0.6);
      let gz = rest[o + 2]!;
      gx = lerp(gx, HIT.x + Math.sin(ph + clock * 5) * 1.2, pullIn);
      gy = lerp(gy, HIT.y + Math.cos(ph + clock * 5) * 1.2, pullIn);
      gz = lerp(gz, HIT.z + 1.5, pullIn);
      if (shield > 0.05) {
        // La cupola li spinge fuori dal suo guscio.
        const ux = gx / 7.9;
        const uy = (gy - 0.2) / 5.9;
        const uz = (gz + 12.4) / 5.8;
        const push = lerp(1, max(1, 1.08 / max(hypot(ux, uy, uz), 0.2)), shield);
        gx = ux * push * 7.9;
        gy = uy * push * 5.9 + 0.2;
        gz = uz * push * 5.8 - 12.4;
      }
      if (isStill) {
        at[o] = gx;
        at[o + 1] = isHeavy ? floorY : gy;
        at[o + 2] = gz;
      } else if (pace > 0.05) {
        if (front.force > 0 && seen[i] !== front.id) {
          const dx = at[o]! - HIT.x;
          const dy = at[o + 1]! - HIT.y;
          const dz = at[o + 2]! - HIT.z;
          const d = max(0.6, hypot(dx, dy, dz));
          if (d < front.radius) {
            seen[i] = front.id;
            const f = (front.force * 9) / (0.6 + d * 0.12) / d;
            speed[o]! += dx * f;
            speed[o + 1]! += dy * f + front.force;
            speed[o + 2]! += dz * f * 0.5;
          }
        }
        for (let pass = 0; pass < 2; pass++) {
          speed[o]! += ((gx - at[o]!) * k - speed[o]! * c) * h;
          speed[o + 1]! += ((gy - at[o + 1]!) * k - speed[o + 1]! * c - (isHeavy ? 22 : 0)) * h;
          speed[o + 2]! += ((gz - at[o + 2]!) * k - speed[o + 2]! * c) * h;
          for (let a = o; a < o + 3; a++) at[a]! += speed[a]! * h;
          if (at[o + 1]! < floorY) {
            at[o + 1] = floorY;
            speed[o + 1] = Math.abs(speed[o + 1]!) * 0.34;
            speed[o]! *= 0.6;
            speed[o + 2]! *= 0.6;
          }
        }
        // Il titolo resta davanti a tutto: niente macerie tra lui e chi guarda.
        if (at[o + 1]! > -0.9 && at[o + 2]! > -5.1) at[o + 2] = -5.1;
      }
      const spin = isHeavy ? Math.round(ph) * 1.57 : ph + clock * (0.25 + Math.sin(ph) * 0.2);
      turn.setFromAxisAngle(isHeavy ? UP : axis[i]!, spin);
      rubble.setMatrixAt(i, matrix.compose(place.fromArray(at, o), turn, size.fromArray(big, o)));
    }
    rubble.instanceMatrix.needsUpdate = true;
  }

  function poseCards(): void {
    const { ala, molla, peso, vento } = level;
    const count = CARDS * STOPS;
    const far = 1 + spread.value * 0.16 - suck * 0.34;
    const narrow = far * (1 - onPhone() * 0.52);
    cards.forEach(({ card: { group }, flip, pop, fall }, i) => {
      // Dove sta sul nastro: tra due tappe vicine.
      const s = ((((i + wheel.value) * STOPS) % count) + count) % count;
      const from = Math.floor(s);
      const to = (from + 1) % count;
      const bob = Math.sin(clock * 1.1 + i * 1.9) * 0.05 + molla.value * Math.sin(clock * BEAT + i * 1.3) * 0.3;
      const x = lerp(belt[from * 2]!, belt[to * 2]!, s - from) * narrow + vento.value * 0.9;
      const y = lerp(belt[from * 2 + 1]!, belt[to * 2 + 1]!, s - from) * far + bob + ala.value * 0.5 - peso.value * 0.7;
      const down = bounce(fall.value);
      const lying = down * down;
      const ground = ROAD + 0.16 + (i % 3) * 0.03 - BELT.y;
      group.position.set(lerp(x, x * 0.86, lying), lerp(y, ground, lying), lerp(pop.value * 1.1, ((i * 5) % 7) * 0.42 - 1.6, lying));
      const swing = Math.sin(clock * 0.9 + i * 2.3) * 0.05 * (1 - down) - vento.value * (0.45 + Math.sin(clock * 9 + i) * 0.12);
      // Appena voltate all'insù e verso il centro: così prendono la luce.
      group.rotation.set(-0.16 - 1.36 * down, flip.value - (x * 0.045 + 0.12) * (1 - down), swing + down * ((i % 5) - 2) * 0.3);
      group.scale.setScalar(max(0.01, 1 + pop.value * 0.5 - suck * 0.2));
    });
  }

  poseBits(0, true);
  poseCards();

  return {
    air: { slot: 'accent', from: 15, to: 42, max: 0.42 },
    lamp,
    shadow: 1,
    update(frame) {
      tick(frame.dt);
      followVial(frame.dt);
      aim(frame);
      settle(frame.dt);
      if (!frame.onTwos) return;
      poseSky(frame);
      poseStreet(quake * (frame.tick12 % 2 === 0 ? 1 : -1));
      poseFigures();
      poseSigns(frame);
      poseBits(1 / 12, reducedMotion);
      poseCards();
    },
    onEvent(event) {
      // Anche un tocco leggero sull'oggetto arriva alla città: la raggiera si gonfia, le carte e il gatto sobbalzano.
      if (event.type !== 'tap' || goal === 0) return;
      burstSize.kick(event.strength * 6);
      cards.forEach(({ pop }, i) => pop.kick((1 + (i % 3)) * event.strength * 5));
      catHop.kick(event.strength * 8);
    },
    onImpact(_origin, strength) {
      // Il contraccolpo di un colpo già partito da qui non ne fa un altro.
      if (goal > 0 && front.radius > 9) strike(strength * 0.7);
    },
    onTap(name, point) {
      if (goal === 0) return;
      taps++;
      const card = POWERS.findIndex(({ id }) => name === `carta-${id}`);
      if (card >= 0) {
        cards[card]!.flip.target += TAU;
        cards[card]!.pop.kick(4);
      }
      // Quindici possibilità: quattordici poteri, e chi resta senza.
      if (taps % 15 === 0) calm(SILENCE, true);
      else if (card >= 0) perform(card);
      else if (name === 'strada') tossSlab(point);
      else if (name === 'auto') {
        flyers[0].roll.target += TAU;
        flyers[0].up.kick(4);
        sfx('plate_slide', 0.5, 1.2);
      } else if (name === 'gatto') {
        catHop.kick(14);
        catSpin.target += TAU;
        sfx('medal_ring', 0.4, 1.6);
      } else {
        // Un palazzo: si raddrizza con un salto, e ricadendo fa ballare la strada.
        const stem = stems[Number(name.slice(8))]!;
        stem.hold = 1.3;
        stem.open.kick(-6);
        stem.hop.kick(42);
        stem.squash.kick(5);
        sfx('wood_block', 0.6, 0.6);
      }
    },
    onEnter() {
      taps = 0;
      if (reducedMotion) return;
      // Si entra un istante prima del colpo: la strada è ancora dritta.
      calm(0.3, false);
      open.target.fill(0);
      open.settle();
      lift.settle();
      for (const { open: petal } of stems) petal.snap(0);
      for (const { fall } of cards) fall.snap(0);
      burstSize.snap(0);
      ember.value = 0;
      for (let i = 0; i < bits.at.length; i++) bits.at[i] = [HIT.x, HIT.y, HIT.z][i % 3]! + rnd(-0.4, 0.4);
      bits.speed.fill(0);
    },
    dispose() {
      rubble.dispose();
    },
  };
}
