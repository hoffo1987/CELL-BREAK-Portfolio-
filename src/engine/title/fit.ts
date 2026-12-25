/** Composizione del titolo gigante: la stessa per le lettere 3D e per la versione in HTML. */

/** Altezza delle maiuscole di Anybody Black, in em. */
export const CAP = 0.675;
export const STRETCH_MIN = 50;
export const STRETCH_MAX = 150;
/** Aria tra due righe, in frazione dell'altezza disponibile. */
const LINE_GAP = 0.085;

export interface FittedLine {
  text: string;
  size: number;
  stretch: number;
  y: number;
}

/** Larghezze a corpo 1 con l'asse wdth al minimo e al massimo: in mezzo è lineare. */
export type Measure = (text: string) => readonly [narrow: number, wide: number];

/** Valore a tre campioni (larghezza 50, 100, 150) letto a una larghezza qualsiasi. */
export function atStretch(values: readonly [number, number, number], stretch: number): number {
  const t = (stretch - 100) / 50;
  return t < 0 ? values[1] + (values[0] - values[1]) * -t : values[1] + (values[2] - values[1]) * t;
}

function fitLines(lines: readonly string[], width: number, height: number, measure: Measure, narrowest: number): { fitted: FittedLine[]; ink: number } {
  const gap = lines.length > 1 ? height * LINE_GAP : 0;
  const cap = (height - gap * (lines.length - 1)) / lines.length;
  let y = 0;
  let ink = 0;
  const fitted = lines.map((text) => {
    const [narrow, wide] = measure(text);
    let size = cap / CAP;
    const wanted = width / size;
    const stretch = STRETCH_MIN + ((wanted - narrow) / (wide - narrow)) * (STRETCH_MAX - STRETCH_MIN);
    // Più stretto di così il font non va: si rimpicciolisce il corpo.
    if (stretch < narrowest) size = width / (narrow + ((wide - narrow) * (narrowest - STRETCH_MIN)) / (STRETCH_MAX - STRETCH_MIN));
    const line = { text, size, stretch: Math.min(STRETCH_MAX, Math.max(narrowest, stretch)), y };
    y += size * CAP + gap;
    ink += size * CAP * Math.min(width, wide * size);
    return line;
  });
  return { fitted, ink };
}

/** Una riga o quelle indicate dal progetto: vince la composizione che copre più superficie. `narrowest` = quanto si può stringere il carattere. */
export function composeTitle(title: string, titleLines: readonly string[] | undefined, width: number, height: number, measure: Measure, narrowest = STRETCH_MIN): FittedLine[] {
  const options = [[title], titleLines ?? [title]].map((option) => fitLines(option, width, height, measure, narrowest));
  return options.reduce((best, option) => (option.ink > best.ink * 1.02 ? option : best)).fitted;
}

/** Rumore stabile per lettera, -1..1: sul lato B la stessa parola è sempre storta nello stesso modo. */
export function wildness(text: string, index: number): number {
  const seed = Math.sin((text.charCodeAt(index) + 1) * 12.9898 + index * 78.233) * 43758.5453;
  return Number(((seed - Math.floor(seed)) * 2 - 1).toFixed(3));
}
