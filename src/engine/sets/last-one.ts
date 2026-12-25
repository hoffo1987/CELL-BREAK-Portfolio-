import * as THREE from 'three/webgpu';
import { abs, attribute, exp, float, floor, fract, hash, instanceIndex, int, length, log2, mix, mrt, positionGeometry, positionLocal, sin, smoothstep, step, uniform, uniformArray, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { Partita } from '../../worlds/last-one/arene';
import { geometria, type P3 } from '../../worlds/last-one/isola';
import { box, cylinder, extrude, softLathe, tube } from '../artifacts/kit';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../celPipeline';
import type { SlotName } from '../palette';
import { clamp, random, type SetKit, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * LAST ONE STANDING, "L'arcipelago dell'arena": niente pavimento, solo isole spaccate sopra un mare di nebbia.
 * Dietro l'oggetto parte un raggio per concorrente. È una partita vera in miniatura: chi perde affonda con la sua isola
 * e il suo raggio rientra come una lama; quando ne resta uno solo il cielo si riaccende tutto, e si ricomincia.
 */

const TAU = Math.PI * 2;
/** Camera a riposo, e metà altezza inquadrata a un'unità di distanza. */
const CAMERA = 7.1;
const TAN = Math.tan((19 * Math.PI) / 180);
/** Un punto dello schermo a riposo, in mezze altezze dal centro, portato alla profondità `z`. */
const onScreen = (x: number, y: number, z: number): P3 => [x * TAN * (CAMERA - z), y * TAN * (CAMERA - z), z];

/** Da qui partono i raggi: il centro dell'anello, visto sullo sfondo. */
const BURST = { x: 0.111, y: 0.284 };
/** Spicchi in un giro intero: dodici stanno sopra la nebbia, uno per concorrente, gli altri quattro li copre lei. */
const LANES = 16;

type Random = ReturnType<typeof random>;
type Flat = readonly [number, number];

/** Dove si posano i solidi: un pezzo del set, o una parte di uno stormo. */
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
  const tone = r(-0.1, 0.1);
  for (const [k, slot] of (['tint1', 'tint1', 'tint3'] as const).entries()) {
    const upper = rings[k]!;
    const lower = rings[k + 1];
    const faces = upper.flatMap((p, i): P3[][] => {
      const j = (i + 1) % sides;
      return lower ? [[lower[i]!, lower[j]!, upper[j]!], [lower[i]!, upper[j]!, p]] : [[tip, upper[j]!, p]];
    });
    piece.add(geometria(faces), slot, { tone: tone + [0.06, -0.34, -0.1][k]!, outline: outline + k * 0.13 });
  }
}

interface Isle {
  radius: number;
  depth: number;
  crust?: SlotName;
  /** Quante spaccature attraversano la crosta. */
  cracks?: number;
  teeth?: number;
}

/** Un pezzo d'arena alla deriva: lastre spaccate sopra, denti di roccia sotto. Restituisce l'altezza del suolo in un punto. */
function isle(kit: SetKit, piece: Bench, r: Random, { radius, depth, crust = 'tint2', cracks = 1, teeth = 6 }: Isle): (x: number, z: number) => number {
  const sides = 10;
  const thick = 0.1 * radius + 0.03;
  const turn = r(0, TAU);
  const rim = Array.from({ length: sides }, (_, i): Flat => {
    const a = turn + ((i + r(-0.3, 0.3)) / sides) * TAU;
    const q = radius * r(0.86, 1.1);
    return [Math.sin(a) * q, Math.cos(a) * q * 0.8];
  });
  let plates: Flat[][] = [rim];
  const gap = 0.02 * radius + 0.006;
  for (let i = 0; i < cracks; i++) {
    const a = r(-0.5, 0.5) + i * 1.4;
    const [nx, nz] = [Math.cos(a), Math.sin(a)];
    const from = r(-0.3, 0.3) * radius;
    plates = plates.flatMap((p) => [cut(p, nx, nz, from + gap), cut(p, -nx, -nz, gap - from)]).filter((p) => p.length > 2);
  }
  const slabs = plates.map((shape) => ({ shape, y: r(-0.05, 0.07) * radius, tilt: [r(-0.05, 0.05), r(-0.05, 0.05)] as const }));
  for (const { shape, y, tilt } of slabs) {
    const ring = (f: number, down: number): P3[] => shape.map(([x, z]) => [x * f, y + x * tilt[0] + z * tilt[1] - down, z * f]);
    const [top, lip, under] = [ring(1, 0), ring(1.035, thick * 0.35), ring(0.94, thick)];
    const outline = kit.nextSeed();
    const tone = r(-0.04, 0.16);
    const wall = (upper: P3[], lower: P3[]): P3[][] => upper.map((p, i) => [lower[i]!, lower[(i + 1) % lower.length]!, upper[(i + 1) % upper.length]!, p]);
    piece.add(geometria([top]), crust, { tone: tone + 0.06, outline });
    piece.add(geometria(wall(top, lip)), crust, { tone, outline });
    piece.add(geometria([...wall(lip, under), [...under].reverse()]), crust, { tone: tone - 0.14, outline: outline + 0.17 });
  }
  // Sotto le spaccature si vede il buio, non il cielo.
  piece.add(geometria([rim.map(([x, z]): P3 => [x * 0.9, -thick * 0.7, z * 0.9])]), 'rubber');

  tooth(kit, piece, r, [r(-0.1, 0.1) * radius, -thick * 0.8, 0], radius * 0.62, depth - thick);
  for (let i = 0; i < teeth; i++) {
    const a = ((i + r(-0.25, 0.25)) / teeth) * TAU;
    const q = radius * r(0.46, 0.6);
    tooth(kit, piece, r, [Math.sin(a) * q, -thick * 0.8, Math.cos(a) * q * 0.8], radius * r(0.32, 0.46), depth * r(0.38, 0.78));
  }
  for (let i = 0; i < 4; i++) {
    const a = r(-1.7, 1.7);
    tooth(kit, piece, r, [Math.sin(a) * radius * 0.8, -thick * 0.8, Math.cos(a) * radius * 0.62], radius * r(0.14, 0.22), depth * r(0.16, 0.36));
  }
  return (x, z) => {
    const slab = slabs.find(({ shape }) => isInside(shape, x, z));
    return slab ? slab.y + x * slab.tilt[0] + z * slab.tilt[1] : 0;
  };
}

/** Ciuffi d'erba tagliente lungo l'orlo davanti: lame piatte rivolte a chi guarda, così di loro resta solo la sagoma. */
function meadow(kit: SetKit, piece: Bench, r: Random, ground: (x: number, z: number) => number, radius: number, tufts: number, tall: number, keep: readonly Flat[] = []): void {
  const outline = kit.nextSeed();
  const slots = [['tint1', 0.05], ['accent', -0.15], ['accent', 0.2]] as const;
  const at: number[][] = slots.map(() => []);
  for (let i = 0; i < tufts; i++) {
    const a = r(-1.45, 1.45);
    const q = radius * r(0.62, 0.9);
    const [x, z] = [Math.sin(a) * q, Math.cos(a) * q * 0.8];
    if (keep.some(([kx, kz]) => Math.abs(kx - x) < tall * 0.7 && z > kz - 0.1)) continue;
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
  for (const [k, [slot, tone]] of slots.entries()) {
    if (at[k]!.length === 0) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(at[k]!, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(at[k]!.map((_, i) => [-0.3, 0.5, 0.81][i % 3]!), 3));
    piece.add(geometry, slot, { tone, outline, sway: (_x, y) => Math.max(0, y) * 0.55 });
  }
}

/** Una colonna dell'arena: con il capitello se è rimasta intera, altrimenti troncata di sbieco. */
function column(piece: Bench, at: P3, high: number, thick: number, isWhole: boolean): void {
  const [x, y, z] = at;
  piece.add(box(thick * 3, thick * 0.8, thick * 3, 0), 'chalk', { at: [x, y + thick * 0.4, z], rot: [0, 0.25, 0], tone: -0.12 });
  const shaft = new THREE.CylinderGeometry(thick * 0.88, thick, high, 8, 1).translate(0, high / 2, 0);
  if (!isWhole) {
    const p = shaft.getAttribute('position');
    for (let i = 0; i < p.count; i++) if (p.getY(i) > high * 0.6) p.setY(i, high + p.getX(i) * 1.5 + Math.sin(p.getZ(i) * 90) * thick * 0.3);
  }
  piece.add(shaft.toNonIndexed(), 'chalk', { at: [x, y + thick * 0.7, z] });
  for (const k of [0.36, 0.7]) if (isWhole || k < 0.5) piece.add(cylinder(thick * 1.06, thick * 1.06, thick * 0.16, 8, 0), 'tint1', { at: [x, y + thick * 0.7 + high * k, z] });
  if (isWhole) piece.add(box(thick * 3.1, thick * 0.9, thick * 3.1, 0), 'chalk', { at: [x, y + high + thick * 1.1, z], rot: [0, 0.25, 0] });
}

/** Una catena che pende: gli anelli si danno il cambio di taglio e di piatto, e il vento la muove dal fondo. */
function chain(kit: SetKit, piece: Bench, from: P3, links: number, size: number): void {
  const outline = kit.nextSeed();
  for (let i = 0; i < links; i++) {
    piece.add(new THREE.TorusGeometry(size, size * 0.34, 4, 8), 'rubber', {
      at: [from[0], from[1] - i * size * 1.55, from[2]],
      rot: [0, i % 2 ? 1.45 : 0.2, 0],
      scale: [0.74, 1, 1],
      outline: outline + (i % 2) * 0.4,
      sway: (_x, y) => (from[1] - y) * 0.24,
    });
  }
}

/** Un drappo che pende dalla crosta, col segno dell'anello. */
function drape(piece: Bench, at: P3, wide: number, long: number, slot: SlotName, mark: SlotName): void {
  const [x, y, z] = at;
  const sway = (_x: number, py: number): number => Math.max(0, y - py) * 0.22;
  const w = wide / 2;
  piece.add(cylinder(0.03 * wide + 0.012, 0.03 * wide + 0.012, wide * 1.25, 6, 0), 'rubber', { at: [x, y, z], rot: [0, 0, Math.PI / 2] });
  piece.add(extrude([[-w, 0], [-w, -long], [0, -long * 0.8], [w, -long], [w, 0]], 0.02, 0), slot, { at, sway });
  piece.add(new THREE.TorusGeometry(w * 0.52, w * 0.15, 4, 16), mark, { at: [x, y - long * 0.4, z + 0.02], sway });
}

/** Un tratto delle gradinate: una fila di archi col muro sbrecciato sopra, da estrudere. `tops` è l'altezza di ogni campata. */
function arcade(wide: number, high: number, tops: readonly number[]): [number, number][] {
  const points: [number, number][] = [[0, 0]];
  tops.forEach((_, i) => {
    const [a, b] = [(i + 0.2) * wide, (i + 0.8) * wide];
    points.push([a, 0], [a, high]);
    for (let k = 1; k < 7; k++) points.push([(a + b) / 2 - Math.cos((k / 7) * Math.PI) * (b - a) * 0.5, high + Math.sin((k / 7) * Math.PI) * (b - a) * 0.5]);
    points.push([b, high], [b, 0]);
  });
  points.push([tops.length * wide, 0]);
  for (let i = tops.length - 1; i >= 0; i--) points.push([(i + 1) * wide, tops[i]!], [i * wide, tops[i]!]);
  return points;
}

// ------------------------------------------------------------------ stormi

/** Tanti pezzi in una mesh sola, ognuno con la sua posa: sassi in orbita, rovine lontane, conci dell'arco. */
class Flock {
  private readonly starts: number[] = [];
  private count = 0;
  private live: { at: THREE.BufferAttribute; normal: THREE.BufferAttribute; restAt: Float32Array; restNormal: Float32Array; geometry: THREE.BufferGeometry } | null = null;

  constructor(readonly piece: SetPiece) {}

  /** Da qui in poi i solidi appartengono a un pezzo nuovo, disegnato attorno alla propria origine. */
  part(): number {
    return this.starts.push(this.count) - 1;
  }

  add(geometry: THREE.BufferGeometry, slot: SlotName, place?: SetPlacement): void {
    this.count += geometry.getAttribute('position').count;
    this.piece.add(geometry, slot, place);
  }

  pose(part: number, pose: THREE.Matrix4): void {
    const { at, normal, restAt, restNormal } = (this.live ??= this.open());
    const e = pose.elements as unknown as Float32Array;
    const to = this.starts[part + 1] ?? this.count;
    for (let i = this.starts[part]!; i < to; i++) {
      const [x, y, z] = [restAt[i * 3]!, restAt[i * 3 + 1]!, restAt[i * 3 + 2]!];
      at.setXYZ(i, e[0]! * x + e[4]! * y + e[8]! * z + e[12]!, e[1]! * x + e[5]! * y + e[9]! * z + e[13]!, e[2]! * x + e[6]! * y + e[10]! * z + e[14]!);
      const [u, v, w] = [restNormal[i * 3]!, restNormal[i * 3 + 1]!, restNormal[i * 3 + 2]!];
      normal.setXYZ(i, e[0]! * u + e[4]! * v + e[8]! * w, e[1]! * u + e[5]! * v + e[9]! * w, e[2]! * u + e[6]! * v + e[10]! * w);
    }
  }

  /** Dopo le pose: manda i vertici alla scheda, e dice al puntatore dove sono finiti. */
  flush(isTappable = false): void {
    if (!this.live) return;
    this.live.at.needsUpdate = true;
    this.live.normal.needsUpdate = true;
    if (!isTappable) return;
    this.live.geometry.computeBoundingSphere();
    this.live.geometry.computeBoundingBox();
  }

  private open(): NonNullable<Flock['live']> {
    const mesh = this.piece.group.children.find((child) => child.userData.isPaint) as THREE.Mesh;
    mesh.frustumCulled = false;
    const at = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const normal = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    return { at, normal, restAt: Float32Array.from(at.array), restNormal: Float32Array.from(normal.array), geometry: mesh.geometry };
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
  for (const side of [-1, 1]) figure.add(new THREE.SphereGeometry(0.03, 6, 5), 'rubber', { at: [side * 0.066, 0.82, 0.175], scale: [0.8, 1.4, 0.6], outline: outline + 0.5 });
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
    f.add(new THREE.TorusGeometry(0.13, 0.04, 4, 16), 'tint1', { at: [-0.06, 1.63, 0.13], sway });
  },
  // Lo zaino più grande di lui.
  (f, kit) => {
    body(f, kit, 'tint1', -0.2, [[-0.32, 0.46, 0.12], [0.2, 0.36, 0.12]]);
    f.add(box(0.72, 0.74, 0.34, 0.1), 'tint2', { at: [0.06, 0.66, -0.28], tone: -0.12 });
    f.add(box(0.5, 0.2, 0.1, 0.03), 'chalk', { at: [0.06, 0.96, -0.08] });
    f.add(cylinder(0.13, 0.13, 0.9, 12, 0), 'rubber', { at: [0.06, 1.13, -0.26], rot: [0, 0, Math.PI / 2] });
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
    f.add(extrude([[-0.24, 0.02], [-0.2, 0.26], [0, 0.34], [0.2, 0.26], [0.16, 0.12], [0, 0.18], [-0.12, 0.12]], 0.07, 0), 'accent', { at: [0, 0.9, 0], rot: [0, -0.5, 0] });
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
    f.add(extrude([[0, -0.1], [-0.3, -0.24], [-0.37, 0], [-0.3, 0.24], [0, 0.1]], 0.05, 0), 'tint2', { at: [-0.36, 0.98, 0.1] });
  },
  // Il mantello: è il più piccolo parente di quello grande.
  (f, kit) => {
    body(f, kit, 'rubber', 0, [[0.3, 0.4, 0.14], [-0.2, 0.36, 0.14]]);
    const outline = kit.nextSeed();
    for (const [x, tilt, long] of [[-0.12, 0.7, 0.3], [0, 0.25, 0.36], [0.1, -0.2, 0.3], [-0.17, 1.2, 0.24]] as const) f.add(new THREE.ConeGeometry(0.08, long, 5), 'rubber', { at: [x, 1, -0.02], rot: [0, 0, tilt], outline });
    f.add(dome(0.19, 0.42), 'rubber', { at: [0, 0.84, -0.01], outline });
    const sway = (x: number): number => Math.max(0, 0.1 - x) * 0.32;
    f.add(extrude([[0.17, 0.7], [0.26, 0.1], [-0.14, 0.02], [-0.62, 0.16], [-1.05, 0], [-0.9, 0.36], [-1.1, 0.62], [-0.58, 0.58], [-0.17, 0.72]], 0.05, 0), 'accent', { at: [0, 0, -0.14], tone: -0.1, sway });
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
    f.add(extrude([[-0.02, 0], [0.12, 0.02], [0.34, -0.12], [0.26, -0.2], [0.1, -0.1]], 0.05, 0), 'accent', { at: [0.05, 0.66, 0.08], sway: (x) => Math.max(0, x) * 0.2 });
    f.add(rod([-0.12, 0.42, 0.18], [-0.04, 1.46, 0.1], 0.024), 'chalk');
    const outline = kit.nextSeed();
    for (let i = 0; i < 8; i++) {
      f.add(new THREE.SphereGeometry(0.66, 3, 5, (i / 8) * TAU, TAU / 8, 0, Math.PI * 0.42), i % 2 ? 'tint1' : 'chalk', { at: [-0.03, 0.93, 0.1], scale: [1, 0.78, 1], rot: [0.12, 0.2, -0.1], outline: i % 2 ? outline : outline + 0.37 });
    }
    f.add(new THREE.ConeGeometry(0.035, 0.14, 6), 'chalk', { at: [0.02, 1.5, 0.08] });
  },
];

// ------------------------------------------------------------------ dove stanno le isole

interface Spot {
  /** Posto sullo schermo a riposo, in mezze altezze, e profondità. */
  x: number;
  y: number;
  z: number;
  radius: number;
  depth: number;
  /** Altezza del concorrente. */
  tall: number;
  /** Dove sta in piedi, rispetto al centro dell'isola. */
  stand: Flat;
}

/** In ordine di raggio, da destra in basso a sinistra in basso passando per il cielo: l'isola numero n sta sul raggio numero n. */
const SPOTS: readonly Spot[] = [
  { x: 1.1, y: -0.37, z: -5.7, radius: 1.5, depth: 1.8, tall: 0.88, stand: [-0.78, 0.55] },
  { x: 1.6, y: -0.24, z: -11, radius: 1.35, depth: 1.9, tall: 0.95, stand: [-0.1, 0.5] },
  { x: 0.79, y: -0.82, z: -2.3, radius: 0.55, depth: 0.8, tall: 0.46, stand: [0.05, 0.2] },
  { x: 0.86, y: 0.81, z: -8.5, radius: 1, depth: 1.5, tall: 0.58, stand: [0, 0.62] },
  { x: 0.47, y: 0.79, z: -12, radius: 0.95, depth: 1.4, tall: 0.58, stand: [0.1, 0.6] },
  { x: 0.22, y: 0.82, z: -16, radius: 0.78, depth: 1.3, tall: 0.62, stand: [0, 0.48] },
  { x: 0, y: 0.8, z: -15, radius: 0.78, depth: 1.3, tall: 0.74, stand: [0, 0.48] },
  { x: -0.25, y: 0.82, z: -9, radius: 0.95, depth: 1.5, tall: 0.72, stand: [0.2, 0.6] },
  { x: -0.66, y: 0.8, z: -12, radius: 1.05, depth: 1.5, tall: 0.72, stand: [0.2, 0.62] },
  { x: -0.44, y: -0.92, z: -2.2, radius: 0.55, depth: 0.8, tall: 0.46, stand: [0.05, 0.2] },
  { x: -1.57, y: -0.22, z: -9, radius: 1.25, depth: 1.7, tall: 0.86, stand: [0.1, 0.55] },
  { x: -1, y: -0.58, z: -2.4, radius: 1.3, depth: 1.5, tall: 0.66, stand: [0.62, 0.5] },
];

/** Un pezzo di nebbia fitta: dove si vede la cresta, e quanto sono grossi e veloci i suoi sbuffi. */
interface FogRow {
  y: number;
  z: number;
  wide: number;
  speed: number;
  /** 0 = verde profondo, 0,5 = menta accesa, 1 = quasi carta. */
  tint: number;
}

type State = 'in piedi' | 'cede' | 'cade' | 'giù' | 'torna';

const swayBy = (time: number, speed: number, phase: number): number => Math.sin(time * speed + phase);
/** Numero a caso ripetibile per uno sbuffo. */
const chance = (n: FloatNode): FloatNode => fract(sin(n.mul(12.9898)).mul(43758.5453)) as unknown as FloatNode;

export function create({ kit, rig, materials, emit, reducedMotion }: SetContext): HubSet {
  /** La partita vera, quella dei lumi: da lì arriva il vento. */
  const game = rig.root.userData.partita as Partita | undefined;

  // ---------------------------------------------------------------- cielo: un raggio per concorrente
  const light = Array.from({ length: LANES }, () => 1);
  const rays = uniformArray(light, 'float');
  /** Di quanto è girata la raggiera, in spicchi: segue lo sguardo e scatta quando si cambia arena. */
  const swing = uniform(0);
  /** 0-1: la festa di chi resta. */
  const glory = uniform(0);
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
      // La luce scende verso i bordi a gradoni, come le tribune di un'arena vista dal centro.
      const tier = floor(reach.add(wash.r.sub(0.5).mul(0.05)).add(brush.g.sub(0.5).mul(0.02)).mul(2.5)).toVar();
      const far = tier.div(4).clamp(0, 1).toVar();
      const march = step(0.5, fract(reach.mul(0.9).sub(kit.time.mul(0.75))));
      const lit = materials.shift(kit.tone('accent'), mix(0.42, 0.06, far).add(glory.mul(march.mul(0.3).add(0.12))) as unknown as FloatNode);
      const gap = materials.shift(kit.tone('accent'), mix(-0.12, -0.3, far) as unknown as FloatNode);
      const off = materials.shift(kit.tone('tint1'), mix(-0.12, -0.4, far) as unknown as FloatNode);
      // Un filo per lato dentro ogni raggio: quando si spegne resta lui a dire che qualcuno c'era.
      const thread = float(1).sub(smoothstep(edge.mul(0.9), edge.mul(2), abs(inside.sub(0.42))));
      const blade = mix(mix(off, gap, thread.mul(0.8)), mix(lit, gap, thread.mul(0.6)), isLit);
      const color = mix(gap, blade, isRay);
      // Colpi di sgorbia lungo il raggio, come nella linoleografia del suo mondo.
      const along = log2(reach.max(0.05)).mul(2.6).add(floor(lane.mul(5)).mul(0.37)).toVar();
      const gouge = abs(fract(lane.mul(5)).sub(0.5)).mul(2);
      const point = fract(along).mul(2).sub(1);
      const groove = float(1).sub(smoothstep(0.1, 0.22, gouge.div(float(1.02).sub(point.mul(point)).max(0.02)))).mul(smoothstep(0.46, 0.62, brush.g));
      const grooved = color.mul(float(1).sub(groove.mul(0.12)));
      return grooved.mul(wash.r.sub(0.5).mul(0.12).add(brush.g.sub(0.5).mul(0.1)).add(1)) as unknown as Vec3Node;
    },
  });

  // ---------------------------------------------------------------- mare di nebbia: file di sbuffi disegnati nello shader
  /** Quanta strada ha fatto la nebbia: con la folata corre. */
  const flow = uniform(0);
  /** Quattro onde in viaggio: da dove (x, z), quanta strada, quanto alte. */
  const swells = Array.from({ length: 4 }, () => ({ node: uniform(new THREE.Vector4(0, 0, 0, 0)), age: 9, power: 0 }));
  /** Il puntatore che passa nella nebbia: dove (tangente dell'angolo) e quanto la gonfia. */
  const hand = uniform(new THREE.Vector2(0, 0));
  const level = (y: number, z: number): number => onScreen(0, y, z)[1];

  const row = varying(attribute<'vec4'>('aRow', 'vec4')) as unknown as Vec4Node;
  /** Il numero della fila, arrotondato: interpolato cambierebbe di un soffio da un pixel all'altro, e con lui il caso. */
  const line = floor(row.w.add(0.5)).toVar();
  const tint = varying(attribute<'float'>('aTint', 'float')) as unknown as FloatNode;
  const here = varying(vec2(positionGeometry.x, positionGeometry.y)) as unknown as Vec2Node;
  const fogDry = kit.grain(here.mul(vec2(0.11, 0.3)).add(vec2(line.mul(0.31), 0)) as unknown as Vec2Node).toVar();
  const grid = vec2(here.x.sub(flow.mul(row.z)), here.y.sub(row.y)).div(row.x).toVar();
  /** Lo sbuffo che sta davanti in questo punto: dove siamo rispetto al suo centro (-1..1), chi è, se c'è. */
  let puff = vec4(0, -1, 0, 0) as unknown as Vec4Node;
  for (const k of [-1, 0, 1]) {
    const n = floor(grid.x).add(k).add(line.mul(41)).toVar();
    const a = chance(n as unknown as FloatNode).toVar();
    const b = chance(n.mul(1.71).add(3.1) as unknown as FloatNode).toVar();
    const radius = mix(0.6, 1.02, b).add(sin(kit.time.mul(a.mul(0.5).add(0.4)).add(b.mul(TAU))).mul(0.05));
    const middle = vec2(floor(grid.x).add(k + 0.5).add(a.sub(0.5).mul(0.5)), mix(-0.2, -0.62, fract(b.mul(17.3))));
    const p = grid.sub(middle).div(vec2(radius, radius.mul(0.72))).toVar();
    // Tra due sbuffi sovrapposti vince quello col numero più alto.
    puff = mix(puff, vec4(p, a, 1), step(length(p), 1).mul(step(puff.z, a))).toVar() as unknown as Vec4Node;
  }
  const sunny = puff.y.mul(0.92).sub(puff.x.mul(0.42)).add(fogDry.g.sub(0.5).mul(0.5)).toVar();
  const base = mix(mix(kit.tone('tint1', -0.05), kit.tone('accent', -0.12), tint.mul(2).clamp(0, 1)), kit.tone('tint2', 0.4), tint.mul(2).sub(1).clamp(0, 1)) as unknown as Vec3Node;
  const crestLight = smoothstep(0.34, 0.4, sunny).mul(0.34).sub(smoothstep(0.1, 0.02, sunny).mul(0.16)).sub(smoothstep(-0.5, -0.58, sunny).mul(0.1)) as unknown as FloatNode;
  const rim = smoothstep(0.86, 0.89, length(puff.xy)).mul(smoothstep(0.25, 0.45, sunny)).mul(puff.w);
  const fogColor = mix(materials.shift(base, crestLight), vec3(1), rim.mul(0.5)).mul(fogDry.r.sub(0.5).mul(0.12).add(1)) as unknown as Vec3Node;
  const lift = ((): FloatNode => {
    const { x, z } = positionGeometry;
    let sum = sin(x.mul(0.35).add(z.mul(0.6)).add(kit.time.mul(0.45))).mul(0.07).add(sin(x.mul(0.9).sub(kit.time.mul(0.7)).add(z)).mul(0.03)) as unknown as FloatNode;
    for (const { node } of swells) {
      const d = length(vec2(x.sub(node.x), z.sub(node.y))).sub(node.z).div(1.1);
      sum = sum.add(node.w.mul(exp(d.mul(d).negate()))) as unknown as FloatNode;
    }
    const away = z.negate().add(CAMERA);
    const near = x.div(away).sub(hand.x).div(0.1);
    return sum.add(hand.y.mul(away).mul(exp(near.mul(near).negate()))) as unknown as FloatNode;
  })();
  const fogPaint = kit.custom(fogColor, { position: vec3(positionGeometry.x, positionGeometry.y.add(lift), positionGeometry.z) as unknown as Vec3Node });
  fogPaint.maskNode = puff.w.add(step(grid.y, -0.45)).greaterThan(0.5);
  // Il segno cambia da uno sbuffo all'altro ma si perde verso il basso: così la linea segue la cresta e poi svanisce.
  const own = vec3(puff.z, fract(puff.z.mul(7.3)), fract(puff.z.mul(13.7))).sub(0.5).mul(smoothstep(-0.35, 0.3, puff.y)).mul(0.5);
  const crowd = vec3(fract(line.mul(0.618)), fract(line.mul(0.755)), fract(line.mul(0.57))).mul(0.5).add(0.25);
  fogPaint.mrtNode = kit.flat('set', 0).merge(mrt({ partId: vec4(crowd.add(own), 0) }));

  const bank = (name: string, delay: number, seed: number, rows: readonly FogRow[]): void => {
    const columns = 80;
    const at: number[] = [];
    const info: number[] = [];
    const tints: number[] = [];
    const index: number[] = [];
    // Dalla fila più vicina: quelle dietro si fermano prima di essere dipinte.
    [...rows].reverse().forEach(({ y, z, wide, speed, tint: value }, k) => {
      const half = TAN * (CAMERA - z) * 2.3;
      const [top, bottom] = [level(y, z) + wide * 0.85, level(y, z) - TAN * (CAMERA - z) * 0.5];
      for (let i = 0; i <= columns; i++) {
        const x = (i / columns - 0.5) * 2 * half;
        at.push(x, bottom, z, x, top, z);
        for (let j = 0; j < 2; j++) info.push(wide, level(y, z), speed, seed + k), tints.push(value);
        const a = at.length / 3 - 2;
        if (i < columns) index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(at.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
    geometry.setAttribute('aRow', new THREE.Float32BufferAttribute(info, 4));
    geometry.setAttribute('aTint', new THREE.Float32BufferAttribute(tints, 1));
    geometry.setIndex(index);
    const mesh = kit.piece(name, { entrance: 'rise', delay, loose: 0, tap: "Fai un'onda" }).mesh(geometry, fogPaint);
    mesh.frustumCulled = false;
    // Il dito tocca la nebbia com'è disegnata: una fila di piani, ognuno fino alla sua cresta.
    const crests = [...rows].reverse().map(({ y, z, wide }) => [level(y, z) + wide * 0.12, z] as const);
    mesh.raycast = ({ ray }, hits) => {
      for (const [crest, z] of crests) {
        const distance = (z - ray.origin.z) / ray.direction.z;
        const point = ray.at(distance, new THREE.Vector3());
        if (distance > 0 && point.y < crest) return void hits.push({ distance, point, object: mesh });
      }
    };
  };
  bank('nebbia-lontana', 0.16, 11, [
    { y: -0.29, z: -17.5, wide: 1.7, speed: 0.09, tint: 0.92 },
    { y: -0.37, z: -14.6, wide: 1.7, speed: 0.13, tint: 0.8 },
    { y: -0.46, z: -12, wide: 1.6, speed: 0.17, tint: 0.7 },
  ]);
  bank('nebbia-media', 0.08, 17, [
    { y: -0.56, z: -8.4, wide: 1.3, speed: 0.2, tint: 0.6 },
    { y: -0.65, z: -6.5, wide: 1.25, speed: 0.24, tint: 0.52 },
    { y: -0.74, z: -4.9, wide: 1.2, speed: 0.28, tint: 0.45 },
  ]);
  bank('nebbia-vicina', 0, 23, [
    { y: -0.83, z: -3.1, wide: 1.05, speed: 0.32, tint: 0.36 },
    { y: -0.91, z: -1.9, wide: 0.95, speed: 0.36, tint: 0.24 },
    { y: -0.99, z: -1.2, wide: 0.9, speed: 0.4, tint: 0.12 },
  ]);

  // ---------------------------------------------------------------- in fondo: quel che resta delle gradinate
  const pose = new THREE.Matrix4();
  const spot = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  const angles = new THREE.Euler();
  const size = new THREE.Vector3();
  const place = (flock: Flock, part: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, scale = 1): void => {
    flock.pose(part, pose.compose(spot.set(x, y, z), spin.setFromEuler(angles.set(rx, ry, rz)), size.setScalar(scale)));
  };

  const ruins = new Flock(kit.piece('rovine', { entrance: 'back', delay: 0.25, loose: 0.3 }));
  const RUINS = [
    { x: -1.42, y: -0.2, z: -20, turn: 0.5, tops: [1.5, 1.9, 1.2] },
    { x: -0.72, y: -0.17, z: -23, turn: 0.25, tops: [1.7, 2.3, 2.6, 1.6] },
    { x: 0.78, y: -0.18, z: -22, turn: -0.25, tops: [1.3, 2.4, 2.2, 1.5] },
    { x: 1.36, y: -0.21, z: -19, turn: -0.5, tops: [2, 1.4, 1.1] },
  ].map((ruin, i) => {
    const r = random(900 + i * 7);
    const part = ruins.part();
    const wide = ruin.tops.length * 0.78;
    isle(kit, ruins, r, { radius: wide * 0.62, depth: 2.1, cracks: 0, teeth: 5 });
    ruins.add(extrude(arcade(0.78, 0.62, ruin.tops), 0.4, 0), 'chalk', { at: [-wide / 2, 0, 0], tone: -0.05 });
    ruins.add(extrude(arcade(0.52, 0.42, ruin.tops.slice(1).map((top) => top * 0.5)), 0.34, 0), 'chalk', { at: [-wide * 0.2, 1.25, -0.2], tone: -0.12 });
    return { ...ruin, part, home: onScreen(ruin.x, ruin.y, ruin.z), phase: r(0, TAU) };
  });

  // ---------------------------------------------------------------- isole e concorrenti
  const rivals = SPOTS.map((where, i) => {
    const r = random(31 + i * 17);
    const isLow = where.y < 0;
    const { radius, depth, z } = where;
    const home = onScreen(where.x, where.y, z);
    const island = kit.piece(`isola-${i}`, {
      at: home,
      rot: [isLow ? 0.17 : 0.02, 0, 0],
      entrance: isLow ? 'rise' : 'drop',
      delay: 0.14 + ((i * 5) % 12) * 0.045,
      apart: [Math.sign(where.x) * 0.5, isLow ? -0.25 : 0.25, -0.4],
      loose: 1.2,
      tap: "Scuoti l'isola",
    });
    const isNear = z > -7;
    const ground = isle(kit, island, r, { radius, depth, crust: i % 3 === 2 ? 'chalk' : 'tint2', cracks: radius > 1.2 ? 2 : 1, teeth: isNear ? 7 : 6 });
    meadow(kit, island, r, ground, radius, isNear ? 16 : 9, radius * (isNear ? 0.26 : 0.24), [where.stand]);
    const figure = island.moving('concorrente', [where.stand[0], ground(...where.stand), where.stand[1]]);
    CAST[i]!(figure, kit);
    return {
      island,
      figure,
      where,
      home,
      ground,
      phase: r(0, TAU),
      pace: r(0.75, 1.1),
      /** Da che parte si rovescia: verso l'esterno, così il concorrente resta in vista. */
      side: where.x > 0.1 ? -1 : 1,
      /** Quanto deve scendere per sparire dietro la nebbia che ha davanti. */
      bottom: home[1] - level(z < -4.9 ? -0.7 : -0.96, z) + where.tall * 2.2,
      state: 'in piedi' as State,
      clock: 0,
      hits: 0,
      sink: new Spring({ stiffness: 42, damping: 8.4 }),
      tilt: new Spring({ stiffness: 64, damping: 4.6 }),
      lean: new Spring({ stiffness: 95, damping: 4.4 }),
      turn: new Spring({ stiffness: 26, damping: 5.6 }),
      squash: new Spring({ stiffness: 320, damping: 13 }),
      high: 0,
      speed: 0,
      /** Secondi prima che gli arrivi l'onda di un colpo, e con che forza. */
      wait: -1,
      force: 0,
    };
  });
  type Rival = (typeof rivals)[number];

  // Ognuna porta un pezzo diverso della vecchia arena.
  const dress = (n: number, build: (piece: SetPiece, r: Random, ground: (x: number, z: number) => number, radius: number) => void): void => {
    const { island, ground, where } = rivals[n]!;
    build(island, random(500 + n), ground, where.radius);
  };
  dress(0, (piece, _r, ground, q) => {
    column(piece, [-0.28 * q, ground(-0.28 * q, -0.42 * q), -0.42 * q], 0.62, 0.1, false);
    chain(kit, piece, [-0.86 * q, -0.12, 0.3 * q], 11, 0.055);
    chain(kit, piece, [0.5 * q, -0.14, 0.62 * q], 6, 0.05);
  });
  dress(1, (piece, _r, ground, q) => {
    column(piece, [0.4 * q, ground(0.4 * q, -0.3 * q), -0.3 * q], 1.15, 0.12, true);
    column(piece, [-0.55 * q, ground(-0.55 * q, -0.3 * q), -0.3 * q], 0.7, 0.12, false);
    chain(kit, piece, [0.6 * q, -0.14, 0.5 * q], 9, 0.06);
  });
  dress(3, (piece, _r, ground, q) => {
    column(piece, [0.62 * q, ground(0.62 * q, 0.2 * q), 0.2 * q], 0.42, 0.08, false);
    chain(kit, piece, [-0.66 * q, -0.1, 0.5 * q], 9, 0.05);
  });
  dress(4, (piece, _r, _ground, q) => {
    drape(piece, [0.42 * q, -0.08, 0.74 * q], 0.36, 0.8, 'accent', 'chalk');
    chain(kit, piece, [-0.72 * q, -0.1, 0.4 * q], 8, 0.05);
  });
  dress(6, (piece, _r, _ground, q) => chain(kit, piece, [0.6 * q, -0.1, 0.4 * q], 10, 0.05));
  dress(7, (piece, _r, ground, q) => {
    column(piece, [-0.6 * q, ground(-0.6 * q, 0.1 * q), 0.1 * q], 0.4, 0.09, false);
    drape(piece, [-0.46 * q, -0.09, 0.72 * q], 0.4, 0.85, 'chalk', 'tint1');
    chain(kit, piece, [0.68 * q, -0.1, 0.45 * q], 9, 0.05);
  });
  dress(8, (piece, _r, ground, q) => {
    column(piece, [-0.5 * q, ground(-0.5 * q, 0), 0], 0.62, 0.09, true);
    chain(kit, piece, [0.62 * q, -0.1, 0.5 * q], 8, 0.055);
  });
  dress(10, (piece, _r, ground, q) => {
    const [x, z] = [0.5 * q, 0.28 * q];
    const y = ground(x, z);
    piece.add(new THREE.SphereGeometry(0.26, 14, 9, 0, TAU, Math.PI * 0.3, Math.PI * 0.7), 'rubber', { at: [x, y + 0.3, z], scale: [1, 0.86, 1] });
    piece.add(new THREE.TorusGeometry(0.21, 0.035, 5, 16), 'chalk', { at: [x, y + 0.44, z], rot: [Math.PI / 2, 0, 0] });
    column(piece, [-0.62 * q, ground(-0.62 * q, -0.1 * q), -0.1 * q], 0.55, 0.1, false);
  });
  dress(11, (piece, _r, ground, q) => {
    column(piece, [0.02 * q, ground(0.02 * q, -0.3 * q), -0.3 * q], 0.66, 0.1, false);
    column(piece, [-0.62 * q, ground(-0.62 * q, -0.1 * q), -0.1 * q], 0.36, 0.1, false);
    const y = ground(-0.2 * q, 0.42 * q);
    piece.add(new THREE.CylinderGeometry(0.1, 0.1, 0.32, 8, 1).toNonIndexed(), 'chalk', { at: [-0.2 * q, y + 0.09, 0.4 * q], rot: [0.2, 0.5, Math.PI / 2] });
    chain(kit, piece, [0.8 * q, -0.12, 0.46 * q], 7, 0.05);
    chain(kit, piece, [-0.7 * q, -0.14, 0.5 * q], 9, 0.05);
  });

  // ---------------------------------------------------------------- l'arco: conci sospesi che si rimettono in fila
  const ARCH = { x: 0.58, z: -0.05, half: 0.3, thick: 0.2, base: 0.5, count: 9 };
  const holder = rivals[0]!;
  const arch = new Flock(kit.piece('arco', { at: holder.home, rot: [0.17, 0, 0], entrance: 'rise', delay: 0.32, apart: [0.5, -0.25, -0.4], loose: 1.2, tap: "Monta e smonta l'arco" }));
  const archFloor = holder.ground(ARCH.x, ARCH.z);
  const stones = Array.from({ length: ARCH.count + 4 }, (_, i) => {
    const r = random(700 + i);
    const part = arch.part();
    const isPier = i >= ARCH.count;
    let home: P3;
    if (isPier) {
      const k = i - ARCH.count;
      home = [ARCH.x + (k % 2 ? 1 : -1) * (ARCH.half + ARCH.thick / 2), archFloor + ARCH.base * (k < 2 ? 0.25 : 0.75), ARCH.z];
      arch.add(box(ARCH.thick * (k < 2 ? 1.25 : 1), ARCH.base * 0.48, 0.28, 0.012), 'chalk', { tone: r(-0.16, 0) });
    } else {
      const at = (radius: number, k: number): Flat => {
        const a = Math.PI * (1 - k / ARCH.count);
        return [Math.cos(a) * radius, Math.sin(a) * radius];
      };
      const isKey = i === (ARCH.count - 1) / 2;
      const outer = ARCH.half + ARCH.thick * (isKey ? 1.35 : 1);
      const corners = [at(ARCH.half, i + 0.03), at(outer, i + 0.03), at(outer, i + 0.97), at(ARCH.half, i + 0.97)];
      const [cx, cy] = at(ARCH.half + ARCH.thick / 2, i + 0.5);
      arch.add(extrude(corners.map(([x, y]) => [x - cx, y - cy]), isKey ? 0.34 : 0.28, 0), isKey ? 'accent' : 'chalk', { tone: isKey ? -0.05 : r(-0.16, 0) });
      home = [ARCH.x + cx, archFloor + ARCH.base + cy, ARCH.z];
    }
    // Smontato non è a terra: i conci alti restano sospesi, come tutto il resto quassù.
    const loose = isPier || i === 0 || i === ARCH.count - 1 ? 0 : 1;
    const out = (i - (ARCH.count - 1) / 2) / ARCH.count;
    return {
      part,
      home,
      away: [out * 0.9 * loose, (0.16 + r(0.05, 0.3)) * loose, r(-0.12, 0.3) * loose] as const,
      twist: [r(-0.7, 0.7) * loose, r(-0.8, 0.8) * loose, r(-0.9, 0.9) * loose] as const,
      phase: r(0, TAU),
      loose,
      join: new Spring({ stiffness: 120, damping: 11 }),
      wait: 0,
    };
  });
  let isArchWhole = false;

  // ---------------------------------------------------------------- schegge in orbita bassa attorno all'oggetto
  const shards = new Flock(kit.piece('schegge', { entrance: 'grow', delay: 0.4, loose: 0.6 }));
  const orbits = Array.from({ length: 22 }, (_, i) => {
    const r = random(1200 + i);
    const part = shards.part();
    const radius = r(0.05, 0.15) * (i % 5 === 0 ? 1.5 : 1);
    if (i % 3 === 0) isle(kit, shards, r, { radius, depth: radius * 1.7, cracks: 0, teeth: 3 });
    else tooth(kit, shards, r, [0, radius * 0.5, 0], radius, radius * r(1.4, 2.4));
    return { part, reach: r(2.1, 4.6), angle: (i / 22) * TAU + r(-0.2, 0.2), speed: r(0.05, 0.1), y: r(-2.1, -1.35), spin: r(0.2, 0.7), phase: r(0, TAU) };
  });

  // ---------------------------------------------------------------- coriandoli che salgono, e la festa li moltiplica
  const FLAKES = 150;
  const flake = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.06, 0.06), undefined, FLAKES);
  const id = instanceIndex;
  const life = fract(hash(id).add(kit.time.mul(hash(id.add(9)).mul(0.03).add(0.025))));
  const flip = abs(sin(kit.time.mul(hash(id.add(4)).mul(3).add(1.5)).add(hash(id.add(2)).mul(TAU)))).mul(0.8).add(0.2);
  const isOut = step(hash(id.add(12)), glory.mul(0.8).add(0.22));
  flake.material = kit.veil(
    mix(kit.tone('chalk'), kit.tone('tint1', 0.1), step(0.55, hash(id.add(7)))) as unknown as Vec3Node,
    smoothstep(0, 0.1, life).mul(float(1).sub(smoothstep(0.85, 1, life))).mul(isOut) as unknown as FloatNode,
    {
      position: vec3(
        positionLocal.x.mul(flip).add(hash(id.add(5)).sub(0.5).mul(17)).sub(life.mul(1.6)),
        positionLocal.y.add(life.mul(10)).sub(5),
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
  const drop = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 14), kit.custom(kit.tone('tint2', 0.5), { thin: true }), DROPS);
  drop.frustumCulled = false;
  const drops = Array.from({ length: DROPS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, radius: 0, life: 0 }));
  const gone = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < DROPS; i++) drop.setMatrixAt(i, gone);
  kit.piece('spruzzi', { entrance: 'none', loose: 0 }).group.add(drop);
  let nextDrop = 0;

  // ---------------------------------------------------------------- la partita
  const beams = Array.from({ length: LANES }, () => ({ reach: new Spring({ stiffness: 60, damping: 13 }, 1), wait: 0 }));
  const joy = new Spring({ stiffness: 12, damping: 6 });
  const notch = new Spring({ stiffness: 38, damping: 6 });
  const luck = random(77);
  /** Chi cade per primo: il primo giro è scelto a mano, poi decide il caso. */
  const queue = [6, 3, 9, 1, 5, 8, 0, 4, 10, 2, 7, 11];
  let next = 0;
  let countdown = 0;
  /** Secondi di festa, o -1 se si gioca ancora. */
  let party = -1;
  let winner: Rival | null = null;
  /** Tutti giù in fretta: l'oggetto ha un lume solo. */
  let isRush = false;
  let squall = 0;
  let nextSwell = 0;
  let waves = 0;

  const say = (id: 'crystal_break' | 'wood_block' | 'wind_gust' | 'moon_fall' | 'crown_tick' | 'plate_slide' | 'bronze_bell', gain: number, rate = 1): void => emit({ type: 'sfx', id, gain, rate });

  /** Un'onda nella nebbia: parte da un punto e gira intorno. */
  const ripple = (x: number, z: number, power: number): void => {
    if (reducedMotion) return;
    const swell = swells[nextSwell++ % swells.length]!;
    swell.node.value.set(x, z, 0, 0);
    swell.age = 0;
    swell.power = power;
  };
  const splash = (x: number, z: number, power: number): void => {
    ripple(x, z, 0.4 * power);
    const y = level(z < -4.9 ? -0.62 : -0.88, z);
    for (let i = 0; i < 9; i++) {
      const bit = drops[nextDrop++ % DROPS]!;
      const a = luck(-1, 1);
      Object.assign(bit, { x: x + a * 0.5, y, z: z + 0.05 + i * 0.01, vx: a * 2.2 * power, vy: luck(2.4, 5) * power, radius: luck(0.06, 0.2) * power, life: 1 });
    }
  };
  const isStanding = (rival: Rival): boolean => rival.state === 'in piedi' || rival.state === 'torna';
  const standing = (): number => rivals.reduce((sum, rival) => sum + (isStanding(rival) ? 1 : 0), 0);

  const topple = (rival: Rival): void => {
    if (rival.state !== 'in piedi' || (standing() === 1 && rival === winner)) return;
    rival.state = 'cede';
    rival.clock = 0;
    rival.lean.kick(rival.side * 5);
  };
  /** Un colpo a un'isola: al terzo cade. */
  const hurt = (rival: Rival, damage: number): void => {
    if (rival.state !== 'in piedi') return;
    rival.hits += damage;
    rival.tilt.kick(rival.side * 1.5 * damage);
    rival.lean.kick(-rival.side * 5.5 * Math.min(2, damage));
    if (rival.hits >= 3) topple(rival);
  };
  const victim = (): Rival | undefined => {
    for (let i = 0; i < queue.length; i++) {
      const rival = rivals[queue[next++ % queue.length]!]!;
      if (rival.state === 'in piedi') return rival;
    }
    return undefined;
  };
  const restart = (): void => {
    party = -1;
    winner = null;
    isRush = false;
    joy.target = 0;
    countdown = 3.2;
    let turn = 0;
    for (const [i, rival] of rivals.entries()) {
      rival.hits = 0;
      if (rival.state === 'in piedi') continue;
      rival.state = 'torna';
      rival.clock = -0.16 * turn++;
      beams[i]!.wait = 0.16 * turn + 0.25;
      beams[i]!.reach.target = 1;
    }
    // Il giro dopo ha un altro ordine.
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(luck(0, i + 0.999));
      [queue[i], queue[j]] = [queue[j]!, queue[i]!];
    }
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
  const leap = (rival: Rival, speed: number): void => {
    if (rival.high > 0.02) return;
    rival.speed = speed;
    rival.high = 0.001;
    rival.squash.kick(2.6);
  };

  const live = (rival: Rival, i: number, dt: number): void => {
    rival.clock += dt;
    if (rival.state === 'cede') {
      rival.tilt.target = rival.side * (0.14 + rival.clock * 0.3);
      if (rival.clock > 0.75) {
        rival.state = 'cade';
        beams[i]!.reach.target = -0.25;
        beams[i]!.wait = 0;
        leap(rival, 3);
      }
    } else if (rival.state === 'cade') {
      rival.sink.velocity += 13 * dt;
      rival.sink.value += rival.sink.velocity * dt;
      rival.tilt.target = rival.side * Math.min(1.1, 0.36 + (rival.clock - 0.75) * 0.7);
      if (rival.sink.value > rival.bottom) {
        rival.state = 'giù';
        rival.sink.snap(rival.bottom);
        rival.tilt.snap(0);
        rival.lean.snap(0);
        splash(rival.home[0], rival.home[2], clamp(rival.where.radius, 0.7, 1.2));
      }
    } else if (rival.state === 'torna' && rival.clock > 0) {
      if (rival.sink.target !== 0) {
        rival.sink.target = 0;
        splash(rival.home[0], rival.home[2], 0.7);
      }
      rival.sink.step(dt);
      if (Math.abs(rival.sink.value) < 0.05) {
        rival.state = 'in piedi';
        leap(rival, 1.8);
      }
    } else if (rival.state === 'in piedi') {
      rival.sink.step(dt);
      rival.tilt.target = 0;
    }
    if (rival.wait > 0 && (rival.wait -= dt) <= 0) {
      leap(rival, rival.force);
      rival.tilt.kick(rival.side * rival.force * 0.25);
    }
    rival.tilt.step(dt);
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
    if (party >= 0) {
      const before = party;
      party += dt;
      for (const beat of [0.5, 1.25, 2, 2.75]) if (winner && before < beat && party >= beat) {
        leap(winner, 4.4);
        winner.turn.target += TAU;
        ripple(winner.home[0], winner.home[2], 0.3);
      }
      if (party > 4) joy.target = 0;
      if (party > 5.4) restart();
      return;
    }
    countdown -= dt;
    if (countdown > 0) return;
    if (standing() > 1) {
      const rival = victim();
      if (rival) topple(rival);
      countdown = isRush ? 0.14 : luck(2.4, 4);
    } else if (rivals.every((rival) => rival.state === 'in piedi' || rival.state === 'giù')) {
      const last = rivals.find((rival) => rival.state === 'in piedi');
      if (last) celebrate(last);
      else restart();
    }
  };

  /** Quanto la nebbia è alzata dalle onde in un punto: chi galleggia lì vicino la segue. */
  const ride = (x: number, z: number): number => {
    let sum = 0;
    for (const { node } of swells) {
      const { x: ox, y: oz, z: gone, w: power } = node.value;
      const d = (Math.hypot(x - ox, z - oz) - gone) / 1.1;
      sum += power * Math.exp(-d * d);
    }
    return sum;
  };

  return {
    air: { slot: 'accent', tone: 0.35, from: 13, to: 32, max: 0.7 },
    shadow: 0,
    wind: -1.1,
    onEnter() {
      party = -1;
      winner = null;
      isRush = false;
      joy.snap(0);
      next = 0;
      countdown = 2.2;
      for (const [i, rival] of rivals.entries()) {
        rival.state = 'in piedi';
        rival.hits = rival.high = rival.speed = 0;
        rival.wait = -1;
        for (const spring of [rival.sink, rival.tilt, rival.lean, rival.turn, rival.squash]) spring.snap(0);
        light[i] = reducedMotion ? 1 : 0;
      }
      beams.forEach((beam, i) => {
        beam.reach.snap(reducedMotion ? 1 : 0);
        beam.reach.target = 1;
        beam.wait = 0.05 + ((i * 7) % LANES) * 0.035;
      });
    },
    update({ dt, time, onTwos, pointer, gaze, presence }) {
      squall = Math.max(0, squall - dt / 2.6);
      const gust = reducedMotion ? 0 : Math.max(game?.folata ?? 0, Math.min(1, squall * 1.6));
      if (!reducedMotion) {
        play(dt);
        flow.value -= dt * (1 + gust * 3);
        materials.uniforms.wind.value.x = -1.1 - gust * 1.8;
      }
      for (const [i, rival] of rivals.entries()) live(rival, i, dt);
      for (const [i, beam] of beams.entries()) {
        if (beam.wait > 0) beam.wait -= dt;
        else light[i] = Math.max(0, beam.reach.step(dt));
      }
      glory.value = clamp(joy.step(dt), 0, 1);
      swing.value = gaze.x * 0.16 * presence + notch.step(dt);
      for (const swell of swells) {
        swell.age += dt;
        const { value } = swell.node;
        value.z = swell.age * 3.4;
        value.w = swell.power * Math.min(1, swell.age * 9) * Math.exp(-swell.age * 1.05);
      }
      const low = clamp((-pointer.y / (CAMERA * TAN) - 0.1) * 2.4, 0, 1);
      hand.value.set(pointer.x / CAMERA, reducedMotion ? 0 : low * presence * 0.022);
      for (const stone of stones) {
        if (stone.wait > 0) stone.wait -= dt;
        else stone.join.step(dt);
      }
      if (!onTwos) return;

      const calm = reducedMotion ? 0 : 1;
      for (const rival of rivals) {
        const { island, figure, where, home, phase, pace } = rival;
        const isGone = rival.state === 'giù' || (rival.state === 'torna' && rival.clock < 0);
        island.group.visible = !isGone;
        if (isGone) continue;
        const shiver = rival.state === 'cede' ? Math.sin(time * 40) * 0.035 : 0;
        const wave = where.y < 0 ? ride(home[0], home[2]) : 0;
        island.group.position.set(shiver, swayBy(time, pace * 0.85, phase) * 0.075 * calm + wave * 0.8 - rival.sink.value, 0);
        island.group.rotation.set(swayBy(time, pace * 0.5, phase) * 0.02 * calm, 0, swayBy(time, pace * 0.6, phase * 2) * 0.028 * calm + rival.tilt.value + shiver * 0.4);
        // Sull'isola che si inclina cerca di stare dritto; col vento si piega; e segue il puntatore con lo sguardo.
        const look = clamp((pointer.x - home[0] * 0.6) * 0.22, -0.7, 0.7) * presence;
        const squash = 1 + rival.squash.value * 0.35 + swayBy(time, pace * 2.4, phase) * 0.022 * calm;
        figure.group.position.y = rival.ground(...where.stand) + rival.high;
        figure.group.rotation.set(0, look + rival.turn.value, rival.lean.value * 0.4 - rival.tilt.value * 0.75 + swayBy(time, pace * 1.7, phase) * 0.045 * calm + gust * 0.12 + Math.sin(time * 23) * (rival.state === 'cede' ? 0.16 : 0));
        figure.group.scale.set(where.tall / Math.sqrt(squash), where.tall * squash, where.tall / Math.sqrt(squash));
      }
      for (const ruin of RUINS) place(ruins, ruin.part, ruin.home[0], ruin.home[1] + swayBy(time, 0.4, ruin.phase) * 0.12 * calm, ruin.home[2], 0.04, ruin.turn, swayBy(time, 0.3, ruin.phase) * 0.02 * calm);
      ruins.flush();
      for (const o of orbits) {
        const a = o.angle + (reducedMotion ? 0 : flow.value * -o.speed);
        const [x, z] = [Math.cos(a) * o.reach * 1.15, Math.sin(a) * 1.5 - 3.2];
        place(shards, o.part, x, o.y + swayBy(time, 0.7, o.phase) * 0.09 * calm + ride(x, z) * 0.7, z, swayBy(time, 0.4, o.phase) * 0.4, time * o.spin * calm + o.phase, swayBy(time, 0.5, o.phase * 2) * 0.35);
      }
      shards.flush();
      arch.piece.group.visible = holder.island.group.visible;
      arch.piece.group.position.copy(holder.island.group.position);
      arch.piece.group.rotation.copy(holder.island.group.rotation);
      for (const { part, home, away, twist, phase, loose, join } of stones) {
        const off = 1 - join.value;
        place(arch, part, home[0] + away[0] * off, home[1] + (away[1] + swayBy(time, 0.9, phase) * 0.03 * loose * calm) * off, home[2] + away[2] * off, twist[0] * off, twist[1] * off, (twist[2] + swayBy(time, 0.6, phase) * 0.12 * loose * calm) * off);
      }
      arch.flush(true);
      drops.forEach((bit, i) => {
        if (bit.life <= 0) return;
        bit.life -= 1 / 12 / 1.1;
        bit.x += bit.vx / 12;
        bit.vy -= 11 / 12;
        bit.y += bit.vy / 12;
        pose.compose(spot.set(bit.x, bit.y, bit.z), spin.identity(), size.setScalar(bit.radius * clamp(bit.life * 2, 0, 1)));
        drop.setMatrixAt(i, bit.life > 0 ? pose : gone);
        drop.instanceMatrix.needsUpdate = true;
      });
    },
    onEvent(event) {
      if (event.type !== 'sfx' || reducedMotion) return;
      if (event.id === 'crystal_break') {
        const rival = rivals.find((one) => one.state === 'in piedi' && one.hits > 0) ?? victim();
        if (rival && standing() > 1) hurt(rival, 1.5);
      } else if (event.id === 'bronze_bell') {
        isRush = true;
        countdown = 0;
      } else if (event.id === 'explode_close') restart();
      else if (event.id === 'dial_click') {
        notch.kick(-7);
        for (const rival of rivals) rival.turn.target += TAU;
      } else if (event.id === 'wind_gust') squall = 1;
      else if (event.id === 'wood_block') ripple(0, -1.5, 0.22);
    },
    onImpact(origin, strength) {
      ripple(origin.x, -1.5, 0.42 * strength);
      for (const rival of rivals) {
        rival.wait = Math.hypot(rival.home[0] - origin.x, rival.home[1] - origin.y, rival.home[2]) / 15 + 0.02;
        rival.force = 1.4 + strength * 1.8;
      }
    },
    onTap(name, point) {
      if (name === 'arco') {
        isArchWhole = !isArchWhole;
        stones.forEach((stone, i) => {
          stone.wait = reducedMotion ? 0 : Math.abs(i - (isArchWhole ? 0 : 4)) * 0.06;
          if (reducedMotion) stone.join.snap(isArchWhole ? 1 : 0);
          else stone.join.target = isArchWhole ? 1 : 0;
        });
        say(isArchWhole ? 'plate_slide' : 'wood_block', 0.5);
        if (isArchWhole) holder.wait = 0.75;
        holder.force = 3;
      } else if (name.startsWith('nebbia')) {
        // Insistendo l'onda cresce, e alla terza fa ballare tutto l'arcipelago.
        waves = (waves % 3) + 1;
        ripple(point.x, point.z, 0.3 + waves * 0.16);
        if (waves === 3) for (const rival of rivals) [rival.wait, rival.force] = [Math.hypot(rival.home[0] - point.x, rival.home[2] - point.z) / 6 + 0.05, 2.6];
        say('wind_gust', 0.25 + waves * 0.1, 1.3 - waves * 0.12);
      } else {
        const rival = rivals[Number(name.slice(6))]!;
        if (rival === winner) {
          leap(rival, 4);
          rival.turn.target += TAU;
          say('crown_tick', 0.5);
          return;
        }
        hurt(rival, 1);
        say(rival.hits >= 3 ? 'crystal_break' : 'wood_block', 0.5, 0.85 + rival.hits * 0.1);
      }
    },
  };
}
