import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { row, type RowName } from './pixel';

/**
 * Il diorama. In primo piano la testata del ponte, dove sta la campana muta; dietro, tutto il Ponte dei Rintocchi com'è
 * nella schermata del titolo. Quote e passo vengono da `src/data/world/ponte.js` del gioco, in metri.
 */

/** Le assi della testata stanno alla base dell'oggetto. */
export const FLOOR = -1.9;
export const REAR = -2.35;
export const FRONT = 1.75;
export const CLOUDS = -5;
/** Lampioni della testata: posizione delle fiamme. */
export const NEAR_LAMPS: readonly [number, number, number][] = [
  [-2.85, FLOOR + 2.62, REAR + 0.3],
  [3.55, FLOOR + 2.62, REAR + 0.3],
  [-8.9, FLOOR + 2.62, REAR + 0.3],
  [9.6, FLOOR + 2.62, REAR + 0.3],
];

const SCALE = 0.62;
const FAR = new THREE.Vector3(-3.1, -1.75, -19);
const FAR_YAW = 0.1;
const META = 22;
const X_BELLS = [-18, -12, -6, 0, 6, 12, 18];
export const X_LAMPS = [-21, -15, -9, -3.4, 3.4, 9, 15, 21];

/** Le otto fiamme del ponte lontano, in coordinate del mondo. */
export const FAR_LAMPS = X_LAMPS.map((x) => new THREE.Vector3(x, 2.62, -2.35).multiplyScalar(SCALE).applyAxisAngle(new THREE.Vector3(0, 1, 0), FAR_YAW).add(FAR));

/** Altezza della fune maestra: due campate a parabola fra le porte di testa e il campanile. */
function cable(x: number): number {
  const t = Math.abs(x) / META;
  return 11.2 + (7.4 - 11.2) * t - 5.2 * 4 * t * (1 - t);
}

/** Solidi da fondere in una mesh sola: `aRow` dice, vertice per vertice, in quale riga di `ROWS` sta il suo colore. */
export class Heap {
  private readonly pieces: THREE.BufferGeometry[] = [];

  add(ramp: RowName, geometry: THREE.BufferGeometry, at: readonly [number, number, number] = [0, 0, 0]): this {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    if (plain !== geometry) geometry.dispose();
    plain.translate(at[0], at[1], at[2]);
    plain.setAttribute('aRow', new THREE.BufferAttribute(new Float32Array(plain.getAttribute('position').count).fill(row(ramp)), 1));
    this.pieces.push(plain);
    return this;
  }

  box(ramp: RowName, at: readonly [number, number, number], size: readonly [number, number, number]): this {
    return this.add(ramp, new THREE.BoxGeometry(...size), at);
  }

  rope(ramp: RowName, points: readonly (readonly [number, number, number])[], radius: number, segments: number): this {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    return this.add(ramp, new THREE.TubeGeometry(curve, segments, radius, 5, false));
  }

  merge(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.pieces, false);
    for (const geometry of this.pieces) geometry.dispose();
    return merged;
  }
}

/** Il ponte lontano, in metri con le assi a quota zero: torre, porte di testa, campane, lampioni, balaustra, funi. In `brace` ci sono solo le fiamme. */
export function farBridge(): { heap: Heap; matrix: THREE.Matrix4 } {
  const heap = new Heap();
  heap.box('assi', [0, -0.12, 0], [META * 2 + 20, 0.24, 5.6]);
  heap.box('travi', [0, -0.55, 2.8], [META * 2, 0.7, 0.3]);
  // Balaustra: due correnti e una colonnina ogni ottanta centimetri.
  for (const z of [-2.75, 2.75]) {
    heap.box('pietra', [0, 1.2, z], [META * 2 + 20, 0.22, 0.3]);
    heap.box('pietra', [0, 0.16, z], [META * 2 + 20, 0.2, 0.3]);
    for (let x = -META - 9; x <= META + 9; x += 0.9) heap.box('pietra', [x, 0.68, z], [0.26, 0.9, 0.2]);
  }
  for (const side of [-1, 1]) {
    heap.box('pietra', [side * (META + 5), -15.6, 0], [10, 30, 7]);
    for (const z of [-3.5, 3.5]) {
      heap.box('pietra', [side * (META + 0.6), 3.9, z], [1.6, 7.8, 1.4]);
      heap.box('pietra', [side * (META + 0.6), 7.95, z], [2, 0.4, 1.8]);
    }
    heap.box('pietra', [side * (META + 0.6), 7, 0], [1.2, 0.9, 7.2]);
  }
  // Campanile: pila che sale dalle nubi, fusto, cella aperta sui quattro lati, tetto di rame a gradoni.
  heap.box('pietra', [0, -15, -6.2], [5.8, 30, 6.2]);
  heap.box('pietra', [0, 6.1, -6.2], [4.6, 12.2, 5]);
  heap.box('pietra', [0, 12.35, -6.2], [5.2, 0.4, 5.6]);
  for (const x of [-1.9, 1.9]) for (const z of [-2.1, 2.1]) heap.box('pietra', [x, 14.1, -6.2 + z], [0.8, 3.2, 0.8]);
  heap.box('pietra', [0, 15.9, -6.2], [5.3, 0.5, 5.7]);
  heap.box('verderame', [0, 16.6, -6.2], [4, 1, 4.4]);
  heap.box('verderame', [0, 17.5, -6.2], [2.6, 0.9, 3]);
  heap.box('ottone', [0, 18.8, -6.2], [0.3, 1.8, 0.3]);
  heap.box('travi', [0, 1.3, -3.68], [1.6, 2.6, 0.1]);

  const bell = new THREE.LatheGeometry(
    [[0.66, 0], [0.7, 0.08], [0.56, 0.3], [0.45, 0.62], [0.4, 1.0], [0.3, 1.24], [0, 1.36]].map(([r, y]) => new THREE.Vector2(r, y)),
    10,
  );
  for (const x of X_BELLS) {
    heap.add('ottone', bell.clone().scale(1.25, 1.25, 1.25), [x, 3.1, -1.35]);
    if (x === 0) continue;
    heap.box('travi', [x, 2.6, -3.05], [0.36, 6.1, 0.36]);
    heap.box('travi', [x, 5.2, -2.1], [0.3, 0.3, 2.1]);
  }
  heap.box('travi', [0, 5.2, -2.6], [0.3, 0.3, 2.8]);
  bell.dispose();

  for (const x of X_LAMPS) {
    heap.box('ferro', [x, 1.1, -2.35], [0.17, 2.3, 0.17]);
    heap.box('brace', [x, 2.62, -2.35], [0.36, 0.5, 0.36]);
    heap.box('ottone', [x, 2.98, -2.35], [0.52, 0.2, 0.52]);
  }
  for (const side of [-1, 1]) {
    heap.rope('travi', Array.from({ length: 17 }, (_, i) => [(side * META * i) / 16, cable((META * i) / 16), -3.05] as const), 0.11, 34);
  }
  for (let x = -META + 2; x <= META - 2; x += 2) if (Math.abs(x) > 3) heap.box('travi', [x, cable(x) / 2, -3.05], [0.09, cable(x), 0.09]);

  const matrix = new THREE.Matrix4().compose(FAR, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), FAR_YAW), new THREE.Vector3(SCALE, SCALE, SCALE));
  return { heap, matrix };
}

/** La testata su cui sta l'oggetto: trave a vista, colonnini con la fune bassa, tiranti alle spalle. */
export function landing(): Heap {
  const heap = new Heap();
  heap.box('travi', [0, FLOOR - 0.23, FRONT + 0.05], [64, 0.46, 0.14]);
  for (let x = -29; x <= 29; x += 2) {
    heap.box('travi', [x, FLOOR - 0.58, FRONT - 0.3], [0.34, 0.3, 0.9]);
    heap.box('ferro', [x, FLOOR - 0.23, FRONT + 0.13], [0.13, 0.13, 0.04]);
  }
  // I pilastrini stanno ai lati della pedana, mai davanti alla campana.
  for (let x = -29.9; x <= 30; x += 4.6) {
    heap.box('pietra', [x, FLOOR + 0.2, FRONT - 0.18], [0.24, 0.4, 0.24]);
    heap.box('pietra', [x, FLOOR + 0.43, FRONT - 0.18], [0.32, 0.08, 0.32]);
    heap.rope('travi', [[x, FLOOR + 0.36, FRONT - 0.18], [x + 2.3, FLOOR + 0.12, FRONT - 0.18], [x + 4.6, FLOOR + 0.36, FRONT - 0.18]], 0.035, 12);
  }
  const sag = (x: number): number => 1.15 + (x - 0.7) ** 2 * 0.052;
  heap.rope('travi', Array.from({ length: 25 }, (_, i) => [-18 + i * 1.5, sag(-18 + i * 1.5), REAR - 0.16] as const), 0.06, 80);
  for (let x = -15.6; x <= 16; x += 1.9) heap.box('travi', [x, (sag(x) + FLOOR) / 2, REAR - 0.16], [0.045, sag(x) - FLOOR, 0.045]);
  return heap;
}

/** Numeri ripetibili: il paesaggio è sempre lo stesso. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Creste di quarzo che affiorano dal mare di nubi, e le guglie della Cattedrale in fondo. */
export function quartz(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const random = dice(49);
  for (let i = 0; i < 74; i++) {
    const depth = 20 + random() ** 1.3 * 66;
    const x = (random() - 0.5) * (30 + depth * 1.9) - 2;
    const width = (1.2 + random() * 2.8) * (0.7 + depth / 60);
    const shard = new THREE.OctahedronGeometry(1, 0).scale(width, width * (0.22 + random() * 0.3), width * 0.7);
    shard.rotateZ((random() - 0.5) * 0.5).rotateY(random() * 3);
    pieces.push(shard.translate(x, CLOUDS + 0.05, -depth));
  }
  const spires: [number, number, number, number][] = [
    [15.5, -46, 19, 1.9],
    [19.5, -50, 27, 2.6],
    [24, -45, 16, 1.8],
    [28.5, -54, 22, 2.8],
    [11.5, -58, 13, 1.7],
    [-13, -62, 14, 2.1],
    [-24, -55, 17, 2.5],
    [-34, -66, 22, 3.2],
    [3.5, -84, 12, 2],
  ];
  for (const [x, z, height, radius] of spires) {
    const spire = new THREE.LatheGeometry([[radius * 0.72, -3], [radius, height * 0.62], [0, height]].map(([r, y]) => new THREE.Vector2(r, y)), 6).toNonIndexed();
    pieces.push(spire.rotateY(random() * 2).translate(x, CLOUDS, z));
  }
  const merged = mergeGeometries(pieces.map((piece) => {
    const plain = piece.index ? piece.toNonIndexed() : piece;
    plain.computeVertexNormals();
    return plain;
  }), false);
  for (const piece of pieces) piece.dispose();
  return merged;
}
