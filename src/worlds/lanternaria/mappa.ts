import { CELL } from './borgo';

/**
 * La mappa oltre il tavolo. La leggono la scena, che ne fa terra e acqua, e la scheda, che la incide:
 * per questo qui non c'è niente di 3D. Coordinate della griglia: x verso destra in fondo, z verso destra davanti, il tavolo al centro.
 */
export type Spot = readonly [x: number, z: number];

/** Un pezzo è largo 32 celle, come quelli veri. */
export const SIDE = 32 * CELL;
/** I pezzi, contati dal tavolo. */
export const PIECES: readonly Spot[] = [[0, 0], [1, 0], [2, 0], [3, 0], [0, -1], [1, -1], [2, -1], [3, -1], [1, 1], [2, 1], [2, -2]];

/** Durata della salita e distanza fra un pezzo e l'altro, in secondi. */
export const RISE = 0.95;
export const GAP = 0.19;

export const VILLAGE: Spot = [4.7, 0.45];
export const LAKE = { x: 4.05, z: -1.15, half: [0.78, 0.5] } as const;
export const RUINS: Spot = [8.6, -4.4];
export const TOWER: Spot = [9.15, 0.95];
/** Le case: tetto dell'oggetto da usare, posto, giro. */
export const HOMES = [[1, 4.05, 1.02, -0.4], [2, 5.3, 1.08, 0.3], [3, 5.62, -0.22, 1.9], [1, 4.0, -0.18, 2.5], [3, 4.25, -3.7, 0.7], [2, 8.35, 0.75, 2.3]] as const;

export const RIVER: readonly Spot[] = [
  [14.3, -4.2], [12.2, -4], [10.27, -3.65], [9.1, -3.4], [8, -2.75], [7.75, -2.05], [7.5, -1.4], [6.75, -1.05], [6.16, -1.05], [5.55, -1.05], [4.7, -1.2],
];
export const ROAD: readonly Spot[] = [
  [1.7, -0.6], [2.05, -0.6], [2.7, -0.5], [3.6, 0.2], [4.7, 0.45], [5.6, 0.4], [6.16, 0.35],
  [6.8, 0.3], [8.2, 0.05], [9.5, -0.35], [10.27, -0.4], [11.2, -0.5], [12.6, -1.4],
];
export const LANE: readonly Spot[] = [[4.7, 0.45], [5.15, -0.1], [5.3, -0.7], [5.3, -1.1], [5.2, -1.6], [4.9, -2.05], [4.6, -2.6], [4.4, -3.5]];

/** Dove comincia la spiaggia, a ogni x. */
export const beachAt = (x: number): number => 2.62 - Math.sin(x * 1.1) * 0.22;

/** A che punto della fila nasce ogni pezzo. Lo stesso numero dà sempre lo stesso ordine, qui e nella scheda. */
export function orderOf(seed: number): readonly number[] {
  const draw = (i: number): number => {
    const value = Math.sin((i + 1) * 12.9898 + (seed + 1) * 78.233) * 43758.5453;
    return value - Math.floor(value);
  };
  const row = PIECES.map((_, i) => i).sort((a, b) => draw(a) - draw(b));
  return PIECES.map((_, i) => row.indexOf(i));
}
