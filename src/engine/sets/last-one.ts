import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  abs, attribute, exp, float, floor, fract, hash, instanceIndex, int, length, log2, mix, mrt, positionGeometry, positionLocal, positionView,
  sin, smoothstep, step, uniform, uniformArray, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { Partita } from '../../worlds/last-one/arene';
import { geometria, type P3 } from '../../worlds/last-one/isola';
import { box, cylinder, extrude, softLathe, tube } from '../artifacts/kit';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../celPipeline';
import type { SlotName } from '../palette';
import { clamp, random, type SetKit, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext, SetFrame } from './types';

/**
 * LAST ONE STANDING, "L'arcipelago dell'arena": niente pavimento, solo isole spaccate sopra un mare di nebbia.
 * Dietro l'oggetto parte un raggio per concorrente. È una partita vera in miniatura: chi perde affonda con la sua isola,
 * il suo raggio rientra come una lama e la zona si stringe; quando ne resta uno il cielo si riaccende tutto, e si ricomincia.
 */

const TAU = Math.PI * 2;
/** Camera a riposo, dove arretra in verticale, e metà altezza inquadrata a un'unità di distanza. */
const CAMERA = 7.1;
const CAMERA_PHONE = 12.5;
const TAN = Math.tan((19 * Math.PI) / 180);
/** Un punto dello schermo a riposo, in mezze altezze dal centro, portato alla profondità `z`. */
const onScreen = (x: number, y: number, z: number, camera = CAMERA): P3 => [x * TAN * (camera - z), y * TAN * (camera - z), z];
const level = (y: number, z: number): number => y * TAN * (CAMERA - z);

/** Da qui partono i raggi: il centro dell'anello, visto sullo sfondo. */
const BURST = { x: 0.111, y: 0.284 };
/** Spicchi in un giro intero: dodici stanno sopra la nebbia, uno per concorrente, gli altri quattro li copre lei. */
const LANES = 16;

type Random = ReturnType<typeof random>;
type Flat = readonly [number, number];
/** Dove si posano i solidi: un pezzo del set, o uno di uno stormo. */
interface Bench {
  add(geometry: THREE.BufferGeometry, slot: SlotName, place?: SetPlacement): unknown;
}

// ------------------------------------------------------------------ roccia, erba, rovine

/** La parte di un poligono in pianta che sta oltre una retta: così si spaccano le lastre. */
const cut = (shape: readonly Flat[], nx: number, nz: number, from: number): Flat[] =>
  shape.flatMap((p, i) => {
    const q = shape[(i + 1) % shape.length]!;
    const a = p[0] * nx + p[1] * nz - from;
    const b = q[0] * nx + q[1] * nz - from;
    const t = a / (a - b);
    const cross: Flat[] = a * b < 0 ? [[p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]] : [];
    return a >= 0 ? [p, ...cross] : cross;
  });

const isInside = (shape: readonly Flat[], x: number, z: number): boolean =>
  shape.reduce((odd, p, i) => {
    const q = shape[(i + 1) % shape.length]!;
    return p[1] > z !== q[1] > z && x < ((q[0] - p[0]) * (z - p[1])) / (q[1] - p[1]) + p[0] ? !odd : odd;
  }, false);

/** Un dente di roccia: largo dove tiene la crosta, a punta sotto, ogni faccia tagliata piana. */
function tooth(kit: SetKit, piece: Bench, r: Random, at: P3, radius: number, depth: number): void {
  const sides = 5 + Math.floor(r(0, 1.99));
  const turn = r(0, TAU);
  const slide = [r(-0.16, 0.16) * radius, r(-0.12, 0.12) * radius] as const;
  const ring = (f: number, down: number): P3[] =>
    Array.from({ length: sides }, (_, i) => {
      const a = turn + ((i + r(-0.2, 0.2)) / sides) * TAU;
      const k = f * radius * r(0.88, 1.12);
      return [at[0] + Math.sin(a) * k + slide[0] * down, at[1] - depth * down * r(0.92, 1.08), at[2] + Math.cos(a) * k * 0.8 + slide[1] * down];
    });
  const rings = [ring(1, 0), ring(0.95, 0.3), ring(0.56, 0.68)];
  const tip: P3 = [at[0] + slide[0] * 1.3, at[1] - depth, at[2] + slide[1] * 1.3];
  const outline = kit.nextSeed();
  const tone = r(-0.14, 0);
  for (const [k, slot] of (['tint1', 'tint1', 'tint3'] as const).entries()) {
    const upper = rings[k]!;
    const lower = rings[k + 1];
    const faces = upper.flatMap((p, i): P3[][] => {
      const j = (i + 1) % sides;
      return lower ? [[lower[i]!, lower[j]!, upper[j]!], [lower[i]!, upper[j]!, p]] : [[tip, upper[j]!, p]];
    });
    piece.add(geometria(faces), slot, { tone: tone - [0, 0.34, 0.1][k]!, outline: outline + k * 0.13 });
  }
}

interface Isle {
  radius: number;
  depth: number;
  crust?: SlotName;
  /** Quante spaccature attraversano la crosta. */
  cracks?: number;
  /** Denti grandi in giro all'orlo, e schegge piccole in mezzo. */
  teeth?: number;
  chips?: number;
  /** Il cerchio di partenza dipinto a terra: x, z, raggio. Solo dove la crosta si vede da sopra. */
  mark?: P3;
}

/** Un pezzo d'arena alla deriva: lastre spaccate sopra, denti di roccia sotto. Restituisce l'altezza del suolo in un punto. */
function isle(kit: SetKit, piece: Bench, r: Random, { radius, depth, crust = 'tint2', cracks = 1, teeth = 6, chips = 4, mark }: Isle): (x: number, z: number) => number {
  const sides = 10;
  const thick = 0.1 * radius + 0.03;
  const gap = 0.02 * radius + 0.006;
  const turn = r(0, TAU);
  const rim = Array.from({ length: sides }, (_, i): Flat => {
    const a = turn + ((i + r(-0.3, 0.3)) / sides) * TAU;
    const q = radius * r(0.86, 1.1);
    return [Math.sin(a) * q, Math.cos(a) * q * 0.8];
  });
  let plates: Flat[][] = [rim];
  for (let i = 0; i < cracks; i++) {
    const a = r(-0.5, 0.5) + i * 1.4;
    const from = r(-0.3, 0.3) * radius;
    plates = plates.flatMap((p) => [cut(p, Math.cos(a), Math.sin(a), from + gap), cut(p, -Math.cos(a), -Math.sin(a), gap - from)]).filter((p) => p.length > 2);
  }
  const slabs = plates.map((shape) => {
    const [y, tx, tz] = [r(-0.05, 0.07) * radius, r(-0.05, 0.05), r(-0.05, 0.05)];
    return { shape, on: (x: number, z: number, up = 0, f = 1): P3 => [x * f, y + x * tx + z * tz + up, z * f] };
  });
  for (const { shape, on } of slabs) {
    const [top, lip, under] = ([[1, 0], [1.035, -0.35], [0.94, -1]] as const).map(([f, up]) => shape.map(([x, z]) => on(x, z, up * thick, f))) as [P3[], P3[], P3[]];
    const wall = (upper: P3[], lower: P3[]): P3[][] => upper.map((p, i) => [lower[i]!, lower[(i + 1) % lower.length]!, upper[(i + 1) % upper.length]!, p]);
    const outline = kit.nextSeed();
    const tone = r(-0.04, 0.16);
    piece.add(geometria([top]), crust, { tone: tone + 0.06, outline });
    piece.add(geometria(wall(top, lip)), crust, { tone, outline });
    piece.add(geometria([...wall(lip, under), [...under].reverse()]), crust, { tone: tone - 0.14, outline: outline + 0.17 });
  }
  // Il posto di partenza di chi sta qui, dipinto sulle lastre: la spaccatura lo interrompe.
  if (mark) for (const [from, to, slot] of [[0.62, 0.8, 'accent'], [0.88, 0.93, 'tint1']] as const) {
    const corner = (k: number, q: number): Flat => [mark[0] + Math.cos((k / 48) * TAU) * q * mark[2], mark[1] + Math.sin((k / 48) * TAU) * q * mark[2]];
    const faces = Array.from({ length: 48 }, (_, i): P3[] | undefined => {
      const quad = [corner(i + 1, from), corner(i + 1, to), corner(i, to), corner(i, from)];
      const slab = slabs.find(({ shape }) => quad.every(([x, z]) => isInside(shape, x, z)));
      return slab && quad.map(([x, z]) => slab.on(x, z, 0.006));
    }).filter((face) => face !== undefined);
    if (faces.length) piece.add(geometria(faces), slot, { tone: -0.08 });
  }
  // Sotto le spaccature si vede il buio, non il cielo.
  piece.add(geometria([rim.map(([x, z]): P3 => [x * 0.9, -thick * 0.7, z * 0.9])]), 'rubber');

  const hang = (a: number, q: number, size: number, long: number): void =>
    tooth(kit, piece, r, [Math.sin(a) * q * radius, -thick * 0.8, Math.cos(a) * q * radius * 0.8], size * radius, long);
  hang(Math.PI / 2, r(-0.1, 0.1), 0.62, depth - thick);
  for (let i = 0; i < teeth; i++) hang(((i + r(-0.25, 0.25)) / teeth) * TAU, r(0.46, 0.6), r(0.32, 0.46), depth * r(0.38, 0.78));
  for (let i = 0; i < chips; i++) hang(r(-1.7, 1.7), 0.79, r(0.14, 0.22), depth * r(0.16, 0.36));
  return (x, z) => slabs.find(({ shape }) => isInside(shape, x, z))?.on(x, z)[1] ?? 0;
}

/** Ciuffi d'erba tagliente lungo l'orlo davanti: lame piatte rivolte a chi guarda, così di loro resta solo la sagoma. */
function meadow(kit: SetKit, piece: Bench, r: Random, ground: (x: number, z: number) => number, radius: number, tufts: number, tall: number, keep: Flat): void {
  const outline = kit.nextSeed();
  const greens = [['tint1', 0.05], ['accent', -0.15], ['accent', 0.2]] as const;
  const at: number[][] = greens.map(() => []);
  for (let i = 0; i < tufts; i++) {
    const a = r(-1.45, 1.45);
    const q = radius * r(0.62, 0.9);
    const x = Math.sin(a) * q;
    const z = Math.cos(a) * q * 0.8;
    // Mai davanti ai piedi di chi ci abita.
    if (Math.abs(keep[0] - x) < tall * 0.7 && z > keep[1] - 0.1) continue;
    const y = ground(x, z) - 0.02;
    const blades = 4 + Math.floor(r(0, 3));
    for (let k = 0; k < blades; k++) {
      const u = (k / (blades - 1) - 0.5) * 2;
      const h = tall * (1 - Math.abs(u) * 0.45) * r(0.6, 1.1);
      const [bx, bz, w] = [x + u * tall * 0.22, z + r(-0.03, 0.03), tall * 0.075];
      const tip = [bx + (u * 0.5 - 0.22) * h, y + h, bz];
      at[k % 3]!.push(bx - w, y, bz, bx + w, y, bz, ...tip, bx + w, y, bz, bx - w, y, bz, ...tip);
    }
  }
  for (const [k, [slot, tone]] of greens.entries()) {
    if (at[k]!.length === 0) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(at[k]!, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(at[k]!.map((_, i) => [-0.3, 0.5, 0.81][i % 3]!), 3));
    piece.add(geometry, slot, { tone, outline, sway: (_x, y) => Math.max(0, y) * 0.55 });
  }
}

/** Una colonna dell'arena: con il capitello se è rimasta intera, altrimenti troncata di sbieco. */
function column(piece: Bench, [x, y, z]: P3, high: number, thick: number, isWhole = false): void {
  piece.add(box(thick * 3, thick * 0.8, thick * 3, 0), 'chalk', { at: [x, y + thick * 0.4, z], rot: [0, 0.25, 0], tone: -0.12 });
  const shaft = new THREE.CylinderGeometry(thick * 0.88, thick, high, 8, 1).translate(0, high / 2, 0);
  const p = shaft.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (!isWhole && p.getY(i) > high * 0.6) p.setY(i, high + p.getX(i) * 1.5 + Math.sin(p.getZ(i) * 90) * thick * 0.3);
  piece.add(shaft.toNonIndexed(), 'chalk', { at: [x, y + thick * 0.7, z] });
  const ring = cylinder(thick * 1.06, thick * 1.06, thick * 0.16, 8, 0);
  for (const k of isWhole ? [0.36, 0.7] : [0.36]) piece.add(ring.clone(), 'tint1', { at: [x, y + thick * 0.7 + high * k, z] });
  if (isWhole) piece.add(box(thick * 3.1, thick * 0.9, thick * 3.1, 0), 'chalk', { at: [x, y + high + thick * 1.1, z], rot: [0, 0.25, 0] });
}

/** Una catena che pende: gli anelli si danno il cambio di taglio e di piatto, e il vento la muove dal fondo. */
function chain(kit: SetKit, piece: Bench, x: number, z: number, links: number): void {
  const outline = kit.nextSeed();
  const top = -0.12;
  for (let i = 0; i < links; i++) {
    piece.add(new THREE.TorusGeometry(0.053, 0.018, 4, 8), 'rubber', {
      at: [x, top - i * 0.082, z],
      rot: [0, i % 2 ? 1.45 : 0.2, 0],
      scale: [0.74, 1, 1],
      outline: outline + (i % 2) * 0.4,
      sway: (_x, y) => (top - y) * 0.24,
    });
  }
}

/** Un drappo che pende dalla crosta, col segno dell'anello. */
function drape(piece: Bench, x: number, z: number, slot: SlotName, mark: SlotName): void {
  const top = -0.09;
  const sway = (_x: number, y: number): number => Math.max(0, top - y) * 0.22;
  piece.add(cylinder(0.024, 0.024, 0.48, 6, 0), 'rubber', { at: [x, top, z], rot: [0, 0, Math.PI / 2] });
  piece.add(extrude([[-0.19, 0], [-0.19, -0.82], [0, -0.66], [0.19, -0.82], [0.19, 0]], 0.02, 0), slot, { at: [x, top, z], sway });
  piece.add(new THREE.TorusGeometry(0.1, 0.03, 4, 16), mark, { at: [x, top - 0.33, z + 0.02], sway });
}

/** Un tratto delle gradinate: una fila di archi col muro sbrecciato sopra, da estrudere. `tops` è l'altezza di ogni campata. */
function arcade(wide: number, high: number, tops: readonly number[]): [number, number][] {
  const arches = tops.flatMap((_, i): [number, number][] => {
    const middle = (i + 0.5) * wide;
    const half = wide * 0.3;
    const vault = Array.from({ length: 8 }, (__, k): [number, number] => [middle - Math.cos((k / 7) * Math.PI) * half, high + Math.sin((k / 7) * Math.PI) * half]);
    return [[middle - half, 0], ...vault, [middle + half, 0]];
  });
  const wall = tops.flatMap((top, i): [number, number][] => [[i * wide, top], [(i + 1) * wide, top]]).reverse();
  return [[0, 0], ...arches, [tops.length * wide, 0], ...wall];
}

// ------------------------------------------------------------------ stormi

const vertex = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const euler = new THREE.Euler();

/** Gira e sposta un vettore, sui numeri nudi: sono migliaia, dodici volte al secondo. */
const turnTo = (to: THREE.TypedArray, from: Float32Array, i: number, m: readonly number[], x: number, y: number, z: number): void => {
  const a = from[i]!;
  const b = from[i + 1]!;
  const c = from[i + 2]!;
  to[i] = m[0]! * a + m[4]! * b + m[8]! * c + x;
  to[i + 1] = m[1]! * a + m[5]! * b + m[9]! * c + y;
  to[i + 2] = m[2]! * a + m[6]! * b + m[10]! * c + z;
};

/** Tanti pezzi in una mesh sola, ognuno con la sua posa: i sassi in orbita, i conci dell'arco. */
class Flock {
  private readonly starts: number[] = [];
  private count = 0;
  private live: { geometry: THREE.BufferGeometry; at: Float32Array; normal: Float32Array } | null = null;

  constructor(readonly piece: SetPiece) {}

  /** Da qui in poi i solidi appartengono a un pezzo nuovo, disegnato attorno alla propria origine. */
  part(): number {
    return this.starts.push(this.count) - 1;
  }

  add(geometry: THREE.BufferGeometry, slot: SlotName, place?: SetPlacement): void {
    this.count += geometry.getAttribute('position').count;
    this.piece.add(geometry, slot, place);
  }

  pose(part: number, x: number, y: number, z: number, rx: number, ry: number, rz: number): void {
    this.live ??= this.open();
    const at = this.live.geometry.getAttribute('position').array;
    const normal = this.live.geometry.getAttribute('normal').array;
    const { elements } = matrix.makeRotationFromEuler(euler.set(rx, ry, rz));
    const end = (this.starts[part + 1] ?? this.count) * 3;
    for (let i = this.starts[part]! * 3; i < end; i += 3) {
      turnTo(at, this.live.at, i, elements, x, y, z);
      turnTo(normal, this.live.normal, i, elements, 0, 0, 0);
    }
  }

  /** Dopo le pose: manda i vertici alla scheda, e dice al puntatore dove sono finiti. */
  flush(isTappable = false): void {
    if (!this.live) return;
    const { geometry } = this.live;
    geometry.getAttribute('position').needsUpdate = true;
    geometry.getAttribute('normal').needsUpdate = true;
    if (!isTappable) return;
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
  }

  private open(): NonNullable<Flock['live']> {
    const mesh = this.piece.group.children.find((child) => child.userData.isPaint) as THREE.Mesh;
    mesh.frustumCulled = false;
    const { geometry } = mesh;
    return { geometry, at: Float32Array.from(geometry.getAttribute('position').array), normal: Float32Array.from(geometry.getAttribute('normal').array) };
  }
}

// ------------------------------------------------------------------ concorrenti

/** Un arto o un manico: un bastone da un punto all'altro. */
function rod(from: P3, to: P3, thick: number, tip = thick): THREE.BufferGeometry {
  const a = new THREE.Vector3(...from);
  const along = new THREE.Vector3(...to).sub(a);
  const long = along.length();
  const geometry = new THREE.CylinderGeometry(tip, thick, long, 7, 1).translate(0, long / 2, 0);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize()));
  return geometry.translate(a.x, a.y, a.z);
}

const dome = (radius: number, reach = 0.52): THREE.BufferGeometry => new THREE.SphereGeometry(radius, 14, 8, 0, TAU, 0, Math.PI * reach);

type Draw = (figure: SetPiece, kit: SetKit) => void;

/** Il corpo di tutti: piccolo, scuro e con la testa grande. A dire chi è ci pensa quello che porta. */
function body(figure: SetPiece, kit: SetKit, cloth: SlotName, tone: number, hands: readonly P3[]): void {
  const outline = kit.nextSeed();
  for (const side of [-1, 1]) figure.add(box(0.12, 0.26, 0.17, 0), 'rubber', { at: [side * 0.1, 0.12, 0.01], rot: [0, side * 0.2, 0], outline });
  figure.add(softLathe([[0, 0.2], [0.23, 0.2], [0.22, 0.32], [0.14, 0.6], [0.05, 0.68], [0, 0.68]], 12), cloth, { scale: [1, 1, 0.76], tone, outline });
  figure.add(cylinder(0.215, 0.225, 0.05, 12, 0), 'chalk', { at: [0, 0.34, 0], scale: [1, 1, 0.78], tone: -0.1 });
  hands.forEach((hand, i) => {
    figure.add(rod([i ? 0.13 : -0.13, 0.57, 0.02], hand, 0.055, 0.045), cloth, { tone, outline });
    figure.add(new THREE.SphereGeometry(0.058, 8, 6), 'chalk', { at: hand, tone: -0.06 });
  });
  figure.add(new THREE.SphereGeometry(0.18, 14, 10), 'chalk', { at: [0, 0.82, 0.01] });
  for (const side of [-1, 1]) figure.add(new THREE.SphereGeometry(0.03, 6, 5), 'rubber', { at: [side * 0.066, 0.82, 0.175], scale: [0.8, 1.4, 0.6], outline });
}

const CAST: readonly Draw[] = [
  // Il cappello a punta, col bastone.
  (f, kit) => {
    body(f, kit, 'tint1', -0.25, [[-0.32, 0.52, 0.12], [0.22, 0.34, 0.1]]);
    f.add(softLathe([[0, 0], [0.3, 0], [0.21, 0.3], [0, 0.34]], 12), 'tint1', { scale: [1, 1, 0.8], tone: -0.35 });
    f.add(cylinder(0.4, 0.43, 0.05, 18, 0), 'rubber', { at: [0, 0.95, 0], rot: [0.12, 0, -0.12] });
    f.add(new THREE.ConeGeometry(0.21, 0.44, 12), 'rubber', { at: [0.03, 1.18, 0], rot: [0, 0, -0.14] });
    f.add(cylinder(0.205, 0.215, 0.07, 12, 0), 'accent', { at: [0.005, 1.02, 0], rot: [0, 0, -0.14] });
    f.add(new THREE.ConeGeometry(0.105, 0.32, 10), 'rubber', { at: [0.15, 1.43, 0], rot: [0, 0, -0.8] });
    f.add(rod([-0.36, 0, 0.12], [-0.32, 1.12, 0.12], 0.026), 'chalk');
    f.add(new THREE.OctahedronGeometry(0.13), 'glow', { at: [-0.32, 1.27, 0.12], scale: [0.8, 1.35, 0.8], glow: 1 });
  },
  // Lo spadone sulla spalla.
  (f, kit) => {
    body(f, kit, 'body', -0.2, [[-0.02, 0.62, 0.22], [0.12, 0.5, 0.2]]);
    f.add(extrude([[-0.1, 0], [0.1, 0], [0.13, 1.25], [0, 1.55], [-0.13, 1.25]], 0.05, 0), 'chalk', { at: [-0.05, 0.62, 0.22], rot: [0, 0, 0.85] });
    f.add(extrude([[-0.012, 0.1], [0.012, 0.1], [0.012, 1.2], [-0.012, 1.2]], 0.056, 0), 'tint1', { at: [-0.05, 0.62, 0.22], rot: [0, 0, 0.85] });
    f.add(box(0.4, 0.09, 0.1, 0), 'accent', { at: [-0.05, 0.62, 0.22], rot: [0, 0, 0.85], tone: -0.1 });
    f.add(dome(0.19, 0.5), 'rubber', { at: [0, 0.84, -0.01] });
    f.add(new THREE.SphereGeometry(0.09, 10, 8), 'rubber', { at: [0.05, 1.07, -0.02] });
  },
  // La bandiera.
  (f, kit) => {
    body(f, kit, 'rubber', 0, [[0.28, 0.62, 0.1], [0.28, 0.42, 0.1]]);
    f.add(dome(0.2, 0.45), 'accent', { at: [0, 0.84, 0], tone: -0.1 });
    f.add(rod([0.3, 0, 0.1], [0.28, 2, 0.1], 0.028), 'rubber');
    const sway = (x: number): number => (0.27 - x) * 0.36;
    f.add(extrude([[0, 0], [0, 0.62], [-0.44, 0.54], [-0.98, 0.66], [-0.74, 0.34], [-1, 0.06], [-0.46, 0.04]], 0.03, 0), 'chalk', { at: [0.27, 1.33, 0.1], sway });
    f.add(new THREE.TorusGeometry(0.14, 0.05, 4, 16), 'tint1', { at: [-0.08, 1.63, 0.15], sway });
  },
  // Lo zaino più grande di lui.
  (f, kit) => {
    body(f, kit, 'rubber', 0, [[-0.32, 0.46, 0.12], [0.2, 0.36, 0.12]]);
    f.add(box(0.78, 0.8, 0.34, 0.12), 'tint1', { at: [0.05, 0.66, -0.28] });
    for (const side of [-1, 1]) f.add(box(0.16, 0.4, 0.22, 0.04), 'tint1', { at: [0.05 + side * 0.44, 0.5, -0.24], tone: -0.3 });
    f.add(cylinder(0.13, 0.13, 0.96, 12, 0), 'chalk', { at: [0.05, 1.18, -0.26], rot: [0, 0, Math.PI / 2] });
    for (const side of [-1, 1]) f.add(cylinder(0.14, 0.14, 0.05, 12, 0), 'rubber', { at: [0.05 + side * 0.26, 1.18, -0.26], rot: [0, 0, Math.PI / 2] });
    f.add(rod([-0.36, 0, 0.12], [-0.3, 0.9, 0.12], 0.026), 'chalk');
    f.add(dome(0.2, 0.42), 'tint3', { at: [0, 0.85, 0] });
    f.add(cylinder(0.25, 0.26, 0.03, 14, 0), 'tint3', { at: [0, 0.93, 0.02], rot: [0.15, 0, 0] });
  },
  // Lo scudo, la lancia e l'elmo con la cresta.
  (f, kit) => {
    body(f, kit, 'body', -0.1, [[-0.2, 0.5, 0.2], [0.3, 0.6, 0.1]]);
    f.add(cylinder(0.37, 0.37, 0.07, 20, 0.02), 'chalk', { at: [-0.2, 0.44, 0.26], rot: [Math.PI / 2, 0, 0.1] });
    f.add(cylinder(0.26, 0.26, 0.06, 18, 0), 'tint1', { at: [-0.2, 0.44, 0.29], rot: [Math.PI / 2, 0, 0.1] });
    f.add(cylinder(0.1, 0.1, 0.08, 12, 0.02), 'chalk', { at: [-0.2, 0.44, 0.32], rot: [Math.PI / 2, 0, 0.1] });
    f.add(rod([0.34, 0, 0.1], [0.28, 1.3, 0.1], 0.026), 'rubber');
    f.add(new THREE.ConeGeometry(0.08, 0.3, 4), 'chalk', { at: [0.275, 1.42, 0.1] });
    f.add(dome(0.2, 0.5), 'rubber', { at: [0, 0.84, 0] });
    const crest = extrude([[-0.24, 0.02], [-0.2, 0.26], [0, 0.34], [0.2, 0.26], [0.16, 0.12], [0, 0.18], [-0.12, 0.12]], 0.07, 0);
    f.add(crest, 'accent', { at: [0, 0.9, 0], rot: [0, -0.5, 0] });
  },
  // Il palloncino.
  (f, kit) => {
    body(f, kit, 'tint3', 0, [[0.24, 0.72, 0.1], [-0.24, 0.36, 0.08]]);
    f.add(dome(0.2, 0.42), 'rubber', { at: [0, 0.85, 0] });
    f.add(tube([[0.24, 0.72, 0.1], [0.32, 0.9, 0.1], [0.26, 1.05, 0.08], [0.3, 1.2, 0.06]], 0.014, 12, 5), 'rubber', { sway: (_x, y) => (y - 0.7) * 0.3 });
    f.add(new THREE.SphereGeometry(0.31, 18, 14), 'accent', { at: [0.3, 1.5, 0.06], scale: [1, 1.12, 1], tone: 0.12, sway: 0.2 });
    f.add(new THREE.ConeGeometry(0.06, 0.09, 6), 'accent', { at: [0.3, 1.14, 0.06], tone: -0.25, sway: 0.14 });
  },
  // Le corna e l'ascia.
  (f, kit) => {
    body(f, kit, 'rubber', 0, [[-0.36, 0.66, 0.1], [0.22, 0.36, 0.1]]);
    f.add(dome(0.2), 'tint1', { at: [0, 0.85, 0.01], tone: -0.1 });
    for (const side of [-1, 1]) f.add(tube([[side * 0.15, 0.92, 0], [side * 0.36, 0.94, 0], [side * 0.46, 1.12, 0], [side * 0.4, 1.32, 0]], 0.05, 12, 7), 'chalk');
    f.add(softLathe([[0, 0], [0.13, 0.1], [0.12, 0.2], [0, 0.22]], 8), 'chalk', { at: [0, 0.56, 0.12], scale: [1, 1, 0.6], tone: -0.1 });
    f.add(rod([-0.36, 0.2, 0.1], [-0.38, 1.1, 0.1], 0.03), 'chalk');
    f.add(extrude([[0, -0.1], [-0.3, -0.24], [-0.37, 0], [-0.3, 0.24], [0, 0.1]], 0.05, 0), 'rubber', { at: [-0.36, 0.98, 0.1] });
  },
  // Il mantello: è il più piccolo parente di quello grande.
  (f, kit) => {
    body(f, kit, 'rubber', 0, [[0.3, 0.4, 0.14], [-0.2, 0.36, 0.14]]);
    const outline = kit.nextSeed();
    for (const [x, tilt, long] of [[-0.12, 0.7, 0.3], [0, 0.25, 0.36], [0.1, -0.2, 0.3], [-0.17, 1.2, 0.24]] as const) {
      f.add(new THREE.ConeGeometry(0.08, long, 5), 'rubber', { at: [x, 1, -0.02], rot: [0, 0, tilt], outline });
    }
    f.add(dome(0.19, 0.42), 'rubber', { at: [0, 0.84, -0.01], outline });
    const sway = (x: number): number => Math.max(0, 0.1 - x) * 0.32;
    const cloak = extrude([[0.17, 0.7], [0.26, 0.1], [-0.14, 0.02], [-0.62, 0.16], [-1.05, 0], [-0.9, 0.36], [-1.1, 0.62], [-0.58, 0.58], [-0.17, 0.72]], 0.05, 0);
    f.add(cloak, 'tint1', { at: [0, 0, -0.14], sway });
    f.add(extrude([[-0.23, 0], [0.23, 0], [0.31, 0.24], [0.12, 0.1], [-0.12, 0.1], [-0.31, 0.24]], 0.1, 0), 'accent', { at: [0, 0.6, -0.08], tone: 0.1 });
  },
  // L'arco e il cappuccio.
  (f, kit) => {
    body(f, kit, 'tint1', -0.3, [[-0.4, 0.62, 0.14], [0.02, 0.6, 0.18]]);
    f.add(new THREE.TorusGeometry(0.64, 0.04, 6, 20, Math.PI * 0.8), 'chalk', { at: [-0.02, 0.62, 0.14], rot: [0, 0, Math.PI * 0.6] });
    f.add(rod([0.17, 1.22, 0.14], [0.17, 0.02, 0.14], 0.01), 'chalk');
    f.add(rod([-0.7, 0.62, 0.16], [0.17, 0.62, 0.16], 0.016), 'rubber');
    f.add(new THREE.ConeGeometry(0.07, 0.16, 4), 'chalk', { at: [-0.74, 0.62, 0.16], rot: [0, 0, Math.PI / 2] });
    f.add(dome(0.21, 0.62), 'tint3', { at: [0, 0.83, -0.03] });
    f.add(new THREE.ConeGeometry(0.13, 0.26, 8), 'tint3', { at: [0.13, 0.98, -0.08], rot: [0, 0, -1.1] });
  },
  // Il martello e la barba.
  (f, kit) => {
    body(f, kit, 'tint3', -0.2, [[-0.18, 0.74, 0.18], [0.06, 0.5, 0.18]]);
    f.add(softLathe([[0, 0], [0.15, 0.16], [0.17, 0.3], [0, 0.32]], 10), 'chalk', { at: [0, 0.46, 0.09], scale: [1, 1, 0.6], tone: -0.08 });
    f.add(dome(0.2, 0.46), 'rubber', { at: [0, 0.85, 0] });
    f.add(rod([0.16, 0.42, 0.18], [-0.44, 1.12, 0.14], 0.038), 'chalk');
    f.add(box(0.66, 0.38, 0.38, 0.04), 'rubber', { at: [-0.48, 1.17, 0.14], rot: [0, 0, 0.86] });
    for (const side of [-1, 1]) f.add(box(0.1, 0.42, 0.42, 0.02), 'tint2', { at: [-0.48 + side * 0.17, 1.17 - side * -0.2, 0.14], rot: [0, 0, 0.86], tone: -0.12 });
  },
  // La padella e il cappello da cuoco.
  (f, kit) => {
    body(f, kit, 'chalk', -0.08, [[-0.36, 0.7, 0.12], [0.24, 0.4, 0.12]]);
    f.add(cylinder(0.16, 0.15, 0.2, 14, 0), 'chalk', { at: [0, 1.03, 0] });
    f.add(new THREE.SphereGeometry(0.24, 14, 10), 'chalk', { at: [0, 1.22, 0], scale: [1, 0.72, 1] });
    f.add(rod([-0.36, 0.66, 0.12], [-0.42, 1.02, 0.12], 0.032), 'rubber');
    f.add(cylinder(0.28, 0.25, 0.08, 18, 0.01), 'rubber', { at: [-0.46, 1.28, 0.12], rot: [Math.PI / 2, 0, 0.12] });
  },
  // L'ombrello.
  (f, kit) => {
    body(f, kit, 'rubber', 0, [[-0.1, 0.66, 0.18], [0.24, 0.4, 0.1]]);
    f.add(dome(0.2, 0.5), 'rubber', { at: [0, 0.84, -0.01] });
    const scarf = extrude([[-0.02, 0], [0.12, 0.02], [0.34, -0.12], [0.26, -0.2], [0.1, -0.1]], 0.05, 0);
    f.add(scarf, 'accent', { at: [0.05, 0.66, 0.08], sway: (x) => Math.max(0, x) * 0.2 });
    f.add(rod([-0.12, 0.42, 0.18], [-0.02, 1.56, -0.04], 0.026), 'chalk');
    const outline = kit.nextSeed();
    for (let i = 0; i < 8; i++) {
      const gore = new THREE.SphereGeometry(0.66, 3, 5, (i / 8) * TAU, TAU / 8, 0, Math.PI * 0.42);
      f.add(gore, i % 2 ? 'tint1' : 'chalk', { at: [-0.03, 1.03, -0.02], scale: [1, 0.78, 1], rot: [-0.2, 0.2, -0.08], outline: outline + (i % 2) * 0.37 });
    }
    f.add(new THREE.ConeGeometry(0.035, 0.14, 6), 'chalk', { at: [0, 1.6, -0.12], rot: [-0.2, 0, -0.08] });
  },
];

// ------------------------------------------------------------------ dove stanno le cose

interface Spot {
  /** Posto sullo schermo a riposo, in mezze altezze, e profondità. */
  at: P3;
  /** Raggio dell'isola e lunghezza della roccia sotto. */
  size: Flat;
  /** Altezza del concorrente, e dove sta in piedi rispetto al centro dell'isola. */
  tall: number;
  stand: Flat;
  /** Posto sullo schermo in verticale, dove la camera è più lontana: solo per chi trova un buco libero. */
  phone?: Flat;
  /** Quel che resta della vecchia arena, in raggi d'isola: colonne (x, z, altezza, spessore, intera), catene (x, z, anelli), un drappo (x, stoffa, segno). */
  columns?: readonly (readonly [x: number, z: number, high: number, thick: number, isWhole?: boolean])[];
  chains?: readonly P3[];
  drape?: readonly [x: number, slot: SlotName, mark: SlotName];
}

/** In ordine di raggio, da destra in basso a sinistra in basso passando per il cielo: l'isola numero n sta sul raggio numero n. */
const SPOTS: readonly Spot[] = [
  { at: [0.98, -0.37, -5.7], size: [1.5, 1.8], tall: 0.88, stand: [-0.98, 0.36], columns: [[-0.28, -0.42, 0.62, 0.1]], chains: [[-0.86, 0.3, 11], [0.5, 0.62, 6]] },
  { at: [1.6, -0.24, -11], size: [1.35, 1.9], tall: 0.95, stand: [-0.1, 0.5], columns: [[0.4, -0.3, 1.15, 0.12, true], [-0.55, -0.3, 0.7, 0.12]] },
  { at: [0.79, -0.8, -2.5], size: [0.55, 0.8], tall: 0.46, stand: [0.05, 0.2] },
  { at: [0.86, 0.78, -8.5], size: [1, 1.5], tall: 0.55, stand: [0, 0.62], columns: [[0.62, 0.2, 0.42, 0.08]], chains: [[-0.66, 0.5, 9]] },
  { at: [0.47, 0.77, -12], size: [0.95, 1.4], tall: 0.58, stand: [0.1, 0.6], chains: [[-0.72, 0.4, 8]], drape: [0.42, 'accent', 'chalk'] },
  { at: [0.22, 0.8, -16], size: [0.78, 1.3], tall: 0.62, stand: [0, 0.48] },
  { at: [0, 0.78, -15], size: [0.78, 1.3], tall: 0.74, stand: [0, 0.48], chains: [[0.6, 0.4, 10]] },
  { at: [-0.25, 0.77, -9], size: [0.95, 1.5], tall: 0.62, stand: [0.2, 0.6], columns: [[-0.6, 0.1, 0.4, 0.09]], drape: [-0.46, 'chalk', 'tint1'] },
  { at: [-0.555, 0.79, -12], size: [1, 1.5], tall: 0.7, stand: [0.1, 0.62], chains: [[0.62, 0.5, 8]] },
  { at: [-0.5, -0.835, -2.5], size: [0.55, 0.8], tall: 0.44, stand: [0.05, 0.2], phone: [0.17, -0.5] },
  { at: [-1.57, -0.22, -9], size: [1.25, 1.7], tall: 0.86, stand: [0.1, 0.55], phone: [-0.37, 0.05], columns: [[-0.62, -0.1, 0.55, 0.1]] },
  { at: [-1, -0.58, -2.4], size: [1.3, 1.5], tall: 0.66, stand: [0.62, 0.5], phone: [-0.42, -0.47], columns: [[-0.3, -0.4, 0.8, 0.12]], chains: [[0.8, 0.46, 7]] },
];

/** Una fila di nebbia: cresta sullo schermo, profondità, larghezza degli sbuffi, velocità, tinta (0 verde nerissimo, 0,6 menta accesa, 1 quasi carta). */
type FogRow = readonly [y: number, z: number, wide: number, speed: number, tint: number];
/** Tre banchi, dal fondo a chi guarda. Le isole stanno tra una fila e l'altra. */
const FOG: Readonly<Record<string, readonly FogRow[]>> = {
  'nebbia-lontana': [[-0.29, -17.5, 1.7, 0.09, 0.86], [-0.37, -14.6, 1.7, 0.13, 0.77], [-0.46, -12.4, 1.6, 0.17, 0.7]],
  'nebbia-media': [[-0.56, -8.2, 1.3, 0.2, 0.63], [-0.65, -6.9, 1.25, 0.24, 0.56], [-0.74, -4.6, 1.2, 0.28, 0.48]],
  'nebbia-vicina': [[-0.83, -3.1, 1.05, 0.32, 0.38], [-0.91, -1.9, 0.95, 0.36, 0.28], [-0.99, -1.2, 0.9, 0.4, 0.17]],
};
const ROWS = Object.values(FOG).flat();
/** La fila che sta davanti a chi è alla profondità `z`: è lì dietro che si affonda. */
const shore = (z: number): FogRow => ROWS.find((row) => row[1] > z) ?? ROWS.at(-1)!;

/** Le gradinate in fondo: posto sullo schermo, profondità, giro, altezza di ogni campata. */
const STANDS: readonly { at: P3; turn: number; tops: readonly number[] }[] = [
  { at: [-1.42, -0.2, -20], turn: 0.5, tops: [1.5, 1.9, 1.2] },
  { at: [-0.72, -0.17, -23], turn: 0.25, tops: [1.7, 2.3, 2.6, 1.6] },
  { at: [0.78, -0.18, -22], turn: -0.25, tops: [1.3, 2.4, 2.2, 1.5] },
  { at: [1.36, -0.21, -19], turn: -0.5, tops: [2, 1.4, 1.1] },
];

/** L'arco sull'isola del mago: centro, luce, spessore, imposta, conci. */
const ARCH = { x: 0.6, z: -0.1, half: 0.34, thick: 0.24, base: 0.56, count: 9 };

/** Chi cade per primo: il primo giro è scelto a mano, poi decide il caso, ma in fondo arriva sempre uno che si vede bene. */
const FIRST_ROUND = [6, 4, 10, 8, 2, 1, 9, 5, 0, 3, 7, 11];
const FINALISTS = { wide: [11, 0, 3, 7, 4, 8], tall: [11, 10, 9] };
/** Raggio della zona in mezze altezze: tutti in piedi, uno solo, festa. */
const ZONE = { wide: 1.16, tight: 0.6, open: 3 };
/** I salti di chi vince, in secondi di festa. */
const LEAPS = [0.5, 1.25, 2, 2.75];

type State = 'in piedi' | 'cede' | 'cade' | 'giù' | 'torna';

/** In verticale metà delle isole finisce fuori dallo schermo o dietro il titolo. */
const isPortrait = (): boolean => innerWidth < innerHeight * 0.95;
const swayBy = (time: number, speed: number, phase: number): number => Math.sin(time * speed + phase);
/** Numero a caso ripetibile per uno sbuffo. */
const chance = (n: FloatNode): FloatNode => fract(sin(n.mul(12.9898)).mul(43758.5453)) as unknown as FloatNode;

export function create({ kit, rig, materials, emit, reducedMotion }: SetContext): HubSet {
  /** La partita vera, quella dei lumi: da lì arriva il vento. */
  const game = rig.root.userData.partita as Partita | undefined;
  const calm = reducedMotion ? 0 : 1;
  /** Il tempo degli shader: col movimento ridotto non scorre. */
  const shaderTime = kit.time.mul(calm);

  // ---------------------------------------------------------------- cielo: un raggio per concorrente
  const light = Array.from({ length: LANES }, () => 1);
  const rays = uniformArray(light, 'float');
  /** Di quanto è girata la raggiera, in spicchi: segue lo sguardo e scatta quando si cambia arena. */
  const swing = uniform(0);
  /** 0-1: la festa di chi resta. */
  const glory = uniform(0);
  const zone = uniform(ZONE.wide);
  kit.sky({
    stops: [{ at: -1, slot: 'accent' }],
    over: (at) => {
      const from = at.sub(vec2(BURST.x, BURST.y)).toVar();
      const reach = length(from).toVar();
      const wash = kit.grain(at.mul(vec2(0.17, 0.23)) as unknown as Vec2Node).toVar();
      const brush = kit.grain(at.mul(vec2(0.5, 0.7)) as unknown as Vec2Node).toVar();
      const lane = from.y.atan(from.x).div(TAU).mul(LANES).add(swing).add(brush.r.sub(0.5).mul(0.03)).toVar();
      const inside = abs(fract(lane).sub(0.5)).mul(2).toVar();
      const state = float(rays.element(int(floor(lane).add(LANES + 2).mod(LANES))) as unknown as FloatNode).toVar();
      const edge = float(0.013).div(reach.max(0.05)).toVar();
      const isRay = float(1).sub(smoothstep(edge.negate(), edge, inside.sub(0.56))).toVar();
      // Spegnendosi il raggio rientra verso il centro, a punta come una lama.
      const isLit = smoothstep(-0.01, 0.01, state.mul(3).sub(reach.add(inside.mul(0.55)))).toVar();
      // La luce scende verso i bordi a gradoni, come le tribune di un'arena vista dal centro, e fuori dalla zona cala ancora.
      const hem = reach.sub(zone).add(brush.g.sub(0.5).mul(0.012)).toVar();
      const far = floor(reach.add(wash.r.sub(0.5).mul(0.05)).add(brush.g.sub(0.5).mul(0.02)).mul(2.5)).div(4).clamp(0, 1).toVar();
      const storm = smoothstep(-0.003, 0.003, hem).mul(0.17).toVar();
      const march = step(0.5, fract(reach.mul(0.9).sub(shaderTime.mul(0.75))));
      const lit = materials.shift(kit.tone('accent'), mix(0.42, 0.06, far).sub(storm).add(glory.mul(march.mul(0.3).add(0.12))) as unknown as FloatNode);
      const gap = materials.shift(kit.tone('accent'), mix(-0.12, -0.3, far).sub(storm) as unknown as FloatNode);
      const off = materials.shift(kit.tone('tint1'), mix(-0.12, -0.4, far).sub(storm) as unknown as FloatNode);
      // Un filo per lato dentro ogni raggio: quando si spegne resta lui a dire che qualcuno c'era.
      const thread = float(1).sub(smoothstep(edge.mul(0.9), edge.mul(2), abs(inside.sub(0.42))));
      const blade = mix(mix(off, gap, thread.mul(0.8)), mix(lit, gap, thread.mul(0.6)), isLit);
      // Il bordo della zona, a tratti come sulle mappe.
      const dash = smoothstep(0.012, 0.007, abs(hem)).mul(step(0.3, fract(lane.mul(5))));
      const color = mix(mix(gap, blade, isRay), kit.tone('tint2', 0.5), dash.mul(0.85));
      // Colpi di sgorbia lungo il raggio, come nella linoleografia del suo mondo.
      const along = log2(reach.max(0.05)).mul(2.6).add(floor(lane.mul(5)).mul(0.37)).toVar();
      const gouge = abs(fract(lane.mul(5)).sub(0.5)).mul(2);
      const point = fract(along).mul(2).sub(1);
      const groove = float(1).sub(smoothstep(0.1, 0.22, gouge.div(float(1.02).sub(point.mul(point)).max(0.02)))).mul(smoothstep(0.46, 0.62, brush.g));
      return color.mul(float(1).sub(groove.mul(0.12))).mul(wash.r.sub(0.5).mul(0.12).add(brush.g.sub(0.5).mul(0.1)).add(1)) as unknown as Vec3Node;
    },
  });

  // ---------------------------------------------------------------- mare di nebbia: file di sbuffi disegnati nello shader
  /** Quanta strada ha fatto la nebbia: con la folata corre. */
  const flow = uniform(0);
  /** Quattro onde in viaggio: da dove (x, z), quanta strada, quanto alte. */
  const swells = Array.from({ length: 4 }, () => ({ node: uniform(new THREE.Vector4(0, 0, 0, 0)), age: 9, power: 0 }));
  /** Il puntatore che passa nella nebbia: dove (tangente dell'angolo) e quanto la gonfia. */
  const hand = uniform(new THREE.Vector2(0, 0));

  /** Larghezza degli sbuffi, cresta, velocità, e un numero di fila che nei decimali porta la tinta. */
  const row = varying(attribute<'vec4'>('aRow', 'vec4')) as unknown as Vec4Node;
  const line = floor(row.w).toVar();
  const here = varying(vec2(positionGeometry.x, positionGeometry.y)) as unknown as Vec2Node;
  const dry = kit.grain(here.mul(vec2(0.11, 0.3)).add(vec2(line.mul(0.31), 0)) as unknown as Vec2Node).toVar();
  const grid = vec2(here.x.sub(flow.mul(row.z)), here.y.sub(row.y)).div(row.x).toVar();
  /** Lo sbuffo che sta davanti in questo punto: dove siamo rispetto al suo centro (-1..1), chi è, se c'è. */
  let puff = vec4(0, -1, 0, 0) as unknown as Vec4Node;
  for (const k of [-1, 0, 1]) {
    const n = floor(grid.x).add(k).add(line.mul(41)).toVar();
    const a = chance(n as unknown as FloatNode).toVar();
    const b = chance(n.mul(1.71).add(3.1) as unknown as FloatNode).toVar();
    const radius = mix(0.6, 1.02, b).add(sin(shaderTime.mul(a.mul(0.5).add(0.4)).add(b.mul(TAU))).mul(0.05));
    const middle = vec2(floor(grid.x).add(k + 0.5).add(a.sub(0.5).mul(0.5)), mix(-0.2, -0.62, fract(b.mul(17.3))));
    const p = grid.sub(middle).div(vec2(radius, radius.mul(0.72))).toVar();
    // Tra due sbuffi sovrapposti vince quello col numero più alto.
    puff = mix(puff, vec4(p, a, 1), step(length(p), 1).mul(step(puff.z, a))).toVar() as unknown as Vec4Node;
  }
  /** Dal verde nerissimo alla carta, passando per la menta accesa: luce e ombra di uno sbuffo sono passi su questa scala. */
  const ramp = (t: FloatNode): Vec3Node => {
    const dark = mix(kit.tone('tint3'), kit.tone('tint1', -0.05), t.mul(4).clamp(0, 1));
    return mix(mix(dark, kit.tone('accent', -0.1), t.sub(0.25).mul(2.85).clamp(0, 1)), kit.tone('tint2', 0.45), t.sub(0.6).mul(2.5).clamp(0, 1)) as unknown as Vec3Node;
  };
  const sunny = puff.y.mul(0.92).sub(puff.x.mul(0.42)).add(dry.g.sub(0.5).mul(0.5)).toVar();
  const bands = smoothstep(0.34, 0.4, sunny).mul(0.17).sub(smoothstep(0.1, 0.02, sunny).mul(0.09)).sub(smoothstep(-0.5, -0.58, sunny).mul(0.07));
  const rim = smoothstep(0.86, 0.89, length(puff.xy)).mul(smoothstep(0.25, 0.45, sunny)).mul(puff.w).mul(0.16);
  // Dove scoppia la raggiera la nebbia prende più luce, e la perde verso i lati.
  const aside = positionView.x.div(positionView.z.negate()).div(TAN).sub(BURST.x).div(0.95).toVar();
  const dawn = exp(aside.mul(aside).negate()).mul(0.13).sub(0.05);
  const fogColor = ramp(fract(row.w).add(bands).add(rim).add(dawn) as unknown as FloatNode).mul(dry.r.sub(0.5).mul(0.14).add(1)) as unknown as Vec3Node;
  const heave = ((): FloatNode => {
    const { x, z } = positionGeometry;
    let sum = sin(x.mul(0.35).add(z.mul(0.6)).add(shaderTime.mul(0.45))).mul(0.07).add(sin(x.mul(0.9).sub(shaderTime.mul(0.7)).add(z)).mul(0.03)) as unknown as FloatNode;
    for (const { node } of swells) {
      const d = length(vec2(x.sub(node.x), z.sub(node.y))).sub(node.z).div(1.1);
      sum = sum.add(node.w.mul(exp(d.mul(d).negate()))) as unknown as FloatNode;
    }
    const away = z.negate().add(CAMERA);
    const near = x.div(away).sub(hand.x).div(0.1);
    return sum.add(hand.y.mul(away).mul(exp(near.mul(near).negate()))) as unknown as FloatNode;
  })();
  const fogPaint = kit.custom(fogColor, { position: vec3(positionGeometry.x, positionGeometry.y.add(heave), positionGeometry.z) as unknown as Vec3Node });
  fogPaint.maskNode = puff.w.add(step(grid.y, -0.45)).greaterThan(0.5);
  // Il segno cambia da uno sbuffo all'altro ma si perde verso il basso: così la linea segue la cresta e poi svanisce.
  const own = vec3(puff.z, fract(puff.z.mul(7.3)), fract(puff.z.mul(13.7))).sub(0.5).mul(smoothstep(-0.35, 0.3, puff.y)).mul(0.5);
  const crowd = vec3(fract(line.mul(0.618)), fract(line.mul(0.755)), fract(line.mul(0.57))).mul(0.5).add(0.25);
  fogPaint.mrtNode = kit.flat('set', 0).merge(mrt({ partId: vec4(crowd.add(own), 0) }));

  // Dal banco più vicino, e in ogni banco dalla fila più vicina: quel che sta dietro si ferma prima di essere dipinto.
  Object.entries(FOG).reverse().forEach(([name, rows], i) => {
    const near = [...rows].reverse();
    const strips = near.map(([y, z, wide, speed, tint], k) => {
      const away = TAN * (CAMERA - z);
      // Larga per gli schermi panoramici, e lunga in basso: in verticale la camera arretra e guarda fin laggiù.
      const [over, under] = [wide * 0.85, away * 0.9];
      const strip = new THREE.PlaneGeometry(away * 5.6, over + under, 96, 1).translate(0, level(y, z) + (over - under) / 2, z);
      const info = Array.from({ length: strip.getAttribute('position').count }, () => [wide, level(y, z), speed, 23 - i * 6 + k + tint]).flat();
      return strip.setAttribute('aRow', new THREE.Float32BufferAttribute(info, 4));
    });
    const mesh = kit.piece(name, { entrance: 'rise', delay: i * 0.08, loose: 0, tap: "Fai un'onda" }).mesh(mergeGeometries(strips), fogPaint);
    mesh.frustumCulled = false;
    // Il dito tocca la nebbia com'è disegnata: una fila di piani, ognuno fino alla sua cresta.
    mesh.raycast = ({ ray }, hits) => {
      for (const [y, z, wide] of near) {
        const distance = (z - ray.origin.z) / ray.direction.z;
        const point = ray.at(distance, new THREE.Vector3());
        if (distance > 0 && point.y < level(y, z) + wide * 0.12) return void hits.push({ distance, point, object: mesh });
      }
    };
  });

  // ---------------------------------------------------------------- in fondo: quel che resta delle gradinate
  const stands = STANDS.map(({ at, turn, tops }, i) => {
    const r = random(900 + i * 7);
    const piece = kit.piece(`gradinata-${i}`, { at: onScreen(...at), rot: [0.04, turn, 0], entrance: 'back', delay: 0.2 + i * 0.05, loose: 0.3 });
    const wide = tops.length * 0.78;
    isle(kit, piece, r, { radius: wide * 0.62, depth: 2.1, cracks: 0, teeth: 5 });
    piece.add(extrude(arcade(0.78, 0.62, tops), 0.4, 0), 'chalk', { at: [-wide / 2, 0, 0], tone: -0.05 });
    piece.add(extrude(arcade(0.52, 0.42, tops.slice(1).map((top) => top * 0.5)), 0.34, 0), 'chalk', { at: [-wide * 0.2, 1.25, -0.2], tone: -0.12 });
    return { piece, phase: r(0, TAU) };
  });

  // ---------------------------------------------------------------- isole e concorrenti
  const beams = light.map(() => ({ reach: new Spring({ stiffness: 60, damping: 13 }, 1), wait: 0 }));
  const rivals = SPOTS.map((where, i) => {
    const r = random(31 + i * 17);
    const { at: [sx, sy, z], size: [radius, depth], tall, stand, phone, drape: cloth } = where;
    const home = onScreen(sx, sy, z);
    const upright = phone && onScreen(...phone, z, CAMERA_PHONE);
    const isLow = sy < 0;
    const isNear = z > -7;
    const island = kit.piece(`isola-${i}`, {
      at: home,
      rot: [isLow ? 0.17 : 0.02, 0, 0],
      entrance: isLow ? 'rise' : 'drop',
      delay: 0.14 + ((i * 5) % 12) * 0.045,
      apart: [Math.sign(sx) * 0.5, isLow ? -0.25 : 0.25, -0.4],
      loose: 1.2,
      tap: "Scuoti l'isola",
    });
    const crust = i % 3 === 2 ? 'chalk' : 'tint2';
    const ground = isle(kit, island, r, { radius, depth, crust, cracks: radius > 1.2 ? 2 : 1, teeth: isNear ? 7 : 6, mark: isLow ? [...stand, tall * 0.62] : undefined });
    meadow(kit, island, r, ground, radius, isLow ? 4 + Math.round(radius) : 7, radius * (isNear ? 0.27 : 0.24), stand);
    for (const [x, d, high, thick, isWhole] of where.columns ?? []) column(island, [x * radius, ground(x * radius, d * radius), d * radius], high, thick, isWhole);
    for (const [x, d, links] of where.chains ?? []) chain(kit, island, x * radius, d * radius, links);
    if (cloth) drape(island, cloth[0] * radius, 0.73 * radius, cloth[1], cloth[2]);
    const figure = island.moving('concorrente', [stand[0], ground(...stand), stand[1]]);
    CAST[i]!(figure, kit);
    return {
      island,
      figure,
      stand,
      tall,
      radius,
      home,
      isLow,
      beam: beams[i]!,
      ground,
      foot: ground(...stand),
      /** Di quanto si sposta sugli schermi in verticale. */
      shift: upright ? { x: upright[0] - home[0], y: upright[1] - home[1] } : { x: 0, y: 0 },
      phase: r(0, TAU),
      pace: r(0.75, 1.1),
      /** Da che parte si rovescia: verso l'esterno, così il concorrente resta in vista. */
      side: sx > 0.1 ? -1 : 1,
      /** Quanto deve scendere per toccare la nebbia che ha davanti, e per sparirci dietro. */
      surface: home[1] - level(shore(z)[0] + 0.02, z),
      bottom: home[1] - level(shore(z)[0] - 0.06, z) + tall * 2.2,
      state: 'in piedi' as State,
      clock: 0,
      hits: 0,
      sink: new Spring({ stiffness: 42, damping: 8.4 }),
      tilt: new Spring({ stiffness: 64, damping: 4.6 }),
      lean: new Spring({ stiffness: 95, damping: 4.4 }),
      turn: new Spring({ stiffness: 26, damping: 5.6 }),
      squash: new Spring({ stiffness: 320, damping: 13 }),
      /** Il salto: quanto è alto e quanto va veloce. */
      high: 0,
      speed: 0,
      /** Secondi prima che gli arrivi l'onda di un colpo, e con che forza. */
      wait: -1,
      force: 0,
    };
  });
  type Rival = (typeof rivals)[number];
  // Il cuoco ha portato anche la pentola.
  const cook = rivals[10]!;
  const pot: P3 = [0.62, cook.ground(0.62, 0.35), 0.35];
  cook.island.add(new THREE.SphereGeometry(0.26, 14, 9, 0, TAU, Math.PI * 0.3, Math.PI * 0.7), 'rubber', { at: [pot[0], pot[1] + 0.3, pot[2]], scale: [1, 0.86, 1] });
  cook.island.add(new THREE.TorusGeometry(0.21, 0.035, 5, 16), 'chalk', { at: [pot[0], pot[1] + 0.44, pot[2]], rot: [Math.PI / 2, 0, 0] });

  // ---------------------------------------------------------------- l'arco: conci sospesi che si rimettono in fila
  const holder = rivals[0]!;
  const arch = new Flock(
    kit.piece('arco', { at: holder.home, rot: [0.17, 0, 0], entrance: 'rise', delay: 0.32, apart: [0.5, -0.25, -0.4], loose: 1.2, tap: "Monta e smonta l'arco" }),
  );
  const archFloor = holder.ground(ARCH.x, ARCH.z);
  const stones = Array.from({ length: ARCH.count + 4 }, (_, i) => {
    const r = random(700 + i);
    const part = arch.part();
    // Gli ultimi quattro sono i piedritti: due sotto e due sopra.
    const pier = i - ARCH.count;
    let home: P3;
    if (pier >= 0) {
      home = [ARCH.x + (pier % 2 ? 1 : -1) * (ARCH.half + ARCH.thick / 2), archFloor + ARCH.base * (pier < 2 ? 0.25 : 0.75), ARCH.z];
      arch.add(box(ARCH.thick * (pier < 2 ? 1.25 : 1), ARCH.base * 0.48, 0.28, 0), 'chalk', { tone: r(-0.16, 0) });
    } else {
      const isKey = i === (ARCH.count - 1) / 2;
      const outer = ARCH.half + ARCH.thick * (isKey ? 1.35 : 1);
      const at = (q: number, k: number): Flat => [-Math.cos((k / ARCH.count) * Math.PI) * q, Math.sin((k / ARCH.count) * Math.PI) * q];
      const [cx, cy] = at(ARCH.half + ARCH.thick / 2, i + 0.5);
      const corners = [at(ARCH.half, i + 0.03), at(outer, i + 0.03), at(outer, i + 0.97), at(ARCH.half, i + 0.97)].map(([x, y]): [number, number] => [x - cx, y - cy]);
      arch.add(extrude(corners, isKey ? 0.34 : 0.28, 0), isKey ? 'accent' : 'chalk', { tone: isKey ? -0.05 : r(-0.16, 0) });
      home = [ARCH.x + cx, archFloor + ARCH.base + cy, ARCH.z];
    }
    // Smontato non è a terra: i conci alti restano sospesi, come tutto il resto quassù.
    const loose = pier >= 0 || i === 0 || i === ARCH.count - 1 ? 0 : 1;
    const out = (i - (ARCH.count - 1) / 2) / ARCH.count;
    const away: P3 = [out * 0.5 * loose, r(0.12, 0.3) * loose, r(-0.1, 0.18) * loose];
    const twist: P3 = [r(-0.5, 0.5) * loose, r(-0.5, 0.5) * loose, r(-0.6, 0.6) * loose];
    return { part, home, away, twist, loose, phase: r(0, TAU), join: new Spring({ stiffness: 120, damping: 11 }), wait: 0 };
  });
  let isArchWhole = false;

  // ---------------------------------------------------------------- schegge in orbita attorno alle isole basse, e zattere d'erba che la nebbia porta via davanti a tutto
  const shards = new Flock(kit.piece('schegge', { entrance: 'grow', delay: 0.4, loose: 0.3 }));
  const bits = Array.from({ length: 26 }, (_, i) => {
    const r = random(1200 + i);
    const host = i < 20 ? rivals[[11, 0, 10, 1][i % 4]!] : undefined;
    const part = shards.part();
    const radius = host ? r(0.06, 0.13) : r(0.13, 0.27);
    if (host) tooth(kit, shards, r, [0, radius * 0.5, 0], radius, radius * r(1.4, 2.4));
    else {
      const ground = isle(kit, shards, r, { radius, depth: radius * 1.6, cracks: i % 2, teeth: 3, chips: 0 });
      meadow(kit, shards, r, ground, radius, 4, radius * 0.55, [9, 9]);
    }
    // Le prime venti girano (angolo, raggio, velocità), le altre stanno in fila davanti a tutto (x, z).
    const orbit = { angle: (Math.floor(i / 4) / 5) * TAU + r(-0.3, 0.3), reach: r(1.22, 1.42), speed: r(0.1, 0.16) };
    return { part, host, orbit, x: (i - 20) * 2 + r(-0.7, 0.7), y: r(-0.12, 0.12), z: r(-0.95, -0.35), spin: r(0.2, 0.7), phase: r(0, TAU) };
  });

  // ---------------------------------------------------------------- coriandoli che salgono, e la festa li moltiplica
  const FLAKES = 260;
  const flake = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.06, 0.06), undefined, FLAKES);
  const id = instanceIndex;
  const life = fract(hash(id).add(shaderTime.mul(hash(id.add(9)).mul(0.03).add(0.025))));
  const flip = abs(sin(shaderTime.mul(hash(id.add(4)).mul(3).add(1.5)).add(hash(id.add(2)).mul(TAU)))).mul(0.8).add(0.2);
  const isOut = step(hash(id.add(12)), glory.mul(0.85).add(0.16));
  const grown = glory.mul(hash(id.add(3)).mul(1.4).add(0.5)).add(1);
  flake.material = kit.veil(
    mix(kit.tone('chalk'), kit.tone('tint1', 0.1), step(0.55, hash(id.add(7)))) as unknown as Vec3Node,
    isOut as unknown as FloatNode,
    {
      position: vec3(
        positionLocal.x.mul(flip).mul(grown).add(hash(id.add(5)).sub(0.5).mul(17)).sub(life.mul(1.6)),
        positionLocal.y.mul(grown).add(life.mul(14)).sub(7),
        hash(id.add(6)).mul(-6).sub(5),
      ) as unknown as Vec3Node,
    },
  );
  flake.frustumCulled = false;
  const still = new THREE.Matrix4();
  for (let i = 0; i < FLAKES; i++) flake.setMatrixAt(i, still);
  kit.piece('coriandoli', { entrance: 'grow', delay: 0.6, loose: 0 }).group.add(flake);

  // ---------------------------------------------------------------- spruzzi di nebbia dove qualcosa affonda
  const DROPS = 26;
  // Lo stesso verde della fila da cui saltano: più lontana, più chiara.
  const splashTint = positionView.z.negate().sub(8.3).div(16.3).clamp(0, 1).sqrt().mul(0.69).add(0.24);
  const splashSun = varying(positionGeometry.y.mul(0.92).sub(positionGeometry.x.mul(0.42)));
  const splashPaint = kit.custom(ramp(splashTint.add(step(0.3, splashSun).mul(0.16)).sub(step(splashSun, -0.1).mul(0.1)) as unknown as FloatNode));
  const drop = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20), splashPaint, DROPS);
  drop.frustumCulled = false;
  const drops = Array.from({ length: DROPS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, radius: 0, life: 0 }));
  for (let i = 0; i < DROPS; i++) drop.setMatrixAt(i, matrix.makeScale(0, 0, 0));
  kit.piece('spruzzi', { entrance: 'none', loose: 0 }).group.add(drop);
  let nextDrop = 0;

  // ---------------------------------------------------------------- il colpo che vola da un'isola all'altra, e la corona di chi resta: scuri, perché il cielo è acceso
  const bolt = kit.piece('colpo', { entrance: 'none', loose: 0 });
  for (const [x, q] of [[0, 0.24], [-0.52, 0.13], [-0.86, 0.08]] as const) bolt.add(new THREE.OctahedronGeometry(q), 'rubber', { at: [x, 0, 0], scale: [1.7, 0.8, 0.8] });
  const crown = kit.piece('corona', { entrance: 'none', loose: 0 });
  // Una fascia a zigzag che si apre verso l'alto, con un lume su ogni punta.
  const brim = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * TAU;
    const [q, y] = i % 2 ? [0.26, 0.07] : [0.32, 0.32];
    return { foot: [Math.sin(a) * 0.22, -0.12, Math.cos(a) * 0.22] as P3, top: [Math.sin(a) * q, y, Math.cos(a) * q] as P3 };
  });
  const band = brim.map(({ foot, top }, i): P3[] => [foot, brim[(i + 1) % 12]!.foot, brim[(i + 1) % 12]!.top, top]);
  crown.add(geometria(band), 'rubber');
  crown.add(geometria(band.map((face) => [...face].reverse())), 'tint1', { tone: -0.35 });
  crown.add(cylinder(0.262, 0.245, 0.08, 12, 0), 'accent', { at: [0, -0.05, 0], tone: -0.1 });
  for (const { top } of brim.filter((_, i) => i % 2 === 0)) crown.add(new THREE.OctahedronGeometry(0.075), 'glow', { at: [top[0], top[1] + 0.05, top[2]], glow: 1 });

  // ---------------------------------------------------------------- la partita
  const joy = new Spring({ stiffness: 12, damping: 6 });
  const notch = new Spring({ stiffness: 38, damping: 6 });
  const hem = new Spring({ stiffness: 9, damping: 5 }, ZONE.wide);
  const luck = random(77);
  const queue = [...FIRST_ROUND];
  const shot = { clock: 0, from: new THREE.Vector3(), to: new THREE.Vector3(), target: null as Rival | null };
  /** Secondi al prossimo che cade, e quanti sono caduti in questo giro. */
  let countdown = 0;
  let falls = 0;
  /** Secondi di festa, o -1 se si gioca ancora. */
  let party = -1;
  let winner: Rival | null = null;
  /** Tutti giù in fretta: all'oggetto è rimasto un lume solo. */
  let isRush = false;
  /** 0-1: la folata mandata dall'oggetto. */
  let squall = 0;
  let nextSwell = 0;
  let waves = 0;

  /** Un'onda nella nebbia: parte da un punto e gira intorno. */
  const ripple = (x: number, z: number, power: number): void => {
    if (reducedMotion) return;
    const swell = swells[nextSwell++ % swells.length]!;
    swell.node.value.set(x, z, 0, 0);
    swell.age = 0;
    swell.power = power;
  };
  const splash = ({ home: [x, , z], radius }: Rival, power: number): void => {
    if (reducedMotion) return;
    const force = power * clamp(radius, 0.7, 1.2);
    ripple(x, z, 0.4 * force);
    const [crest, front] = shore(z);
    for (let i = 0; i < 9; i++) {
      const bit = drops[nextDrop++ % DROPS]!;
      const aside = luck(-1, 1);
      bit.x = (x * (CAMERA - front)) / (CAMERA - z) + aside * 0.5;
      bit.y = level(crest - 0.02, front);
      bit.z = front + 0.05 + i * 0.01;
      bit.vx = aside * 2 * force;
      bit.vy = luck(2.2, 4.4) * force;
      bit.radius = (0.12 + (1 - Math.abs(aside)) * luck(0.1, 0.3)) * force;
      bit.life = 1;
    }
  };
  /** Quanto la nebbia è alzata dalle onde in un punto: chi galleggia lì vicino la segue. */
  const ride = (x: number, z: number): number => {
    let sum = 0;
    for (const { node } of swells) {
      const d = (Math.hypot(x - node.value.x, z - node.value.y) - node.value.z) / 1.1;
      sum += node.value.w * Math.exp(-d * d);
    }
    return sum;
  };

  const isUp = ({ state }: Rival): boolean => state === 'in piedi';
  const standing = (): number => {
    let sum = 0;
    for (const { state } of rivals) if (state === 'in piedi' || state === 'torna') sum++;
    return sum;
  };
  /** Dov'è un concorrente adesso, all'altezza delle mani. */
  const whereIs = ({ home, stand, tall, island, figure }: Rival, out: THREE.Vector3): THREE.Vector3 =>
    out.set(home[0] + island.group.position.x + stand[0], home[1] + island.group.position.y + figure.group.position.y + tall * 0.6, home[2] + stand[1]);
  const leap = (rival: Rival, speed: number): void => {
    if (reducedMotion || rival.high > 0) return;
    rival.speed = speed;
    rival.high = 0.001;
    rival.squash.kick(2.6);
  };
  /** Salto con piroetta: è l'esultanza di chi resta. */
  const twirl = (rival: Rival): void => {
    leap(rival, 3.6);
    rival.turn.target += TAU * calm;
  };
  /** Sotto la nebbia, col raggio spento. */
  const vanish = (rival: Rival): void => {
    rival.state = 'giù';
    rival.sink.snap(rival.bottom);
    rival.tilt.snap(0);
    rival.lean.snap(0);
    rival.beam.reach.target = -0.25;
  };
  const topple = (rival: Rival): void => {
    if (!isUp(rival) || rival === winner) return;
    if (reducedMotion) return vanish(rival);
    rival.state = 'cede';
    rival.clock = 0;
    rival.lean.kick(rival.side * 5);
  };
  /** Un colpo a un'isola: al terzo cade. */
  const hurt = (rival: Rival, damage: number): void => {
    if (!isUp(rival)) return;
    rival.hits += damage;
    rival.tilt.kick(rival.side * 1.5 * damage * calm);
    rival.lean.kick(-rival.side * 5.5 * damage * calm);
    if (rival.hits >= 3) topple(rival);
  };
  const victim = (): Rival | undefined => rivals[queue.find((n) => isUp(rivals[n]!)) ?? -1];
  /** Qualcuno in piedi tira: il colpo parte dalle sue mani e il bersaglio cede quando arriva. */
  const shoot = (target: Rival): void => {
    const others = rivals.filter((rival) => isUp(rival) && rival !== target);
    const from = others[Math.floor(luck(0, others.length))];
    if (!from) return topple(target);
    shot.clock = 0;
    shot.target = target;
    whereIs(from, shot.from);
    from.lean.kick(target.home[0] > from.home[0] ? -7 : 7);
    from.squash.kick(2);
  };
  const restart = (): void => {
    party = -1;
    winner = null;
    isRush = false;
    joy.target = 0;
    countdown = 3.4;
    let turn = 0;
    for (const rival of rivals) {
      rival.hits = 0;
      if (isUp(rival)) continue;
      rival.state = 'torna';
      rival.clock = -0.16 * turn++;
      rival.beam.wait = 0.16 * turn + 0.25;
      rival.beam.reach.target = 1;
    }
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(luck(0, i + 1));
      [queue[i], queue[j]] = [queue[j]!, queue[i]!];
    }
    const stars = isPortrait() ? FINALISTS.tall : FINALISTS.wide;
    queue.push(...queue.splice(queue.indexOf(stars[Math.floor(luck(0, stars.length))]!), 1));
  };
  const celebrate = (rival: Rival): void => {
    winner = rival;
    party = 0;
    joy.target = 1;
    const from = rivals.indexOf(rival);
    beams.forEach((beam, i) => {
      beam.reach.target = 1;
      beam.wait = 0.35 + Math.min(Math.abs(i - from), LANES - Math.abs(i - from)) * 0.07;
    });
  };

  /** Un passo nella vita di un concorrente e della sua isola. */
  const live = (rival: Rival, dt: number): void => {
    const { sink, tilt, side, beam } = rival;
    rival.clock += dt;
    if (rival.state === 'cede') {
      tilt.target = side * (0.14 + rival.clock * 0.3);
      if (rival.clock > 0.75) {
        rival.state = 'cade';
        beam.reach.target = -0.25;
        beam.wait = 0;
        leap(rival, 3);
      }
    } else if (rival.state === 'cade') {
      const before = sink.value;
      sink.velocity += 13 * dt;
      sink.value += sink.velocity * dt;
      tilt.target = side * Math.min(1.1, 0.36 + (rival.clock - 0.75) * 0.7);
      if (before < rival.surface && sink.value >= rival.surface) splash(rival, 1);
      if (sink.value > rival.bottom) vanish(rival);
    } else if (rival.state === 'torna' && rival.clock > 0) {
      if (sink.target !== 0) splash(rival, 0.7);
      sink.target = 0;
      if (reducedMotion) sink.snap(0);
      else sink.step(dt);
      if (Math.abs(sink.value) < 0.05) {
        rival.state = 'in piedi';
        leap(rival, 1.8);
      }
    } else if (rival.state === 'in piedi') {
      sink.step(dt);
      // Chi ha già preso un colpo resta storto: si vede chi sta per cedere.
      tilt.target = side * rival.hits * 0.06;
    }
    if (rival.wait > 0 && (rival.wait -= dt) <= 0) {
      leap(rival, rival.force);
      tilt.kick(side * rival.force * 0.25 * calm);
    }
    tilt.step(dt);
    rival.lean.step(dt);
    rival.turn.step(dt);
    rival.squash.step(dt);
    if (rival.high > 0) {
      rival.speed -= 15 * dt;
      rival.high = Math.max(0, rival.high + rival.speed * dt);
      if (rival.high === 0) rival.squash.kick(-3);
    }
  };

  const play = (dt: number): void => {
    if (shot.target && (shot.clock += dt) > 0.5) {
      topple(shot.target);
      shot.target.tilt.kick(shot.target.side * 2.4);
      shot.target = null;
    }
    if (winner) {
      for (const beat of LEAPS) if (party < beat && party + dt >= beat) {
        twirl(winner);
        ripple(winner.home[0], winner.home[2], 0.3);
      }
      party += dt;
      if (party > 4) joy.target = 0;
      if (party > 5.4) restart();
      return;
    }
    countdown -= dt;
    if (countdown > 0) return;
    if (standing() > 1) {
      // Col movimento ridotto nessuno tira: cade solo chi tocca chi guarda.
      if (reducedMotion && !isRush) return;
      const rival = victim();
      if (rival) (isRush ? topple : shoot)(rival);
      countdown = isRush ? 0.14 : ++falls < 4 ? 0.6 : luck(2.2, 3.8);
    } else if (rivals.every(({ state }) => state === 'in piedi' || state === 'giù')) {
      const last = rivals.find(isUp);
      if (last) celebrate(last);
      else restart();
    }
  };

  /** Mette in posa un'isola e chi ci sta sopra. */
  const poseRival = (rival: Rival, { time, pointer, presence }: SetFrame, gust: number, isTall: boolean): void => {
    const { island, figure, home, shift, phase, pace, tall } = rival;
    island.group.visible = rival.state !== 'giù' && !(rival.state === 'torna' && rival.clock < 0);
    if (!island.group.visible) return;
    const fear = rival.state === 'cede' ? 1 : 0;
    const shiver = Math.sin(time * 40) * 0.035 * fear;
    const wave = rival.isLow ? ride(home[0], home[2]) * 0.8 : 0;
    island.group.position.set(shiver, swayBy(time, pace * 0.85, phase) * 0.075 * calm + wave - rival.sink.value, 0);
    if (isTall) island.group.position.add(vertex.set(shift.x, shift.y, 0));
    island.group.rotation.set(swayBy(time, pace * 0.5, phase) * 0.02 * calm, 0, swayBy(time, pace * 0.6, phase * 2) * 0.028 * calm + rival.tilt.value + shiver * 0.4);
    // Sull'isola che si inclina cerca di stare dritto; col vento si piega; e segue il puntatore con lo sguardo.
    const look = clamp((pointer.x - home[0] * 0.6) * 0.22, -0.7, 0.7) * presence;
    const sway = rival.lean.value * 0.4 - rival.tilt.value * 0.75 + swayBy(time, pace * 1.7, phase) * 0.045 * calm + gust * 0.12 + Math.sin(time * 23) * 0.16 * fear;
    const squash = 1 + rival.squash.value * 0.35 + swayBy(time, pace * 2.4, phase) * 0.022 * calm;
    figure.group.position.y = rival.foot + rival.high;
    figure.group.rotation.set(0, look + rival.turn.value, sway);
    figure.group.scale.set(tall / Math.sqrt(squash), tall * squash, tall / Math.sqrt(squash));
  };

  /** Una scheggia gira attorno alla sua isola e la segue dovunque vada; una zattera va con la nebbia, e uscita da una parte rientra dall'altra. */
  const poseBit = ({ part, host, orbit, x, y, z, spin, phase }: (typeof bits)[number], time: number): void => {
    const float = y + swayBy(time, 0.7, phase) * 0.07 * calm;
    if (host) {
      const a = orbit.angle - flow.value * orbit.speed;
      const { group } = host.island;
      vertex.copy(group.parent!.position).add(group.position);
      vertex.x += Math.cos(a) * orbit.reach * host.radius;
      vertex.y += float - (0.16 + Math.sin(a) * 0.2) * host.radius - (group.visible ? 0 : 20);
      vertex.z += Math.sin(a) * orbit.reach * host.radius * 0.85;
    } else {
      const along = ((((x + flow.value * 0.3) % 12) + 18) % 12) - 6;
      vertex.set(along, float + level(-0.9, z) + ride(along, z) * 0.8, z);
    }
    const tilt = (host ? 0.4 : 0.09) * calm;
    shards.pose(part, vertex.x, vertex.y, vertex.z, swayBy(time, 0.4, phase) * tilt, (host ? time * spin * calm : 0) + phase, swayBy(time, 0.5, phase * 2) * tilt);
  };

  const poseBolt = ({ from, to, clock, target }: typeof shot): void => {
    bolt.group.visible = target !== null;
    if (!target) return;
    const t = clamp(clock / 0.5, 0, 1);
    bolt.group.position.lerpVectors(from, whereIs(target, to), t);
    bolt.group.position.y += Math.sin(t * Math.PI) * 0.9;
    bolt.group.rotation.z = Math.atan2(to.y - from.y + Math.cos(t * Math.PI) * 2.8, to.x - from.x);
    bolt.group.scale.setScalar((CAMERA - bolt.group.position.z) * 0.042);
  };

  const poseCrown = (time: number): void => {
    crown.group.visible = winner !== null && party > 0.4;
    if (!winner || !crown.group.visible) return;
    const above = (1 - clamp((party - 0.4) * 4, 0, 1)) * 1.4 + swayBy(time, 3, 0) * 0.03;
    whereIs(winner, crown.group.position).y += winner.tall * 1.18 + above * calm;
    crown.group.rotation.set(0.25, time * 1.6 * calm, 0);
    crown.group.scale.setScalar(winner.tall * 1.1);
  };

  /** Gli spruzzi in volo, un dodicesimo di secondo alla volta. */
  const poseDrops = (): void => {
    for (let i = 0; i < DROPS; i++) {
      const bit = drops[i]!;
      if (bit.life <= 0) continue;
      bit.life -= 0.076;
      bit.x += bit.vx / 12;
      bit.vy -= 11 / 12;
      bit.y += bit.vy / 12;
      const size = bit.radius * clamp(bit.life * 2, 0, 1);
      drop.setMatrixAt(i, matrix.makeScale(size, size, size).setPosition(bit.x, bit.y, bit.z));
      drop.instanceMatrix.needsUpdate = true;
    }
  };

  type Sound = 'crystal_break' | 'wood_block' | 'wind_gust' | 'crown_tick' | 'plate_slide';
  const say = (sound: Sound, gain: number, rate = 1): void => emit({ type: 'sfx', id: sound, gain, rate });

  return {
    air: { slot: 'accent', tone: 0.15, from: 13, to: 32, max: 0.7 },
    shadow: 0,
    wind: -1.1,
    onEnter() {
      party = -1;
      winner = null;
      shot.target = null;
      isRush = false;
      falls = 0;
      countdown = 0.75;
      queue.splice(0, queue.length, ...FIRST_ROUND);
      joy.snap(0);
      hem.snap(ZONE.wide);
      for (const rival of rivals) {
        rival.state = 'in piedi';
        rival.hits = rival.high = rival.speed = 0;
        rival.wait = -1;
        for (const spring of [rival.sink, rival.tilt, rival.lean, rival.turn, rival.squash]) spring.snap(0);
      }
      // I raggi scattano fuori uno alla volta, sparsi.
      beams.forEach((beam, i) => {
        light[i] = 1 - calm;
        beam.reach.snap(1 - calm);
        beam.reach.target = 1;
        beam.wait = 0.05 + ((i * 7) % LANES) * 0.035;
      });
    },
    update(frame) {
      const { dt, time, onTwos, pointer, gaze, presence } = frame;
      squall = Math.max(0, squall - dt / 2.6);
      const gust = calm * Math.max(game?.folata ?? 0, Math.min(1, squall * 1.6));
      play(dt);
      if (!reducedMotion) {
        flow.value -= dt * (1 + gust * 3);
        materials.uniforms.wind.value.x = -1.1 - gust * 1.8;
      }
      for (const rival of rivals) live(rival, dt);
      for (let i = 0; i < LANES; i++) {
        const { reach, wait } = beams[i]!;
        if (wait > 0) beams[i]!.wait -= dt;
        else light[i] = Math.max(0, reach.step(dt));
      }
      hem.target = winner ? ZONE.open : ZONE.tight + ((standing() - 1) / (rivals.length - 1)) * (ZONE.wide - ZONE.tight);
      zone.value = reducedMotion ? hem.target : hem.step(dt);
      glory.value = clamp(joy.step(dt), 0, 1);
      swing.value = gaze.x * 0.16 * presence + notch.step(dt);
      for (const swell of swells) {
        swell.age += dt;
        swell.node.value.z = swell.age * 3.4;
        swell.node.value.w = swell.power * Math.min(1, swell.age * 9) * Math.exp(-swell.age * 1.05);
      }
      const low = clamp((-pointer.y / (CAMERA * TAN) - 0.1) * 2.4, 0, 1);
      hand.value.set(pointer.x / CAMERA, low * presence * 0.022 * calm);
      for (const stone of stones) {
        if (stone.wait > 0) stone.wait -= dt;
        else stone.join.step(dt);
      }
      if (!onTwos) return;

      const isTall = isPortrait();
      for (const rival of rivals) poseRival(rival, frame, gust, isTall);
      for (const { piece, phase } of stands) {
        piece.group.position.y = swayBy(time, 0.4, phase) * 0.12 * calm;
        piece.group.rotation.z = swayBy(time, 0.3, phase) * 0.02 * calm;
      }
      for (const bit of bits) poseBit(bit, time);
      shards.flush();
      arch.piece.group.visible = holder.island.group.visible;
      arch.piece.group.position.copy(holder.island.group.position);
      arch.piece.group.rotation.copy(holder.island.group.rotation);
      for (const { part, home, away, twist, phase, loose, join } of stones) {
        const off = 1 - join.value;
        const lift = away[1] + swayBy(time, 0.9, phase) * 0.03 * loose * calm;
        const roll = twist[2] + swayBy(time, 0.6, phase) * 0.12 * loose * calm;
        arch.pose(part, home[0] + away[0] * off, home[1] + lift * off, home[2] + away[2] * off, twist[0] * off, twist[1] * off, roll * off);
      }
      arch.flush(true);
      poseBolt(shot);
      poseCrown(time);
      poseDrops();
    },
    onEvent(event) {
      if (event.type !== 'sfx') return;
      // Un lume spento ferisce qualcuno; col lume solo cadono tutti; riaccesi i lumi si ricomincia.
      if (event.id === 'crystal_break') {
        const rival = rivals.find((one) => isUp(one) && one.hits > 0) ?? victim();
        if (rival && standing() > 1) hurt(rival, 1.5);
      } else if (event.id === 'bronze_bell') {
        isRush = true;
        countdown = 0;
      } else if (event.id === 'explode_close') restart();
      else if (reducedMotion) return;
      else if (event.id === 'dial_click') {
        // Cambia l'arena: la raggiera scatta come una ghiera e tutti si girano a guardare.
        notch.kick(-7);
        for (const rival of rivals) rival.turn.target += TAU;
      } else if (event.id === 'wind_gust') squall = 1;
      else if (event.id === 'wood_block') ripple(0, -1.5, 0.22);
    },
    onImpact(origin, strength) {
      if (reducedMotion) return;
      ripple(origin.x, -1.5, 0.42 * strength);
      for (const rival of rivals) {
        rival.wait = Math.hypot(rival.home[0] - origin.x, rival.home[1] - origin.y, rival.home[2]) / 15 + 0.02;
        rival.force = 1.4 + strength * 1.8;
      }
    },
    onTap(name, point) {
      if (name === 'arco') {
        isArchWhole = !isArchWhole;
        const to = isArchWhole ? 1 : 0;
        stones.forEach(({ join }, i) => {
          stones[i]!.wait = Math.abs(i - (isArchWhole ? 0 : 4)) * 0.06 * calm;
          join.target = to;
          if (reducedMotion) join.snap(to);
        });
        // All'ultimo concio il mago fa un salto.
        if (isArchWhole) [holder.wait, holder.force] = [0.75, 3];
        say(isArchWhole ? 'plate_slide' : 'wood_block', 0.5);
      } else if (name.startsWith('nebbia')) {
        // Insistendo l'onda cresce, e alla terza fa ballare tutto l'arcipelago.
        waves = (waves % 3) + 1;
        ripple(point.x, point.z, 0.35 + waves * 0.3);
        if (waves === 3) for (const rival of rivals) [rival.wait, rival.force] = [Math.hypot(rival.home[0] - point.x, rival.home[2] - point.z) / 6 + 0.05, 2.6];
        say('wind_gust', 0.25 + waves * 0.1, 1.3 - waves * 0.12);
      } else {
        const rival = rivals[Number(name.slice(6))]!;
        if (rival === winner) {
          twirl(rival);
          return say('crown_tick', 0.5);
        }
        hurt(rival, 1);
        say(rival.hits >= 3 ? 'crystal_break' : 'wood_block', 0.5, 0.85 + rival.hits * 0.1);
      }
    },
  };
}
