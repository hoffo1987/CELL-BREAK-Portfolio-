import type { CSSProperties } from 'react';
import type { ProjectEntry } from '../../types/project';
import { SHAPES } from './voices';

/**
 * L'elenco dei personaggi: nome, puntini, valore. I puntini corrono al valore e intanto lo contano davvero:
 * uno per ogni posto in sala, uno per ogni commit, una voce per filtro, un segnaposto per giocatore.
 */

const PITCH = 4;

interface Count {
  width: number;
  height: number;
  /** Sotto questa larghezza, in pixel, il disegno non si conta più. */
  least: number;
  /** Colonne di punti: chi li disegna le allinea ai pixel. */
  columns?: number;
  strokes: readonly { d: string; as: string }[];
}

/** Punti in colonne da `rows`, come le file di una platea vista dall'alto. */
function dots(count: number, rows: number, from = 0): string {
  let d = '';
  for (let i = 0; i < count; i++) d += `M${from + Math.floor(i / rows) * PITCH + 2} ${(i % rows) * PITCH + 2}h0`;
  return d;
}

/** Con meno di tre pixel a colonna i punti si fondono in righe. */
const dotted = (columns: number, rows: number, strokes: Count['strokes']): Count => ({
  width: columns * PITCH, height: rows * PITCH, least: columns * 3, columns, strokes,
});

/** Il disegno che sta al posto dei puntini, se il valore è di quelli che si possono contare. */
function drawing(value: string): Count | null {
  const seats = /^\d{3}$/.exec(value);
  if (seats) return dotted(Math.ceil(Number(seats[0]) / 5), 5, [{ d: dots(Number(seats[0]), 5), as: 'vx-seat' }]);
  const commits = /^(\d+) per il 2D, (\d+) per il 3D$/.exec(value);
  if (commits) {
    const [flat, deep] = [Number(commits[1]), Number(commits[2])];
    const start = Math.ceil(flat / 7) + 2;
    return dotted(start + Math.ceil(deep / 7), 7, [{ d: dots(flat, 7), as: 'vx-seat vx-first' }, { d: dots(deep, 7, start * PITCH), as: 'vx-seat' }]);
  }
  const players = /^da (\d) a (\d)/.exec(value);
  if (players) {
    const [least, most] = [Number(players[1]), Number(players[2])];
    // Testa e spalle: pieni quelli che servono per forza, vuoti i posti che possono riempirsi.
    const body = (i: number): string => `M${i * 22 + 11} 2.4a3.4 3.4 0 1 1-.01 0M${i * 22 + 4} 18.6c0-10 14-10 14 0z`;
    const range = (from: number, to: number): string => Array.from({ length: to - from }, (_, i) => body(from + i)).join('');
    return { width: most * 22, height: 20, least: most * 13, strokes: [{ d: range(0, least), as: 'vx-head vx-full' }, { d: range(least, most), as: 'vx-head' }] };
  }
  if (Number(value) === SHAPES.length) {
    const wave = (shape: (t: number) => number, i: number): string => {
      const points = Array.from({ length: 13 }, (_, k) => `${(i * 24 + 2 + k * 1.6).toFixed(1)} ${(10 - shape((k / 12) * 0.32) * 8).toFixed(1)}`);
      return `M${points.join('L')}`;
    };
    return { width: SHAPES.length * 24 - 2, height: 20, least: SHAPES.length * 14, strokes: [{ d: SHAPES.map(wave).join(''), as: 'vx-voice' }] };
  }
  return null;
}

/** Le voci dell'elenco che indicano qualcosa in sala. */
const CUES: Readonly<Record<string, string>> = { 'Posti nel cinema 3D': 'posti' };

export function Cast({ facts }: { facts: ProjectEntry['facts'] }) {
  return (
    <dl className="vx-cast" data-reveal>
      {facts.map(({ label, value }) => {
        const count = drawing(value);
        const sizes = count && { '--wide': `${(count.width * 1.12) / 16}rem`, '--least': `${count.least}px`, '--columns': count.columns };
        return (
          <div key={label} data-cue={CUES[label]}>
            <dt>{label}</dt>
            <dd>
              {count && (
                <div className="vx-count" style={sizes as CSSProperties}>
                  <svg
                    className={count.columns ? 'vx-dots' : undefined}
                    viewBox={`0 0 ${count.width} ${count.height}`}
                    style={{ aspectRatio: `${count.width} / ${count.height}` }}
                    aria-hidden="true"
                  >
                    {count.strokes.map(({ d, as }) => (
                      <path key={as} className={as} d={d} />
                    ))}
                  </svg>
                </div>
              )}
              <span>{value}</span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
