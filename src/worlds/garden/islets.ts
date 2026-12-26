import { CELL, Grid, MID } from './grid';
import { K } from './kinds';
import { fbm2, hash3, noise2, smooth, TAU } from './noise';
import type { Lamp } from './pagodas';
import { boulder, bush, cherryTree, flowerbed, mapleTree, pineTree, type Tree } from './plants';

/**
 * I quattro isolotti dell'originale: ciliegio, pino, acero e il piccolo santuario. Stanno negli angoli liberi della stessa griglia
 * dell'isola (`at`), così luce e colori sono gli stessi; la scena poi li porta al loro posto nel cielo (`home`, in unità)
 * girandoli di `turn`.
 */
export const ISLETS = [
  { name: 'ciliegio', seed: 8, radius: 19, at: [-58, 98, -52], home: [-3.7, 0.4, -4.4], turn: 0.3 },
  { name: 'pino', seed: 3, radius: 18, at: [58, 98, -52], home: [1.75, 1.15, -5.2], turn: 0 },
  { name: 'acero', seed: 13, radius: 17, at: [58, 98, 51], home: [-3.1, -1.15, -1.9], turn: 0.6 },
  { name: 'santuario', seed: 5, radius: 20, at: [-58, 98, 51], home: [3.2, -0.35, 1.9], turn: -2.17 },
] as const;
export type IsletName = (typeof ISLETS)[number]['name'];

/** Davanti al santuario il prato scende a gradini verso l'isola grande: così dai portali la si vede tutta. */
const stepDown = (k: number): number => Math.max(0, Math.min(7, Math.floor((k - 3) / 2)));

const LAYERS = [K.rocciaGrigia, K.rocciaCalda, K.terra, K.rocciaGrigia, K.rocciaScura];

export function buildIslet({ name, seed, radius, at, home }: (typeof ISLETS)[number], lamps: Lamp[], trees: Tree[]): Grid {
  const [cx, cy, cz] = at;
  const g = new Grid(cx - 24, cy - 34, cz - 24, 47, 79, 47);
  const top = cy - 1;
  for (let k = -23; k < 23; k++)
    for (let i = -23; i < 23; i++) {
      const [x, z] = [cx + i, cz + k];
      const a = Math.atan2(k, i);
      const d = Math.hypot(i + 0.5, k + 0.5) / radius + (fbm2(Math.cos(a) * 1.6 + seed, Math.sin(a) * 1.6, 2, seed) - 0.5) * 0.34;
      if (d > 1) continue;
      const h = top + (d > 0.93 ? -1 : 0) + (name === 'santuario' ? -stepDown(k) : d < 0.55 ? 1 : 0);
      const depth = 4 + (1 - d) ** 0.8 * radius * 1.25 * (0.6 + 0.8 * fbm2(x * 0.09 + seed, z * 0.09, 2, seed + 3)) + 7 * smooth(0.5, 0, d);
      const bottom = Math.max(cy - 31, Math.round(h - depth));
      for (let y = bottom; y <= h; y++) {
        const under = h - y;
        const band = Math.floor((y + noise2(x * 0.12, z * 0.12, seed) * 7) / 5);
        g.set(x, y, z, under === 0 ? K.erba : under <= 2 ? K.terriccio : under <= 4 ? K.terra : LAYERS[((band % 5) + 5) % 5]!);
      }
      const r = hash3(x, 1, z, seed);
      if (d > 0.5 && r < 0.09 * smooth(0.35, 0.7, fbm2(x * 0.14, z * 0.14, 2, seed + 7)) + 0.015)
        for (let n = 1; n <= 2 + hash3(x, 2, z, seed) ** 2.4 * 16; n++) g.fill(x, bottom - n, z, r < 0.03 ? K.tronco : K.rampicante);
      if (d > 0.86 && r > 0.6) for (let n = 1; n <= 2 + r * 4; n++) if (g.get(x, h - n, z) !== 0) g.set(x, h - n, z, K.erbaScura);
    }
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7 + seed;
    g.line(
      [cx + Math.cos(a) * i, cy - 24, cz + Math.sin(a) * i],
      [cx + Math.cos(a) * i * 2.4, cy - 33 + i * 2, cz + Math.sin(a) * i * 2.4],
      i === 2 ? K.cristalloRosa : K.cristallo,
      1.4,
      0.4,
    );
  }
  const own: Lamp[] = [];
  DRESS[name](g, cx, cy, cz, own, trees);
  // Nella griglia l'isolotto è riposto in cima, nel cielo no: senza la sua altezza vera la porta si accenderebbe per ultima, a notte fatta.
  for (const lamp of own) lamps.push({ ...lamp, height: lamp.y - cy + MID + home[1] / CELL });
  return g;
}

/**
 * Una volpe di pietra seduta sul suo zoccolo, che guarda l'isola grande. Si vede da davanti e, più da vicino, di spalle: la dicono la testa
 * larga con le orecchie agli angoli, le cosce, il bavaglino che gira attorno al collo e la coda che si apre verso i portali (`side`).
 */
function fox(g: Grid, x: number, y: number, z: number, side: 1 | -1): void {
  g.box(x - 3, y, z - 5, x + 3, y, z + 2, K.masso);
  g.box(x - 3, y + 1, z - 5, x + 3, y + 1, z + 2, K.pietraChiara);
  const seat = y + 2;
  g.box(x - 2, seat, z - 3, x + 2, seat + 1, z - 1, K.volpe);
  g.box(x - 1, seat, z - 2, x + 1, seat + 2, z, K.volpe);
  g.box(x - 1, seat + 3, z - 1, x + 1, seat + 3, z, K.volpe);
  for (const paw of [x - 1, x + 1]) {
    g.box(paw, seat, z + 1, paw, seat + 2, z + 1, K.volpe);
    g.set(paw, seat, z + 2, K.volpe);
  }
  g.box(x - 1, seat + 4, z - 1, x + 1, seat + 4, z + 1, K.bavaglino);
  g.box(x - 1, seat + 3, z + 1, x + 1, seat + 3, z + 1, K.bavaglino);
  g.set(x, seat + 2, z + 1, K.bavaglino);
  g.box(x - 2, seat + 5, z - 1, x + 2, seat + 6, z, K.volpe);
  g.box(x - 1, seat + 5, z + 1, x + 1, seat + 6, z + 1, K.volpe);
  g.set(x, seat + 5, z + 2, K.volpe);
  g.set(x, seat + 5, z + 3, K.neroLacca);
  for (const cheek of [-1, 1]) {
    g.set(x + cheek, seat + 6, z + 1, K.neroLacca);
    g.set(x + cheek * 2, seat + 7, z, K.bavaglino);
    g.box(x + cheek * 2, seat + 7, z - 1, x + cheek * 2, seat + 8, z - 1, K.volpe);
  }
  // La coda, un gradino alla volta: quanto sale e quanti cubi va in fuori, dalla radice alla punta.
  for (const [up, near, far] of [[0, 0, 0], [1, 0, 1], [2, 1, 2], [3, 2, 3], [4, 2, 3], [5, 3, 3], [6, 3, 3]] as const)
    for (let out = near; out <= far; out++) g.box(x + out * side, seat + up, up === 0 || up === 6 ? z - 4 : z - 5, x + out * side, seat + up, z - 4, K.volpe);
}

type Dress = (g: Grid, x: number, y: number, z: number, lamps: Lamp[], trees: Tree[]) => void;

const DRESS: Record<IsletName, Dress> = {
  /** Un ciliegio e, sotto, la panca rossa con il grande ombrello di carta. */
  ciliegio: (g, x, y, z, _lamps, trees) => {
    trees.push(cherryTree(g, x - 3, y + 1, z - 3, 0.92, 1101));
    g.box(x + 6, y + 1, z + 6, x + 11, y + 1, z + 7, K.legnoScuro);
    g.box(x + 5, y + 2, z + 5, x + 12, y + 2, z + 8, K.tendaRossa);
    g.box(x + 13, y, z + 4, x + 13, y + 12, z + 4, K.legnoChiaro);
    for (let ring = 0; ring < 4; ring++)
      g.disc(x + 13.5, y + 9 + ring, z + 4.5, 6.4 - ring * 1.9, (a, _b, c) =>
        ring === 1 ? K.tendaBianca : Math.floor((Math.atan2(c + 0.5 - z - 4.5, a + 0.5 - x - 13.5) / TAU) * 12 + 12) % 2 === 0 ? K.tendaRossa : K.laccaRossa,
      );
    boulder(g, x + 3, z + 13, 2.2);
    flowerbed(g, x - 11, z + 7, 4);
  },
  /** Un pino vecchio aggrappato a uno spuntone di roccia. */
  pino: (g, x, y, z) => {
    boulder(g, x - 2, z - 2, 6.4, 1.35, y + 1);
    pineTree(g, x - 1, y + 8, z - 2, 1.12, 2202);
    // Tre sassi in equilibrio.
    [2.4, 1.7, 1.1].forEach((r, i) => g.ball(x + 10, y + 1.2 + i * 2.1, z + 7, r, 1.2, r, () => (i === 1 ? K.rocciaCalda : K.pietraChiara)));
    bush(g, x - 11, z + 6, 2.8, K.erbaScura);
    flowerbed(g, x + 2, z + 11, 4);
  },
  /** Un acero con una pozza d'acqua piovana e due gradini. */
  acero: (g, x, y, z, _lamps, trees) => {
    mapleTree(g, x + 1, y + 1, z - 2, 1.12, 2026);
    trees.push({ x: x + 1, y: y + 18, z: z - 2, reach: 13 });
    boulder(g, x - 9, z + 5, 2.8);
    boulder(g, x + 9, z + 6, 1.8);
    bush(g, x - 4, z + 11, 2.4);
    flowerbed(g, x + 6, z + 10, 3.4);
  },
  /** Il santuario: tre torii in fila, due volpi di pietra col bavaglino, la casetta con il tetto d'ardesia. */
  santuario: (g, x, y, z, lamps) => {
    for (let k = -8; k <= 17; k++)
      for (let i = -3; i < 3; i++) if (g.get(x + i, y - 1 - stepDown(k), z + k) !== 0) g.set(x + i, y - 1 - stepDown(k), z + k, k % 2 === 0 ? K.gradino : K.lastra);
    for (const k of [2, 8, 14]) {
      const foot = y - stepDown(k);
      for (const i of [-8, 7]) {
        g.box(x + i, foot, z + k, x + i, foot + 17, z + k, K.laccaRossa);
        g.box(x + i, foot - 2, z + k, x + i, foot + 1, z + k, K.neroLacca);
      }
      g.box(x - 10, foot + 14, z + k, x + 9, foot + 14, z + k, K.laccaRossa);
      g.box(x - 10, foot + 18, z + k, x + 9, foot + 18, z + k, K.laccaRossa);
      g.box(x - 11, foot + 19, z + k, x + 10, foot + 19, z + k, K.neroLacca);
      for (const i of [-12, 11]) g.set(x + i, foot + 20, z + k, K.neroLacca);
    }
    // La casetta: basamento, porta con la grata accesa, tetto spiovente.
    g.box(x - 6, y, z - 16, x + 5, y + 1, z - 6, K.pietraChiara);
    g.box(x - 4, y + 2, z - 14, x + 3, y + 8, z - 8, (a, b, c) =>
      c === z - 8 && a > x - 4 && a < x + 3 && b < y + 8 ? (a === x - 1 || a === x ? K.legnoRosso : K.grata) : K.legnoScuro,
    );
    for (let k = -8; k <= 8; k++) {
      const h = Math.floor((8.5 - Math.abs(k)) * 0.72);
      g.box(x - 7, y + 9, z - 11 + k, x + 6, y + 9 + h, z - 11 + k, (a, b) =>
        b === y + 9 + h ? (a % 3 === 0 ? K.ardesia : K.ardesiaOmbra) : a === x - 7 || a === x + 6 ? K.legnoScuro : K.ardesiaOmbra,
      );
    }
    g.box(x - 8, y + 16, z - 12, x + 7, y + 16, z - 11, K.oro);
    lamps.push({ x, y: y + 5, z: z - 6, power: 0.8, reach: 22 });
    fox(g, x - 12, y, z, 1);
    fox(g, x + 11, y, z, -1);
    boulder(g, x + 14, z + 6, 2.4);
    bush(g, x - 14, z + 6, 2.6, K.erbaScura);
    bush(g, x + 9, z - 13, 2.6);
  },
};
