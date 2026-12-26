import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { box } from '../../engine/artifacts/kit';
import { writeCelAttribute } from '../../engine/celPipeline';
import type { SlotName } from '../../engine/palette';
import type { Mark } from './icons';

/** Officina dei pezzi di scena: ogni solido ha il suo inchiostro e un numero suo, poi si fonde tutto in una mesh. */

export type Vec3 = readonly [number, number, number];

export interface Place {
  at?: Vec3;
  rot?: Vec3;
  scale?: number | Vec3;
  /** Un numero da 1 in su: i pezzi con lo stesso si possono accendere insieme, vedi `lit` in `ink.ts`. */
  tag?: number;
  /** Stampato sul pezzo aggiunto subito prima, non appoggiato: attorno non corre nessuna riga. */
  isPrint?: boolean;
}

const matrix = new THREE.Matrix4();
const position = new THREE.Vector3();
const turn = new THREE.Quaternion();
const euler = new THREE.Euler();
const size = new THREE.Vector3();
let seed = 100;

export class Block {
  private readonly pieces: THREE.BufferGeometry[] = [];

  add(geometry: THREE.BufferGeometry, ink: SlotName, { at = [0, 0, 0], rot = [0, 0, 0], scale = 1, tag = 0, isPrint = false }: Place = {}): this {
    const [sx, sy, sz] = typeof scale === 'number' ? [scale, scale, scale] : scale;
    geometry.applyMatrix4(matrix.compose(position.set(at[0], at[1], at[2]), turn.setFromEuler(euler.set(rot[0], rot[1], rot[2])), size.set(sx, sy, sz)));
    for (const name of Object.keys(geometry.attributes)) if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name);
    if (!geometry.index) geometry.setIndex(Array.from({ length: geometry.getAttribute('position').count }, (_, i) => i));
    if (!isPrint) seed += 1;
    writeCelAttribute(geometry, ink, seed, 0, tag);
    this.pieces.push(geometry);
    return this;
  }

  /**
   * Un simbolo stampato sul pezzo aggiunto subito prima, rivolto verso +Z. I segni bucati sono toppe della carta sotto.
   * Non è in rilievo: la riga che corre attorno a ogni pezzo gonfierebbe i segni neri, e di lontano le fessure si chiuderebbero.
   */
  addIcon(marks: readonly Mark[], ink: SlotName, paper: SlotName, radius: number, { at = [0, 0, 0], rot = [0, 0, 0], tag }: Place = {}): this {
    const spin = new THREE.Euler(rot[0], rot[1], rot[2]);
    marks.forEach(({ shape, cut }, i) => {
      // Ogni segno sta un soffio sopra il precedente: complanari si contenderebbero i pixel.
      const lift = new THREE.Vector3(0, 0, i * 0.002).applyEuler(spin);
      const mark = flat(shape.map(([x, y]) => [x * radius, y * radius] as const));
      this.add(mark, cut ? paper : ink, { at: [at[0] + lift.x, at[1] + lift.y, at[2] + lift.z], rot, tag, isPrint: true });
    });
    return this;
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const merged = mergeGeometries(this.pieces, false);
    for (const piece of this.pieces) piece.dispose();
    this.pieces.length = 0;
    merged.computeBoundingSphere();
    return inked(new THREE.Mesh(merged, material));
  }
}

/** Una figura senza spessore, per ciò che è stampato: anche un fianco sottilissimo, visto di taglio, sporcherebbe il bordo di puntini. */
export function flat(points: readonly (readonly [number, number])[], hole: readonly (readonly [number, number])[] = []): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  if (hole.length > 0) shape.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, y))));
  return new THREE.ShapeGeometry(shape);
}

/** Ciò che `ink.ts` legge da ogni mesh: senza, i valori arriverebbero indefiniti. */
export function inked<T extends THREE.Mesh>(mesh: T): T {
  Object.assign(mesh.userData, { glow: 0, hover: 0, lit: 0, dyed: 0, bright: 0, rush: 0, front: 99 });
  return mesh;
}

/**
 * Un blocco con gli spigoli smussati ma inchiostrato a sei facce: ogni smusso va metà di qua e metà di là,
 * così tra due facce corre una riga sola, anche in primissimo piano.
 */
export function brick(w: number, h: number, d: number, bevel = 0.03): THREE.BufferGeometry {
  const solid = box(w, h, d, bevel);
  const loose = solid.index ? solid.toNonIndexed() : solid;
  const normal = loose.getAttribute('normal');
  const sum = new THREE.Vector3();
  for (let i = 0; i < normal.count; i += 3) {
    sum.set(0, 0, 0);
    for (let k = i; k < i + 3; k++) sum.set(sum.x + normal.getX(k), sum.y + normal.getY(k), sum.z + normal.getZ(k));
    const [x, y, z] = [Math.abs(sum.x), Math.abs(sum.y), Math.abs(sum.z)];
    const main = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
    for (let k = i; k < i + 3; k++) normal.setXYZ(k, main === 0 ? Math.sign(sum.x) : 0, main === 1 ? Math.sign(sum.y) : 0, main === 2 ? Math.sign(sum.z) : 0);
  }
  return loose;
}

/** Una fetta della pelle: centro, mezza larghezza (di lato) e mezza altezza. */
export interface Oval {
  at: Vec3;
  wide: number;
  high: number;
}

/** Un punto del contorno di una fetta: 1 = in fondo alla mezza larghezza o alla mezza altezza. */
type Rim = readonly (readonly [number, number])[];
const round = (sides: number): Rim => Array.from({ length: sides }, (_, k) => [Math.cos((k / sides) * Math.PI * 2), Math.sin((k / sides) * Math.PI * 2)] as const);
/** Un rettangolo con gli angoli tagliati. */
const CHIPPED: Rim = [[1, 0.62], [0.72, 1], [-0.72, 1], [-1, 0.62], [-1, -0.62], [-0.72, -1], [0.72, -1], [1, -0.62]];

/** Pelle tesa su una fila di ovali: ossa, tubi che cambiano spessore. */
export const loft = (ovals: readonly Oval[], sides = 18): THREE.BufferGeometry => stretch(ovals, round(sides));

/** La stessa cosa a colpi di scalpello: fette squadrate, facce piane e capi chiusi. Per le membra a blocchi che si stringono e si piegano. */
export function carve(slices: readonly Oval[]): THREE.BufferGeometry {
  const loose = stretch(slices, CHIPPED, true).toNonIndexed();
  loose.computeVertexNormals();
  // Una faccia un po' svirgolata resta una faccia sola: senza, sulla sua diagonale correrebbe una riga.
  const normal = loose.getAttribute('normal');
  const sum = new THREE.Vector3();
  for (let i = 0; i < (slices.length - 1) * CHIPPED.length * 6; i += 6) {
    sum.fromBufferAttribute(normal, i).add(corner.fromBufferAttribute(normal, i + 3)).normalize();
    for (let k = i; k < i + 6; k++) normal.setXYZ(k, sum.x, sum.y, sum.z);
  }
  return loose;
}

const corner = new THREE.Vector3();
function stretch(ovals: readonly Oval[], rim: Rim, isClosed = false): THREE.BufferGeometry {
  const along = new THREE.Vector3();
  const side = new THREE.Vector3(0, 0, -1);
  const over = new THREE.Vector3();
  const points: number[] = [];
  const faces: number[] = [];
  const sides = rim.length;
  ovals.forEach(({ at, wide, high }, i) => {
    const a = ovals[Math.max(0, i - 1)]!.at;
    const b = ovals[Math.min(ovals.length - 1, i + 1)]!.at;
    along.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    // Dove la fila sale dritta il lato non si può calcolare: resta quello di prima.
    if (Math.hypot(along.x, along.z) > 0.02) side.set(0, 1, 0).cross(along).normalize();
    over.copy(along).cross(side).normalize();
    rim.forEach(([u, v], k) => {
      const [c, s] = [u * wide, v * high];
      points.push(at[0] + side.x * c + over.x * s, at[1] + side.y * c + over.y * s, at[2] + side.z * c + over.z * s);
      if (i === 0) return;
      const [p, q] = [i * sides + k, i * sides + ((k + 1) % sides)];
      faces.push(p - sides, q - sides, p, q - sides, q, p);
    });
  });
  if (isClosed) {
    const last = (ovals.length - 1) * sides;
    for (let k = 1; k < sides - 1; k++) faces.push(0, k + 1, k, last, last + k, last + k + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  return geometry;
}

/** Una figurina a pixel in rilievo, centrata. Solo le facce che si vedono: tra due quadretti accesi non deve correre nessuna riga. */
export function pixels(rows: readonly string[], cell: number, depth: number): THREE.BufferGeometry {
  const points: number[] = [];
  const normals: number[] = [];
  const [w, h, d] = [rows[0]!.length, rows.length, depth / 2];
  const isOn = (x: number, y: number): boolean => rows[y]?.[x] === '#';
  const face = (corners: readonly Vec3[], normal: Vec3): void => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      points.push(...corners[i]!);
      normals.push(...normal);
    }
  };
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      if (row[x] !== '#') continue;
      const [l, r, t, b] = [(x - w / 2) * cell, (x + 1 - w / 2) * cell, (h / 2 - y) * cell, (h / 2 - y - 1) * cell];
      face([[l, b, d], [r, b, d], [r, t, d], [l, t, d]], [0, 0, 1]);
      face([[r, b, -d], [l, b, -d], [l, t, -d], [r, t, -d]], [0, 0, -1]);
      if (!isOn(x + 1, y)) face([[r, b, d], [r, b, -d], [r, t, -d], [r, t, d]], [1, 0, 0]);
      if (!isOn(x - 1, y)) face([[l, b, -d], [l, b, d], [l, t, d], [l, t, -d]], [-1, 0, 0]);
      if (!isOn(x, y - 1)) face([[l, t, d], [r, t, d], [r, t, -d], [l, t, -d]], [0, 1, 0]);
      if (!isOn(x, y + 1)) face([[l, b, -d], [r, b, -d], [r, b, d], [l, b, d]], [0, -1, 0]);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

/** Posizioni e misure stabili da una visita all'altra. */
export function dice(start: number): () => number {
  let s = start;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}
