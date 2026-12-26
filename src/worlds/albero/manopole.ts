/** I cursori del monitor: la scheda li muove, la ripresa li legge. Al loro posto di partenza si vede l'inquadratura com'è stata pensata. */

const NAMES = ['vento', 'sole', 'raggi', 'apertura'] as const;
export type Manopola = (typeof NAMES)[number];
export const MANOPOLE: readonly Manopola[] = NAMES;

/** Il posto di partenza, 0-1. */
export const CASA: Readonly<Record<Manopola, number>> = { vento: 0, sole: 0.66, raggi: 0.25, apertura: 0.5 };

/** Dove stanno adesso. */
export const manopole: Record<Manopola, number> = { ...CASA };

export const isManopola = (name: string): name is Manopola => (NAMES as readonly string[]).includes(name);
export const rimetti = (): void => void Object.assign(manopole, CASA);
