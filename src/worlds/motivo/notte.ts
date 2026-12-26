import type * as THREE from 'three/webgpu';

/** Quello che l'oggetto e il suo mondo sanno della stessa notte. Lo scrive l'oggetto, il mondo lo legge. */
export interface Notte {
  /** 0 = nessun volto, poi ardere, andare, restare, chiamare. */
  volto: number;
  /** Il volto di prima, finché il nuovo è in volo. */
  prima: number;
  /** Avanzamento dello scambio: 1 = posato. */
  volo: number;
  /** Secondi da quando il volto si è posato. */
  posato: number;
  /** "restare" in viaggio verso la luna: 1 = ce l'ha lei. */
  dono: number;
  /** Quanto pesa ogni verbo adesso, 0-1: è la tinta che scende sul mantello e arriva al cielo. */
  verbi: Float32Array;
  passi: number;
  /** I passi, con la calma di una cosa pesante: 0-1. */
  vicina: number;
  /** Secondi da quando la luna si è staccata; Infinity se è al suo posto. */
  caduta: number;
  /** Sale a 1 quando la luna ha avuto "restare". */
  alba: number;
  tempo: number;
  /** Fiamme delle candele, 0-1. */
  fiamme: Float32Array;
  /** Dove guarda la luna: imbardata e beccheggio. */
  sguardo: { x: number; y: number };
  /** 0 aperti, 1 chiusi. */
  palpebre: number;
  inMondo: boolean;
  /** La scena del mondo: dice all'oggetto dove lo stanno disegnando. */
  palco: THREE.Object3D | null;
  /** I gruppi che si muovono, per nome: il mondo ci veste sopra i pezzi veri. */
  nodi: ReadonlyMap<string, THREE.Object3D>;
  entra(): void;
  esci(): void;
}

export const VERBI = ['ardere', 'andare', 'restare', 'chiamare'] as const;
/** I passi di una notte: tante candele sulla corona, tanti nodi sul filo della luna. */
export const PASSI = 8;

/** I tempi della caduta corta, in secondi: sono quelli del gioco. */
export const CADE = { stacca: 0.1, frena: 0.44, cede: 0.47, urto: 0.5, copre: 0.99, torna: 1.4, fine: 2.24 } as const;

const rampa = (a: number, b: number, t: number): number => Math.min(1, Math.max(0, (t - a) / (b - a)));

/** Quanta strada ha fatto, 0-1: parte, si ferma un attimo come se non ce la facesse, poi cede. */
export function quotaCaduta(t: number): number {
  if (t < CADE.stacca) return 0;
  if (t < CADE.frena) return 0.84 * rampa(CADE.stacca, CADE.frena, t) ** 2;
  if (t < CADE.cede) return 0.84 + 0.05 * rampa(CADE.frena, CADE.cede, t);
  if (t < CADE.copre) return 0.89 + 0.11 * rampa(CADE.cede, CADE.urto, t) ** 2;
  // Dietro il nero la luna è già tornata su.
  return 1 - rampa(CADE.copre, 1.12, t);
}

/** Il nero che copre tutto dopo l'urto e poi si riapre. Con meno movimento la luna non cade: è una dissolvenza lenta e basta. */
export function nero(t: number, isFermo: boolean): number {
  if (t === Infinity) return 0;
  if (isFermo) return rampa(0, 1, t) * (1 - rampa(1.14, CADE.fine, t));
  return rampa(0.55, CADE.copre, t) ** 1.6 * (1 - rampa(1.12, 1.9, t) ** 0.8);
}
