import { KIND_NAMES, KINDS, type KindName, tonesOf, type VoxelKind } from './colors';
import { AXIS, CHERRIES, FALL, FLOORS, GROUND, POLE, RINGS, SLOPE, TIERS, TORII } from './plan';

/**
 * Il giardino costruito a cubi, senza Three: griglie, architetture e piante seguono le regole dell'originale,
 * su un'isola più piccola in cui la pagoda conta di più.
 */

const TAU = Math.PI * 2;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// ------------------------------------------------------------------ caso ripetibile

export function hash3(x: number, y: number, z: number, s = 0): number {
  let h = 0x9e3779b9 ^ Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x1b873593) ^ Math.imul(s | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

function noise2(x: number, z: number, s = 0): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const u = (x - xi) ** 2 * (3 - 2 * (x - xi));
  const v = (z - zi) ** 2 * (3 - 2 * (z - zi));
  return lerp(lerp(hash3(xi, 0, zi, s), hash3(xi + 1, 0, zi, s), u), lerp(hash3(xi, 0, zi + 1, s), hash3(xi + 1, 0, zi + 1, s), u), v);
}

export function fbm2(x: number, z: number, octaves = 3, s = 0): number {
  let amp = 0.5;
  let f = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x * f, z * f, s + i * 17);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

function randomFrom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ tipi di cubo

export const K = Object.fromEntries(KIND_NAMES.map((name, i) => [name, i + 1])) as Record<KindName, number>;
/** Cubi di un colore solo, uguale in ogni stagione: numerati dopo i 52. */
export const PLAIN: string[] = [];
export const FIRST_PLAIN = KIND_NAMES.length + 1;

function plain(hex: string): number {
  const known = PLAIN.indexOf(hex);
  return FIRST_PLAIN + (known >= 0 ? known : PLAIN.push(hex) - 1);
}

export const kindOf = (id: number): VoxelKind | null => (id > 0 && id < FIRST_PLAIN ? KINDS[KIND_NAMES[id - 1]!] : null);
export const materialOf = (id: number) => kindOf(id)?.material ?? 'solid';
export const isOpaque = (id: number): boolean => id !== 0 && materialOf(id) !== 'water' && materialOf(id) !== 'fall';

// ------------------------------------------------------------------ griglia

type Pick = (x: number, y: number, z: number) => number;

export class Grid {
  readonly cells: Uint8Array;

  constructor(
    readonly ox: number,
    readonly oy: number,
    readonly oz: number,
    readonly sx: number,
    readonly sy: number,
    readonly sz: number,
  ) {
    this.cells = new Uint8Array(sx * sy * sz);
  }

  private at(x: number, y: number, z: number): number {
    const i = x - this.ox;
    const j = y - this.oy;
    const k = z - this.oz;
    return i < 0 || j < 0 || k < 0 || i >= this.sx || j >= this.sy || k >= this.sz ? -1 : (j * this.sz + k) * this.sx + i;
  }
  get(x: number, y: number, z: number): number {
    const i = this.at(x, y, z);
    return i < 0 ? 0 : this.cells[i]!;
  }
  set(x: number, y: number, z: number, kind: number): void {
    const i = this.at(x, y, z);
    if (i >= 0) this.cells[i] = kind;
  }
  /** Solo dove è vuoto. */
  fill(x: number, y: number, z: number, kind: number): void {
    const i = this.at(x, y, z);
    if (i >= 0 && this.cells[i] === 0) this.cells[i] = kind;
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: number): void {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.set(x, y, z, kind);
  }
  line(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: number): void {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)) * 1.6));
    for (let i = 0; i <= n; i++) this.fill(Math.round(lerp(x0, x1, i / n)), Math.round(lerp(y0, y1, i / n)), Math.round(lerp(z0, z1, i / n)), kind);
  }
  /** Quota del cubo più alto della colonna, null se è vuota. */
  top(x: number, z: number): number | null {
    for (let y = this.oy + this.sy - 1; y >= this.oy; y--) if (this.get(x, y, z) !== 0) return y;
    return null;
  }
  /** I cubi di un piano, contando dal più basso. */
  layer(j: number, visit: (x: number, y: number, z: number, kind: number) => void): void {
    let i = j * this.sz * this.sx;
    for (let z = 0; z < this.sz; z++) for (let x = 0; x < this.sx; x++, i++) if (this.cells[i]) visit(x + this.ox, j + this.oy, z + this.oz, this.cells[i]!);
  }
  each(visit: (x: number, y: number, z: number, kind: number) => void): void {
    for (let j = 0; j < this.sy; j++) this.layer(j, visit);
  }
}

export function blob(g: Grid, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, pick: Pick, holes = 0.22): void {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (let z = Math.floor(cz - rz); z <= Math.ceil(cz + rz); z++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const d = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 + ((z + 0.5 - cz) / rz) ** 2;
        if (d > 1 || (d > 0.55 && hash3(x, y, z, 77) < holes)) continue;
        g.fill(x, y, z, pick(x, y, z));
      }
}

// ------------------------------------------------------------------ piante

const blossom = (seed: number, pink: number, deep: number): Pick => (x, y, z) => {
  const h = hash3(x, y, z, seed);
  return h < pink ? K.ciliegioRosa : h < pink + deep ? K.ciliegioIntenso : K.ciliegioChiaro;
};

export function cherryTree(g: Grid, x: number, y0: number, z: number, s: number, seed: number, pink = 0.6, deep = 0.2): void {
  const random = randomFrom(seed);
  const height = Math.round(3 + 5 * s);
  const lx = (random() - 0.5) * 0.55;
  const lz = (random() - 0.5) * 0.55;
  for (let i = 0; i < height; i++) {
    const tx = x + Math.round(lx * i);
    const tz = z + Math.round(lz * i);
    g.set(tx, y0 + i, tz, K.tronco);
    if (i < height * 0.5 && s > 0.75) g.box(tx, y0 + i, tz, tx + 1, y0 + i, tz + 1, K.tronco);
  }
  if (s > 0.75) for (const [rx, rz] of [[-1, 0], [2, 1], [0, -1], [1, 2]] as const) g.fill(x + rx, y0, z + rz, K.tronco);
  const tx = x + lx * height;
  const ty = y0 + height;
  const tz = z + lz * height;
  const pick = blossom(seed, pink, deep);
  const limbs = 4 + Math.floor(random() * 3);
  const first = random() * TAU;
  for (let b = 0; b < limbs; b++) {
    const a = first + (b / limbs) * TAU + (random() - 0.5) * 0.6;
    const length = (3 + random() * 3) * s;
    const ex = tx + Math.cos(a) * length;
    const ez = tz + Math.sin(a) * length;
    const ey = ty + (0.4 + random() * 2.4) * s;
    g.line(tx, ty - 1, tz, ex, ey, ez, K.tronco);
    const r = (2.5 + random() * 1.5) * s;
    blob(g, ex + 0.5, ey + r * 0.35 + 0.5, ez + 0.5, r * 1.15, r * 0.72, r * 1.15, pick, 0.24);
  }
  const r = (3.3 + random()) * s;
  blob(g, tx + 0.5, ty + 2.2 * s + 0.5, tz + 0.5, r * 1.1, r * 0.75, r * 1.1, pick, 0.24);
}

export function pineTree(g: Grid, x: number, y0: number, z: number, s: number, seed: number): void {
  const random = randomFrom(seed);
  const height = Math.round((6 + random() * 3) * s);
  const trunk: [number, number, number][] = [];
  for (let i = 0; i <= height; i++) {
    const p: [number, number, number] = [x + Math.round(Math.sin(i * 0.55 + seed) * 1.1 * s), y0 + i, z + Math.round(Math.cos(i * 0.5 + seed) * 0.9 * s)];
    g.set(...p, K.tronco);
    trunk.push(p);
  }
  for (const [l, level] of [0.45, 0.68, 0.86].entries()) {
    const [bx, by, bz] = trunk[Math.round(level * height)]!;
    const a = random() * TAU;
    const length = (2 + random() * 2.6) * s * (1 - l * 0.15);
    const ex = bx + Math.cos(a) * length;
    const ez = bz + Math.sin(a) * length;
    g.line(bx, by, bz, ex, by + 1, ez, K.tronco);
    blob(g, ex + 0.5, by + 1.8, ez + 0.5, (2.4 + random()) * s, 1.15, (2.2 + random()) * s, () => K.pino, 0.18);
  }
  const [tx, ty, tz] = trunk[height]!;
  blob(g, tx + 0.5, ty + 1.2, tz + 0.5, 3 * s, 1.5, 2.8 * s, () => K.pino, 0.16);
}

function mapleTree(g: Grid, x: number, y0: number, z: number, s: number, seed: number): void {
  const random = randomFrom(seed);
  const height = Math.round(4 + 3 * s);
  for (let i = 0; i < height; i++) g.set(x, y0 + i, z, K.tronco);
  for (let b = 0; b < 4; b++) {
    const a = (b / 4) * TAU + random();
    const ex = x + Math.cos(a) * 2.6 * s;
    const ez = z + Math.sin(a) * 2.6 * s;
    blob(g, ex + 0.5, y0 + height + random() * 1.5 + 1.2, ez + 0.5, 3 * s, 2.3 * s, 3 * s, () => K.acero, 0.2);
  }
  blob(g, x + 0.5, y0 + height + 3 * s, z + 0.5, 3.4 * s, 2.6 * s, 3.4 * s, () => K.acero, 0.2);
}

function bamboo(g: Grid, x: number, y0: number, z: number, height: number): void {
  for (let y = 0; y < height; y++) {
    g.fill(x, y0 + y, z, K.cannaBambu);
    if (y < height * 0.5) continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2], [1, 1], [-1, -1]] as const)
      if (hash3(x + dx, y, z + dz, 33) < (y > height - 4 ? 0.55 : 0.2)) g.fill(x + dx, y0 + y, z + dz, K.fogliaBambu);
  }
  g.fill(x, y0 + height, z, K.fogliaBambu);
}

const onGround = (g: Grid, x: number, z: number, place: (y: number) => void): void => {
  const y = g.top(x, z);
  if (y !== null) place(y + 1);
};

export const bush = (g: Grid, x: number, z: number, r: number): void => onGround(g, x, z, (y) => blob(g, x + 0.5, y + r * 0.3, z + 0.5, r, r * 0.72, r, () => K.cespuglio, 0.14));

export const boulder = (g: Grid, x: number, z: number, r: number): void =>
  onGround(g, x, z, (y) => blob(g, x + 0.5, y - 0.4, z + 0.5, r * 1.15, r * 0.85, r, (a, b, c) => (b + 1 >= y - 1 + r * 0.85 && hash3(a, b, c, 62) < 0.75 ? K.muschio : K.masso), 0.08));

function flowerbed(g: Grid, cx: number, cz: number, r: number): void {
  for (let z = Math.floor(cz - r); z <= cz + r; z++)
    for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const y = g.top(x, z);
      if (y === null || Math.hypot(x - cx, z - cz) > r || g.get(x, y, z) !== K.erba) continue;
      g.set(x, y, z, K.erbaScura);
      if (hash3(x, y, z, 61) < 0.55) g.fill(x, y + 1, z, K.fiore);
    }
}

// ------------------------------------------------------------------ luci

export interface Lamp {
  x: number;
  y: number;
  z: number;
  power: number;
}

/** Lanterna di pietra: la fiamma sta fra il cappello e il piede. */
function stoneLantern(g: Grid, x: number, y: number, z: number, lamps: Lamp[]): void {
  g.box(x - 1, y, z - 1, x + 1, y, z + 1, K.pietraChiara);
  g.box(x, y + 1, z, x, y + 2, z, K.pietraChiara);
  g.box(x - 1, y + 3, z - 1, x + 1, y + 4, z + 1, K.pietraChiara);
  for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) g.set(x + dx, y + 4, z + dz, K.lanterna);
  g.box(x - 2, y + 5, z - 2, x + 2, y + 5, z + 2, K.pietraChiara);
  g.box(x - 1, y + 6, z - 1, x + 1, y + 6, z + 1, K.pietraChiara);
  g.set(x, y + 7, z, K.pietraChiara);
  lamps.push({ x: x + 0.5, y: y + 4.5, z: z + 0.5, power: 1 });
}

// ------------------------------------------------------------------ pagoda

const LIFT = 3;
export function pagodaTier(g: Grid, index: number, lamps: Lamp[]): void {
  const { x: cx, z: cz } = AXIS;
  const { wall, height, roof } = TIERS[index]!;
  const next = TIERS[index + 1];
  const y0 = FLOORS[index]!;
  const beamY = y0 + height - 1;
  for (let y = y0; y <= beamY; y++)
    for (let dz = -wall; dz <= wall; dz++)
      for (let dx = -wall; dx <= wall; dx++) {
        const ex = Math.abs(dx) === wall;
        const ez = Math.abs(dz) === wall;
        const a = ex ? dz : dx;
        let kind = K.legnoRosso;
        if (!ex && !ez) kind = K.legnoScuro;
        else if (ex && ez) kind = K.legnoRosso;
        else if (y === beamY) kind = a % 3 === 0 ? K.oro : K.legnoScuro;
        else if (y === y0) kind = K.legnoScuro;
        else if (Math.abs(a) < wall - 1 && !(y === y0 + 3 && height > 4) && a % 2 === 0) kind = K.grata;
        g.set(cx + dx, y, cz + dz, kind);
      }
  // Mensole sotto la gronda.
  for (let dz = -(wall + 2); dz <= wall + 2; dz++)
    for (let dx = -(wall + 2); dx <= wall + 2; dx++) {
      const c = Math.max(Math.abs(dx), Math.abs(dz));
      const isOdd = ((Math.abs(dx) >= Math.abs(dz) ? dz : dx) & 1) === 1;
      if (c <= wall) g.set(cx + dx, beamY + 1, cz + dz, K.legnoScuro);
      else if (c === wall + 1) g.set(cx + dx, beamY + 1, cz + dz, isOdd ? K.legnoScuro : K.legnoRosso);
      else if (!isOdd) g.set(cx + dx, beamY + 1, cz + dz, K.grata);
    }
  // Tetto a tegole con gli angoli che si alzano.
  const eave = beamY + 2;
  const inner = next ? next.wall : -1;
  for (let dz = -roof; dz <= roof; dz++)
    for (let dx = -roof; dx <= roof; dx++) {
      const adx = Math.abs(dx);
      const adz = Math.abs(dz);
      const c = Math.max(adx, adz);
      if (c <= inner) continue;
      const m = Math.min(adx, adz);
      const lift = m > roof - 4 ? Math.round(((m - (roof - 4)) / 4) ** 2 * LIFT) : 0;
      const top = eave + Math.floor((roof - c) * SLOPE) + lift;
      const bottom = eave + lift;
      for (let y = bottom; y <= top; y++) {
        const isRidge = c === roof || ((adx >= adz ? dz : dx) & 1) === 1;
        g.set(cx + dx, y, cz + dz, y === top ? (isRidge ? K.tegolaTurcheseOmbra : K.tegolaTurchese) : y === bottom && c !== roof ? K.legnoScuro : K.tegolaTurcheseOmbra);
      }
      if (adx === adz && c > inner + 1 && c < roof) g.set(cx + dx, top + 1, cz + dz, K.tegolaTurcheseOmbra);
      if (adx !== roof || adz !== roof) continue;
      const sx = Math.sign(dx);
      const sz = Math.sign(dz);
      g.set(cx + dx, top + 1, cz + dz, K.oro);
      g.set(cx + dx + sx, top + 1, cz + dz + sz, K.oro);
      g.set(cx + dx + sx, top + 2, cz + dz + sz, K.oro);
      g.set(cx + dx, bottom - 1, cz + dz, K.legnoScuro);
      g.set(cx + dx, bottom - 2, cz + dz, K.lanterna);
      if (index % 2 === 0) lamps.push({ x: cx + dx + 0.5, y: bottom - 1.5, z: cz + dz + 0.5, power: 0.55 });
    }
  // Lanterne di carta appese alla gronda più bassa.
  if (index === 0) {
    const p = roof - 1;
    for (const a of [-6, 0, 6])
      for (const [dx, dz] of [[a, p], [a, -p], [p, a], [-p, a]] as const) {
        g.set(cx + dx, eave - 1, cz + dz, K.legnoScuro);
        g.set(cx + dx, eave - 2, cz + dz, K.lanternaRossa);
        g.set(cx + dx, eave - 3, cz + dz, K.lanternaRossa);
        lamps.push({ x: cx + dx + 0.5, y: eave - 2, z: cz + dz + 0.5, power: 0.7 });
      }
  }
  if (!next) return;
  // Il solaio, con sopra ciò che il piano racconta: si scopre quando quello più in alto si solleva.
  const floor = FLOORS[index + 1]! - 1;
  g.box(cx - next.wall, eave, cz - next.wall, cx + next.wall, floor, cz + next.wall, K.legnoScuro);
  for (let dz = -next.wall; dz <= next.wall; dz++) for (let dx = -next.wall; dx <= next.wall; dx++) g.set(cx + dx, floor, cz + dz, (dx + dz) & 1 ? K.legnoChiaro : K.cartaRiso);
  for (let dz = -(next.wall + 1); dz <= next.wall + 1; dz++)
    for (let dx = -(next.wall + 1); dx <= next.wall + 1; dx++)
      if (Math.max(Math.abs(dx), Math.abs(dz)) === next.wall + 1 && !((Math.abs(dx) >= Math.abs(dz) ? dz : dx) & 1)) g.set(cx + dx, floor + 1, cz + dz, K.laccaRossa);
  ROOMS[index]!(g, cx, floor + 1, cz);
}

/** Cosa c'è su ogni solaio: tutti i cubi, le quattro stagioni, le quattro ore, le sei inquadrature. */
const ROOMS: readonly ((g: Grid, x: number, y: number, z: number) => void)[] = [
  (g, x, y, z) => KIND_NAMES.forEach((name, i) => g.set(x - 4 + (i % 9), y, z - 3 + Math.floor(i / 9), plain(tonesOf(name, 0)[0]!))),
  (g, x, y, z) =>
    [[-2, -2], [2, -2], [-2, 2], [2, 2]].forEach(([dx, dz], season) => {
      const crown = plain(season === 3 ? 'ffffff' : tonesOf('ciliegioRosa', season)[0]!);
      g.set(x + dx!, y, z + dz!, K.tronco);
      g.box(x + dx! - 1, y + 1, z + dz! - 1, x + dx! + 1, y + 1, z + dz! + 1, crown);
      g.set(x + dx!, y + 2, z + dz!, crown);
    }),
  (g, x, y, z) =>
    [[-3, -3, 'f7b89c'], [2, -3, 'ffd45a'], [-3, 2, 'ff7a3c'], [2, 2, '2c3f78']].forEach(([dx, dz, hex]) =>
      g.box(x + Number(dx), y, z + Number(dz), x + Number(dx) + 1, y + 1, z + Number(dz) + 1, plain(String(hex))),
    ),
  (g, x, y, z) => ['86cf5f', '2ea296', 'e0432b', '4fb3d6', 'e7e4db', 'ffffff'].forEach((hex, i) => g.set(x - 2 + (i % 3) * 2, y, z - 1 + Math.floor(i / 3) * 2, plain(hex))),
];

export function spire(g: Grid, lamps: Lamp[]): void {
  const { x, z } = AXIS;
  let y = FLOORS[TIERS.length]!;
  g.box(x - 1, y, z - 1, x + 1, y + 1, z + 1, K.legnoScuro);
  g.box(x - 1, y + 2, z - 1, x + 1, y + 2, z + 1, K.oro);
  y += 3;
  for (let i = 0; i < RINGS; i++, y += 2) {
    g.box(x - 1, y, z - 1, x + 1, y, z + 1, K.oro);
    g.set(x, y + 1, z, K.oro);
  }
  for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1], [0, 0]] as const) g.set(x + dx, y + 1, z + dz, K.oro);
  g.set(x, y, z, K.oro);
  g.set(x, y + 2, z, K.oro);
  g.set(x, y + 3, z, K.lanterna);
  g.set(x, y + 4, z, K.oro);
  lamps.push({ x: x + 0.5, y: y + 3.5, z: z + 0.5, power: 0.6 });
}

// ------------------------------------------------------------------ isola

const RIM = { x: 33, z: 30 };

/** 0 al centro, 1 sul bordo dell'isola. */
function rim(x: number, z: number): number {
  const a = Math.atan2(z, x);
  const wobble = (fbm2(Math.cos(a) * 2.1 + 3.3, Math.sin(a) * 2.1 + 7.7, 3, 11) - 0.5) * 0.24 + (fbm2(x * 0.1, z * 0.1, 2, 5) - 0.5) * 0.08;
  const d = Math.hypot(x / RIM.x, z / RIM.z) + wobble;
  return Math.abs(x + 3) <= 6 && z > 14 && z <= 30 ? Math.min(d, 0.9) : d;
}

const PEAKS = [
  [-20, -15, 25, 13],
  [-9, -23, 17, 8],
  [-28, -6, 11, 8],
] as const;
export const LAYERS = [K.rocciaGrigia, K.rocciaCalda, K.rocciaGrigia, K.terra, K.rocciaScura];

export function buildIsland(lamps: Lamp[]): { grid: Grid; spill: [number, number, number] } {
  const g = new Grid(-40, -26, -36, 80, 72, 74);
  const inside = (x: number, z: number): boolean => rim(x, z) <= 1;

  // ---- terreno a strati, con le radici che pendono
  for (let z = -35; z <= 36; z++)
    for (let x = -39; x <= 39; x++) {
      const d = rim(x, z);
      if (d > 1) continue;
      let h = d > 0.95 ? GROUND - 1 : GROUND;
      if (z > 21 && Math.abs(x - TORII.x) <= 7) {
        const step = GROUND - Math.floor((z - 21) / 2);
        h = Math.abs(x - TORII.x) <= 3 ? step : Math.min(h, Math.round(lerp(step, GROUND, (Math.abs(x - TORII.x) - 3) / 4)));
      }
      const depth = 4 + (1 - Math.min(1, d)) ** 0.8 * 19 * (0.7 + 0.6 * fbm2(x * 0.11 + 20, z * 0.11, 3, 21));
      const bottom = Math.max(-16, Math.round(h - depth));
      for (let y = bottom; y <= h; y++) {
        const under = h - y;
        const band = Math.floor((y + noise2(x * 0.16, z * 0.16, 8) * 5) / 3);
        g.set(x, y, z, under === 0 ? K.erba : under <= 1 ? K.terriccio : under <= 3 ? K.terra : hash3(x, y, z, 9) < 0.07 ? K.rocciaScura : LAYERS[((band % 5) + 5) % 5]!);
      }
      if (hash3(x, 5, z, 91) > (d > 0.8 ? 0.15 : 0.03)) continue;
      const isRoot = hash3(x, 7, z, 93) < 0.2;
      const length = 2 + hash3(x, 6, z, 92) * (hash3(x, 9, z, 96) < 0.2 ? 11 : 6);
      for (let i = 1; i <= length; i++) if (bottom - i >= -19) g.fill(x, bottom - i, z, isRoot ? K.tronco : K.rampicante);
    }

  // ---- montagna con il salto d'acqua
  const peak = (x: number, z: number): number => {
    let h = 0;
    for (const [px, pz, ph, pr] of PEAKS) {
      const t = Math.hypot(x - px, z - pz) / pr;
      if (t < 1) h = Math.max(h, ph * (1 - t * t) * (1 - 0.35 * t));
    }
    if (h > 0) h += (fbm2(x * 0.2, z * 0.2, 3, 40) - 0.5) * 8 * Math.min(1, h / 8);
    if (x >= FALL.x0 - 3 && x <= FALL.x1 + 3) {
      if (z > FALL.z - 1) return 0;
      if (z >= FALL.z - 9) h = Math.max(h, FALL.y - 3 - Math.max(0, 2 - Math.min(x - FALL.x0 + 3, FALL.x1 + 3 - x)) * 3);
    }
    return Math.floor(h);
  };
  for (let z = -35; z <= 8; z++)
    for (let x = -39; x <= 2; x++) {
      const h = inside(x, z) ? peak(x, z) : 0;
      if (h < 2) continue;
      for (let y = 1; y <= h; y++) {
        const band = Math.floor((y + noise2(x * 0.2, z * 0.2, 12) * 4) / 3);
        g.set(x, GROUND + y, z, hash3(x, y, z, 13) < 0.1 ? K.rocciaGrigia : band % 3 === 0 ? K.rocciaScura : K.rocciaMonte);
      }
      const drop = h - Math.min(peak(x + 1, z), peak(x - 1, z), peak(x, z + 1), peak(x, z - 1));
      if (drop <= 2 || hash3(x, h, z, 14) < 0.4) g.set(x, GROUND + h, z, hash3(x, h, z, 15) < 0.7 ? K.muschio : K.erbaScura);
    }

  // ---- laghetto, cascata, ruscello fino al bordo
  const water = (x: number, z: number): void => {
    if (!inside(x, z)) return;
    for (let y = GROUND; y <= GROUND + 2; y++) g.set(x, y, z, 0);
    g.set(x, GROUND - 1, z, K.acqua);
    g.set(x, GROUND - 2, z, K.rocciaCalda);
  };
  for (let z = -5; z <= 9; z++)
    for (let x = -29; x <= -11; x++) if (((x + 20) / 6.5) ** 2 + ((z - 2) / 5.5) ** 2 + (fbm2(x * 0.3, z * 0.3, 2, 61) - 0.5) * 0.5 < 1 || (x >= FALL.x0 - 1 && x <= FALL.x1 + 1 && z < 0 && z > FALL.z)) water(x, z);
  let [sx, sz] = [-21, 6];
  const flow = [-0.42, 0.91] as const;
  while (inside(Math.round(sx), Math.round(sz))) {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (Math.abs(dx) + Math.abs(dz) < 2) water(Math.round(sx) + dx, Math.round(sz) + dz);
    sx += flow[0] * 0.5;
    sz += flow[1] * 0.5;
  }
  const spill: [number, number, number] = [sx + flow[0], GROUND - 0.6, sz + flow[1]];
  for (let x = FALL.x0; x <= FALL.x1; x++) {
    for (let z = FALL.z - 8; z < FALL.z; z++) {
      for (let y = FALL.y + 1; y <= FALL.y + 12; y++) g.set(x, y, z, 0);
      g.set(x, FALL.y, z, K.acqua);
    }
    for (let y = GROUND - 1; y <= FALL.y; y++) g.set(x, y, FALL.z, K.saltoAcqua);
  }
  // Rive di sassi e ninfee.
  for (let z = -7; z <= 10; z++)
    for (let x = -31; x <= -10; x++) {
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => g.get(x + dx!, GROUND - 1, z + dz!) === K.acqua);
      if (g.get(x, GROUND, z) === K.erba && near && hash3(x, 3, z, 63) < 0.4) g.set(x, GROUND, z, K.masso);
      if (g.get(x, GROUND - 1, z) === K.acqua && z > 0 && hash3(x, 2, z, 64) < 0.07) g.set(x, GROUND, z, K.ninfea);
    }

  // ---- sentieri
  const path = (points: readonly (readonly [number, number])[], w: number): void => {
    for (let s = 0; s < points.length - 1; s++) {
      const [ax, az] = points[s]!;
      const [bx, bz] = points[s + 1]!;
      const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.4);
      for (let i = 0; i <= steps; i++)
        for (let dz = -3; dz <= 3; dz++)
          for (let dx = -3; dx <= 3; dx++) {
            const px = lerp(ax, bx, i / steps);
            const pz = lerp(az, bz, i / steps);
            const x = Math.round(px + dx);
            const z = Math.round(pz + dz);
            const d = Math.hypot(x - px, z - pz);
            if (d > w || g.get(x, GROUND, z) === 0 || g.get(x, GROUND + 1, z) !== 0) continue;
            const isEdge = d > w - 0.8;
            if (isEdge && g.get(x, GROUND, z) !== K.erba) continue;
            g.set(x, GROUND, z, isEdge ? (hash3(x, 3, z, 71) < 0.55 ? K.cordolo : K.erbaScura) : K.lastra);
          }
    }
  };
  path([[TORII.x, 20], [TORII.x, 14], [1, 10], [AXIS.x, 8]], 2.6);
  path([[-3, 14], [-11, 13], [-18, 12], [-26, 9]], 1.7);
  path([[1, 11], [9, 12], [14, 9], [20, 4]], 1.7);

  // ---- gradini e torii
  for (let z = 21; z <= 31; z++) {
    const step = GROUND - Math.floor((z - 21) / 2);
    for (let x = TORII.x - 3; x <= TORII.x + 3; x++) if (inside(x, z)) g.set(x, step, z, z & 1 ? K.gradino : K.pietraChiara);
    for (const x of [TORII.x - 4, TORII.x + 4]) if (inside(x, z)) g.box(x, step, z, x, step + 1, z, K.cordolo);
  }
  for (const side of [-1, 1]) {
    const x = TORII.x + side * 5 - (side > 0 ? 0 : 1);
    g.box(x, 4, TORII.z, x + 1, 12, TORII.z + 1, K.laccaRossa);
    g.box(x, 4, TORII.z, x + 1, 4, TORII.z + 1, K.neroLacca);
  }
  g.box(TORII.x - 7, 10, TORII.z, TORII.x + 7, 10, TORII.z + 1, K.laccaRossa);
  g.box(TORII.x, 11, TORII.z, TORII.x, 12, TORII.z + 1, K.oro);
  g.box(TORII.x - 8, 13, TORII.z, TORII.x + 8, 14, TORII.z + 1, K.laccaRossa);
  for (let dx = -10; dx <= 10; dx++) g.box(TORII.x + dx, 15, TORII.z - 1, TORII.x + dx, Math.abs(dx) <= 6 ? 15 : Math.abs(dx) <= 8 ? 16 : 17, TORII.z + 2, K.neroLacca);

  // ---- basamento della pagoda
  const { x: cx, z: cz } = AXIS;
  g.box(cx - 11, 4, cz - 11, cx + 11, 5, cz + 11, K.cordolo);
  for (let z = cz - 10; z <= cz + 10; z++) for (let x = cx - 10; x <= cx + 10; x++) g.set(x, 5, z, (x + z) & 1 ? K.lastra : K.gradino);
  g.box(cx - 3, 4, cz + 12, cx + 3, 4, cz + 12, K.gradino);
  stoneLantern(g, cx - 7, 4, cz + 15, lamps);
  stoneLantern(g, cx + 7, 4, cz + 15, lamps);

  // ---- giardino zen: ghiaia pettinata attorno ai sassi
  const zen = { x0: 14, z0: 13, x1: 26, z1: 21 };
  const stones = [[18, 16, 1.7], [23, 18, 1.2]] as const;
  for (let z = zen.z0; z <= zen.z1; z++)
    for (let x = zen.x0; x <= zen.x1; x++) {
      if (!inside(x, z)) continue;
      for (let y = GROUND; y <= GROUND + 3; y++) g.set(x, y, z, 0);
      if (x === zen.x0 || x === zen.x1 || z === zen.z0 || z === zen.z1) {
        g.set(x, GROUND, z, K.cordolo);
        g.set(x, GROUND + 1, z, (x + z) % 4 === 0 ? K.pietraChiara : K.lastra);
        continue;
      }
      const d = Math.min(...stones.map(([a, b, r]) => Math.hypot(x - a, z - b) - r));
      g.set(x, GROUND, z, d < 0.7 ? K.muschio : (d < 3.4 ? Math.floor(d) : z) % 2 === 0 ? K.solcoGhiaia : K.ghiaia);
    }
  for (const [x, z, r] of stones) boulder(g, x, z, r);

  // ---- padiglione con il tetto blu e i bordi d'oro
  const hut = { x: 24, z: 0 };
  g.box(hut.x - 4, 3, hut.z - 4, hut.x + 4, 4, hut.z + 4, K.pietraChiara);
  g.box(hut.x - 3, 5, hut.z - 3, hut.x + 3, 5, hut.z + 3, K.legnoChiaro);
  for (const dx of [-3, 3]) for (const dz of [-3, 3]) g.box(hut.x + dx, 6, hut.z + dz, hut.x + dx, 9, hut.z + dz, K.laccaRossa);
  for (let dz = -5; dz <= 5; dz++)
    for (let dx = -5; dx <= 5; dx++) {
      const c = Math.max(Math.abs(dx), Math.abs(dz));
      const m = Math.min(Math.abs(dx), Math.abs(dz));
      const lift = m > 2 ? Math.round(((m - 2) / 3) ** 2 * 2) : 0;
      const top = 10 + Math.floor((5 - c) * 0.62) + lift;
      for (let y = 10 + lift; y <= top; y++) g.set(hut.x + dx, y, hut.z + dz, c === 5 || m === c ? K.oro : K.tegolaBlu);
    }
  g.box(hut.x, 14, hut.z, hut.x, 15, hut.z, K.oro);
  g.set(hut.x, 8, hut.z, K.lanterna);
  g.set(hut.x, 9, hut.z, K.lanterna);
  lamps.push({ x: hut.x + 0.5, y: 8, z: hut.z + 0.5, power: 1 });

  // ---- ponte rosso sul ruscello
  for (let x = -27; x <= -20; x++) {
    const y = GROUND + Math.round(Math.sin(((x + 27) / 7) * Math.PI) * 1.8);
    for (let z = 10; z <= 12; z++) g.set(x, y, z, (x + 27) % 3 === 0 ? K.legnoScuro : K.legnoChiaro);
    for (const z of [9, 13]) g.box(x, y, z, x, y + 1, z, K.laccaRossa);
  }

  // ---- palo delle carpe
  g.box(POLE.x - 1, 4, POLE.z - 1, POLE.x + 1, 4, POLE.z + 1, K.cordolo);
  g.box(POLE.x, 5, POLE.z, POLE.x, POLE.top, POLE.z, K.legnoChiaro);
  g.set(POLE.x, POLE.top + 1, POLE.z, K.oro);

  // ---- piante che non cambiano comando: pini, bambù, cespugli, fiori
  for (const [x, z, s] of [[-29, 5, 0.7], [22, -17, 0.9], [-30, -12, 0.6]] as const) if (inside(x, z)) onGround(g, x, z, (y) => pineTree(g, x, y, z, s, 300 + x));
  for (const [x, z, h] of [[17, -21, 14], [19, -23, 12], [14, -23, 16], [12, -25, 11]] as const) if (inside(x, z)) onGround(g, x, z, (y) => bamboo(g, x, y, z, h));
  onGround(g, 27, -9, (y) => mapleTree(g, 27, y, -9, 0.62, 2026));
  for (const [x, z, r] of [[-12, 8, 1.6], [9, 15, 1.7], [-9, 21, 1.4], [4, 21, 1.5], [18, 10, 1.3], [-14, -4, 1.6], [30, 6, 1.4], [-24, 15, 1.4]] as const) bush(g, x, z, r);
  for (const [x, z, r] of [[-8, 16, 2.4], [6, 18, 2.2], [27, 11, 2], [-15, 20, 2]] as const) flowerbed(g, x, z, r);
  for (const [x, z, r] of [[10, 22, 1.4], [-29, 14, 1.3], [18, -13, 1.5]] as const) if (inside(x, z)) boulder(g, x, z, r);
  return { grid: g, spill };
}

export function buildCherries(island: Grid): Grid {
  const g = new Grid(-42, 0, -36, 84, 56, 74);
  CHERRIES.forEach(({ x, z, size }, i) => {
    const y = island.top(x, z);
    if (y !== null) cherryTree(g, x, y + 1, z, size, 1000 + i * 37, 0.58, 0.22);
  });
  // Dove una chioma entra in un'altra cosa vince l'altra cosa: due facce nello stesso posto sfarfallano.
  g.each((x, y, z) => {
    if (island.get(x, y, z) !== 0) g.set(x, y, z, 0);
  });
  return g;
}
