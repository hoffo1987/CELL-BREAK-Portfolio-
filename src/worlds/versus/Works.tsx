import type { CSSProperties } from 'react';
import './works.css';

/**
 * I tre meccanismi del caveau disegnati in ottone dietro a tre finestrelle: diaframma, serratura, cassetti.
 * Indicati si muovono insieme a quelli veri; premuti, la camera ci va davanti.
 */

const nth = (i: number): CSSProperties => ({ '--i': i }) as CSSProperties;
const EIGHT = Array.from({ length: 8 }, (_, i) => i);
const SIX = Array.from({ length: 6 }, (_, i) => i);
/** I cassetti che scorrono fuori, contati da sinistra a destra e dall'alto. Si disegnano per ultimi: venendo avanti coprono i vicini. */
const OUT = [3, 1, 8, 10];
const FRONTS = [...Array.from({ length: 15 }, (_, i) => i).filter((i) => !OUT.includes(i)), ...OUT];

const Iris = () => (
  <svg viewBox="-50 -50 100 100" aria-hidden="true">
    <circle className="vs-light" r="34" />
    {EIGHT.map((i) => (
      <g key={i} transform={`rotate(${i * 45})`}>
        <g className="vs-blade">
          <path d="M37 0A27 27 0 0 0-3 5" />
          <path className="vs-lip" d="M29.6-1.5A19.6 19.6 0 0 0 1 2" />
        </g>
      </g>
    ))}
    <circle className="vs-rim" r="40.5" />
    {EIGHT.map((i) => (
      <circle key={i} className="vs-pin" transform={`rotate(${i * 45 + 22.5})`} cx="40.5" r="1.7" />
    ))}
  </svg>
);

const Bolts = () => (
  <svg viewBox="-50 -50 100 100" aria-hidden="true">
    {SIX.map((i) => (
      <g key={i} transform={`rotate(${i * 60 - 90})`}>
        <path className="vs-bolt" style={nth(i)} d="M22-5H46L48.5-2.5V2.5L46 5H22Z" />
      </g>
    ))}
    <circle className="vs-rim" r="33" />
    <g className="vs-helm">
      <circle r="17" />
      <path d="M0-24V24M-20.8-12 20.8 12M20.8-12-20.8 12" />
    </g>
    <circle className="vs-hub" r="6.5" />
  </svg>
);

const Drawers = () => (
  <svg viewBox="0 0 100 100" aria-hidden="true">
    {FRONTS.map((i) => {
      const order = OUT.indexOf(i);
      return (
        <g key={i} transform={`translate(${5 + (i % 3) * 30.5} ${5 + Math.floor(i / 3) * 18.2})`}>
          <path className="vs-gap" d="M0 0H29V16.8H0Z" />
          <g className={order < 0 ? undefined : 'vs-tray'} style={nth(order)}>
            <path className="vs-front-plate" d="M.8.8H28.2V16H.8Z" />
            <path className="vs-label" d="M7.5 3.6H21.5V7.6H7.5Z" />
            <path className="vs-grip" d="M10 11.2Q14.5 14.4 19 11.2" />
          </g>
        </g>
      );
    })}
  </svg>
);

/** Il nome con cui la scena conosce ogni meccanismo e l'inquadratura che lo mostra da vicino, nell'ordine in cui il testo li nomina. */
const MECHANISMS = [
  { cue: 'diaframma', shot: 'quadrante', Drawing: Iris },
  { cue: 'serratura', shot: 'porta', Drawing: Bolts },
  { cue: 'muro', shot: 'muro', Drawing: Drawers },
] as const;

/** «…con i meccanismi da azionare: uno, due, tre.»: la frase resta intera, ogni nome sta sotto alla sua finestrella. */
export function Works({ text, visit }: { text: string; visit: (shot: string) => void }) {
  const [intro, list = ''] = text.split(': ');
  const names = list.replace(/\.$/, '').split(', ');
  if (names.length !== MECHANISMS.length) return <p>{text}</p>;
  return (
    <>
      <p>{intro}:</p>
      <ul className="vs-works" data-reveal>
        {MECHANISMS.map(({ cue, shot, Drawing }, i) => (
          <li key={cue}>
            <button type="button" data-cue={cue} onClick={() => visit(shot)}>
              <Drawing />
              <span>{names[i]}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
