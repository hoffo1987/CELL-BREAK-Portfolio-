import type { Region } from './carezza';
import type { Passage, Point, Station } from './carrello';
import type { Draught } from './foglie';
import { FOOT } from './ripresa';

/** Il piano di lavorazione: per ogni parte della scheda dove sta la macchina, con che luce si gira e che cosa si mette a fuoco. */

export type ShotName = 'erba' | 'campo' | 'fuoco' | 'raffica' | 'ulivo' | 'foglie' | 'pellicola' | 'monitor' | 'vento' | 'crepuscolo' | 'coda';

/** Dove sta la macchina da presa della ripresa: a 14,3 metri dall'albero, ad altezza di spiga. A riposo l'occhio di chi legge è qui. */
export const SPOT: Point = [-1.24, -0.93, 5.29];
/** La cassa con la lanterna e il ciak: dove poggia, e di quanto è girata. */
export const CASE = { x: -2.63, z: 6.84, turn: -0.3 };
/** Il ciak sulla cassa. */
const SLATE: Point = [CASE.x + 0.03, -1.06, CASE.z + 0.016];
/** La pannocchia dell'avena, a 85 centimetri dall'obiettivo. */
const OAT: Point = [-1.218, -0.81, 4.947];
const TRUNK: Point = [FOOT.x + 0.03, -0.75, FOOT.z];
const FORK: Point = [0.247, -0.55, -0.559];
/** Il monitor sul braccio della macchina da presa: lì il fuoco del nostro obiettivo non si muove, gira quello che si vede dentro. */
const SCREEN: Point = [-1.336, -0.887, 5.373];

const PLANS: Readonly<Record<ShotName, Station>> = {
  // Dentro l'erba, l'occhio a dieci centimetri da terra: gli steli sono colonne. Il carrello entra di lato.
  erba: { eye: [-0.9, -1.36, 3.3], target: [0.2, -0.45, -0.5], half: [2.9, 1.95], at: [0.2, 0.06], pivot: 0.8, from: { by: [-0.2, 0.012, 0.16], seconds: 6 } },
  // Campo lungo: la camera resta in bolla e il fotogramma sale verso il cielo.
  campo: { eye: [-1.5, -0.95, 8.6], target: [0.2, -0.5, -0.5], half: [7.2, 4.7], at: [0.3, -0.62], pivot: 1.4 },
  // Cavalletto fermo: qui si muove solo il fuoco.
  fuoco: { eye: [-1.22, -0.84, 5.305], target: [-0.49, -0.25, -0.57], half: [1.48, 1], at: [0.05, 0], pivot: 0.42 },
  // Di fianco al vento e un po' sopra l'erba: il fronte entra dal bordo sinistro, sotto il sole, e il carrello gli va dietro fino all'albero.
  raffica: { eye: [4.5, -0.34, 3.1], target: [0.2, -0.3, -0.5], half: [3.5, 2.35], at: [0.4, 0.02], pivot: 2.2, from: { by: [-0.2, -0.06, 0.24], seconds: 8 } },
  ulivo: { eye: [0.66, -1.1, 0.58], target: [0.28, 0.02, -0.55], half: [1.5, 1.19], from: { by: [-0.34, 0, 0.12], seconds: 8 } },
  foglie: { eye: [-0.35, -0.57, 0.34], target: FORK, half: [0.42, 0.29], at: [0.1, -0.1], from: { by: [-0.13, 0.02, 0.12], seconds: 5 } },
  // Il sole parte nascosto dietro il ramo: spostando la macchina di una spanna entra nella forca.
  pellicola: { eye: [-1.275, -0.487, 3.62], target: [0.2, -0.32, -0.56], half: [0.64, 0.43], from: { by: [0.16, 0, 0], seconds: 2.6 } },
  // Il monitor in primo piano e, dietro, la stessa scena dal vero: sfocata, perché qui si guarda ciò che la macchina ha già scelto.
  monitor: { eye: [-1.3109, -0.8611, 5.641], target: [-1.2923, -0.8667, 5.361], half: [0.1, 0.0676], at: [0.02, -0.13], from: { by: [0.012, 0.01, 0.07], seconds: 5 } },
  // La gru sale dalle punte dell'erba: il campo si apre sotto, tagliato dall'ombra lunga dell'albero.
  vento: { eye: [-1.5, 0.4, 5.3], target: [0.2, -0.5, -0.5], half: [3.1, 2.08], at: [-0.28, -0.32], from: { by: [0.1, -1.1, 0.2], seconds: 6 } },
  crepuscolo: { eye: [-2.95, -0.96, 7.42], target: [-0.9, -0.9, 4.4], half: [1.62, 1.05], pivot: 2.2, from: { by: [-0.05, 0.02, 0.09], seconds: 8 } },
  coda: { eye: [0.9, -1.12, 4.4], target: [0.3, 0.05, -0.5], half: [2.5, 1.7], at: [0.05, 0], pivot: 0.8, from: { by: [0, 0, -0.5], seconds: 9 } },
};

/** In verticale il fotogramma è quasi quadrato: qualche posto si stringe sul soggetto. */
const UPRIGHT: Partial<Record<ShotName, Partial<Station>>> = {
  raffica: { half: [3.4, 2.5], at: [0.3, 0.02] },
  monitor: { half: [0.068, 0.052], at: [0.52, 0.3] },
  crepuscolo: { half: [1.35, 0.9] },
};

export const plansFor = (isUpright: boolean): Readonly<Record<ShotName, Station>> =>
  isUpright ? (Object.fromEntries(Object.entries(PLANS).map(([name, plan]) => [name, { ...plan, ...UPRIGHT[name as ShotName] }])) as Record<ShotName, Station>) : PLANS;

/**
 * A riposo la camera sta a 14,3 metri dall'albero, come nella ripresa: più vicina di come la metterebbe il motore, con un obiettivo più largo.
 * `drawn` è la distanza su cui è composto il quadro: il rapporto dice quanto allargare. `at` decentra il fotogramma, in mezzi spazi liberi:
 * senza, la spiga resterebbe mezza dietro la scheda e in verticale il piede dell'albero ci finirebbe sotto.
 * `apart`: lo stesso da smontato, quando i pezzi si allargano e devono stare tutti fuori dalla scheda; `zoom` li ingrandisce.
 */
const REST = {
  wide: { reach: 0.7, drawn: 0.84, at: [0.26, 0], apart: { at: [0.33, 0], zoom: 1 } },
  upright: { reach: 0.49, drawn: 1.25, at: [0.07, 0.72], apart: { at: [0.25, 0.7], zoom: 1.25 } },
} as const;
export const restFor = (isUpright: boolean): (typeof REST)['wide' | 'upright'] => (isUpright ? REST.upright : REST.wide);

export const PASSAGES: readonly Passage<ShotName>[] = [
  // Alle spalle della macchina da presa si arriva girandole attorno.
  { between: ['pellicola', 'monitor'], by: [-0.9, 0.35, 0] },
];

interface Direction {
  /** Dove sta il sole: gradi verso destra dal fondo del set, gradi sull'orizzonte. */
  sun: readonly [azimuth: number, elevation: number];
  /** L'ora: 0 = oro, 1 = il sole nella forca, 2 = crepuscolo, 3 = ultima luce. */
  hour: number;
  /** Diaframma. */
  stop: number;
  /** Quanto si espone rispetto alla ripresa. */
  gain?: number;
  /** Quanta luce passa da foglie ed erba fuori dal controluce, 0-1. */
  scatter?: number;
  /** Il pannello riflettente fuori campo: da che parte sta il bersaglio, gradi come per il sole, e quanto rimanda. */
  bounce?: readonly [azimuth: number, elevation: number, strength: number];
  /** Quanto tira il vento tra una raffica e l'altra, 0-1: corre sul prato a onde larghe. */
  breeze?: number;
  /** I due soggetti tra cui corre il fuoco. Il primo è quello con cui si apre l'inquadratura. */
  focus: readonly [Point, Point];
}

export const DIRECTIONS: Readonly<Record<ShotName, Direction>> = {
  erba: { sun: [8, 5.5], hour: 0.2, stop: 4, focus: [[-0.25, -1.3, 2.3], FORK] },
  campo: { sun: [3, 4.4], hour: 0.4, stop: 8, focus: [TRUNK, [-1.3, -1.2, 7]] },
  fuoco: { sun: [10.9, 9], hour: 0, stop: 2, focus: [OAT, FORK] },
  raffica: { sun: [-74, 9.4], hour: 0.2, stop: 2.8, scatter: 0.12, focus: [TRUNK, [2.5, -1.2, 1.4]] },
  ulivo: { sun: [-38, 9], hour: 0.1, stop: 4, gain: 1.6, scatter: 1, bounce: [150, -30, 0.7], focus: [FORK, [0.5, 1, -0.6]] },
  foglie: { sun: [46, 7], hour: 0.3, stop: 2, gain: 1.15, scatter: 0.1, bounce: [-78, 16, 0.9], focus: [FORK, [2, 0, -3]] },
  pellicola: { sun: [18, 3.1], hour: 1, stop: 2, focus: [FORK, [-0.7, -0.8, 2]] },
  monitor: { sun: [10.9, 6], hour: 0.8, stop: 4, bounce: [172, 24, 0.22], focus: [SCREEN, SCREEN] },
  vento: { sun: [31, 5.4], hour: 0.1, stop: 5.6, scatter: 0.4, breeze: 0.5, focus: [TRUNK, [-0.6, -1.1, 3]] },
  crepuscolo: { sun: [14, -1.6], hour: 2, stop: 2, gain: 1.15, focus: [SLATE, TRUNK] },
  coda: { sun: [0, -4], hour: 3, stop: 4, gain: 1.25, focus: [TRUNK, [0.6, -1.2, 3]] },
};

export const SHOTS = Object.keys(PLANS) as ShotName[];

/** Dove passano le foglie staccate: attorno a che punto, quanto larghe, e che strada fanno mentre si vedono. */
export const DRAUGHTS: Partial<Record<ShotName, Draught>> = {
  foglie: { center: [0.05, -0.5, -0.25], spread: 0.45, run: [1.18, -0.25, -1.48] },
  ulivo: { center: [0.45, -0.2, -0.1], spread: 0.6, run: [0.3, -1.2, -0.3] },
};

/** Il pezzo di prato che la mano può pettinare. Da vicino è piccolo e fitto, dalla gru è tutto il campo e tiene il disegno più a lungo. */
const FIELD: Region = { center: [0.2, 0.9], size: 15, radius: 0.42, memory: 1.4 };
const REGIONS: Partial<Record<ShotName, Region>> = {
  erba: { center: [-0.62, 2.4], size: 3.2, radius: 0.085, memory: 1 },
  monitor: { center: [-1.24, 5], size: 4, radius: 0.12, memory: 1 },
  vento: { center: [0.2, 0.9], size: 15, radius: 0.42, memory: 7 },
};
export const regionOf = (name: ShotName | null): Region => (name && REGIONS[name]) ?? FIELD;
