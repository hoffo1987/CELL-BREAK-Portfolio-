/** Le parole della scheda che indicano qualcosa: finché ci si sta sopra, la scena risponde. Due parole possono accendere la stessa cosa. */

export type Segno = 'alone' | 'raggi' | 'strisce' | 'grana' | 'bordi' | 'apertura' | 'sole' | 'legno' | 'foglie' | 'spiga' | 'stelle';

const MEANS: Readonly<Record<string, Segno>> = {
  alone: 'alone',
  raggi: 'raggi',
  strisce: 'strisce',
  grana: 'grana',
  bordi: 'bordi',
  sfocato: 'apertura',
  apertura: 'apertura',
  sole: 'sole',
  legno: 'legno',
  foglie: 'foglie',
  stelle: 'stelle',
  'pezzo-chioma': 'foglie',
  'pezzo-tronco': 'legno',
  'pezzo-spiga': 'spiga',
  'pezzo-sole': 'alone',
};
/** Rapidità con cui una cosa si accende e si spegne, 1/s. */
const RATE = 7;

export class Indizi {
  /** Quanto è acceso ogni segno, 0-1. */
  readonly level: Record<Segno, number> = { alone: 0, raggi: 0, strisce: 0, grana: 0, bordi: 0, apertura: 0, sole: 0, legno: 0, foglie: 0, spiga: 0, stelle: 0 };
  private readonly names = Object.keys(this.level) as Segno[];
  private last: string | null = null;

  constructor(
    private readonly isCalm: boolean,
    /** Una parola che fa partire qualcosa una volta sola, quando ci si arriva. */
    private readonly onArrive: (cue: string) => void,
  ) {}

  update(dt: number, cue: string | null): void {
    if (cue !== this.last) {
      this.last = cue;
      if (cue) this.onArrive(cue);
    }
    const lit = cue ? MEANS[cue] : undefined;
    const step = this.isCalm ? 1 : 1 - Math.exp(-RATE * dt);
    for (const name of this.names) {
      const goal = name === lit ? 1 : 0;
      const now = this.level[name] + (goal - this.level[name]) * step;
      this.level[name] = Math.abs(goal - now) < 0.002 ? goal : now;
    }
  }
}
