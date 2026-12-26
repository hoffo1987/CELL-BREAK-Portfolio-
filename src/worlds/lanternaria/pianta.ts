/**
 * Dove stanno le cose sul tavolo. Le misure di case, dado e gancio ripetono quelle dell'oggetto, che non le esporta;
 * il resto è ciò che il mondo aggiunge. Coordinate del disco: x a destra, z verso chi guarda, il prato è a zero.
 */

/** Quota del prato nel mondo. */
export const GROUND = -1.02;

export interface HousePlan {
  readonly at: readonly [x: number, z: number];
  /** Lati, altezza delle pareti e del tetto, in celle. */
  readonly size: readonly [number, number];
  readonly wall: number;
  readonly rise: number;
  readonly ridge: 'x' | 'z';
  /** Dove esce il fumo, se c'è un focolare: x, quota, z. */
  readonly chimney?: readonly [number, number, number];
}

/** Nell'ordine dell'oggetto: `tetto0`, `tetto1`… */
export const HOUSES: readonly HousePlan[] = [
  { at: [0.408, -0.753], size: [6, 5], wall: 2.8, rise: 2.3, ridge: 'x' },
  { at: [-1.089, 0.29], size: [4, 4], wall: 2.2, rise: 1.68, ridge: 'x', chimney: [-1.161, 0.563, 0.453] },
  { at: [0.862, 0.064], size: [4, 5], wall: 2.2, rise: 1.68, ridge: 'z', chimney: [1.07, 0.561, 0.181] },
  { at: [-0.817, -0.526], size: [4, 4], wall: 2.2, rise: 1.68, ridge: 'x', chimney: [-0.979, 0.538, -0.598] },
];
/** Le case sono dritte sulla griglia del gioco, e chi guarda sta a nord-est. */
export const HOUSE_TURN = -Math.PI * 0.75;

export const DIE = { x: 0.62, z: 1.18, radius: 0.27 } as const;
/** Il palo dietro al borgo e il braccio che porta la lanterna sopra la piazza. */
export const POLE = { z: -1.8, reach: 1.86, top: 1.66 } as const;

/** Il falò della compagnia, sul prato fra le due strade. */
export const FIRE = { x: -0.24, z: 1.07 } as const;

/** Il mobile sotto il disco, dal bordo ai piedi. Il prato è a zero. */
export const TABLE = {
  /** Raggio del mobile: il bordo sporge. */
  radius: 1.62,
  /** Fascia dei cassetti. */
  frieze: { top: -0.4, bottom: -0.66 },
  /** Dove si aprono le ante, e dentro c'è la cripta. */
  hall: { top: -0.69, bottom: -1.97 },
  plinth: -2.14,
  floor: -4.38,
} as const;
/** Il cassetto delle miniature: verso da cui esce, in radianti da chi guarda. */
export const DRAWER = Math.PI / 6;

/** Un rettangolo sul prato: centro, giro, mezzi lati (di traverso, in avanti). */
export interface Plot {
  readonly x: number;
  readonly z: number;
  readonly turn: number;
  readonly half: readonly [across: number, along: number];
}
/** L'ingresso della cripta, davanti al bosco di destra. */
export const CRYPT: Plot = { x: 1.1, z: 0.98, turn: -0.38, half: [0.19, 0.14] };
export const GARDEN: Plot = { x: 0.74, z: 0.7, turn: -Math.PI / 4, half: [0.17, 0.125] };
export const CART: Plot = { x: 0.4, z: 0.4, turn: 0.62, half: [0.09, 0.14] };
/** Lo stagno segue il bordo del tavolo: i mezzi lati sono i semiassi. */
export const POND: Plot = { x: -0.56, z: 1.4, turn: -0.385, half: [0.2, 0.145] };
/** Il ponticello, in fondo alla strada che esce dal borgo. */
export const BRIDGE: Plot & { rise: number } = { x: -1.09, z: 1.0, turn: -0.863, half: [0.085, 0.17], rise: 0.05 };
/** Il ruscello nasce fra i sassi, passa sotto il ponte e arriva allo stagno. */
export const STREAM: readonly (readonly [x: number, z: number])[] = [[-1.38, 0.7], [-1.27, 0.83], [-1.09, 1], [-0.93, 1.17], [-0.77, 1.27], [-0.62, 1.36]];
export const LAMPS: readonly (readonly [x: number, z: number, turn: number])[] = [[0.235, 0.66, -1.2], [-0.56, 0.5, 1.4], [-1.0, 0.72, 1.9]];

/** Dove cade nel borgo un punto del rettangolo, detto in misure vere dal suo centro. */
export const outOf = ({ x, z, turn }: Plot, across: number, along: number): readonly [x: number, z: number] =>
  [x + Math.cos(turn) * across + Math.sin(turn) * along, z - Math.sin(turn) * across + Math.cos(turn) * along];

/** Il conto inverso: coordinate di un punto dentro al rettangolo, da -1 a 1 sui bordi. */
export function within({ x, z, turn, half }: Plot, px: number, pz: number): readonly [across: number, along: number] {
  const [dx, dz] = [px - x, pz - z];
  return [(dx * Math.cos(turn) - dz * Math.sin(turn)) / half[0], (dx * Math.sin(turn) + dz * Math.cos(turn)) / half[1]];
}
