import { Grid } from './grid';
import { K, KIND_NAMES, sample, tonesOf } from './kinds';
import { clamp } from './noise';
import { AXIS, FLOORS, TIERS } from './plan';

/** Le due pagode, piano per piano. Le misure della grande vengono da `plan.ts`, così i pezzi combaciano con quelli della base. */

export interface Lamp {
  x: number;
  y: number;
  z: number;
  power: number;
  /** Quanto lontano arriva, in cubi fini. */
  reach?: number;
  /** L'altezza vera, per chi nella griglia è riposto altrove: le lanterne si accendono dal basso. */
  height?: number;
}

/** I materiali di una pagoda. */
interface Style {
  tile: number;
  tileShade: number;
  post: number;
  wall: number;
  pane: number;
  rail: number;
  cap: number;
}

interface TierPlan {
  /** Lo spigolo fra i due cubi centrali. */
  cx: number;
  cz: number;
  /** Primo cubo del piano, altezza delle pareti, mezzo lato delle pareti e del tetto. */
  y0: number;
  height: number;
  wall: number;
  roof: number;
  /** Mezzo lato del piano sopra (0 = è l'ultimo) e quanto sale il tetto fin lì. */
  inner: number;
  rise: number;
  /** Quanto si alzano gli angoli. */
  lift: number;
  style: Style;
  /** Un ballatoio con la ringhiera attorno alle pareti. */
  hasBalcony: boolean;
}

/** Visita i cubi di un quadrato pari: `d` è la distanza dal centro del lato, `s` il numero lungo il lato, `m` quanto si è verso l'angolo. */
function square(half: number, visit: (i: number, k: number, d: number, s: number, m: number) => void): void {
  for (let k = -half; k < half; k++)
    for (let i = -half; i < half; i++) {
      const [a, b] = [Math.abs(i + 0.5), Math.abs(k + 0.5)];
      visit(i, k, Math.max(a, b), a >= b ? k : i, Math.min(a, b));
    }
}
const mod = (a: number, n: number): number => ((a % n) + n) % n;
/** Distanza di un cubo dal centro del lato: uguale a destra e a sinistra. */
const mirror = (s: number): number => (s < 0 ? -s - 1 : s);

function buildTier(g: Grid, { cx, cz, y0, height, wall, roof, inner, rise, lift, style, hasBalcony }: TierPlan, lamps: Lamp[]): void {
  const beam = y0 + height - 1;
  const eave = y0 + height + 2;

  // ---- pareti: pali e travi sporgono di un cubo, grate e porte stanno indietro
  const bay = wall > 9 ? 5 : 4;
  for (let y = y0; y <= beam; y++)
    square(wall, (i, k, d, s, m) => {
      const isSkin = d === wall - 0.5;
      const q = mirror(s);
      const isPost = m >= wall - 2 || q === bay || q === bay + 1;
      if (isSkin) {
        if (isPost) g.set(cx + i, y, cz + k, y === y0 ? K.oro : style.post);
        else if (y === beam) g.set(cx + i, y, cz + k, mod(s, 4) < 2 ? K.oro : K.legnoScuro);
        else if (y === y0) g.set(cx + i, y, cz + k, K.legnoScuro);
        return;
      }
      if (d === wall - 1.5) {
        const isDoor = q < bay - 1 && k > 0;
        const door = y === y0 + 3 && q % 2 === 1 ? K.oro : style.wall;
        const lattice = y === y0 + 1 || y === beam - 1 || mod(s, 2) === 0 ? style.wall : style.pane;
        g.set(cx + i, y, cz + k, y === beam || y === y0 ? K.legnoScuro : isDoor ? door : lattice);
        return;
      }
      // Dentro è vuoto solo in basso: lì stanno le cose sul solaio del piano di sotto.
      if (y > y0 + 4) g.set(cx + i, y, cz + k, K.legnoScuro);
    });

  if (hasBalcony) {
    const out = wall + 4;
    square(out, (i, k, d, s, m) => {
      if (d < wall) return;
      g.set(cx + i, y0, cz + k, d === out - 0.5 ? style.rail : K.legnoScuro);
      if (d !== out - 0.5) return;
      const isCorner = m === out - 0.5;
      if (isCorner || mod(s, 4) === 0) g.box(cx + i, y0 + 1, cz + k, cx + i, y0 + 2, cz + k, style.rail);
      g.set(cx + i, y0 + 3, cz + k, isCorner ? style.cap : style.rail);
    });
  }

  // ---- mensole a due sbalzi sotto la gronda
  square(wall + 4, (i, k, d, s) => {
    const isBlock = mod(s, 4) < 2;
    if (d < wall) g.box(cx + i, beam + 1, cz + k, cx + i, beam + 2, cz + k, K.legnoScuro);
    else if (d < wall + 2) {
      if (isBlock) g.set(cx + i, beam + 1, cz + k, style.post);
      g.set(cx + i, beam + 2, cz + k, isBlock ? K.legnoChiaro : K.legnoScuro);
    } else if (isBlock) g.set(cx + i, beam + 2, cz + k, d === wall + 3.5 ? style.cap : style.post);
  });

  // ---- tetto: tegole a file, pendenza che si fa ripida in alto, angoli che salgono
  square(roof, (i, k, d, s, m) => {
    if (d < inner) return;
    const u = (roof - 0.5 - d) / Math.max(1, roof - inner - 0.5);
    const corner = clamp((m - (roof - 10)) / 9.5);
    const up = Math.round(corner * corner * lift * (1 - u * 0.5));
    const top = eave + 1 + up + Math.floor((rise - 1) * (0.42 * u + 0.58 * u * u));
    const bottom = eave + up;
    const isEdge = d === roof - 0.5;
    const isRow = mod(mirror(s), 3) === 1;
    const isHip = d - m < 1.5;
    g.box(cx + i, bottom, cz + k, cx + i, top, cz + k, style.tileShade);
    // Da sotto si vedono i travetti, uno ogni due cubi.
    g.set(cx + i, bottom, cz + k, isEdge ? (isRow ? K.oro : K.legnoScuro) : mod(s, 2) === 0 ? style.post : K.legnoScuro);
    if (isRow && !isHip) g.set(cx + i, top + 1, cz + k, isEdge ? style.cap : style.tile);
    else if (!isHip) g.set(cx + i, top, cz + k, mod(d + s, 5) < 1 ? style.tile : style.tileShade);
    if (isHip) g.box(cx + i, top, cz + k, cx + i, top + (isEdge ? 1 : 2), cz + k, isEdge ? style.cap : style.tile);
    if (!isEdge || m !== roof - 0.5) return;
    // In punta: un ricciolo d'oro e una campanella.
    const [sx, sz] = [i < 0 ? -1 : 1, k < 0 ? -1 : 1];
    const [px, pz] = [cx + i, cz + k];
    g.set(px, top + 2, pz, style.cap);
    g.box(Math.min(px, px + sx), top + 2, Math.min(pz, pz + sz), Math.max(px, px + sx), top + 2, Math.max(pz, pz + sz), style.cap);
    g.set(px + sx, top + 3, pz + sz, style.cap);
    g.set(px + sx, top + 4, pz + sz, style.cap);
    g.set(px, bottom - 1, pz, K.legnoScuro);
    g.box(Math.min(px, px - sx), bottom - 3, Math.min(pz, pz - sz), Math.max(px, px - sx), bottom - 2, Math.max(pz, pz - sz), K.bronzo);
    lamps.push({ x: px, y: bottom - 4, z: pz, power: 0.34, reach: 16 });
  });
}

const TURQUOISE: Style = {
  tile: K.tegolaTurchese,
  tileShade: K.tegolaTurcheseOmbra,
  post: K.legnoRosso,
  wall: K.legnoRosso,
  pane: K.grata,
  rail: K.laccaRossa,
  cap: K.oro,
};
const SLATE: Style = { tile: K.ardesia, tileShade: K.ardesiaOmbra, post: K.legnoScuro, wall: K.intonaco, pane: K.cartaRiso, rail: K.legnoChiaro, cap: K.bronzo };

/** Il centro della grande pagoda, fra due cubi fini. */
export const CENTER = { x: AXIS.x * 2 + 1, z: AXIS.z * 2 + 1 };
const floorOf = (i: number): number => FLOORS[i]! * 2;

/** Un piano della grande pagoda, nella sua griglia: smontando si muove da solo. */
export function pagodaFloor(index: number, lamps: Lamp[]): Grid {
  const { wall, height, roof } = TIERS[index]!;
  const next = TIERS[index + 1];
  const y0 = floorOf(index);
  const g = new Grid(CENTER.x - 28, y0 - 6, CENTER.z - 28, 56, 34, 56);
  const eave = y0 + height * 2 + 2;
  const inner = next ? next.wall * 2 + 1 : 0;
  const plan = {
    cx: CENTER.x, cz: CENTER.z, y0, height: height * 2, wall: wall * 2 + 1, roof: roof * 2 + 1, inner,
    rise: floorOf(index + 1) - eave - 1, lift: 6, style: TURQUOISE, hasBalcony: index > 0,
  };
  buildTier(g, plan, lamps);
  if (index === 0) hangLanterns(g, plan.roof, eave, lamps);
  if (!next) return g;
  // Il solaio, con sopra ciò che il piano racconta: si scopre quando quello più in alto si solleva.
  const floor = floorOf(index + 1) - 1;
  square(inner, (i, k) => {
    g.box(CENTER.x + i, eave, CENTER.z + k, CENTER.x + i, floor - 1, CENTER.z + k, K.legnoScuro);
    g.set(CENTER.x + i, floor, CENTER.z + k, ((i >> 1) + (k >> 1)) & 1 ? K.legnoChiaro : K.cartaRiso);
  });
  ROOMS[index]!(g, CENTER.x, floor + 1, CENTER.z);
  return g;
}

/** Lanterne di carta rossa appese alla gronda più bassa. */
function hangLanterns(g: Grid, roof: number, eave: number, lamps: Lamp[]): void {
  const p = roof - 3;
  for (const a of [-13, 0, 13])
    for (const [dx, dz] of [[a, p], [a, -p], [p, a], [-p, a]] as const) {
      const [x, z] = [CENTER.x + dx, CENTER.z + dz];
      g.set(x, eave - 1, z, K.legnoScuro);
      g.box(x - 1, eave - 2, z - 1, x, eave - 2, z, K.neroLacca);
      g.box(x - 1, eave - 5, z - 1, x, eave - 3, z, K.lanternaRossa);
      g.box(x - 1, eave - 6, z - 1, x, eave - 6, z, K.neroLacca);
      lamps.push({ x, y: eave - 4, z, power: 0.62 });
    }
}

/** Cosa c'è su ogni solaio: tutti i cubi, le quattro stagioni, le quattro ore, le sei inquadrature. */
const ROOMS: readonly ((g: Grid, x: number, y: number, z: number) => void)[] = [
  (g, x, y, z) =>
    KIND_NAMES.forEach((name, i) => {
      const [px, pz] = [x - 9 + (i % 9) * 2, z - 6 + Math.floor(i / 9) * 2];
      g.box(px, y, pz, px + 1, y + 1, pz + 1, sample(...[0, 1, 2, 3].map((season) => tonesOf(name, season)[0]!)));
    }),
  (g, x, y, z) =>
    [[-5, -5], [4, -5], [-5, 4], [4, 4]].forEach(([dx, dz], season) => {
      const crown = sample(season === 3 ? 'ffffff' : tonesOf('ciliegioRosa', season)[0]!);
      g.box(x + dx!, y, z + dz!, x + dx!, y + 1, z + dz!, K.tronco);
      g.box(x + dx! - 2, y + 2, z + dz! - 2, x + dx! + 2, y + 3, z + dz! + 2, crown);
      g.box(x + dx! - 1, y + 4, z + dz! - 1, x + dx! + 1, y + 4, z + dz! + 1, crown);
    }),
  (g, x, y, z) =>
    [[-6, -6, 'f7b89c'], [3, -6, 'ffd45a'], [-6, 3, 'ff7a3c'], [3, 3, '2c3f78']].forEach(([dx, dz, hex]) =>
      g.box(x + Number(dx), y, z + Number(dz), x + Number(dx) + 2, y + 2, z + Number(dz) + 2, sample(String(hex))),
    ),
  (g, x, y, z) =>
    ['86cf5f', '2ea296', 'e0432b', '4fb3d6', 'e7e4db', 'ffffff'].forEach((hex, i) => {
      const [px, pz] = [x - 5 + (i % 3) * 4, z - 4 + Math.floor(i / 3) * 5];
      g.box(px, y, pz, px + 1, y + 1, pz + 1, sample(hex));
    }),
];

/** La guglia d'oro: base, sei anelli che si stringono, la fiamma e la lanterna più alta del giardino. */
export function spire(lamps: Lamp[]): Grid {
  const { x, z } = CENTER;
  let y = floorOf(TIERS.length);
  const g = new Grid(x - 8, y - 2, z - 8, 16, 46, 16);
  square(4, (i, k) => g.box(x + i, y, z + k, x + i, y + 1, z + k, K.legnoScuro));
  square(3, (i, k) => g.box(x + i, y + 2, z + k, x + i, y + 4, z + k, K.oro));
  square(4, (i, k, d) => d > 2 && g.set(x + i, y + 5, z + k, K.oro));
  y += 6;
  g.box(x - 1, y, z - 1, x, y + 26, z, K.oro);
  for (let ring = 0; ring < 6; ring++, y += 4) {
    const r = 3.6 - ring * 0.3;
    square(4, (i, k) => {
      const d = Math.hypot(i + 0.5, k + 0.5);
      if (d <= r) g.set(x + i, y + 1, z + k, K.oro);
      if (d <= r && d > r - 1.4) g.set(x + i, y + 2, z + k, K.oro);
    });
  }
  // La fiamma: quattro alette traforate.
  for (let i = 1; i <= 3; i++)
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const [px, pz] = [dx > 0 ? x + i - 1 : dx < 0 ? x - i : x - 1, dz > 0 ? z + i - 1 : dz < 0 ? z - i : z - 1];
      g.box(px, y + i - 1, pz, dx === 0 ? px + 1 : px, y + 4 - i, dz === 0 ? pz + 1 : pz, K.oro);
    }
  g.box(x - 1, y + 4, z - 1, x, y + 5, z, K.lanterna);
  g.box(x - 1, y + 6, z - 1, x, y + 6, z, K.oro);
  g.set(x - 1, y + 7, z - 1, K.oro);
  lamps.push({ x, y: y + 5, z, power: 0.7, reach: 30 });
  return g;
}

/** La pagoda piccola: tre piani in ardesia, su un gradino della montagna. */
export function slatePagoda(g: Grid, cx: number, y0: number, cz: number, lamps: Lamp[]): void {
  g.box(cx - 12, y0 - 2, cz - 12, cx + 11, y0 - 1, cz + 11, (x, y, z) => (y === y0 - 1 && (x + z) & 1 ? K.gradino : K.pietraChiara));
  const tiers = [[7, 7, 13], [6, 5, 12], [5, 5, 10]] as const;
  let y = y0;
  tiers.forEach(([wall, height, roof], i) => {
    const next = tiers[i + 1];
    const rise = next ? 4 : 7;
    const local: Lamp[] = [];
    buildTier(g, { cx, cz, y0: y, height, wall, roof, inner: next ? next[0] : 0, rise, lift: 4, style: SLATE, hasBalcony: i > 0 }, local);
    lamps.push(...local.map((lamp) => ({ ...lamp, power: 0.3, reach: 12 })));
    y += height + 2 + rise + 1;
  });
  square(2, (i, k) => g.box(cx + i, y, cz + k, cx + i, y + 1, cz + k, K.bronzo));
  g.box(cx - 1, y + 2, cz - 1, cx, y + 13, cz, K.bronzo);
  for (let ring = 0; ring < 4; ring++) square(2, (i, k) => g.set(cx + i, y + 3 + ring * 2, cz + k, K.bronzo));
  g.box(cx - 1, y + 14, cz - 1, cx, y + 14, cz, K.oro);
  lamps.push({ x: cx, y: y0 + 3, z: cz + 9, power: 0.8 });
}
