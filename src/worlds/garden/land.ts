import { Grid, LAWN } from './grid';
import { K } from './kinds';
import { clamp, fbm2, hash3, lerp, noise2, smooth, TAU } from './noise';
import { CENTER, type Lamp } from './pagodas';

/** Il terreno: isola, montagna, acqua, sentieri e tutto il sotto. Coordinate in cubi fini. */

const SOIL = LAWN - 1;
const RIM = { x: 66, z: 60 };
/** Lo spigolo al centro del torii, e il suo primo cubo in profondità. */
export const GATE = { x: -5, z: 37 };
/** Il salto d'acqua: largo otto cubi, in faccia a chi arriva. `z` è il ciglio, `top` l'ultimo strato d'acqua. */
export const FALLS = { x0: -39, x1: -32, z: -9, top: 36 };
export const POND = { x: -36, z: 5, rx: 17, rz: 12.5, level: SOIL - 1 };
/** La ghiaia del giardino zen, estremi compresi, e la terrazza che la regge sul vuoto. */
export const ZEN = { x0: 40, x1: 64, z0: 13, z1: 37 };
export const TERRACE = { x0: 37, x1: 67, z0: 9, z1: 40 };
/** Dove sta la casa da tè. */
export const HOUSE = { x0: 38, x1: 61, z0: -15, z1: 4 };
/** Il gradino della montagna con la pagoda piccola. */
export const LEDGE = { x: -54, z: -26, half: 13, top: 24 };
/** Il pezzo di terra che si sfila da sotto e mostra che cosa c'è dentro. */
export const WEDGE = { x0: 6, x1: 31, y1: 1, z0: 12, z1: 80 };

/** Quanto è spessa la soletta di pietra della terrazza dove sotto non c'è più isola. */
const SLAB = 5;

const within = (x: number, z: number, box: { x0: number; x1: number; z0: number; z1: number }, extra = 0): boolean =>
  x >= box.x0 - extra && x <= box.x1 + extra && z >= box.z0 - extra && z <= box.z1 + extra;

/** 0 al centro, 1 sul bordo dell'isola. */
export function rim(x: number, z: number): number {
  const a = Math.atan2(z, x);
  const wobble = (fbm2(Math.cos(a) * 2.1 + 3.3, Math.sin(a) * 2.1 + 7.7, 3, 11) - 0.5) * 0.24 + (fbm2(x * 0.05, z * 0.05, 2, 5) - 0.5) * 0.08;
  const d = Math.hypot(x / RIM.x, z / RIM.z) + wobble;
  const isHeld =
    within(x, z, TERRACE) ||
    within(x, z, HOUSE, 3) ||
    (Math.abs(x + 0.5 - GATE.x) <= 11 && z > 28 && z <= 62) ||
    (Math.abs(x - LEDGE.x) <= LEDGE.half && Math.abs(z - LEDGE.z) <= LEDGE.half);
  return isHeld ? Math.min(d, 0.9) : d;
}
const inside = (x: number, z: number): boolean => rim(x, z) <= 1;
/** Dove la terrazza sporge sul vuoto. */
const isHung = (x: number, z: number): boolean => within(x, z, TERRACE) && Math.hypot(x / RIM.x, z / RIM.z) > 0.94;

const PEAKS = [
  [-28, -38, 56, 27],
  [-8, -49, 34, 17],
  [-60, -10, 18, 15],
] as const;

/** Quanto sale la montagna sopra il prato. */
function peak(x: number, z: number): number {
  let h = 0;
  for (const [px, pz, ph, pr] of PEAKS) {
    const t = Math.hypot(x - px, z - pz) / pr;
    if (t < 1) h = Math.max(h, ph * (1 - t * t) * (1 - 0.35 * t));
  }
  // Pareti a gradoni: la roccia si spacca in piani, non in dune.
  if (h > 0) h += (fbm2(x * 0.1, z * 0.1, 3, 40) - 0.5) * 20 * Math.min(1, h / 14);
  const shelf = Math.max(Math.abs(x + 0.5 - LEDGE.x), Math.abs(z + 0.5 - LEDGE.z)) - LEDGE.half;
  if (shelf <= 0) h = LEDGE.top - LAWN;
  else if (shelf < 5) h = Math.max(h, LEDGE.top - LAWN - 1 - shelf * 3.4 - hash3(x >> 1, 0, z >> 1, 44) * 3);
  if (x >= FALLS.x0 - 6 && x <= FALLS.x1 + 6) {
    if (z >= FALLS.z) return 0;
    // Il pianoro da cui l'acqua si affaccia, con due spalle di roccia che la stringono.
    const side = Math.min(x - FALLS.x0, FALLS.x1 - x);
    if (z >= FALLS.z - 20)
      h =
        side >= 0
          ? FALLS.top - LAWN - 1
          : Math.max(h, FALLS.top - LAWN + 3 - Math.max(0, -side - 3) * 4 - (hash3(x >> 1, 1, z >> 1, 45) * 3 + (z > FALLS.z - 5 ? 3 : 0)));
  }
  return Math.max(0, Math.floor(h));
}

/** Quanto il prato ondeggia: piatto dove si cammina e si costruisce. */
function relief(x: number, z: number, d: number): number {
  const spots = [
    [CENTER.x, CENTER.z, 31],
    [GATE.x, 34, 17],
    [POND.x, POND.z, 22],
    [50, -4, 22],
    [50, 24, 22],
    [-48, 24, 9],
    [22, 26, 9],
  ] as const;
  const far = Math.min(...spots.map(([sx, sz, r]) => Math.hypot(x - sx, z - sz) - r));
  return Math.round(smooth(0, 9, far) * smooth(1, 0.82, d) * (fbm2(x * 0.07 + 9, z * 0.07, 2, 31) * 5.4 - 0.6));
}

const LAYERS = [K.rocciaGrigia, K.rocciaCalda, K.rocciaGrigia, K.terra, K.rocciaScura];
/** Le punte che pendono sotto: posizione, raggio, quanto scendono in più. */
const FANGS = [
  [2, -4, 21, 15],
  [-28, 10, 14, 12],
  [25, -14, 14, 12],
  [18, 24, 13, 11],
  [-14, -28, 13, 10],
  [-6, 27, 10, 8],
] as const;

function bottomAt(x: number, z: number, d: number, h: number): number {
  let depth = 7 + (1 - Math.min(1, d)) ** 0.72 * 33 * (0.62 + 0.72 * fbm2(x * 0.055 + 20, z * 0.055, 3, 21));
  for (const [fx, fz, r, more] of FANGS) depth += more * smooth(1, 0, Math.hypot(x - fx, z - fz) / r) * (0.75 + 0.5 * noise2(x * 0.3, z * 0.3, 23));
  return Math.max(-54, Math.round(h - depth));
}

/** Che cosa c'è a una certa profondità: erba, terriccio, terra, poi strati di roccia piegati. */
function stratum(x: number, y: number, z: number, under: number): number {
  if (under === 0) return K.erba;
  if (under <= 2) return K.terriccio;
  if (under <= 6 + noise2(x * 0.2, z * 0.2, 7) * 3) return hash3(x >> 1, y >> 1, z >> 1, 18) < 0.05 ? K.masso : K.terra;
  const band = Math.floor((y + noise2(x * 0.08, z * 0.08, 8) * 11 + noise2(x * 0.3, z * 0.3, 9) * 2) / 6);
  const pebble = hash3(x >> 1, y >> 1, z >> 1, 9);
  if (pebble < 0.045) return K.rocciaScura;
  if (pebble > 0.985) return K.cristallo;
  return LAYERS[((band % 5) + 5) % 5]!;
}

interface Land {
  grid: Grid;
  /** Dove il ruscello salta nel vuoto. */
  spill: readonly [number, number, number];
  /** Dove il prato è libero: né sentieri né cose costruite. */
  isFree: (x: number, z: number) => boolean;
}

export function buildLand(lamps: Lamp[]): Land {
  const g = new Grid(-82, -62, -76, 164, 150, 152);
  const heights = new Map<number, number>();
  const key = (x: number, z: number): number => (z + 80) * 200 + x + 90;

  // ---- la terra, colonna per colonna
  for (let z = -72; z <= 72; z++)
    for (let x = -78; x <= 78; x++) {
      const d = rim(x, z);
      if (d > 1) continue;
      let h = SOIL + relief(x, z, d) - (d > 0.965 ? 1 : 0);
      const walk = Math.abs(x + 0.5 - GATE.x);
      if (z > 41 && walk <= 15) {
        const step = SOIL - Math.floor((z - 41) / 2);
        h = walk <= 8 ? step : Math.min(h, Math.round(lerp(step, SOIL, clamp((walk - 8) / 7))));
      }
      if (within(x, z, TERRACE) || within(x, z, HOUSE, 2)) h = SOIL;
      const bottom = isHung(x, z) ? SOIL - SLAB + 1 : bottomAt(x, z, d, h);
      for (let y = bottom; y <= h; y++) g.set(x, y, z, stratum(x, y, z, h - y));
      heights.set(key(x, z), h);
      if (!isHung(x, z)) continue;
      masonry(g, x, z, bottom);
      cantilever(g, x, z);
    }

  raiseMountain(g);
  const spill = pourWater(g);
  layPaths(g);
  layStairs(g);
  drapeVines(g);
  hangRoots(g);
  growCrystals(g, lamps);
  hangTerraceLamps(g, lamps);

  const isFree = (x: number, z: number): boolean => {
    if (within(x, z, TERRACE) || within(x, z, HOUSE, 2)) return false;
    return (heights.get(key(x, z)) ?? -99) > -90 && Math.max(Math.abs(x + 0.5 - CENTER.x), Math.abs(z + 0.5 - CENTER.z)) > 24;
  };
  return { grid: g, spill, isFree };
}

/** Il fianco della terrazza è un muro di pietre squadrate, con i giunti sfalsati. */
function masonry(g: Grid, x: number, z: number, bottom: number): void {
  if (![[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => !inside(x + dx!, z + dz!))) return;
  for (let y = bottom; y < SOIL; y++) {
    const course = Math.floor(y / 3);
    const along = (x === TERRACE.x1 ? z : x) + (course & 1) * 3;
    const isJoint = ((y % 3) + 3) % 3 === 0 || ((along % 6) + 6) % 6 === 0;
    const r = hash3(Math.floor(along / 6), course, 0, 51);
    g.set(x, y, z, isJoint ? (r < 0.4 ? K.muschio : K.rocciaScura) : r < 0.5 ? K.pietraChiara : r < 0.8 ? K.rocciaGrigia : K.cordolo);
  }
}

/** Sotto la terrazza, travi a sbalzo: ogni fila è più corta di quella che regge, come nei ponti di legno sulle gole. */
function cantilever(g: Grid, x: number, z: number): void {
  const [dx, dz] = [TERRACE.x1 - x, TERRACE.z1 - z];
  const along = dx < dz ? z - TERRACE.z0 : x - TERRACE.x0;
  for (let row = 0, back = Math.min(dx, dz) - 1; back >= 0; row++, back -= 2) {
    const isBeam = along % 5 < 2;
    // Una traversa per fila, un po' indietro, lega le travi fra loro.
    const isTie = back === 2 || back === 3;
    if (!isBeam && !isTie) continue;
    const y = SOIL - SLAB - row * 2;
    g.box(x, y - 1, z, x, y, z, isBeam ? (back === 0 ? K.legnoChiaro : K.legnoScuro) : K.legnoRosso);
  }
}

/** Le lanterne di carta appese alle travi della terrazza: di notte si vede da sotto come è fatta. */
function hangTerraceLamps(g: Grid, lamps: Lamp[]): void {
  const top = SOIL - SLAB - 4;
  for (const [x, z] of [[64, 16], [64, 27], [62, 37], [51, 37]] as const) {
    g.set(x, top, z, K.legnoScuro);
    g.box(x - 1, top - 1, z - 1, x, top - 1, z, K.neroLacca);
    g.box(x - 1, top - 4, z - 1, x, top - 2, z, K.lanternaRossa);
    g.box(x - 1, top - 5, z - 1, x, top - 5, z, K.neroLacca);
    lamps.push({ x, y: top - 3, z, power: 0.6, reach: 18 });
  }
}

function raiseMountain(g: Grid): void {
  for (let z = -72; z <= 16; z++)
    for (let x = -78; x <= 14; x++) {
      const h = inside(x, z) ? peak(x, z) : 0;
      if (h < 3) continue;
      for (let y = 1; y <= h; y++) {
        const band = Math.floor((y + noise2(x * 0.1, z * 0.1, 12) * 8) / 5);
        const chip = hash3(x >> 1, y >> 1, z >> 1, 13);
        g.set(x, SOIL + y, z, chip < 0.09 ? K.rocciaGrigia : band % 3 === 0 ? K.rocciaScura : K.rocciaMonte);
      }
      const isShelf = Math.max(Math.abs(x + 0.5 - LEDGE.x), Math.abs(z + 0.5 - LEDGE.z)) < LEDGE.half;
      const drop = h - Math.min(peak(x + 1, z), peak(x - 1, z), peak(x, z + 1), peak(x, z - 1));
      if (isShelf || drop <= 2 || hash3(x >> 1, 1, z >> 1, 14) < 0.16) {
        const kind = isShelf ? K.erba : hash3(x >> 1, h, z >> 1, 15) < 0.62 ? K.muschio : K.erbaScura;
        g.set(x, SOIL + h, z, kind);
        // Il muschio cola di qualche cubo sulle pareti.
        for (let down = 1; down <= hash3(x, h, z, 16) * 5 && h - down > 0; down++) g.set(x, SOIL + h - down, z, K.muschio);
      }
    }
}

const inPond = (x: number, z: number): boolean =>
  ((x + 0.5 - POND.x) / POND.rx) ** 2 + ((z + 0.5 - POND.z) / POND.rz) ** 2 + (fbm2(x * 0.13, z * 0.13, 2, 61) - 0.5) * 0.5 < 1 ||
  (x >= FALLS.x0 - 1 && x <= FALLS.x1 + 1 && z < 2 && z >= FALLS.z - 1);

/** La linea del ruscello, dal laghetto al bordo. */
const BROOK = { x: -40, z: 12, dx: -0.36, dz: 0.93 };

function pourWater(g: Grid): readonly [number, number, number] {
  const { level } = POND;
  const dig = (x: number, z: number, deep: number): void => {
    if (!inside(x, z)) return;
    for (let y = level + 1; y <= level + 5; y++) g.set(x, y, z, 0);
    for (let y = level; y > level - deep; y--) g.set(x, y, z, K.acqua);
    g.set(x, level - deep, z, hash3(x >> 1, 1, z >> 1, 65) < 0.3 ? K.masso : K.fondale);
  };
  for (let z = -12; z <= 22; z++) for (let x = -58; x <= -14; x++) if (inPond(x, z)) dig(x, z, 4);

  let [sx, sz] = [BROOK.x, BROOK.z];
  while (inside(Math.round(sx), Math.round(sz))) {
    for (let dz = -3; dz <= 3; dz++)
      for (let dx = -3; dx <= 3; dx++)
        if (Math.hypot(dx, dz) < 2.9 && !inPond(Math.round(sx) + dx, Math.round(sz) + dz)) dig(Math.round(sx) + dx, Math.round(sz) + dz, 2);
    sx += BROOK.dx * 0.5 + Math.sin(sz * 0.2) * 0.12;
    sz += BROOK.dz * 0.5;
  }

  // Il canale in alto, fino al ciglio.
  for (let x = FALLS.x0; x <= FALLS.x1; x++)
    for (let z = FALLS.z - 20; z < FALLS.z; z++) {
      for (let y = FALLS.top + 1; y <= FALLS.top + 34; y++) g.set(x, y, z, 0);
      g.set(x, FALLS.top, z, K.acqua);
      g.set(x, FALLS.top - 1, z, hash3(x >> 1, 2, z >> 1, 65) < 0.4 ? K.masso : K.fondale);
    }

  // Rive di sassi, sassi nell'acqua, ninfee.
  for (let z = -14; z <= 60; z++)
    for (let x = -72; x <= -12; x++) {
      const isWet = g.get(x, level, z) === K.acqua;
      if (!isWet && g.get(x, SOIL, z) === K.erba && [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2]].some(([dx, dz]) => g.get(x + dx!, level, z + dz!) === K.acqua)) {
        const h = hash3(x >> 1, 3, z >> 1, 63);
        if (h < 0.55) g.set(x, SOIL, z, h < 0.3 ? K.masso : K.pietraChiara);
        if (h < 0.16) g.set(x, SOIL + 1, z, K.masso);
        if (h > 0.9) for (let y = 1; y <= 2 + hash3(x, 4, z, 63) * 4; y++) g.fill(x, SOIL + y, z, K.fogliaBambu);
      }
    }
  for (const [px, pz, r] of [[-47, 8, 2.4], [-43, 12, 1.9], [-49, 2, 1.7], [-25, 9, 2.2], [-22, 4, 1.6], [-29, 13, 1.7]] as const)
    g.disc(px, SOIL, pz, r, (x, _y, z) => (g.get(x, level, z) !== K.acqua || (x > px && Math.abs(z + 0.5 - pz) < 0.6) ? g.get(x, SOIL, z) : K.ninfea));
  return [sx, level, sz];
}

/** Sentieri di lastre irregolari: ogni cubo appartiene alla pietra col centro più vicino, il muschio sta nelle fughe. */
function layPaths(g: Grid): void {
  const SIZE = 4.2;
  const slab = (x: number, z: number): number => {
    const [ci, ck] = [Math.floor(x / SIZE), Math.floor(z / SIZE)];
    let [first, second, id] = [9e9, 9e9, 0];
    for (let k = ck - 1; k <= ck + 1; k++)
      for (let i = ci - 1; i <= ci + 1; i++) {
        const d = Math.hypot(x - (i + 0.15 + hash3(i, 0, k, 71) * 0.7) * SIZE, z - (k + 0.15 + hash3(i, 1, k, 71) * 0.7) * SIZE);
        if (d < first) [second, first, id] = [first, d, hash3(i, 2, k, 71)];
        else if (d < second) second = d;
      }
    return second - first < 0.75 ? -1 : id;
  };
  const path = (points: readonly (readonly [number, number])[], w: number): void => {
    for (let s = 0; s < points.length - 1; s++) {
      const [ax, az] = points[s]!;
      const [bx, bz] = points[s + 1]!;
      const steps = Math.ceil(Math.hypot(bx - ax, bz - az));
      for (let i = 0; i <= steps; i++) {
        const [px, pz] = [lerp(ax, bx, i / steps), lerp(az, bz, i / steps)];
        for (let z = Math.floor(pz - w); z <= pz + w; z++)
          for (let x = Math.floor(px - w); x <= px + w; x++) {
            const d = Math.hypot(x + 0.5 - px, z + 0.5 - pz) + (hash3(x >> 1, 4, z >> 1, 71) - 0.5) * 1.6;
            if (d > w || g.get(x, SOIL + 1, z) !== 0) continue;
            const now = g.get(x, SOIL, z);
            if (now !== K.erba && now !== K.erbaScura) continue;
            const id = slab(x + 0.5, z + 0.5);
            g.set(x, SOIL, z, id < 0 ? (hash3(x, 5, z, 71) < 0.5 ? K.muschio : K.erbaScura) : id < 0.45 ? K.lastra : id < 0.8 ? K.gradino : K.cordolo);
          }
      }
    }
  };
  path([[GATE.x, 41], [GATE.x, 27], [2, 19], [CENTER.x, 15]], 5.4);
  path([[-5, 29], [-20, 27], [-34, 24]], 3.4);
  path([[3, 21], [18, 24], [28, 18], [33, 8], [37, 6]], 3.4);
  path([[-54, 26], [-62, 14], [-64, 4]], 2.8);
}

function layStairs(g: Grid): void {
  for (let z = 41; z <= 62; z++) {
    const step = SOIL - Math.floor((z - 41) / 2);
    for (let i = -8; i < 8; i++) {
      const x = GATE.x + i;
      if (!inside(x, z)) continue;
      const isKerb = i < -6 || i > 5;
      if (!isKerb) g.set(x, step, z, (z - 41) % 2 === 0 ? K.gradino : hash3(x >> 2, 1, z, 73) < 0.3 ? K.pietraChiara : K.lastra);
      else g.box(x, step - 1, z, x, step + 1, z, hash3(x, 1, z >> 2, 73) < 0.25 ? K.muschio : K.cordolo);
    }
  }
}

/** Edera e radici che scavalcano il bordo e scendono sulla parete. */
function drapeVines(g: Grid): void {
  for (let z = -72; z <= 72; z++)
    for (let x = -80; x <= 80; x++) {
      if (inside(x, z)) continue;
      const h = hash3(x, 1, z, 91);
      // A ciuffi: in certi punti il bordo è coperto, in altri si vede la roccia. Sulla terrazza, che qualcuno cura, ce n'è meno.
      const thick = smooth(0.42, 0.72, fbm2(x * 0.09, z * 0.09, 2, 94)) * (within(x, z, TERRACE, 1) ? 0.3 : 1);
      if (h > 0.08 + thick * 0.5) continue;
      const rock = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => g.top(x + dx!, z + dz!)).find((y) => y !== null && y !== undefined);
      if (rock === undefined || rock === null || rock > SOIL + 3) continue;
      const length = 1 + hash3(x, 2, z, 91) ** 3 * (4 + thick * 22);
      for (let i = 0; i <= length; i++) g.fill(x, Math.min(rock, SOIL) - 1 - i, z, i < 2 ? K.erbaScura : K.rampicante);
    }
}

/** Il primo cubo vuoto sotto la terra, scendendo da dentro. */
function underside(g: Grid, x: number, z: number): number {
  let y = -2;
  while (y > -60 && g.get(x, y, z) !== 0) y--;
  return y;
}

function hangRoots(g: Grid): void {
  // Le radici grosse: partono da sotto gli alberi e si biforcano.
  const root = (x: number, y: number, z: number, a: number, r: number, length: number, seed: number): void => {
    let [px, py, pz, turn] = [x, y, z, a];
    const parts = 5;
    for (let i = 0; i < parts; i++) {
      turn += (hash3(seed, i, 0, 95) - 0.5) * 1.5;
      const spread = length / parts;
      const next: [number, number, number] = [
        px + Math.cos(turn) * spread * 0.55,
        py - spread * (0.6 + hash3(seed, i, 1, 95) * 0.6),
        pz + Math.sin(turn) * spread * 0.55,
      ];
      g.line([px, py, pz], next, K.tronco, r * (1 - i / parts) + 0.35, r * (1 - (i + 1) / parts) + 0.35);
      if (i > 0 && i < 4 && r > 1) root(...next, turn + (i & 1 ? 1.2 : -1.2), r * 0.5, length * 0.5, seed * 7 + i);
      [px, py, pz] = next;
    }
  };
  const starts = [
    [-44, 36, 2, 44], [-30, 30, 1.6, 34], [34, 44, 1.6, 32], [-8, 46, 1.4, 26], [10, 6, 2.2, 40],
    [-22, -14, 1.7, 34], [40, -14, 1.5, 32], [22, 34, 1.5, 30], [-58, 4, 1.4, 30],
  ] as const;
  for (const [i, [x, z, r, length]] of starts.entries()) root(x, underside(g, x, z) + 5, z, i * 2.4, r, length, 500 + i);
  // E i fili sottili, più fitti verso il bordo.
  for (let z = -70; z <= 70; z++)
    for (let x = -76; x <= 76; x++) {
      const d = rim(x, z);
      const thick = smooth(0.45, 0.75, fbm2(x * 0.08, z * 0.08, 2, 98));
      if (d > 1 || within(x, z, TERRACE) || hash3(x, 5, z, 92) > (d > 0.8 ? 0.02 + thick * 0.09 : 0.016)) continue;
      const y = underside(g, x, z);
      const isRoot = hash3(x, 7, z, 93) < 0.24;
      const length = 2 + hash3(x, 6, z, 92) ** 2.4 * (8 + thick * 20);
      for (let i = 0; i <= length; i++) g.fill(x, y - i, z, isRoot ? K.tronco : K.rampicante);
    }
}

/** I cristalli sulle punte di sotto: è l'unica luce laggiù, di notte. */
function growCrystals(g: Grid, lamps: Lamp[]): void {
  FANGS.forEach(([x, z], cluster) => {
    const y = underside(g, x, z);
    const shards = 7;
    for (let i = 0; i < shards; i++) {
      const a = (i / shards) * TAU + cluster;
      const lean = i === 0 ? 0 : 0.35 + hash3(cluster, i, 0, 97) * 0.6;
      const length = (i === 0 ? 13 : 5 + hash3(cluster, i, 1, 97) * 6) * (cluster === 0 ? 1.15 : 0.9);
      const from = [x + Math.cos(a) * lean * 5, y + 4, z + Math.sin(a) * lean * 5];
      const to = [from[0]! + Math.cos(a) * lean * length, from[1]! - length - 3, from[2]! + Math.sin(a) * lean * length];
      g.line(from, to, i % 3 === 2 ? K.cristalloRosa : K.cristallo, i === 0 ? 2.1 : 1.5, 0.4);
    }
    lamps.push({ x, y: y - 6, z, power: 0.9, reach: 26 });
  });
}
