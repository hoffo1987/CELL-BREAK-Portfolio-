import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cos,
  float,
  fract,
  hash,
  instanceIndex,
  int,
  length,
  max,
  mix,
  positionGeometry,
  sin,
  smoothstep,
  sqrt,
  step,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
} from 'three/tsl';
import { type Cut, MOTIFS } from '../../worlds/wiiu/motifs';
import { type MedalState, type Motif, OBJECTIVES, type Tier } from '../../worlds/wiiu/objectives';
import { curve, type Pt, ribbon } from '../../worlds/wiiu/shapes';
import { box, circlePoints, cylinder, extrude, FACE_FRONT, softLathe } from '../artifacts/kit';
import type { FloatNode, Vec2Node, Vec3Node } from '../celPipeline';
import type { SlotName } from '../palette';
import { clamp, random, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * WII U ACHIEVEMENTS, "Il teatrino del grande mare": un teatro di carta visto dalla platea. Sei file d'onde ritagliate
 * scorrono in versi opposti sulle guide, spinte da ruote e bielle vere. Dietro alla medaglia gira a scatti una rosa dei
 * venti di pergamena con 110 tacche, una per obiettivo; dal soffitto pendono medaglie grigie, dipinte solo sul retro.
 * Il faro fa da occhio di bue: illumina ciò che guardi, e la medaglia appena meritata.
 */

type Vec3 = readonly [number, number, number];
const { PI, sin: sine, cos: cosine } = Math;

/** Distanza della camera a riposo e mezza altezza inquadrata a un'unità di distanza (16:9). */
const EYE = 7.1;
const TALL = 0.6887;
const WIDE = TALL * (16 / 9);
/** Quota e ascissa che a riposo cadono in un punto dello schermo (frazioni dall'angolo in alto a sinistra), a quella profondità. */
const level = (f: number, z: number): number => (0.5 - f) * TALL * (EYE - z);
const across = (f: number, z: number): number => (f - 0.5) * WIDE * (EYE - z);

const FLOOR = -2.45;
/** Dove finisce il tavolato: oltre c'è la fossa con le guide e le ruote. */
const LIP = -1.5;
/** Quinte, mantovana e medaglie: appena dietro al titolo, che resta intero. */
const WINGS = -5.3;

// ------------------------------------------------------------------ carta e forbici

/** Il bordo chiaro del taglio: una striscia che esce di `out` dal contorno. Il lato lungo x = 0 è la piega: lì niente bordo. */
function trim(points: readonly Pt[], out: number, isOpen = false): THREE.BufferGeometry {
  const n = points.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[(i + 1) % n]!;
    area += ax * by - bx * ay;
  }
  const side = area > 0 ? 1 : -1;
  const at: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < n; i++) {
    const [px, py] = points[isOpen ? Math.max(0, i - 1) : (i + n - 1) % n]!;
    const [x, y] = points[i]!;
    const [qx, qy] = points[isOpen ? Math.min(n - 1, i + 1) : (i + 1) % n]!;
    const a = Math.hypot(x - px, y - py) || 1;
    const b = Math.hypot(qx - x, qy - y) || 1;
    // Media delle due normali: agli angoli si allunga, ma non oltre una punta ragionevole.
    let nx = ((y - py) / a + (qy - y) / b) * side;
    let ny = (-(x - px) / a - (qx - x) / b) * side;
    const m = Math.hypot(nx, ny) || 1;
    const reach = Math.min(1.7, 2 / m) / m;
    nx *= reach;
    ny *= reach;
    at.push(x - nx * out * 0.5, y - ny * out * 0.5, 0, x + nx * out, y + ny * out, 0);
  }
  for (let i = 0; i < (isOpen ? n - 1 : n); i++) {
    const j = (i + 1) % n;
    if (Math.abs(points[i]![0]) < 1e-6 && Math.abs(points[j]![0]) < 1e-6) continue;
    const [a, b, c, d] = [i * 2, i * 2 + 1, j * 2, j * 2 + 1];
    if (side > 0) index.push(a, b, d, a, d, c);
    else index.push(a, d, b, a, c, d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(at.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  geometry.setIndex(index);
  return geometry;
}

interface Sheet extends SetPlacement {
  /** Larghezza del bordo chiaro, 0 = senza. */
  edge?: number;
  holes?: readonly Pt[][];
  /** Tono che cambia con l'altezza: quanto vale in cima e al piede, e a che quote. */
  fade?: { top: number; foot: number; high: number; low: number };
}

/** Un foglio piatto visto di fronte: lo spessore lo racconta il bordo chiaro, non i triangoli. */
function sheet(points: readonly Pt[], holes: readonly Pt[][] = []): THREE.BufferGeometry {
  const bend = (line: readonly Pt[]): THREE.Vector2[] => line.map(([x, y]) => new THREE.Vector2(x, y));
  const shape = new THREE.Shape(bend(points));
  for (const hole of holes) shape.holes.push(new THREE.Path(bend(hole)));
  return new THREE.ShapeGeometry(shape, 1);
}

const poly = (...v: number[]): Pt[] => Array.from({ length: v.length / 2 }, (_, i): Pt => [v[i * 2]!, v[i * 2 + 1]!]);
const spiral = (cx: number, cy: number, from: number, to: number, start: number, turns: number, n = 34): Pt[] =>
  Array.from({ length: n }, (_, i): Pt => {
    const t = i / (n - 1);
    const a = start + turns * PI * 2 * t;
    const r = from + (to - from) * t;
    return [cx + cosine(a) * r, cy + sine(a) * r];
  });
/** Tratto che nasce sottile, si gonfia e finisce sottile. */
const swell = (w: number) => (t: number): number => w * Math.max(0.16, sine(PI * Math.min(1, t * 1.02)) ** 0.6);

/** Carta piegata: facce piane con spigoli vivi, e le stesse facce sul retro. */
function folded(faces: readonly (readonly Vec3[])[], isMirrored = true): THREE.BufferGeometry {
  const at: number[] = [];
  const face = (points: readonly Vec3[]): void => {
    for (let i = 1; i < points.length - 1; i++) at.push(...points[0]!, ...points[i]!, ...points[i + 1]!);
  };
  for (const points of faces) {
    face(points);
    if (isMirrored) face(points.map(([x, y, z]): Vec3 => [x, y, -z]).reverse());
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.computeVertexNormals();
  return geometry;
}

// ------------------------------------------------------------------ onde

interface Crest {
  /** Profilo di una cresta, da una gola alla seguente, in un quadrato 0-1. */
  line: Pt[];
  /** I tratti chiari dentro l'onda. */
  marks: Pt[][];
}

const CRESTS = {
  gancio: (): Crest => ({
    line: curve(
      [0, 0],
      [
        [0.28, 0.02, 0.34, 0.95, 0.66, 1],
        [0.93, 1.05, 1.13, 0.78, 1, 0.5],
        [0.98, 0.68, 0.86, 0.8, 0.74, 0.7],
        [0.6, 0.58, 0.72, 0.12, 1, 0],
      ],
      11,
    ).slice(0, -1),
    marks: [
      ribbon(curve([0.2, 0.1], [[0.38, 0.2, 0.44, 0.84, 0.7, 0.87], [0.84, 0.88, 0.93, 0.78, 0.94, 0.68]], 9), swell(0.035)),
      ribbon(curve([0.37, 0.08], [[0.52, 0.2, 0.5, 0.56, 0.6, 0.7]], 10), swell(0.03)),
    ],
  }),
  voluta: (): Crest => ({
    line: curve(
      [0, 0],
      [
        [0.24, 0, 0.14, 0.72, 0.36, 0.92],
        [0.5, 1.05, 0.78, 1.02, 0.88, 0.78],
        [0.96, 0.56, 0.84, 0.36, 0.68, 0.38],
        [0.62, 0.3, 0.74, 0.04, 1, 0],
      ],
      10,
    ).slice(0, -1),
    marks: [ribbon([...curve([0.13, 0.05], [[0.27, 0.12, 0.2, 0.62, 0.4, 0.8]], 9), ...spiral(0.6, 0.67, 0.235, 0.05, PI * 0.72, -1.35, 30).slice(1)], swell(0.034))],
  }),
  scaglia: (): Crest => {
    const arc = (r: number, n: number): Pt[] =>
      Array.from({ length: n + 1 }, (_, i): Pt => {
        const a = PI * (1 - i / n);
        return [0.5 + cosine(a) * 0.5 * r, sine(a) ** 0.92 * r];
      });
    return { line: arc(1, 22).slice(0, -1), marks: [0.74, 0.5, 0.25].map((r) => ribbon(arc(r, 16), () => 0.03)) };
  },
  doppia: (): Crest => ({
    line: curve(
      [0, 0],
      [
        [0.2, 0.02, 0.22, 0.95, 0.44, 1],
        [0.62, 1.03, 0.72, 0.82, 0.62, 0.66],
        [0.6, 0.76, 0.53, 0.8, 0.48, 0.73],
        [0.42, 0.62, 0.46, 0.3, 0.56, 0.26],
        [0.66, 0.24, 0.64, 0.56, 0.78, 0.58],
        [0.9, 0.59, 0.95, 0.44, 0.88, 0.34],
        [0.87, 0.4, 0.82, 0.42, 0.79, 0.38],
        [0.76, 0.28, 0.84, 0.02, 1, 0],
      ],
      7,
    ).slice(0, -1),
    marks: [ribbon(curve([0.14, 0.1], [[0.26, 0.24, 0.27, 0.82, 0.46, 0.87], [0.54, 0.88, 0.58, 0.82, 0.585, 0.76]], 8), swell(0.03))],
  }),
  pinna: (): Crest => ({
    line: curve(
      [0, 0],
      [
        [0.36, 0.02, 0.4, 0.62, 0.6, 1],
        [0.84, 1, 0.92, 0.76, 0.78, 0.66],
        [0.83, 0.78, 0.7, 0.84, 0.66, 0.72],
        [0.6, 0.48, 0.72, 0.06, 1, 0],
      ],
      9,
    ).slice(0, -1),
    marks: [ribbon(curve([0.24, 0.07], [[0.42, 0.16, 0.44, 0.56, 0.6, 0.84]], 9), swell(0.032))],
  }),
  bassa: (): Crest => ({
    line: curve([0, 0], [[0.3, 0, 0.36, 0.92, 0.6, 0.96], [0.78, 0.98, 0.84, 0.72, 0.72, 0.6], [0.66, 0.4, 0.8, 0.02, 1, 0]], 9).slice(0, -1),
    marks: [ribbon(spiral(0.6, 0.66, 0.17, 0.05, PI, -1.1, 18), () => 0.035)],
  }),
} as const;

interface Row {
  crest: keyof typeof CRESTS;
  z: number;
  /** Dove arrivano le creste, in frazione di schermo dall'alto. */
  top: number;
  height: number;
  pitch: number;
  slot: SlotName;
  tone: number;
  foot: number;
  /** Tinta dei tratti dentro l'onda. */
  mark: readonly [SlotName, number];
  /** Verso dei riccioli, e della corsa: 1 = destra. */
  way: 1 | -1;
  /** Quanto scorre sulla guida. */
  reach: number;
}

/** Dalla prima fila al fondo: ognuna ha la sua cresta e va contro le vicine. */
const SEA: readonly Row[] = [
  { crest: 'gancio', z: -2.7, top: 0.772, height: 0.62, pitch: 1.3, slot: 'tint1', tone: 0.04, foot: -0.5, mark: ['accent', -0.08], way: 1, reach: 0.3 },
  { crest: 'voluta', z: -3.9, top: 0.722, height: 0.58, pitch: 1.15, slot: 'accent', tone: -0.02, foot: -0.55, mark: ['secondary', -0.03], way: -1, reach: 0.4 },
  { crest: 'scaglia', z: -5.6, top: 0.688, height: 0.5, pitch: 1.05, slot: 'accent', tone: -0.42, foot: -0.78, mark: ['accent', 0.12], way: 1, reach: 0.46 },
  { crest: 'doppia', z: -7.4, top: 0.655, height: 0.52, pitch: 1.6, slot: 'accent', tone: -0.12, foot: -0.6, mark: ['accent', 0.45], way: -1, reach: 0.52 },
  { crest: 'pinna', z: -9.2, top: 0.631, height: 0.5, pitch: 1.3, slot: 'accent', tone: 0.1, foot: -0.4, mark: ['accent', 0.5], way: 1, reach: 0.6 },
  { crest: 'bassa', z: -11, top: 0.61, height: 0.4, pitch: 1.35, slot: 'accent', tone: 0.34, foot: -0.15, mark: ['accent', 0.7], way: -1, reach: 0.66 },
];

// ------------------------------------------------------------------ isole

/** Colle morbido chiuso in basso, che passa per le cime date. `beach` = di quanto si allarga scendendo sott'acqua. */
function mound(from: number, to: number, tops: readonly Pt[], foot = -0.7, beach = 0): Pt[] {
  const xs = [from, ...tops.map(([x]) => x), to];
  const ys = [0, ...tops.map(([, y]) => y), 0];
  const points: Pt[] = [
    [from - beach, foot],
    [to + beach, foot],
  ];
  for (let i = 32; i >= 0; i--) {
    const x = from + ((to - from) * i) / 32;
    let k = 0;
    while (k < xs.length - 2 && x > xs[k + 1]!) k++;
    const t = (x - xs[k]!) / (xs[k + 1]! - xs[k]!);
    points.push([x, ys[k]! + (ys[k + 1]! - ys[k]!) * t * t * (3 - 2 * t)]);
  }
  return points;
}

type Snip = (points: Pt[], slot: SlotName, z: number, tone?: number, edge?: number) => void;

const ISLES: readonly ((snip: Snip) => void)[] = [
  // Il faro.
  (snip) => {
    snip(mound(-1.32, 1.28, [[-0.62, 0.34], [-0.1, 0.4], [0.5, 0.62], [0.95, 0.3]]), 'tint3', -0.08, -0.3);
    snip(mound(-1.18, 1.12, [[-0.42, 0.42], [0.2, 0.24], [0.62, 0.3]]), 'tint3', 0, 0.06);
    snip(poly(-0.6, 0.3, -0.18, 0.3, -0.26, 1.12, -0.52, 1.12), 'chalk', 0.05, -0.04);
    const half = (y: number): number => 0.21 - ((y - 0.3) / 0.82) * 0.08;
    for (const [a, b] of [[0.46, 0.62], [0.8, 0.96]] as const) {
      snip(poly(-0.39 - half(a), a, -0.39 + half(a), a, -0.39 + half(b), b, -0.39 - half(b), b), 'signal', 0.09, 0, 0);
    }
    snip(curve([-0.44, 0.67], [[-0.45, 0.8, -0.33, 0.8, -0.34, 0.67]], 6), 'tint1', 0.09, 0, 0);
    snip(poly(-0.49, 1.15, -0.29, 1.15, -0.29, 1.38, -0.49, 1.38), 'tint2', 0.05, 0.3);
    snip(poly(-0.61, 1.1, -0.17, 1.1, -0.17, 1.18, -0.61, 1.18), 'tint1', 0.1, 0, 0.02);
    snip(poly(-0.6, 1.34, -0.18, 1.34, -0.39, 1.58), 'signal', 0.1, 0, 0.03);
    snip(poly(0.34, 0.2, 0.76, 0.2, 0.76, 0.5, 0.34, 0.5), 'secondary', 0.05);
    snip(poly(0.27, 0.48, 0.83, 0.48, 0.55, 0.74), 'signal', 0.09, -0.08, 0.03);
    snip(poly(0.48, 0.2, 0.6, 0.2, 0.6, 0.38, 0.48, 0.38), 'tint1', 0.09, 0, 0);
    snip(mound(-1.42, 1.36, [[-0.9, 0.12], [-0.3, 0.08], [0.6, 0.12]], -0.7, 0.8), 'secondary', 0.12, -0.1);
    for (const [x, r] of [[-1.02, 0.17], [-0.8, 0.11], [1.02, 0.15]] as const) snip(circlePoints(r, 9, x, 0.05), 'gunmetal', 0.17, 0.1, 0.02);
  },
  // Le palme e la scala.
  (snip) => {
    snip(mound(-1.3, 1.3, [[-0.7, 0.62], [-0.2, 0.7], [0.3, 0.42], [0.8, 0.3]]), 'tint3', -0.08, -0.3);
    snip(poly(-1.12, -0.5, 0.06, -0.5, 0.1, 0.1, -0.02, 0.5, -0.3, 0.56, -0.86, 0.52, -1.02, 0.2), 'copper', 0, -0.2);
    const turf = curve([0.14, 0.42], [[0.12, 0.62, -0.16, 0.68, -0.44, 0.66], [-0.82, 0.68, -1.02, 0.62, -1.06, 0.42], [-0.8, 0.5, -0.4, 0.44, 0.14, 0.42]], 9);
    snip(turf.slice(0, -1), 'tint3', 0.05, 0.06);
    for (const x of [-0.64, -0.36]) snip(poly(x - 0.03, -0.05, x + 0.03, -0.05, x + 0.03, 0.76, x - 0.03, 0.76), 'secondary', 0.1, 0, 0);
    for (let i = 0; i < 5; i++) snip(poly(-0.62, 0.12 + i * 0.13, -0.38, 0.12 + i * 0.13, -0.38, 0.17 + i * 0.13, -0.62, 0.17 + i * 0.13), 'secondary', 0.1, 0, 0);
    const palm = (x: number, y: number, tx: number, ty: number, s: number): void => {
      const trunk = curve([x, y], [[x + (tx - x) * 0.1, y + (ty - y) * 0.5, x + (tx - x) * 0.6, y + (ty - y) * 0.85, tx, ty]], 10);
      snip(ribbon(trunk, (t) => (0.06 - t * 0.022) * s), 'copper', 0.04, -0.25, 0.03);
      [2.75, 2.2, 1.5, 0.75, 0.25, -0.2, 3.3].forEach((a, i) => {
        const line = Array.from({ length: 10 }, (_, k): Pt => [tx + cosine(a) * 0.46 * s * (k / 9), ty + sine(a) * 0.46 * s * (k / 9) - 0.24 * s * (k / 9) ** 2]);
        snip(ribbon(line, (t) => 0.075 * sine(PI * Math.min(1, 0.12 + t * 0.9)) + 0.004), 'tint3', 0.09 + i * 0.012, i % 2 ? 0.14 : -0.16, 0.026);
      });
      snip(circlePoints(0.05 * s, 9, tx + 0.03, ty - 0.06), 'board', 0.2, 0, 0);
    };
    palm(0.45, 0.2, 0.74, 1.14, 1.12);
    palm(0.2, 0.3, 0.02, 1.02, 0.82);
    snip(mound(-1.38, 1.38, [[-0.8, 0.1], [0.4, 0.16], [0.9, 0.12]], -0.7, 0.8), 'secondary', 0.14, -0.1);
  },
  // Il guscio: una casa a chiocciola.
  (snip) => {
    snip(mound(-1.2, 1.3, [[-0.5, 0.2], [0.6, 0.26]]), 'tint3', -0.08, -0.2);
    snip(poly(0.02, 1.1, 0.08, 1.1, 0.08, 1.46, 0.02, 1.46), 'board', -0.05, 0, 0.02);
    snip(poly(0.08, 1.46, 0.44, 1.36, 0.08, 1.24), 'signal', -0.03, 0, 0.03);
    snip(curve([-0.86, -0.1], [[-0.95, 0.75, -0.45, 1.2, 0.05, 1.16], [0.56, 1.12, 0.82, 0.66, 0.74, -0.1]], 16), 'copper', 0, 0.04);
    const whorl = [...curve([0.62, 0], [[0.72, 0.6, 0.48, 0.98, 0.04, 1.02]], 10), ...spiral(-0.08, 0.52, 0.51, 0.08, 1.33, 1.55, 44).slice(1)];
    snip(ribbon(whorl, (t) => 0.05 * (1 - t * 0.35)), 'signal', 0.05, 0.02, 0.025);
    snip(curve([0.26, 0], [[0.24, 0.3, 0.32, 0.42, 0.42, 0.42], [0.52, 0.42, 0.6, 0.3, 0.58, 0]], 8), 'tint1', 0.09, 0, 0.03);
    snip(mound(-1.26, 1.34, [[-0.8, 0.1], [0.7, 0.13]], -0.7, 0.8), 'secondary', 0.13, -0.1);
  },
];

/** Dove stanno le isole sullo schermo, quanto sono grandi, e dove approda il forziere che ne salta fuori. */
const LAND = [
  { x: 0.335, foot: 0.697, z: -6.7, scale: 0.86, port: 0.312 },
  { x: 0.772, foot: 0.664, z: -8.3, scale: 0.82, port: 0.75 },
  { x: 0.83, foot: 0.64, z: -10.1, scale: 0.9, port: 0.768 },
] as const;
/** Metà larghezza di un'isola, e quanto resta socchiusa la piega. */
const LEAF = 1.5;
const AJAR = 0.24;

/** Metà sagoma, tagliata lungo la piega x = 0. */
function halve(points: readonly Pt[], side: 1 | -1): Pt[] {
  const out: Pt[] = [];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]!;
    const a = p[0] * side;
    const b = q[0] * side;
    if (a >= 0) out.push([p[0], p[1]]);
    if ((a > 0 && b < 0) || (a < 0 && b > 0)) out.push([0, p[1] + ((q[1] - p[1]) * a) / (a - b)]);
  });
  return out;
}

// ------------------------------------------------------------------ medaglie

/** Tre bronzi, due argenti e un oro: le proporzioni di 53, 47 e 10. Le prime cinque sono gli obiettivi dell'oggetto. */
interface Medal {
  motif: Motif | 'onda';
  tier: Tier;
  /** Dove pende, in frazioni di schermo. */
  x: number;
  y: number;
}
const MEDALS: readonly Medal[] = [
  { motif: 'foglia', tier: 'bronzo', x: 0.684, y: 0.205 },
  // La prima che cade con «Cambia obiettivo»: sta nel varco tra due lettere, dove niente la copre.
  { motif: 'casa', tier: 'argento', x: 0.311, y: 0.2 },
  { motif: 'chiave', tier: 'bronzo', x: 0.246, y: 0.615 },
  { motif: 'faro', tier: 'bronzo', x: 0.438, y: 0.122 },
  { motif: 'carta', tier: 'oro', x: 0.89, y: 0.6 },
  { motif: 'onda', tier: 'argento', x: 0.925, y: 0.205 },
];
const METAL: Record<Tier, SlotName> = { bronzo: 'copper', argento: 'steel', oro: 'tint2' };
/** Le stesse vernici prima di essere meritate: solo grigi. */
const GREY: Partial<Record<SlotName, SlotName>> = {
  signal: 'steel',
  copper: 'steel',
  tint2: 'steel',
  accent: 'chalk',
  secondary: 'chalk',
  tint3: 'chalk',
  tint1: 'gunmetal',
  gunmetal: 'body',
  board: 'body',
};
const COIN = 0.47;
/** Secondi tra una conferma e l'altra, come nell'oggetto. */
const CONFIRM = 0.34;

export function create({ kit, rig, materials, emit, reducedMotion }: SetContext): HubSet {
  const rnd = random(11);
  const game = rig.root.userData.wiiu as MedalState | undefined;

  /** Ritaglia un cartoncino: la sagoma colorata e, un velo più indietro, il suo bordo chiaro, senza riga d'inchiostro in mezzo. */
  const cut = (into: SetPiece, points: readonly Pt[], slot: SlotName, { edge = 0.04, holes = [], fade, ...place }: Sheet = {}): void => {
    const [x, y, z] = place.at ?? [0, 0, 0];
    const outline = place.outline ?? kit.nextSeed();
    const body = sheet(points, holes);
    into.add(body, slot, { ...place, outline });
    if (fade) {
      const at = body.getAttribute('position');
      const cel = body.getAttribute('aCel');
      const slope = (fade.top - fade.foot) / (fade.high - fade.low);
      for (let i = 0; i < at.count; i++) cel.setW(i, fade.top + (at.getY(i) - fade.high) * slope);
    }
    if (edge > 0) into.add(trim(points, edge), 'secondary', { ...place, outline, tone: 0, at: [x, y, z - 0.004] });
  };

  /** Il tavolato copre la fossa anche al tocco: il raggio che lo incontra prima non arriva alle macchine dietro. */
  const inPit = (piece: SetPiece): void => {
    piece.group.raycast = ({ ray: { origin, direction } }: THREE.Raycaster): boolean => origin.y + (direction.y * (LIP - origin.z)) / direction.z > FLOOR;
  };

  // ---------------------------------------------------------------- cielo: una carta nautica
  const HEART = { x: 0, y: level(0.43, -18), z: -18, radius: 7.05 };
  /** Direzione della rosa, in radianti: le linee di vento del cielo la seguono. */
  const course = uniform(0);
  kit.sky({
    stops: [
      { at: -1, slot: 'accent', tone: 0.3 },
      { at: -0.24, slot: 'secondary', tone: -0.02 },
      { at: -0.13, slot: 'accent', tone: 0.42 },
      { at: -0.04, slot: 'accent', tone: 0.12 },
      { at: 0.4, slot: 'accent', tone: -0.06 },
      { at: 0.78, slot: 'accent', tone: -0.22 },
    ],
    soft: 0.05,
    rough: 0.05,
    over: (at, color) => {
      // Dal centro della rosa partono le linee di vento, come nei portolani.
      const from = at.sub(vec2(0, 0.14));
      const angle = from.y.atan(from.x).sub(course).div(PI * 2).mul(32);
      const reach = length(from);
      const near = abs(fract(angle).sub(0.5)).mul(reach).mul((PI * 2) / 32);
      const line = float(1).sub(smoothstep(0.0022, 0.0042, near)).mul(smoothstep(0.7, 0.9, reach));
      return mix(color, kit.tone('secondary'), line.mul(0.42)) as unknown as Vec3Node;
    },
  });

  const rose = kit.piece('rosa', { at: [HEART.x, HEART.y, HEART.z], entrance: 'grow', delay: 0.12, loose: 0.25, tap: 'Gira il vento' });
  inPit(rose);
  const dial = rose.moving('quadrante');
  {
    const R = HEART.radius;
    cut(dial, circlePoints(R - 1.02, 96), 'accent', { tone: -0.26, edge: 0, at: [0, 0, -0.16] });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * PI * 2;
      const at = (r: number, da: number): Pt => [cosine(a + da) * r, sine(a + da) * r];
      dial.add(sheet([at(1.5, -0.09), at(R - 1.05, -0.098), at(R - 1.05, 0.098), at(1.5, 0.09)]), 'accent', { tone: -0.08, outline: 7, at: [0, 0, -0.1] });
    }
    cut(dial, circlePoints(R, 128), 'secondary', { holes: [circlePoints(R - 1.05, 96)], tone: -0.1, edge: 0.1, outline: 9 });
    cut(dial, circlePoints(R - 0.98, 96), 'tint1', { holes: [circlePoints(R - 1.12, 96)], edge: 0, at: [0, 0, 0.06] });
    // 110 tacche, una per obiettivo: 53 di bronzo, 47 d'argento, 10 d'oro.
    const notches: (SetPlacement & { slot: SlotName })[] = [];
    for (let i = 0; i < 110; i++) {
      const a = PI / 2 - ((i + 0.5) / 110) * PI * 2;
      const isLong = i % 11 === 5;
      const r = R - (isLong ? 0.46 : 0.4);
      const [slot, tone] = i < 53 ? (['copper', 0.12] as const) : i < 100 ? (['steel', -0.22] as const) : (['tint2', 0.05] as const);
      notches.push({ slot, tone, at: [cosine(a) * r, sine(a) * r, 0.004], rot: [0, 0, a], scale: [isLong ? 0.72 : 0.44, 0.17, 0.004], outline: 9 });
    }
    dial.scatter(new THREE.BoxGeometry(1, 1, 1), 'copper', notches);
    // La stella: ogni punta è un foglio piegato, metà in luce e metà in ombra.
    const point = (a: number, long: number, wide: number, z: number, [light, lt]: readonly [SlotName, number], [dark, dt]: readonly [SlotName, number]): void => {
      const tip: Vec3 = [cosine(a) * long, sine(a) * long, z];
      const mid: Vec3 = [0, 0, z + 0.5];
      for (const side of [1, -1]) {
        const elbow: Vec3 = [cosine(a + side * 0.39) * wide, sine(a + side * 0.39) * wide, z];
        dial.add(folded([side > 0 ? [mid, tip, elbow] : [mid, elbow, tip]], false), side > 0 ? light : dark, { tone: side > 0 ? lt : dt });
      }
    };
    for (let i = 0; i < 8; i++) point(((i + 0.5) / 8) * PI * 2, 4.7, 1.5, 0.05, ['accent', 0.2], ['tint1', 0.1]);
    for (let i = 0; i < 8; i++) point((i / 8) * PI * 2, i % 2 ? 5.7 : R + 0.75, 1.9, 0.18, ['secondary', -0.1], ['tint1', -0.05]);
  }

  // ---------------------------------------------------------------- sole
  // Sorge dal mare subito a destra dell'oggetto, sotto al titolo; più vicino della foschia, così l'oro resta oro.
  const SUN = { x: 0.714, y: 0.608, z: -12.9, size: 0.6 };
  const sun = kit.piece('sole', { at: [across(SUN.x, SUN.z), level(SUN.y, SUN.z), SUN.z], entrance: 'rise', delay: 0.3, loose: 0.4 });
  sun.group.scale.setScalar(SUN.size);
  const blaze = sun.moving('raggi');
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * PI * 2;
    const long = i % 2 ? 2.35 : 2.95;
    const at = (r: number, da: number, z: number): Vec3 => [cosine(a + da) * r, sine(a + da) * r, z];
    blaze.add(folded([[at(1.4, 0, 0.12), at(long, 0, 0), at(1.4, 0.13, 0)]], false), 'tint2', { tone: 0.08, outline: 20 + i });
    blaze.add(folded([[at(1.4, 0, 0.12), at(1.4, -0.13, 0), at(long, 0, 0)]], false), 'tint2', { tone: -0.2, outline: 20 + i });
  }
  cut(blaze, circlePoints(1.62, 48), 'tint2', { tone: -0.06, edge: 0.1, at: [0, 0, 0.16] });
  cut(blaze, circlePoints(1.26, 48), 'tint2', { tone: 0.16, edge: 0, at: [0, 0, 0.2] });

  // ---------------------------------------------------------------- nuvole appese ai fili
  const LOBES = [
    [-0.33, 0.07, 0.13],
    [-0.13, 0.13, 0.19],
    [0.12, 0.1, 0.16],
    [0.34, 0.06, 0.12],
  ] as const;
  /** Lobi sopra, e gli stessi più bassi sotto: la nuvola finisce tonda dappertutto. */
  const cloudShape = (w: number, m: number): Pt[] => {
    const line = (sign: 1 | -1): Pt[] =>
      Array.from({ length: 49 }, (_, i): Pt => {
        const x = -0.46 + 0.92 * (0.5 - cosine((i / 48) * PI) / 2);
        const top = Math.max(0, ...LOBES.map(([cx, cy, r]) => (Math.abs(x - cx * m) < r ? Math.sqrt(r * r - (x - cx * m) ** 2) + (sign > 0 ? cy : 0) : 0)));
        return [x * w, top * w * (sign > 0 ? 1 : -0.42)];
      });
    return [...line(1).reverse(), ...line(-1).slice(1, -1)];
  };
  const clouds = (
    [
      [0.17, 0.27, -13.4, 4.6, 1],
      [0.372, 0.2, -14.2, 4, -1],
      [0.806, 0.15, -13.8, 3.8, 1],
      [0.905, 0.33, -13.2, 4.2, -1],
    ] as const
  ).map(([x, y, z, w, m], i) => {
    const piece = kit.piece(`nuvola-${i}`, { at: [across(x, z), level(y, z) - w * 0.16, z], entrance: 'drop', delay: 0.26 + i * 0.06, loose: 0.9 });
    cut(piece, cloudShape(w, m), 'accent', { edge: 0.085, fade: { top: 0.62, foot: 0.1, high: w * 0.32, low: -w * 0.08 }, outline: 30 + i });
    for (const [cx, cy, r, way] of [[-0.13, 0.15, 0.13, 1], [0.13, 0.11, 0.1, -1], [-0.33, 0.075, 0.075, 1], [0.34, 0.065, 0.07, -1]] as const) {
      const curl = ribbon(spiral(0, 0, r, r * 0.22, -0.6, 1.35, 24), (t) => 0.018 * (0.35 + 0.65 * Math.min(1, t * 3)));
      piece.add(sheet(curl.map(([a, b]): Pt => [(a * way + cx) * m * w, (b + cy) * w])), 'chalk', { at: [0, 0, 0.012], outline: 30 + i });
    }
    for (const side of [-0.24, 0.24]) piece.add(new THREE.BoxGeometry(0.035, 14, 0.02), 'secondary', { at: [side * w, 7 + w * 0.15, -0.04] });
    return { piece, side: i % 2 ? 1 : -1, phase: rnd(0, 6), swing: new Spring({ stiffness: 9, damping: 1.7 }) };
  });

  // ---------------------------------------------------------------- isole in lontananza, solo sagome
  const far = kit.piece('lontane', { at: [0, level(0.605, -12.4), -12.4], entrance: 'rise', delay: 0.14, loose: 0.2 });
  for (const [x, w, h, tone] of [[0.07, 3.2, 1.15, 0.3], [0.2, 2.4, 0.72, 0.42], [0.59, 2.4, 0.5, 0.42], [0.93, 2.9, 1, 0.34]] as const) {
    const X = across(x, -12.4);
    cut(far, mound(X - w, X + w, [[X - w * 0.45, h * 0.62], [X + w * 0.1, h], [X + w * 0.55, h * 0.45]], -1, 3), 'accent', { tone, edge: 0.05, at: [0, 0, w * 0.03] });
  }

  // ---------------------------------------------------------------- mare
  /** L'ombra di ogni fila sul cartone dietro: un velo solo, che lo shader sposta insieme alle sue onde. */
  const drift = SEA.map(({ z }) => new THREE.Vector4(0, -9, 0, z - 0.3));
  const shade: { at: number[]; row: number[]; index: number[] } = { at: [], row: [], index: [] };
  const rows = SEA.map((row, i) => {
    const { line, marks } = CRESTS[row.crest]();
    const { height, pitch, way, z } = row;
    // Le prime due file passano davanti alle quinte: più lunghe, che non si veda mai dove finiscono.
    const count = Math.ceil((across(1, z) * (i < 2 ? 2.7 : 2) + 3.6) / pitch);
    const at = (k: number, [x, y]: Pt): Pt => [((way > 0 ? k + x : count - k - x) - count / 2) * pitch, y * height];
    const crests = Array.from({ length: count }, (_, k) => line.map((p) => at(k, p))).flat();
    const [first, last] = [crests[0]!, crests[crests.length - 1]!];
    const piece = kit.piece(`onde-${i}`, {
      at: [0, level(row.top, z) - height, z],
      entrance: 'rise',
      delay: 0.02 + i * 0.05,
      loose: 0.8,
      apart: [0, -0.05 * i, 0],
      tap: 'Spingi le onde',
    });
    inPit(piece);
    const down = (foot: number): Pt[] => [...crests, [last[0], foot], [first[0], foot]];
    cut(piece, down(-1.3), row.slot, { edge: 0.034 + i * 0.006, fade: { top: row.tone, foot: row.foot, high: height, low: -0.45 }, outline: 40 + i });
    const [ink, tone] = row.mark;
    for (let k = 0; k < count; k++) {
      for (const mark of marks) piece.add(sheet(mark.map((p) => at(k, p))), ink, { tone, at: [0, 0, 0.01], outline: i < 2 ? 50 + i : 40 + i });
    }
    if (i < 5) {
      const veil = sheet(down(-0.2).map(([x, y]): Pt => [x + 0.13, y - 0.085]));
      const at0 = shade.at.length / 3;
      shade.at.push(...veil.getAttribute('position').array);
      shade.index.push(...Array.from(veil.index!.array, (v) => v + at0));
      for (let v = veil.getAttribute('position').count; v > 0; v--) shade.row.push(i);
      veil.dispose();
    }
    // Il riflesso del sole: pagliuzze d'oro sulle file lontane, proprio sotto al disco.
    if (i > 2) {
      for (let k = 0; k < 16; k++) {
        const [w, x] = [rnd(0.1, 0.26), across(SUN.x, z) + rnd(-1, 1) * rnd(0.2, 1.9)];
        piece.add(sheet(poly(-w, 0, 0, 0.022, w, 0, 0, -0.022)), 'tint2', { tone: 0.35, at: [x, height * rnd(-0.28, 0.42), 0.012], outline: 40 + i });
      }
    }
    if (i === 0) {
      // La prima fila mostra il suo carrello: un listello di legno con le rotelle sulla guida.
      piece.add(box(count * pitch, 0.13, 0.08, 0.02), 'copper', { at: [0, -0.1, 0.07], tone: -0.28 });
      for (let x = -9.1; x < 9.2; x += 1.3) {
        piece.add(cylinder(0.085, 0.085, 0.06, 16, 0.01), 'tint2', { at: [x, -0.19, 0.13], rot: FACE_FRONT, tone: 0.12 });
        piece.add(cylinder(0.03, 0.03, 0.09, 8, 0), 'gunmetal', { at: [x, -0.19, 0.14], rot: FACE_FRONT });
      }
    }
    /** `wait` = secondi prima che arrivi la spinta, -1 = nessuna; `force` = quanta ne resta. */
    return { ...row, i, piece, push: new Spring({ stiffness: 34, damping: 4.2 }), hop: new Spring({ stiffness: 52, damping: 5.4 }), wait: -1, force: 0 };
  });
  {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(shade.at, 3));
    geometry.setAttribute('aFila', new THREE.Float32BufferAttribute(shade.row, 1));
    geometry.setIndex(shade.index);
    const lane = uniformArray(drift, 'vec4').element(int(attribute<'float'>('aFila', 'float').add(0.5))) as unknown as THREE.Node<'vec4'>;
    const p = positionGeometry;
    const position = vec3(p.x.sub(p.y.mul(lane.z)).add(lane.x), p.y.add(p.x.mul(lane.z)).add(lane.y), lane.w) as unknown as Vec3Node;
    const veil = kit.piece('ombre', { entrance: 'none', loose: 0 }).mesh(geometry, kit.veil(kit.tone('tint1', -0.62), float(0.5) as unknown as FloatNode, { position }));
    veil.frustumCulled = false;
  }

  // ---------------------------------------------------------------- barchetta piegata
  const boat = kit.piece('barchetta', { at: [0, level(0.733, -4.75), -4.75], entrance: 'left', delay: 0.4, loose: 1.4, tap: 'Spingi le onde' });
  const hull = boat.moving('scafo');
  hull.group.scale.setScalar(1.12);
  {
    const [K1, K2]: Vec3[] = [[-0.3, 0, 0], [0.3, 0, 0]];
    const [T1, T2, G]: Vec3[] = [[-0.72, 0.36, 0], [0.72, 0.36, 0], [0, 0.22, 0.26]];
    const [L, R, S]: Vec3[] = [[-0.36, 0.2, 0], [0.36, 0.2, 0], [0, 0.95, 0]];
    hull.add(folded([[K1!, K2!, G!]]), 'chalk', { outline: 80 });
    hull.add(folded([[K1!, G!, T1!]]), 'chalk', { outline: 80 });
    hull.add(folded([[K2!, T2!, G!]]), 'accent', { tone: 0.5, outline: 81 });
    hull.add(folded([[L!, G!, S!]]), 'chalk', { outline: 82 });
    hull.add(folded([[G!, R!, S!]]), 'accent', { tone: 0.42, outline: 83 });
    hull.add(folded([[[-0.215, 0.44, 0.13], [0, 0.45, 0.215], [0, 0.58, 0.17], [-0.17, 0.57, 0.1]]]), 'signal', { outline: 84 });
    hull.add(folded([[[0, 0.45, 0.215], [0.215, 0.44, 0.13], [0.17, 0.57, 0.1], [0, 0.58, 0.17]]]), 'signal', { tone: -0.2, outline: 84 });
    hull.add(cylinder(0.014, 0.014, 0.34, 6, 0), 'board', { at: [0, 1.06, 0] });
    hull.add(folded([[[0.01, 1.22, 0.01], [0.01, 0.97, 0.01], [0.36, 1.1, 0.01]]]), 'signal');
  }

  // ---------------------------------------------------------------- pesci su bacchetta
  // Una ruota nascosta dietro la prima fila: ogni bacchetta porta un pesce, che salta fuori e si rituffa.
  const shoal = kit.piece('pesci', { at: [across(0.306, -3.3), -2.62, -3.3], entrance: 'rise', delay: 0.42, loose: 1, tap: 'Spingi le onde' });
  inPit(shoal);
  const REEL = 1.27;
  const FISH: Pt[] = [
    ...curve([0.36, 0.01], [[0.26, 0.22, -0.05, 0.24, -0.2, 0.04]], 9),
    ...curve([-0.4, 0.2], [[-0.33, 0.1, -0.33, -0.1, -0.4, -0.2]], 5),
    ...curve([-0.2, -0.04], [[-0.05, -0.2, 0.26, -0.17, 0.36, 0.01]], 9).slice(0, -1),
  ];
  (['tint2', 'secondary', 'tint3', 'copper'] as const).forEach((skin, k) => {
    const a = (k / 4) * PI * 2;
    const put = (points: Pt[], slot: SlotName, z: number, tone = 0, edge = 0): void =>
      cut(shoal, points, slot, { at: [cosine(a) * REEL, sine(a) * REEL, z], rot: [0, 0, a - PI / 2], tone, edge });
    shoal.add(box(REEL, 0.035, 0.02, 0), 'copper', { at: [(cosine(a) * REEL) / 2, (sine(a) * REEL) / 2, -0.03], rot: [0, 0, a], tone: -0.3 });
    put(FISH, skin, 0, 0.05, 0.035);
    put(curve([0.36, 0.01], [[0.22, -0.17, -0.05, -0.18, -0.2, -0.04], [-0.05, -0.04, 0.2, -0.06, 0.36, 0.01]], 8).slice(0, -1), 'chalk', 0.008);
    for (const x of [-0.08, 0.06]) {
      const stripe = curve([x, 0.17 - Math.abs(x) * 0.12], [[x + 0.06, 0.08, x + 0.06, 0, x, -0.08], [x + 0.03, 0, x + 0.03, 0.08, x, 0.17]], 5);
      put(stripe.slice(0, -1), skin === 'secondary' ? 'signal' : 'tint1', 0.012);
    }
    put(circlePoints(0.058, 14, 0.2, 0.05), 'chalk', 0.014);
    put(circlePoints(0.032, 10, 0.21, 0.05), 'rubber', 0.02);
  });

  // ---------------------------------------------------------------- isole pop-up
  const isles = ISLES.map((draw, i) => {
    const { x, foot, z, scale } = LAND[i]!;
    const piece = kit.piece(`isola-${i}`, { at: [across(x, z), level(foot, z), z], entrance: 'fold', delay: 0.3 + i * 0.08, loose: 0.9, tap: "Apri l'isola" });
    piece.group.scale.setScalar(scale);
    const doors = ([-1, 1] as const).map((side) => {
      const door = piece.moving(side < 0 ? 'anta-sinistra' : 'anta-destra', [side * LEAF * cosine(AJAR), 0, 0], [0, side * AJAR, 0]);
      draw((points, slot, depth, tone = 0, edge = 0.045) => {
        // Le palme sono specchiate: le chiome vanno contro il sole.
        const leaf = halve(i === 1 ? points.map(([a, b]): Pt => [-a, b]) : points, side);
        if (leaf.length < 3) return;
        // Gli strati che sporgono si accostano alla piega, sennò lì resta una fessura.
        const x0 = -side * (LEAF + depth * Math.tan(AJAR) + 0.004);
        cut(door, leaf, slot, { at: [x0, 0, depth], tone, edge });
        // Il retro è cartoncino nudo: si vede quando l'isola si apre.
        door.add(sheet(leaf.map(([a, b]): Pt => [-a, b])), 'secondary', { at: [x0, 0, depth - 0.02], rot: [0, PI, 0], tone: 0.34, outline: 70 + i });
      });
      return door;
    });
    return { i, piece, doors, open: new Spring({ stiffness: 46, damping: 6.4 }) };
  });

  // Un forziere solo per tre isole: salta fuori da quella aperta, scavalca le onde e galleggia davanti, sotto al titolo.
  const chest = kit.piece('forziere', { entrance: 'none', loose: 0, thin: true });
  const AFLOAT = { y: 0.728, z: -5.2, size: 1.04 };
  const ray = (i: number): Pt => {
    const a = (i / 36) * PI * 2 + PI / 36;
    const r = i % 2 ? 0.86 : i % 4 ? 1.1 : 1.3;
    return [cosine(a) * r, sine(a) * r + 0.5];
  };
  cut(chest, Array.from({ length: 36 }, (_, i) => ray(i)), 'tint2', { tone: 0.06, edge: 0.06, at: [0, 0, -0.66], outline: 90 });
  for (let i = 1; i < 36; i += 4) chest.add(sheet([[0, 0.5], ray(i), ray(i + 1), ray(i + 2)]), 'secondary', { at: [0, 0, -0.65], outline: 90 });
  chest.add(box(1.06, 0.46, 0.5, 0.03), 'copper', { at: [0, 0.23, 0], tone: -0.25 });
  // Il mucchio di monete: una cupola schiacciata a facce.
  chest.add(new THREE.SphereGeometry(0.46, 12, 5, 0, PI * 2, 0, PI / 2), 'tint2', { at: [0, 0.43, 0.02], scale: [1, 0.42, 0.5], tone: 0.3 });
  const lid = chest.moving('coperchio', [0, 0.46, -0.25]);
  const vault = (radius: number, wide: number): THREE.BufferGeometry => new THREE.CylinderGeometry(radius, radius, wide, 14, 1, true, 0, PI);
  lid.add(vault(0.25, 1.08), 'copper', { at: [0, 0, 0.25], rot: [0, 0, PI / 2], tone: -0.12 });
  for (const x of [-0.44, 0, 0.44]) {
    chest.add(box(0.12, 0.5, 0.54, 0.02), 'tint2', { at: [x, 0.23, 0], tone: 0.1 });
    lid.add(vault(0.28, 0.12), 'tint2', { at: [x, 0, 0.25], rot: [0, 0, PI / 2], tone: 0.1 });
  }
  const loot = chest.moving('monete', [0, 0.42, 0.1]);
  for (const [x, y, r] of [[-0.62, 0.52, 0.13], [-0.32, 0.86, 0.17], [0.08, 0.66, 0.13], [0.36, 0.94, 0.15], [0.66, 0.5, 0.14]] as const) {
    loot.add(sheet(ribbon(curve([x * 0.25, 0], [[x * 0.3, y * 0.6, x * 0.8, y * 0.7, x, y]], 8), () => 0.012)), 'gunmetal');
    cut(loot, circlePoints(r, 20, x, y), 'tint2', { at: [0, 0, 0.01], tone: 0.3, edge: 0.03 });
    loot.add(sheet(circlePoints(r * 0.66, 18, x, y)), 'tint2', { at: [0, 0, 0.016], tone: 0.02 });
  }
  chest.group.visible = false;

  // Il fascio del faro: tre strisce che si aprono fino a un tondo di luce, l'occhio di bue. Segue chi guarda.
  const BEAM = { long: 14.5, spot: 0.95 };
  const beamPower = uniform(1);
  const beamReach = uniform(4);
  const ahead = positionGeometry.x;
  const across01 = abs(positionGeometry.y).div(ahead.max(0.01)).mul(beamReach.div(BEAM.spot));
  const stripes = max(float(1).sub(smoothstep(0.3, 0.34, across01)), smoothstep(0.5, 0.54, across01).mul(float(1).sub(smoothstep(0.92, 0.96, across01))));
  const fromSpot = length(vec2(ahead.sub(beamReach), positionGeometry.y)).div(BEAM.spot);
  const disc = float(1).sub(smoothstep(0.96, 1, fromSpot));
  const cone = stripes.mul(step(ahead, beamReach)).mul(float(1).sub(disc)).mul(mix(float(0.6), float(0.2), ahead.div(beamReach)));
  const pool = disc.mul(0.26).add(float(1).sub(smoothstep(0.7, 0.74, fromSpot)).mul(0.14));
  const beam = isles[0]!.doors[0]!.mesh(
    new THREE.PlaneGeometry(BEAM.long, BEAM.spot * 2).translate(BEAM.long / 2, 0, 0),
    kit.veil(kit.tone('tint2', 0.55), cone.add(pool).mul(beamPower) as unknown as FloatNode, { additive: true }),
    { at: [LEAF - 0.39, 1.27, 0.02] },
  );
  // L'anta è socchiusa: il fascio invece resta parallelo allo schermo.
  beam.rotation.y = AJAR;
  // È luce, non cartone: non si tocca.
  beam.raycast = () => {};

  // ---------------------------------------------------------------- quinte e mantovana
  const smoothFall = (t: number): number => {
    const k = clamp(t, 0, 1);
    return k * k * (3 - 2 * k);
  };
  /** Drappo a soffietto: pieghe vere, stretto dal cordone e largo in fondo. `side` = da che parte della scena. */
  const drape = (piece: SetPiece, side: 1 | -1, inner: number, outer: number, tie: number, slot: SlotName, tone: number, z: number): void => {
    const FOLDS = 9;
    const [TOP, LOW] = [7, -2.7];
    const point = (c: number, v: number): Vec3 => {
      const y = TOP + (LOW - TOP) * v;
      const pinch = Math.exp(-(((y - 0.2) / 1.15) ** 2)) * tie + smoothFall((y - 0.2) / -2.9) * 0.18;
      const u = c / (FOLDS * 2);
      return [side * (outer + (inner - outer) * u * (1 - pinch)), y, (c % 2 ? 0.2 : 0) * (1 - pinch * 0.4)];
    };
    const faces: Vec3[][] = [];
    const STEPS = 14;
    for (let c = 0; c < FOLDS * 2; c++) {
      for (let r = 0; r < STEPS; r++) {
        const quad = [point(c, r / STEPS), point(c, (r + 1) / STEPS), point(c + 1, (r + 1) / STEPS), point(c + 1, r / STEPS)];
        faces.push(side < 0 ? quad : quad.reverse());
      }
    }
    const sway = (_x: number, y: number): number => Math.max(0, (3.6 - y) / 6.3) * 0.5;
    piece.add(folded(faces, false), slot, { tone, at: [0, 0, z], sway });
    const y = 0.2;
    const [x0, x1] = [outer, outer + (inner - outer) * (1 - tie)];
    piece.add(box(Math.abs(x1 - x0) + 0.16, 0.2, 0.3, 0.06), 'tint2', { at: [side * ((x0 + x1) / 2), y, z + 0.12], rot: [0, 0, side * -0.12], sway: 0.27 });
  };
  for (const side of [-1, 1] as const) {
    const piece = kit.piece(side < 0 ? 'quinta-sinistra' : 'quinta-destra', {
      at: [0, 0, WINGS - 0.62],
      entrance: side < 0 ? 'left' : 'right',
      delay: 0.16,
      loose: 0.3,
      apart: [side * 0.3, 0, 0],
      sway: true,
      thin: true,
    });
    drape(piece, side, 5.5, 8.4, 0.42, 'accent', -0.34, -0.7);
    drape(piece, side, 6.2, 8.8, 0.5, 'tint1', 0, 0);
    piece.add(box(6, 14, 0.1, 0), 'tint1', { at: [side * 11.6, 2, -0.2], tone: -0.3 });
  }

  const valance = kit.piece('mantovana', { at: [0, level(0.016, -4.85), -4.85], entrance: 'drop', delay: 0.1, loose: 0.5, sway: true });
  const swag = (pitch: number, drop: number, shift: number, slot: SlotName, tone: number, z: number, gold: boolean): void => {
    const n = Math.ceil(24 / pitch);
    const arc = (k: number, r: number, m: number): Pt[] =>
      Array.from({ length: m + 1 }, (_, i): Pt => {
        const a = PI + (i / m) * PI;
        return [(k - n / 2 + 0.5 + shift) * pitch + cosine(a) * 0.5 * pitch * r, sine(a) * drop * r];
      });
    const lower = Array.from({ length: n }, (_, k) => arc(k, 1, 16).slice(0, -1)).flat();
    const reach = (_x: number, y: number): number => (y < 0.1 ? 0.1 : 0);
    cut(valance, [...lower, [lower[lower.length - 1]![0], 9], [lower[0]![0], 9]], slot, { tone, edge: 0.05, at: [0, 0, z], sway: reach });
    const [trimSlot, trimTone, seed] = gold ? (['tint2', 0, 60] as const) : (['accent', 0.15, 61] as const);
    for (let k = 0; k < n; k++) {
      valance.add(sheet(ribbon(arc(k, 0.72, 12), () => 0.03)), trimSlot, { at: [0, 0, z + 0.03], tone: trimTone, outline: seed, sway: 0.1 });
      if (gold) valance.add(new THREE.SphereGeometry(0.085, 10, 8), 'tint2', { at: [(k - n / 2 + shift) * pitch, -0.05, z + 0.06], sway: 0.1 });
    }
  };
  swag(1.5, 0.52, 0.5, 'accent', -0.36, -0.12, false);
  swag(1.5, 0.4, 0, 'tint1', -0.02, 0, true);
  {
    // Al centro una conchiglia d'oro, col ventaglio verso la scena, fra due riccioli.
    const FAN = 7;
    const rib = (k: number): number => -PI * (-0.1 + (k / FAN) * 1.2);
    const scallop = Array.from({ length: FAN }, (_, k): Pt[] =>
      Array.from({ length: 7 }, (_, i): Pt => {
        const a = rib(k + i / 7);
        const r = 0.6 + sine((i / 7) * PI) * 0.09;
        return [cosine(a) * r, sine(a) * r];
      }),
    ).flat();
    const fan: Pt[] = [...scallop, [-0.2, 0.2], [-0.27, 0.33], [0.27, 0.33], [0.2, 0.2]];
    for (const m of [1, -1] as const) {
      const volute = [...curve([0.2, 0.24], [[0.7, 0.44, 1.24, 0.3, 1.46, -0.04]], 10), ...spiral(1.16, -0.12, 0.31, 0.06, 0.26, -1.25, 26).slice(1)];
      const curl = ribbon(volute, (t) => 0.085 * (1 - t * 0.72));
      cut(valance, curl.map(([x, y]): Pt => [x * m, y]), 'tint2', { at: [0, -0.12, 0.1], tone: 0.06, edge: 0.035 });
    }
    cut(valance, fan, 'tint2', { at: [0, -0.1, 0.16], tone: 0.14, edge: 0.045 });
    for (let k = 1; k < FAN; k++) {
      const [x, y] = [cosine(rib(k)), sine(rib(k))];
      const groove = ribbon([[x * 0.1, y * 0.1 + 0.2], [x * 0.56, y * 0.56]], (t) => 0.012 + t * 0.012);
      valance.add(sheet(groove), 'copper', { at: [0, -0.1, 0.18], tone: -0.3, outline: 62 });
    }
  }

  // Più su, dove si arriva solo sul telefono o smontando: una cornice d'oro con un'onda che corre e un cielo di scaglie, carta su carta.
  for (const y of [0.5, 1.34]) valance.add(box(26, 0.08, 0.06, 0.02), 'tint2', { at: [0, y, 0.04], tone: 0.02, outline: 64 });
  const scroll = ribbon([[-0.62, -0.3], ...spiral(0, 0, 0.3, 0.05, -PI / 2, 1.35, 30)], (t) => 0.05 * (1 - t * 0.6));
  for (let k = -14; k <= 14; k++) valance.add(sheet(scroll), 'accent', { at: [k * 0.86, 0.92, 0.03], tone: -0.12, outline: 65 });
  const SCALE = { wide: 1.12, high: 0.56 };
  const scale = Array.from({ length: 15 }, (_, i): Pt => [cosine(PI + (i / 14) * PI) * SCALE.wide * 0.5, sine(PI + (i / 14) * PI) * SCALE.high]);
  for (let r = 0; r < 8; r++) {
    for (let k = -12; k <= 12; k++) {
      // Pari e dispari hanno un contorno diverso: così tra una scaglia e l'altra resta la riga di matita.
      const place: SetPlacement = { at: [(k + (r % 2) / 2) * SCALE.wide, 2.02 + r * SCALE.high * 0.92, 0.01 + r * 0.004], outline: 66 + (r % 3) };
      valance.add(sheet(scale), 'tint1', { ...place, tone: [-0.1, 0.02, -0.18][Math.abs(k * 2 + r) % 3]! });
    }
  }

  // ---------------------------------------------------------------- medaglie appese
  /** Per ogni nastro: gancio (x, y), lunghezza, angolo. */
  const hooks = MEDALS.map(() => new THREE.Vector4());
  /** Giro in fondo e in cima al nastro, tinta (0 bronzo, 1 argento, 2 oro). */
  const twists = MEDALS.map(() => new THREE.Vector4());
  const HOOK_Y = 5.4;
  const medals = MEDALS.map(({ motif, tier, x, y }, i) => {
    const z = WINGS - 0.12;
    const piece = kit.piece(`medaglia-${i}`, { at: [across(x, z), HOOK_Y, z], entrance: 'none', loose: 1.3, tap: 'Gira la medaglia' });
    const coin = piece.moving('giro');
    // Davanti cartone grigio, dietro la vernice: gira come una moneta e prende colore.
    for (const isBlank of [true, false]) {
      const rot: Vec3 = [0, isBlank ? 0 : PI, 0];
      const paint = (slot: SlotName): SlotName => (isBlank ? (GREY[slot] ?? slot) : slot);
      const put = (points: Pt[], slot: SlotName, z0: number, holes: Pt[][] = [], depth = 0, tone = 0): void => {
        // Si sposta in avanti, poi si gira tutta la faccia.
        coin.add((depth > 0 ? extrude(points, depth, 0, holes) : sheet(points, holes)).translate(0, 0, z0), paint(slot), { rot, tone });
      };
      put(circlePoints(COIN, 40), METAL[tier], 0.03, [circlePoints(COIN * 0.78, 40)], 0.06, isBlank ? 0.05 : 0.04);
      put(circlePoints(COIN * 0.8, 40), 'tint1', 0.012, [], 0, isBlank ? -0.12 : 0.05);
      const emboss: Cut = (points, slot, z0, holes = []) => {
        const k = 0.43 * (COIN / 0.47);
        const small = (p: Pt[]): Pt[] => p.map(([a, b]): Pt => [a * k, b * k]);
        put(small(points), slot, 0.024 + z0 * 0.4, holes.map(small));
      };
      if (motif === 'onda' || motif === 'carta') {
        if (motif === 'carta') {
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * PI * 2 + PI / 2;
            const at = (r: number, da: number): Pt => [cosine(a + da) * r, sine(a + da) * r];
            emboss([at(0.24, -0.39), at(k % 2 ? 0.5 : 0.78, 0), at(0.24, 0.39), [0, 0]], k % 2 ? 'accent' : 'secondary', k % 2 ? 0.04 : 0.06);
          }
        } else {
          const { line, marks } = CRESTS.voluta();
          const big = ([a, b]: Pt): Pt => [(a - 0.5) * 1.5, b * 1.05 - 0.5];
          emboss([...line.map(big), [0.75, -0.62], [-0.75, -0.62]], 'accent', 0.03);
          emboss(marks[0]!.map(big), 'secondary', 0.07);
        }
      } else MOTIFS[motif](emboss);
    }
    coin.add(new THREE.TorusGeometry(0.09, 0.028, 6, 14), METAL[tier], { at: [0, COIN + 0.06, 0] });
    const drop = HOOK_Y - level(y, z);
    return {
      i,
      /** Tinta del nastro: 0 bronzo, 1 argento, 2 oro. */
      kind: tier === 'bronzo' ? 0 : tier === 'argento' ? 1 : 2,
      piece,
      coin,
      drop,
      fall: new Spring({ stiffness: 88, damping: 6.4 }, -0.5),
      swing: new Spring({ stiffness: 15, damping: 1.35 }),
      spin: new Spring({ stiffness: 120, damping: 13.5 }),
      lag: new Spring({ stiffness: 34, damping: 9 }),
      /** Quanto si sporge verso la platea: cresce mentre gira, e resta un po' più grande quando è meritata. */
      size: new Spring({ stiffness: 90, damping: 8 }, 1),
      /** Secondi al prossimo giro, e giri che mancano. */
      wait: 0,
      left: 0,
      /** Secondi prima di ricadere dal soffitto, -1 = appesa. */
      refill: -1,
      /** Secondi in cui resta grande: quella nuova rimbalza in primo piano, poi si assesta. */
      big: 0,
      isEarned: false,
      x: 0,
      y: 0,
    };
  });

  /** L'orologio degli shader, fermo con le animazioni ridotte. */
  const flow = (reducedMotion ? float(4.4) : kit.time) as unknown as FloatNode;
  const which = instanceIndex;
  const hook = uniformArray(hooks, 'vec4').element(which) as unknown as THREE.Node<'vec4'>;
  const twist = uniformArray(twists, 'vec4').element(which) as unknown as THREE.Node<'vec4'>;
  const tall = uv().y;
  const turn = mix(twist.x, twist.y, tall);
  const strip = positionGeometry.x;
  const down = float(1).sub(tall).mul(hook.z).negate();
  const flat = strip.mul(cos(turn));
  const bands = varying(vec2(strip, turn) as unknown as Vec2Node, 'vNastro') as unknown as Vec2Node;
  const kind = varying(twist.z, 'vNastroTinta') as unknown as FloatNode;
  const facing = abs(cos(bands.y));
  const pickTone = (slot: SlotName, tone: number): Vec3Node => {
    const lit = mix(kit.tone(slot, tone, 'mid'), kit.tone(slot, tone), step(0.6, facing));
    return mix(kit.tone(slot, tone, 'shade'), lit, step(0.22, facing)) as unknown as Vec3Node;
  };
  const outer = mix(mix(pickTone('tint1', 0.1), pickTone('accent', -0.25), step(0.5, kind)), pickTone('signal', 0), step(1.5, kind));
  const inner = mix(mix(pickTone('copper', 0.1), pickTone('chalk', 0), step(0.5, kind)), pickTone('tint2', 0.1), step(1.5, kind));
  const ribbons = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.3, 1, 1, 26),
    kit.custom(mix(inner, outer, step(0.07, abs(bands.x))) as unknown as Vec3Node, {
      thin: true,
      position: vec3(
        hook.x.add(flat.mul(cos(hook.w))).sub(down.mul(sin(hook.w))),
        hook.y.add(flat.mul(sin(hook.w))).add(down.mul(cos(hook.w))),
        strip.mul(sin(turn)).add(WINGS - 0.14),
      ) as unknown as Vec3Node,
    }),
    MEDALS.length,
  );
  const still = new THREE.Matrix4();
  for (let i = 0; i < MEDALS.length; i++) ribbons.setMatrixAt(i, still);
  ribbons.frustumCulled = false;
  kit.piece('nastri', { entrance: 'none', loose: 0 }).group.add(ribbons);

  // ---------------------------------------------------------------- vento: nastri che si srotolano
  const gale = uniform(1);
  const WINDS = [
    [across(0.2, -12.6), level(0.1, -12.6), 6.4, 0],
    [across(0.7, -12.2), level(0.33, -12.2), 5.4, 2.1],
    [across(0.9, -12.8), level(0.09, -12.8), 6, 4],
    [across(0.33, -12.4), level(0.53, -12.4), 4.6, 5.2],
    [across(0.86, -12), level(0.55, -12), 4.4, 1.2],
  ].map(([x, y, l, p]) => new THREE.Vector4(x, y, l, p));
  const gust = uniformArray(WINDS, 'vec4').element(which) as unknown as THREE.Node<'vec4'>;
  const LONG = gust.z;
  const COIL = 0.27;
  const HUB = 0.09;
  const along = positionGeometry.x.mul(LONG);
  const unrolled = LONG.mul(sin(flow.mul(0.62).add(gust.w)).mul(0.33).add(0.55));
  const radiusAt = (rest: FloatNode): FloatNode => sqrt(rest.mul(COIL / PI).add(HUB * HUB)) as unknown as FloatNode;
  const coilNow = radiusAt(max(LONG.sub(along), 0) as unknown as FloatNode);
  const coilEdge = radiusAt(LONG.sub(unrolled) as unknown as FloatNode);
  const roll = coilEdge.sub(coilNow).mul((PI * 2) / COIL);
  const isFlat = step(along, unrolled);
  const thick = positionGeometry.y.mul(smoothstep(0, 0.4, positionGeometry.x).mul(0.066).add(0.008));
  const ripple = sin(along.mul(1.7).sub(flow.mul(1.9))).mul(0.12).mul(float(1).sub(along.div(unrolled)).clamp(0, 1));
  const px = mix(sin(roll).mul(coilNow.add(thick)), along.sub(unrolled), isFlat).add(unrolled).sub(LONG.mul(0.5));
  const py = mix(coilEdge.sub(cos(roll).mul(coilNow.add(thick))), thick.negate().add(ripple), isFlat);
  const strips = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 2, 90, 1).translate(0.5, 0, 0),
    kit.custom(kit.tone('chalk'), { thin: true, position: vec3(gust.x.add(px.mul(gale)), gust.y.add(py), float(-12.4)) as unknown as Vec3Node }),
    WINDS.length,
  );
  for (let i = 0; i < WINDS.length; i++) strips.setMatrixAt(i, still);
  strips.frustumCulled = false;
  kit.piece('vento', { entrance: 'back', delay: 0.4, loose: 0 }).group.add(strips);

  // ---------------------------------------------------------------- tavolato, guide e ruote
  /** La greca intarsiata: a che distanza corre (y del terreno), mezza altezza, passo delle onde. */
  const INLAY = { y: 0.78, half: 0.2, pitch: 0.62 };
  const apron = kit.ground(FLOOR, 'copper', {
    size: [34, 1.3 - LIP],
    tone: -0.5,
    pattern: (at, base) => {
      // Assi parallele al boccascena; tra una e l'altra le guide in cui scorrono le onde.
      const lane = at.y.div(0.46);
      const board = lane.floor();
      const seam = smoothstep(0.03, 0.06, fract(lane)).mul(0.6).add(0.4);
      const joint = step(0.006, fract(at.x.div(4.6).add(hash(board.add(30)).mul(3)))).mul(0.45).add(0.55);
      const vein = kit.grain(vec2(at.x.mul(0.06), at.y.mul(0.8)) as unknown as Vec2Node).r.sub(0.5).mul(0.3).add(1);
      const shade = hash(board.add(12)).mul(0.3).add(0.85);
      const slot = abs(at.y.add(0.62));
      const rail = float(1).sub(smoothstep(0.035, 0.05, slot));
      const groove = float(1).sub(smoothstep(0.075, 0.09, slot));
      const wood = base.mul(shade).mul(seam).mul(joint).mul(vein);
      // Una greca d'onde intarsiata lungo il ciglio: ogni onda è un disco scuro con un ricciolo chiaro, tra due filetti d'oro.
      const deep = at.y.sub(INLAY.y);
      const cell = vec2(fract(at.x.div(INLAY.pitch)).sub(0.5).mul(INLAY.pitch), deep);
      const eye = length(cell.sub(vec2(0.03, 0.02)));
      const inBand = float(1).sub(step(INLAY.half, abs(deep)));
      const crest = step(deep, sin(at.x.mul(PI * 2).div(INLAY.pitch)).mul(0.07).sub(0.02));
      const curl = step(eye, 0.15).sub(step(eye, 0.105)).mul(step(cell.x.mul(-0.8).add(cell.y), 0.06));
      const inlay = mix(kit.tone('tint1', -0.1), kit.tone('accent', -0.34), max(crest, step(eye, 0.15)));
      const thread = float(1).sub(smoothstep(0.016, 0.026, abs(abs(deep).sub(INLAY.half))));
      const laid = mix(wood, mix(inlay, kit.tone('secondary', -0.12), curl).mul(vein), inBand);
      const strung = mix(laid, kit.tone('tint2', -0.06), thread);
      return mix(mix(strung, kit.tone('rubber'), groove), kit.tone('tint2', -0.1), rail) as unknown as Vec3Node;
    },
  });
  apron.position.z = (1.3 + LIP) / 2;

  const WHEEL = { x: 3.05, y: -2.24, z: -2.15 };
  const wheels = ([-1, 1] as const).map((side) => {
    const piece = kit.piece(side < 0 ? 'ruota-sinistra' : 'ruota-destra', {
      at: [side * WHEEL.x, WHEEL.y, WHEEL.z],
      entrance: 'rise',
      delay: 0.34,
      loose: 1.1,
      apart: [side * 0.5, 0, 0],
      tap: 'Gira la ruota',
    });
    inPit(piece);
    const turnable = piece.moving('giro');
    const spokes = Array.from({ length: 6 }, (_, k): Pt[] => {
      const a = (k / 6) * PI * 2;
      const b = a + PI / 3;
      return [[a + 0.16, 0.13], [a + 0.09, 0.36], [(a + b) / 2, 0.38], [b - 0.09, 0.36], [b - 0.16, 0.13]].map(([t, r]): Pt => [cosine(t!) * r!, sine(t!) * r!]);
    });
    turnable.add(extrude(circlePoints(0.5, 40), 0.12, 0, spokes), 'copper', { tone: -0.08 });
    turnable.add(extrude(circlePoints(0.53, 40), 0.05, 0, [circlePoints(0.45, 40)]), 'tint2', { at: [0, 0, 0.06], tone: 0.14 });
    turnable.add(cylinder(0.12, 0.12, 0.26, 18, 0.02), 'tint2', { rot: FACE_FRONT, tone: 0.16 });
    turnable.add(cylinder(0.035, 0.035, 0.34, 10, 0), 'gunmetal', { at: [0, 0.36, 0.2], rot: FACE_FRONT });
    turnable.add(softLathe([[0, 0], [0.09, 0.02], [0.1, 0.12], [0.06, 0.2], [0, 0.21]], 14), 'signal', { at: [0, 0.36, 0.3], rot: FACE_FRONT });
    return { turnable, hand: side };
  });
  /** La biella: dalla ruota al cartone della prima fila. */
  const ROD = 1.45;
  const rod = kit.piece('biella', { at: [0, WHEEL.y, -1.98], entrance: 'rise', delay: 0.36, loose: 0 });
  rod.add(box(ROD + 0.12, 0.09, 0.05, 0.02), 'tint2', { at: [ROD / 2, 0, 0], tone: 0.12 });
  for (const x of [0, ROD]) rod.add(cylinder(0.075, 0.075, 0.09, 14, 0.01), 'gunmetal', { at: [x, 0, 0], rot: FACE_FRONT });

  // Sul telefono si vede anche la fronte della cassa.
  const front = kit.piece('cassa', { at: [0, FLOOR, 1.3], entrance: 'rise', loose: 0.2 });
  front.add(box(34, 5, 0.2, 0), 'tint1', { at: [0, -2.52, 0], tone: -0.42 });
  for (let x = -7; x <= 7; x++) front.add(box(1.5, 3.6, 0.06, 0.03), 'tint1', { at: [x * 1.72, -2.2, 0.12], tone: -0.26 });
  front.add(box(34, 0.14, 0.34, 0.03), 'tint2', { at: [0, -0.06, 0.02], tone: 0.02 });
  // Il ciglio della fossa e la guida su cui corre la prima fila.
  front.add(box(34, 0.1, 0.07, 0.02), 'tint2', { at: [0, -0.045, LIP - 1.3], tone: -0.12 });
  front.add(box(34, 0.05, 0.1, 0), 'gunmetal', { at: [0, rows[0]!.piece.group.parent!.position.y - 0.3 - FLOOR, -2.56 - 1.3] });
  // Le luci di ribalta: conchiglie viste da dietro, com'erano nei teatri; le ruote restano sempre tra l'una e l'altra.
  // Si accendono insieme all'occhio di bue, quando una medaglia ha la scena tutta per sé.
  const FOOT = 0.944;
  const lobe = (k: number): number => PI * (0.06 + (k / 7) * 0.88);
  const scallop = [
    ...Array.from({ length: 7 }, (_, k) => {
      const [a, b] = [lobe(k), lobe(k + 1)];
      const at = (t: number, r: number): Pt => [cosine(t) * r * 1.12, sine(t) * r];
      return [at(a, 0.17), at(a + (b - a) * 0.3, 0.2), at(a + (b - a) * 0.7, 0.2)];
    }).flat(),
    [cosine(lobe(7)) * 0.17 * 1.12, sine(lobe(7)) * 0.17] as Pt,
    [-0.06, -0.02] as Pt,
    [0.06, -0.02] as Pt,
  ];
  for (let k = 0; k < 14; k++) {
    const x = (k - 6.5) * FOOT;
    cut(front, scallop, 'tint2', { at: [x, 0.02, LIP - 1.3 + 0.06], tone: 0.16, edge: 0.02, glow: 1 });
    for (let m = 1; m < 7; m++) {
      const a = lobe(m);
      const rib = ribbon([[cosine(a) * 0.05, sine(a) * 0.05], [cosine(a) * 0.17, sine(a) * 0.15]], () => 0.006);
      front.add(sheet(rib), 'copper', { at: [x, 0.02, LIP - 1.3 + 0.066], tone: -0.35, outline: 63 });
    }
  }

  // ---------------------------------------------------------------- gabbiani di carta
  const GULLS = 7;
  const wingShape = new THREE.BufferGeometry();
  {
    // Un'ala in due pezzi: radice, gomito, punta. La x dice quanto è lontana dal corpo.
    const wing = [0, 0.13, 0, 0, -0.1, 0, 0.5, -0.02, 0, 0, 0.13, 0, 0.5, -0.02, 0, 0.52, 0.17, 0, 0.52, 0.17, 0, 0.5, -0.02, 0, 1.05, -0.02, 0];
    const both = [...wing, ...wing.map((v, i) => (i % 3 === 0 ? -v : v))];
    both.push(-0.07, 0.05, 0.01, 0.07, 0.05, 0.01, 0, 0.3, 0.01, -0.07, 0.05, 0.01, 0, -0.26, 0.01, 0.07, 0.05, 0.01);
    wingShape.setAttribute('position', new THREE.Float32BufferAttribute(both, 3));
    wingShape.computeVertexNormals();
  }
  const gullSeed = hash(which.add(3));
  const cruise = flow.mul(0.11).add(gullSeed.mul(6.28)).add(float(which).mul(0.9));
  const flap = sin(flow.mul(5.2).add(gullSeed.mul(20))).mul(0.55).add(0.18);
  const span = abs(positionGeometry.x);
  const lift = span.mul(flap).sub(max(span.sub(0.5), 0).mul(flap.mul(1.25).add(0.32)));
  const size = gullSeed.mul(0.3).add(0.62);
  const bank = cos(cruise).mul(0.28);
  const gx = positionGeometry.x.mul(size);
  const gy = positionGeometry.y.add(lift).mul(size);
  const gulls = new THREE.InstancedMesh(
    wingShape,
    kit.custom(mix(kit.tone('chalk'), kit.tone('gunmetal'), step(0.82, varying(span, 'vPunta') as unknown as FloatNode)) as unknown as Vec3Node, {
      thin: true,
      position: vec3(
        sin(cruise).mul(9.4).add(gx.mul(cos(bank))).sub(gy.mul(sin(bank))),
        cos(cruise.mul(2).add(gullSeed.mul(3))).mul(1.1).add(gullSeed.mul(4.6)).add(-0.4).add(gx.mul(sin(bank))).add(gy.mul(cos(bank))),
        cos(cruise).mul(2).sub(9.6),
      ) as unknown as Vec3Node,
    }),
    GULLS,
  );
  for (let i = 0; i < GULLS; i++) gulls.setMatrixAt(i, still);
  gulls.frustumCulled = false;
  kit.piece('gabbiani', { entrance: 'back', delay: 0.45, loose: 0 }).group.add(gulls);

  // ---------------------------------------------------------------- coriandoli d'oro
  /** Secondi dall'inizio della festa, -1 = niente. */
  const party = uniform(-1);
  const BITS = 460;
  const RAIN = 6.4;
  const bit = hash(which.add(17));
  const born = hash(which.add(41)).mul(2.5);
  const age = party.sub(born);
  const depthOf = hash(which.add(71)).mul(4.6).add(1.5).negate();
  const tumble = age.mul(bit.mul(5).add(4)).add(bit.mul(30));
  const isOut = step(0, age).mul(step(0, party));
  // Mai del tutto di taglio: sarebbe solo una riga nera d'inchiostro.
  const slim = positionGeometry.x.mul(abs(cos(tumble)).mul(0.68).add(0.32));
  const high = positionGeometry.y.mul(sin(tumble.mul(0.7)).mul(0.2).add(0.85));
  const heading = bit.mul(PI * 4).add(age.mul(bit.sub(0.5).mul(4)));
  const flake = vec3(slim.mul(cos(heading)).sub(high.mul(sin(heading))), slim.mul(sin(heading)).add(high.mul(cos(heading))), 0);
  const face = mix(kit.tone('tint2'), kit.tone('copper', 0.1), step(0.78, hash(which.add(5))));
  const gold = mix(kit.tone('tint2', 0.45), face, step(0, varying(sin(tumble) as unknown as FloatNode, 'vRovescio')));
  const driftX = hash(which.add(7)).sub(0.5).mul(depthOf.mul(-1.5).add(11)).add(sin(age.mul(2.4).add(bit.mul(9))).mul(0.34));
  const fallen = float(4.9).sub(age.mul(bit.mul(1.1).add(2.2)));
  const confetti = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.17, 0.25),
    // Sullo strato del titolo: il colore esce dalla fascia dipinta e piove anche sul disegno a gesso.
    kit.custom(gold as unknown as Vec3Node, {
      layer: 'locked',
      thin: true,
      position: flake.mul(isOut).add(vec3(driftX, fallen, depthOf)) as unknown as Vec3Node,
    }),
    BITS,
  );
  for (let i = 0; i < BITS; i++) confetti.setMatrixAt(i, still);
  confetti.frustumCulled = false;
  const rain = kit.piece('coriandoli', { entrance: 'none', loose: 0 });
  rain.group.add(confetti);
  rain.group.visible = false;

  // ---------------------------------------------------------------- vita
  /** Da che parte tira il vento, e quanto: dopo un colpo si calma da solo. */
  const wind = new Spring({ stiffness: 20, damping: 3.4 }, 0.35);
  let side = 1;
  /** La rosa dei venti, e l'ultimo scatto contato. */
  const compass = new Spring({ stiffness: 60, damping: 7.5 });
  let notch = 0;
  /** Il sole che si gonfia di contentezza, e il giro in più dei suoi raggi. */
  const pride = new Spring({ stiffness: 30, damping: 5.5 });
  const flare = new Spring({ stiffness: 26, damping: 5 });
  /** La barca che ricade in acqua, la ruota dei pesci, il fascio del faro. */
  const splash = new Spring({ stiffness: 62, damping: 6 });
  const reel = new Spring({ stiffness: 16, damping: 6 });
  const aim = new Spring({ stiffness: 40, damping: 11 }, 0.2);
  /** Fase del mare, in secondi di moto, la stessa ferma sull'ultimo disegno, e spinta delle ruote toccate. */
  let sea = 0;
  let tide = 0;
  let rush = 0;
  /** Quanto è agitato: sale con la manovella, si calma piano. */
  let rough = 1;
  /** Dove si trova la barca sulla sua rotta, e a che punto è la capriola: 0-1, -1 = in acqua. */
  let sail = 1.1;
  let jump = -1;
  const JUMP = 1.05;
  /** L'obiettivo mostrato dall'oggetto, l'isola aperta (-1 = nessuna) e quanto manca prima che si richiuda. */
  let current = 0;
  let openIsle = -1;
  let shutIn = 0;
  /** Secondi prima che una medaglia faccia un giro da sola, per farsi notare. */
  let tease = 6;
  let pointerX = 0;
  /** La prossima medaglia che ricade è quella dell'obiettivo nuovo: lo si deve notare. */
  let isNews = false;
  const { wind: breeze } = materials.uniforms;

  /** Con le animazioni ridotte si salta subito allo stato finale. */
  const go = (spring: Spring, target: number): void => {
    spring.target = target;
    if (reducedMotion) spring.snap(target);
  };
  const celebrate = (): void => {
    if (party.value >= 0) return;
    party.value = 0;
    rain.group.visible = !reducedMotion;
    emit({ type: 'sfx', id: 'bronze_bell', gain: 0.6, rate: 1.2 });
  };
  const shine = (medal: (typeof medals)[number], seconds: number): void => {
    star = medal;
    limelight = seconds;
  };
  /** Un giro da moneta. All'ultimo resta in vista la faccia dipinta: la medaglia è meritata. */
  const whirl = (medal: (typeof medals)[number], isLast: boolean): void => {
    const turns = medal.isEarned || !isLast ? 2 : 1;
    go(medal.spin, medal.spin.target + PI * turns);
    go(medal.lag, medal.spin.target);
    if (!isLast || medal.isEarned) return;
    medal.isEarned = true;
    shine(medal, 2.6);
    // Tutto il teatrino applaude: il sole si gonfia e le file saltano.
    if (!reducedMotion) {
      pride.kick(3.6);
      flare.kick(6);
      for (const row of rows) row.hop.kick(1.9 - row.i * 0.12);
    }
    if (medals.every(({ isEarned }) => isEarned)) celebrate();
  };
  const blank = (medal: (typeof medals)[number]): void => {
    medal.isEarned = false;
    medal.left = 0;
    medal.big = 0;
    medal.spin.snap(0);
    medal.lag.snap(0);
    medal.size.snap(1);
  };
  /** La medaglia torna in soffitta e ricade grigia. */
  const renew = (medal: (typeof medals)[number], wait: number): void => {
    if (reducedMotion) {
      blank(medal);
      medal.fall.snap(1);
      return;
    }
    medal.left = 0;
    medal.fall.target = -0.5;
    medal.refill = wait;
  };
  const toggleIsle = (i: number): void => {
    if (openIsle >= 0) go(isles[openIsle]!.open, 0);
    openIsle = openIsle === i ? -1 : i;
    if (openIsle < 0) return;
    go(isles[i]!.open, 1);
    shutIn = 7;
  };
  /** Una fila riceve la spinta e la passa alle vicine, come un domino; la barca fa la capriola. */
  const push = (from: number): void => {
    if (reducedMotion) {
      sea += 0.7;
      return;
    }
    rows.forEach((row, i) => {
      row.wait = Math.abs(i - from) * 0.075;
      row.force = 0.66 ** Math.abs(i - from);
    });
    reel.target += PI * 2;
    if (jump < 0) jump = 0;
  };

  /** Un'onda lunga: le ruote strattonano le guide e le file si alzano una dopo l'altra, dalla platea al fondo. */
  const heave = (force: number): void => {
    if (reducedMotion) return;
    for (const row of rows) {
      row.wait = row.i * 0.08;
      row.force = force;
    }
  };

  const hang = (dt: number, time: number): void => {
    for (const medal of medals) {
      const { i, kind, piece, coin, fall, swing, spin, lag, size, drop } = medal;
      if (medal.refill >= 0) {
        medal.refill -= dt;
        if (medal.refill < 0) {
          blank(medal);
          fall.value = -0.4;
          fall.target = 1;
          if (isNews) {
            // Cade grande, poi si assesta; il soffitto trema e tutti gli altri nastri ballano.
            size.snap(1.8);
            medal.big = 0.85;
            shine(medal, 2);
            isNews = false;
            for (const other of medals) if (other !== medal) other.swing.kick(other.i % 2 ? 0.62 : -0.62);
            for (const row of rows) row.hop.kick(2.4 - row.i * 0.2);
          }
        }
      }
      if (medal.left > 0) {
        medal.wait -= dt;
        if (medal.wait <= 0) {
          medal.left--;
          medal.wait = CONFIRM;
          whirl(medal, medal.left === 0);
          if (medal.left === 0) emit({ type: 'sfx', id: 'medal_ring', gain: 0.7 });
          else emit({ type: 'sfx', id: 'part_tap', gain: 0.5, rate: 1.36 - medal.left * 0.12 });
        }
      }
      const long = fall.step(dt) * drop;
      // Fermo non è mai del tutto fermo: un respiro ciascuna, sfasato.
      swing.target = wind.value * 0.13 + (reducedMotion ? 0 : sine(time * 0.9 + i * 1.7) * 0.018);
      swing.step(dt);
      const mount = piece.group.parent!;
      const angle = swing.value + mount.rotation.z;
      piece.group.position.set(sine(swing.value) * long, -cosine(swing.value) * long, 0);
      piece.group.rotation.z = swing.value;
      coin.group.rotation.y = spin.step(dt);
      if (medal.big > 0) medal.big -= dt;
      go(size, medal.left > 0 ? 1.42 : medal.big > 0 ? 1.8 : medal.isEarned ? 1.1 : 1);
      const near = size.step(dt);
      coin.group.scale.setScalar(near);
      hooks[i]!.set(mount.position.x, mount.position.y, Math.max(0.01, long - (COIN + 0.1) * near), angle);
      twists[i]!.set(spin.value, lag.step(dt), kind, 0);
      medal.x = mount.position.x + sine(angle) * long;
      medal.y = mount.position.y - cosine(angle) * long;
    }
  };

  /** L'isola aperta: le ante girano sulla piega, il forziere salta su e poi il coperchio e le monete. */
  const unfold = (dt: number): void => {
    let isAnyOpen = false;
    for (const { i, doors, open, piece } of isles) {
      const t = open.step(dt);
      doors[0]!.group.rotation.y = -AJAR - t * 2.3;
      doors[1]!.group.rotation.y = AJAR + t * 2.3;
      piece.group.rotation.z = -wind.value * 0.07;
      if (t > 0.02) isAnyOpen = true;
      if (i !== openIsle && (openIsle >= 0 || t < 0.02)) continue;
      const { x, foot, z, port } = LAND[i]!;
      const out = clamp(t, 0, 1);
      const rock = sine(tide * 1.9 + i * 2);
      const from = level(foot, z);
      chest.group.visible = t > 0.02;
      chest.group.scale.setScalar(AFLOAT.size * Math.max(0.05, 0.25 + t * 0.75));
      chest.group.position.set(
        across(x, z) + (across(port, AFLOAT.z) - across(x, z)) * out,
        from + (level(AFLOAT.y, AFLOAT.z) - from) * t + sine(out * PI) * 1.1 + rock * 0.05 * out,
        z + (AFLOAT.z - z) * out,
      );
      chest.group.rotation.z = (sine(out * PI) * -0.3 + rock * 0.05) * out - wind.value * 0.06;
      lid.group.rotation.x = -clamp(t * 1.5 - 0.5, 0, 1.2) * 1.62;
      loot.group.scale.y = clamp(t * 1.6 - 0.6, 0.02, 1.3) + open.velocity * 0.03;
    }
    if (openIsle >= 0) {
      shutIn -= dt;
      if (shutIn < 0) toggleIsle(openIsle);
    } else if (!isAnyOpen) chest.group.visible = false;
  };

  /** L'occhio di bue: una macchia di luce dove punta il faro. `spot` è il punto cercato, su z = 0 come il puntatore; z = quanto è lontano ciò che illumina. */
  const lamp = { at: [0, 0, WINGS] as [number, number, number], radius: 2, slot: 'accent' as SlotName, tone: 0.86 };
  const spot = { x: 1.2, y: -0.5, z: -8 };
  /** La lanterna del faro, sul piano della sua isola, e quanto quel piano è più lontano di z = 0. */
  const LANTERN = {
    x: across(LAND[0].x, LAND[0].z) - 0.39 * LAND[0].scale,
    y: level(LAND[0].foot, LAND[0].z) + 1.27 * LAND[0].scale,
    deep: (EYE - LAND[0].z) / EYE,
  };
  /** La medaglia che il faro sta illuminando, e per quanti secondi ancora. */
  let star = medals[0]!;
  let limelight = 0;
  const footlights = new Spring({ stiffness: 60, damping: 12 });

  return {
    air: { slot: 'accent', tone: 0.12, from: 17, to: 31, max: 0.42 },
    lamp,
    shadow: 0.9,
    wind: 1,
    update({ dt, time, onTwos, gaze, presence, pointer }) {
      // Tutto segue un solo mare: quello dell'oggetto, che si ferma mentre il programma controlla e corre con la manovella.
      rush *= Math.exp(-dt * 0.9);
      const pace = (game ? game.swell : 1) + rush;
      if (!reducedMotion) sea += dt * pace * 1.25;
      rough += (1 + clamp(pace - 1, 0, 3) * 0.32 - rough) * Math.min(1, dt * 3);
      go(wind, side * 0.35);
      wind.step(dt);
      gale.value = clamp(wind.value * 2.6, -1, 1);
      if (!reducedMotion) breeze.value.x = wind.value * 2.4;

      // La rosa va a scatti, un vento alla volta.
      const beat = Math.floor(sea / 2.1);
      if (beat !== notch) {
        notch = beat;
        go(compass, compass.target - (PI / 16) * side);
      }
      dial.group.rotation.z = compass.step(dt);
      course.value = compass.value;
      sun.group.scale.setScalar(SUN.size * (1 + pride.step(dt)));

      // Le medaglie sentono passare il puntatore.
      const spread = (EYE - WINGS) / EYE;
      const brush = clamp((pointer.x * spread - pointerX) * 9, -5, 5) * presence;
      pointerX = pointer.x * spread;
      if (!reducedMotion) {
        for (const medal of medals) {
          if (Math.abs(pointerX - medal.x) < 0.75 && Math.abs(pointer.y * spread - medal.y) < 0.9) medal.swing.kick(brush * 0.16);
        }
        tease -= dt;
        if (tease < 0) {
          tease = rnd(5, 9);
          const medal = medals[Math.floor(rnd(0, 0.999) * medals.length)]!;
          if (!medal.isEarned && medal.left === 0 && medal.refill < 0) whirl(medal, false);
        }
      }
      hang(dt, time);
      unfold(dt);

      for (const row of rows) {
        if (row.wait >= 0) {
          row.wait -= dt;
          if (row.wait < 0) {
            row.push.kick(row.way * 10 * row.force);
            row.hop.kick(6.2 * row.force);
          }
        }
        row.push.step(dt);
        row.hop.step(dt);
      }
      if (jump >= 0) {
        jump += dt / JUMP;
        if (jump >= 1) {
          jump = -1;
          splash.kick(-3.4);
        }
      }
      splash.step(dt);
      flare.step(dt);
      reel.step(dt);

      if (party.value >= 0) {
        party.value += dt;
        if (party.value > RAIN + 1.2) {
          party.value = -1;
          rain.group.visible = false;
        }
      }

      // Il faro cerca la medaglia appena meritata, poi il puntatore; da solo passeggia sul mare. Dove arriva, fa luce.
      limelight -= dt;
      go(footlights, limelight > 0 ? 0.9 : 0);
      front.setGlow(footlights.step(dt));
      let toward = reducedMotion ? 1.2 : 1.2 + sine(time * 0.29) * 2.1;
      let height = reducedMotion ? -0.5 : sine(time * 0.41) * 0.4 - 0.5;
      if (limelight > 0) {
        toward = star.x / spread;
        height = star.y / spread;
      } else if (presence > 0.35 && !reducedMotion) {
        toward = pointer.x;
        height = pointer.y;
      }
      const ease = reducedMotion ? 1 : 1 - Math.exp(-dt * 6);
      spot.x += (toward - spot.x) * ease;
      spot.y += (height - spot.y) * ease;
      // In basso cade sulle onde vicine, in alto sulla rosa: la grandezza sullo schermo resta quella.
      const depth = limelight > 0 ? WINGS : -2.6 - 14.9 * clamp((0.3 + spot.y / (TALL * EYE)) / 0.28, 0, 1);
      spot.z += (depth - spot.z) * ease;
      const away = EYE - spot.z;
      lamp.at[0] = (spot.x * away) / EYE;
      lamp.at[1] = (spot.y * away) / EYE;
      lamp.at[2] = spot.z;
      lamp.radius = away * 0.24;
      const right = spot.x * LANTERN.deep - LANTERN.x;
      const up = spot.y * LANTERN.deep - LANTERN.y;
      go(aim, Math.atan2(up, right));
      beamReach.value = clamp(Math.sqrt(right * right + up * up) / LAND[0].scale, 0.1, BEAM.long - BEAM.spot);
      if (Math.abs(aim.target - aim.value) > PI) aim.value += PI * 2 * Math.sign(aim.target - aim.value);
      beam.rotation.z = aim.step(dt);
      beamPower.value = clamp(1 - isles[0]!.open.value * 9, 0, 1);

      for (const { i, piece, z } of rows) {
        const mount = piece.group.parent!;
        const { position, rotation } = piece.group;
        drift[i]!.set(mount.position.x + position.x, mount.position.y + position.y, mount.rotation.z + rotation.z, z - 0.3);
      }

      if (!onTwos) return;
      // Tutto ciò che si muove da solo va a dodici disegni al secondo.
      const drawn = reducedMotion ? 0 : time;
      tide = sea;
      for (const { i, piece, reach, way, push: shove, hop } of rows) {
        const a = sea * (1 - i * 0.05) + i * 0.8;
        const { position, rotation } = piece.group;
        position.x = cosine(a) * reach * rough * way + shove.value + wind.value * (0.5 + i * 0.05);
        position.y = sine(a * 1.5 + i) * (0.055 + (rough - 1) * 0.2) + hop.value;
        rotation.z = -wind.value * 0.022 + shove.value * 0.012;
      }
      shoal.group.rotation.z = -sea * 0.62 - reel.value;
      for (const { turnable, hand } of wheels) turnable.group.rotation.z = -sea * hand - PI / 2;
      // La biella va dal perno della ruota al listello: se l'onda scappa, si allunga come un telescopio.
      const first = rows[0]!.piece.group;
      const pinX = cosine(sea) * 0.36 - WHEEL.x;
      const pinY = sine(sea) * 0.36;
      const toX = ROD - WHEEL.x + first.position.x - pinX;
      const toY = first.parent!.position.y - 0.1 + first.position.y - WHEEL.y - pinY;
      rod.group.position.set(pinX, pinY, 0);
      rod.group.rotation.z = Math.atan2(toY, toX);
      rod.group.scale.x = Math.sqrt(toX * toX + toY * toY) / ROD;

      for (const { piece, side: hand, phase, swing } of clouds) {
        go(swing, wind.value * 0.9);
        swing.step(1 / 12);
        piece.group.position.x = swing.value + sine(drawn * 0.35 + phase) * 0.14 - gaze.x * 0.12 * hand;
        piece.group.rotation.z = -swing.velocity * 0.03 + sine(drawn * 0.6 + phase) * 0.02;
      }
      blaze.group.rotation.z = -drawn * 0.09 - flare.value;

      // La barchetta va e viene; ai due capi scende dietro all'onda, si volta e riparte.
      if (!reducedMotion) sail += (1 / 12) * (0.16 + pace * 0.12);
      const at = sine(sail);
      const isAway = cosine(sail) < 0;
      const dive = clamp((Math.abs(at) - 0.955) / 0.045, 0, 1);
      const bob = sine(sea * 1.9 + at * 5) * (1 + (rough - 1) * 2.4);
      const air = Math.max(0, jump);
      boat.group.position.x = at * 3.55 + 0.1;
      boat.group.position.y = bob * 0.05 - dive * 1.05 * (1 - Math.min(1, air * 8)) + Math.max(splash.value, -0.16) + air * (1 - air) * 5.4;
      hull.group.rotation.set(0, isAway ? PI : 0, bob * 0.07 - wind.value * 0.12 - air * air * (3 - 2 * air) * PI * 2);
    },
    onEvent(event) {
      if (event.type === 'rim' && event.power > 1) {
        // Sbloccato: la medaglia appesa resta a colori, il sole si gonfia e il mare riparte di slancio.
        if (!medals[current]!.isEarned) whirl(medals[current]!, true);
        if (reducedMotion) return;
        pride.kick(5);
        flare.kick(9);
        rush = 1.6;
        return;
      }
      if (event.type !== 'sfx') return;
      if (event.id === 'paper_slide' || (event.id === 'dial_click' && event.rate === 1.1)) {
        // Obiettivo cambiato o bit alzato: la sua medaglia ricade dal soffitto, da meritare.
        current = Math.max(0, OBJECTIVES.findIndex(({ motif }) => motif === game?.objective.motif));
        renew(medals[current]!, 0.26);
        isNews = !reducedMotion;
      } else if (event.id === 'part_tap' && event.rate && event.rate > 1) {
        // Una conferma: la luce le arriva addosso e la medaglia fa un giro.
        shine(medals[current]!, 1.2);
        whirl(medals[current]!, false);
      } else if (event.id === 'wood_block') {
        // La manovella dell'oggetto muove anche queste ruote.
        rush = 1.6;
        heave(0.5);
      }
    },
    onImpact(_origin, strength) {
      if (reducedMotion) return;
      for (const { i, swing } of medals) swing.kick((i % 2 ? 1 : -1) * strength * 1.5);
      for (const { i, hop } of rows) hop.kick(strength * (2.6 - i * 0.2));
      splash.kick(strength * 7);
    },
    onTap(name) {
      const i = Number(name.slice(-1));
      if (name.startsWith('medaglia')) {
        const medal = medals[i]!;
        if (medal.refill >= 0 || medal.left > 0) return;
        if (!reducedMotion) medal.swing.kick(medal.x > 0 ? -0.55 : 0.55);
        if (medal.isEarned || reducedMotion) {
          whirl(medal, true);
          emit({ type: 'sfx', id: 'medal_ring', gain: 0.5, rate: 1.15 });
        } else {
          medal.left = 3;
          medal.wait = 0;
          shine(medal, 3);
        }
      } else if (name.startsWith('isola')) {
        toggleIsle(i);
        emit({ type: 'sfx', id: openIsle < 0 ? 'explode_close' : 'lantern_door', gain: 0.5, rate: 1.2 });
      } else if (name === 'rosa') {
        side = -side;
        if (!reducedMotion) wind.kick(side * 11);
        go(compass, compass.target - side * PI * 0.75);
        emit({ type: 'sfx', id: 'wind_gust', gain: 0.7 });
      } else if (name.startsWith('ruota')) {
        // Con le animazioni ridotte il mare passa subito alla posa seguente.
        if (reducedMotion) sea += 1.4;
        else rush = 4.5;
        heave(0.62);
        emit({ type: 'sfx', id: 'wood_block', gain: 0.6 });
      } else {
        // Onde, barca o pesci: è sempre il mare che riceve la spinta.
        push(name.startsWith('onde') ? i : 1);
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.6 });
      }
    },
    onEnter() {
      party.value = -1;
      isNews = false;
      limelight = 0;
      rain.group.visible = false;
      openIsle = -1;
      chest.group.visible = false;
      for (const { open } of isles) open.snap(0);
      medals.forEach((medal, i) => {
        medal.fall.snap(-0.5);
        medal.swing.snap(0);
        renew(medal, 0.3 + i * 0.07);
      });
      hang(0, 0);
    },
    dispose() {
      for (const mesh of [ribbons, strips, gulls, confetti]) mesh.dispose();
    },
  };
}
