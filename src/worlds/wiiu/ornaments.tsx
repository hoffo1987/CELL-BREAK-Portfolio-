import { type CSSProperties, useState } from 'react';
import { CueWord } from '../cues';
import { askBreeze } from './breeze';
import { gust, PITCH, type Pt, waveRow } from './shapes';

/** I fregi della finestra del programma: onde, volute di vento, bussola dei progressi, dischetti. */

const trace = (points: readonly Pt[]): string => `M${points.map(([x, y]) => `${x.toFixed(2)} ${(-y).toFixed(2)}`).join('L')}Z`;

/** Una tessera larga una cresta, con una fila delle stesse onde che stanno in scena. Si ripete senza giunte. */
const tile = (color: string, foam: string): string => {
  const { body, foam: crests } = waveRow(5, 1, -1);
  const paths = `<path fill='${color}' d='${trace(body)}'/><path fill='${foam}' d='${crests.map(trace).join('')}'/>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 -1.14 ${PITCH} 1.5'>${paths}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
};
const FRONT = tile('#0D6CAE', '#FCF2D6');
const REAR = tile('#2EAAB0', '#E9F3E0');

/** Due file che scorrono una contro l'altra mentre si legge, e insieme quando si soffia. */
export function Waves() {
  return (
    <div className="wu-waves" aria-hidden="true">
      <i style={{ backgroundImage: REAR }} />
      <i style={{ backgroundImage: FRONT }} />
    </div>
  );
}

const CURL = trace(gust(2.6, 0.6, 0.17));

/** Il vento della scena, per chi non può trascinare nell'aria. Le volute partono a ogni pressione. */
export function Blow() {
  const [puffs, setPuffs] = useState(0);
  return (
    <button
      type="button"
      className="wu-pill wu-blow"
      onClick={() => {
        askBreeze();
        setPuffs(puffs + 1);
      }}
    >
      Soffia sul mare
      <svg key={puffs} viewBox="-2.75 -.8 3.6 2.2" aria-hidden="true" data-puff={puffs > 0 || undefined}>
        <path d={CURL} />
        <path d={CURL} transform="translate(-.5 .95) scale(.6)" />
      </svg>
    </button>
  );
}

const TIERS = /(\d+) d(?:i |['’])(bronzo|argento|oro)/g;

export interface TierCount {
  count: number;
  name: string;
}
/** Quante medaglie per ogni metallo, lette dai fatti del progetto. */
export const countTiers = (values: readonly string[]): TierCount[] =>
  [...values.join(' ').matchAll(TIERS)].map(([, count, name]) => ({ count: Number(count), name: name! }));

/** Una frase in cui ogni metallo si può indicare: passandoci sopra si alzano i suoi spilli sulla carta. */
export function Tiers({ text }: { text: string }) {
  const parts: { text: string; tier?: string }[] = [];
  let from = 0;
  for (const match of text.matchAll(TIERS)) {
    parts.push({ text: text.slice(from, match.index) }, { text: match[0], tier: match[2] });
    from = match.index + match[0].length;
  }
  parts.push({ text: text.slice(from) });
  return parts.map((part) =>
    part.tier ? (
      <CueWord key={part.tier} cue={part.tier} className={`wu-metal wu-${part.tier}`}>
        {part.text}
      </CueWord>
    ) : (
      part.text
    ),
  );
}

/** Il quadrante a bussola dei progressi: l'ago fa un giro, lascia una tacca per ogni obiettivo e torna a nord. Indica il metallo di cui si legge. */
export function Dial({ tiers }: { tiers: readonly TierCount[] }) {
  let total = 0;
  const arcs = tiers.map((tier) => ({ ...tier, start: (total += tier.count) - tier.count }));
  if (total === 0) return null;
  /** Verso il centro dell'arco di ogni metallo, per la via più corta da nord. */
  const headings = arcs.map(({ start, count, name }) => {
    const turn = (start + count / 2) / total;
    return [`--to-${name}`, `${((turn > 0.5 ? turn - 1 : turn) * 360).toFixed(1)}deg`];
  });
  return (
    <div className="wu-dial" aria-hidden="true" data-reveal style={{ '--total': total, ...Object.fromEntries(headings) } as CSSProperties}>
      <svg viewBox="-100 -100 200 200">
        <circle className="wu-dial-rim" r="95" />
        <circle className="wu-dial-face" r="87" />
        <circle className="wu-dial-track" r="73.5" />
      </svg>
      <svg className="wu-dial-ticks" viewBox="-100 -100 200 200">
        {arcs.map(({ start, count, name }) => {
          const marks = Array.from({ length: count }, (_, i) => {
            const a = ((start + i + 0.5) / total) * Math.PI * 2;
            const at = (r: number): string => `${(Math.sin(a) * r).toFixed(1)} ${(-Math.cos(a) * r).toFixed(1)}`;
            return `M${at(66)}L${at(81)}`;
          });
          return <path key={name} className={`wu-${name}`} d={marks.join('')} />;
        })}
      </svg>
      <svg className="wu-needle" viewBox="-100 -100 200 200">
        <g className="wu-rose">
          {[45, 135, 225, 315, 0, 90, 180, 270].map((turn, i) => (
            <path key={turn} d={i < 4 ? 'M0-40L9 0H-9Z' : 'M0-60L10 0H-10Z'} transform={`rotate(${turn})`} className={turn === 0 ? 'wu-north' : undefined} />
          ))}
        </g>
      </svg>
      <span className="wu-hub" />
    </div>
  );
}

/** Un segno per ogni funzione, nell'ordine in cui il progetto le racconta. */
const BADGES = [
  ['M2 12q10-11 20 0q-10 11-20 0z', 'M12 9a3 3 0 1 0 .01 0z'],
  ['M3 7l2 2 4-4', 'M3 14l2 2 4-4', 'M3 21l2 2 4-4', 'M13 8h8', 'M13 15h8', 'M13 22h8'],
  ['M12 3a7 7 0 1 0 .01 0z', 'M8 16l-2 6 6-3 6 3-2-6'],
  ['M7 3a4 4 0 1 0 .01 0z', 'M14 3h7v7h-7z', 'M7 14l4 7H3z', 'M14 17.5h7'],
  ['M2 18q4-12 12-11q6 1 5 6q-1 3-4 2.5q-2.5-.8-1-3', 'M2 22h20'],
  ['M6 3h12v18l-6-5-6 5z'],
  ['M3 4h18v16H3z', 'M8 9h13v11H8z'],
] as const;

/** Arriva grigio, gira come una moneta e a metà giro prende colore: è la regola delle medaglie nel programma. */
export function Badge({ index }: { index: number }) {
  return (
    <svg className="wu-badge" viewBox="0 0 24 24" aria-hidden="true" data-reveal>
      {BADGES[index % BADGES.length]!.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
