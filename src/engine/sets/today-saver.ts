import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  abs, attribute, float, floor, fract, hash, instanceIndex, int, length, max, mix, mod, positionLocal,
  smoothstep, step, texture, uniform, uniformArray, uv, varying, vec2, vec3,
} from 'three/tsl';
import { box, chamferRect, circlePoints, cylinder, extrude, FACE_FRONT, softLathe, torus, tube } from '../artifacts/kit';
import { type FloatNode, type Vec2Node, type Vec3Node, type Vec4Node, writeCelAttribute } from '../celPipeline';
import type { SlotName } from '../palette';
import { clamp, random, type SetKit, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * TODAY SAVER, "La stamperia dei livelli": dodici pellicole giganti appese a un binario, ognuna con una figura sola.
 * Viste di fronte combaciano e sono una giornata intera; appena ci si sporge si separano e la giornata si smonta.
 * Intorno, la stamperia: fogli che arrivano dai tubi, corrono sui nastri, e un muro di cassetti alto fino al soffitto.
 */

type Vec3 = readonly [number, number, number];
type Pt = readonly [number, number];

const { cos, sin, PI } = Math;
const TAU = PI * 2;
const FLOOR = -2.2;
/** Distanza della camera a riposo e tangente di mezzo campo visivo. */
const EYE = 7.1;
const HALF = Math.tan((19 * PI) / 180);
/** Mezza altezza di schermo alla quota z: le misure del disegno sono in questa unità, x da -1,78 a 1,78 e y da -1 a 1. */
const reach = (z: number): number => (EYE - z) * HALF;

// ------------------------------------------------------------------ le dodici pellicole
const COUNT = 12;
/** Piano su cui la pila è disegnata a grandezza vera, passo tra i fogli, e quanto può venire avanti un foglio senza bucare il titolo. */
const REF = -8.1;
const GAP = 0.2;
const NEAR = -5.7;
const UNIT = reach(REF);
/** Il foglio, in unità del disegno: tre per due. */
const FILM = { left: -0.98, right: 0.98, bottom: -0.5, top: 0.84 };
/** I due tubi di vetro che fanno da montanti al binario. */
const POST = 1.05;
/** Dove batte il timbro della sorpresa. */
const STAMP: Pt = [0.74, -0.3];
const MIDDLE = (COUNT - 1) / 2;
const SUN: Pt = [0.7, -0.115];
/** I cartellini numerati stanno in fila lungo il binario: la fascia dipinta sopra il titolo è larga così. */
const tagX = (i: number): number => -0.63 + i * 0.118;
const TAG_Y = 0.905;

// ------------------------------------------------------------------ i nastri davanti
const BELT = { z: -3.72, y: -2, tilt: 0.8, deep: 0.46, radius: 0.1, long: 17 };
/** I rulli d'inchiostro: il primo mette a registro i fogli che arrivano da sinistra. */
const INKER = { y: -1.655, z: -3.6, r: 0.265, at: [-2.72, 4.75] };
/** L'onda di capriole sul nastro: ritardo per unità di strada, tempo in aria, durata di tutto. */
const ROLL = { lag: 0.09, air: 0.7, last: 1.7 };
/** Il tappetino: comincia sotto il nastro e viene verso di noi, fin dietro la camera del telefono. */
const MAT = { z: 8.15, deep: 23 };

/** Cifre da numeratore tipografico su una griglia 3x5: x, y, larghezza, altezza. */
const DIGITS: Readonly<Record<string, readonly (readonly [number, number, number, number])[]>> = {
  0: [[0, 0, 1, 5], [2, 0, 1, 5], [1, 0, 1, 1], [1, 4, 1, 1]],
  1: [[1, 1, 1, 4], [0, 3, 1, 1], [0, 0, 3, 1]],
  2: [[0, 4, 3, 1], [2, 2, 1, 2], [0, 2, 2, 1], [0, 0, 1, 2], [1, 0, 2, 1]],
  3: [[0, 4, 3, 1], [2, 0, 1, 4], [0, 2, 2, 1], [0, 0, 2, 1]],
  4: [[0, 2, 1, 3], [2, 0, 1, 5], [1, 2, 1, 1]],
  5: [[0, 4, 3, 1], [0, 2, 1, 2], [1, 2, 2, 1], [2, 0, 1, 2], [0, 0, 2, 1]],
  6: [[0, 0, 1, 5], [1, 4, 2, 1], [1, 2, 2, 1], [2, 0, 1, 2], [1, 0, 1, 1]],
  7: [[0, 4, 3, 1], [2, 0, 1, 4]],
  8: [[0, 0, 1, 5], [2, 0, 1, 5], [1, 0, 1, 1], [1, 2, 1, 1], [1, 4, 1, 1]],
  9: [[2, 0, 1, 5], [0, 4, 2, 1], [0, 2, 1, 2], [1, 2, 1, 1], [0, 0, 2, 1]],
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (t: number): number => t * t * (3 - 2 * t);

// ------------------------------------------------------------------ forbici

/** Linea morbida per i punti dati. */
function curve(points: readonly Pt[], steps: number, closed = false): Pt[] {
  const line = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), closed);
  const out = line.getPoints(steps).map((p): Pt => [p.x, p.y]);
  if (closed) out.pop();
  return out;
}

/** Un crinale chiuso in basso. */
function ridge(points: readonly Pt[], base: number, steps = 44): Pt[] {
  const line = curve(points, steps);
  return [...line, [line.at(-1)![0], base], [line[0]![0], base]];
}

/** Il contorno di più cerchi uniti, visto dal centro: chiome e nuvole senza linee dentro. */
function clump(lobes: readonly (readonly [number, number, number])[], [cx, cy]: Pt = [0, 0], steps = 60): Pt[] {
  return Array.from({ length: steps }, (_, i): Pt => {
    const a = (i / steps) * TAU;
    let far = 0;
    for (const [x, y, r] of lobes) {
      const d = Math.hypot(x, y);
      const off = a - Math.atan2(y, x);
      const side = d * sin(off);
      if (Math.abs(side) < r) far = Math.max(far, d * cos(off) + Math.sqrt(r * r - side * side));
    }
    return [cx + cos(a) * far, cy + sin(a) * far];
  });
}

/** Nuvola col fondo piatto. */
function cloud([cx, cy]: Pt, lobes: readonly (readonly [number, number, number])[], steps = 54): Pt[] {
  const from = Math.min(...lobes.map(([x, , r]) => x - r));
  const to = Math.max(...lobes.map(([x, , r]) => x + r));
  const top = Array.from({ length: steps + 1 }, (_, i): Pt => {
    const x = from + ((to - from) * i) / steps;
    let y = 0;
    for (const [lx, ly, r] of lobes) if (Math.abs(x - lx) < r) y = Math.max(y, ly + Math.sqrt(r * r - (x - lx) ** 2));
    return [cx + x, cy + y];
  });
  return [...top, [cx + to, cy - 0.004], [cx + from, cy - 0.004]];
}

/** Striscia sottile lungo una linea: fili, orli, solchi. */
function strip(points: readonly Pt[], width: number | ((t: number) => number)): Pt[] {
  const left: Pt[] = [];
  const right: Pt[] = [];
  points.forEach(([x, y], i) => {
    const [ax, ay] = points[Math.max(0, i - 1)]!;
    const [bx, by] = points[Math.min(points.length - 1, i + 1)]!;
    const long = Math.hypot(bx - ax, by - ay) || 1;
    const half = (typeof width === 'number' ? width : width(i / (points.length - 1))) / 2;
    left.push([x - ((by - ay) / long) * half, y + ((bx - ax) / long) * half]);
    right.push([x + ((by - ay) / long) * half, y - ((bx - ax) / long) * half]);
  });
  return [...left, ...right.reverse()];
}

const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const star = (count: number, inner: number, outer: (i: number) => number, wide: number): Pt[][] =>
  Array.from({ length: count }, (_, i) => {
    const a = (i / count) * TAU;
    const tip = outer(i);
    return [[cos(a - wide) * inner, sin(a - wide) * inner], [cos(a + wide) * inner, sin(a + wide) * inner], [cos(a) * tip, sin(a) * tip]] as Pt[];
  });

interface Cut {
  tone?: number;
  /** Quanto sta sopra il foglio, in unità del disegno. */
  up?: number;
  deep?: number;
  bevel?: number;
  outline?: number;
  glow?: number;
  sway?: SetPlacement['sway'];
}

/** Le facce rivolte a noi guardano un po' verso la luce: la carta resta pulita invece di finire a metà ombra. */
function sunlit(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) if (normal.getZ(i) > 0.95) normal.setXYZ(i, -0.13, 0.13, 0.983);
  return geometry;
}

/** Tutte le normali verso la luce: spaghi e bordini sono linee di colore, non solidi da ombreggiare. */
function lineLit(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -0.45, 0.55, 0.7);
  return geometry;
}

/** Ritaglia una sagoma e la incolla su un pezzo. */
function cut(target: SetPiece, points: readonly Pt[], slot: SlotName, { tone = 0, up = 0, deep = 0.009, bevel = 0.0022, ...rest }: Cut = {}): void {
  target.add(sunlit(extrude(points, deep, bevel)), slot, { at: [0, 0, up + deep / 2], tone, ...rest });
}

/** Un numero a caratteri mobili, centrato. */
function digits(target: SetPiece, value: number, [x, y]: Pt, height: number, slot: SlotName, up: number, outline: number): void {
  const text = String(value);
  const cell = height / 5;
  const wide = text.length * 4 - 1;
  [...text].forEach((digit, i) => {
    for (const [dx, dy, w, h] of DIGITS[digit]!) {
      const at: Vec3 = [x + (dx + w / 2 + i * 4 - wide / 2) * cell, y + (dy + h / 2 - 2.5) * cell, up];
      target.add(sunlit(new THREE.BoxGeometry(w * cell, h * cell, 0.006)), slot, { at, outline });
    }
  });
}

// ------------------------------------------------------------------ le figure stampate sui fogli piccoli

/** Tavola 4x6 di figurine: rosso, verde e blu sono i tre inchiostri della stamperia (arancio, menta, petrolio). */
const ATLAS = { columns: 4, rows: 6, size: 512 };
const PRINT = 12;

function paintAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ATLAS.size;
  const ctx = canvas.getContext('2d')!;
  const w = ATLAS.size / ATLAS.columns;
  const h = ATLAS.size / ATLAS.rows;
  const [orange, mint, petrol] = ['#f00', '#0f0', '#00f'];
  const shape = (color: string, points: readonly Pt[]): void => {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x * w, (1 - y) * h);
    ctx.fill();
  };
  const disc = (color: string, x: number, y: number, r: number): void => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x * w, (1 - y) * h, r * h, 0, TAU);
    ctx.fill();
  };
  const sun = (x = 0.5, y = 0.5, r = 0.2): void => {
    for (const ray of star(12, r * 1.2, () => r * 1.75, 0.13)) shape(orange, ray.map(([a, b]) => [x + (a * h) / w, y + b]));
    disc(orange, x, y, r);
  };
  const peaks = (): void => {
    shape(petrol, [[0.05, 0.12], [0.36, 0.85], [0.6, 0.36], [0.72, 0.6], [0.95, 0.12]]);
    shape('#000', [[0.29, 0.68], [0.36, 0.85], [0.44, 0.68], [0.39, 0.72], [0.35, 0.66]]);
  };
  const puff = (x = 0.5, y = 0.4, k = 1): void => {
    for (const [dx, dy, r] of [[-0.2, 0, 0.15], [0, 0.1, 0.25], [0.2, 0, 0.17]] as const) disc(mint, x + dx * k, y + dy * k, r * k);
  };
  const hill = (top = 0.5): void => shape(mint, [...curve([[0, top - 0.1], [0.3, top], [0.65, top - 0.16], [1, top - 0.08]], 14), [1, 0.06], [0, 0.06]]);
  const mill = (x = 0.5, k = 1): void => {
    shape(petrol, [[x - 0.09 * k, 0.12], [x + 0.09 * k, 0.12], [x + 0.055 * k, 0.12 + 0.46 * k], [x - 0.055 * k, 0.12 + 0.46 * k]]);
    for (let i = 0; i < 4; i++) {
      const a = 0.5 + (i * PI) / 2;
      const [cx, cy] = [x, 0.12 + 0.46 * k];
      shape(orange, rect(-0.04, 0.04, 0.04, 0.36).map(([u, v]): Pt => [cx + ((u * cos(a) - v * sin(a)) * k * h) / w, cy + (u * sin(a) + v * cos(a)) * k]));
    }
  };
  const house = (x = 0.5, y = 0.14, k = 1): void => {
    shape(mint, [[x - 0.15 * k, y], [x + 0.15 * k, y], [x + 0.15 * k, y + 0.34 * k], [x - 0.15 * k, y + 0.34 * k]]);
    shape(orange, [[x - 0.21 * k, y + 0.32 * k], [x + 0.21 * k, y + 0.32 * k], [x, y + 0.7 * k]]);
    shape(petrol, [[x - 0.035 * k, y], [x + 0.045 * k, y], [x + 0.045 * k, y + 0.2 * k], [x - 0.035 * k, y + 0.2 * k]]);
  };
  const smoke = (): void => [[0.4, 0.2, 0.08], [0.46, 0.38, 0.11], [0.42, 0.58, 0.13], [0.54, 0.78, 0.15]].forEach(([x, y, r]) => disc(mint, x!, y!, r!));
  const tree = (x = 0.5, k = 1): void => {
    shape(petrol, [[x - 0.03 * k, 0.1], [x + 0.03 * k, 0.1], [x + 0.02 * k, 0.45], [x - 0.02 * k, 0.45]]);
    disc(mint, x, 0.1 + 0.52 * k, 0.29 * k);
    for (const [dx, dy] of [[-0.08, 0.5], [0.07, 0.6], [0.02, 0.4]] as const) disc(orange, x + dx * k, 0.1 + dy * k, 0.05 * k);
  };
  const child = (): void => {
    shape(petrol, rect(0.45, 0.1, 0.49, 0.34));
    shape(petrol, rect(0.52, 0.1, 0.56, 0.34));
    shape(orange, [[0.42, 0.32], [0.59, 0.32], [0.55, 0.64], [0.46, 0.64]]);
    shape(orange, [[0.53, 0.6], [0.68, 0.82], [0.65, 0.86], [0.5, 0.64]]);
    disc(petrol, 0.505, 0.75, 0.1);
  };
  const kite = (x = 0.5, y = 0.62, k = 1): void => {
    shape(orange, [[x, y + 0.26 * k], [x + 0.14 * k, y], [x, y - 0.26 * k], [x - 0.14 * k, y]]);
    shape(petrol, [[x, y + 0.26 * k], [x + 0.14 * k, y], [x, y]]);
    shape(petrol, [[x, y - 0.26 * k], [x - 0.14 * k, y], [x, y]]);
    shape(petrol, strip(curve([[x, y - 0.26 * k], [x + 0.05 * k, y - 0.38 * k], [x - 0.02 * k, y - 0.55 * k]], 8), 0.015));
  };
  const bird = (): void => {
    shape(petrol, curve([[0.2, 0.42], [0.42, 0.32], [0.62, 0.4], [0.74, 0.6], [0.6, 0.56], [0.4, 0.54]], 24, true));
    shape(mint, [[0.36, 0.5], [0.58, 0.5], [0.42, 0.86]]);
    shape(orange, [[0.72, 0.62], [0.88, 0.56], [0.71, 0.53]]);
  };
  const all = (): void => {
    sun(0.78, 0.46, 0.15);
    shape(petrol, [[0, 0.3], [0.22, 0.72], [0.36, 0.45], [0.46, 0.6], [0.62, 0.3]]);
    puff(0.5, 0.78, 0.5);
    hill(0.4);
    house(0.2, 0.32, 0.55);
    tree(0.86, 0.6);
    kite(0.42, 0.84, 0.4);
  };
  const plates = [() => sun(), peaks, () => puff(), () => hill(), () => mill(), () => hill(0.75), () => house(), smoke, () => tree(), child, () => kite(), bird, all];
  plates.forEach((draw, i) => {
    ctx.save();
    ctx.translate((i % ATLAS.columns) * w, Math.floor(i / ATLAS.columns) * h);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.fillStyle = '#000';
    ctx.fill();
    // Dentro la cornice del foglio resta un margine bianco, come in una prova di stampa.
    ctx.translate(w * 0.08, h * 0.09);
    ctx.scale(0.84, 0.82);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    draw();
    ctx.restore();
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.NoColorSpace;
  map.anisotropy = 4;
  return map;
}

// ------------------------------------------------------------------ officina

/** Un nastro chiuso ad anello, con la corsa scritta nei vertici: lo shader ci fa scorrere le nervature. */
function loop(long: number, radius: number, deep: number, way = 1): THREE.BufferGeometry {
  const half = long / 2;
  const arc = 7;
  const end = (side: number): Pt[] => Array.from({ length: arc + 1 }, (_, i): Pt => [side * (half + sin((i / arc) * PI) * radius), side * cos((i / arc) * PI) * radius]);
  const geometry = extrude([...end(1), ...end(-1)], deep, 0);
  const at = geometry.getAttribute('position');
  const run = new Float32Array(at.count);
  for (let i = 0; i < at.count; i++) run[i] = (at.getY(i) >= 0 ? at.getX(i) : -at.getX(i)) * way;
  geometry.setAttribute('aRun', new THREE.BufferAttribute(run, 1));
  geometry.deleteAttribute('uv');
  return geometry;
}

/** Fonde solidi dipinti in una geometria sola, per le mesh ripetute. */
function forge(kit: SetKit, parts: readonly (readonly [THREE.BufferGeometry, SlotName, SetPlacement?])[]): THREE.BufferGeometry {
  const matrix = new THREE.Matrix4();
  const solids = parts.map(([geometry, slot, place = {}]) => {
    const { at = [0, 0, 0], rot = [0, 0, 0], scale = 1, tone = 0, glow = 0, outline } = place;
    const size = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale);
    geometry.applyMatrix4(matrix.compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), size));
    writeCelAttribute(geometry, slot, outline ?? kit.nextSeed(), glow, tone);
    const solid = geometry.index ? geometry.toNonIndexed() : geometry;
    if (solid !== geometry) geometry.dispose();
    solid.deleteAttribute('uv');
    return solid;
  });
  const merged = mergeGeometries(solids, false);
  for (const solid of solids) solid.dispose();
  return merged;
}

/** Un disco con le razze, raggio 1 e spessore 1: pulegge e rulli dei nastri. */
const wheel = (kit: SetKit): THREE.BufferGeometry => forge(kit, [
  [new THREE.CylinderGeometry(1, 1, 1, 16), 'steel', { rot: FACE_FRONT, tone: -0.12 }],
  [new THREE.CircleGeometry(0.74, 14), 'secondary', { at: [0, 0, 0.52] }],
  ...[0, 1, 2].map((i) => [new THREE.PlaneGeometry(0.24, 1.4), 'steel', { at: [0, 0, 0.54 + i * 0.01], rot: [0, 0, (i * PI) / 3], outline: 8 }] as const),
  [new THREE.CircleGeometry(0.26, 10), 'tint3', { at: [0, 0, 0.6] }],
]);

/** Il rullo d'inchiostro, con la manovella. */
const inker = (kit: SetKit): THREE.BufferGeometry => forge(kit, [
  [cylinder(1, 1, 0.34, 36, 0.05), 'tint3', { rot: FACE_FRONT, tone: 0.02 }],
  [new THREE.CylinderGeometry(0.78, 0.78, 0.38, 32), 'secondary', { rot: FACE_FRONT, tone: 0.14 }],
  ...circlePoints(0.5, 5).map(([x, y]) => [new THREE.CylinderGeometry(0.15, 0.15, 0.4, 14), 'tint2', { at: [x!, y!, 0], rot: FACE_FRONT, tone: -0.12 }] as const),
  [new THREE.CylinderGeometry(0.2, 0.2, 0.5, 16), 'steel', { rot: FACE_FRONT }],
  [box(0.16, 0.86, 0.06, 0.02), 'steel', { at: [0, 0.34, 0.27], tone: -0.1 }],
  [cylinder(0.13, 0.13, 0.26, 14, 0.03), 'accent', { at: [0, 0.72, 0.4], rot: FACE_FRONT, tone: -0.1 }],
]);

/** Un cassetto con la sua carta dentro. */
const tray = (kit: SetKit, w: number, h: number): THREE.BufferGeometry => forge(kit, [
  [box(w, h, 0.07, 0.02), 'accent', { at: [0, 0, 0.56], tone: -0.14 }],
  [box(0.44, h * 0.46, 0.02, 0), 'tint2', { at: [0, 0.01, 0.6], tone: -0.04 }],
  [box(0.26, 0.03, 0.02, 0), 'secondary', { at: [0, 0.02, 0.612] }],
  ...[-0.33, 0.33].map((x) => [cylinder(0.12, 0.12, 0.06, 16, 0.02), 'tint3', { at: [x * w, 0, 0.61], rot: FACE_FRONT, scale: [1.2, 1, 0.55], tone: -0.06 }] as const),
  ...[-1, 1].map((side) => [new THREE.BoxGeometry(0.04, h * 0.8, 1.04), 'accent', { at: [side * (w / 2 - 0.05), -0.02, 0.03], tone: -0.34 }] as const),
  [new THREE.BoxGeometry(w - 0.1, 0.03, 1.04), 'accent', { at: [0, -h * 0.38, 0.03], tone: -0.4 }],
  [new THREE.BoxGeometry(w - 0.24, h * 0.5, 0.9), 'tint2', { at: [0, -0.02, 0.05], tone: -0.06 }],
]);

/** Un tratto di tubo: i punti del percorso, fitti solo nelle curve, e i giunti dove va un anello. */
interface Route {
  path: THREE.Vector3[];
  joints: { at: THREE.Vector3; turn: number }[];
}

/** Tubo a gomiti: segmenti dritti raccordati da curve strette, come la posta pneumatica. */
function bend(points: readonly Vec3[], radius: number): Route {
  const corners = points.map((p) => new THREE.Vector3(...p));
  const path = [corners[0]!];
  const joints: Route['joints'] = [];
  const straight = (a: THREE.Vector3, b: THREE.Vector3): void => {
    const parts = Math.max(1, Math.round(a.distanceTo(b) / 1.9));
    for (let k = 0; k <= parts; k++) joints.push({ at: a.clone().lerp(b, k / parts), turn: Math.atan2(b.y - a.y, b.x - a.x) });
  };
  for (let i = 1; i < corners.length - 1; i++) {
    const [a, p, b] = [corners[i - 1]!, corners[i]!, corners[i + 1]!];
    const r = Math.min(radius, a.distanceTo(p) / 2, b.distanceTo(p) / 2);
    const [from, to] = [a, b].map((side) => p.clone().add(side.clone().sub(p).setLength(r))) as [THREE.Vector3, THREE.Vector3];
    straight(path.at(-1)!, from);
    path.push(...new THREE.QuadraticBezierCurve3(from, p, to).getPoints(9));
  }
  straight(path.at(-1)!, corners.at(-1)!);
  path.push(corners.at(-1)!);
  return { path, joints };
}

/** Il giro della morte: entra scendendo da destra, gira in senso orario ed esce un po' più avanti di dove è entrato. */
function whirl([x, y, z]: Vec3, radius: number, forward: number): THREE.Vector3[] {
  return Array.from({ length: 33 }, (_, i) => {
    const a = (-i / 32) * TAU;
    return new THREE.Vector3(x - radius + cos(a) * radius, y + sin(a) * radius, z + forward * (i / 32));
  });
}

/** Perpendicolare al percorso nel suo piano: scendendo punta a destra. */
function across(path: readonly THREE.Vector3[], i: number): Pt {
  const [a, b] = [path[Math.max(0, i - 1)]!, path[Math.min(path.length - 1, i + 1)]!];
  const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return [-(b.y - a.y) / long, (b.x - a.x) / long];
}

/** La metà di dietro di un tubo, concava verso di noi: il vetro davanti è solo il suo riflesso. */
function gutter(path: readonly THREE.Vector3[], r: number, sides = 8): THREE.BufferGeometry {
  const at: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  path.forEach((p, i) => {
    const [nx, ny] = across(path, i);
    for (let k = 0; k <= sides; k++) {
      const [c, d] = [cos((k / sides) * PI), sin((k / sides) * PI)];
      at.push(p.x + nx * c * r, p.y + ny * c * r, p.z - d * r);
      normal.push(-nx * c, -ny * c, d);
      if (i > 0 && k > 0) {
        const last = i * (sides + 1) + k;
        const above = last - sides - 1;
        index.push(above - 1, above, last - 1, above, last, last - 1);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return geometry.setIndex(index);
}

/** Il percorso a passi uguali (x, y, z, verso di marcia): i fogli ci corrono senza ricalcolarlo. */
const TRACK = 72;
function track(path: readonly THREE.Vector3[]): { steps: Float32Array; long: number } {
  const marks = [0];
  for (let i = 1; i < path.length; i++) marks.push(marks[i - 1]! + path[i]!.distanceTo(path[i - 1]!));
  const long = marks.at(-1)!;
  const steps = new Float32Array((TRACK + 1) * 4);
  let k = 0;
  let before = -PI / 2;
  for (let i = 0; i <= TRACK; i++) {
    const run = (i / TRACK) * long;
    while (k < path.length - 2 && marks[k + 1]! < run) k++;
    const [a, b] = [path[k]!, path[k + 1]!];
    const t = clamp((run - marks[k]!) / (marks[k + 1]! - marks[k]! || 1), 0, 1);
    let turn = Math.atan2(b.y - a.y, b.x - a.x);
    while (turn - before > PI) turn -= TAU;
    while (before - turn > PI) turn += TAU;
    before = turn;
    steps.set([lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t), turn], i * 4);
  }
  return { steps, long };
}

/** Uno stampatore: maglia a righe, grembiule macchiato, baffi e cappello di giornale. Alto circa 1; torna la testa. */
function pressman(man: SetPiece, shirt: SlotName, sits: boolean): SetPiece {
  const hip = sits ? 0 : 0.27;
  for (const side of [-1, 1]) {
    if (sits) {
      man.add(cylinder(0.062, 0.055, 0.26, 10, 0.02), 'secondary', { at: [side * 0.1, 0.07, 0.2], rot: [PI / 2 - 0.1, 0, 0], tone: 0.12 });
      man.add(cylinder(0.055, 0.05, 0.22, 10, 0.02), 'secondary', { at: [side * 0.1, -0.05, 0.33], tone: 0.12 });
      man.add(new THREE.SphereGeometry(0.07, 10, 8), 'rubber', { at: [side * 0.11, -0.16, 0.37], scale: [1, 0.65, 1.5] });
    } else {
      man.add(cylinder(0.055, 0.06, 0.3, 10, 0.02), 'secondary', { at: [side * 0.09, 0.15, 0], tone: 0.12 });
      man.add(new THREE.SphereGeometry(0.07, 10, 8), 'rubber', { at: [side * 0.1, 0.04, 0.05], scale: [1, 0.65, 1.5] });
    }
  }
  const belly: Pt[] = [[0, 0], [0.19, 0.01], [0.235, 0.1], [0.215, 0.24], [0.14, 0.38], [0, 0.42]];
  man.add(softLathe(belly, 18), shirt, { at: [0, hip, 0], scale: [1, 1, 0.84] });
  for (const [y, r] of [[0.16, 0.237], [0.27, 0.205]] as const) {
    man.add(cylinder(r, r + 0.008, 0.045, 18, 0), 'chalk', { at: [0, hip + y, 0], scale: [1, 1, 0.84], tone: 0.2 });
  }
  const apron = [[0.2, 0.005], [0.247, 0.1], [0.228, 0.24]].map(([r, y]) => new THREE.Vector2(r, y));
  man.add(new THREE.LatheGeometry(apron, 10, -0.95, 1.9), 'tint2', { at: [0, hip, 0.004], scale: [1, 1, 0.86], tone: 0.2 });
  man.add(cylinder(0.035, 0.035, 0.012, 9, 0), 'tint3', { at: [0.08, hip + 0.12, 0.2], rot: [PI / 2, 0, -0.3] });
  for (const side of [-1, 1]) {
    const hand: Vec3 = sits ? [side * 0.17, hip + 0.1, 0.27] : side < 0 ? [-0.34, hip + 0.17, 0.12] : [0.3, hip + 0.52, 0.1];
    man.add(tube([[side * 0.16, hip + 0.31, 0], [side * 0.27, hip + (side > 0 && !sits ? 0.36 : 0.18), 0.05], hand], 0.05, 10, 7), shirt);
    man.add(new THREE.SphereGeometry(0.06, 10, 8), 'cream', { at: hand, tone: -0.08 });
  }
  const head = man.moving('testa', [0, hip + 0.44, 0]);
  const [skin, whiskers] = [42, 43];
  head.add(new THREE.SphereGeometry(0.165, 18, 14), 'cream', { at: [0, 0.11, 0], scale: [1, 0.96, 0.96], tone: 0.24, outline: skin });
  head.add(new THREE.SphereGeometry(0.056, 12, 10), 'tint3', { at: [0, 0.1, 0.172], tone: 0.12 });
  for (const side of [-1, 1]) {
    head.add(new THREE.SphereGeometry(0.056, 12, 8), 'rubber', { at: [side * 0.066, 0.042, 0.15], rot: [0, 0, side * -0.4], scale: [1.5, 0.58, 0.5], outline: whiskers });
    head.add(new THREE.SphereGeometry(0.02, 8, 6), 'rubber', { at: [side * 0.062, 0.15, 0.148], outline: skin });
    head.add(new THREE.SphereGeometry(0.04, 8, 6), 'cream', { at: [side * 0.166, 0.1, 0], tone: 0.1 });
  }
  // Il cappello di giornale, con le sue righe di piombo.
  const news = 41;
  const tilt: Vec3 = [-0.08, 0, 0.05];
  const hat = extrude([[-0.27, 0], [0.27, 0], [0.17, 0.095], [0, 0.3], [-0.17, 0.095]], 0.2, 0.01);
  head.add(sunlit(hat), 'chalk', { at: [0, 0.182, 0], rot: tilt, tone: 0.3, outline: news });
  for (const [y, w] of [[0.035, 0.34], [0.068, 0.26], [0.13, 0.12]] as const) {
    head.add(new THREE.BoxGeometry(w, 0.014, 0.008), 'secondary', { at: [0, 0.182 + y, 0.105], rot: tilt, tone: 0.2, outline: news });
  }
  return head;
}

interface Flyer {
  age: number;
  life: number;
  from: THREE.Vector3;
  speed: THREE.Vector3;
  spin: number;
  size: number;
  /** Torna da dove è partito: i fogli del pacco. */
  returns: boolean;
}

export function create({ kit, emit, rig, materials, reducedMotion }: SetContext): HubSet {
  const rnd = random(12);
  const u = materials.uniforms;

  // ---------------------------------------------------------------- fondo: il muro dei cassetti
  const backdrop = kit.sky({ stops: [{ at: -1, slot: 'accent', tone: -0.62 }, { at: 0.2, slot: 'accent', tone: -0.45 }], rough: 0.1, soft: 0.2 });
  /** La camera vera, letta mentre disegna: serve l'altezza da cui guarda e quanto è stretto lo schermo. */
  const eye = { y: 0, aspect: 16 / 9 };
  backdrop.onBeforeRender = (_renderer, _scene, camera) => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    eye.y = camera.position.y;
    eye.aspect = camera.aspect;
  };
  const wall = kit.piece('cassettiere', { at: [0, 0, -18.6], entrance: 'back', loose: 0.1, apart: [0, 0, -0.8] });
  wall.mesh(new THREE.PlaneGeometry(92, 46), drawerWall(kit)).frustumCulled = false;

  // ---------------------------------------------------------------- riflessi e ombre: due sole mesh che seguono i fogli
  /** Posizione, quota e scala di ogni foglio; l'ultima voce è il palco fermo. Le leggono gli shader di ombre e riflessi. */
  const pose = Array.from({ length: COUNT + 1 }, () => new THREE.Vector4(0, 0, REF, 1));
  pose[COUNT]!.set(0, 0, 0, 1);
  const squeeze = Array.from({ length: COUNT + 1 }, () => 1);
  const shadows: THREE.BufferGeometry[] = [];
  const glints: THREE.BufferGeometry[] = [];
  const flat = (points: readonly Pt[], sheet: number, alpha: number, z = 0): THREE.BufferGeometry => {
    const geometry = new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))));
    const count = geometry.getAttribute('position').count;
    const data = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) data.set([sheet, alpha], i * 2);
    geometry.setAttribute('aSheet', new THREE.BufferAttribute(data, 2));
    geometry.deleteAttribute('uv');
    return geometry.translate(0, 0, z);
  };

  // ---------------------------------------------------------------- il visore luminoso, il suo telaio e il binario
  const stand = kit.piece('cavalletto', { at: [0, 0, REF], entrance: 'back', delay: 0.02, loose: 0.25 });
  {
    const back = reach(-10);
    const z = -10 - REF;
    const pane = new THREE.PlaneGeometry(2.06, 1.52).translate(0, 0.15, 0);
    stand.mesh(pane, viewer(kit), { at: [0, 0, z + 0.02], scale: back });
    for (const [x, y, w, h, tone] of [
      [0, 0.93, 2.16, 0.05, -0.05], [0, -0.63, 2.16, 0.06, -0.05], [-1.026, 0.15, 0.022, 1.56, 0.06], [1.026, 0.15, 0.022, 1.56, 0.06],
    ] as const) stand.add(box(w * back, h * back, 0.34, 0.03), 'secondary', { at: [x * back, y * back, z + 0.1], tone });
    // Il binario sta davanti a tutti i fogli, così le funi ci passano dietro.
    const front = reach(-6.7);
    const fz = -6.7 - REF;
    stand.add(box(5 * front, 0.05 * front, 0.4, 0.03), 'secondary', { at: [0, 0.992 * front, fz], tone: 0.02 });
    stand.add(box(5 * front, 0.012 * front, 0.5, 0.02), 'tint1', { at: [0, 0.962 * front, fz], tone: 0.16 });
    for (let i = -14; i <= 14; i++) {
      stand.add(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 8), 'tint3', { at: [i * 0.155 * front, 0.994 * front, fz + 0.21], rot: FACE_FRONT, tone: 0.05 });
    }
  }

  // ---------------------------------------------------------------- tubi di vetro: i fogli scendono "dalla rete"
  const pipes: { steps: Float32Array; long: number; r: number }[] = [];
  const tubes = kit.piece('tubi', { entrance: 'drop', delay: 0.06, loose: 0.3 });
  /** Striscia di luce lungo il vetro; `off` e `wide` in raggi. */
  const glare = (path: readonly THREE.Vector3[], r: number, off: number, wide: number, alpha: number): void => {
    const at: number[] = [];
    const data: number[] = [];
    const index: number[] = [];
    path.forEach((p, i) => {
      const [nx, ny] = across(path, i);
      for (const side of [-0.5, 0.5]) {
        const o = (off + side * wide) * r;
        at.push(p.x + nx * o, p.y + ny * o, p.z + r);
        data.push(COUNT, alpha);
      }
      if (i > 0) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(at, 3));
    geometry.setAttribute('aSheet', new THREE.Float32BufferAttribute(data, 2));
    glints.push(geometry.setIndex(index));
  };
  const lay = ({ path, joints }: Route, r: number): void => {
    pipes.push({ ...track(path), r });
    tubes.add(gutter(path, r), 'accent', { tone: 0.2 });
    for (const { at, turn } of joints) {
      tubes.add(new THREE.CylinderGeometry(r * 1.2, r * 1.2, 0.24, 14, 1), 'secondary', { at: [at.x, at.y, at.z], rot: [0, 0, turn - PI / 2], tone: 0.08 });
      tubes.add(new THREE.CylinderGeometry(r * 1.25, r * 1.25, 0.07, 14, 1, true), 'tint3', { at: [at.x, at.y, at.z], rot: [0, 0, turn - PI / 2], tone: 0 });
    }
    // La bocca svasata, sempre rivolta in giù.
    const end = path.at(-1)!;
    tubes.add(new THREE.CylinderGeometry(r * 1.15, r * 1.75, r * 0.9, 16, 1), 'secondary', { at: [end.x, end.y - r * 0.3, end.z], tone: 0.12 });
    glare(path, r, -0.46, 0.32, 0.6);
    glare(path, r, -0.1, 0.08, 0.5);
    glare(path, r, 0.64, 0.17, 0.3);
  };
  {
    const post = reach(-10);
    for (const side of [-1, 1]) lay(bend([[side * POST * post, 1.3 * post, -10], [side * POST * post, -0.66 * post, -10]], 1), 0.036 * post);
    /** Punti in unità del disegno alla quota data. */
    const at = (z: number, points: readonly Pt[]): Vec3[] => points.map(([x, y]) => [x * reach(z), y * reach(z), z]);
    lay(bend(at(-12.2, [[-1.5, 1.35], [-1.5, 0.68], [-1.25, 0.42], [-1.25, -0.1]]), 1.1), 0.36);
    lay(bend(at(-13.2, [[0.3, 1.8], [0.3, 1.06], [-1.21, 1.06], [-1.21, 0.86], [-1.64, 0.4], [-1.64, -0.14]]), 1), 0.26);
    lay(bend(at(-12.5, [[-2.7, 0.14], [-1.45, 0.14], [-1.45, -0.14]]), 0.9), 0.3);
    // A destra un foglio fa il giro della morte prima di scendere.
    const [x, y] = [1.66 * reach(-12.2), 0.47 * reach(-12.2)];
    const up = bend([[x, 1.35 * reach(-12.2), -12.6], [x, y, -12.6]], 1);
    const down = bend([[x, y, -11.75], [x, -0.1 * reach(-11.75), -11.75]], 1);
    lay({ path: [up.path[0]!, ...whirl([x, y, -12.6], 1.12, 0.85), down.path.at(-1)!], joints: [...up.joints, ...down.joints] }, 0.36);
    lay(bend(at(-13.2, [[1.2, 1.35], [1.2, -0.12]]), 1), 0.26);
    lay(bend(at(-12.5, [[2.7, 0.08], [1.42, 0.08], [1.42, -0.16]]), 0.9), 0.3);
  }

  // ---------------------------------------------------------------- le dodici pellicole
  const films = drawDay(kit, (index, points) => shadows.push(flat(points, index, 1)));
  const sheets = films.map((film, index) => {
    // Due riflessi obliqui per pellicola, ognuno al suo posto: quando i fogli scorrono, scorrono anche loro.
    const x = FILM.left + 0.12 + ((index * 5) % COUNT) * 0.145;
    const [low, high] = [FILM.bottom + 0.01, FILM.top - 0.012];
    for (const [dx, w, alpha] of [[0, 0.055, 0.1], [0.078, 0.014, 0.13]] as const) {
      const a = x + dx;
      const blade: readonly Pt[] = [[a, low], [a + w, low], [a + w + 0.36, high], [a + 0.36, high]];
      glints.push(flat(blade.map(([px, py]): Pt => [Math.min(px, FILM.right - 0.01), py]), index, alpha, 0.02));
    }
    return {
      ...film,
      index,
      /** Posto nella pila, 0 = fondo. La molla ci arriva scavalcando gli altri. */
      seat: index,
      place: new Spring({ stiffness: 120, damping: 15 }, index),
      lift: new Spring({ stiffness: 130, damping: 16 }),
      hang: new Spring({ stiffness: 70, damping: 5.5 }),
      drop: new Spring({ stiffness: 105, damping: 13 }),
      lamp: new Spring({ stiffness: 240, damping: 13 }),
      /** Secondi dal tocco, -1 = fermo; e secondi prima di ricadere dal binario. */
      turn: -1,
      wait: 0,
      touched: false,
      phase: rnd(0, 6),
    };
  });
  type Sheet = (typeof sheets)[number];

  const poses = uniformArray(pose, 'vec4');
  const squeezes = uniformArray(squeeze, 'float');
  const cel = attribute('aSheet', 'vec2') as unknown as Vec2Node;
  const which = int(cel.x.add(0.5));
  const where = poses.element(which) as unknown as Vec4Node;
  const slim = squeezes.element(which) as unknown as FloatNode;
  const follow = (dx: number, dy: number, dz: number): Vec3Node =>
    vec3(
      positionLocal.x.mul(slim).add(dx).mul(where.w).add(where.x),
      positionLocal.y.add(dy).mul(where.w).add(where.y),
      positionLocal.z.mul(where.w).add(where.z).add(dz),
    ) as unknown as Vec3Node;
  const overlay = (parts: THREE.BufferGeometry[], material: THREE.Material): void => {
    const mesh = new THREE.Mesh(mergeGeometries(parts, false), material);
    for (const part of parts) part.dispose();
    mesh.frustumCulled = false;
    kit.piece(mesh.uuid, { entrance: 'none', loose: 0 }).group.add(mesh);
  };
  const alpha = varying(cel.y) as unknown as FloatNode;
  // L'ombra di ogni figura su quelle dietro: è ciò che separa i fogli anche da fermi.
  overlay(shadows, kit.veil(kit.tone('secondary', -0.6), float(0.4) as unknown as FloatNode, { position: follow(0.017, -0.023, -0.03) }));
  overlay(glints, kit.veil(kit.tone('tint2', 0.5), alpha, { position: follow(0, 0, 0) }));

  // ---------------------------------------------------------------- pavimento: il tappetino da taglio
  const mat = kit.ground(FLOOR, 'tint1', { size: [34, MAT.deep], tone: -0.24, pattern: (at, base) => cuttingMat(kit, at, base) });
  mat.position.z = MAT.z;

  // ---------------------------------------------------------------- il nastro davanti e quelli in fondo
  const travelled = uniform(0);
  const beltMaterial = kit.owns(new THREE.MeshBasicNodeMaterial());
  {
    const run = attribute('aRun', 'float') as unknown as FloatNode;
    const rib = step(0.7, fract(run.sub(travelled).mul(3.4)));
    const lit = mix(kit.tone('secondary', -0.08), kit.tone('tint1', 0.12), rib) as unknown as Vec3Node;
    beltMaterial.colorNode = materials.painted(lit, lit.mul(0.7) as unknown as Vec3Node, lit.mul(0.4) as unknown as Vec3Node);
    beltMaterial.mrtNode = kit.flat('set', kit.nextSeed());
  }
  const FAR = { z: -12.2, y: -0.4 * reach(-12.2), from: 17, to: 7.6 };
  const belts = kit.piece('nastri', { at: [0, BELT.y, BELT.z], entrance: 'rise', delay: 0.05, loose: 0.5 });
  belts.mesh(mergeGeometries([
    loop(BELT.long, BELT.radius, BELT.deep).rotateX(BELT.tilt),
    ...[-1, 1].map((side) => loop(FAR.from - FAR.to, 0.18, 1.1, -side).rotateX(0.9).translate((side * (FAR.from + FAR.to)) / 2, FAR.y - BELT.y, FAR.z - BELT.z)),
  ], false), beltMaterial);
  const [slope, rise] = [cos(BELT.tilt) * (BELT.deep / 2 + 0.03), sin(BELT.tilt) * (BELT.deep / 2 + 0.03)];
  belts.add(box(BELT.long, 0.22, 0.08, 0.025), 'secondary', { at: [0, -rise - 0.05, slope], tone: 0.06 });
  belts.add(box(BELT.long, 0.035, 0.03, 0), 'tint3', { at: [0, -rise + 0.05, slope + 0.045], tone: -0.02 });
  belts.add(box(BELT.long, 0.1, 0.07, 0.025), 'tint1', { at: [0, rise + 0.04, -slope], tone: 0.05 });
  belts.add(box(34, 0.36, 0.1, 0.03), 'secondary', { at: [0, FLOOR - BELT.y - 0.175, 0.37], tone: -0.1 });
  for (const [i, x] of INKER.at.entries()) {
    // I castelletti dei rulli d'inchiostro, con la vaschetta sopra.
    for (const dx of [-0.36, 0.36]) belts.add(box(0.09, 0.78, 0.12, 0.02), 'secondary', { at: [x + dx, 0.18, -0.12], rot: [0, 0, dx * 0.22], tone: 0.12 });
    belts.add(extrude([[-0.3, 0.12], [0.3, 0.12], [0.2, -0.1], [-0.2, -0.1]], 0.3, 0.02), 'tint1', { at: [x, 0.62, -0.1], tone: 0.06 });
    belts.add(box(0.56, 0.035, 0.26, 0.01), i ? 'accent' : 'tint3', { at: [x, 0.745, -0.1], tone: i ? -0.1 : 0 });
  }
  for (const side of [-1, 1]) {
    const at: Vec3 = [(side * (FAR.from + FAR.to)) / 2, FAR.y - BELT.y - 0.55, FAR.z - BELT.z + 0.42];
    belts.add(box((FAR.from - FAR.to) * 1.01, 0.3, 0.12, 0.04), 'secondary', { at, tone: 0.1 });
  }

  // Rulli e pulegge: un disco solo, ripetuto. Le razze servono a vedere che gira.
  const disc = kit.piece('pulegge', { entrance: 'none', loose: 0 });
  const wheels: { x: number; y: number; z: number; r: number; deep: number; spin: number }[] = [];
  for (let i = 0; i < 21; i++) wheels.push({ x: -8 + i * 0.8, y: BELT.y - rise - 0.06, z: BELT.z + slope + 0.07, r: 0.075, deep: 0.06, spin: 1 });
  for (const side of [-1, 1]) for (const x of [FAR.from, FAR.to]) wheels.push({ x: side * x, y: FAR.y, z: FAR.z + 0.4, r: 0.26, deep: 0.14, spin: -side });
  for (let i = 0; i < COUNT; i++) wheels.push({ x: tagX(i) * reach(-6.45), y: 0.952 * reach(-6.45), z: -6.45, r: 0.085, deep: 0.08, spin: 0 });
  const wheelMesh = new THREE.InstancedMesh(wheel(kit), materials.paint({}), wheels.length);
  const inkers = kit.piece('rulli', { entrance: 'grow', delay: 0.3, loose: 0.6, tap: 'Fai girare i rulli' });
  const inkerMesh = new THREE.InstancedMesh(inker(kit), materials.paint({}), INKER.at.length);
  for (const mesh of [wheelMesh, inkerMesh]) {
    mesh.userData.glow = 1;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 40);
    mesh.boundingBox = new THREE.Box3(new THREE.Vector3(-20, -20, -20), new THREE.Vector3(20, 20, 20));
  }
  disc.group.add(wheelMesh);
  inkers.group.add(inkerMesh);

  // ---------------------------------------------------------------- destra: la cassettiera vera, con lo stampatore sopra
  const CHEST = { x: 6.3, y: -1.5, z: -6.4, w: 2.3, row: 0.4, rows: 4 };
  const chest = kit.piece('cassettiera', {
    at: [CHEST.x, CHEST.y, CHEST.z], rot: [0, -0.12, 0], entrance: 'right', delay: 0.16, loose: 0.7, apart: [0.4, 0, 0], tap: 'Apri un cassetto',
  });
  chest.add(box(CHEST.w, 0.09, 1.3, 0.03), 'tint1', { at: [0, 0, 0], tone: 0.14 });
  chest.add(box(CHEST.w - 0.08, 2.2, 0.08, 0.02), 'secondary', { at: [0, -1.1, -0.5], tone: -0.3 });
  for (const side of [-1, 1]) chest.add(box(0.09, 2.2, 1.2, 0.02), 'tint1', { at: [side * (CHEST.w / 2 - 0.05), -1.12, 0], tone: 0.02 });
  for (let i = 0; i < CHEST.rows + 1; i++) chest.add(box(CHEST.w - 0.1, 0.045, 1.16, 0), 'tint1', { at: [0, -0.06 - i * CHEST.row, 0], tone: -0.1 });
  // Barattoli d'inchiostro e una risma.
  for (const [x, slot, h] of [[-0.86, 'tint3', 0.3], [-0.6, 'accent', 0.24], [0.88, 'tint2', 0.26]] as const) {
    chest.add(cylinder(0.12, 0.12, h, 14, 0.02), slot, { at: [x, 0.045 + h / 2, 0.2], tone: -0.08 });
    chest.add(cylinder(0.13, 0.13, 0.05, 14, 0.01), 'secondary', { at: [x, 0.06 + h, 0.2], tone: 0.1 });
  }
  const trays = Array.from({ length: CHEST.rows }, () => new Spring({ stiffness: 95, damping: 9 }));
  /** Secondi prima che ogni cassetto si richiuda da solo. */
  const shut = trays.map(() => 0);
  const drawer = new THREE.InstancedMesh(tray(kit, CHEST.w - 0.24, CHEST.row - 0.06), materials.paint({}), CHEST.rows);
  drawer.userData.glow = 1;
  drawer.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  drawer.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 6);
  drawer.boundingBox = new THREE.Box3(new THREE.Vector3(-2, -3, -2), new THREE.Vector3(2, 1, 3));
  chest.group.add(drawer);
  const foreman = kit.piece('capo', {
    at: [CHEST.x + 0.2, CHEST.y + 0.045, CHEST.z + 0.1], rot: [0, -0.35, 0], entrance: 'drop', delay: 0.55, loose: 1.3, apart: [0.4, 0, 0],
  });
  const foremanHead = pressman(foreman, 'tint3', false);
  foreman.group.scale.setScalar(0.86);

  // ---------------------------------------------------------------- la carta di scorta: pile in fondo, risme e una bobina in primo piano
  const stock = kit.piece('carta', { entrance: 'rise', delay: 0.18, loose: 0.6 });
  for (const [x, count, top, z] of [[-7.35, 7, -1.35, -6.8], [-5.98, 5, -1.72, -6.35]] as const) {
    for (let i = 0; i < count; i++) {
      const slot = (['tint2', 'accent', 'tint2', 'tint3', 'tint2', 'tint1', 'tint2'] as const)[i]!;
      const [turn, y, ink] = [rnd(-0.08, 0.08), top - 0.11 - i * 0.225, kit.nextSeed()];
      stock.add(box(1.24, 0.215, 0.92, i ? 0 : 0.03), slot, { at: [x, y, z], rot: [0, turn, 0], tone: slot === 'tint2' ? rnd(-0.04, 0.14) : -0.1, outline: ink });
      for (const dy of [-0.055, 0, 0.055]) {
        const at: Vec3 = [x + sin(turn) * 0.465, y + dy, z + cos(turn) * 0.465];
        stock.add(new THREE.BoxGeometry(1.2, 0.014, 0.01), slot, { at, rot: [0, turn, 0], tone: -0.34, outline: ink });
      }
    }
    stock.add(box(1.36, 0.14, 1, 0.02), 'copper', { at: [x, top - 0.09 - count * 0.225, z], tone: -0.45 });
  }
  stock.add(box(1.75, 0.12, 0.95, 0.02), 'copper', { at: [-5.2, FLOOR + 0.06, -2.75], rot: [0, 0.12, 0], tone: -0.35 });
  for (const [w, h, y, slot, band, turn] of [
    [1.55, 0.32, 0.28, 'tint2', 'tint3', 0.12], [1.46, 0.3, 0.59, 'accent', 'tint2', 0.02], [1.2, 0.24, 0.86, 'tint2', 'secondary', 0.2],
  ] as const) {
    stock.add(box(w, h, 0.82, 0.03), slot, { at: [-5.2, FLOOR + y, -2.75], rot: [0, turn, 0], tone: slot === 'accent' ? -0.12 : 0.1 });
    stock.add(box(0.2, h + 0.012, 0.834, 0.01), band, { at: [-5.2, FLOOR + y, -2.75], rot: [0, turn, 0] });
  }
  {
    // La bobina: un cilindro coricato che mostra le spire.
    const [x, y, z, r, turn] = [5.3, FLOOR + 0.52, -2.75, 0.52, 0.5];
    const face = (k: number): Vec3 => [x - sin(turn) * k, y, z + cos(turn) * k];
    const ink = kit.nextSeed();
    stock.add(cylinder(r, r, 1.1, 40, 0.03), 'tint2', { at: [x, y, z], rot: [PI / 2, 0, turn], tone: 0.12, outline: ink });
    stock.add(new THREE.CylinderGeometry(r + 0.008, r + 0.008, 0.2, 40, 1, true), 'tint3', { at: [x, y, z], rot: [PI / 2, 0, turn] });
    for (const k of [0, 1, 2]) {
      const coil = new THREE.RingGeometry((0.83 - k * 0.16) * r, (0.86 - k * 0.16) * r, 36);
      stock.add(coil, 'accent', { at: face(0.556 + k * 0.001), rot: [0, -turn, 0], tone: -0.3, outline: ink });
    }
    stock.add(new THREE.RingGeometry(0.2 * r, 0.36 * r, 24), 'copper', { at: face(0.56), rot: [0, -turn, 0], tone: -0.05 });
    stock.add(new THREE.CircleGeometry(0.2 * r, 20), 'secondary', { at: face(0.561), rot: [0, -turn, 0], tone: -0.4 });
    for (const side of [-1, 1]) {
      const wedge = extrude([[0, 0], [side * 0.34, 0], [side * 0.3, 0.2]], 0.9, 0.01);
      stock.add(wedge, 'copper', { at: [x + side * 0.3, FLOOR, z], rot: [0, -turn, 0], tone: -0.4 });
    }
  }

  // ---------------------------------------------------------------- davanti a sinistra: il pacco con lo spago, che è lo ZIP
  const PACK = { x: -2.63, z: -1.5, w: 0.98, h: 0.52, d: 0.72 };
  const pack = kit.piece('pacco', {
    at: [PACK.x, FLOOR, PACK.z], rot: [0, -0.24, 0], entrance: 'drop', delay: 0.32, loose: 1.3, apart: [-0.7, 0, 0], tap: 'Slega il pacco',
  });
  pack.add(box(PACK.w, PACK.h, PACK.d, 0.035), 'copper', { at: [0, PACK.h / 2, 0], tone: 0.02 });
  pack.add(box(PACK.w - 0.1, 0.02, PACK.d - 0.1, 0), 'secondary', { at: [0, PACK.h, 0], tone: -0.3 });
  {
    // L'etichetta con la chiusura lampo: dentro ci sono gli originali.
    const front = PACK.d / 2;
    const ink = kit.nextSeed();
    const [x, y] = [0.26, 0.235];
    pack.add(sunlit(box(0.36, 0.32, 0.012, 0)), 'tint2', { at: [x, y, front + 0.004], rot: [0, 0, 0.05], tone: 0.2, outline: ink });
    // Pochi denti e grossi: da lontano deve restare una lampo, non uno scarabocchio.
    for (let i = 0; i < 4; i++) {
      const at: Vec3 = [x + (i % 2 ? 0.027 : -0.027), y + 0.134 - i * 0.038, front + 0.01];
      pack.add(new THREE.BoxGeometry(0.066, 0.027, 0.012), 'secondary', { at, outline: ink });
    }
    pack.add(lineLit(extrude(chamferRect(0.1, 0.085, 0.022), 0.016, 0.003)), 'tint3', { at: [x, y - 0.045, front + 0.016] });
    pack.add(lineLit(extrude(chamferRect(0.044, 0.07, 0.012), 0.014, 0.002)), 'tint3', { at: [x, y - 0.11, front + 0.016], tone: -0.1 });
  }
  const lid = pack.moving('coperchio', [0, PACK.h + 0.01, -PACK.d / 2]);
  lid.add(box(PACK.w + 0.05, 0.1, PACK.d + 0.05, 0.03), 'copper', { at: [0, 0.03, PACK.d / 2], tone: 0.14 });
  const twine = pack.moving('spago');
  {
    const [x, front] = [-0.17, PACK.d / 2];
    const cord = (geometry: THREE.BufferGeometry, at: Vec3, rot: Vec3 = [0, 0, 0], scale: Vec3 = [1, 1, 1]): void => {
      twine.add(lineLit(geometry), 'tint2', { at, rot, scale, tone: 0.4, outline: 9 });
    };
    for (const z of [-1, 1]) {
      cord(new THREE.BoxGeometry(0.034, PACK.h + 0.12, 0.026), [x, (PACK.h + 0.1) / 2, z * (front + 0.034)]);
      cord(new THREE.BoxGeometry(PACK.w + 0.09, 0.034, 0.026), [0, 0.3, z * (front + 0.034)]);
    }
    cord(new THREE.BoxGeometry(0.034, 0.026, PACK.d + 0.09), [x, PACK.h + 0.104, 0]);
    for (const side of [-1, 1]) {
      cord(new THREE.BoxGeometry(0.026, 0.034, PACK.d + 0.09), [side * (PACK.w / 2 + 0.034), 0.3, 0]);
      // Il fiocco: due cappi e due code.
      cord(torus(0.095, 0.02, TAU, 18), [x + side * 0.105, 0.335, front + 0.075], [0, side * 0.5, side * 0.5], [1.15, 0.72, 1]);
      cord(tube([[x, 0.3, front + 0.07], [x + side * 0.075, 0.2, front + 0.095], [x + side * 0.11, 0.07, front + 0.08]], 0.017, 8, 6), [0, 0, 0]);
    }
    cord(new THREE.SphereGeometry(0.04, 10, 8), [x, 0.31, front + 0.085]);
  }
  const packer = kit.piece('garzone', {
    at: [PACK.x + 0.07, FLOOR + PACK.h + 0.09, PACK.z - 0.02], rot: [0, 0.34, 0], entrance: 'drop', delay: 0.5, loose: 1.6, apart: [-0.7, 0, 0], tap: 'Slega il pacco',
  });
  const packerHead = pressman(packer, 'accent', true);

  // ---------------------------------------------------------------- davanti a destra: il contagiri dei dodici livelli
  const dial = kit.piece('contagiri', {
    at: [1.8, FLOOR, -0.4], rot: [0, -0.22, 0], entrance: 'rise', delay: 0.3, loose: 1, apart: [0.9, 0, 0], tap: 'Rimetti in ordine',
  });
  const DIAL_Y = 0.62;
  dial.add(softLathe([[0, 0], [0.26, 0], [0.26, 0.06], [0.12, 0.11], [0.075, 0.3], [0.075, 0.34], [0, 0.34]], 20), 'secondary', { tone: 0.12 });
  dial.add(cylinder(0.37, 0.37, 0.2, 32, 0.03), 'secondary', { at: [0, DIAL_Y, 0], rot: FACE_FRONT, tone: 0.08 });
  dial.add(lineLit(torus(0.345, 0.032, TAU, 32)), 'tint3', { at: [0, DIAL_Y, 0.1] });
  dial.add(cylinder(0.31, 0.31, 0.02, 32, 0), 'tint2', { at: [0, DIAL_Y, 0.1], rot: FACE_FRONT, tone: 0.2 });
  for (const side of [-1, 1]) dial.add(lineLit(cylinder(0.055, 0.055, 0.2, 12, 0.01)), 'tint3', { at: [side * 0.2, DIAL_Y + 0.4, 0], rot: [0, 0, side * -0.5] });
  dial.add(torus(0.1, 0.02, PI, 14), 'steel', { at: [0, DIAL_Y + 0.36, 0], tone: -0.1 });
  for (let i = 0; i < COUNT; i++) {
    const a = (i / COUNT) * TAU;
    dial.add(new THREE.BoxGeometry(0.026, i % 3 ? 0.045 : 0.075, 0.012), 'secondary', { at: [sin(a) * 0.185, DIAL_Y + cos(a) * 0.185, 0.115], rot: [0, 0, -a] });
  }
  dial.group.scale.setScalar(0.62);
  const needle = dial.moving('lancetta', [0, DIAL_Y, 0.135]);
  needle.add(extrude([[-0.022, -0.05], [0.022, -0.05], [0.008, 0.2], [-0.008, 0.2]], 0.014, 0.002), 'tint3', { tone: -0.08 });
  needle.add(cylinder(0.035, 0.035, 0.03, 14, 0.006), 'secondary', { rot: FACE_FRONT });
  const tick = new Spring({ stiffness: 420, damping: 15 });

  // ---------------------------------------------------------------- spie: si accendono sul cartellino e sul contagiri
  const lampMesh = new THREE.InstancedMesh(extrude(chamferRect(1, 1, 0.19), 0.03, 0.01), materials.paint({}), COUNT * 2);
  writeCelAttribute(lampMesh.geometry, 'tint3', kit.nextSeed(), 0.3, 0.06);

  // ---------------------------------------------------------------- i fogli piccoli
  const atlas = paintAtlas();
  /** Fogli caduti a terra o rimasti in cima alle pile: x, y, z, giro. */
  const strewn: readonly (readonly [number, number, number, number])[] = [
    [-4.35, FLOOR + 0.015, -1.15, 0.5], [3.3, FLOOR + 0.015, -1.95, -0.35], [4.2, FLOOR + 0.02, -1.1, 0.6], [-7.3, -1.338, -6.75, 0.2], [-5.95, -1.708, -6.3, -0.3],
  ];
  const RIDE = { front: 17, step: 1, perPipe: 3, tubes: pipes.length * 3, far: 10, line: 9, floor: strewn.length, loose: 22 };
  const RIDERS = RIDE.front + RIDE.tubes + RIDE.far + RIDE.line + RIDE.floor + RIDE.loose;
  const icon = Array.from({ length: RIDERS }, (_, i) => (i * 7) % COUNT);
  const riders = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 2 / 3), printed(kit, atlas, uniformArray(icon, 'float')), RIDERS);
  for (const mesh of [lampMesh, riders]) {
    mesh.userData.glow = 1;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    kit.piece(mesh.uuid, { entrance: 'none', loose: 0 }).group.add(mesh);
  }
  const flyers = Array.from({ length: RIDE.loose }, (): Flyer => (
    { age: 9, life: 1, from: new THREE.Vector3(), speed: new THREE.Vector3(), spin: 0, size: 0, returns: false }
  ));
  let nextFlyer = 0;
  const fling = (at: THREE.Vector3, count: number, aim: Vec3, spread: number, size: number, returns: boolean): void => {
    if (reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const flyer = flyers[nextFlyer++ % flyers.length]!;
      flyer.age = -i * 0.045;
      flyer.life = returns ? 1.25 : 2.2;
      flyer.from.copy(at);
      // Un ventaglio regolare con un po' di caso: a caso soltanto, metà dei fogli cadrebbe nello stesso posto.
      const side = count > 1 ? (((i * 5) % count) / (count - 1)) * 2 - 1 : 0;
      flyer.speed.set(aim[0] + side * spread + rnd(-0.2, 0.2), aim[1] + rnd(0, 0.55) * spread, aim[2] + rnd(-0.3, 0.3) * spread);
      flyer.spin = rnd(3, 7) * (i % 2 ? 1 : -1);
      flyer.size = size;
      flyer.returns = returns;
    }
  };

  // I panni stesi ai lati: fogli freschi d'inchiostro su un filo, con le mollette.
  const LINE_Z = -9.4;
  const sag = (x: number): number => (-0.15 - sin(clamp((x - 1.15) / 0.6, 0, 1) * PI) * 0.035) * reach(LINE_Z);
  const pegs = Array.from({ length: RIDE.line }, (_, i): Vec3 => {
    const x = i < 5 ? lerp(1.17, 1.76, i / 4) : lerp(1.17, 1.72, (i - 5) / 3);
    return [(i < 5 ? -x : x) * reach(LINE_Z), sag(x), LINE_Z];
  });
  const lines = kit.piece('fili', { entrance: 'drop', delay: 0.2, loose: 0.8 });
  for (const side of [-1, 1]) {
    const wire = Array.from({ length: 11 }, (_, i): Vec3 => [side * (1 + i * 0.11) * reach(LINE_Z), sag(1 + i * 0.11), LINE_Z]);
    lines.add(tube(wire, 0.022, 18, 4), 'chalk', { tone: 0.1 });
  }
  for (const [x, y, z] of pegs) for (const dx of [-0.24, 0.24]) lines.add(box(0.06, 0.22, 0.09, 0), 'tint3', { at: [x + dx, y - 0.02, z], rot: [0, 0, dx * 0.4] });

  // ---------------------------------------------------------------- la sorpresa: timbro, annullo e foglio unico
  const finale = kit.piece('timbro', { entrance: 'none', loose: 0 });
  finale.add(cylinder(0.165, 0.165, 0.045, 32, 0.008), 'tint3', { at: [0, 0.022, 0], tone: -0.08 });
  finale.add(softLathe([[0, 0.044], [0.172, 0.044], [0.172, 0.09], [0.1, 0.118], [0.05, 0.135], [0, 0.135]], 28), 'secondary', { tone: 0.06 });
  finale.add(softLathe([[0, 0.12], [0.05, 0.13], [0.042, 0.2], [0.075, 0.25], [0.092, 0.31], [0.066, 0.37], [0, 0.385]], 24), 'copper', { tone: 0.16 });
  finale.group.visible = false;
  const seal = kit.piece('annullo', { entrance: 'none', loose: 0 });
  const mark = kit.nextSeed();
  const stain = { outline: mark, tone: -0.1 };
  const blot = (points: readonly Pt[]): THREE.BufferGeometry => new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))));
  for (const [inner, outer] of [[0.128, 0.15], [0.098, 0.106]] as const) seal.add(new THREE.RingGeometry(inner, outer, 40), 'tint3', stain);
  for (const ray of star(5, 0.028, () => 0.075, 0.62)) seal.add(blot(ray.map(([x, y]): Pt => [-y, x])), 'tint3', stain);
  for (const y of [-0.05, -0.005, 0.04]) seal.add(blot(strip(curve([[-0.42, y], [-0.34, y + 0.02], [-0.26, y - 0.01], [-0.17, y + 0.01]], 16), 0.011)), 'tint3', stain);
  seal.group.visible = false;
  const paper = kit.piece('foglio-unico', { entrance: 'none', loose: 0 });
  const sheetOfPaper = new THREE.BoxGeometry(FILM.right - FILM.left + 0.05, FILM.top - FILM.bottom + 0.05, 0.006);
  paper.add(sunlit(sheetOfPaper), 'accent', { at: [0, (FILM.top + FILM.bottom) / 2, 0], tone: 0.52 });
  paper.group.visible = false;

  // ---------------------------------------------------------------- comportamento
  const ram = rig.root.getObjectByName('freccia-corsa');
  const fanX = new Spring({ stiffness: 90, damping: 13 });
  const fanY = new Spring({ stiffness: 90, damping: 13 });
  /** 1 = i dodici fogli sono schiacciati in uno. */
  const press = new Spring({ stiffness: 260, damping: 17 });
  /** Dopo il colpo la pila si riapre di scatto e oscilla. */
  const burst = new Spring({ stiffness: 60, damping: 5.2 });
  const punch = new Spring({ stiffness: 320, damping: 12 });
  let hold = 0;
  /** Fisarmonica del riordino, sorpresa finale, giri extra dei rulli: secondi, -1 = fermo. */
  let shuffle = -1;
  let print = -1;
  let rush = 0;
  /** Il pacco si slega: secondi, -1 = chiuso. */
  let untie = -1;
  const loosen = new Spring({ stiffness: 90, damping: 11 });
  const hinge = new Spring({ stiffness: 120, damping: 9 });
  /** I due stampatori saltano davvero: velocità, gravità, atterraggio che schiaccia. */
  const crew = [
    { man: packer, tall: 0.78, y: 0, speed: 0, squash: new Spring({ stiffness: 260, damping: 11 }) },
    { man: foreman, tall: 0.86, y: 0, speed: 0, squash: new Spring({ stiffness: 260, damping: 11 }) },
  ];
  /** Colpo di manovella: i rulli si gonfiano e dal rullo toccato parte un'onda di capriole sul nastro. Secondi, -1 = fermo. */
  const crank = new Spring({ stiffness: 190, damping: 8 });
  let roll = -1;
  let rollFrom = 0;
  let inkAngle = 0;
  let bladeAngle = 0.4;
  let rayAngle = 0;
  let tubeRun = 0;
  let seconds = -1;
  const matrix = new THREE.Matrix4();
  const spot = new THREE.Vector3();
  const turned = new THREE.Quaternion();
  const angles = new THREE.Euler();
  const size = new THREE.Vector3();
  /** Un foglio piccolo spunta dal nulla al suo momento. */
  const pop = (since: number, delay: number): number => (reducedMotion ? 1 : Math.max(0.0001, smooth(clamp((since - delay) / 0.3, 0, 1))));
  const crosses = (before: number, now: number, mark: number): boolean => before < mark && now >= mark;
  const put = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, sx: number, sy = sx, sz = sx): void => {
    mesh.setMatrixAt(i, matrix.compose(spot.set(x, y, z), turned.setFromEuler(angles.set(rx, ry, rz)), size.set(sx, sy, sz)));
  };

  const find = (name: string): Sheet | undefined => sheets.find((sheet) => sheet.name === name);
  const reseat = (sheet: Sheet, seat: number): void => {
    for (const other of sheets) {
      if (other === sheet) continue;
      if (other.seat > sheet.seat && other.seat <= seat) other.seat--;
      else if (other.seat < sheet.seat && other.seat >= seat) other.seat++;
    }
    sheet.seat = seat;
    for (const { place, seat: goal } of sheets) place.target = goal;
  };
  const restore = (): void => {
    for (const sheet of sheets) sheet.place.target = sheet.seat = sheet.index;
  };
  /** Quanto della pila è già calato nella pressa, 0-1. */
  let fall = 0;
  /** Quanto la stampa si stringe e si abbassa quando lo schermo è stretto, e dov'è allora il sole. */
  let fit = 1;
  let low = 0;
  let railY = 0;
  const light: [number, number, number] = [SUN[0] * UNIT, SUN[1] * UNIT, REF];
  const leap = (member: (typeof crew)[number], speed: number): void => {
    if (!reducedMotion && member.y < 0.02) member.speed = speed;
  };
  /** Da capo: dodici fogli nuovi, nessuno toccato. */
  const reset = (): void => {
    print = -1;
    fall = hold = 0;
    press.target = 0;
    for (const part of [finale, seal, paper]) part.group.visible = false;
    for (const sheet of sheets) {
      sheet.touched = false;
      sheet.lamp.target = 0;
      sheet.turn = -1;
      sheet.lift.target = 0;
    }
  };

  /**
   * La sorpresa. Toccati tutti e dodici, i fogli tornano in ordine e si uniscono, il timbro li annulla,
   * il foglio unico cala nella pressa e dal binario ne scendono dodici nuovi.
   */
  const stage = (dt: number): void => {
    const before = print;
    print += dt;
    if (crosses(before, print, 0.02)) {
      restore();
      shuffle = reducedMotion ? -1 : 0;
      emit({ type: 'sfx', id: 'paper_slide', gain: 0.6, rate: 0.8 });
    }
    if (crosses(before, print, 0.6)) press.target = 1;
    hold = 0;
    finale.group.visible = !reducedMotion && print > 0.35 && print < 1.5;
    if (crosses(before, print, 0.95)) {
      seal.group.visible = paper.group.visible = true;
      punch.kick(6);
      emit({ type: 'sfx', id: 'press_stamp', gain: 0.8 });
      kit.shock(spot.set(4, -1.8, REF), 0.8);
      for (const member of crew) leap(member, 2.6);
      for (const sheet of sheets) sheet.lamp.kick(9);
    }
    fall = reducedMotion ? 0 : clamp((print - 1.65) / 0.75, 0, 1);
    if (crosses(before, print, 1.7)) emit({ type: 'sfx', id: 'paper_slide', gain: 0.6, rate: 0.7 });
    if (crosses(before, print, 2.4)) {
      if (!reducedMotion) rush = 0.7;
      emit({ type: 'sfx', id: 'press_stamp', gain: 0.4, rate: 1.2 });
      reset();
      press.snap(0);
      for (const sheet of sheets) {
        if (reducedMotion) continue;
        sheet.drop.snap(1);
        sheet.wait = 0.12 + sheet.index * 0.085;
      }
    }
  };

  /** Da dove si guarda in questo fotogramma, e quanto è grande e alta la stampa. */
  const view = { y: 0, z: EYE, size: UNIT, center: 0 };
  /** Porta un gruppo alla quota z senza che da davanti cambi posto o grandezza; torna la scala. */
  const settle = (group: THREE.Object3D, ox: number, oy: number, z: number): number => {
    const r = (view.z - z) / (view.z - REF);
    const s = view.size * r;
    group.position.set(ox * s, view.y + (view.center - view.y) * r + oy * s, z);
    group.scale.setScalar(s);
    return s;
  };

  const poseStack = (dt: number, time: number, explode: number, travel: number, gazeY: number): void => {
    const cz = EYE + u.back.value;
    // Sul telefono la stampa si stringe finché ci sta tutta.
    fit = clamp((eye.aspect * (cz - REF) * HALF) / 5.5, 0.55, 1);
    low = fit < 1 ? -0.55 : 0;
    stand.group.scale.setScalar(fit);
    // Il binario è più vicino dei fogli: con la camera lontana scenderebbe sui cartellini, quindi si alza.
    railY = low + (1 - fit) * 0.19 * UNIT * fit;
    stand.group.position.y = railY;
    light[0] = SUN[0] * UNIT * fit;
    light[1] = SUN[1] * UNIT * fit + low;
    const open = 1 - clamp(press.value, 0, 1);
    const wave = shuffle < 0 ? 0 : sin(clamp(shuffle / 0.95, 0, 1) * PI);
    // Il vento del nastro che accelera fa ondeggiare le pellicole.
    const gust = roll < 0 ? 0 : sin(clamp(roll / ROLL.last, 0, 1) * PI) * open;
    const e = smooth(fall);
    view.y = eye.y - gazeY * 0.2;
    view.z = cz;
    view.size = UNIT * fit * lerp(1, 0.13, e) * (1 + punch.value * 0.045);
    view.center = lerp(low, -1.75, e);
    for (const sheet of sheets) {
      const { place, lift, hang, drop: fallIn, index } = sheet;
      if (sheet.wait > 0) {
        sheet.wait -= dt;
        if (sheet.wait <= 0) {
          fallIn.target = 0;
          emit({ type: 'sfx', id: 'wood_block', gain: 0.18, rate: 0.8 + index * 0.06 });
        }
      }
      fallIn.step(dt);
      hang.step(dt);
      let slimness = 1;
      if (sheet.turn >= 0) {
        const before = sheet.turn;
        sheet.turn += dt;
        const t = clamp(sheet.turn / 0.72, 0, 1);
        slimness = Math.max(0.04, Math.abs(cos(smooth(t) * TAU)));
        // Nel momento in cui è di taglio cambia posto: non si vede il salto.
        if (before < 0.24 && sheet.turn >= 0.24) reseat(sheet, sheet.seat === COUNT - 1 ? 0 : COUNT - 1);
        if (t >= 1) {
          sheet.turn = -1;
          lift.target = 0;
          hang.kick(1.6);
          if (sheets.every((other) => other.touched && other.turn < 0)) print = 0;
        }
      }
      const q = place.step(dt) - MIDDLE;
      const f = q / MIDDLE;
      const out = clamp(lift.step(dt), 0, 1.1);
      const z = lerp(REF + q * GAP * fit * (1 - 0.85 * press.value), NEAR, out);
      const spread = explode * 0.29 + wave * 0.34 + burst.value * 0.1;
      // Toccato, il foglio cresce e gira attorno alla sua figura, che resta sotto il dito.
      const tall = 1 + sheet.grow * out;
      const wide = tall * slimness;
      const ox = f * (spread - fanX.value * 0.26 * open) + sheet.core[0] * (1 - wide) + (reducedMotion ? 0 : sin(time * 0.7 + sheet.phase) * 0.0022);
      // Con la maniglia i fogli scendono come una veneziana: quelli davanti di più.
      const blind = travel * (0.06 + 0.024 * (q + MIDDLE) * open);
      const oy = -f * (explode * 0.1 + fanY.value * 0.1 * open + burst.value * 0.045) - blind + wave * 0.05 * sin(q * 1.9) + gust * 0.03 * sin(roll * 9 - q * 0.8)
        + fallIn.value * 1.75 + sheet.core[1] * (1 - tall) + out * 0.05;
      const s = settle(sheet.piece.group, ox, oy, z);
      const { group } = sheet.piece;
      group.scale.set(s * wide, s * tall, s);
      group.rotation.z = hang.value * 0.012 + wave * 0.03 * (index % 2 ? 1 : -1) + gust * 0.022 * sin(roll * 7 - q * 0.6)
        + (reducedMotion ? 0 : sin(time * 0.9 + sheet.phase) * 0.0016);
      // Ombre e riflessi seguono anche l'entrata: il posto del foglio lo muove il kit.
      const { position, visible } = group.parent!;
      const px = group.position.x + position.x;
      const py = group.position.y + position.y;
      pose[index]!.set(px, py, z + position.z, visible ? s * tall : 0);
      squeeze[index] = slimness;
      const bulb = Math.max(0.0001, sheet.lamp.step(dt) * 0.094 * s);
      put(lampMesh, index, px + tagX(index) * s * wide, py + TAG_Y * s * tall, z + position.z + 0.0095 * s, 0, 0, 0, bulb * wide, bulb * tall, 0.1 * s);
    }
    const { position: hung, visible: isUp } = tubes.group.parent!;
    pose[COUNT]!.set(hung.x, hung.y, hung.z, isUp ? 1 : 0);
    if (print >= 0) {
      settle(paper.group, 0, 0, REF - 7.2 * GAP * fit);
      const s = settle(seal.group, 0, 0, REF + 6.6 * GAP * fit);
      seal.group.position.x += STAMP[0] * s;
      seal.group.position.y += STAMP[1] * s;
      seal.group.rotation.z = -0.22;
      const t = clamp((print - 0.35) / 0.6, 0, 1);
      const away = print < 0.95 ? 1 - t * t * t : smooth(clamp((print - 1.12) / 0.38, 0, 1));
      const b = settle(finale.group, 0, 0, REF + 6.9 * GAP * fit);
      finale.group.position.x += (STAMP[0] + away * 0.34) * b;
      finale.group.position.y += (STAMP[1] + away * 0.95) * b;
      // Un po' davanti ai fogli e un po' inclinato: il manico resta in vista anche nel momento del colpo.
      finale.group.position.z += 0.1 * b;
      finale.group.scale.y *= 1 - clamp(punch.value * 0.35, 0, 0.35);
      finale.group.rotation.set(PI / 2 - 0.62 - away * 0.75, 0, -0.3 - away * 0.3);
    }
  };

  /** Tutti i fogli piccoli, a scatti: nastro, tubi, nastri in fondo, fili stesi, per terra e in volo. */
  const runSheets = (time: number, since: number): void => {
    let i = 0;
    const long = RIDE.front * RIDE.step;
    const away = sin(BELT.tilt) * (BELT.radius + 0.012);
    const up = cos(BELT.tilt) * (BELT.radius + 0.012);
    // Al colpo della pressa saltano i fogli sul nastro e quelli per terra.
    const hop = Math.min(0.5, Math.abs(punch.value) * 0.35);
    for (let n = 0; n < RIDE.front; n++, i++) {
      const x = ((n * RIDE.step + travelled.value) % long) - long / 2;
      // A sinistra arrivano le figure sole, a destra della pressa esce la stampa finita.
      icon[i] = x < 0.2 ? (n * 5) % COUNT : PRINT;
      // Prima del rullo sono storti, dopo sono a registro.
      const loose = 1 - smooth(clamp((x - INKER.at[0]! + 0.25) / 0.5, 0, 1));
      // La capriola passa dietro al titolo e il foglio cresce, poi ricade al suo posto sul nastro.
      const flip = roll < 0 ? 0 : clamp((roll - Math.abs(x - rollFrom) * ROLL.lag) / ROLL.air, 0, 1);
      const arc = sin(flip * PI);
      const askew = sin(n * 2.7) * 0.24 * loose + hop * 0.24 + arc * (n % 2 ? 0.35 : -0.35);
      const tip = BELT.tilt - PI / 2 + hop + smooth(flip) * TAU;
      const s = 0.6 * (1 + arc * 1.3) * pop(since, 0.45 + Math.abs(x) * 0.05);
      put(riders, i, x, BELT.y + up + hop * 0.8 + arc * 2, BELT.z + away - arc * 2.3, tip, 0, askew, s);
    }
    for (let n = 0; n < RIDE.tubes; n++, i++) {
      const k = Math.floor(n / RIDE.perPipe);
      const { steps, long: tall, r } = pipes[k]!;
      const run = (tubeRun * (1 + ((k * 3) % 5) * 0.06) + ((n % RIDE.perPipe) * (tall + 2)) / RIDE.perPipe + k * 2.3) % (tall + 2);
      const at = clamp(run / tall, 0, 1) * TRACK;
      const from = Math.min(TRACK - 1, Math.floor(at));
      const t = at - from;
      const o = from * 4;
      const size = run > tall ? 0.0001 : r * 2.2 * pop(since, 0.5);
      const x = lerp(steps[o]!, steps[o + 4]!, t);
      const y = lerp(steps[o + 1]!, steps[o + 5]!, t);
      const z = lerp(steps[o + 2]!, steps[o + 6]!, t);
      put(riders, i, x, y, z, sin(run * 1.1 + n) * 0.4, 0, lerp(steps[o + 3]!, steps[o + 7]!, t) + sin(run * 0.8 + n * 2) * 0.1, size);
    }
    for (let n = 0; n < RIDE.far; n++, i++) {
      const side = n % 2 ? 1 : -1;
      const span = FAR.from - FAR.to;
      const run = ((n >> 1) * (span / 5) + travelled.value * 1.3) % span;
      put(riders, i, side * (FAR.from - run), FAR.y + 0.14, FAR.z + 0.2, 0.9 - PI / 2, 0, sin(n * 3) * 0.12, 1.25 * pop(since, 0.6));
    }
    for (let n = 0; n < RIDE.line; n++, i++) {
      const [x, y, z] = pegs[n]!;
      const swingBy = reducedMotion ? 0 : sin(time * 1.7 + n * 0.9) * 0.13 + burst.value * 0.1;
      put(riders, i, x + sin(swingBy) * 0.29, y - 0.08 - cos(swingBy) * 0.29, z + 0.05, swingBy * 0.8, 0, swingBy, 0.86 * pop(since, 0.5 + n * 0.04));
    }
    for (let n = 0; n < RIDE.floor; n++, i++) {
      const [x, y, z, turn] = strewn[n]!;
      put(riders, i, x, y + hop, z, -PI / 2 + hop * 0.9, hop * (n % 2 ? 0.7 : -0.7), turn, 0.62 * pop(since, 0.6 + n * 0.05));
    }
    for (let n = 0; n < flyers.length; n++, i++) {
      const flyer = flyers[n]!;
      flyer.age += 1 / 12;
      const t = flyer.age;
      const { from, speed, spin, life } = flyer;
      if (t <= 0 || t >= life) put(riders, i, 0, -50, 0, 0, 0, 0, 0.0001);
      else if (flyer.returns) {
        const arc = sin((t / life) * PI);
        const s = flyer.size * Math.min(1, t * 5, (life - t) * 5);
        const y = from.y + speed.y * arc * 0.62;
        put(riders, i, from.x + speed.x * arc * 0.4, y, from.z + speed.z * arc * 0.4, spin * 0.4 * arc, spin * 0.5 * arc, spin * arc * 0.5, s);
      } else {
        const glide = (1 - Math.exp(-2 * t)) / 2;
        const s = flyer.size * Math.min(1, t * 6, (life - t) * 4);
        const x = from.x + speed.x * glide + sin(t * 4 + n) * 0.22;
        const y = from.y + speed.y * glide - 1.05 * t * t;
        put(riders, i, x, y, from.z + speed.z * glide, sin(t * spin * 0.7) * 0.9, sin(t * spin) * 0.8, spin * t * 0.35, s);
      }
    }
    riders.instanceMatrix.needsUpdate = true;
  };

  return {
    air: { slot: 'tint1', tone: -0.12, from: 15, to: 36, max: 0.42 },
    lamp: { at: light, radius: 2.8, slot: 'copper', tone: 0.1 },
    shadow: 0.6,
    update({ dt, time, onTwos, gaze, presence, explode, since }) {
      const travel = ram ? clamp((-0.2 - ram.position.y) / 1.025, 0, 1) : 0;
      // Anche da soli i fogli respirano: si scostano piano e tornano a registro.
      const breath = reducedMotion ? 0 : (sin(time * 0.5) * 0.15 + sin(time * 0.31 + 1) * 0.09) * (1 - presence * 0.7);
      fanX.target = reducedMotion ? 0 : gaze.x * presence + breath;
      fanY.target = reducedMotion ? 0 : gaze.y * presence + breath * 0.5;
      fanX.step(dt);
      fanY.step(dt);
      burst.step(dt);
      punch.step(dt);
      if (hold > 0) {
        hold -= dt;
        if (hold <= 0) {
          press.target = 0;
          if (!reducedMotion) burst.kick(7);
        }
      }
      press.step(dt);
      if (shuffle >= 0) {
        shuffle += dt;
        if (shuffle > 0.95) shuffle = -1;
      }
      if (print >= 0) stage(dt);
      if (untie >= 0) {
        const before = untie;
        untie += dt;
        if (crosses(before, untie, 0.2)) {
          hinge.target = 1;
          hinge.kick(6);
          leap(crew[0]!, 4.4);
          fling(spot.set(PACK.x, FLOOR + PACK.h, PACK.z + 0.1), 13, [0, 1.1, 0.5], 2.1, 0.56, true);
          emit({ type: 'sfx', id: 'paper_slide', gain: 0.6, rate: 1.1 });
        }
        if (crosses(before, untie, 1.35)) hinge.target = 0;
        if (crosses(before, untie, 1.7)) {
          loosen.target = 0;
          emit({ type: 'sfx', id: 'wood_block', gain: 0.4, rate: 0.7 });
        }
        if (untie > 2.2) untie = -1;
      }
      const slack = clamp(loosen.step(dt), 0, 1.15);
      twine.group.scale.set(1 + slack * 0.2, Math.max(0.05, 1 - slack * 0.9), 1 + slack * 0.24);
      lid.group.rotation.x = -clamp(hinge.step(dt), -0.02, 1.2) * 1.75;
      for (const member of crew) {
        // Finché il pacco è aperto lo zampillo dei fogli tiene il garzone per aria.
        if (member === crew[0] && untie > 0.2 && untie < 1.45 && !reducedMotion) {
          member.speed += ((0.82 + sin(untie * 11) * 0.1 - member.y) * 70 - member.speed * 9) * dt;
          member.y = Math.max(0.001, member.y + member.speed * dt);
        } else if (member.y > 0 || member.speed > 0) {
          member.speed -= 11 * dt;
          member.y += member.speed * dt;
          if (member.y <= 0) {
            member.y = member.speed = 0;
            member.squash.kick(-5);
          }
        }
        const { man, tall, y, squash } = member;
        const s = squash.step(dt);
        man.group.position.y = y;
        man.group.scale.set(tall * (1 - s * 0.35), tall * (1 + s * 0.6), tall * (1 - s * 0.35));
      }
      for (const slide of trays) slide.step(dt);
      for (let n = 0; n < shut.length; n++) {
        if (shut[n]! <= 0) continue;
        shut[n]! -= dt;
        if (shut[n]! <= 0) trays[n]!.target = 0;
      }
      tick.step(dt);
      crank.step(dt);
      if (roll >= 0) {
        roll += dt;
        if (roll > ROLL.last) roll = -1;
      }
      poseStack(dt, time, explode, travel, gaze.y);
      lampMesh.instanceMatrix.needsUpdate = true;

      rush = Math.max(0, rush - dt * 0.55);
      if (!onTwos) return;
      const pace = reducedMotion ? 0 : (1 + rush * 6) / 12;
      travelled.value += pace * 0.55;
      tubeRun += pace * 4.4;
      inkAngle -= (pace * 0.55) / INKER.r;
      bladeAngle -= pace * 0.8;
      rayAngle += pace * 0.12;
      films[4]!.part!.rotation.z = bladeAngle;
      films[0]!.part!.rotation.z = rayAngle;
      films[11]!.part!.scale.y = reducedMotion ? 1 : 0.62 + 0.5 * sin(time * 5.4);
      for (let i = 0; i < wheels.length; i++) {
        const { x, y, z, deep, spin } = wheels[i]!;
        const r = wheels[i]!.r * pop(since, 0.4);
        // Le carrucole del binario girano solo quando il loro foglio si sposta.
        const hung = i - wheels.length + COUNT;
        if (hung < 0) put(wheelMesh, i, x, y, z, 0, 0, (-spin * travelled.value) / Math.max(r, 0.12), r, r, deep);
        else put(wheelMesh, i, x * fit, y * fit + railY, REF + (z - REF) * fit, 0, 0, pose[hung]!.x * 6, r * fit, r * fit, deep);
      }
      const swell = Math.max(0.6, 1 + crank.value * 0.62);
      for (let i = 0; i < INKER.at.length; i++) {
        put(inkerMesh, i, INKER.at[i]!, INKER.y + (swell - 1) * INKER.r, INKER.z, 0, 0, inkAngle + i, INKER.r * swell, INKER.r * swell, swell);
      }
      wheelMesh.instanceMatrix.needsUpdate = inkerMesh.instanceMatrix.needsUpdate = true;

      // La lancetta scatta una tacca al secondo.
      const now = Math.floor(time);
      if (now !== seconds) {
        seconds = now;
        tick.target -= TAU / COUNT;
      }
      needle.group.rotation.z = reducedMotion ? 0 : tick.value;
      runSheets(time, since);

      // Le spie del contagiri: una tacca accesa per ogni foglio già toccato.
      dial.group.updateWorldMatrix(true, false);
      for (let index = 0; index < COUNT; index++) {
        const { lamp } = sheets[index]!;
        const a = (index / COUNT) * TAU;
        const bulb = Math.max(0.0001, lamp.value * 0.06);
        matrix.compose(spot.set(sin(a) * 0.252, DIAL_Y + cos(a) * 0.252, 0.118), turned.setFromEuler(angles.set(0, 0, -a)), size.set(bulb, bulb, 0.4));
        lampMesh.setMatrixAt(COUNT + index, matrix.premultiply(dial.group.matrixWorld));
      }

      // ---- cassetti
      for (let n = 0; n < trays.length; n++) put(drawer, n, 0, -0.26 - n * CHEST.row, 0.1 + trays[n]!.value * 0.95, trays[n]!.value * 0.05, 0, 0, 1);
      drawer.instanceMatrix.needsUpdate = true;
      foremanHead.group.rotation.set(reducedMotion ? 0 : sin(time * 1.3) * 0.06, clamp(-0.2 + gaze.x * 0.5 * presence, -0.7, 0.6), 0.05 * sin(time * 0.9));
      packerHead.group.rotation.set(reducedMotion ? 0 : 0.05 + sin(time * 1.1 + 2) * 0.05, clamp(gaze.x * 0.7 * presence, -0.7, 0.7), 0.04 * sin(time * 0.8));
    },
    onEvent(event) {
      if (event.type !== 'sfx' || event.id !== 'paper_slide' || print >= 0) return;
      // Come sulla pressa: il foglio di fondo passa davanti a tutti.
      shuffle = reducedMotion ? -1 : 0;
      reseat(sheets.find((sheet) => sheet.seat === 0)!, COUNT - 1);
    },
    onImpact(_origin, strength) {
      if (print >= 0) return;
      punch.kick(5 * strength);
      if (strength > 0.6) {
        // La pressa unisce i fogli, e nell'ordine giusto.
        restore();
        press.target = 1;
        hold = 0.7;
        for (const member of crew) leap(member, 2.4);
      } else if (!reducedMotion) burst.kick(9);
    },
    onTap(name, point) {
      const sheet = find(name);
      if (sheet) {
        if (sheet.turn >= 0 || print >= 0) return;
        sheet.touched = true;
        sheet.lamp.target = 1;
        if (reducedMotion) {
          reseat(sheet, sheet.seat === COUNT - 1 ? 0 : COUNT - 1);
          if (sheets.every((other) => other.touched)) print = 0;
        } else {
          sheet.turn = 0;
          sheet.lift.target = 1;
        }
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.5, rate: 0.85 + sheet.index * 0.04 });
      } else if (name === 'contagiri') {
        restore();
        if (!reducedMotion) shuffle = 0;
        tick.kick(-14);
        emit({ type: 'sfx', id: 'crown_tick', gain: 0.6 });
      } else if (name === 'rulli') {
        rush = 1;
        if (!reducedMotion) {
          roll = 0;
          rollFrom = INKER.at[point.x > 1 ? 1 : 0]!;
          crank.kick(12);
          leap(crew[point.x > 1 ? 1 : 0]!, 2.4);
        }
        emit({ type: 'sfx', id: 'dial_click', gain: 0.5, rate: 0.8 });
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.45, rate: 1.25 });
      } else if (name === 'cassettiera') {
        const n = clamp(Math.round((CHEST.y - 0.26 - point.y) / CHEST.row), 0, CHEST.rows - 1);
        trays[n]!.target = 1;
        shut[n] = 2.4;
        leap(crew[1]!, 3);
        fling(spot.set(CHEST.x - 0.3, CHEST.y - 0.1 - n * CHEST.row, CHEST.z + 0.95), 12, [-6.2, 4.6, 0.1], 3, 0.92, false);
        emit({ type: 'sfx', id: 'plate_slide', gain: 0.5 });
      } else if (untie < 0) {
        untie = 0;
        loosen.target = 1;
        emit({ type: 'sfx', id: 'wood_block', gain: 0.4, rate: 1.2 });
      }
    },
    onEnter() {
      reset();
      restore();
      for (const sheet of sheets) {
        sheet.place.snap(sheet.index);
        sheet.drop.snap(0);
        sheet.lift.snap(0);
        sheet.lamp.snap(0);
        sheet.wait = 0;
      }
      untie = roll = -1;
      rush = 0;
      loosen.snap(0);
      hinge.snap(0);
      shut.fill(0);
      for (const slide of trays) slide.snap(0);
      for (const flyer of flyers) flyer.age = 9;
    },
    dispose: () => atlas.dispose(),
  };
}

// ------------------------------------------------------------------ la giornata, foglio per foglio

interface Film {
  piece: SetPiece;
  name: string;
  /** Il centro della figura, attorno a cui il foglio gira, e quanto cresce quando viene avanti. */
  core: Pt;
  grow: number;
  /** Ciò che si muove da solo: raggi, pale, ala. */
  part: THREE.Group | null;
}

/** Disegna i dodici fogli. `cast` riceve le sagome che fanno ombra. */
function drawDay(kit: SetKit, cast: (index: number, points: readonly Pt[]) => void): Film[] {
  const films: Film[] = [];
  /** `ink` è il segno della figura: i dettagli che lo condividono restano macchie di colore, senza contorno. */
  const film = (name: string, label: string, core: Pt, grow: number, draw: (piece: SetPiece, index: number, ink: number) => SetPiece | void): void => {
    const index = films.length;
    const piece = kit.piece(name, { entrance: 'drop', delay: 0.1 + index * 0.055, loose: 0.35, tap: label });
    frame(kit, piece, index);
    const part = draw(piece, index, kit.nextSeed());
    films.push({ piece, name, core, grow, part: part ? part.group : null });
  };
  const { left, right, bottom } = FILM;
  const spot = { deep: 0.0024, bevel: 0 };

  film('sole', 'Sposta il sole', SUN, 0.4, (piece, index, ink) => {
    const rays = piece.moving('raggi', [SUN[0], SUN[1], 0]);
    for (const [i, ray] of star(16, 0.18, (i) => (i % 2 ? 0.226 : 0.272), 0.09).entries()) cut(rays, ray, 'tint3', { tone: i % 2 ? 0.34 : 0.06 });
    const ball = circlePoints(0.152, 56, SUN[0], SUN[1]);
    cut(piece, ball, 'tint3', { tone: -0.12, deep: 0.014, bevel: 0.004, outline: ink });
    cut(piece, circlePoints(0.125, 48, SUN[0] - 0.008, SUN[1] + 0.008), 'tint3', { tone: 0, up: 0.014, outline: ink, ...spot });
    cut(piece, circlePoints(0.084, 40, SUN[0] - 0.02, SUN[1] + 0.02), 'copper', { tone: 0.3, up: 0.0165, outline: ink, ...spot });
    cast(index, ball);
    return rays;
  });

  film('montagne', 'Sposta le montagne', [-0.12, -0.12], 0.14, (piece, index) => {
    const base = -0.42;
    const peak = (x: number, top: number, wl: number, wr: number, tone: number): void => {
      const ink = kit.nextSeed();
      const tall = top - base;
      const fold: Pt[] = [[x + 0.02, top - tall * 0.24], [x - 0.018, top - tall * 0.46], [x + 0.045, top - tall * 0.7], [x + 0.01, base]];
      const lift = 0.002 * (films.length + 1) + (x + 1) * 0.0016;
      cut(piece, [[x - wl, base], [x, top], ...fold], 'accent', { tone: tone - 0.36, up: lift, outline: ink });
      cut(piece, [[x, top], [x + wr, base], ...[...fold].reverse()], 'tint1', { tone: tone - 0.04, up: lift, outline: ink });
      const snow = tall * 0.29;
      const [l, r] = [(wl * snow) / tall, (wr * snow) / tall];
      const cap = kit.nextSeed();
      const bright: Pt[] = [[x - l, top - snow], [x, top + 0.002], [x + 0.012, top - snow * 0.7], [x - l * 0.25, top - snow * 0.82], [x - l * 0.5, top - snow * 1.18]];
      const shaded: Pt[] = [[x, top + 0.002], [x + r, top - snow], [x + r * 0.62, top - snow * 0.86], [x + r * 0.4, top - snow * 1.22], [x + 0.012, top - snow * 0.7]];
      cut(piece, bright, 'tint2', { tone: 0.1, up: lift + 0.009, outline: cap, ...spot });
      cut(piece, shaded, 'accent', { tone: 0.12, up: lift + 0.009, outline: cap, ...spot });
    };
    peak(-0.16, 0.06, 0.34, 0.36, -0.02);
    peak(0.34, 0.12, 0.36, 0.32, 0);
    peak(-0.5, 0.19, 0.36, 0.34, 0.04);
    peak(-0.9, 0.05, 0.12, 0.34, 0.07);
    cast(index, [
      [left + 0.01, base], [left + 0.01, -0.02], [-0.9, 0.05], [-0.77, -0.07], [-0.5, 0.19], [-0.29, -0.06], [-0.16, 0.06], [0.06, -0.12], [0.34, 0.12], [0.66, base],
    ]);
  });

  film('nuvole', 'Sposta le nuvole', [0.02, 0.5], 0.2, (piece, index) => {
    const puff = (center: Pt, lobes: readonly (readonly [number, number, number])[], tone: number): void => {
      const ink = kit.nextSeed();
      const outline = cloud(center, lobes);
      cut(piece, outline, 'accent', { tone, deep: 0.012, bevel: 0.004, outline: ink });
      const belly = cloud([center[0] + 0.02, center[1] + 0.004], lobes.map(([x, y, r]) => [x * 0.94, y * 0.3, r * 0.62]));
      cut(piece, belly, 'accent', { tone: tone - 0.26, up: 0.012, outline: ink, ...spot });
      cast(index, outline);
    };
    puff([0.02, 0.42], [[-0.36, 0, 0.09], [-0.22, 0.05, 0.13], [-0.02, 0.09, 0.18], [0.18, 0.05, 0.14], [0.33, 0, 0.1]], 0.34);
    puff([0.74, 0.3], [[-0.17, 0, 0.06], [-0.05, 0.03, 0.1], [0.1, 0.01, 0.075]], 0.3);
    puff([-0.8, 0.24], [[-0.12, 0, 0.05], [0, 0.03, 0.085], [0.12, 0, 0.055]], 0.26);
  });

  film('colline', 'Sposta le colline', [0, -0.32], 0.1, (piece, index, ink) => {
    const top: Pt[] = [
      [left, -0.27], [-0.8, -0.2], [-0.55, -0.25], [-0.3, -0.19], [0, -0.26], [0.3, -0.21], [0.55, -0.265], [0.8, -0.23], [right, -0.28],
    ];
    cut(piece, ridge(top, -0.5), 'accent', { tone: -0.12, outline: ink });
    // I campi: terrazze che seguono il crinale, sempre più larghe. Sono macchie, non linee.
    const terraces: readonly (readonly [number, number])[] = [[0.026, -0.4], [0.05, -0.2], [0.085, -0.46], [0.122, -0.26], [0.17, -0.5]];
    for (const [i, [down, tone]] of terraces.entries()) {
      const line = top.map(([x, y]): Pt => [x * 0.996, Math.max(-0.485, y * (1 - i * 0.03) - down - sin(x * 7 + i) * 0.007)]);
      cut(piece, ridge(line, -0.496), 'accent', { tone, up: 0.0088 + i * 0.0012, outline: ink, ...spot });
    }
    const grove = kit.nextSeed();
    for (const [x, y, h] of [
      [-0.6, -0.245, 0.09], [-0.565, -0.25, 0.115], [-0.53, -0.25, 0.08], [0.06, -0.25, 0.08], [0.1, -0.245, 0.11], [0.93, -0.262, 0.1], [0.965, -0.27, 0.07],
    ] as const) {
      const cypress = curve([[x, y], [x + h * 0.17, y + h * 0.3], [x, y + h], [x - h * 0.17, y + h * 0.3]], 16, true);
      cut(piece, cypress, 'secondary', { tone: 0.12, up: -0.004, deep: 0.006, outline: grove });
    }
    cast(index, ridge(top, -0.5));
  });

  film('mulino', 'Sposta il mulino', [0.575, -0.16], 0.6, (piece, index, ink) => {
    const [x, y] = [0.575, -0.285];
    const tower: Pt[] = [[x - 0.052, y], [x + 0.052, y], [x + 0.032, y + 0.155], [x - 0.032, y + 0.155]];
    cut(piece, tower, 'tint2', { tone: 0.1, deep: 0.014, bevel: 0.004, outline: ink });
    cut(piece, [[x + 0.012, y], [x + 0.052, y], [x + 0.032, y + 0.155], [x + 0.008, y + 0.155]], 'accent', { tone: -0.14, up: 0.0135, outline: ink, ...spot });
    cut(piece, cloud([x, y + 0.15], [[0, 0, 0.043]], 20), 'secondary', { tone: 0.1, deep: 0.016, bevel: 0.003 });
    cut(piece, cloud([x - 0.004, y + 0.03], [[0, 0, 0.015]], 12), 'secondary', { up: 0.015, outline: ink, ...spot });
    cut(piece, rect(x - 0.019, y + 0.002, x + 0.011, y + 0.031), 'secondary', { up: 0.015, outline: ink, ...spot });
    cut(piece, rect(x - 0.012, y + 0.085, x + 0.004, y + 0.108), 'secondary', { up: 0.015, outline: ink, ...spot });
    const blades = piece.moving('pale', [x, y + 0.165, 0.02]);
    for (let i = 0; i < 4; i++) {
      const a = (i * PI) / 2;
      const sail = kit.nextSeed();
      const turn = (points: readonly Pt[]): Pt[] => points.map(([px, py]): Pt => [px * cos(a) - py * sin(a), px * sin(a) + py * cos(a)]);
      cut(blades, turn([[-0.005, 0], [0.005, 0], [0.005, 0.15], [-0.005, 0.15]]), 'secondary', { deep: 0.005, bevel: 0 });
      cut(blades, turn([[0.006, 0.032], [0.04, 0.038], [0.046, 0.146], [0.006, 0.146]]), 'tint3', { tone: i % 2 ? 0.12 : -0.08, deep: 0.003, bevel: 0, outline: sail });
      for (const h of [0.064, 0.09, 0.116]) cut(blades, turn(rect(0.006, h, 0.043, h + 0.005)), 'chalk', { up: 0.0022, outline: sail, ...spot });
    }
    cut(blades, circlePoints(0.014, 14), 'chalk', { up: 0.004, deep: 0.006, bevel: 0.002 });
    cast(index, tower);
    return blades;
  });

  film('collina', 'Sposta la collina', [-0.3, -0.42], 0.1, (piece, index, ink) => {
    const top: Pt[] = [
      [left, -0.255], [-0.86, -0.215], [-0.66, -0.262], [-0.42, -0.345], [-0.1, -0.4], [0.25, -0.415], [0.55, -0.385], [0.8, -0.335], [right, -0.325],
    ];
    const hill = ridge(top, bottom);
    cut(piece, hill, 'accent', { tone: -0.04, deep: 0.014, bevel: 0.004, outline: ink });
    cut(piece, strip(curve(top.map(([x, y]) => [x * 0.994, y - 0.011]), 44), 0.013), 'accent', { tone: 0.32, up: 0.0135, outline: ink, ...spot });
    // L'ombra lunga in basso, e il sentiero che scende dalla porta di casa verso la pressa.
    for (const shade of [
      [[left + 0.006, -0.42], [-0.82, -0.4], [-0.66, -0.44], [-0.5, -0.482]],
      [[0.36, -0.488], [0.56, -0.44], [0.8, -0.415], [right - 0.006, -0.42]],
    ] as const) cut(piece, ridge(shade, bottom + 0.004, 20), 'accent', { tone: -0.24, up: 0.0135, outline: ink, ...spot });
    const lane = curve([[-0.862, -0.23], [-0.84, -0.27], [-0.75, -0.305], [-0.735, -0.35], [-0.6, -0.39], [-0.5, -0.44], [-0.42, bottom + 0.004]], 34);
    cut(piece, strip(lane, (t) => 0.016 + t * 0.075), 'tint2', { tone: 0.05, up: 0.0155, outline: ink, ...spot });
    const blades: readonly Pt[] = [[-0.012, 0], [-0.018, 0.024], [-0.004, 0.009], [0, 0.034], [0.005, 0.009], [0.019, 0.021], [0.012, 0]];
    for (const [x, y, k] of [
      [-0.94, -0.31, 1], [-0.92, -0.39, 1.3], [-0.68, -0.32, 1], [-0.86, -0.45, 1.4], [-0.62, -0.46, 1.4],
      [0.6, -0.45, 1.3], [0.79, -0.39, 1.1], [0.95, -0.4, 1.2], [0.72, -0.47, 1.4], [0.9, -0.46, 1.4],
    ] as const) cut(piece, blades.map(([px, py]): Pt => [x + px * k, y + py * k]), 'tint1', { tone: -0.02, up: 0.0165, outline: ink, ...spot });
    for (const [x, y, k] of [
      [-0.93, -0.345, 1], [-0.95, -0.44, 1.2], [-0.8, -0.36, 1.1], [-0.7, -0.42, 1.2], [-0.655, -0.375, 1],
      [0.66, -0.415, 1.1], [0.84, -0.42, 1.1], [0.58, -0.47, 1.2], [0.94, -0.44, 1.2],
    ] as const) {
      const petals = circlePoints(0.0085 * k, 5).map(([px, py]) => [px!, py!, 0.0072 * k] as const);
      cut(piece, clump(petals, [x, y], 20), 'tint3', { tone: 0.05, up: 0.0165, outline: ink, ...spot });
      cut(piece, circlePoints(0.005 * k, 8, x, y), 'chalk', { up: 0.0185, outline: ink, ...spot });
    }
    cast(index, hill);
  });

  film('casa', 'Sposta la casa', [-0.81, -0.14], 0.6, (piece, index, ink) => {
    const [x, y] = [-0.862, -0.236];
    const roof = kit.nextSeed();
    const wing: Pt[] = [[x + 0.02, y], [x + 0.165, y], [x + 0.165, y + 0.075], [x + 0.02, y + 0.075]];
    cut(piece, wing, 'accent', { tone: 0.18, deep: 0.01, bevel: 0.002 });
    const lowRoof: Pt[] = [[x + 0.02, y + 0.068], [x + 0.182, y + 0.068], [x + 0.15, y + 0.142], [x + 0.02, y + 0.142]];
    cut(piece, lowRoof, 'tint3', { tone: -0.12, up: 0.004, deep: 0.01, bevel: 0.002, outline: roof });
    for (let i = 0; i < 3; i++) {
      const h = y + 0.087 + i * 0.019;
      cut(piece, strip([[x + 0.075 + i * 0.006, h], [x + 0.176 - i * 0.009, h]], 0.0045), 'tint3', { tone: -0.4, up: 0.0145, outline: roof, ...spot });
    }
    cut(piece, rect(x + 0.108, y + 0.12, x + 0.133, y + 0.182), 'copper', { tone: -0.2, up: 0, deep: 0.012, bevel: 0.002 });
    cut(piece, rect(x + 0.102, y + 0.178, x + 0.139, y + 0.19), 'secondary', { up: -0.001, deep: 0.015, bevel: 0.002 });
    const gable: Pt[] = [[x - 0.066, y], [x + 0.066, y], [x + 0.066, y + 0.09], [x, y + 0.178], [x - 0.066, y + 0.09]];
    cut(piece, gable, 'tint2', { tone: 0.16, up: 0.006, deep: 0.012, bevel: 0.002, outline: ink });
    for (const side of [-1, 1]) {
      const slope: Pt[] = [[x + side * 0.092, y + 0.072], [x + side * 0.076, y + 0.058], [x, y + 0.166], [x, y + 0.204]];
      cut(piece, slope, 'tint3', { tone: side < 0 ? 0.08 : -0.1, up: 0.014, deep: 0.01, bevel: 0.002 });
    }
    cut(piece, cloud([x, y + 0.044], [[0, 0, 0.019]], 12), 'secondary', { up: 0.018, outline: ink, ...spot });
    cut(piece, rect(x - 0.019, y + 0.002, x + 0.019, y + 0.046), 'secondary', { up: 0.018, outline: ink, ...spot });
    cut(piece, circlePoints(0.0036, 8, x + 0.01, y + 0.026), 'tint3', { up: 0.0205, outline: ink, ...spot });
    cut(piece, circlePoints(0.018, 20, x, y + 0.115), 'secondary', { up: 0.018, outline: ink, ...spot });
    cut(piece, circlePoints(0.0125, 16, x, y + 0.115), 'tint3', { tone: 0.42, up: 0.0205, glow: 0.7, outline: ink, ...spot });
    for (const dx of [0.092, 0.135]) {
      cut(piece, rect(x + dx - 0.0145, y + 0.017, x + dx + 0.0145, y + 0.055), 'secondary', { up: 0.01, outline: ink, ...spot });
      cut(piece, rect(x + dx - 0.0095, y + 0.022, x + dx + 0.0095, y + 0.05), 'tint3', { tone: 0.42, up: 0.0125, glow: 0.7, outline: ink, ...spot });
    }
    cast(index, [[x - 0.088, y], [x + 0.165, y], [x + 0.182, y + 0.068], [x + 0.15, y + 0.142], [x + 0.04, y + 0.142], [x, y + 0.2], [x - 0.088, y + 0.075]]);
  });

  film('fumo', 'Sposta il fumo', [-0.6, 0.14], 0.35, (piece, index, ink) => {
    // Un pennacchio solo, gonfio a sbuffi: esce dal comignolo e si allarga verso il centro.
    const line = curve([[-0.742, -0.05], [-0.738, 0.02], [-0.712, 0.095], [-0.66, 0.175], [-0.58, 0.25], [-0.47, 0.305], [-0.35, 0.33]], 64);
    const swell = (grow: number, shift: number) => (t: number): number =>
      (0.018 + grow * t ** 0.8) * (1 + 0.24 * Math.abs(sin((t + shift) * PI * 6))) * Math.sqrt(1 - clamp((t - 0.9) / 0.1, 0, 1) ** 2);
    const drift = (_x: number, y: number): number => clamp((y + 0.05) * 0.05, 0, 0.018);
    const plume = strip(line, swell(0.1, 0));
    cut(piece, plume, 'accent', { tone: 0.28, deep: 0.008, bevel: 0, outline: ink, sway: drift });
    const crest = line.map(([x, y], i): Pt => [x - 0.012 * (i / 64), y + 0.012 * (i / 64)]);
    cut(piece, strip(crest, swell(0.062, 0.02)), 'tint2', { tone: 0.3, up: 0.008, outline: ink, sway: drift, ...spot });
    cast(index, strip(line.slice(10), swell(0.1, 0)));
  });

  film('albero', "Sposta l'albero", [0.885, -0.24], 0.7, (piece, index) => {
    const [x, y] = [0.885, -0.345];
    const leaves = kit.nextSeed();
    const trunk: readonly Pt[] = [[-0.026, -0.004], [0.026, -0.004], [0.012, 0.03], [0.013, 0.075], [0.034, 0.12], [-0.034, 0.12], [-0.012, 0.075], [-0.012, 0.03]];
    cut(piece, trunk.map(([px, py]): Pt => [x + px, y + py]), 'copper', { tone: -0.42 });
    const crown = clump([[0, 0, 0.062], [-0.052, 0, 0.044], [0.05, -0.004, 0.045], [0.024, 0.048, 0.048], [-0.028, 0.05, 0.046]], [x, y + 0.148], 48);
    const middle = clump([[0, 0, 0.044], [0.036, 0.016, 0.036], [-0.026, 0.02, 0.034], [0.01, 0.034, 0.034]], [x - 0.016, y + 0.168], 36);
    const light = clump([[0, 0, 0.024], [0.02, 0.01, 0.019], [-0.016, 0.012, 0.018]], [x - 0.026, y + 0.192], 24);
    cut(piece, crown, 'tint1', { tone: 0.06, up: 0.004, deep: 0.012, bevel: 0.004, outline: leaves });
    cut(piece, middle, 'accent', { tone: -0.3, up: 0.0155, outline: leaves, ...spot });
    cut(piece, light, 'accent', { tone: 0.02, up: 0.0178, outline: leaves, ...spot });
    for (const [dx, dy] of [
      [-0.058, 0.13], [-0.014, 0.128], [0.03, 0.118], [0.066, 0.152], [0.018, 0.168], [-0.04, 0.168], [0.046, 0.2], [-0.002, 0.212],
    ] as const) cut(piece, circlePoints(0.0105, 14, x + dx, y + dy), 'tint3', { tone: 0.02, up: 0.02, outline: leaves, ...spot });
    cast(index, crown);
  });

  film('bambino', 'Sposta il bambino', [-0.632, -0.21], 1, (piece, index, ink) => {
    const [x, y] = [-0.632, -0.29];
    for (const [dx, lean] of [[-0.012, -0.008], [0.012, 0.01]] as const) {
      const leg = strip([[x + dx, y + 0.004], [x + dx * 0.7, y + 0.045]], 0.014);
      cut(piece, leg, 'secondary', { deep: 0.006, bevel: 0.001, outline: ink });
      cut(piece, rect(x + dx + lean - 0.011, y - 0.002, x + dx + lean + 0.013, y + 0.008), 'rubber', { up: 0.001, deep: 0.007, bevel: 0.001, outline: ink });
    }
    const coat: Pt[] = [[x - 0.028, y + 0.038], [x + 0.028, y + 0.038], [x + 0.015, y + 0.09], [x - 0.015, y + 0.09]];
    const sleeve = kit.nextSeed();
    cut(piece, coat, 'tint3', { tone: 0.04, up: 0.004, deep: 0.008, bevel: 0.002 });
    for (const arm of [
      [[x + 0.01, y + 0.083], [x + 0.03, y + 0.1], [x + 0.036, y + 0.128]],
      [[x - 0.012, y + 0.082], [x - 0.032, y + 0.068], [x - 0.034, y + 0.05]],
    ] as const) cut(piece, strip(arm, 0.0115), 'tint3', { tone: -0.12, up: 0.003, deep: 0.007, bevel: 0.001, outline: sleeve });
    const face = kit.nextSeed();
    cut(piece, circlePoints(0.0235, 22, x, y + 0.108), 'cream', { tone: -0.02, up: 0.006, deep: 0.008, bevel: 0.002, outline: face });
    // Il cappello di carta degli stampatori.
    const hat: Pt[] = [[x - 0.037, y + 0.114], [x + 0.035, y + 0.12], [x + 0.019, y + 0.132], [x - 0.002, y + 0.157], [x - 0.021, y + 0.128]];
    cut(piece, hat, 'chalk', { tone: 0.2, up: 0.012, deep: 0.006, bevel: 0.001 });
    const scarf = strip(curve([[x - 0.012, y + 0.087], [x - 0.04, y + 0.089], [x - 0.062, y + 0.08], [x - 0.085, y + 0.088]], 12), 0.0125);
    cut(piece, scarf, 'tint2', { tone: 0.2, up: 0.006, deep: 0.004, bevel: 0, sway: (px) => clamp((x - px) * 0.12, 0, 0.02) });
    for (const dx of [-0.007, 0.009]) cut(piece, circlePoints(0.0028, 8, x + dx, y + 0.108), 'rubber', { up: 0.0142, outline: face, ...spot });
    cast(index, [[x - 0.027, y], [x + 0.027, y], [x + 0.024, y + 0.1], [x, y + 0.15], [x - 0.024, y + 0.1]]);
  });

  film('aquilone', "Sposta l'aquilone", [-0.68, 0.45], 0.5, (piece, index) => {
    const [kx, ky] = [-0.69, 0.575];
    cut(piece, strip(curve([[-0.596, -0.164], [-0.585, 0.05], [-0.61, 0.3], [kx + 0.004, ky - 0.02]], 24), 0.0042), 'secondary', { tone: -0.3, deep: 0.003, bevel: 0 });
    const [w, h] = [0.064, 0.088];
    const parts: readonly [Pt[], SlotName, number][] = [
      [[[kx, ky], [kx, ky + h], [kx - w, ky + 0.012]], 'tint3', 0.08],
      [[[kx, ky], [kx + w, ky + 0.012], [kx, ky + h]], 'tint2', 0.2],
      [[[kx, ky], [kx - w, ky + 0.012], [kx, ky - h]], 'secondary', 0.1],
      [[[kx, ky], [kx, ky - h], [kx + w, ky + 0.012]], 'tint3', -0.12],
    ];
    for (const [points, slot, tone] of parts) cut(piece, points, slot, { tone, up: 0.003, deep: 0.006, bevel: 0.001 });
    const tail = curve([[kx, ky - h], [kx - 0.03, ky - 0.13], [kx + 0.015, ky - 0.18], [kx - 0.02, ky - 0.235], [kx + 0.02, ky - 0.285]], 26);
    const loose = (_x: number, y: number): number => clamp((ky - h - y) * 0.09, 0, 0.02);
    cut(piece, strip(tail, 0.004), 'secondary', { deep: 0.003, bevel: 0, sway: loose });
    for (const [i, at] of [6, 12, 18, 24].entries()) {
      const [x, y] = tail[at]!;
      const bow = kit.nextSeed();
      for (const wide of [-0.023, 0.023]) {
        cut(piece, [[x + wide, y + 0.013], [x, y], [x + wide, y - 0.013]], i % 2 ? 'tint2' : 'tint3', { up: 0.002, deep: 0.004, bevel: 0, sway: loose, outline: bow });
      }
    }
    cast(index, [[kx, ky + h], [kx + w, ky + 0.012], [kx, ky - h], [kx - w, ky + 0.012]]);
  });

  film('uccello', "Sposta l'uccello", [0.71, -0.36], 0.7, (piece, index, ink) => {
    // Un gabbiano grasso che arriva in planata: nel becco porta un foglio appena preso dalla rete.
    const [x, y, k] = [0.7, -0.375, 1.16];
    const place = (points: readonly Pt[]): Pt[] => points.map(([px, py]): Pt => [x + px * k, y + py * k]);
    const body = curve(place([
      [-0.09, 0.012], [-0.06, -0.018], [0, -0.032], [0.045, -0.014], [0.055, 0.018], [0.07, 0.05], [0.058, 0.07], [0.036, 0.058], [0.03, 0.026], [-0.02, 0.02],
    ]), 44, true);
    cut(piece, body, 'chalk', { tone: 0.2, deep: 0.012, bevel: 0.003, outline: ink });
    cut(piece, place([[0.066, 0.064], [0.11, 0.049], [0.066, 0.04]]), 'tint3', { up: 0.002, deep: 0.009, bevel: 0.001 });
    cut(piece, circlePoints(0.0062, 10, x + 0.054 * k, y + 0.053 * k), 'rubber', { up: 0.0125, outline: ink, ...spot });
    const letter = kit.nextSeed();
    cut(piece, place([[0.088, 0.052], [0.152, 0.04], [0.143, -0.006], [0.079, 0.007]]), 'tint2', { tone: 0.2, up: 0.006, deep: 0.004, bevel: 0, outline: letter });
    cut(piece, circlePoints(0.013, 14, x + 0.115 * k, y + 0.024 * k), 'tint3', { up: 0.0102, outline: letter, ...spot });
    const wing = piece.moving('ala', [x - 0.012 * k, y + 0.012 * k, 0.014]);
    const feather = curve([[0.03, -0.005], [0.014, 0.046], [-0.034, 0.095], [-0.072, 0.102], [-0.067, 0.058], [-0.046, 0.011], [-0.016, -0.009]], 24, true);
    cut(wing, feather, 'accent', { tone: 0.3, deep: 0.006, bevel: 0.002 });
    cast(index, body);
    return wing;
  });
  return films;
}

/** La pellicola: orlo, barra, crocini di registro, funi e cartellino col numero. */
function frame(kit: SetKit, piece: SetPiece, index: number): void {
  const { left, right, bottom, top } = FILM;
  const edge = 0.0085;
  const outline = kit.nextSeed();
  // Una scala di tinta dal fondo al davanti: quando la pila si apre si legge l'ordine.
  const shade = lerp(-0.62, 0.42, index / (COUNT - 1));
  const [w, h] = [right - left, top - bottom];
  const [cx, cy] = [(left + right) / 2, (top + bottom) / 2];
  for (const [x, y, sx, sy] of [[cx, bottom + edge / 2, w, edge], [left + edge / 2, cy, edge, h], [right - edge / 2, cy, edge, h]] as const) {
    piece.add(sunlit(new THREE.BoxGeometry(sx, sy, 0.007)), 'accent', { at: [x, y, 0], tone: shade + 0.14, outline });
  }
  piece.add(sunlit(box(w + 0.02, 0.022, 0.012, 0.004)), 'accent', { at: [cx, top, 0], tone: shade });
  // I crocini stanno sul primo e sull'ultimo foglio: coincidono solo quando la pila è a registro.
  const cross = kit.nextSeed();
  if (index % (COUNT - 1) === 0) for (const x of [left + 0.045, right - 0.045]) for (const y of [bottom + 0.045, top - 0.055]) {
    piece.add(new THREE.BoxGeometry(0.044, 0.0036, 0.003), 'secondary', { at: [x, y, 0], outline: cross });
    piece.add(new THREE.BoxGeometry(0.0036, 0.044, 0.003), 'secondary', { at: [x, y, 0], outline: cross });
    piece.add(new THREE.RingGeometry(0.0115, 0.0152, 20), 'secondary', { at: [x, y, 0.0015], outline: cross });
  }
  const x = tagX(index);
  for (const at of [x, -x]) {
    piece.add(new THREE.BoxGeometry(0.0045, 1.5, 0.003), 'secondary', { at: [at, top + 0.75, -0.002], tone: -0.1 });
    piece.add(box(0.022, 0.034, 0.018, 0.003), 'tint3', { at: [at, top + 0.004, 0.002], tone: -0.05 });
  }
  const plate = kit.nextSeed();
  piece.add(sunlit(extrude(chamferRect(0.094, 0.096, 0.018), 0.008, 0.002)), 'tint2', { at: [x, TAG_Y, 0.004], outline: plate, tone: 0.2 });
  digits(piece, index + 1, [x, TAG_Y - 0.004], 0.054, 'secondary', 0.013, plate);
}

// ------------------------------------------------------------------ superfici scritte a mano

/** Cassettiere da stampatore: cassetti bassi e larghi, etichette, maniglie, una mensola ogni otto file e un pilastro ogni tre. */
function drawerWall(kit: SetKit): THREE.MeshBasicNodeMaterial {
  const [w, h] = [2.7, 0.78];
  const p = positionLocal.xy;
  const column = floor(p.x.div(w));
  const row = floor(p.y.div(h));
  const cu = fract(p.x.div(w));
  const cv = fract(p.y.div(h));
  const key = column.add(60).mul(131).add(row.add(80));
  const luck = hash(key);
  /** Ogni tanto un cassetto si apre o si chiude da solo: ognuno ha il suo turno, una dozzina di secondi. */
  const drawn = (k: typeof key): FloatNode => step(0.87, hash(k.add(floor(kit.time.mul(0.08).add(hash(k.add(311)).mul(9))).mul(17)))) as unknown as FloatNode;
  const inside = step(0.03, cu).mul(step(cu, 0.97)).mul(step(0.09, cv)).mul(step(cv, 0.93));
  const isOpen = drawn(key);
  const coverAbove = drawn(key.add(1)).mul(step(0.48, cv));
  const shelf = step(mod(row.add(80), 8), 0.5);
  const pillar = step(mod(column.add(60), 3), 0.5).mul(step(cu, 0.16));
  const block = (x: number, y: number, hw: number, hh: number): FloatNode => step(abs(cu.sub(x)), hw).mul(step(abs(cv.sub(y)), hh)) as unknown as FloatNode;
  const pair = (y: number, hw: number, hh: number): FloatNode => block(0.25, y, hw, hh).add(block(0.75, y, hw, hh)) as unknown as FloatNode;

  const tone = (slot: SlotName, value: number): Vec3Node => kit.tone(slot, value);
  const teal = (mint: number, petrol: number, k: number): Vec3Node => mix(tone('accent', mint), tone('tint1', petrol), k) as unknown as Vec3Node;
  let color = mix(teal(-0.4, -0.16, 0.82), teal(-0.34, -0.06, 0.56), luck.mul(0.8).add(isOpen.mul(0.4)).clamp(0, 1)) as unknown as Vec3Node;
  // Ogni tanto un cassetto ha il colore di quello che contiene.
  const rare = hash(key.add(977));
  color = mix(color, tone('tint3', -0.2), step(0.95, rare)) as unknown as Vec3Node;
  color = mix(color, tone('secondary', 0.08), step(0.84, rare).mul(step(rare, 0.95))) as unknown as Vec3Node;
  color = mix(color, tone('accent', -0.16), step(rare, 0.06)) as unknown as Vec3Node;
  // Labbro in luce sopra, ombra sotto, e l'ombra del cassetto aperto di sopra.
  color = mix(color, tone('accent', -0.22), step(0.86, cv).mul(0.5)) as unknown as Vec3Node;
  color = mix(color, tone('secondary', -0.35), max(step(cv, 0.2).mul(0.55), coverAbove.mul(0.7))) as unknown as Vec3Node;
  color = mix(color, tone('secondary', -0.35), pair(0.48, 0.05, 0.13)) as unknown as Vec3Node;
  color = mix(color, tone('copper', 0), pair(0.56, 0.05, 0.05)) as unknown as Vec3Node;
  color = mix(color, tone('tint2', -0.24), block(0.5, 0.52, 0.08, 0.15)) as unknown as Vec3Node;
  color = mix(tone('secondary', -0.35), color, inside) as unknown as Vec3Node;
  color = mix(color, mix(tone('secondary', -0.1), tone('tint1', 0.05), step(0.5, cv)), shelf) as unknown as Vec3Node;
  color = mix(color, mix(tone('tint1', 0), tone('secondary', -0.2), step(0.06, cu)), pillar) as unknown as Vec3Node;
  // La luce entra da sinistra in grandi lame oblique: il muro resta scuro perché davanti c'è una lastra accesa.
  const slant = kit.grain(vec2(p.x.mul(0.013).add(p.y.mul(0.012)), p.y.mul(0.002)) as unknown as Vec2Node).g;
  color = mix(color.mul(0.62), mix(color, tone('accent', -0.1), 0.16), smoothstep(0.47, 0.53, slant)) as unknown as Vec3Node;

  const material = kit.owns(new THREE.MeshBasicNodeMaterial());
  material.name = 'set-cassetti';
  material.colorNode = kit.materials.painted(color, color.mul(0.8) as unknown as Vec3Node, color.mul(0.55) as unknown as Vec3Node, 0, 0.7);
  // A gesso si vedono solo mensole e pilastri: cento cassetti in linea sarebbero un groviglio.
  material.mrtNode = kit.materials.layer('set', shelf.add(pillar.mul(2)).add(7) as unknown as FloatNode);
  return material;
}

/** Il visore: una lastra di luce con l'alba dentro. È il cielo della giornata. */
function viewer(kit: SetKit): THREE.MeshBasicNodeMaterial {
  const p = positionLocal.xy;
  const from = p.sub(vec2(SUN[0], SUN[1]));
  const d = length(from);
  const broad = kit.grain(p.mul(vec2(0.22, 0.55)) as unknown as Vec2Node);
  const fine = kit.grain(p.mul(vec2(0.7, 1.7)) as unknown as Vec2Node);
  const wobble = broad.g.sub(0.5).mul(0.24).add(fine.g.sub(0.5).mul(0.08));
  const teal = (petrol: number): Vec3Node => mix(kit.tone('accent'), kit.tone('tint1', 0.05), petrol) as unknown as Vec3Node;
  // Fasce di tempera: l'orizzonte è già chiaro, in alto è ancora notte. Dietro le lettere resta sempre un tono medio.
  let color = kit.tone('accent', 0.42);
  color = mix(color, kit.tone('accent', 0.2), smoothstep(-0.18, -0.14, p.y.add(wobble).sub(d.mul(0.09)))) as unknown as Vec3Node;
  for (const [at, petrol] of [[-0.04, 0], [0.09, 0.18], [0.22, 0.36], [0.37, 0.52], [0.53, 0.67], [0.7, 0.8]] as const) {
    color = mix(color, teal(petrol), smoothstep(at - 0.02, at + 0.02, p.y.add(wobble).sub(d.mul(0.09)))) as unknown as Vec3Node;
  }
  // Raggi larghi dal sole e aloni a gradini: portano l'occhio nella finestra di destra.
  const angle = from.y.atan(from.x).div(TAU);
  const beam = smoothstep(0.235, 0.265, fract(angle.mul(18).add(kit.time.mul(0.025))).sub(0.5).abs());
  color = mix(color, kit.tone('accent', 0.3), beam.mul(float(1).sub(smoothstep(0.25, 1.75, d))).mul(0.42)) as unknown as Vec3Node;
  const halo = (radius: number, slot: SlotName, value: number, power: number): void => {
    color = mix(color, kit.tone(slot, value), float(1).sub(smoothstep(radius - 0.006, radius + 0.006, d.add(wobble.mul(0.12)))).mul(power)) as unknown as Vec3Node;
  };
  halo(0.6, 'tint2', 0.1, 0.34);
  halo(0.44, 'copper', 0.62, 0.55);
  halo(0.31, 'copper', 0.3, 0.7);
  const washed = color.mul(broad.r.sub(0.5).mul(0.12).add(fine.g.sub(0.5).mul(0.08)).add(1)) as unknown as Vec3Node;
  return kit.custom(washed, { airy: false });
}

/** Tappetino da taglio: quadretti, la scala dei colori lungo il nastro e il grande crocino di registro sotto la pressa. */
function cuttingMat(kit: SetKit, at: Vec2Node, base: Vec3Node): Vec3Node {
  const line = (value: FloatNode, every: number, width: number): FloatNode => {
    const t = fract(value.div(every).add(0.5)).sub(0.5).abs().mul(every);
    return float(1).sub(smoothstep(width * 0.6, width, t)) as unknown as FloatNode;
  };
  const x = at.x as unknown as FloatNode;
  // Le coordinate del tappeto sono centrate sulla sua metà: qui `z` è la distanza dietro l'oggetto.
  const z = at.y.sub(MAT.z) as unknown as FloatNode;
  const gloss = kit.grain(vec2(x.mul(0.05), z.mul(0.3)) as unknown as Vec2Node).g;
  // Il visore acceso si specchia sul tappeto lucido: una pozza menta, e sotto il sole una arancio.
  const near = smoothstep(0.4, 3, z.add(gloss.sub(0.5).mul(1.6)));
  let color = mix(base, kit.tone('accent', -0.3), near.mul(smoothstep(5.2, 3.2, abs(x).add(gloss))).mul(0.42)) as unknown as Vec3Node;
  const ember = smoothstep(-0.2, 2.6, z.add(gloss.sub(0.5).mul(2))).mul(smoothstep(0.75, 0.45, abs(x.sub(2.62)).add(gloss.sub(0.5).mul(0.7))));
  color = mix(color, kit.tone('tint3', -0.12), ember.mul(0.5)) as unknown as Vec3Node;
  const thin = max(line(x, 0.5, 0.012), line(z, 0.5, 0.02));
  const bold = max(line(x, 2.5, 0.024), line(z, 2.5, 0.036));
  const ink = kit.tone('accent', -0.1);
  color = mix(color, ink, thin.mul(0.3)) as unknown as Vec3Node;
  color = mix(color, ink, bold.mul(0.65)) as unknown as Vec3Node;
  const d = length(vec2(x, z.sub(0.25)));
  const ring = max(smoothstep(0.05, 0.035, abs(d.sub(2.15))), smoothstep(0.035, 0.02, abs(d.sub(2.5))));
  color = mix(color, kit.tone('accent', 0), ring) as unknown as Vec3Node;
  // La scala dei colori: i quadretti con cui lo stampatore controlla gli inchiostri.
  const cell = x.div(0.34);
  const turn = mod(floor(cell).add(50), 5);
  let patch = kit.tone('accent', 0);
  for (const [i, slot, value] of [[1, 'tint3', 0], [2, 'tint2', 0], [3, 'secondary', -0.2], [4, 'tint1', 0.3]] as const) {
    patch = mix(patch, kit.tone(slot, value), step(abs(turn.sub(i)), 0.5)) as unknown as Vec3Node;
  }
  const bar = step(abs(z.sub(2.72)), 0.17).mul(step(0.1, fract(cell))).mul(step(fract(cell), 0.9));
  return mix(color, patch, bar) as unknown as Vec3Node;
}

/** Il materiale dei fogli piccoli: carta, tre inchiostri, e su ogni foglio la figura che gli tocca. */
function printed(kit: SetKit, atlas: THREE.Texture, icons: ReturnType<typeof uniformArray>): THREE.MeshBasicNodeMaterial {
  const icon = icons.element(instanceIndex) as unknown as FloatNode;
  const cell = vec2(mod(icon, ATLAS.columns), floor(icon.div(ATLAS.columns)));
  const at = vec2(uv().x.add(cell.x).div(ATLAS.columns), float(1).sub(float(1).sub(uv().y).add(cell.y).div(ATLAS.rows)));
  const ink = texture(atlas, at);
  let color = kit.tone('tint2', 0.2);
  color = mix(color, kit.tone('tint3', -0.02), ink.r) as unknown as Vec3Node;
  color = mix(color, kit.tone('accent', -0.26), ink.g) as unknown as Vec3Node;
  color = mix(color, kit.tone('secondary', 0.02), ink.b) as unknown as Vec3Node;
  const material = kit.owns(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  material.name = 'set-fogli';
  // La carta resta chiara anche di taglio: in volo deve leggersi come carta, non come latta.
  material.colorNode = kit.materials.painted(color, color.mul(0.95) as unknown as Vec3Node, color.mul(0.8) as unknown as Vec3Node, 0, 0.5);
  material.mrtNode = kit.materials.layer('set', instanceIndex.toFloat().mul(3).add(611) as unknown as FloatNode);
  return material;
}
