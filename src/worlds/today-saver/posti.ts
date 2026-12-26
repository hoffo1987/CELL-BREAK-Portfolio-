import type { WorldShot } from '../../engine/worlds/types';
import { SLOT } from './banco';
import { onBench, YAW } from './luce';

/**
 * I posti della visita: a ogni parte della scheda il suo angolo di banco, la sua inquadratura e la sua luce.
 * I punti sono in misure del banco: x a destra, y dal vetro in su, z verso chi guarda.
 */

export const POSTI = ['livelli', 'filo', 'nastri', 'busta', 'retino', 'pagina', 'barra', 'maniglia', 'crocini'] as const;
export type Posto = (typeof POSTI)[number];

/** Dove sta ogni cosa sul vetro, e quanto è girata. */
export const DOVE = {
  nastri: { x: 4.4, z: -6.1, turn: 0 },
  busta: { x: 4.8, z: 3.7, turn: -0.1 },
  retino: { x: -4.4, z: -1.6, turn: 0.08 },
  pagina: { x: 5.6, z: -0.1, turn: 0.12 },
  registro: { x: -5.4, z: 4.3, turn: 0 },
  lentino: { x: -3.45, z: -1.7, turn: 0.14 },
} as const;

interface Shot extends WorldShot {
  distance: number;
}
interface Luogo {
  shot: Shot;
  /** Quanta luce fa il banco. */
  level: number;
  /** Diaframma, in unità della scena, e punto a fuoco: se manca è il centro dell'inquadratura. */
  aperture: number;
  sharp: readonly [number, number, number];
}

type Point = readonly [number, number, number];
const luogo = (look: Point, shot: Omit<Shot, 'look'>, light: { level?: number; aperture?: number; sharp?: Point } = {}): Luogo => ({
  shot: { look: onBench(...look), ...shot },
  level: light.level ?? 1,
  aperture: light.aperture ?? 0.05,
  sharp: onBench(...(light.sharp ?? look)),
});

export const LUOGHI: Readonly<Record<Posto, Luogo>> = {
  // Di fianco e poco sopra il vetro: i fogli si contano uno per uno, e si vede ancora che cosa c'è disegnato.
  livelli: luogo([0.2, 1.84, 0], { elevation: 0.25, orbit: 0.75, distance: 1.16, fov: 26 }, { aperture: 0.14 }),
  // A piombo, diritto con la quadrettatura: il banco è una pianta.
  filo: luogo([0.1, 0, 0.42], { elevation: 1.5, orbit: YAW, distance: 1.12, fov: 26 }, { level: 0.05, aperture: 0 }),
  nastri: luogo([DOVE.nastri.x - 0.35, 0.78, -6.5], { elevation: 0.42, orbit: 0.46, distance: 0.8, fov: 34 }, { aperture: 0.06, sharp: [DOVE.nastri.x, 0.4, -6.2] }),
  busta: luogo([DOVE.busta.x - 0.08, 0.1, DOVE.busta.z + 0.15], { elevation: 0.98, orbit: -0.1, distance: 0.95, fov: 34 }, { aperture: 0.04 }),
  retino: luogo(
    [DOVE.retino.x + 0.46, 0.35, DOVE.retino.z],
    { elevation: 0.7, orbit: -0.15, distance: 0.55, fov: 30 },
    { aperture: 0.08, sharp: [DOVE.retino.x + 0.5, 0.3, DOVE.retino.z + 0.28] },
  ),
  pagina: luogo(
    [DOVE.pagina.x + 0.08, 0.42, DOVE.pagina.z],
    { elevation: 0.6, orbit: 0.1, distance: 0.84, fov: 26 },
    { aperture: 0.06, sharp: [DOVE.pagina.x, 0.3, DOVE.pagina.z] },
  ),
  // Quasi a filo del vetro: la luce passa nel suo spessore, e la pressa sta in piedi subito dietro, tutta intera.
  barra: luogo([SLOT.x - 0.1, 1.06, 6.4], { elevation: 0.115, orbit: -0.28, distance: 0.8, fov: 38 }, { level: 0.36, aperture: 0.05, sharp: [SLOT.x, 0, 6.4] }),
  // Di tre quarti, dove si vede come funziona: l'impugnatura in primo piano, poi la molla, la traversa e i rulli.
  maniglia: luogo([0.04, 2.68, -0.32], { elevation: 0.26, orbit: -0.96, distance: 0.48, fov: 34 }, { aperture: 0.08, sharp: [-0.4, 2.7, -0.25] }),
  crocini: luogo([DOVE.registro.x - 0.1, 0, DOVE.registro.z + 0.15], { elevation: 1.02, orbit: -0.42, distance: 0.78, fov: 34 }, { aperture: 0.04 }),
};

/** Sul telefono il quadro è alto e stretto e la camera sta più indietro: qui cambia solo ciò che finirebbe coperto dalla pressa, o troppo piccolo. */
const TALL: Partial<Record<Posto, Partial<WorldShot>>> = {
  livelli: { look: onBench(0.45, 1.72, 0), elevation: 0.3, distance: 0.9 },
  // Il vetro del visore sta tutto sotto ai bottoni del sito.
  nastri: { look: onBench(DOVE.nastri.x + 0.02, 0.95, -6.4), orbit: -0.14, distance: 0.9 },
  // La pressa in mezzo, sopra alla barra: dietro alla ghigliottina prenderebbe lei il dito.
  barra: { look: onBench(SLOT.x - 0.1, 0.75, 6.4), orbit: -0.22, distance: 0.68, elevation: 0.22 },
};

/** Le inquadrature sono prese in 16:9. In una finestra più quadrata la camera arretra e tiene la stessa larghezza; oltre questo tanto ci pensa già il motore. */
const WIDE = 16 / 9;
const STEP_BACK = 1.16;

/** Le inquadrature per una finestra di queste proporzioni. */
export function shotsFor(aspect: number): Record<string, WorldShot> {
  const back = Math.min(STEP_BACK, Math.max(1, WIDE / aspect));
  return Object.fromEntries(
    POSTI.map((name) => {
      const { shot } = LUOGHI[name];
      return [name, aspect < 1 ? { ...shot, ...TALL[name] } : { ...shot, distance: shot.distance * back }];
    }),
  );
}
