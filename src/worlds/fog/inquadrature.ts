import type { Posto } from './regia';
import type { Terna } from './mappa';

/**
 * Leggendo si scende dal cielo a terra, si va in fondo al Santuario, poi si risale fino alla faccia della Luna e oltre.
 * In blocchi, tranne quelle attorno alla Luna. Vedi `regia.ts`.
 */
export const POSTI = {
  // Ad altezza d'uomo nel viale: il cartello di lato, la Luna che incombe in fondo.
  cartello: { da: [1.1, 1.5, 22.6], verso: [-0.35, 2.8, 14], fov: 38, roll: 0.012, ritto: { arretra: 1.4, fov: 75, verso: [0.13, 3.1, 14] } },
  // Voltati di spalle alla Luna: il viale vuoto, la tua ombra, le orme che vengono. Un po' dall'alto, se no le ombre si schiacciano.
  impronte: { da: [-0.1, 3.3, 13.7], verso: [-0.1, 0.5, 21.6], fov: 45, giro: Math.PI, ritto: { arretra: 1.23, fov: 77, verso: [-0.25, 0, 19.6] } },
  faro: { da: [12.3, 1.15, 0.6], verso: [8, 1.35, -5], fov: 40, giro: 0.6, ritto: { arretra: 1.1, fov: 62 } },
  // L'unica volta che si guarda dall'alto: i tre recinti di rune si leggono come una pianta.
  altari: { da: [2.2, 6, -1.6], verso: [0.4, 1.7, -26], fov: 45, giro: 0, ritto: { arretra: 1, fov: 80 } },
  volto: { misure: 'luna', da: [0.63, -0.33, 3.45], verso: [0.04, 0.18, 0.7], fov: 27, roll: -0.03, ritto: { fov: 37 } },
  taglio: { misure: 'luna', da: [-1.7, -1.35, 5.4], verso: [0.1, 0.55, 0], fov: 48, roll: 0.1, ritto: { arretra: 1.7, fov: 58, verso: [0.1, -0.05, 0] } },
  teatro: { da: [31, 1.3, 7.5], verso: [40, 0.9, 2], fov: 42, giro: 1, ritto: { arretra: 1.4, fov: 67, verso: [39.7, 1.45, 1.6] } },
  pezzi: { misure: 'luna', da: [0.95, -1.75, 2.5], verso: [0.05, -0.1, 0], fov: 52, roll: -0.08, ritto: { arretra: 1.35, fov: 66, verso: [0.05, 0.04, 0] } },
  // A pelo d'acqua, accanto al viale: di Lune ce ne sono due. Con la Luna così lontana, a sporgersi del tutto si finirebbe sotto.
  viale: { da: [4.3, 0.6, 38], verso: [0, 1.8, 0], fov: 48, giro: 0, sporge: 0.2, ritto: { arretra: 1.16, fov: 92, verso: [0, 1.6, 0] } },
} satisfies Readonly<Record<string, Posto>>;

export type NomePosto = keyof typeof POSTI;

/** Come cambia l'aria in ogni posto: quanta nebbia, da dove comincia, dove aspetta la candela. */
export const ARIA: Readonly<Record<NomePosto | '', { fitta: number; inizio: number; coltri: number; lume: Terna; acceso: number }>> = {
  '': { fitta: 1, inizio: 5, coltri: 0.55, lume: [2.2, 4.4, 15], acceso: 0.8 },
  cartello: { fitta: 1.7, inizio: 3, coltri: 0.9, lume: [-0.1, 1.2, 16.7], acceso: 1 },
  impronte: { fitta: 1.4, inizio: 5.5, coltri: 0.5, lume: [3.3, 0.8, 25.4], acceso: 0.9 },
  faro: { fitta: 1.9, inizio: 1.6, coltri: 1, lume: [5.4, 0.5, -3.2], acceso: 0.55 },
  altari: { fitta: 1.15, inizio: 6, coltri: 0.7, lume: [-1.4, 0.8, -14], acceso: 0.8 },
  volto: { fitta: 1, inizio: 3, coltri: 0.4, lume: [2.2, 5.6, 5.2], acceso: 1 },
  taglio: { fitta: 1, inizio: 6, coltri: 0.5, lume: [-4, 2, 6], acceso: 0.4 },
  teatro: { fitta: 0.8, inizio: 7, coltri: 0.25, lume: [36, 1.2, 4], acceso: 0 },
  pezzi: { fitta: 1, inizio: 4, coltri: 0.4, lume: [1.2, 3, 5], acceso: 1 },
  viale: { fitta: 1.35, inizio: 6, coltri: 0.45, lume: [-0.9, 0.95, 16.4], acceso: 1 },
};
