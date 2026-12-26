/**
 * Ciò che la scheda e la stanza si dicono. Il motore porta già le cose indicate (`data-cue`) e i valori della scena (`signal`);
 * qui ci sono i nomi che usano tutte e due, e le commissioni: ciò che un tasto della scheda chiede alla stanza quando lo si preme.
 */

/** I posti della visita, nell'ordine in cui si leggono. `posti.ts` dice come sono fatti. */
export const PLACE_NAMES = ['righe', 'filigrana', 'onde', 'foglio', 'podio', 'consegna', 'accensione', 'pezzi', 'libro', 'retro'] as const;
export type PlaceName = (typeof PLACE_NAMES)[number];
/** Le forme nominate nella prima parte, nell'ordine della frase: indicandole la carta ci va, premendole ci resta. */
export const DETOURS = ['riposo', 'righe', 'libro', 'podio'] as const;

/** Le carte del foglio, da quella con tutte le righe a quella senza. */
export const PAPERS = ['quadretti', 'righe', 'bianca'] as const;

export const detourCue = (name: (typeof DETOURS)[number]): string => `posto-${name}`;
export const waveCue = (i: number): string => `onda-${i + 1}`;
export const pieceCue = (partId: string): string => `pezzo-${partId}`;

export const ERRANDS = ['forma', 'carta', 'accendi', 'manda', 'telo', 'scintilla'] as const;
type Errand = (typeof ERRANDS)[number];
const line = new EventTarget();
export const send = (errand: Errand, detail = 0): void => void line.dispatchEvent(new CustomEvent(errand, { detail }));
export const onErrand = (errand: Errand, act: (detail: number) => void, signal: AbortSignal): void =>
  line.addEventListener(errand, (event) => act((event as CustomEvent<number>).detail), { signal });
