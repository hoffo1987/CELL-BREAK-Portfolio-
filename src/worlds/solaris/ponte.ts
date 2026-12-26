import type * as THREE from 'three/webgpu';
import { dice, Heap, type Triple } from './heap';

/**
 * Il Ponte dei Rintocchi in grandezza vera: quote e passo vengono da `src/data/world/ponte.js` del gioco, in metri, un'unità è un metro.
 * Dalla testata, dove hanno portato la campana muta, una passerella raggiunge la porta di levante; da lì il ponte corre 44 metri verso ponente.
 * Tutto sta ad angolo retto, come nelle mappe di allora: di fronte, di fianco e di spalle le linee restano dritte sui pixel.
 */

/** Le assi stanno alla base dell'oggetto. */
export const FLOOR = -1.9;
/** Il mare di quarzo. */
export const SEA = -12;
/** La testata: parapetto alle spalle della campana, orlo davanti. */
export const REAR = -2.35;
export const FRONT = 1.75;
const LANDING = { west: -13, east: 19.8 };

/** Asse del ponte: `x` è la torre, a metà. */
export const BRIDGE = { x: -11, z: -24, half: 22.6, side: 2.8 } as const;
/** Dalle coordinate del ponte (avanti verso levante, su dalle assi, a sud verso chi guarda) a quelle del mondo. */
export const onBridge = (along: number, up: number, across: number): Triple => [BRIDGE.x + along, FLOOR + up, BRIDGE.z + across];

/** Asse della passerella, e dove finisce nella piazzola d'angolo. */
export const WALK = { x: 14.8, side: 1.7, south: REAR - 0.2, north: BRIDGE.z + BRIDGE.side } as const;
const CORNER = { west: BRIDGE.x + 23.4, east: 18.4 };

/** Campane ogni sei metri. La seconda da levante è quella muta: qui resta il palo vuoto. */
export const BELLS = [18, 12, 6, 0, -6, -12, -18] as const;
export const MUTE = 12;
export const LAMPS = [21, 15, 9, 3.4, -3.4, -9, -15, -21] as const;
/** Pile sotto le lanterne. */
export const PIERS = [21, 15, 9, 3, -3, -9, -15, -21] as const;
/** Il piano in cui stanno balaustra e lampioni, e quello delle campane. */
export const RAIL = -2.35;
export const HANG = -1.35;
const POSTS = -3.05;
export const TOWER = { z: -6.2, front: -3.7 } as const;
/** L'asse che si può togliere, presa sui bordi di una di quelle disegnate: lì l'impalcato è tagliato davvero e sotto si vede il vuoto. */
export const PLANK = { west: -23.344, east: -21.8125, north: -23.9375, south: -23.375 } as const;

/** Altezza delle fiamme sulle assi. */
const FLAME = 2.56;
const ON_LANDING = [-2.95, 3.75, -8.9, 9.6] as const;
/** Dove comincia, in `FLAMES`, la fila del ponte. */
export const FIRST_ON_BRIDGE = ON_LANDING.length;
/** L'ultima fiamma è la candela del leggio: più piccola, non è una lanterna. */
export const CANDLE = ON_LANDING.length + LAMPS.length;
/** Tutte le fiamme: le lanterne della testata, le otto del ponte da levante a ponente, la candela. */
export const FLAMES: readonly Triple[] = [
  ...ON_LANDING.map((x): Triple => [x, FLOOR + FLAME, REAR + 0.3]),
  ...LAMPS.map((s) => onBridge(s, FLAME, RAIL)),
  [7.07, FLOOR + 1.38, -1.05],
];

/** Numeri dei contorni: pezzi diversi hanno la linea in mezzo. */
const PART = { rail: 1, baluster: 2, lamp: 3, stone: 4, wood: 5, rope: 0 } as const;

/** Altezza della fune maestra: due campate a parabola fra le porte di testa e il campanile. */
export function cable(s: number): number {
  const t = Math.min(1, Math.abs(s) / 22);
  return 11.2 + (7.4 - 11.2) * t - 5.2 * 4 * t * (1 - t);
}

/** Balaustro del gioco, riga per riga: raggio e altezza dalla base. */
const BALUSTER = [[0.14, 0.2], [0.172, 0.26], [0.172, 0.34], [0.14, 0.4], [0.115, 0.52], [0.078, 0.6], [0.078, 0.88], [0.115, 0.92], [0.14, 0.95], [0.14, 1.02]] as const;

/** Un tratto di parapetto lungo x (o lungo z, girandolo): cimase da un metro e un balaustro ogni mezzo metro. */
function parapet(heap: Heap, from: number, to: number, at: number, isAlongZ = false): void {
  const put = (along: number, up: number): Triple => (isAlongZ ? [at, FLOOR + up, along] : [along, FLOOR + up, at]);
  const cut = (length: number, h: number, d: number): Triple => (isAlongZ ? [d, h, length] : [length, h, d]);
  const count = Math.max(1, Math.round(to - from));
  const step = (to - from) / count;
  for (let i = 0; i < count; i++) {
    const along = from + (i + 0.5) * step;
    // La fuga fra due blocchi è un pixel del gioco.
    heap.box('pietra', put(along, 1.13), cut(step - 0.03, 0.24, 0.36), { part: PART.rail });
    heap.box('pietra', put(along, 0.1), cut(step - 0.03, 0.2, 0.34), { part: PART.rail, shade: 0.85 });
  }
  heap.box('pietra', put((from + to) / 2, 1.12), cut(to - from, 0.2, 0.3), { part: PART.rail, shade: 0.35 });
  const balusters = Math.max(1, Math.floor((to - from) * 2));
  for (let i = 0; i < balusters; i++) heap.lathe('pietra', BALUSTER, 8, { at: put(from + ((i + 0.5) * (to - from)) / balusters, 0), part: PART.baluster, turn: [0, Math.PI / 8, 0] });
}

/** Lampione: palo di ferro a facce, collari d'ottone, testa a sei vetri. La fiamma ha come luce il numero della lanterna. */
function lampPost(heap: Heap, [x, y, z]: Triple, index: number): void {
  const at: Triple = [x, y - FLAME, z];
  const part = PART.lamp;
  heap.lathe('ferro', [[0.18, 0], [0.18, 0.06], [0.14, 0.12], [0.1, 0.2], [0.075, 0.26], [0.07, 2.28], [0.05, 2.32]], 8, { at, part });
  for (const up of [1.12, 1.94]) heap.lathe('ottoneScuro', [[0.07, up - 0.035], [0.115, up - 0.025], [0.115, up + 0.025], [0.07, up + 0.035]], 8, { at, part });
  heap.lathe('ottone', [[0, 2.3], [0.09, 2.32], [0.17, 2.36], [0.2, 2.4], [0.2, 2.44], [0.16, 2.45]], 6, { at, part });
  heap.lathe('brace', [[0.14, 2.45], [0.165, 2.7]], 6, { at, part, shade: index });
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * Math.PI * 2;
    const [cx, cz] = [Math.sin(a), Math.cos(a)];
    heap.bar('ottoneScuro', [at[0] + cx * 0.15, at[1] + 2.45, at[2] + cz * 0.15], [at[0] + cx * 0.175, at[1] + 2.7, at[2] + cz * 0.175], 0.025, { part });
  }
  heap.lathe('ottone', [[0.21, 2.7], [0.21, 2.73], [0.17, 2.77], [0.08, 2.85], [0.05, 2.87], [0.055, 2.92], [0.02, 2.95], [0.015, 3.02], [0, 3.03]], 6, { at, part });
}

/** Colonnino di pietra con la fune bassa: è tutto il parapetto che c'è dal lato aperto. */
function bollards(heap: Heap, from: number, to: number, every: number, at: number): void {
  const count = Math.round((to - from) / every);
  for (let i = 0; i <= count; i++) {
    const x = from + ((to - from) * i) / count;
    heap.box('pietra', [x, FLOOR + 0.24, at], [0.22, 0.48, 0.22], { part: PART.stone });
    heap.box('pietra', [x, FLOOR + 0.52, at], [0.28, 0.08, 0.28], { part: PART.stone });
    heap.lathe('pietra', [[0.12, 0.56], [0.09, 0.62], [0, 0.66]], 4, { at: [x, FLOOR, at], part: PART.stone, turn: [0, Math.PI / 4, 0] });
    if (i === count) continue;
    const step = (to - from) / count;
    const sag = Array.from({ length: 7 }, (_, k): Triple => [x + (step * k) / 6, FLOOR + 0.42 - 0.24 * Math.sin((Math.PI * k) / 6), at]);
    heap.rope('travi', sag, 0.03, 12);
  }
}

/** Impalcato di legno: assi sopra, travi a vista di sotto e sui fianchi. `gap` è il posto di un'asse che manca. */
function deck(heap: Heap, west: number, east: number, north: number, south: number, gap?: typeof PLANK): void {
  const [cx, cz] = [(west + east) / 2, (north + south) / 2];
  const boards = (w: number, e: number, n: number, s: number): Heap => heap.box('assi', [(w + e) / 2, FLOOR - 0.05, (n + s) / 2], [e - w, 0.1, s - n], { grain: 'x' });
  if (gap) {
    boards(west, east, north, gap.north);
    boards(west, east, gap.south, south);
    boards(west, gap.west, gap.north, gap.south);
    boards(gap.east, east, gap.north, gap.south);
  } else boards(west, east, north, south);
  for (const z of [north + 0.12, south - 0.12]) heap.box('travi', [cx, FLOOR - 0.33, z], [east - west, 0.46, 0.2], { part: PART.wood });
  for (let x = west + 0.6; x < east; x += 1.5) {
    if (gap && x > gap.west && x < gap.east) continue;
    heap.box('travi', [x, FLOOR - 0.3, cz], [0.26, 0.36, south - north - 0.5], { shade: 0.6 });
  }
}

/** La testata: assi, parapetto alle spalle, orlo con i colonnini, tiranti. */
export function landing(): THREE.BufferGeometry {
  const heap = new Heap();
  const { west, east } = LANDING;
  const width = east - west;
  const north = REAR - 0.25;
  heap.box('assi', [(west + east) / 2, FLOOR - 0.05, (north + FRONT) / 2], [width, 0.1, FRONT - north], { grain: 'x' });
  // La trave a vista è di tronchi squadrati lunghi quattro metri, con i perni di ferro.
  for (let x = west; x < east - 0.1; x += 3.925) {
    heap.box('travi', [x + 1.96, FLOOR - 0.33, FRONT - 0.08], [3.88, 0.46, 0.22], { part: PART.wood });
    // Fin sotto il bordo dell'inquadratura, anche quando il rintocco la fa sobbalzare.
    heap.box('travi', [x + 1.96, FLOOR - 1.04, FRONT - 0.16], [3.88, 0.94, 0.16], { part: PART.wood, shade: 0.7 });
    for (const dx of [0.5, 3.4]) heap.box('ferro', [x + dx, FLOOR - 0.33, FRONT + 0.05], [0.14, 0.14, 0.05], { part: PART.lamp });
  }
  for (let x = west + 1; x < east; x += 2) {
    heap.box('travi', [x, FLOOR - 0.95, (north + FRONT) / 2 - 0.1], [0.34, 0.32, FRONT - north - 0.2], { shade: 0.65 });
    if (Math.round(x) % 4 !== 0) continue;
    for (const z of [FRONT - 0.6, north + 0.5]) heap.box('travi', [x, (FLOOR - 1.1 + SEA) / 2, z], [0.4, FLOOR - 1.1 - SEA, 0.4], { shade: 0.6 });
  }
  parapet(heap, west, WALK.x - WALK.side - 0.2, REAR);
  parapet(heap, WALK.x + WALK.side + 0.2, east, REAR);
  parapet(heap, REAR + 0.3, FRONT - 0.4, east - 0.2, true);
  parapet(heap, REAR + 0.3, FRONT - 0.4, west + 0.2, true);
  // Davanti alla campana niente: lì l'orlo resta libero.
  bollards(heap, west + 0.4, -3.6, 4.5, FRONT - 0.25);
  bollards(heap, 5.2, 17.95, 4.25, FRONT - 0.25);
  for (let i = 0; i < FIRST_ON_BRIDGE; i++) lampPost(heap, FLAMES[i]!, i);
  return heap.merge();
}

/** Fune e tiranti alle spalle della campana: a riposo fanno da cornice. */
export function rigging(): THREE.BufferGeometry {
  const heap = new Heap();
  const sag = (x: number): number => 1.2 + (x - 0.4) ** 2 * 0.05;
  heap.rope('travi', Array.from({ length: 25 }, (_, i): Triple => [-12 + i, sag(-12 + i), REAR - 0.24]), 0.055, 72);
  for (let x = -11.4; x <= 11.6; x += 1.95) heap.box('travi', [x, (sag(x) + FLOOR) / 2, REAR - 0.24], [0.045, sag(x) - FLOOR, 0.045]);
  return heap.merge();
}

/** La passerella che dalla testata porta all'angolo, e la piazzola di pietra davanti alla porta. */
export function walkway(): THREE.BufferGeometry {
  const heap = new Heap();
  const { x, side, south, north } = WALK;
  deck(heap, x - side, x + side, north, south);
  for (let z = south - 1.4; z > north; z -= 4) {
    for (const dx of [-1.35, 1.35]) heap.box('travi', [x + dx, (FLOOR - 0.5 + SEA) / 2, z], [0.34, FLOOR - 0.5 - SEA, 0.34], { shade: 0.7 });
    heap.bar('travi', [x - 1.35, FLOOR - 0.7, z], [x + 1.35, FLOOR - 3.6, z], 0.18, { shade: 0.6 });
    heap.bar('travi', [x + 1.35, FLOOR - 0.7, z], [x - 1.35, FLOOR - 3.6, z], 0.18, { shade: 0.6 });
  }
  const { west, east } = CORNER;
  const [back, front] = [BRIDGE.z - 3.3, BRIDGE.z + 3.3];
  heap.box('pietra', [(west + east) / 2, (FLOOR + SEA) / 2 - 0.5, (back + front) / 2], [east - west, FLOOR - SEA + 1, front - back]);
  heap.box('pietra', [(west + east) / 2, FLOOR - 0.35, (back + front) / 2], [east - west + 0.3, 0.3, front - back + 0.3], { part: PART.stone });
  parapet(heap, west + 0.4, east, back + 0.3);
  parapet(heap, back + 0.6, front - 0.2, east - 0.25, true);
  return heap.merge();
}

/** Una porta di testa: due pilastri con lo zoccolo e l'architrave. */
function gate(heap: Heap, s: number): void {
  const [x, , cz] = onBridge(s, 0, 0);
  for (const z of [cz - 3.55, cz + 3.55]) {
    heap.box('pietra', [x, FLOOR + 3.9, z], [1.6, 7.8, 1.4], { part: PART.stone });
    heap.box('pietra', [x, FLOOR + 0.4, z], [1.85, 0.8, 1.65], { part: PART.stone });
    heap.box('pietra', [x, FLOOR + 5.7, z], [1.75, 0.22, 1.55], { part: PART.stone });
    heap.box('pietra', [x, FLOOR + 7.95, z], [2.05, 0.4, 1.85], { part: PART.stone });
    heap.box('pietra', [x, FLOOR + 8.25, z], [1.5, 0.24, 1.3], { part: PART.stone });
  }
  heap.box('pietra', [x, FLOOR + 6.9, cz], [1.15, 1, 5.9], { part: PART.stone });
  heap.box('pietra', [x, FLOOR + 7.48, cz], [1.4, 0.2, 5.9], { part: PART.stone });
}

/** Campanile: zoccolo, fusto con le feritoie, cella aperta sui quattro lati, tetto di rame a gradoni. */
function tower(heap: Heap): void {
  const { z } = TOWER;
  const at = (dx: number, up: number, dz: number): Triple => onBridge(dx, up, z + dz);
  const part = PART.stone;
  heap.box('pietra', at(0, (SEA - FLOOR) / 2 - 0.7, 0), [5.8, FLOOR - SEA + 1, 6.2]);
  heap.box('pietra', at(0, 6.1, 0), [4.6, 12.2, 5], { part });
  heap.box('pietra', at(0, 0.45, 0), [5, 0.9, 5.3], { part });
  heap.box('pietra', at(0, 6.6, 0), [4.85, 0.25, 5.25], { part });
  heap.box('pietra', at(0, 12.35, 0), [5.3, 0.4, 5.7], { part });
  heap.box('pietra', at(0, 12.7, 0), [5, 0.3, 5.4], { part });
  for (const dx of [-1.95, 1.95]) for (const dz of [-2.15, 2.15]) heap.box('pietra', at(dx, 14.3, dz), [0.85, 3, 0.85], { part });
  heap.box('pietra', at(0, 15.95, 0), [5.4, 0.4, 5.8], { part });
  heap.box('verderame', at(0, 16.55, 0), [4.4, 0.8, 4.8], { part });
  heap.box('verderame', at(0, 17.3, 0), [3.1, 0.75, 3.5], { part });
  heap.box('verderame', at(0, 18, 0), [1.8, 0.7, 2.1], { part });
  heap.lathe('ottone', [[0.16, 18.3], [0.1, 18.7], [0.22, 18.95], [0.1, 19.2], [0.05, 20], [0, 20.1]], 8, { at: onBridge(0, 0, z), part });
  // Feritoie: due fronti e due fianchi, scure.
  for (const up of [8.4, 10.6]) {
    heap.box('ferro', at(0, up, 2.5), [0.42, 1.1, 0.06], { shade: 0.1 });
    for (const side of [-1, 1]) heap.box('ferro', at(side * 2.3, up, 0), [0.06, 1.1, 0.42], { shade: 0.1 });
  }
  // La porta: strombo, architrave, assi scure con le bandelle di ferro.
  heap.box('ferro', at(0, 1.35, 2.52), [1.7, 2.7, 0.08], { shade: 0.08 });
  heap.box('travi', at(0, 1.25, 2.56), [1.5, 2.5, 0.08], { grain: 'y', part: PART.wood, shade: 0.7 });
  for (const up of [0.55, 2]) heap.box('ferro', at(0, up, 2.62), [1.4, 0.1, 0.04], { part: PART.lamp });
  heap.box('pietra', at(0, 2.85, 2.62), [2.3, 0.35, 0.35], { part });
  for (const side of [-1, 1]) heap.box('pietra', at(side * 1, 1.35, 2.62), [0.3, 2.7, 0.3], { part });
  heap.box('pietra', at(0, 0.08, 2.95), [2.3, 0.16, 0.6], { part });
}

/** Oltre la porta di ponente il ponte finisce: assi spezzate a lunghezze diverse e qualche pezzo rimasto per aria. */
function broken(heap: Heap, west: number, north: number, south: number): void {
  const random = dice(31);
  const rows = 11;
  const depth = (south - north) / rows;
  for (let i = 0; i < rows; i++) {
    const z = north + (i + 0.5) * depth;
    const length = 0.5 + random() * 2.1;
    const droop = random() < 0.4 ? 0.1 + random() * 0.22 : 0;
    const middle: Triple = [west - (length / 2) * Math.cos(droop), FLOOR - 0.05 - (length / 2) * Math.sin(droop), z];
    heap.box('assi', middle, [length, 0.09, depth - 0.05], { grain: 'x', turn: [0, 0, droop], part: 1 + (i % 2) });
    if (random() < 0.5) continue;
    const [x, y] = [west - length - 0.7 - random() * 2.6, FLOOR - 0.2 + (random() - 0.35) * 0.9];
    heap.box('assi', [x, y, z], [0.5 + random() * 0.8, 0.09, depth - 0.06], { turn: [random() - 0.5, random() - 0.5, random() - 0.5], part: 1 + (i % 2) });
  }
  for (const z of [north + 0.12, south - 0.12, (north + south) / 2]) heap.box('travi', [west - 0.45, FLOOR - 0.36, z], [1 + random(), 0.4, 0.24], { turn: [0, 0, 0.06], part: 5 });
}

/** Sopra le assi: balaustra, pali, funi, porte, torre, lanterne. Le campane si muovono e stanno a parte. */
export function bridgeTop(): THREE.BufferGeometry {
  const heap = new Heap();
  const { half, side } = BRIDGE;
  const [west, , north] = onBridge(-half - 1.2, 0, -side);
  const [east, , south] = onBridge(half + 0.8, 0, side);
  deck(heap, west, east, north, south, PLANK);
  broken(heap, west, north, south);
  // La torre interrompe la balaustra: ci si entra dal ponte.
  parapet(heap, onBridge(-half + 0.8, 0, 0)[0], onBridge(-2.6, 0, 0)[0], onBridge(0, 0, RAIL - 0.25)[2]);
  parapet(heap, onBridge(2.6, 0, 0)[0], onBridge(half - 0.8, 0, 0)[0], onBridge(0, 0, RAIL - 0.25)[2]);
  bollards(heap, onBridge(-20.5, 0, 0)[0], onBridge(20.5, 0, 0)[0], 5.125, onBridge(0, 0, side - 0.2)[2]);
  gate(heap, half);
  gate(heap, -half);
  tower(heap);

  for (const s of BELLS) {
    if (s === 0) {
      heap.box('travi', onBridge(0, 5.35, (HANG + TOWER.front) / 2 - 0.2), [0.34, 0.34, 2.9], { part: PART.wood });
      heap.bar('travi', onBridge(0, 3.9, TOWER.front + 0.05), onBridge(0, 5.2, HANG - 0.7), 0.22, { part: PART.wood });
      continue;
    }
    heap.box('travi', onBridge(s, 2.7, POSTS), [0.36, 6.4, 0.36], { part: PART.wood });
    heap.box('travi', onBridge(s, 5.35, -2.05), [0.3, 0.32, 2.3], { part: PART.wood });
    heap.bar('travi', onBridge(s, 4.1, POSTS + 0.12), onBridge(s, 5.25, -1.9), 0.2, { part: PART.wood });
    heap.box('ferro', onBridge(s, 4.1, POSTS), [0.42, 0.14, 0.42], { part: PART.lamp });
    heap.box('ferro', onBridge(s, 5.35, POSTS), [0.42, 0.42, 0.42], { part: PART.lamp });
    // Dove manca la campana pende la fune tagliata.
    if (s === MUTE) heap.rope('travi', [onBridge(s, 5.2, HANG), onBridge(s + 0.04, 4.7, HANG), onBridge(s - 0.05, 4.2, HANG + 0.03)], 0.045, 6);
  }
  for (const flank of [-1, 1]) {
    heap.rope('travi', Array.from({ length: 17 }, (_, i) => onBridge((flank * 22 * i) / 16, cable((22 * i) / 16), POSTS)), 0.09, 34);
  }
  for (let s = -20; s <= 20; s += 2) {
    if (Math.abs(s) > 3 && s % 6 !== 0) heap.box('travi', onBridge(s, cable(s) / 2, POSTS), [0.06, cable(s), 0.06]);
  }
  for (let i = FIRST_ON_BRIDGE; i < CANDLE; i++) lampPost(heap, FLAMES[i]!, i);
  return heap.merge();
}

/** Mezza luce di un'arcata, quota d'imposta e chiave, sotto le assi. */
export const ARCH = { half: 2.25, spring: -3.95, crown: -1.4, top: -0.55, wall: 1.1 } as const;

/** Sotto: due muri di arcate con la navata in mezzo, legati da archi a sesto acuto su ogni pila. */
export function bridgeUnder(): THREE.BufferGeometry {
  const heap = new Heap();
  const foot = SEA - FLOOR - 1.2;
  const end = BRIDGE.half + 1.2;
  const outline: [number, number][] = [[-end, foot], [-end, ARCH.top], [end, ARCH.top], [end, foot]];
  // Le luci stanno a metà fra una pila e l'altra; si scende dall'ultima alla prima perché il contorno gira in un verso solo.
  const centres = [18, 12, 6, 0, -6, -12, -18];
  for (const centre of centres) {
    outline.push([centre + ARCH.half, foot]);
    for (let i = 0; i <= 14; i++) {
      const a = (Math.PI * i) / 14;
      outline.push([centre + Math.cos(a) * ARCH.half, ARCH.spring + Math.sin(a) * (ARCH.crown - ARCH.spring)]);
    }
    outline.push([centre - ARCH.half, foot]);
  }
  for (const near of [BRIDGE.side - ARCH.wall, -BRIDGE.side]) heap.slab('pietra', outline, ARCH.wall, { at: onBridge(0, 0, near) });
  const inner = BRIDGE.side - ARCH.wall;
  const pointed: [number, number][] = [[-inner, ARCH.top], [inner, ARCH.top], [inner, ARCH.spring - 0.6]];
  for (let i = 0; i <= 8; i++) pointed.push([inner * Math.cos((Math.PI / 2) * (i / 8)) ** 0.8 * 0.98, ARCH.spring - 0.6 + Math.sin((Math.PI / 2) * (i / 8)) * 3]);
  for (let i = 7; i >= 0; i--) pointed.push([-inner * Math.cos((Math.PI / 2) * (i / 8)) ** 0.8 * 0.98, ARCH.spring - 0.6 + Math.sin((Math.PI / 2) * (i / 8)) * 3]);
  pointed.push([-inner, ARCH.spring - 0.6]);
  for (const s of PIERS) {
    heap.slab('pietra', pointed, 1, { at: onBridge(s - 0.5, 0, 0), turn: [0, Math.PI / 2, 0], shade: 0.9 });
    // Cornice d'imposta e zoccolo, sui due fronti.
    for (const face of [-1, 1]) {
      heap.box('pietra', onBridge(s, ARCH.spring - 0.1, face * (BRIDGE.side - ARCH.wall / 2)), [1.8, 0.28, ARCH.wall + 0.3], { part: PART.stone });
      heap.box('pietra', onBridge(s, SEA - FLOOR + 0.5, face * (BRIDGE.side - ARCH.wall / 2)), [2, 1.4, ARCH.wall + 0.5], { part: PART.stone });
    }
  }
  return heap.merge();
}

/** Profilo di una campana del ponte, dalla sagoma del gioco: labbro largo, vita stretta, corona. Origine sull'asse di oscillazione. */
export function bridgeBell(): THREE.BufferGeometry {
  const heap = new Heap();
  const part = 7;
  const drop = -2.2;
  heap.lathe(
    'ottone',
    [
      [0, 1.42], [0.36, 1.34], [0.47, 0.98], [0.52, 0.5], [0.66, 0.2], [0.86, 0], [0.92, 0.03], [0.93, 0.1], [0.88, 0.19],
      [0.77, 0.36], [0.67, 0.58], [0.6, 0.86], [0.55, 1.14], [0.5, 1.34], [0.4, 1.5], [0.24, 1.6], [0, 1.64],
    ],
    20,
    { at: [0, drop, 0], isSmooth: true, part },
  );
  heap.lathe('ottoneScuro', [[0.8, 0.31], [0.845, 0.33], [0.845, 0.38], [0.76, 0.4]], 20, { at: [0, drop, 0], isSmooth: true, part });
  heap.lathe('ottoneScuro', [[0.52, 1.28], [0.56, 1.3], [0.55, 1.35], [0.49, 1.37]], 20, { at: [0, drop, 0], isSmooth: true, part });
  heap.lathe('cobalto', [[0.16, 1.6], [0.2, 1.66], [0.16, 1.74]], 10, { at: [0, drop, 0], isSmooth: true, part });
  heap.lathe('ottone', [[0, 1.72], [0.17, 1.76], [0.24, 1.88], [0.17, 2.02], [0, 2.06]], 10, { at: [0, drop, 0], isSmooth: true, part });
  heap.box('ferro', [0, -0.12, 0], [0.12, 0.34, 0.12], { part: PART.lamp });
  // Batacchio: è lui che manca alla campana muta.
  heap.lathe('ferro', [[0.03, 1.3], [0.04, 0.24], [0.12, 0.14], [0.13, 0.02], [0.06, -0.08], [0, -0.1]], 8, { at: [0, drop, 0], part: PART.lamp });
  return heap.merge();
}
