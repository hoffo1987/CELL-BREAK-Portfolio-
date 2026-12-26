import { useSyncExternalStore } from 'react';
import { CHOICES } from './bench';

/**
 * Ciò che la scheda e la scena decidono insieme: le voci dei menu, la linea di confronto, i difetti da togliere.
 * Un oggetto solo, nuovo a ogni cambio, così React sa quando ridisegnare e la scena lo legge senza abbonarsi.
 */
export interface Settings {
  /** FSR acceso: spento, si vede il disegno a piena risoluzione. */
  isOn: boolean;
  /** Nitidezza, 0-4. */
  sharpness: number;
  /** Anti-Lag 2, nel menu di FF7 Remake. Qui è solo la sua voce. */
  isLagLow: boolean;
  /** Posto in `MODES` della modalità in uso. La cambia il selettore: vedi `wanted`. */
  mode: number;
  /** Modalità chiesta: il selettore ci arriva uno scatto alla volta. */
  wanted: number | null;
  /** Dove si vuole la linea di confronto, 0-1. Nulla = dove la mette l'inquadratura. */
  split: number | null;
  /** Correzioni provate sul fantasma: le prime `TRIES` non bastano, quella dopo lo toglie. */
  tries: number;
  /** La versione che rompeva l'immagine è stata scartata. */
  isDropped: boolean;
  /** Il posto per cui dalla scheda si è chiesto di lanciare il comando che visita le dimensioni: parte quando la camera ci arriva. */
  launchAt: 'corridoio' | 'notte' | null;
  /** Quante volte dalla scheda si è passato il turno tra OpenGL e DirectX 12. */
  turns: number;
  /** Quante volte si è toccato un pezzo nell'elenco: anche quello già nominato torna in mano. */
  calls: number;
  /** Nella notte dei 1.750 errori il comando è già partito. */
  isLaunched: boolean;
  /** Di chi è il turno: 0 = OpenGL, 1 = DirectX 12. */
  turn: number;
  /** Il nome dell'inquadratura in cui ci si trova, vuoto a riposo. */
  place: string;
}

/** Correzioni che giravano senza errori e non toglievano il fantasma. */
export const TRIES = 5;

const START: Settings = {
  isOn: true, sharpness: 2, isLagLow: true, mode: 1, wanted: null, split: null,
  tries: 0, isDropped: false, launchAt: null, turns: 0, calls: 0,
  isLaunched: false, turn: 0, place: '',
};
let current = START;
const listeners = new Set<() => void>();

export const settings = (): Settings => current;

export function change(patch: Partial<Settings>): void {
  if (Object.entries(patch).every(([key, value]) => current[key as keyof Settings] === value)) return;
  current = { ...current, ...patch };
  for (const listener of listeners) listener();
}

/** Uscendo dal mondo tutto torna come all'inizio, tranne la modalità: quella la tiene il selettore. */
export const resetSettings = (): void => change({ ...START, mode: current.mode });

/** Quale delle sei scelte di FF7 Remake è in uso, o è appena stata chiesta. */
export const choiceNow = ({ isOn, wanted, mode }: Settings): number => (isOn ? CHOICES.findIndex(({ index }) => index === (wanted ?? mode)) : 0);
export const choose = (i: number): Partial<Settings> => {
  const { index } = CHOICES[i]!;
  return index === undefined ? { isOn: false, wanted: null } : { isOn: true, wanted: index };
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useSettings = (): Settings => useSyncExternalStore(subscribe, settings);
