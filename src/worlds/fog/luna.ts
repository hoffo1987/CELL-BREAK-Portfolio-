import type * as THREE from 'three/webgpu';

/** Le misure della Luna Pallida, dal generatore della mod (raggio del corpo 1), nella scala del portfolio. */
export const SCALA = 0.94;
export const ANELLI = 7;
/** Il taglio passa dal centro, tra l'occhio destro e la bocca. */
export const TAGLIO = (62.5 * Math.PI) / 180;

export const OCCHI = [
  { x: -0.37 * SCALA, y: 0.3 * SCALA, r: 0.205 * SCALA, lato: -1 },
  { x: 0.37 * SCALA, y: 0.31 * SCALA, r: 0.188 * SCALA, lato: 1 },
] as const;

/** Etichetta del comando del taglio quando la Luna è già in due: la scrive l'oggetto, la riconosce la scheda. */
export const RICUCI = 'Ricuci la Luna';

const INCLINAZIONE = [11, -8, 6.5, -9, 7, -5, 4] as const;

/** Anello `k`, dal più esterno (0, il VII) al più interno (6, il I). */
export function anello(k: number): { raggio: number; inclinazione: number; asse: number; spessore: number } {
  return {
    raggio: (1.15 + 0.115 * (ANELLI - 1 - k)) * SCALA,
    inclinazione: (INCLINAZIONE[k]! * Math.PI) / 180,
    asse: ((k * 51 + 17) * Math.PI) / 180,
    spessore: (0.0235 + 0.0015 * (ANELLI - 1 - k)) * SCALA,
  };
}

/** Lo stato vivo della Luna: lo scrive l'oggetto, lo legge il mondo (materia, cielo, rune, pannello). */
export interface StatoLuna {
  /** Quanti anelli sono rotti, 0-7. */
  rotti: number;
  /** Secondi dall'ultima rottura. */
  dallaRottura: number;
  /** Quanto è aperta la bocca, 0-1. */
  bocca: number;
  /** Secondi dal taglio, -1 se è intera. */
  dalTaglio: number;
  /** 0 = metà ancora accostate, 1 = arrivate in fondo. */
  scivolo: number;
  /** Luce degli occhi, 0-1. */
  occhi: number;
  /** 1 mentre si regge lo sguardo. */
  sguardo: number;
  /** Direzione dei due occhi in radianti: yaw e pitch del sinistro, poi del destro. */
  mira: THREE.Vector4;
  /** Dove sta la Luna sullo schermo, -1..1: lo aggiorna il mondo, nella base è al centro. */
  centro: THREE.Vector2;
  /** Uscendo dal mondo: lo sguardo si lascia, anche col bottone ancora premuto, e la Luna si ricompone in silenzio. */
  congeda(): void;
}

export const statoLuna = (root: THREE.Object3D): StatoLuna => root.userData.luna as StatoLuna;

export const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
