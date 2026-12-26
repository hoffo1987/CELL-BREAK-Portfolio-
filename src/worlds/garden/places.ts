import { type Grid, LAWN } from './grid';
import { K } from './kinds';
import { GATE, HOUSE, TERRACE, ZEN } from './land';
import { hash3 } from './noise';
import { CENTER, type Lamp } from './pagodas';
import { boulder } from './plants';
import { POLE } from './plan';

/** Le cose costruite: torii, basamento, casa da tè, giardino zen, ponte, pergola, lanterne di pietra. */

/** Le lanterne di pietra che la mano può accendere: centro e quota del piede. */
export const STONE_LANTERNS = [
  [-17, LAWN, 23],
  [19, LAWN, 29],
  [GATE.x - 17, LAWN, 43],
  [GATE.x + 17, LAWN, 43],
  [-19, LAWN, -3],
  [65, LAWN, 5],
] as const;

/** Lanterna di pietra: la fiamma sta fra il cappello e il piede. */
function stoneLantern(g: Grid, x: number, y: number, z: number, lamps: Lamp[]): void {
  const stone = (a: number, b: number, c: number): number => (hash3(a, b, c, 101) < 0.2 ? K.masso : K.pietraChiara);
  g.disc(x, y, z, 3.4, stone);
  g.disc(x, y + 1, z, 2.4, stone);
  g.box(x - 1, y + 2, z - 1, x, y + 6, z, stone);
  g.disc(x, y + 7, z, 2.4, stone);
  g.box(x - 3, y + 8, z - 3, x + 2, y + 8, z + 2, stone);
  for (let i = 0; i < 4; i++) {
    g.box(x - 2, y + 9 + i, z - 2, x + 1, y + 9 + i, z + 1, K.lanterna);
    if (i === 3) g.box(x - 2, y + 12, z - 2, x + 1, y + 12, z + 1, stone);
    else for (const [dx, dz] of [[-2, -2], [1, -2], [-2, 1], [1, 1]] as const) g.set(x + dx, y + 9 + i, z + dz, stone(x + dx, y + i, z + dz));
  }
  g.box(x - 4, y + 13, z - 4, x + 3, y + 13, z + 3, stone);
  for (const [dx, dz] of [[-4, -4], [3, -4], [-4, 3], [3, 3]] as const) g.set(x + dx, y + 14, z + dz, stone(x, y, z));
  g.box(x - 3, y + 14, z - 3, x + 2, y + 14, z + 2, (a, b, c) => (hash3(a, b, c, 102) < 0.6 ? K.muschio : K.pietraChiara));
  g.box(x - 2, y + 15, z - 2, x + 1, y + 15, z + 1, stone);
  g.box(x - 1, y + 16, z - 1, x, y + 17, z, stone);
  lamps.push({ x, y: y + 10.5, z, power: 0.95 });
}

/** Il torii: pali su un piede nero, architrave che sale ai lati, la corda di paglia con le strisce di carta. */
function torii(g: Grid): void {
  const { x: cx, z: cz } = GATE;
  for (const side of [-11, 11]) {
    g.disc(cx + side, LAWN, cz, 3.1, K.neroLacca, 3);
    g.disc(cx + side, LAWN + 3, cz, 2.3, K.laccaRossa, 15);
  }
  const span = (half: number, y0: number, y1: number, deep: number, kind: number): void => g.box(cx - half, y0, cz - deep, cx + half - 1, y1, cz + deep - 1, kind);
  span(16, 20, 21, 1, K.laccaRossa);
  for (const side of [-14, -9, 8, 13]) g.box(cx + side, 19, cz - 1, cx + side, 22, cz, K.neroLacca);
  span(1, 22, 25, 1, K.laccaRossa);
  g.box(cx - 3, 22, cz + 1, cx + 2, 25, cz + 1, K.neroLacca);
  g.box(cx - 2, 23, cz + 1, cx + 1, 24, cz + 1, K.oro);
  span(18, 26, 28, 2, K.laccaRossa);
  for (let i = -22; i < 22; i++) {
    const far = Math.abs(i + 0.5);
    const up = far > 19 ? 4 : far > 16 ? 3 : far > 13 ? 2 : far > 9 ? 1 : 0;
    g.box(cx + i, 29 - (up > 0 ? 1 : 0) + up, cz - 3, cx + i, 30 + up, cz + 2, K.neroLacca);
    g.box(cx + i, 31 + up, cz - 2, cx + i, 31 + up, cz + 1, far > 20 ? K.oro : K.neroLacca);
    if (up > 0 && far < 18) g.box(cx + i, 29, cz - 2, cx + i, 28 + up, cz + 1, K.laccaRossa);
  }
  // Shimenawa: due capi intrecciati, tirati contro la trave. Nappe e strisce stanno ai lati: in mezzo passano il sole e la luna.
  for (let i = -9; i < 9; i++) {
    for (let u = 0; u < 2; u++) g.set(cx + i, 19 - u, cz, (i + u) % 3 === 0 ? K.legnoChiaro : K.corda);
    if ([-8, 7].includes(i)) g.box(cx + i, 15, cz, cx + i, 17, cz, K.corda);
    if ([-6, 4].includes(i)) for (let down = 0; down < 3; down++) g.set(cx + i + (down & 1), 17 - down, cz, K.carta);
  }
}

/** Il basamento della grande pagoda, con la ringhiera e la scalinata davanti. */
function podium(g: Grid): void {
  const { x: cx, z: cz } = CENTER;
  for (let k = -23; k < 23; k++)
    for (let i = -23; i < 23; i++) {
      const d = Math.max(Math.abs(i + 0.5), Math.abs(k + 0.5));
      const [x, z] = [cx + i, cz + k];
      const s = Math.abs(i + 0.5) >= Math.abs(k + 0.5) ? k : i;
      for (let y = LAWN; y < LAWN + 4; y++)
        g.set(x, y, z, y === LAWN + 3 ? (d > 21 ? K.pietraChiara : ((i >> 1) + (k >> 1)) & 1 ? K.lastra : K.gradino) : (s + (y & 1) * 2) % 5 === 0 ? K.masso : K.cordolo);
      if (d !== 22.5 || (k > 0 && Math.abs(i + 0.5) < 8)) continue;
      const isPost = Math.min(Math.abs(i + 0.5), Math.abs(k + 0.5)) === 22.5 || ((s % 6) + 6) % 6 === 2;
      if (isPost) g.box(x, LAWN + 4, z, x, LAWN + 6, z, K.laccaRossa);
      g.set(x, LAWN + 6, z, K.laccaRossa);
      if (isPost) g.set(x, LAWN + 7, z, K.oro);
    }
  for (let step = 0; step < 4; step++) {
    g.box(cx - 7, LAWN, cz + 23 + step * 2, cx + 6, LAWN + 2 - step, cz + 24 + step * 2, K.gradino);
    for (const x of [cx - 8, cx + 7]) g.box(x, LAWN, cz + 23 + step * 2, x, LAWN + 3 - step, cz + 24 + step * 2, K.cordolo);
  }
}

/** Il ponte rosso ad arco sul ruscello. */
function bridge(g: Grid): void {
  const [x0, x1, z0, z1] = [-56, -34, 20, 26];
  for (let x = x0; x <= x1; x++) {
    const t = (x - x0) / (x1 - x0);
    const y = LAWN - 1 + Math.round(Math.sin(t * Math.PI) * 5);
    for (let z = z0; z <= z1; z++) {
      g.set(x, y, z, (x - x0) % 2 === 0 ? K.legnoChiaro : K.legnoGrigio);
      if (z === z0 || z === z1) g.set(x, y, z, K.laccaRossa);
    }
    for (const z of [z0, z1]) {
      if (y > LAWN) g.set(x, y - 1, z, K.legnoRosso);
      const isPost = (x - x0) % 5 === 1;
      if (isPost) g.box(x, y + 1, z, x, y + 4, z, K.laccaRossa);
      g.set(x, y + 3, z, K.laccaRossa);
      if (isPost) g.set(x, y + 4, z, x < x0 + 3 || x > x1 - 3 ? K.oro : K.neroLacca);
    }
  }
}

/** La pergola sulla riva dello stagno: il glicine pende a grappoli sopra la panca e sopra l'acqua. */
function wisteria(g: Grid): void {
  const [x0, x1, z0, z1, top] = [-34, -23, 14, 24, 23];
  for (const x of [x0 + 1, x1 - 2])
    for (const z of [z0 + 1, z1 - 2]) {
      const foot = g.top(x, z) ?? LAWN - 1;
      g.box(x, Math.min(foot, LAWN - 2), z, x + 1, top, z + 1, K.legnoScuro);
      g.box(x, LAWN - 1, z, x + 1, LAWN, z + 1, K.masso);
    }
  for (const z of [z0 + 1, z1 - 2]) g.box(x0 - 1, top, z, x1 + 1, top, z + 1, K.legnoScuro);
  for (let x = x0; x <= x1; x += 3) g.box(x, top + 1, z0 - 1, x, top + 1, z1 + 1, K.legnoChiaro);
  // I tralci sopra, fitti in mezzo e radi sui bordi; sotto, un grappolo ogni tanto: largo in alto, un cubo solo in punta.
  for (let z = z0 - 2; z <= z1 + 2; z++)
    for (let x = x0 - 2; x <= x1 + 2; x++) {
      const edge = Math.max(Math.abs(x + 0.5 - (x0 + x1 + 1) / 2) / 8, Math.abs(z + 0.5 - (z0 + z1 + 1) / 2) / 7.5);
      if (hash3(x >> 1, 1, z >> 1, 131) > 1.25 - edge * 0.72) continue;
      g.fill(x, top + 2, z, hash3(x, 2, z, 131) < 0.72 ? K.glicine : K.rampicante);
      if (hash3(x >> 1, 3, z >> 1, 131) < 0.3) g.fill(x, top + 3, z, K.glicine);
    }
  for (let z = z0 - 1; z <= z1; z += 2)
    for (let x = x0 - 1; x <= x1; x += 2) {
      const h = hash3(x, 4, z, 131);
      if (h > 0.74) continue;
      const length = 3 + Math.floor(hash3(x, 5, z, 131) * 6);
      for (let i = 0; i < length; i++) {
        g.fill(x, top + 1 - i, z, K.glicine);
        if (i > length * 0.62) continue;
        g.fill(x + 1, top + 1 - i, z, K.glicine);
        if (i < length * 0.4) g.fill(x, top + 1 - i, z + 1, K.glicine);
      }
    }
  g.box(-31, LAWN + 1, 18, -26, LAWN + 1, 20, K.legnoRosso);
  for (const x of [-31, -26]) g.box(x, LAWN, 18, x, LAWN, 20, K.legnoScuro);
}

/** I sassi del giardino zen: centro, raggio, quanto sono alti. */
const STONES = [
  [47, 19.8, 2.7, 1.9],
  [49.4, 21.8, 1.6, 1],
  [45.4, 22.3, 1.4, 0.9],
  [59.2, 30, 1.9, 1.3],
  [57.4, 31.4, 1.2, 0.9],
  [45.2, 33, 1.5, 0.8],
] as const;
/** Le isole di muschio attorno ai gruppi di sassi. Fra l'una e l'altra, e fra loro e la cornice, il rastrello passa: attorno a ognuna si fa il giro intero. */
export const MOUNDS = [
  { x: 47.4, z: 20.6, r: 4.4 },
  { x: 58.8, z: 30.4, r: 3.2 },
  { x: 45.2, z: 33, r: 2.2 },
] as const;

function zenGarden(g: Grid): void {
  const { x0, x1, z0, z1 } = ZEN;
  for (let z = TERRACE.z0; z <= TERRACE.z1; z++)
    for (let x = TERRACE.x0; x <= TERRACE.x1; x++) {
      if (g.get(x, LAWN - 1, z) === 0) continue;
      for (let y = LAWN; y < LAWN + 8; y++) g.set(x, y, z, 0);
      if (x < x0 || x > x1 || z < z0 || z > z1) {
        // La cornice: lastre lunghe, e fuori un filo di muschio.
        const isFrame = x >= x0 - 2 && x <= x1 + 2 && z >= z0 - 2 && z <= z1 + 2;
        const along = x < x0 || x > x1 ? z : x;
        const slab = hash3(Math.floor(along / 7), x < x0 ? 1 : 2, z < z0 ? 1 : 2, 111) < 0.5 ? K.lastra : K.gradino;
        const moss = hash3(x >> 1, 1, z >> 1, 111) < 0.5 ? K.muschio : K.erba;
        g.set(x, LAWN - 1, z, isFrame ? (along % 7 === 0 ? K.cordolo : slab) : moss);
        continue;
      }
      g.set(x, LAWN - 1, z, 0);
      g.set(x, LAWN - 2, z, K.ghiaia);
    }
  for (const { x, z, r } of MOUNDS)
    g.disc(x, LAWN - 1, z, r, (a, b, c) => {
      const edge = Math.hypot(a + 0.5 - x, c + 0.5 - z) / r;
      return edge > 0.72 + hash3(a >> 1, b, c >> 1, 112) * 0.36 ? 0 : hash3(a, b, c, 113) < 0.5 ? K.muschio : K.erbaScura;
    });
  for (const [x, z, r, tall] of STONES) boulder(g, x, z, r, tall, LAWN);
  // Una staccionata di bambù bassa, dal lato della pagoda.
  for (let z = TERRACE.z0 + 3; z <= TERRACE.z1 - 1; z++) {
    const tall = z % 4 === 0 ? 5 : 4;
    g.box(TERRACE.x0, LAWN, z, TERRACE.x0, LAWN + tall - 1, z, z % 4 === 0 ? K.legnoScuro : K.cannaBambu);
    if (z % 4 === 0) g.set(TERRACE.x0, LAWN + 2, z, K.neroLacca);
  }
}

/** La casa da tè, aperta verso la ghiaia: stuoie, focolare, nicchia con il rotolo, finestra tonda. */
function teaHouse(g: Grid, lamps: Lamp[]): void {
  const { x0, x1, z0, z1 } = HOUSE;
  const [floor, head] = [10, 21];
  g.box(x0 - 1, LAWN, z0 - 1, x1 + 1, LAWN, z1 + 5, 0);
  // Sotto il pavimento si vede il vuoto fra i sassi, come nelle case vere.
  for (let x = x0; x <= x1; x += 1) for (let z = z0; z <= z1 + 4; z++) if ((x - x0) % 8 < 2 && (z - z0) % 8 < 2) g.set(x, LAWN, z, K.masso);
  g.box(x0, LAWN + 1, z0, x1, LAWN + 1, z1 + 4, K.legnoScuro);
  g.box(x0, floor, z0, x1, floor, z1, K.legnoScuro);
  // La veranda, più bassa di un dito, con le assi lunghe.
  g.box(x0, floor, z1 + 1, x1, floor, z1 + 4, (x) => ((x - x0) % 6 === 0 ? K.legnoScuro : K.legnoChiaro));
  g.box(47, LAWN, z1 + 5, 52, LAWN, z1 + 7, K.masso);
  g.box(48, LAWN + 1, z1 + 5, 51, LAWN + 1, z1 + 5, K.pietraChiara);

  // ---- stuoie: ogni stuoia è lunga il doppio, girate a spina
  for (let z = z0 + 1; z < z1; z++)
    for (let x = x0 + 1; x < x1; x++) {
      const [i, k] = [x - x0 - 1, z - z0 - 1];
      const isWide = Math.floor(k / 6) % 2 === 0;
      const isEdge = isWide ? k % 6 === 0 || k % 6 === 5 : i % 7 === 0 || i % 7 === 6;
      g.set(x, floor, z, isEdge ? K.bordoTatami : K.tatami);
    }

  // ---- pareti
  const post = (x: number, z: number): void => g.box(x, floor + 1, z, x, head, z, K.legnoScuro);
  g.box(x0, floor + 1, z0, x1, head - 1, z0, (x, y) => {
    const isWindow = Math.hypot(x + 0.5 - 46, y + 0.5 - 16) < 4.3;
    if (isWindow) return x === 45 || y === 16 ? K.cannaBambu : 0;
    return Math.hypot(x + 0.5 - 46, y + 0.5 - 16) < 5.2 ? K.legnoScuro : K.intonaco;
  });
  g.box(x0, floor + 1, z0, x0, head - 1, z1, (_x, y, z) => ((z - z0) % 5 === 0 || (y - floor) % 4 === 0 ? K.legnoScuro : K.cartaRiso));
  g.box(x1, floor + 1, z0, x1, head - 1, z1, (_x, y, z) =>
    y < floor + 4 ? K.legnoRosso : z > -10 && z < -1 && y < head - 2 ? ((z & 1) === 0 ? K.cannaBambu : 0) : K.intonaco,
  );
  for (const x of [x0, 46, 53, x1]) post(x, z1);
  for (const x of [x0, 51, x1]) post(x, z0);
  g.box(x0, head - 2, z1, x1, head - 2, z1, K.legnoScuro);
  g.box(x0 + 1, head - 1, z1, x1 - 1, head - 1, z1, (x) => (x % 2 === 0 ? K.legnoChiaro : 0));
  for (const x of [x0, 46, 53, x1]) post(x, z1 - 0);

  // ---- nicchia: pedana, rotolo con due segni e un sigillo, vaso con un ramo fiorito
  g.box(52, floor + 1, z0 + 1, x1 - 1, floor + 1, z0 + 3, K.legnoRosso);
  g.box(52, floor + 1, z0 + 1, 52, head - 1, z0 + 3, K.legnoScuro);
  g.box(55, floor + 3, z0 + 1, 58, head - 3, z0 + 1, K.carta);
  for (const y of [floor + 2, head - 2]) g.box(54, y, z0 + 1, 59, y, z0 + 1, K.legnoScuro);
  for (const [x, y] of [[56, 18], [57, 18], [56, 17], [57, 16], [56, 15], [57, 15], [56, 14]] as const) g.set(x, y, z0 + 1, K.neroLacca);
  g.set(58, floor + 3, z0 + 1, K.laccaRossa);
  g.box(60, floor + 2, z0 + 2, 60, floor + 4, z0 + 2, K.tegolaBlu);
  for (const [x, y, z] of [[60, 15, -13], [60, 16, -13], [59, 17, -13], [59, 18, -12], [60, 18, -13], [58, 18, -12], [60, 19, -12]] as const)
    g.set(x, y, z, y < 17 ? K.tronco : K.ciliegioRosa);

  // ---- focolare con le braci, il bollitore appeso, la teiera e le tazze, i cuscini
  g.box(47, floor, -7, 53, floor, -1, (x, _y, z) => (x === 47 || x === 53 || z === -7 || z === -1 ? K.legnoScuro : Math.hypot(x - 50, z + 4) < 1.6 ? K.brace : K.ghiaia));
  g.box(50, 15, -4, 50, head, -4, K.ghisa);
  g.disc(50.5, 12, -3.5, 1.9, K.ghisa, 3);
  g.set(52, 13, -4, K.ghisa);
  g.box(41, floor + 1, -4, 44, floor + 1, 0, K.legnoRosso);
  for (const [x, z, kind] of [[42, -3, K.ghisa], [43, -1, K.tegolaTurchese], [42, 0, K.tegolaTurchese]] as const) g.set(x, floor + 2, z, kind);
  for (const [x, z, kind] of [[55, -3, K.tendaRossa], [49, 1, K.tendaBlu], [49, -11, K.tendaRossa]] as const) g.box(x, floor + 1, z - 1, x + 2, floor + 1, z + 1, kind);
  g.box(57, floor + 1, -9, 59, floor + 1, -7, K.legnoScuro);
  g.box(57, floor + 2, -9, 59, floor + 4, -7, (x, _y, z) => (x === 58 || z === -8 ? K.andon : K.legnoScuro));
  g.box(57, floor + 5, -9, 59, floor + 5, -7, K.legnoScuro);
  lamps.push({ x: 58.5, y: floor + 4, z: -7.5, power: 0.8 }, { x: 50.5, y: floor + 1.6, z: -3.5, power: 0.6, reach: 14 }, { x: 45, y: head - 3, z: -8, power: 0.45 });

  roofTeaHouse(g, head + 1);
}

/** Il tetto a padiglione della casa: falde larghe, frontoni rientrati, colmo spesso con il muschio. */
function roofTeaHouse(g: Grid, y0: number): void {
  const { x0, x1, z0, z1 } = HOUSE;
  const [cx, cz] = [(x0 + x1 + 1) / 2, (z0 + z1 + 1) / 2];
  const [hx, hz] = [18, 16];
  for (let k = -hz; k < hz; k++)
    for (let i = -hx; i < hx; i++) {
      const [a, b] = [Math.abs(i + 0.5), Math.abs(k + 0.5)];
      const [x, z] = [cx + i, cz + k];
      const slope = (d: number, half: number): number => {
        const u = (half - 0.5 - d) / half;
        return 0.44 * u * half + 0.3 * u * u * half;
      };
      // La falda davanti sale fino al colmo; quelle ai lati si fermano a metà e lasciano un frontone.
      const front = slope(b, hz);
      const flank = a > 12.6 ? slope(a, hx) * 1.25 : 99;
      const h = Math.floor(Math.min(front, flank));
      const corner = Math.max(0, a - 14) * Math.max(0, b - 12) > 3 ? 1 : 0;
      const isFlank = flank < front;
      const row = isFlank ? k : i;
      const isRow = ((row % 3) + 3) % 3 === 1;
      const isEdge = a === hx - 0.5 || b === hz - 0.5;
      const under = isEdge || a > 12 || b > 10 ? y0 + corner : y0;
      g.box(x, under, z, x, y0 + h + corner, z, K.tegolaBrunaOmbra);
      g.set(x, under, z, isEdge ? K.legnoScuro : (isFlank ? k : i) % 2 === 0 ? K.legnoChiaro : K.legnoScuro);
      const moss = hash3(x >> 1, 1, z >> 1, 121) < 0.1;
      g.set(x, y0 + h + corner, z, moss ? K.muschio : isRow ? K.tegolaBruna : K.tegolaBrunaOmbra);
      if (isRow) g.set(x, y0 + h + corner + 1, z, isEdge ? K.bronzo : K.tegolaBruna);
      if (a > 11.4 && a < 12.6 && front > flank - 90 && b < 10)
        g.box(x, y0 + 5, z, x, y0 + Math.floor(front) - 1, z, b < 1 || Math.floor(front) - 1 < 7 ? K.legnoScuro : K.intonaco);
    }
  const ridge = y0 + 11;
  g.box(cx - 13, ridge, cz - 1, cx + 12, ridge + 1, cz, K.tegolaBrunaOmbra);
  g.box(cx - 13, ridge + 2, cz - 1, cx + 12, ridge + 2, cz, (x, _y, z) => (hash3(x >> 1, 2, z, 121) < 0.35 ? K.muschio : K.tegolaBruna));
  for (const x of [cx - 14, cx + 13]) g.box(x, ridge, cz - 1, x, ridge + 3, cz, K.bronzo);
}

/** Tutto ciò che è costruito sull'isola grande. */
export function buildPlaces(g: Grid, lamps: Lamp[]): void {
  podium(g);
  zenGarden(g);
  teaHouse(g, lamps);
  torii(g);
  bridge(g);
  wisteria(g);
  for (const [x, y, z] of STONE_LANTERNS) {
    for (let k = -4; k < 4; k++) for (let i = -4; i < 4; i++) for (let up = 0; up < 6; up++) g.set(x + i, y + up, z + k, 0);
    stoneLantern(g, x, y, z, lamps);
  }
  // Il palo delle carpe, con la girandola in cima.
  const [px, pz] = [POLE.x * 2 + 1, POLE.z * 2 + 1];
  g.disc(px, LAWN, pz, 3, K.cordolo);
  g.box(px - 1, LAWN + 1, pz - 1, px, POLE.top * 2 + 1, pz, (_x, y) => (y % 12 < 1 ? K.legnoScuro : K.legnoChiaro));
  g.box(px - 1, POLE.top * 2 + 2, pz - 1, px, POLE.top * 2 + 3, pz, K.oro);
}
