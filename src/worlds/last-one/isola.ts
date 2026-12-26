import * as THREE from 'three/webgpu';
import type { SlotName } from '../../engine/palette';

/**
 * L'isola del marchio, dalle misure di `src/mondo/scene/isola.js` del gioco: blocchi, figura, anello, lumi e sciarpa.
 * Solo geometria: chi la usa decide colori, molle e luce. Le unità sono quelle del gioco (la figura è alta circa 9).
 */

export type P3 = [number, number, number];
export type Faccia = P3[];
/** Facce divise per materiale. */
export type Strati = Map<SlotName, Faccia[]>;

const { sin, cos, PI, hypot, min, max, pow } = Math;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Unità del gioco in unità della scena. */
export const S = 0.177;
/** In pianta l'isola è più raccolta che nel gioco: qui si guarda intera, e la figura deve restare grande. */
const PIANTA = 0.74;
const pianta = (p: readonly (readonly number[])[]): number[][] => p.map((q) => q.map((v, i) => (i < 2 ? v * PIANTA : v)));

export const ORLO = pianta([[-3, -3.3], [2.6, -3.6], [6.6, -2.4], [10.6, 0.4], [12.8, 4.2], [10.2, 8], [6.2, 10.6], [1, 12.2], [-4.6, 11], [-9.2, 8.8], [-12.9, 4.6], [-11, 0.4], [-7, -2.5]]);
/** I dodici blocchi: x, z, quota. */
const SEMI = pianta([[0.5, -0.5, 2.3], [-4.8, 0, 1.3], [5.6, 0.4, 0.9], [-2.3, 4.3, 1.5], [3.4, 4.5, 1.1], [-9.3, 2.6, 0.5], [-7.6, 6.6, -0.5], [-3.4, 9, 0.6], [1.6, 9.2, -0.2], [6.2, 7.6, 0.4], [9.8, 4, -0.7], [9.2, 0.2, 0.2]]);
const CENTRO = [0, 4.2 * PIANTA] as const;
const FIGURA: P3 = [0.5 * PIANTA, 2.3, -0.5 * PIANTA];
const GIRO = PI - 0.36;
export const ANELLO = { centro: [0.2, 8.5, -3.9] as P3, raggio: 7.2, disco: 5.15 };
/** Luce da dietro, a sinistra: chi guarda la camera resta in ombra. */
export const SOLE: P3 = [-0.72, 0.55, -0.42];
/** La folata della home: prima volta, ogni quanto, quanto dura (secondi). */
export const FOLATA = { prima: 8.6, ogni: 13.6, dura: 2.8 };

/** Caso ripetibile: stesso seme, stessa isola (è il generatore del gioco). */
export interface Caso {
  (): number;
  tra(a: number, b: number): number;
}
export function caso(seme: string): Caso {
  let s = 2166136261;
  for (const c of seme) s = Math.imul(s ^ c.charCodeAt(0), 16777619);
  const f = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(f, { tra: (a: number, b: number) => a + f() * (b - a) });
}

// ------------------------------------------------------------------ vettori spiccioli

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unita = (a: P3): P3 => {
  const l = hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const media = (punti: readonly P3[]): P3 => {
  const c: P3 = [0, 0, 0];
  for (const p of punti) for (const k of [0, 1, 2] as const) c[k] += p[k] / punti.length;
  return c;
};
const normale = (f: Faccia): P3 => unita(cross(sub(f[1]!, f[0]!), sub(f[2]!, f[0]!)));
/** Gira una faccia perché guardi lontano dal centro dato. */
const fuori = (f: Faccia, c: P3): Faccia => (dot(normale(f), sub(media(f), c)) < 0 ? [...f].reverse() : f);

const metti = (strati: Strati, slot: SlotName, ...facce: Faccia[]): void => {
  const lista = strati.get(slot);
  if (lista) lista.push(...facce);
  else strati.set(slot, facce);
};

/** Poligoni convessi in triangoli a spigolo vivo, con l'origine sul perno dato. */
export function geometria(facce: readonly Faccia[], perno: P3 = [0, 0, 0]): THREE.BufferGeometry {
  const v: number[] = [];
  for (const f of facce) for (let i = 1; i < f.length - 1; i++) for (const p of [f[0]!, f[i]!, f[i + 1]!]) v.push(...sub(p, perno));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

/** Prisma a n lati lungo Y, base a y 0. Raggio 0 = punta. */
export function prisma(n: number, sotto: number, sopra: number, h: number, y = 0): Faccia[] {
  const giro = (r: number, q: number): P3[] => Array.from({ length: n }, (_, i): P3 => [sin((i / n) * PI * 2) * r, q, cos((i / n) * PI * 2) * r]);
  const a = giro(sotto, y);
  const b = giro(sopra, y + h);
  const facce: Faccia[] = a.map((p, i) => {
    const j = (i + 1) % n;
    if (sopra === 0) return [p, a[j]!, [0, y + h, 0]];
    if (sotto === 0) return [[0, y, 0], b[j]!, b[i]!];
    return [p, a[j]!, b[j]!, b[i]!];
  });
  if (sopra > 0) facce.push(b);
  if (sotto > 0) facce.push([...a].reverse());
  return facce;
}

// ------------------------------------------------------------------ blocchi

const area = (p: readonly number[][]): number => p.reduce((s, q, i) => s + q[0]! * p[(i + 1) % p.length]![1]! - p[(i + 1) % p.length]![0]! * q[1]!, 0);

/** Un blocco è una cella di Voronoi: l'orlo tagliato dalle mezzerie con gli altri semi. */
export function cella(i: number): number[][] {
  let p = ORLO;
  const a = SEMI[i]!;
  SEMI.forEach((b, j) => {
    if (j === i) return;
    const d = (q: number[]): number => (q[0]! - (a[0]! + b[0]!) / 2) * (b[0]! - a[0]!) + (q[1]! - (a[1]! + b[1]!) / 2) * (b[1]! - a[1]!);
    const o: number[][] = [];
    p.forEach((q, n) => {
      const r = p[(n + 1) % p.length]!;
      const dq = d(q);
      const dr = d(r);
      if (dq <= 0) o.push(q);
      if (dq * dr < 0) o.push([lerp(q[0]!, r[0]!, dq / (dq - dr)), lerp(q[1]!, r[1]!, dq / (dq - dr))]);
    });
    p = o;
  });
  // Antiorario visto dall'alto, con z verso chi guarda.
  return area(p) > 0 ? [...p].reverse() : p;
}

/** Il blocco sotto un punto. */
export const bloccoDi = (x: number, z: number): number => {
  let vicino = 0;
  SEMI.forEach((s, i) => {
    if (hypot(s[0]! - x, s[1]! - z) < hypot(SEMI[vicino]![0]! - x, SEMI[vicino]![1]! - z)) vicino = i;
  });
  return vicino;
};

export interface Blocco {
  perno: P3;
  /** La roccia: cima, fianchi, pancia. */
  roccia: Strati;
}

/** Tono della cima, a rotazione. */
const CIME: readonly SlotName[] = ['chalk', 'tint2', 'chalk', 'steel'];

export function blocchi(): Blocco[] {
  const r = caso('isola');
  return SEMI.map((seme, i) => {
    const p = cella(i);
    const h = seme[2]!;
    const n = p.length;
    const cx = p.reduce((s, q) => s + q[0]!, 0) / n;
    const cz = p.reduce((s, q) => s + q[1]!, 0) / n;
    const lontano = min(1, hypot(cx - CENTRO[0], cz - CENTRO[1]) / 8.5);
    const strato = (f: number, y: number, tx: number, tz: number, mosso = 0.1): P3[] => p.map((q): P3 => {
      const g = f * (1 + r.tra(-mosso, mosso));
      return [cx + (q[0]! - cx) * g + tx, y, cz + (q[1]! - cz) * g + tz];
    });
    const tx = (CENTRO[0] - cx) * 0.14;
    const tz = (CENTRO[1] - cz) * 0.14;
    const a = strato(0.95, h, 0, 0, 0);
    const b = a.map((q): P3 => [q[0], h - 0.55, q[2]]);
    const c = strato(0.84, h - r.tra(1.5, 2.2), tx, tz);
    const d = strato(0.52, h - r.tra(3.1, 4), tx * 2, tz * 2);
    const punta: P3 = [cx + tx * 3 + r.tra(-0.5, 0.5), lerp(-5.6, -3.4, lontano) + r.tra(-0.5, 0.5), cz + tz * 3 + r.tra(-0.5, 0.5)];
    const roccia: Strati = new Map();
    const cima = CIME[i % CIME.length]!;
    metti(roccia, cima, a);
    for (let j = 0; j < n; j++) {
      const q = (j + 1) % n;
      const v = r();
      const lato = (slot: SlotName, ...facce: Faccia[]): void => metti(roccia, slot, ...facce.map((f) => fuori(f, [cx, h - 2, cz])));
      lato(cima, [b[j]!, b[q]!, a[q]!, a[j]!]);
      lato(v < 0.3 ? 'tint2' : 'tint1', [c[j]!, c[q]!, b[q]!], [c[j]!, b[q]!, b[j]!]);
      lato(v > 0.75 ? 'tint1' : 'tint3', [d[j]!, d[q]!, c[q]!], [d[j]!, c[q]!, c[j]!]);
      lato('body', [punta, d[q]!, d[j]!]);
    }
    return { perno: [cx, h, cz], roccia };
  });
}

/** Il punto sta sull'isola, o sotto c'è il vuoto? */
export const sullIsola = (x: number, z: number): boolean => {
  let dentro = false;
  ORLO.forEach(([ax, az], i) => {
    const [bx, bz] = ORLO[(i + 1) % ORLO.length]!;
    if (az! > z !== bz! > z && x < ((bx! - ax!) * (z - az!)) / (bz! - az!) + ax!) dentro = !dentro;
  });
  return dentro;
};

/** La quota della cima sotto un punto. */
export const quota = (x: number, z: number): number => SEMI[bloccoDi(x, z)]![2]!;

export interface Posto {
  at: P3;
  /** Angolo in pianta visto dal centro dell'isola: 0 davanti, positivo a destra. */
  angolo: number;
  blocco: number;
}

/** I 24 posti dei lumi: a passo regolare lungo l'orlo, un poco rientrati. */
export const POSTI: readonly Posto[] = (() => {
  const lati = ORLO.map((p, i) => hypot(ORLO[(i + 1) % ORLO.length]![0]! - p[0]!, ORLO[(i + 1) % ORLO.length]![1]! - p[1]!));
  const giro = lati.reduce((a, b) => a + b, 0);
  return Array.from({ length: 24 }, (_, n): Posto => {
    let s = ((n + 0.5) / 24) * giro;
    let i = 0;
    while (s > lati[i]!) s -= lati[i++]!;
    const p = ORLO[i]!;
    const q = ORLO[(i + 1) % ORLO.length]!;
    let x = lerp(p[0]!, q[0]!, s / lati[i]!);
    let z = lerp(p[1]!, q[1]!, s / lati[i]!);
    const d = hypot(x - CENTRO[0], z - CENTRO[1]);
    x += ((CENTRO[0] - x) / d) * 0.62;
    z += ((CENTRO[1] - z) / d) * 0.62;
    return { at: [x, quota(x, z), z], angolo: Math.atan2(x - CENTRO[0], z - CENTRO[1]), blocco: bloccoDi(x, z) };
  });
})();

// ------------------------------------------------------------------ figura

export interface Vivo {
  perno: P3;
  tipo: 'falda' | 'capo' | 'ciuffo';
  strati: Strati;
}

export interface Figura {
  fissa: Strati;
  /** Falde, capi della fascia e ciuffi: li muove il vento, ognuno attorno al suo perno. */
  vivi: Vivo[];
  /** Le linee di luce lungo gli spigoli in favore di sole. */
  fili: P3[][];
}

const cosG = cos(GIRO);
const sinG = sin(GIRO);
/** Dalla figura all'isola. */
const W = (p: P3): P3 => [FIGURA[0] + p[0] * cosG + p[2] * sinG, FIGURA[1] + p[1], FIGURA[2] - p[0] * sinG + p[2] * cosG];
/** Una direzione dell'isola vista dalla figura. */
const locale = (d: P3): P3 => [d[0] * cosG - d[2] * sinG, d[1], d[0] * sinG + d[2] * cosG];
/** Il nodo della sciarpa, dietro al collo. */
export const COLLO = W([0.3, 7.82, -0.62]);

interface Giro {
  c?: number;
  ry?: number;
  tilt?: number;
  tiltz?: number;
}

/** Una sezione di un arto: x, y, z, mezza larghezza, mezza profondità. */
type Sezione = readonly [number, number, number, number, number];

/** Modellata a sezioni: ogni pezzo è una pila di anelli a otto lati, cuciti a triangoli piani. */
export function figura(): Figura {
  const fissa: Strati = new Map();
  const vivi: Vivo[] = [];
  const fili: P3[][] = [];
  let qui = fissa;
  const vivo = (tipo: Vivo['tipo'], perno: P3, disegna: () => void): void => {
    const strati: Strati = new Map();
    qui = strati;
    disegna();
    qui = fissa;
    vivi.push({ perno: W(perno), tipo, strati });
  };
  const tri = (f: Faccia, centro: P3, slot: SlotName = 'rubber'): void => metti(qui, slot, fuori(f, centro).map(W));

  const ott = (x: number, y: number, z: number, a: number, df: number, db: number, { c = 0.55, ry = 0, tilt = 0, tiltz = 0 }: Giro = {}): P3[] =>
    [[a * c, df], [a, df * c], [a, -db * c], [a * c, -db], [-a * c, -db], [-a, -db * c], [-a, df * c], [-a * c, df]].map(([u, v]): P3 => [x + u! * cos(ry) + v! * sin(ry), y + u! * tilt + v! * tiltz, z - u! * sin(ry) + v! * cos(ry)]);
  const quad = (x: number, y: number, z: number, a: number, b: number, g = 0): P3[] =>
    [[a, b], [a, -b], [-a, -b], [-a, b]].map(([u, v]): P3 => [x + u! * cos(g) + v! * sin(g), y, z - u! * sin(g) + v! * cos(g)]);
  /** Cuce una pila di anelli e la chiude alle estremità. */
  const pelle = (anelli: P3[][], slot?: SlotName, aperta: { sotto?: boolean; sopra?: boolean } = {}): P3[][] => {
    for (let i = 0; i < anelli.length - 1; i++) {
      const a = anelli[i]!;
      const b = anelli[i + 1]!;
      const centro = media([...a, ...b]);
      a.forEach((p, j) => {
        const q = (j + 1) % a.length;
        if ((i + j) % 2) {
          tri([p, a[q]!, b[q]!], centro, slot);
          tri([p, b[q]!, b[j]!], centro, slot);
        } else {
          tri([p, a[q]!, b[j]!], centro, slot);
          tri([a[q]!, b[q]!, b[j]!], centro, slot);
        }
      });
    }
    const tappo = (r: P3[], altro: P3[]): void => r.forEach((p, j) => tri([media(r), p, r[(j + 1) % r.length]!], media([...r, ...altro]), slot));
    if (!aperta.sotto) tappo(anelli[0]!, anelli[1]!);
    if (!aperta.sopra) tappo(anelli.at(-1)!, anelli.at(-2)!);
    return anelli;
  };
  const arto = (l: readonly Sezione[], ry = 0, aperta?: { sotto?: boolean }): P3[][] => pelle(l.map(([x, y, z, a, b]) => ott(x, y, z, a, b, b, { c: 0.5, ry })), undefined, aperta);
  const scatola = (x: number, y: number, z: number, a: number, h: number, b: number, g: number, slot: SlotName): void => void pelle([quad(x, y, z, a, b, g), quad(x, y + h, z, a, b, g)], slot);
  const punta = (base: P3[], apice: P3, slot?: SlotName): void => {
    const centro = media([...base, apice]);
    base.forEach((p, j) => tri([p, base[(j + 1) % base.length]!, apice], centro, slot));
    tri(base, centro, slot);
  };
  /** La sezione di un arto a una certa quota. */
  const lungo = (l: readonly Sezione[], y: number): Sezione => {
    for (let i = 0; i < l.length - 1; i++) {
      const a = l[i]!;
      const b = l[i + 1]!;
      if ((y - a[1]) * (y - b[1]) > 0) continue;
      const t = (y - a[1]) / (b[1] - a[1]);
      return [lerp(a[0], b[0], t), y, lerp(a[2], b[2], t), lerp(a[3], b[3], t), lerp(a[4], b[4], t)];
    }
    return l.at(-1)!;
  };
  const fascia = (l: readonly Sezione[], y0: number, y1: number, piu: number, slot: SlotName, ry: number): void => void pelle([y0, y1].map((y) => {
    const [x, , z, a, b] = lungo(l, y);
    return ott(x, y, z, a + piu, b + piu, b + piu, { c: 0.5, ry });
  }), slot);
  const filo = (anelli: P3[][]): void => void fili.push(anelli.map((r) => {
    const m = media(r);
    const p = [0, 1, 2].map((k) => lerp(r[2]![k]!, r[3]![k]!, 0.3)) as P3;
    const l = hypot(p[0] - m[0], p[2] - m[2]) || 1;
    return W([p[0] + ((p[0] - m[0]) / l) * 0.05, p[1], p[2] + ((p[2] - m[2]) / l) * 0.05]);
  }));
  const zl = locale([0, 0, 1]);
  const lama = (b: P3, d: P3, l: number, w: number, th: number, slot?: SlotName): void => {
    const lungoD = (t: number): P3 => [b[0] + d[0] * t, b[1] + d[1] * t, b[2] + d[2] * t];
    const u = unita(cross(d, zl));
    const v = unita(cross(d, u));
    const q = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([e, f]) => [0, 1, 2].map((k) => b[k]! + u[k]! * w * e! + v[k]! * th * f!) as P3);
    const centro = lungoD(l * 0.25);
    q.forEach((p, j) => tri([p, q[(j + 1) % 4]!, lungoD(l)], centro, slot));
    tri([q[0]!, q[1]!, q[2]!], centro, slot);
    tri([q[0]!, q[2]!, q[3]!], centro, slot);
  };

  // Gambe lunghe: il peso sta sulla sinistra, l'altra è larga e un po' avanti.
  const gs: Sezione[] = [[0.8, 0.5, -0.02, 0.22, 0.27], [0.76, 1.1, -0.08, 0.31, 0.37], [0.72, 1.95, -0.04, 0.36, 0.4], [0.68, 2.62, 0.08, 0.29, 0.32], [0.62, 3.7, 0.06, 0.42, 0.44], [0.5, 4.8, 0, 0.47, 0.48]];
  const gd: Sezione[] = [[-1.78, 0.5, 0.34, 0.22, 0.27], [-1.64, 1.1, 0.26, 0.31, 0.37], [-1.46, 1.95, 0.32, 0.36, 0.4], [-1.24, 2.62, 0.46, 0.29, 0.32], [-0.84, 3.7, 0.28, 0.42, 0.44], [-0.4, 4.8, 0.02, 0.47, 0.48]];
  filo(arto(gs, 0, { sotto: true }));
  filo(arto(gd, -0.3, { sotto: true }));
  // Stivali: risvolto a campana, una cinghia, una punta dietro il ginocchio, suola larga.
  for (const [x, y, z, g, l] of [[0.72, 1.98, -0.04, 0, gs], [-1.46, 1.98, 0.32, -0.3, gd]] as const) {
    pelle([ott(x, y - 0.14, z, 0.38, 0.42, 0.42, { ry: g }), ott(x, y + 0.36, z, 0.48, 0.5, 0.58, { ry: g, tilt: 0.3 })], 'tint1', { sotto: true });
    fascia(l, 1.1, 1.3, 0.04, 'tint1', g);
    const [px, , pz, , pb] = lungo(l, 2.7);
    punta([[px - 0.24, 2.5, pz - pb + 0.02], [px + 0.24, 2.5, pz - pb + 0.02], [px, 2.5, pz - pb + 0.2]], [px, 3.2, pz - pb - 0.12], 'tint1');
  }
  for (const [x, z, g] of [[0.8, -0.02, 0.2], [-1.78, 0.34, -0.52]] as const) {
    const q = (a: number, zf: number, zb: number, y: number): P3[] => [[a, zf], [a, zb], [-a, zb], [-a, zf]].map(([u, v]): P3 => [x + u! * cos(g) + v! * sin(g), y, z - u! * sin(g) + v! * cos(g)]);
    pelle([q(0.38, 1.24, -0.52, 0), q(0.38, 1.24, -0.52, 0.13)], 'tint1');
    pelle([q(0.31, 1.08, -0.42, 0.1), q(0.34, 1.16, -0.46, 0.22), q(0.25, 0.36, -0.38, 0.62)]);
  }
  // Bacino e giacca: vita stretta, spalle larghe e storte rispetto ai fianchi.
  pelle([ott(0.06, 4.1, 0, 0.36, 0.36, 0.4), ott(0.1, 4.9, 0, 0.8, 0.46, 0.5, { tilt: 0.08 })], undefined, { sopra: true });
  filo(pelle([
    ott(0.12, 4.74, -0.06, 1.0, 0.56, 0.74, { tilt: 0.1 }),
    ott(0.1, 5.16, 0, 0.78, 0.46, 0.52, { tilt: 0.08 }),
    ott(0.06, 5.72, 0.02, 0.62, 0.4, 0.42, { tilt: 0.03, ry: 0.04 }),
    ott(0.02, 6.4, 0.06, 0.88, 0.54, 0.5, { ry: 0.08, tilt: -0.02 }),
    ott(0, 7.0, 0.1, 1.14, 0.62, 0.56, { ry: 0.12, tilt: -0.05 }),
    ott(-0.02, 7.44, 0.06, 1.3, 0.46, 0.52, { ry: 0.14, tilt: -0.07, c: 0.72 }),
    ott(-0.02, 7.66, 0.02, 0.62, 0.34, 0.42, { ry: 0.14 }),
    ott(0, 7.84, 0, 0.26, 0.26, 0.28),
  ]).slice(0, 6));
  // Cintura con la fibbia, un cinturone storto sui fianchi, le tasche dietro.
  pelle([ott(0.1, 5.1, 0, 0.84, 0.5, 0.57, { tilt: 0.08 }), ott(0.1, 5.3, 0, 0.78, 0.47, 0.53, { tilt: 0.08 })], 'tint1', { sotto: true, sopra: true });
  pelle([ott(0.1, 4.84, -0.04, 0.99, 0.6, 0.76, { tilt: 0.2 }), ott(0.1, 5.0, -0.03, 0.93, 0.56, 0.7, { tilt: 0.2 })], 'steel');
  scatola(-0.5, 4.56, -0.8, 0.2, 0.4, 0.11, 0.12, 'tint1');
  scatola(0.66, 4.82, -0.76, 0.15, 0.32, 0.1, -0.2, 'tint1');
  scatola(0.1, 5.08, -0.6, 0.15, 0.24, 0.05, 0, 'chalk');
  // Le falde della giacca, tirate dal vento.
  const vento = locale(unita([-0.62, -0.74, 0.26]));
  for (const [x, w, l] of [[0.52, 0.4, 1.5], [-0.3, 0.38, 1.15]] as const) {
    vivo('falda', [x, 4.86, -0.66], () => {
      const a: P3 = [x - w, 4.86, -0.66];
      const b: P3 = [x + w, 4.9, -0.7];
      const e: P3 = [x, 4.4, -0.42];
      const p: P3 = [x + vento[0] * l, 4.7 + vento[1] * l, -0.7 + vento[2] * l];
      for (const f of [[a, b, p], [a, e, p], [b, e, p], [a, b, e]]) tri(f, media([a, b, e, p]));
    });
  }
  for (const [v, dy] of [[1, -0.07], [-1, 0.07]] as const) {
    const b: P3[] = [[v * 0.9, 7.52 + dy, 0.44], [v * 0.9, 7.52 + dy, -0.5], [v * 1.16, 7.0 + dy, -0.46], [v * 1.16, 7.0 + dy, 0.42]];
    b.forEach((p, j) => tri([p, b[(j + 1) % 4]!, [v * 1.84, 7.66 + dy * 2, -0.08]], [v * 1.16, 7.24, 0]));
  }
  // Braccia: gomiti appena in fuori; al braccio in luce una fascia annodata, i capi al vento.
  const bs: Sezione[] = [[1.3, 7.22, 0, 0.35, 0.36], [1.5, 6.5, -0.1, 0.3, 0.32], [1.68, 5.84, -0.18, 0.24, 0.26], [1.74, 5.46, -0.04, 0.27, 0.28], [1.74, 4.98, 0.16, 0.2, 0.22]];
  const bd: Sezione[] = [[-1.32, 7.3, 0, 0.35, 0.36], [-1.62, 6.62, -0.12, 0.3, 0.32], [-1.9, 5.96, -0.22, 0.24, 0.26], [-2.02, 5.56, -0.06, 0.27, 0.28], [-2.1, 5.1, 0.18, 0.2, 0.22]];
  filo(arto(bs, 0.2));
  filo(arto(bd, -0.25));
  fascia(bs, 6.74, 6.5, 0.045, 'chalk', 0.2);
  [[0.95, 0.15], [0.6, 0.11]].forEach(([l, w], i) => vivo('capo', [1.5, 6.62, -0.4], () => lama([1.5, 6.62 - i * 0.06, -0.4], locale(unita([-0.8, -0.45 - i * 0.35, 0.4])), l!, w!, 0.035, 'chalk')));
  // Avambracci e mani: guanto a campana con la pinna, pugno chiuso, placca sul dorso.
  for (const [x, y, z, g, v, l] of [[1.74, 4.98, 0.16, 0.2, 1, bs], [-2.1, 5.1, 0.18, -0.3, -1, bd]] as const) {
    const p = lungo(l, y + 0.62);
    pelle([ott(x, y + 0.02, z, 0.26, 0.28, 0.28, { ry: g }), ott(p[0], y + 0.62, p[2], 0.4, 0.4, 0.45, { ry: g, tilt: v * 0.28 })], 'tint1');
    punta([[p[0] + v * 0.36, y + 0.7, p[2] + 0.22], [p[0] + v * 0.36, y + 0.7, p[2] - 0.32], [x + v * 0.25, y + 0.16, z - 0.04]], [p[0] + v * 0.8, y + 1.22, p[2] - 0.26]);
    pelle([ott(x, y - 0.74, z + 0.12, 0.2, 0.2, 0.1, { ry: g, c: 0.7 }), ott(x, y - 0.56, z + 0.17, 0.31, 0.43, 0.2, { ry: g, c: 0.7 }), ott(x, y - 0.26, z + 0.1, 0.3, 0.38, 0.27, { ry: g, c: 0.7 }), ott(x, y + 0.04, z + 0.03, 0.21, 0.24, 0.23, { ry: g, c: 0.7 })]);
    scatola(x + v * 0.3, y - 0.52, z + 0.1, 0.05, 0.34, 0.22, g, 'tint1');
  }
  // Testa girata verso destra, mento in avanti.
  const gt = -0.62;
  filo(pelle([ott(0, 7.8, 0, 0.22, 0.22, 0.24), ott(0, 8.0, 0.08, 0.25, 0.4, 0.26, { ry: gt, tiltz: -0.14 }), ott(0, 8.3, 0.06, 0.4, 0.5, 0.42, { ry: gt }), ott(0, 8.62, 0.02, 0.43, 0.45, 0.48, { ry: gt }), ott(0, 8.86, -0.04, 0.3, 0.26, 0.38, { ry: gt })]).slice(1));
  // Capelli a lame: partono dalla nuca e dalla cima, il vento li tira indietro.
  for (let i = 0; i < 9; i++) {
    const f = i / 8;
    const d = locale(unita([-0.22 - 0.95 * f, 1 - 0.8 * f, 0.05 + 0.3 * f * (i % 2 ? 1 : -0.4)]));
    const b: P3 = [d[0] * 0.24, 8.56 + d[1] * 0.22, -0.04 + d[2] * 0.24];
    vivo('ciuffo', b, () => lama(b, d, 0.75 + 1.25 * sin(PI * (0.12 + 0.8 * f)) * (i % 2 ? 0.74 : 1), 0.25, 0.13));
  }
  for (const [x, y, z, l] of [[0.5, 0.75, 0.75, 0.6], [0.9, 0.5, 0.25, 0.5]] as const) {
    const d = locale(unita([x, y, -z]));
    const b: P3 = [d[0] * 0.2, 8.6, d[2] * 0.2];
    vivo('ciuffo', b, () => lama(b, d, l, 0.2, 0.12));
  }
  // Il giro di sciarpa al collo; le code sono vive.
  pelle([ott(0, 7.52, -0.02, 0.5, 0.44, 0.52, { ry: 0.1, tilt: -0.05 }), ott(0.02, 7.78, -0.04, 0.6, 0.52, 0.64, { ry: 0.1, tilt: -0.1 }), ott(0, 8.04, -0.06, 0.46, 0.38, 0.56, { ry: 0.1, tilt: -0.12 })], 'accent');
  return { fissa, vivi, fili };
}

// ------------------------------------------------------------------ sciarpa

interface Coda {
  n: number;
  lunga: number;
  dir: P3;
  larga: number;
  fase: number;
  onda: number;
  da: number;
  z: P3;
}

const FILI = 5;
const PIEGA = [0, 1, -0.6, 0.85, 0];
const CODA = [0, 0.5, 1.15, 0.5, 0];

/**
 * Due code a griglia, cinque fili per il lungo. L'onda corre dal collo alla punta e cresce andando, la striscia si torce,
 * i fili di mezzo fanno le pieghe. Nella folata la stoffa si tende, si alza e corre più in fretta.
 */
export class Sciarpa {
  readonly geometry = new THREE.BufferGeometry();
  private readonly code: Coda[] = [];
  private readonly nodi: Float32Array;
  private readonly tri: number[] = [];

  constructor(lunghezza = 1) {
    let nodi = 0;
    for (const q of [
      { n: 14, lunga: 8.8, dir: unita([-1, 0.12, 0.22]), larga: 0.92, fase: 0, onda: 1 },
      { n: 11, lunga: 6.4, dir: unita([-1, -0.2, 0.42]), larga: 0.64, fase: 2.3, onda: 0.8 },
    ]) {
      const da = nodi;
      nodi += (q.n + 1) * FILI;
      this.code.push({ ...q, lunga: q.lunga * lunghezza, da, z: unita(cross(q.dir, [0, 1, 0])) });
      for (let i = 0; i < q.n; i++) {
        for (let j = 0; j < FILI - 1; j++) {
          const a = da + i * FILI + j;
          const b = a + FILI;
          // Ogni maglia ha un dritto e un rovescio: la stoffa si vede da tutte e due le parti.
          if ((i + j) % 2) this.tri.push(a, b, b + 1, a, b + 1, a + 1, a, b + 1, b, a, a + 1, b + 1);
          else this.tri.push(a, b, a + 1, b, b + 1, a + 1, a, a + 1, b, b, a + 1, b + 1);
        }
      }
    }
    this.nodi = new Float32Array(nodi * 3);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.tri.length * 3), 3));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.tri.length * 3), 3));
    this.muovi(this.geometry, 0, 0, 0);
  }

  /** Riscrive i vertici di `geometry` (l'originale, o la copia che ne ha fatto il kit). */
  muovi(geometry: THREE.BufferGeometry, t: number, folata: number, corsa: number): void {
    const { nodi } = this;
    for (const { n, lunga, dir: d, larga, fase, onda, da, z } of this.code) {
      const raffica = (1 + 0.28 * sin(t * 0.7 + fase)) * (1 - 0.5 * folata);
      const tt = t * 3.3 + corsa * 8.5;
      for (let i = 0; i <= n; i++) {
        const u = i / n;
        const s = u * lunga * (1 + 0.07 * folata);
        const g = pow(u, 1.15) * onda * raffica;
        const th = s * 1.3 - tt + fase;
        const frulla = u * u * (0.14 + 0.2 * folata) * sin(s * 2.3 - tt * 2.7 + fase * 2);
        const sy = g * 0.8 * sin(th) + (1.1 * u * u - 0.55 * sin(PI * u)) * (1 - 0.65 * folata) + folata * 0.8 * u + frulla;
        const sz = g * 1.05 * sin(th * 0.63 + 1.2) + frulla * 0.5;
        const giro = 0.15 + min(1, u * 3) * 0.85 * sin(th * 0.5 + 2 + fase) * (1 - 0.3 * folata);
        const ax = z[0] * sin(giro);
        const ay = cos(giro);
        const az = z[2] * sin(giro);
        const nx = d[1] * az - d[2] * ay;
        const ny = d[2] * ax - d[0] * az;
        const nz = d[0] * ay - d[1] * ax;
        const mezza = larga * (u < 0.3 ? lerp(0.34, 1, (u / 0.3) * (2 - u / 0.3)) : lerp(1, 0.62, (u - 0.3) / 0.7));
        const piega = larga * 0.34 * max(0.4, min(1, u * 3.5)) * (1 - 0.35 * folata);
        for (let j = 0; j < FILI; j++) {
          const o = (da + i * FILI + j) * 3;
          const e = (j / 2 - 1) * mezza;
          const dente = i === n ? -CODA[j]! : 0;
          const p = PIEGA[j]! * piega * (0.62 + 0.38 * sin(th * 1.4 + j * 1.9));
          nodi[o] = d[0] * s + z[0] * sz + ax * e + nx * p + d[0] * dente;
          nodi[o + 1] = d[1] * s + sy + ay * e + ny * p + d[1] * dente;
          nodi[o + 2] = d[2] * s + z[2] * sz + az * e + nz * p + d[2] * dente;
        }
      }
    }
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
    const P = position.array;
    const N = normal.array;
    const { tri } = this;
    for (let f = 0; f < tri.length; f += 3) {
      const a = tri[f]! * 3;
      const b = tri[f + 1]! * 3;
      const c = tri[f + 2]! * 3;
      const ux = nodi[b]! - nodi[a]!;
      const uy = nodi[b + 1]! - nodi[a + 1]!;
      const uz = nodi[b + 2]! - nodi[a + 2]!;
      const vx = nodi[c]! - nodi[a]!;
      const vy = nodi[c + 1]! - nodi[a + 1]!;
      const vz = nodi[c + 2]! - nodi[a + 2]!;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const l = hypot(nx, ny, nz) || 1;
      for (let j = 0; j < 3; j++) {
        const o = tri[f + j]! * 3;
        const w = (f + j) * 3;
        P[w] = nodi[o]!;
        P[w + 1] = nodi[o + 1]!;
        P[w + 2] = nodi[o + 2]!;
        N[w] = nx / l;
        N[w + 1] = ny / l;
        N[w + 2] = nz / l;
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ anello

/** Uno degli otto pezzi dell'anello, attorno all'origine: facce piane e bordi. */
export function pezzoAnello(i: number): { faccia: Faccia[]; bordo: Faccia[]; mezzo: number } {
  const k = ANELLO.raggio / 7.7;
  const a0 = (i / 8) * PI * 2 + 0.085;
  const a1 = ((i + 1) / 8) * PI * 2 - 0.085;
  const sp = 0.26 + (i % 3) * 0.05;
  const ri = (7.7 - 1.5 - (i % 2) * 0.12) * k;
  const re = (7.7 + ((i * 5) % 3) * 0.14) * k;
  const passi = 5;
  const P = (g: number, q: number, z: number): P3 => [cos(g) * q, sin(g) * q, z];
  const faccia: Faccia[] = [];
  const bordo: Faccia[] = [];
  for (let j = 0; j < passi; j++) {
    const a = lerp(a0, a1, j / passi);
    const b = lerp(a0, a1, (j + 1) / passi);
    const c = P((a + b) / 2, (ri + re) / 2, 0);
    for (const z of [sp, -sp]) faccia.push(fuori([P(a, ri, z), P(a, re, z), P(b, re, z), P(b, ri, z)], c));
    for (const r of [ri, re]) bordo.push(fuori([P(a, r, sp), P(a, r, -sp), P(b, r, -sp), P(b, r, sp)], c));
    if (j === 0) bordo.push(fuori([P(a, ri, sp), P(a, re, sp), P(a, re, -sp), P(a, ri, -sp)], c));
    if (j === passi - 1) bordo.push(fuori([P(b, ri, sp), P(b, re, sp), P(b, re, -sp), P(b, ri, -sp)], c));
  }
  return { faccia, bordo, mezzo: (a0 + a1) / 2 };
}

// ------------------------------------------------------------------ sagome di carta

type P2 = readonly [number, number];

/** Tre sagome diverse, disegnate a mano: chi cade non ha un volto. */
const SAGOME: readonly (readonly P2[])[] = [
  [[-0.62, -1.05], [0.62, -1.05], [0.54, -0.35], [0.2, -0.1], [0.36, 0.2], [0.3, 0.52], [0.52, 0.72], [0.2, 0.7], [0.16, 0.98], [-0.06, 0.72], [-0.34, 0.86], [-0.3, 0.5], [-0.36, 0.2], [-0.2, -0.1], [-0.54, -0.35]],
  [[-0.66, -1.05], [0.66, -1.05], [0.5, -0.3], [0.22, -0.14], [0.4, 0.14], [0.36, 0.5], [0.16, 0.66], [0.2, 0.9], [0, 1.0], [-0.2, 0.9], [-0.16, 0.66], [-0.36, 0.5], [-0.4, 0.14], [-0.22, -0.14], [-0.5, -0.3]],
  [[-0.56, -1.05], [0.56, -1.05], [0.6, -0.2], [0.46, 0.3], [0.3, 0.7], [0, 0.98], [-0.3, 0.7], [-0.46, 0.3], [-0.6, -0.2]],
];
const CARTONCINO: readonly P2[] = [[-0.86, -1.24], [0.9, -1.2], [0.84, 1.22], [-0.88, 1.18]];

/** Tiene la parte di poligono da un lato del taglio diagonale. */
function taglia(p: readonly P2[], lato: 1 | -1): P2[] {
  const d = ([x, y]: P2): number => (y - 0.1 - x * 0.85) * lato;
  const o: P2[] = [];
  p.forEach((q, i) => {
    const r = p[(i + 1) % p.length]!;
    if (d(q) >= 0) o.push(q);
    if (d(q) * d(r) < 0) {
      const t = d(q) / (d(q) - d(r));
      o.push([lerp(q[0], r[0], t), lerp(q[1], r[1], t)]);
    }
  });
  return o;
}

/** Mezza sagoma di carta già tagliata: il cartoncino e la figura stampata sopra. */
export function mezzaCarta(tipo: number, lato: 1 | -1): { carta: P2[]; ombra: P2[] } {
  return { carta: taglia(CARTONCINO, lato), ombra: taglia(SAGOME[tipo % SAGOME.length]!, lato) };
}
