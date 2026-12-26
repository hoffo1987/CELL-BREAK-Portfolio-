import type { Calc } from './calcolo';
import type { Emotion } from './onde';

/**
 * Le forme del fascio, in unità del sito (10 = altezza dello schermo sul piano del marchio, che sta nell'origine).
 * Ogni formula serve due volte: ai vertici sulla scheda video e alla mano, che deve sapere dove passa ogni striscia.
 * Per questo è scritta con le operazioni di `Calc`, che valgono sia per i nodi sia per i numeri.
 */

export const STRIPS = 72;
const TAU = Math.PI * 2;

export const FORM = { vortice: 0, coccarde: 1, festa: 2, righe: 3, controluce: 4, onde: 5, quadretti: 6, rullo: 7, libro: 8, piattina: 9 } as const;
export type Form = (typeof FORM)[keyof typeof FORM];

/** Le operazioni di `calcolo.ts`, più i numeri fissi delle strisce. */
export interface StripCalc<N> extends Calc<N> {
  /** Numero fisso della striscia o del nastro `i`, da 0 a 1. */
  chance(i: N, channel: 0 | 1 | 2 | 3): N;
  /** Posto di una striscia nella tenda in controluce: vedi `VEIL`. */
  veil(i: N, channel: 0 | 1 | 2 | 3): N;
}

/** Ciò che cambia a ogni fotogramma e da cui dipendono le forme. */
export interface Stage<N> {
  time: N;
  /** Giro in più dato dalle spinte. */
  flow: N;
  /** Occhio di chi guarda la posa di riposo: il vortice e la coccarda gli stanno in asse. */
  eyeX: N;
  eyeY: N;
  eyeZ: N;
  /** Mezza larghezza dello schermo. */
  wide: N;
  /** Raggio del buco del vortice. */
  core: N;
  /** Secondi da quando sono partite le stelle filanti. */
  age: N;
  /** Quanto è stretto il rullo: 0 = pagina appena curvata, 1 = arrotolata. */
  roll: N;
  /** L'asse del rullo stretto: dove passa a z = 0 e quanto si sposta con z. Va dall'occhio al marchio, così la carta non attraversa mai chi guarda. */
  bore: readonly N[];
  /** Pagine voltate. */
  leaf: N;
  /** Quanto si gonfia ognuna delle quattro onde, 0-1. */
  loud: readonly N[];
  /** Quante strisce del foglio sono affondate nella carta, 0-1: prima le colonne, poi le righe. */
  bare: readonly N[];
  medals: readonly Medal<N>[];
  /** Il connettore sul retro della piastra, e due suoi versi: di traverso e all'indietro. */
  plug: Axis<N>;
  side: Axis<N>;
  back: Axis<N>;
}
type Axis<N> = readonly [N, N, N];
interface Medal<N> {
  x: N;
  y: N;
  z: N;
  r: N;
  turn: N;
}

/** Un punto di una striscia: centro, direzione della larghezza (non normalizzata), mezza larghezza. */
export interface Strand<N> {
  x: N | number;
  y: N | number;
  z: N | number;
  wx: N | number;
  wy: N | number;
  wz: N | number;
  hw: N | number;
}
type Shape = <N>(m: StripCalc<N>, g: Stage<N>, i: N, s: N, out: Strand<N>) => void;

// ---------------------------------------------------------------- le tre del comando «Cambia forma», dal sito (`src/filigrana/wgsl.ts`)

/** Il vortice dell'accesso: le strisce escono dal fondo e si aprono attorno al marchio come le lame di un diaframma. */
const vortice: Shape = (m, g, i, s, out) => {
  const u = m.sub(m.mul(m.add(i, 0.5), 2 / STRIPS), 1);
  const an = m.once(m.add(m.mul(u, Math.PI), m.mul(m.pow(s, 0.8), 2.5), m.mul(g.time, 0.045), g.flow));
  const z = m.once(m.add(m.mul(m.pow(s, 0.85), 8.4), -7.2, m.mul(m.sin(m.add(m.mul(an, 2), m.mul(g.time, 0.2))), 0.5)));
  const near = m.div(m.sub(g.eyeZ, z), g.eyeZ);
  const r = m.once(m.add(m.mul(g.core, near), m.mul(m.max(10.5, m.mul(g.wide, 1.7)), m.pow(s, 1.35))));
  const [c, n] = [m.once(m.cos(an)), m.once(m.sin(an))];
  // La lama sta sempre di traverso alla sua corsa: se le due direzioni coincidono la striscia si strappa.
  const blade = m.once(m.add(m.mul(m.sin(m.add(m.mul(an, 3), m.mul(s, 4), m.mul(g.time, -0.25))), 0.28), 0.9, m.atan(m.div(3.57, r))));
  const flat = m.once(m.cos(blade));
  const lean = m.once(m.div(z, g.eyeZ));
  out.x = m.add(m.mul(g.eyeX, lean), m.mul(c, r));
  out.y = m.add(m.mul(g.eyeY, lean), m.mul(n, r));
  out.z = z;
  out.wx = m.sub(m.mul(c, 0.2), m.mul(n, flat));
  out.wy = m.add(m.mul(n, 0.2), m.mul(c, flat));
  out.wz = m.sin(blade);
  // In fondo nascono a punta: un capo tagliato dritto si vedrebbe attorno al marchio.
  out.hw = m.mul(m.add(m.mul(r, 0.049), 0.03), 64 / STRIPS, m.ease(-0.015, 0.2, s));
};

/** Dove cominciano la seconda e la terza coccarda. */
export const MEDAL_STARTS = [0, 36, 54, STRIPS] as const;

/** Le coccarde del podio: pieghe a ventaglio. */
const coccarde: Shape = (m, g, i, s, out) => {
  const [, second, third] = MEDAL_STARTS;
  const pick = (of: (medal: Medal<typeof i>) => typeof i) => m.less(i, second - 0.5, of(g.medals[0]!), m.less(i, third - 0.5, of(g.medals[1]!), of(g.medals[2]!)));
  const j = m.once(m.sub(i, m.less(i, second - 0.5, 0, m.less(i, third - 0.5, second, third))));
  const count = m.less(i, second - 0.5, 36, 18);
  const an = m.once(m.add(m.mul(m.div(j, count), TAU), pick((medal) => medal.turn)));
  const r = m.once(m.mul(pick((medal) => medal.r), m.add(m.mul(s, 0.9), 0.1)));
  const zig = m.sub(m.mul(m.fract(m.mul(j, 0.5)), 4), 1);
  const [c, n] = [m.once(m.cos(an)), m.once(m.sin(an))];
  out.x = m.add(pick((medal) => medal.x), m.mul(c, r));
  out.y = m.add(pick((medal) => medal.y), m.mul(n, r));
  out.z = m.add(pick((medal) => medal.z), m.mul(s, s, 0.35), m.mul(m.sin(m.add(m.mul(g.time, 0.5), m.mul(an, 3))), 0.05));
  out.wx = m.mul(n, -1);
  out.wy = c;
  out.wz = m.mul(zig, 0.95);
  out.hw = m.mul(m.div(r, count), Math.PI * 1.36);
};

/** Strisce per ogni stella filante. */
export const PER_STREAMER = 6;
export const STREAMERS = STRIPS / PER_STREAMER;

/** Le stelle filanti di una consegna: nastri che escono arricciati da dietro il marchio e corrono ai bordi. */
const festa: Shape = (m, g, i, s, out) => {
  const b = m.once(m.floor(m.div(m.add(i, 0.01), PER_STREAMER)));
  const v = m.once(m.sub(m.mul(m.add(i, 0.5, m.mul(b, -PER_STREAMER)), 2 / PER_STREAMER), 1));
  const [h1, h2] = [m.once(m.chance(b, 1)), m.once(m.chance(b, 2))];
  const born = m.once(m.max(m.add(g.age, -0.35, m.mul(h1, -0.3)), 0));
  const e = m.once(m.mul(s, m.sub(1, m.mul(m.exp(m.mul(born, -2.6)), m.cos(m.mul(born, 3.4)), 0.55))));
  const way = m.once(m.add(m.mul(m.add(b, m.mul(m.sub(h1, 0.5), 0.45)), TAU / STREAMERS), 0.12, m.mul(m.sin(m.add(m.mul(g.time, 0.21), b)), 0.04)));
  const wheel = m.once(m.add(m.mul(h2, 0.45), 0.35));
  const an = m.once(m.add(way, m.mul(wheel, m.sub(e, 0.45))));
  const long = m.once(m.add(m.mul(m.min(m.div(g.wide, m.max(m.abs(m.cos(way)), 0.01)), m.div(5, m.max(m.abs(m.sin(way)), 0.01))), 1.12), 1.8));
  const r = m.once(m.add(m.mul(long, e), 0.7));
  const rise = m.once(m.add(m.mix(0.2, 2.6, m.chance(b, 3)), 3.4));
  const [c, n] = [m.once(m.cos(an)), m.once(m.sin(an))];
  // Asse del nastro e due direzioni attorno a cui si arriccia.
  const side = m.once(m.mul(r, wheel));
  const [ax, ay, az] = [m.once(m.sub(m.mul(c, long), m.mul(n, side))), m.once(m.add(m.mul(n, long), m.mul(c, side), m.mul(e, -1.6))), rise];
  const across = m.once(m.sqrt(m.add(m.mul(ax, ax), m.mul(ay, ay), 1e-6)));
  const size = m.once(m.sqrt(m.add(m.mul(across, across), m.mul(az, az))));
  const [dx, dy, dz] = [m.once(m.div(ax, size)), m.once(m.div(ay, size)), m.once(m.div(az, size))];
  const [px, py] = [m.once(m.div(ay, across)), m.once(m.div(m.mul(ax, -1), across))];
  const spin = m.mul(m.add(m.mul(h1, 0.2), 0.22), m.less(h2, 0.5, -1, 1), g.time);
  const ph = m.once(m.add(m.mul(m.pow(e, 0.82), m.mul(long, m.add(m.mul(h2, 0.24), 0.66)), TAU), m.mul(b, 1.7), spin, m.mul(g.flow, 2)));
  const curl = m.once(m.mix(0.16, m.add(m.mul(h1, 0.62), 0.66), m.ease(0, 0.8, e)));
  const [cp, sp] = [m.once(m.cos(ph)), m.once(m.sin(ph))];
  const ox = m.once(m.add(m.mul(px, cp), m.mul(py, dz, sp)));
  const oy = m.once(m.sub(m.mul(py, cp), m.mul(px, dz, sp)));
  const oz = m.once(m.mul(m.sub(m.mul(px, dy), m.mul(py, dx)), sp));
  const band = m.once(m.add(m.mul(curl, 0.36), 0.13));
  const at = m.once(m.mul(v, band));
  // Ogni striscia sta un soffio più fuori della vicina: a filo, i bordi si mangerebbero a vicenda.
  const out1 = m.once(m.add(curl, m.mul(v, 0.03)));
  out.x = m.add(m.mul(c, r), m.mul(ox, out1), m.mul(dx, at));
  out.y = m.add(m.mul(n, r), m.mul(e, e, -0.8), m.mul(oy, out1), m.mul(dy, at));
  out.z = m.add(m.sub(m.mul(rise, e), 3.8), m.mul(oz, out1), m.mul(dz, at));
  out.wx = m.add(dx, m.mul(ox, v, 0.1));
  out.wy = m.add(dy, m.mul(oy, v, 0.1));
  out.wz = m.add(dz, m.mul(oz, v, 0.1));
  out.hw = m.mul(band, 1.08 / PER_STREAMER, m.ease(-0.02, 0.08, s));
};

// ---------------------------------------------------------------- quelle che arrivano leggendo

/** Altezza del foglio steso sotto al marchio, per le righe e per i quadretti. */
export const PAGE_Y = -4.75;

/** Righe di quaderno viste rasoterra: una pianura fino all'orizzonte. */
const righe: Shape = (m, g, i, s, out) => {
  const z = m.once(m.sub(m.sub(10.5, m.mul(i, 0.62)), m.mul(i, i, 0.0115)));
  const far = m.once(m.sub(15, z));
  const x = m.once(m.add(m.mul(far, 0.27), m.mul(m.sub(s, 0.5), m.add(m.mul(far, 2.6), 20))));
  // Il vento: un'onda lunga che cresce verso il fondo e una corta che la attraversa.
  const long = m.once(m.add(m.mul(x, 0.21), m.mul(z, 0.17), m.mul(g.time, -0.5)));
  const short = m.once(m.add(m.mul(x, 0.47), m.mul(z, -0.29), m.mul(g.time, 0.8)));
  const tall = m.once(m.add(m.mul(m.abs(z), 0.016), 0.16));
  // E i cerchi che si allargano da sotto il marchio.
  const away = m.once(m.sqrt(m.add(m.mul(x, x), m.mul(z, z), 0.5)));
  const ring = m.mul(m.sin(m.sub(m.mul(away, 1.5), m.mul(g.time, 1.7))), m.exp(m.mul(away, -0.17)), 0.2);
  out.x = x;
  out.y = m.add(m.mul(m.sin(long), tall), m.mul(m.sin(short), 0.09), ring, PAGE_Y + 0.5);
  out.z = z;
  out.wx = 0;
  out.wy = m.sub(m.mul(m.cos(long), tall, 0.17), m.mul(m.cos(short), 0.026));
  out.wz = 1;
  out.hw = m.add(m.mul(i, 0.0032), 0.15);
};

/** La luce entra da qui: è l'azimut della finestra, `KEY` in `luce.ts`. */
export const SUN_SIDE = Math.atan2(-0.5, 0.8);
const [AWAY_X, AWAY_Z] = [Math.sin(SUN_SIDE), Math.cos(SUN_SIDE)];
const VEIL_LENGTH = 24;

/** Il foglio in controluce: righe stese tra la finestra e chi guarda da dietro al marchio. */
const controluce: Shape = (m, g, i, s, out) => {
  const along = m.once(m.add(m.veil(i, 0), m.mul(m.sub(s, 0.5), VEIL_LENGTH)));
  const y = m.once(m.veil(i, 1));
  const breath = m.once(m.add(m.mul(along, 0.33), m.mul(y, 0.21), m.mul(g.time, 0.55)));
  const depth = m.once(m.add(m.veil(i, 2), m.mul(m.sin(breath), 0.2)));
  // A destra dello schermo si va verso −x: da questa parte il mondo è allo specchio.
  out.x = m.add(m.mul(along, -AWAY_Z), m.mul(depth, AWAY_X));
  out.y = y;
  out.z = m.add(m.mul(along, AWAY_X), m.mul(depth, AWAY_Z));
  out.wx = m.mul(m.cos(breath), 0.042 * AWAY_X);
  out.wy = 1;
  out.wz = m.mul(m.cos(breath), 0.042 * AWAY_Z);
  out.hw = m.veil(i, 3);
};

/** Le quattro emozioni, nell'ordine in cui il fascio si divide. */
export const EMOTIONS: readonly Emotion[] = ['riconosco', 'bellissima', 'ridere', 'commosso'];
export const PER_WAVE = STRIPS / EMOTIONS.length;

/** Altezza dell'onda di un'emozione, −1..1: le stesse formule di `onde.ts`. */
function height<N>(m: Calc<N>, group: N, x: N): N {
  const riconosco = m.sin(m.mul(x, TAU / 24));
  const bloom = m.once(m.sin(m.mul(x, Math.PI / 48)));
  const bellissima = m.mul(m.sin(m.mul(x, TAU / 16)), m.add(m.mul(bloom, bloom, 0.78), 0.22));
  const ridere = m.sub(m.mul(m.abs(m.sin(m.mul(x, Math.PI / 12))), 2), 1);
  const f = m.once(m.fract(m.div(x, 48)));
  const commosso = m.mul(m.sin(m.mul(x, TAU / 6)), m.exp(m.mul(f, -2.4)), m.min(m.mul(f, 14), 1));
  return m.less(group, 1.5, m.less(group, 0.5, riconosco, bellissima), m.less(group, 2.5, ridere, commosso));
}

/** Le onde vanno oltre i due bordi dello schermo: a sinistra si allontanano, e ce ne vuole di più. */
const WAVES = { from: -21.5, long: 40 } as const;
/** Mezza larghezza di un nastro, e quanto l'onda corre in diagonale da un bordo all'altro. */
const [RIBBON, SKEW] = [1.7, 2.4];
/** Quanto si alza l'onda. */
const SWELL = 0.85;

/** Quattro nastri, uno per emozione, che passano sotto al marchio con la loro forma d'onda. */
const onde: Shape = (m, g, i, s, out) => {
  const group = m.once(m.floor(m.div(m.add(i, 0.01), PER_WAVE)));
  const v = m.once(m.sub(m.mul(m.add(i, 0.5, m.mul(group, -PER_WAVE)), 2 / PER_WAVE), 1));
  const x = m.once(m.add(m.mul(s, WAVES.long), WAVES.from));
  const point = m.once(m.add(m.mul(x, 3.4), m.mul(v, SKEW), m.mul(g.time, -3.4), m.mul(group, 31)));
  const loud = m.once(m.less(group, 1.5, m.less(group, 0.5, g.loud[0]!, g.loud[1]!), m.less(group, 2.5, g.loud[2]!, g.loud[3]!)));
  // Come nella scheda, ai capi l'onda si posa sullo zero: là in fondo, vista di taglio, si spezzerebbe in scalini.
  const tall = m.once(m.mul(m.add(m.mul(loud, 0.55), 1), SWELL, m.ease(WAVES.from + 1, WAVES.from + 10, x)));
  // I due bordi della striscia stanno sull'onda, non sulla sua tangente: così combaciano con quelli della vicina.
  const edge = SKEW / PER_WAVE;
  const [low, high] = [m.once(height(m, group, m.sub(point, edge))), m.once(height(m, group, m.add(point, edge)))];
  const rise = m.once(m.mul(m.sub(high, low), tall));
  // Dove l'onda è ripida le strisce corrono di sbieco e la loro larghezza vera si riduce: senza, si accavallano.
  const steep = m.once(m.mul(rise, 3.4 / (2 * edge)));
  const pitch = (RIBBON * 2) / PER_WAVE;
  out.x = x;
  out.y = m.add(m.mul(group, -2.5), -3.4, m.mul(m.add(low, high), 0.5, tall));
  out.z = m.add(m.mul(v, RIBBON), m.mul(group, 0.9), -1.2);
  out.wx = 0;
  out.wy = rise;
  out.wz = pitch;
  out.hw = m.mul(m.sqrt(m.add(m.div(m.mul(rise, rise), m.add(m.mul(steep, steep), 1)), pitch * pitch)), 0.47);
};

/**
 * Un foglio A5 a quadretti da cinque millimetri ha 30 colonne e 42 righe: sono proprio 72 strisce.
 * Le unità sono quelle del sito, il centro è nel mondo del foglio steso.
 */
export const COLUMNS = 30;
export const SQUARE = 0.3375;
export const PAPER = { w: COLUMNS * SQUARE, h: (STRIPS - COLUMNS) * SQUARE, x: 0, z: 3.1 } as const;

/** Il foglio non è mai del tutto piano: respira appena, e l'angolo vicino a chi scrive si alza. */
export function sheetLift<N>(m: Calc<N>, x: N | number, z: N | number): N {
  const corner = m.once(m.max(m.sub(m.sub(m.div(m.sub(z, PAPER.z), PAPER.h / 2), m.div(m.sub(x, PAPER.x), PAPER.w / 2)), 1.12), 0));
  return m.add(m.mul(corner, corner, 1.5), m.mul(m.sin(m.add(m.mul(x, 0.55), m.mul(z, 0.38))), 0.05));
}

/**
 * Il foglio a quadretti: trenta strisce per un verso e quarantadue per l'altro, tessute sopra e sotto.
 * Scegliendo un'altra carta quelle di troppo affondano nel foglio, da un capo all'altro e una dopo l'altra.
 */
const quadretti: Shape = (m, g, i, s, out) => {
  const isColumn = (yes: typeof i | number, no: typeof i | number): typeof i => m.less(i, COLUMNS - 0.5, yes, no);
  const place = m.once(m.mul(m.sub(i, isColumn((COLUMNS - 1) / 2, COLUMNS + (STRIPS - COLUMNS - 1) / 2)), SQUARE));
  const run = m.once(m.mul(m.sub(s, 0.5), isColumn(PAPER.h - 0.1, PAPER.w - 0.1)));
  const x = m.once(m.add(isColumn(place, run), PAPER.x));
  const z = m.once(m.add(isColumn(run, place), PAPER.z));
  const weave = m.mul(m.sin(m.mul(m.add(m.div(run, SQUARE), i, isColumn(0, 1)), Math.PI)), 0.012);
  const turn = m.mul(isColumn(m.div(i, COLUMNS), m.div(m.sub(i, COLUMNS), STRIPS - COLUMNS)), 0.35);
  const sunk = m.ease(0, 0.09, m.sub(m.mul(isColumn(g.bare[0]!, g.bare[1]!), 1.45), m.add(m.sub(1, s), turn)));
  out.x = x;
  out.y = m.add(weave, sheetLift(m, x, z), PAGE_Y + 0.045, m.mul(sunk, -0.2));
  out.z = z;
  out.wx = isColumn(1, 0);
  out.wy = 0;
  out.wz = isColumn(0, 1);
  out.hw = 0.016;
};

/**
 * La pagina che si arrotola, vista da dentro: ogni riga è una spirale attorno all'asse che va verso chi guarda.
 * Le righe cominciano tutte alla stessa altezza e il primo lembo si stacca dal giro di sotto: è il bordo della pagina.
 */
const rullo: Shape = (m, g, i, s, out) => {
  const turns = m.once(m.mix(0.8, 2.7, g.roll));
  const an = m.once(m.add(m.mul(s, turns, TAU), m.mul(g.roll, -2.2), m.mul(g.time, -0.12)));
  const lip = m.once(m.mul(m.exp(m.mul(s, turns, -14)), -0.7));
  const r = m.once(m.add(m.mix(7.5, 4.5, g.roll), m.mul(s, m.mix(2.5, 1.7, g.roll)), m.mul(m.sin(m.add(m.mul(i, 0.16), m.mul(g.time, 0.7))), 0.06), lip));
  const [x, y, z] = [m.once(m.mul(m.cos(an), r)), m.once(m.mul(m.sin(an), r)), m.once(m.sub(m.mul(i, 0.31), 11.5))];
  // L'asse pende verso il marchio. I giri gli stanno di traverso: solo così i lembi delle righe si uniscono in un bordo dritto.
  const [leanX, leanY] = [m.once(m.mul(g.bore[2]!, g.roll)), m.once(m.mul(g.bore[3]!, g.roll))];
  out.x = m.add(x, m.mul(g.bore[0]!, g.roll), m.mul(leanX, z));
  out.y = m.add(y, m.mul(g.bore[1]!, g.roll), m.mul(leanY, z));
  out.z = m.sub(m.sub(z, m.mul(x, leanX)), m.mul(y, leanY));
  out.wx = leanX;
  out.wy = leanY;
  out.wz = 1;
  out.hw = 0.15;
};

/** Costa del libro, sotto al marchio, lunghezza di una pagina e sua mezza altezza. */
export const SPINE_Y = -5.1;
export const PAGE = 6.6;
export const PAGE_HALF = 4.3;
export const BOOK_Z = 0.9;

/** Il libro aperto: le pagine partono dalla costa, si posano ai due lati e ogni tanto una passa da destra a sinistra. */
const libro: Shape = (m, g, i, s, out) => {
  const q = m.once(m.fract(m.add(m.div(i, STRIPS), m.mul(g.leaf, 1 / STRIPS))));
  // Nelle due pile le pagine stanno strette, in mezzo si aprono a ventaglio.
  const fan = m.once(m.add(m.mul(q, 0.36), m.mul(m.ease(0.4, 0.6, q), Math.PI - 0.42), 0.03));
  const [tipX, tipY] = [m.once(m.mul(m.cos(fan), PAGE)), m.once(m.mul(m.sin(fan), PAGE))];
  const root = m.once(m.mul(m.sub(0.5, q), 1.5));
  const [a, b, c] = [m.once(m.mul(m.sub(1, s), m.sub(1, s))), m.once(m.mul(s, m.sub(1, s), 2)), m.once(m.mul(s, s))];
  out.x = m.add(m.mul(a, root), m.mul(b, m.add(m.mul(tipX, 0.34), m.mul(root, 0.6))), m.mul(c, tipX));
  out.y = m.add(m.mul(b, m.add(m.mul(tipY, 0.42), 1.5)), m.mul(c, tipY), m.mul(m.sin(m.add(m.mul(g.time, 0.6), m.mul(i, 0.35))), m.mul(c, 0.05)), SPINE_Y);
  out.z = BOOK_Z;
  out.wx = 0;
  out.wy = 0;
  out.wz = 1;
  out.hw = PAGE_HALF;
};

/** Il cavo piatto: dietro la piastra le strisce stanno serrate in un connettore, poi scendono e si aprono verso chi guarda. */
const PLUG_HALF = 0.62;
const CABLE_END = [-11, -7.4, -9.6] as const;
const CABLE_SAG = [-1.2, -5.4, -4] as const;
/** Mezza larghezza in fondo, per verso. */
const CABLE_SPREAD = [4.6, 0.5, -4.4] as const;
const piattina: Shape = (m, g, i, along, out) => {
  const u = m.once(m.sub(m.mul(m.add(i, 0.5), 2 / STRIPS), 1));
  // La curva prosegue oltre il suo ultimo punto: i capi tagliati restano fuori dallo schermo.
  const s = m.once(m.mul(along, 1.2));
  const t = m.once(m.sub(1, s));
  const [a, b, c, d] = [m.once(m.mul(t, t, t)), m.once(m.mul(t, t, m.mul(s, 3))), m.once(m.mul(t, s, m.mul(s, 3))), m.once(m.mul(s, s, s))];
  const open = m.once(m.mul(m.ease(0, 1, s), s));
  const sway = m.once(m.mul(m.sin(m.add(m.mul(s, 7), m.mul(u, 1.8), m.mul(g.time, -0.6))), m.ease(0.05, 0.6, s), 0.16));
  const axis = (k: 0 | 1 | 2): [typeof i, typeof i] => {
    const wide = m.once(m.mix(m.mul(g.side[k], PLUG_HALF), CABLE_SPREAD[k], open));
    const root = m.mul(g.plug[k], a);
    const lean = m.mul(m.add(g.plug[k], m.mul(g.back[k], 2.7)), b);
    return [m.add(root, lean, m.add(m.mul(c, CABLE_SAG[k]), m.mul(d, CABLE_END[k])), m.mul(wide, u)), wide];
  };
  const [[x, wx], [y, wy], [z, wz]] = [axis(0), axis(1), axis(2)];
  out.x = x;
  out.y = m.add(y, sway);
  out.z = z;
  out.wx = wx;
  out.wy = wy;
  out.wz = wz;
  out.hw = m.mul(m.sqrt(m.add(m.mul(wx, wx), m.mul(wy, wy), m.mul(wz, wz))), 0.98 / STRIPS);
};

export const SHAPES: readonly Shape[] = [vortice, coccarde, festa, righe, controluce, onde, quadretti, rullo, libro, piattina];

/** Lunghezza di una striscia in ogni forma: serve a non deformare le parole. */
export const LENGTHS: readonly number[] = [16, 6, 12, 30, VEIL_LENGTH, WAVES.long, PAPER.h, 48, PAGE * 1.1, 17];
/** Le forme in cui i fili di rame si allargano quanto le altre strisce, per non lasciare fessure: carta, o lamina di rame. */
export const WHOLE: readonly number[] = [0, 1, 0, 0, 0, 1, 0, 0, 1, 1];
export const FOIL: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
/** Com'è lavorata la carta: 1 = pieghettata, −1 = scritta a inchiostro, 0 = solo filigrana. */
export const SKIN: readonly number[] = [0, 1, 0, 0, 0, 0, 0, -1, -1, 0];

// ---------------------------------------------------------------- numeri fissi delle strisce

let seed = 4711;
const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Quattro numeri per striscia: tinta, e tre a caso. Le tinte sono sparse in modo regolare: a caso farebbero grumi. */
type Chance = readonly [number, number, number, number];
export const CHANCES: readonly Chance[] = Array.from({ length: STRIPS }, (_, i) => [(i * 0.6180339 + 0.21) % 1, random(), random(), random()]);
/** Un filo di rame ogni sei strisce, mai in fila. */
export const isWire = (i: number): boolean => i % 6 === [2, 4, 1, 5, 3, 0, 2, 5, 1, 4, 0, 3][Math.floor(i / 6)];

/** Righe del foglio in controluce: scostamento, altezza, profondità e mezza larghezza di ogni striscia. */
export const VEIL: readonly (readonly [number, number, number, number])[] = layVeil();

function layVeil(): [number, number, number, number][] {
  const rows: [number, number, number, number][] = Array.from({ length: STRIPS }, () => [0, 0, 0, 0]);
  // Alte e basse come in un manifesto: la frase grande ogni tanto, le altre attorno.
  const sizes = [0.3, 0.3, 0.52, 0.3, 0.38, 0.3, 0.72, 0.3, 0.38, 0.3, 0.52, 0.3];
  let y = -10;
  let line = 0;
  for (let i = 0; i < STRIPS; i++) {
    const isNear = i % 3 !== 2;
    if (isNear) {
      // I fili di rame (un quinto della larghezza) tengono distanti due righe, senza lasciare finestre.
      const hw = isWire(i) ? 0.12 : sizes[line % sizes.length]!;
      const room = isWire(i) ? 0.045 : hw;
      y += room;
      // Ogni riga copre appena la precedente, come le tegole: a filo si vedrebbe luce tra l'una e l'altra.
      // Di sbieco se ne vede molta più a destra che a sinistra: la riga è spostata da quella parte.
      rows[i] = [((line * 0.37) % 1) + 5.3, y, line % 2 ? -4.7 : -4.76, hw];
      y += room - 0.03;
      line += 1;
    } else rows[i] = [15 + ((i * 0.61) % 1) * 3, ((i / STRIPS) * 2 - 1) * 9.5, 1.5 + ((i * 0.37) % 1) * 2.4, 0.4 + ((i * 0.73) % 1) * 0.3];
  }
  return rows;
}
