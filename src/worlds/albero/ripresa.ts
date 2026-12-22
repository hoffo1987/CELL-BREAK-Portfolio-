import * as THREE from 'three/webgpu';

/** Ciò che l'oggetto racconta al mondo, fotogramma per fotogramma. Sta in `root.userData.ripresa`. */
export interface Ripresa {
  /** 0 = a fuoco la spiga, 1 = a fuoco l'ulivo. */
  focus: number;
  /** 0 = sole alto tra i rami, 1 = nella biforcazione. */
  sun: number;
  /** Secondi da quando è partita la raffica. */
  age: number;
  /** Piega dell'ulivo e della spiga lungo il vento, dalle rispettive molle. */
  tree: number;
  oat: number;
}

/** Scala del plastico: unità per metro dell'originale. */
export const SCALE = 0.42;
/** Il piede dell'ulivo. */
export const FOOT = new THREE.Vector3(0.2, -1.2, -0.5);
/** Il piede della spiga d'avena in primo piano. */
export const STALK = new THREE.Vector3(-1.42, -1.42, 1.5);
/** Il sole all'inizio, nel varco sotto la chioma, e nella biforcazione: il disco disegnato della base sta dietro l'albero. */
export const SUN_HIGH = new THREE.Vector3(0.01, 0.12, -1.2);
export const SUN_FORK = new THREE.Vector3(0.23, -0.31, -1.2);
/**
 * Lo stesso arrivo dentro il mondo, dove il sole è all'infinito: il punto sta nella forca, alla sua profondità,
 * così il disco le resta dentro anche quando la scheda sposta la camera di lato.
 */
export const SUN_GAP = new THREE.Vector3(0.18, -0.13, -0.56);

/** Direzione del vento dell'originale, sul piano. */
export const WIND = new THREE.Vector2(0.62, -0.78).normalize();
/** Il fronte parte davanti all'obiettivo e ci mette circa un secondo e mezzo dalla spiga all'albero, come nella ripresa. */
export const FRONT_SPEED = 1.6;
export const FRONT_START = -2.3;

/** Secondi che il fronte impiega ad arrivare in un punto. */
export const frontDelay = (x: number, z: number): number => Math.max(0, (x * WIND.x + z * WIND.y - FRONT_START) / FRONT_SPEED);

/** Forza della raffica `since` secondi dopo il suo arrivo: sale di colpo, tiene, si spegne. */
export function gust(since: number): number {
  if (since <= 0) return 0;
  const rise = Math.min(1, since / 0.35);
  return rise * rise * (3 - 2 * rise) * Math.exp(-Math.max(0, since - 1.1) * 1.15);
}
