import type { PortfolioMode, ProjectEntry } from '../../types/project';
import { type Framing, MASK, type Screen, type Silhouette, silhouetteOf, type Square, squareOf } from '../rest';
import { composeTitle, type FittedLine, type Measure, type Shadow } from './fit';

/** Quanta larghezza usa il titolo: sul lato B le lettere sono storte e staccate, e chiedono un po' di margine. */
const ROOM: Record<PortfolioMode, number> = { main: 0.995, bsides: 0.97 };

/** Riquadro del titolo in pixel CSS, dall'angolo in alto a sinistra del palco. */
export interface TitleBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Dove sta il titolo, e da dove si guarda l'oggetto che gli sta davanti. */
export interface TitlePlace {
  box: TitleBox;
  screen: Screen;
  framing: Framing;
}

/** Metà di un varco troppo stretto, in caselle della sagoma: da lì di una lettera si vede solo una scheggia. */
const SLIT = 2;

const SIDE = MASK + 1;
const tables = new WeakMap<Silhouette, Float64Array>();

/** Ogni casella prende il valore più alto, o più basso, tra quelle che ha intorno. Oltre il bordo non c'è niente. */
function spread(cells: Uint8Array, isGrowing: boolean): Uint8Array {
  const at = (row: number, column: number): number => (row < 0 || column < 0 || row >= MASK || column >= MASK ? 0 : cells[row * MASK + column]!);
  return cells.map((_, i) => {
    for (let dy = -SLIT; dy <= SLIT; dy++) {
      for (let dx = -SLIT; dx <= SLIT; dx++) {
        if (at(Math.floor(i / MASK) + dy, (i % MASK) + dx) === (isGrowing ? 1 : 0)) return isGrowing ? 1 : 0;
      }
    }
    return isGrowing ? 0 : 1;
  });
}

/** Per ogni casella, quanta sagoma c'è sopra e a sinistra: con quattro letture si sa quanto ne copre qualsiasi riquadro. */
function tableOf(silhouette: Silhouette): Float64Array {
  const known = tables.get(silhouette);
  if (known) return known;
  const perRow = MASK / 4;
  const drawn = Uint8Array.from({ length: MASK * MASK }, (_, i) => {
    const [row, column] = [Math.floor(i / MASK), i % MASK];
    return (parseInt(silhouette.mask[row * perRow + (column >> 2)]!, 16) >> (3 - (column & 3))) & 1;
  });
  // Gli anelli della Luna sono un merletto: tra un osso e l'altro il bianco si vede, ma nessuna lettera si legge.
  const closed = spread(spread(drawn, true), false);
  const table = new Float64Array(SIDE * SIDE);
  for (let row = 0; row < MASK; row++) {
    let run = 0;
    for (let column = 0; column < MASK; column++) {
      run += closed[row * MASK + column]! | drawn[row * MASK + column]!;
      table[(row + 1) * SIDE + column + 1] = table[row * SIDE + column + 1]! + run;
    }
  }
  tables.set(silhouette, table);
  return table;
}

/** Un numero tra due caselle, e quanto manca alla prossima. */
const split = (value: number): [cell: number, rest: number] => {
  const at = Math.min(MASK, Math.max(0, value));
  const cell = Math.min(MASK - 1, Math.floor(at));
  return [cell, at - cell];
};

/** L'ombra di un oggetto sul titolo. `box` è il riquadro del titolo e `square` quello dell'immagine dell'oggetto, negli stessi pixel. */
export function shadowOn(silhouette: Silhouette, square: Square, box: TitleBox): Shadow {
  const table = tableOf(silhouette);
  const scale = MASK / square.side;
  return {
    band(top, bottom) {
      const [from, fromRest] = split((box.top + top * box.height - square.top) * scale);
      const [to, toRest] = split((box.top + bottom * box.height - square.top) * scale);
      // La frazione è sull'altezza della fascia, non sulla parte che cade dentro la sagoma.
      const tall = (bottom - top) * box.height * scale;
      const columns = new Float64Array(SIDE);
      for (let i = 0; i < SIDE; i++) {
        const high = table[from * SIDE + i]! * (1 - fromRest) + table[(from + 1) * SIDE + i]! * fromRest;
        const low = table[to * SIDE + i]! * (1 - toRest) + table[(to + 1) * SIDE + i]! * toRest;
        columns[i] = (low - high) / tall / (box.width * scale);
      }
      return (x) => {
        const [cell, rest] = split((box.left + x * box.width - square.left) * scale);
        return columns[cell]! * (1 - rest) + columns[cell + 1]! * rest;
      };
    },
  };
}

/** Il titolo di un progetto, in pixel, composto attorno al suo oggetto. In 3D e in HTML le lettere cadono negli stessi punti. */
export function composeAround({ title, titleLines, mode, artifact }: ProjectEntry, { box, screen, framing }: TitlePlace, measure: Measure): FittedLine[] {
  const width = box.width * ROOM[mode];
  const shadow = shadowOn(silhouetteOf(artifact), squareOf(screen, framing), { ...box, width });
  return composeTitle(title, titleLines, width, box.height, measure, { shadow });
}
