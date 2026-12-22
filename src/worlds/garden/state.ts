/** Stagione e ora del giardino: le legge l'oggetto, il mondo e la scheda, quindi stanno in un posto solo. */

export const SEASONS = ['primavera', 'estate', 'autunno', 'inverno'] as const;
export const HOURS = ['alba', 'giorno', 'tramonto', 'notte'] as const;
export type Season = (typeof SEASONS)[number];
export type Hour = (typeof HOURS)[number];

export interface Moment {
  readonly season: Season;
  readonly hour: Hour;
}

let moment: Moment = { season: 'primavera', hour: 'giorno' };
const listeners = new Set<() => void>();

export const getMoment = (): Moment => moment;

export function setMoment(change: Partial<Moment>): void {
  const next = { ...moment, ...change };
  if (next.season === moment.season && next.hour === moment.hour) return;
  moment = next;
  for (const listener of listeners) listener();
}

export function onMoment(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Il comando che porta dritto a una stagione o a un'ora, senza passare dalle altre. */
export const SEASON_COMMAND = 'stagione:';
export const HOUR_COMMAND = 'ora:';
