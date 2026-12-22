/** Le misure del giardino, in cubi. Le usano sia l'oggetto della base sia il mondo a cubi fini, che così combaciano. */

/** Lato di un cubo e quota di mezzo, per stare nei ±1.9 del palco. */
export const VOXEL = 0.0432;
export const MIDDLE = 24.5;

/** Da cubi a unità della scena. */
export const toScene = (x: number, y: number, z: number): [number, number, number] => [x * VOXEL, (y - MIDDLE) * VOXEL, z * VOXEL];

/** Quota dell'erba. */
export const GROUND = 3;
/** Asse della pagoda. */
export const AXIS = { x: 3, z: -5 };
export const TORII = { x: -3, z: 18 };
export const POLE = { x: 17, z: 7, top: 35 };
/** Il salto d'acqua: colonna, piano e quota. */
export const FALL = { x0: -21, x1: -19, z: -5, y: 18 };

/** I ciliegi stanno a parte: sono il comando delle stagioni. */
export const CHERRIES = [
  { x: -22, z: 17, size: 1.05 },
  { x: 16, z: 23, size: 0.76 },
  { x: -19, z: -14, size: 0.64 },
  { x: -30, z: 0, size: 0.6 },
] as const;

export interface Tier {
  /** Mezzo lato delle pareti, altezza delle pareti, mezzo lato del tetto. */
  wall: number;
  height: number;
  roof: number;
}

/** Le misure della grande pagoda, dal basso. */
export const TIERS: readonly Tier[] = [
  { wall: 6, height: 6, roof: 11 },
  { wall: 5, height: 4, roof: 10 },
  { wall: 5, height: 4, roof: 10 },
  { wall: 4, height: 4, roof: 9 },
  { wall: 3, height: 4, roof: 8 },
];
export const RINGS = 6;
export const SLOPE = 0.5;
/** Primo cubo sopra il basamento. */
export const PAGODA_BASE = 6;

/** Quota da cui parte ogni piano, più quella della guglia. */
export const FLOORS: readonly number[] = TIERS.reduce<number[]>(
  (floors, { height, roof }, i) => {
    const eave = floors[i]! + height + 1;
    const next = TIERS[i + 1];
    floors.push(next ? eave + Math.floor((roof - next.wall - 1) * SLOPE) + 1 : eave + Math.floor(roof * SLOPE) + 1);
    return floors;
  },
  [PAGODA_BASE],
);

/** Quota del cubo più alto della guglia. */
export const SUMMIT = FLOORS[TIERS.length]! + 3 + RINGS * 2 + 4;
