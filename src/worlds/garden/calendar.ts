import { getMoment, type Moment, setMoment } from './state';

/**
 * Finché nessuno sceglie, il tempo passa da solo: ogni parte della scheda ha la sua stagione e la sua ora, e dove si parla
 * di stagioni e di ore passano tutte e quattro. Appena si sceglie qualcosa il giardino resta lì.
 */

/** Che tempo fa nelle tappe: più di una voce vuol dire che lì il tempo corre. La stringa vuota è il riposo. */
const STOPS: Readonly<Record<string, readonly Partial<Moment>[]>> = {
  '': [{ season: 'primavera', hour: 'giorno' }],
  isola: [{ season: 'primavera', hour: 'giorno' }],
  chioma: [{ season: 'primavera', hour: 'giorno' }, { season: 'estate' }, { season: 'autunno' }, { season: 'inverno' }],
  torii: [{ season: 'primavera', hour: 'tramonto' }, { hour: 'notte' }, { hour: 'alba' }, { hour: 'giorno' }],
  pagoda: [{ season: 'autunno', hour: 'tramonto' }],
  cascata: [{ season: 'primavera', hour: 'alba' }],
  carpe: [{ season: 'estate', hour: 'giorno' }],
  isolotto: [{ season: 'estate', hour: 'notte' }],
  sotto: [{ season: 'autunno', hour: 'tramonto' }],
  zen: [{ season: 'autunno', hour: 'giorno' }, { season: 'inverno' }],
  nuvole: [{ season: 'primavera', hour: 'alba' }],
};
/** Con che stagione e che ora si arriva a una tappa. */
export const arrivalAt = (shot: string): Moment => ({ season: 'primavera', hour: 'giorno', ...STOPS[shot]?.[0] });

/** Secondi fra un passo e l'altro dove il tempo corre. */
const BEAT = 4.6;
/** Nel giardino zen il passo è uno solo e con più calma: arriva la neve di cui parla il testo, e resta. */
const SNOWFALL = { shot: 'zen', beat: 7 };
/** Da quanto si è dentro a un'inquadratura per dire che si è lì. */
const THERE = 0.42;

let isFlowing = true;
const listeners = new Set<() => void>();

export const getFlowing = (): boolean => isFlowing;
export function setFlowing(next: boolean): void {
  if (next === isFlowing) return;
  isFlowing = next;
  for (const listener of listeners) listener();
}
export function onFlowing(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Il giardino che va avanti da solo mentre si legge: lo muove la scena, la scheda lo può fermare e far ripartire. */
export class Calendar {
  private own: Moment | null = null;
  private stop = '';
  private step = 0;
  private beat = 0;
  private enter = 0;

  /** `enter` dice quanto si è dentro: mentre si esce il tempo sta fermo, perché la base è già stata fotografata con questa luce. */
  update(dt: number, shot: (name: string) => number, enter: number): void {
    const isLeaving = enter < this.enter;
    this.enter = enter;
    if (isLeaving) return;
    if (isFlowing && this.own && getMoment() !== this.own) setFlowing(false);
    if (!isFlowing) {
      // Quando riparte riprende dalla tappa in cui si è.
      this.own = null;
      return;
    }
    let here = '';
    for (const name in STOPS) if (name !== '' && shot(name) > THERE) here = name;
    const steps = STOPS[here]!;
    if (here !== this.stop || !this.own) {
      this.stop = here;
      this.step = 0;
      this.beat = 0;
    } else if (steps.length > 1 && !(here === SNOWFALL.shot && this.step > 0)) {
      this.beat += dt;
      if (this.beat < (here === SNOWFALL.shot ? SNOWFALL.beat : BEAT)) return;
      this.beat = 0;
      this.step = (this.step + 1) % steps.length;
    } else return;
    setMoment(steps[this.step]!);
    this.own = getMoment();
  }

  reset(): void {
    this.own = null;
    this.stop = '';
    setFlowing(true);
  }
}
