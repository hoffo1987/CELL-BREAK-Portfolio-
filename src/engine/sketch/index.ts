import type { ArtifactType } from '../../types/project';
import type { Girth } from '../rest';

/** Le linee di un oggetto visto dalla base, ricavate dal modello da scripts/build-sketches.mjs. */
export interface Sketch {
  girth: Omit<Girth, 'feet'> & { feet: readonly (readonly [left: number, right: number])[] };
  /** La sagoma e i suoi buchi: anelli chiusi. */
  outer: readonly Line[];
  /** I confini tra un pezzo e l'altro. */
  inner: readonly Line[];
}

/** Primo punto e poi passi: x, y, dx, dy, dx, dy… nella griglia di `GRID` caselle del quadrato in cui sta l'immagine dell'oggetto. */
export type Line = readonly number[];
export const GRID = 640;

let sketches: Partial<Record<ArtifactType, Sketch>> = {};
let loading: Promise<void> | null = null;

/** Un file solo per tutti: serve proprio quando la rete è lenta, quindi si scarica prima che ce ne sia bisogno. */
export function loadSketches(): Promise<void> {
  loading ??= import('./sketches.json').then(
    ({ default: all }) => {
      sketches = all as unknown as typeof sketches;
    },
    () => {
      loading = null;
    },
  );
  return loading;
}

export const sketchOf = (type: ArtifactType): Sketch | null => sketches[type] ?? null;
