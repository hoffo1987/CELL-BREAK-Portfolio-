import { circlePoints } from '../../engine/artifacts/kit';
import type { SlotName } from '../../engine/palette';
import type { Motif } from './objectives';
import { curve, type Pt, waveRow } from './shapes';

/**
 * La faccia della medaglia, a strati di cartoncino: lo smalto e i motivi di riserva di Glyphs.cs.
 * Le stesse sagome si estrudono nell'oggetto e si dipingono nel cartiglio.
 */

/** Ritaglia una sagoma alla quota `z`. */
export type Cut = (points: Pt[], slot: SlotName, z: number, holes?: Pt[][], depth?: number) => void;

/** Dove stanno smalto e motivo rispetto al centro della medaglia: y e z. */
export const ENAMEL_AT = [0, -0.04] as const;
export const MOTIF_AT = [0.02, 0.05] as const;

/** Da sbloccare, i raggi hanno la tinta del fondo: si vedono solo in rilievo. */
export function enamel(cut: Cut, isBlank = false): void {
  cut(circlePoints(0.9, 64), 'tint1', 0, [], 0.05);
  for (let i = 0; i < 14; i++) {
    const a = ((i + 0.5) / 14) * Math.PI * 2;
    const at = (r: number, da: number): Pt => [Math.sin(a + da) * r, Math.cos(a + da) * r];
    cut([at(0.42, -0.05), at(0.87, -0.1), at(0.87, 0.1), at(0.42, 0.05)], isBlank ? 'tint1' : 'accent', 0.03, [], 0.03);
  }
  // Il mare in basso, tagliato sul bordo tondo.
  const sea = waveRow(5, 0.14, 0);
  const level = -0.52;
  const arc = Array.from({ length: 23 }, (_, i): Pt => {
    const a = -Math.PI / 2 + ((i / 22) * 2 - 1) * 0.94;
    return [Math.cos(a) * 0.87, Math.sin(a) * 0.87];
  });
  const lowered = (points: readonly Pt[]): Pt[] => points.map(([x, y]) => [x, y + level]);
  cut([...arc, ...lowered(sea.body.slice(2))], 'accent', 0.2, [], 0.04);
  for (const crest of sea.foam) cut(lowered(crest), 'cream', 0.23, [], 0.03);
}

/** Disegnati in un quadrato 0-1 con la y in giù. */
const SIZE = 1.36;
const p = (x: number, y: number): Pt => [(x - 0.5) * SIZE, (0.5 - y) * SIZE];
const poly = (...xy: number[]): Pt[] => Array.from({ length: xy.length / 2 }, (_, i) => p(xy[i * 2]!, xy[i * 2 + 1]!));
const oval = (x: number, y: number, w: number, h: number): Pt[] =>
  circlePoints(1, 36).map(([cx, cy]) => p(x + w / 2 + (cx * w) / 2, y + h / 2 + (cy * h) / 2));
const rect = (x: number, y: number, w: number, h: number): Pt[] => poly(x, y + h, x + w, y + h, x + w, y, x, y);
const turned = (points: Pt[], degrees: number): Pt[] => {
  const a = (-degrees * Math.PI) / 180;
  return points.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);
};

export const MOTIFS: Record<Motif, (cut: Cut) => void> = {
  faro(cut) {
    cut(poly(0.32, 0.88, 0.68, 0.88, 0.6, 0.32, 0.4, 0.32), 'chalk', 0.03);
    // Le due fasce sono la torre stessa, tagliata alle quote del disegno.
    const half = (y: number): number => 0.1 + ((y - 0.32) / 0.54) * 0.08;
    for (const [top, bottom] of [[0.42, 0.54], [0.66, 0.78]] as const)
      cut(poly(0.5 - half(bottom), bottom, 0.5 + half(bottom), bottom, 0.5 + half(top), top, 0.5 - half(top), top), 'signal', 0.065);
    cut(rect(0.35, 0.3, 0.3, 0.04), 'gunmetal', 0.075);
    cut(rect(0.41, 0.17, 0.18, 0.14), 'tint2', 0.03, [], 0.06);
    cut(poly(0.35, 0.19, 0.65, 0.19, 0.5, 0.05), 'signal', 0.07);
    cut(oval(0.18, 0.8, 0.64, 0.16), 'gunmetal', 0.1);
  },
  carta(cut) {
    // Un foglio quattro per quattro: i settori già segnati sono azzurri. Bussola e numero stanno più in alto che nel programma, fuori dall'acqua.
    const side = 0.19;
    cut(rect(0.12, 0.1, side * 4, side * 4), 'cream', 0.02);
    for (const cell of [0, 1, 4, 5, 6, 9, 10, 15]) cut(rect(0.12 + (cell % 4) * side + 0.01, 0.1 + Math.floor(cell / 4) * side + 0.01, side - 0.02, side - 0.02), 'accent', 0.045);
    cut(oval(0.59, 0.34, 0.17, 0.12), 'tint3', 0.075);
    cut(oval(0.1, 0.46, 0.34, 0.34), 'gunmetal', 0.075);
    cut(oval(0.12, 0.48, 0.3, 0.3), 'chalk', 0.095);
    cut(poly(0.225, 0.63, 0.315, 0.63, 0.27, 0.5), 'signal', 0.12);
    cut(poly(0.225, 0.63, 0.27, 0.76, 0.315, 0.63), 'gunmetal', 0.12);
    // La targhetta dei traguardi a soglia.
    cut(rect(0.56, 0.53, 0.4, 0.25), 'gunmetal', 0.075);
    cut(rect(0.575, 0.545, 0.37, 0.22), 'chalk', 0.095);
    const digit = (x: number, ...xy: number[]): Pt[] => poly(...xy.map((v, i) => (i % 2 === 0 ? x + v * 0.17 : 0.57 + v * 0.17)));
    cut(digit(0.625, 0.36, 0, 0.58, 0, 0.58, 0.58, 0.72, 0.58, 0.72, 0.78, 0.58, 0.78, 0.58, 1, 0.36, 1, 0.36, 0.78, 0, 0.78, 0, 0.6), 'board', 0.115, [digit(0.625, 0.36, 0.28, 0.36, 0.58, 0.18, 0.58)]);
    cut(oval(0.775, 0.57, 0.12, 0.112), 'board', 0.115, [oval(0.812, 0.605, 0.046, 0.042)]);
    cut(digit(0.775, 0.7, 0.3, 0.7, 0.44, 0.42, 1, 0.17, 1, 0.44, 0.5), 'board', 0.115);
  },
  foglia(cut) {
    const outline = curve([0.5, 0.04], [[0.95, 0.2, 0.9, 0.66, 0.5, 0.82], [0.1, 0.66, 0.05, 0.2, 0.5, 0.04]], 18).slice(0, -1).map(([x, y]) => p(x, y));
    // Le nervature sono tagli: attraverso si vede lo smalto.
    const veins = [0, 1, 2].flatMap((i) => {
      const y = 0.28 + i * 0.15;
      return [1, -1].map((side) => poly(0.5 + side * 0.05, y + 0.045, 0.5 + side * (0.25 - i * 0.02), y - 0.035, 0.5 + side * (0.25 - i * 0.02), y - 0.005, 0.5 + side * 0.05, y + 0.085));
    });
    cut(turned(outline, 20), 'tint3', 0.04, veins.map((vein) => turned(vein, 20)));
    cut(turned(poly(0.475, 0.98, 0.525, 0.98, 0.512, 0.12, 0.488, 0.12), 20), 'tint3', 0.09);
  },
  casa(cut) {
    cut(rect(0.24, 0.44, 0.52, 0.42), 'cream', 0.03);
    cut(rect(0.44, 0.62, 0.14, 0.24), 'copper', 0.06);
    for (const x of [0.29, 0.61]) cut(rect(x, 0.52, 0.1, 0.11), 'accent', 0.06);
    cut(rect(0.62, 0.14, 0.08, 0.2), 'gunmetal', 0.03);
    cut(poly(0.14, 0.46, 0.86, 0.46, 0.5, 0.12), 'signal', 0.1);
    cut(rect(0.2, 0.84, 0.6, 0.05), 'gunmetal', 0.08);
  },
  chiave(cut) {
    const parts = [
      [oval(0.29, 0.0, 0.42, 0.42), 0.05, [oval(0.41, 0.12, 0.18, 0.18)]],
      [rect(0.44, 0.38, 0.12, 0.6), 0.04, []],
      [rect(0.55, 0.72, 0.17, 0.09), 0.04, []],
      [rect(0.55, 0.87, 0.13, 0.09), 0.04, []],
    ] as const;
    for (const [points, z, holes] of parts) cut(turned([...points], -40), 'tint2', z, holes.map((hole) => turned(hole, -40)));
    cut(turned(rect(0.42, 0.42, 0.16, 0.06), -40), 'tint2', 0.08);
  },
};
