/** Composizione del titolo gigante: la stessa per le lettere 3D e per la versione in HTML. */

/** Altezza delle maiuscole di Anybody Black, in em. */
export const CAP = 0.675;
export const STRETCH_MIN = 50;
export const STRETCH_MAX = 150;
/** Aria tra due righe, in frazione dell'altezza disponibile. */
const LINE_GAP = 0.085;
/** Aria massima tra due lettere, in em, quando la riga alla larghezza massima non basta a riempire la fascia… */
const MAX_TRACKING = 0.34;
/** …e solo se così ci arriva quasi: due lettere sperse in una riga vuota si leggono peggio di due lettere vicine. */
const WORTH_SPACING = 0.8;

/**
 * Dietro l'oggetto la parola gli fa posto: la riga si può spezzare in due pezzi, uno per lato, e il vuoto in mezzo lo copre lui.
 * Una lettera vale per intero se se ne vede almeno `full`, niente sotto `none`; il resto sono i pesi con cui si sceglie.
 */
const LEGIBLE = { none: 0.25, full: 0.75 };
/** Una lettera persa non toglie solo sé stessa: spezza la lettura della parola. Costa anche questa parte di una lettera intera. */
const LOST = 0.5;
/** Quanto conta la superficie bianca, rispetto al leggere tutte le lettere. */
const INK = 0.4;
/** Quanto costa spezzare una riga dentro una parola o tra due, darle due larghezze diverse ai due lati, e lasciare un vuoto che l'oggetto non copre. */
const SPLIT = { letter: 0.065, word: 0.02 };
/** Una parola corta spezzata non si riconosce più: fino a tre lettere costa il triplo, da cinque in su niente di più. */
const SHORT = { from: 3, to: 5, cost: 0.13 };
const UNEVEN = 0.3;
const HOLE = 1.6;
/** Di quanto si può rimpicciolire una riga per far passare le lettere ai lati, e quanto più basse si possono fare le righe per salire sopra l'oggetto. */
const SHRINK = [1, 0.94, 0.88, 0.82, 0.76, 0.7] as const;
const HEIGHTS = [1, 0.84, 0.68] as const;
/** Passo con cui si provano le larghezze del carattere. */
const STEP = 5;
/** Il vuoto minimo tra i due pezzi, e quello che non si nota: dentro una parola, e tra due parole. In em. */
const GAP = { letter: { least: 0.02, natural: 0.06 }, word: { least: 0.1, natural: 0.3 } } as const;

/** Una riga, o uno dei suoi due pezzi. Le misure sono quelle del riquadro in cui si compone. */
export interface FittedLine {
  text: string;
  size: number;
  stretch: number;
  x: number;
  y: number;
  /** Aria in più tra una lettera e l'altra, in em. */
  tracking: number;
}

type Pair = readonly [narrow: number, wide: number];

/** Larghezze a corpo 1 con l'asse wdth al minimo e al massimo: in mezzo è lineare. */
export type Measure = (text: string) => Pair;

/** Quanto l'oggetto copre il titolo. Tutto in frazioni del riquadro. */
export interface Shadow {
  /** Una fascia tra due altezze: dà, per ogni x, quanta ombra le sta a sinistra. */
  band(top: number, bottom: number): (x: number) => number;
}

/** Valore a tre campioni (larghezza 50, 100, 150) letto a una larghezza qualsiasi. */
export function atStretch(values: readonly [number, number, number], stretch: number): number {
  const t = (stretch - 100) / 50;
  return t < 0 ? values[1] + (values[0] - values[1]) * -t : values[1] + (values[2] - values[1]) * t;
}

const widthAt = ([narrow, wide]: Pair, stretch: number): number => narrow + ((wide - narrow) * (stretch - STRETCH_MIN)) / (STRETCH_MAX - STRETCH_MIN);

interface Row {
  text: string;
  chars: string[];
  isBlank: boolean[];
  /** Le lettere vere, senza gli spazi. */
  count: number;
  whole: Pair;
  /** Quanto è larga ogni lettera da sola, e di quanto avanza con la crenatura verso la prossima. */
  width: Pair[];
  step: Pair[];
}

/** `isWhole`: la riga non si spezza, e delle singole lettere non serve sapere niente. */
function readRow(text: string, measure: Measure, isWhole: boolean): Row {
  const chars = [...text];
  const isBlank = chars.map((char) => char === ' ');
  const width = isWhole ? [] : chars.map((char) => measure(char));
  const step = width.map((own, i): Pair => {
    const next = width[i + 1];
    if (!next) return own;
    const [narrow, wide] = measure(chars[i]! + chars[i + 1]!);
    return [narrow - next[0], wide - next[1]];
  });
  return { text, chars, isBlank, count: isBlank.filter((blank) => !blank).length, whole: measure(text), width, step };
}

/** Quante lettere ha la parola che contiene quella posizione. */
function lengthAt({ isBlank }: Row, at: number): number {
  const end = isBlank.indexOf(true, at);
  return (end < 0 ? isBlank.length : end) - (isBlank.lastIndexOf(true, at) + 1);
}

interface Placed {
  /** Quanto se ne legge (0-1), quanta superficie si vede, quanto costa. */
  read: number;
  ink: number;
  cost: number;
  size: number;
  pieces: Omit<FittedLine, 'y'>[];
}

/** Il riquadro del titolo, e fin dove si può stringere il carattere. */
interface Frame {
  width: number;
  height: number;
  narrowest: number;
  shadow: Shadow | null;
}

/** Il corpo più grande con cui la riga ci sta: più stretto di `narrowest` il font non va. */
const sizeFor = (row: Row, cap: number, { width, narrowest }: Frame): number => Math.min(cap / CAP, width / widthAt(row.whole, narrowest));

function fitRow(row: Row, size: number, y: number, frame: Frame): Placed {
  const { width, height, narrowest, shadow } = frame;
  const { isBlank, count } = row;
  const n = row.chars.length;
  const [narrow, wide] = row.whole;
  // Il carattere di ripiego ha una larghezza sola: senza `|| 1` sarebbe 0/0, e la riga sparirebbe.
  const stretch = Math.min(STRETCH_MAX, Math.max(narrowest, STRETCH_MIN + ((width / size - narrow) / (wide - narrow || 1)) * (STRETCH_MAX - STRETCH_MIN)));
  const used = widthAt(row.whole, stretch) * size;
  const spare = Math.max(1, n - 1) * size;
  let tracking = Math.min(MAX_TRACKING, Math.max(0, (width - used) / spare));
  if (used + tracking * spare < width * WORTH_SPACING) tracking = 0;
  const whole = { text: row.text, size, stretch, x: 0, tracking };
  if (!shadow) return { read: 0, ink: (Math.min(width, used) * size * CAP) / (width * height), cost: 0, size, pieces: [whole] };

  let shade = shadow.band(y / height, (y + size * CAP) / height);
  /** La metà alta e quella bassa della riga, da sole. */
  let halves = [0, 0.5].map((from) => shadow.band((y + size * CAP * from) / height, (y + size * CAP * (from + 0.5)) / height));
  /** La parte di una lettera che l'oggetto non copre. Ai lati la lettera non riempie tutto il suo riquadro. */
  const seen = (x: number, w: number, by = shade): number => 1 - (by((x + w * 0.96) / width) - by((x + w * 0.04) / width)) / ((w * 0.92) / width);
  /** Quanto se ne riconosce: conta la metà messa peggio. Una R senza la gamba è una P, una E senza il piede è una F. */
  const clear = (x: number, w: number): number => Math.min(seen(x, w, halves[0]), seen(x, w, halves[1]));
  const legible = (share: number): number => {
    const t = Math.min(1, Math.max(0, (share - LEGIBLE.none) / (LEGIBLE.full - LEGIBLE.none)));
    return (t * t * (3 - 2 * t) * (1 + LOST) - LOST) / count;
  };

  // La riga intera, come se l'oggetto non ci fosse.
  let best: Placed = { read: 0, ink: 0, cost: 0, size, pieces: [whole] };
  let at = 0;
  for (let i = 0; i < n; i++) {
    const w = widthAt(row.width[i]!, stretch) * size;
    if (!isBlank[i]) {
      const share = seen(at, w);
      best.read += legible(clear(at, w));
      best.ink += (share * w * size * CAP) / (width * height);
    }
    at += (widthAt(row.step[i]!, stretch) + tracking) * size;
  }
  let score = best.read + INK * best.ink;

  // In due pezzi. Per ogni larghezza: dove finiscono le prime lettere partendo da sinistra, dove cominciano le ultime partendo da destra, e quanto se ne vede.
  const stops = Math.floor((STRETCH_MAX - narrowest) / STEP) + 1;
  const cell = (stop: number, i: number): number => stop * (n + 1) + i;
  const heads = { at: new Float64Array(stops * (n + 1)), read: new Float64Array(stops * (n + 1)), ink: new Float64Array(stops * (n + 1)) };
  const tails = { at: new Float64Array(stops * (n + 1)), read: new Float64Array(stops * (n + 1)), ink: new Float64Array(stops * (n + 1)) };
  for (const shrink of SHRINK) {
    const body = size * shrink;
    const tall = (body * CAP) / height;
    // Nemmeno leggendola tutta si farebbe meglio di così.
    if (1 + INK * tall - SPLIT.word <= score) break;
    shade = shadow.band(y / height, y / height + tall);
    halves = [0, 0.5].map((from) => shadow.band(y / height + tall * from, y / height + tall * (from + 0.5)));
    for (let stop = 0; stop < stops; stop++) {
      const s = narrowest + stop * STEP;
      let [x, read, ink] = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        const w = widthAt(row.width[i]!, s) * body;
        if (!isBlank[i] && x < width) {
          const share = seen(x, w);
          read += legible(clear(x, w));
          ink += (share * w * tall) / width;
        }
        const to = cell(stop, i + 1);
        [heads.at[to], heads.read[to], heads.ink[to]] = [x + w, read, ink];
        x += widthAt(row.step[i]!, s) * body;
      }
      [x, read, ink] = [width, 0, 0];
      for (let i = n - 1; i >= 0; i--) {
        const w = widthAt(row.width[i]!, s) * body;
        x -= widthAt(row.step[i]!, s) * body;
        if (!isBlank[i] && x > -w) {
          const share = seen(x, w);
          read += legible(clear(x, w));
          ink += (share * w * tall) / width;
        }
        const from = cell(stop, i);
        [tails.at[from], tails.read[from], tails.ink[from]] = [x, read, ink];
      }
    }
    for (let from = 1; from < n; from++) {
      if (isBlank[from]) continue;
      // Lo spazio tra due parole sparisce nel vuoto dietro l'oggetto.
      const isWord = isBlank[from - 1]!;
      const to = isWord ? from - 1 : from;
      if (to === 0) continue;
      const { least, natural } = isWord ? GAP.word : GAP.letter;
      const split = isWord ? SPLIT.word : SPLIT.letter + SHORT.cost * Math.min(1, Math.max(0, (SHORT.to - lengthAt(row, from)) / (SHORT.to - SHORT.from)));
      for (let a = 0; a < stops; a++) {
        const head = cell(a, to);
        const end = heads.at[head]!;
        if (end > width) break;
        for (let b = 0; b < stops; b++) {
          const tail = cell(b, from);
          const start = tails.at[tail]!;
          if (start - end < least * body) break;
          const read = heads.read[head]! + tails.read[tail]!;
          const ink = heads.ink[head]! + tails.ink[tail]!;
          let cost = split + (UNEVEN * Math.abs(a - b) * STEP) / (STRETCH_MAX - STRETCH_MIN);
          if (read + INK * ink - cost <= score) continue;
          const covered = shade(start / width) - shade(end / width);
          cost += HOLE * Math.max(0, (start - end - natural * body) / width - covered);
          if (read + INK * ink - cost <= score) continue;
          score = read + INK * ink - cost;
          const pieces = [
            { text: row.chars.slice(0, to).join(''), size: body, stretch: narrowest + a * STEP, x: 0, tracking: 0 },
            { text: row.chars.slice(from).join(''), size: body, stretch: narrowest + b * STEP, x: start, tracking: 0 },
          ];
          best = { read, ink, cost, size: body, pieces };
        }
      }
    }
  }
  return best;
}

interface Composition {
  score: number;
  lines: FittedLine[];
}

/** Le righe una sotto l'altra. Se c'è l'oggetto davanti si provano anche più basse: quelle sotto salgono e gli escono da dietro. */
function stackRows(rows: readonly Row[], frame: Frame): Composition {
  const { height, shadow } = frame;
  const gap = rows.length > 1 ? height * LINE_GAP : 0;
  const full = (height - gap * (rows.length - 1)) / rows.length;
  const letters = rows.reduce((sum, { count }) => sum + count, 0);
  let best: Composition = { score: -Infinity, lines: [] };
  const place = (index: number, y: number, score: number, lines: FittedLine[]): void => {
    const row = rows[index];
    if (!row) {
      if (score > best.score) best = { score, lines };
      return;
    }
    let before = 0;
    for (const share of shadow && rows.length > 1 ? HEIGHTS : [1]) {
      const size = sizeFor(row, full * share, frame);
      // Una riga già al minimo della larghezza non cambia abbassandola.
      if (size === before) continue;
      before = size;
      const { read, ink, cost, size: body, pieces } = fitRow(row, size, y, frame);
      place(index + 1, y + body * CAP + gap, score + ((read - cost) * row.count) / letters + INK * ink, [...lines, ...pieces.map((piece) => ({ ...piece, y }))]);
    }
  };
  place(0, 0, 0, []);
  return best;
}

/**
 * Una riga o quelle indicate dal progetto. Senza niente davanti vince la composizione che copre più superficie;
 * dietro un oggetto quella di cui si leggono tutte le lettere, e poi la più grande. `narrowest` = quanto si può stringere il carattere.
 */
export function composeTitle(
  title: string,
  titleLines: readonly string[] | undefined,
  width: number,
  height: number,
  measure: Measure,
  { narrowest = STRETCH_MIN, shadow = null }: { narrowest?: number; shadow?: Shadow | null } = {},
): FittedLine[] {
  const frame = { width, height, narrowest, shadow };
  const stack = (rows: readonly string[]): Composition =>
    stackRows(
      rows.map((row) => readRow(row, measure, shadow === null)),
      frame,
    );
  const one = stack([title]);
  if (!titleLines) return one.lines;
  const more = stack(titleLines);
  return more.score > one.score * (shadow ? 0.96 : 1.02) ? more.lines : one.lines;
}

/** Rumore stabile per lettera, -1..1: sul lato B la stessa parola è sempre storta nello stesso modo. */
export function wildness(text: string, index: number): number {
  const seed = Math.sin((text.charCodeAt(index) + 1) * 12.9898 + index * 78.233) * 43758.5453;
  return Number(((seed - Math.floor(seed)) * 2 - 1).toFixed(3));
}
