import { type Grid, LAWN, type Pick } from './grid';
import { K, OPAQUE } from './kinds';
import { clamp, hash3, lerp, randomFrom, TAU } from './noise';

/** Alberi, cespugli, sassi e fiori. Le chiome sono cuscini di cubi doppi con qualche cubo fine che sporge: fitte da lontano, vere da vicino. */

/** Di che colore è un cubo della chioma: `up` va da -1 (sotto) a 1 (sopra). */
type Bloom = (x: number, y: number, z: number, up: number) => number;

const NEIGHBOURS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

/** Un cuscino di foglie: il bordo è mosso a blocchi di due, così le facce restano grandi e il profilo no. */
function pad(g: Grid, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, bloom: Bloom, seed: number, rough = 0.42): void {
  for (let y = Math.floor(cy - ry * 1.2); y <= cy + ry * 1.2; y++)
    for (let z = Math.floor(cz - rz * 1.2); z <= cz + rz * 1.2; z++)
      for (let x = Math.floor(cx - rx * 1.2); x <= cx + rx * 1.2; x++) {
        const d = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 + ((z + 0.5 - cz) / rz) ** 2;
        if (d + (hash3(x >> 1, y >> 1, z >> 1, seed) - 0.5) * rough > 1) continue;
        g.fill(x, y, z, bloom(x, y, z, clamp((y + 0.5 - cy) / ry, -1, 1)));
      }
}

/** I cubi fini che sporgono dalle chiome, e qualche filo che pende sotto. */
function fringe(
  g: Grid, cx: number, cy: number, cz: number, reach: number,
  isLeaf: (kind: number) => boolean, bloom: Bloom, seed: number, density: number, strands: number,
): void {
  const found: number[] = [];
  for (let y = Math.floor(cy - reach); y <= cy + reach; y++)
    for (let z = Math.floor(cz - reach); z <= cz + reach; z++)
      for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
        if (g.get(x, y, z) !== 0) continue;
        const r = hash3(x, y, z, seed + 5);
        const hangs = strands > 0 && isLeaf(g.get(x, y + 1, z)) && r < strands;
        if (!hangs && r > density) continue;
        if (hangs || NEIGHBOURS.some(([dx, dy, dz]) => isLeaf(g.get(x + dx, y + dy, z + dz)))) found.push(x, y, z, hangs ? 1 + Math.floor((r / strands) * 5) : 1);
      }
  for (let i = 0; i < found.length; i += 4) {
    const [x, y, z, length] = found.slice(i, i + 4) as [number, number, number, number];
    for (let down = 0; down < length; down++) g.fill(x, y - down, z, bloom(x, y - down, z, length > 1 ? -1 : 0.4));
  }
}

/** Rosa scuro sotto e dentro, quasi bianco in cima, dove batte il sole. */
const blossom = (seed: number): Bloom => (x, y, z, up) => {
  const h = hash3(x, y, z, seed) + up * 0.34;
  return h < 0.2 ? K.ciliegioIntenso : h < 0.86 ? K.ciliegioRosa : K.ciliegioChiaro;
};
const isBlossom = (kind: number): boolean => kind === K.ciliegioRosa || kind === K.ciliegioIntenso || kind === K.ciliegioChiaro;

/** Tronco storto a tratti: restituisce il punto dove si apre la chioma. */
function trunk(g: Grid, x: number, y0: number, z: number, height: number, r0: number, r1: number, random: () => number): [number, number, number] {
  let [px, py, pz] = [x, y0 - 1, z];
  const lean = random() * TAU;
  const parts = 4;
  for (let i = 1; i <= parts; i++) {
    const t = i / parts;
    const bend = Math.sin(t * 3.4 + random()) * height * 0.13;
    const [nx, ny, nz] = [x + Math.cos(lean) * bend + (random() - 0.5) * r0, y0 + height * t, z + Math.sin(lean) * bend + (random() - 0.5) * r0];
    g.line([px, py, pz], [nx, ny, nz], K.tronco, lerp(r0, r1, (i - 1) / parts), lerp(r0, r1, t));
    [px, py, pz] = [nx, ny, nz];
  }
  for (let i = 0; i < 5; i++) {
    const a = lean + (i / 5) * TAU + random() * 0.5;
    g.line([x, y0 + r0, z], [x + Math.cos(a) * r0 * 2.4, y0 - 0.6, z + Math.sin(a) * r0 * 2.4], K.tronco, r0 * 0.55, 0.6);
  }
  return [px, py, pz];
}

export interface Tree {
  x: number;
  y: number;
  z: number;
  /** Mezza larghezza della chioma. */
  reach: number;
}

export function cherryTree(g: Grid, x: number, y0: number, z: number, s: number, seed: number): Tree {
  const random = randomFrom(seed);
  const height = 9 + 12 * s;
  const [tx, ty, tz] = trunk(g, x, y0, z, height, 2.6 * s, 1.5 * s, random);
  const bloom = blossom(seed);
  // Due palchi di rami: quello basso si allarga, quello alto si raccoglie. In mezzo passa la luce.
  for (const [tier, [limbs, near, far, lift, size]] of ([[6, 9, 14, 0, 5.6], [4, 5, 8, 8, 5]] as const).entries()) {
    const first = random() * TAU;
    for (let b = 0; b < limbs; b++) {
      const a = first + (b / limbs) * TAU + (random() - 0.5) * 0.6;
      const length = (near + random() * (far - near)) * s;
      const rise = (lift + random() * 5 - 1) * s;
      const mid = [tx + Math.cos(a) * length * 0.5, ty + rise * 0.4 - 1, tz + Math.sin(a) * length * 0.5];
      const end = [tx + Math.cos(a) * length, ty + rise, tz + Math.sin(a) * length];
      g.line([tx, ty - 2, tz], mid, K.tronco, 1.2 * s, 0.85 * s);
      g.line(mid, end, K.tronco, 0.85 * s, 0.55);
      const r = (size + random() * 1.8) * s;
      pad(g, end[0]!, end[1]! + r * 0.3, end[2]!, r * 1.15, r * 0.6, r * 1.15, bloom, seed + b + tier * 40);
      if (tier === 1 || b % 2 === 1) continue;
      // Un cuscino più basso e più fuori, attaccato a un rametto.
      const [ox, oy, oz] = [end[0]! + Math.cos(a + 0.5) * r * 1.15, end[1]! - r * 0.5, end[2]! + Math.sin(a + 0.5) * r * 1.15];
      g.line(end, [ox, oy, oz], K.tronco);
      pad(g, ox, oy, oz, r * 0.7, r * 0.42, r * 0.7, bloom, seed + b + 20);
    }
  }
  const r = (6.4 + random() * 1.2) * s;
  g.line([tx, ty, tz], [tx, ty + 10 * s, tz], K.tronco, 1.1 * s, 0.6);
  pad(g, tx, ty + 12 * s, tz, r * 1.15, r * 0.66, r * 1.15, bloom, seed + 9);
  const reach = 20 * s;
  fringe(g, tx, ty + 5 * s, tz, reach, isBlossom, bloom, seed, 0.035, 0.045);
  return { x: tx, y: ty + 4 * s, z: tz, reach };
}

/** Un pino da giardino: tronco a serpentina e cuscini piatti, potati uno per uno. */
export function pineTree(g: Grid, x: number, y0: number, z: number, s: number, seed: number): void {
  const random = randomFrom(seed);
  const height = (15 + random() * 6) * s;
  const spots: [number, number, number][] = [];
  let last: [number, number, number] = [x, y0 - 1, z];
  const steps = 7;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const next: [number, number, number] = [x + Math.sin(t * 4.6 + seed) * 3.2 * s * t ** 0.5, y0 + height * t, z + Math.cos(t * 3.9 + seed) * 2.6 * s * t ** 0.5];
    g.line(last, next, K.tronco, lerp(1.9, 0.8, t - 1 / steps) * s, lerp(1.9, 0.8, t) * s);
    spots.push(next);
    last = next;
  }
  const needle: Bloom = () => K.pino;
  const turn = random() * TAU;
  [2, 3, 4, 5].forEach((at, i) => {
    const [bx, by, bz] = spots[at]!;
    const a = turn + i * 2.4;
    const length = lerp(8.4, 4.4, i / 3) * s;
    const [ex, ez] = [bx + Math.cos(a) * length, bz + Math.sin(a) * length];
    g.line([bx, by, bz], [ex, by + 1.5, ez], K.tronco, 0.8 * s, 0.5);
    pad(g, ex, by + 2.8, ez, (5.4 - i * 0.5) * s, 2.1 * s, (4.9 - i * 0.5) * s, needle, seed + i, 0.3);
    if (i < 2) pad(g, ex + Math.cos(a + 1.1) * 5 * s, by + 1, ez + Math.sin(a + 1.1) * 5 * s, 3.4 * s, 1.6 * s, 3.2 * s, needle, seed + i + 7, 0.3);
  });
  pad(g, last[0], last[1] + 1.4, last[2], 5.4 * s, 2.7 * s, 5 * s, needle, seed + 13, 0.3);
}

export function mapleTree(g: Grid, x: number, y0: number, z: number, s: number, seed: number): void {
  const random = randomFrom(seed);
  const [tx, ty, tz] = trunk(g, x, y0, z, 9 + 5 * s, 1.8 * s, 1 * s, random);
  const leaf: Bloom = () => K.acero;
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * TAU + random();
    const length = (5 + random() * 3) * s;
    const end = [tx + Math.cos(a) * length, ty + (random() * 5 - 1) * s, tz + Math.sin(a) * length];
    g.line([tx, ty - 1, tz], end, K.tronco, 0.8, 0.5);
    pad(g, end[0]!, end[1]! + 1.4, end[2]!, 5.4 * s, 2.7 * s, 5.4 * s, leaf, seed + b, 0.5);
  }
  pad(g, tx, ty + 6 * s, tz, 6.4 * s, 3.8 * s, 6.4 * s, leaf, seed + 8, 0.5);
  fringe(g, tx, ty + 3 * s, tz, 13 * s, (kind) => kind === K.acero, leaf, seed, 0.04, 0.02);
}

export function bamboo(g: Grid, x: number, y0: number, z: number, height: number): void {
  const [lx, lz] = [(hash3(x, 1, z, 34) - 0.5) * 5, (hash3(x, 2, z, 34) - 0.5) * 5];
  for (let i = 0; i < height; i++) {
    const t = (i / height) ** 2;
    const [cx, cz] = [Math.round(x + lx * t), Math.round(z + lz * t)];
    g.fill(cx, y0 + i, cz, i % 6 === 5 ? K.fogliaBambu : K.cannaBambu);
    if (i < height * 0.42) continue;
    for (let n = 0; n < 5; n++) {
      if (hash3(x + n, i, z, 33) > (i > height - 7 ? 0.62 : 0.34)) continue;
      const a = hash3(x, i, z + n, 35) * TAU;
      const reach = 1 + hash3(x, i + n, z, 36) * 3.4;
      g.line([cx + 0.5, y0 + i, cz + 0.5], [cx + 0.5 + Math.cos(a) * reach, y0 + i - 1.4, cz + 0.5 + Math.sin(a) * reach], K.fogliaBambu);
    }
  }
}

/** Mette qualcosa sopra il terreno, se lì c'è. */
export function onGround(g: Grid, x: number, z: number, put: (y: number) => void): void {
  const y = g.top(x, z);
  if (y !== null) put(y + 1);
}

export const bush = (g: Grid, x: number, z: number, r: number, kind: number = K.cespuglio): void =>
  onGround(g, x, z, (y) => pad(g, x + 0.5, y + r * 0.25, z + 0.5, r, r * 0.74, r, () => kind, 81 + x, 0.36));

/** Un masso con il muschio sul dorso. */
export const boulder = (g: Grid, x: number, z: number, r: number, tall = 0.8, y0?: number): void => {
  const put = (y: number): void => {
    const peak = y - 1 + r * tall;
    const skin: Pick = (a, b, c) =>
      b >= peak - 1.6 && hash3(a >> 1, b, c >> 1, 62) < 0.72 ? K.muschio : hash3(a >> 1, b >> 1, c >> 1, 63) < 0.35 ? K.rocciaGrigia : K.masso;
    for (let b = y - 2; b <= peak + 1; b++)
      for (let c = Math.floor(z - r * 1.3); c <= z + r * 1.3; c++)
        for (let a = Math.floor(x - r * 1.3); a <= x + r * 1.3; a++) {
          const d = ((a + 0.5 - x) / (r * 1.12)) ** 2 + ((b + 0.5 - y + 1) / (r * tall)) ** 2 + ((c + 0.5 - z) / r) ** 2;
          if (d + (hash3(a >> 1, b >> 1, c >> 1, 64 + x) - 0.5) * 0.36 <= 1) g.fill(a, b, c, skin(a, b, c));
        }
  };
  if (y0 === undefined) onGround(g, x, z, put);
  else put(y0);
};

export function flowerbed(g: Grid, cx: number, cz: number, r: number): void {
  for (let z = Math.floor(cz - r); z <= cz + r; z++)
    for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const y = g.top(x, z);
      if (y === null || Math.hypot(x - cx, z - cz) > r || g.get(x, y, z) !== K.erba) continue;
      g.set(x, y, z, K.erbaScura);
      const h = hash3(x, y, z, 61);
      if (h > 0.34) continue;
      const stem = h < 0.12 ? 2 : 1;
      for (let i = 1; i < stem; i++) g.fill(x, y + i, z, K.erbaScura);
      g.fill(x, y + stem, z, K.fiore);
    }
}

/** Ciuffi d'erba e qualche fiore sparso, dove il prato è libero. */
export function meadow(g: Grid, isFree: (x: number, z: number) => boolean): void {
  for (let z = g.oz; z < g.oz + g.sz; z++)
    for (let x = g.ox; x < g.ox + g.sx; x++) {
      const h = hash3(x, 3, z, 141);
      if (h > 0.105 || !isFree(x, z)) continue;
      const y = g.top(x, z);
      if (y === null || y > LAWN + 6 || g.get(x, y, z) !== K.erba) continue;
      const tall = h < 0.018 ? 2 : 1;
      for (let i = 1; i <= tall; i++) g.fill(x, y + i, z, i === tall && h < 0.012 ? K.fiore : K.erbaScura);
    }
}

export const isSolid = (kind: number): boolean => OPAQUE[kind] === 1;
