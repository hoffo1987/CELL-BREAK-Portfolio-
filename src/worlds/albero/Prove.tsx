import { useRef } from 'react';
import { blowing, usePresa } from './presa';

/** Le prove di laboratorio: i difetti della pellicola uno per uno e le due voci del vento. */

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

// ------------------------------------------------------------------ lo sguardo da pellicola

/** Nome, per la scena, di ogni difetto, e come lo si riconosce nel testo. */
const LOOKS = [
  ['sfocato', /sfocato ottico/i],
  ['alone', /alone rosso/i],
  ['strisce', /strisce anamorfiche/i],
  ['grana', /grana/i],
  ['bordi', /bordi più scuri/i],
] as const;

/** Punti di luce sfocati: alla stessa distanza hanno tutti la stessa misura, e dove si sovrappongono si sommano. */
const DISCS = Array.from({ length: 26 }, (_, i) => {
  const turn = i * 2.39996;
  const reach = Math.sqrt((i + 0.5) / 26);
  return { x: Math.round(56 + Math.cos(turn) * reach * 46), y: Math.round(19 + Math.sin(turn) * reach * 21), light: Number((1 - reach * 0.72).toFixed(2)) };
});

/** Cinque provini: ognuno mostra un difetto, e finché lo si indica la scena di fianco, se c'è, lo esagera. */
export function FilmLooks({ text, isLive }: { text: string; isLive: boolean }) {
  return (
    <>
      <svg className="al-tinte" aria-hidden="true">
        <linearGradient id="al-cielo" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#2a1d45" />
          <stop offset="0.6" stopColor="#8a3a4c" />
          <stop offset="1" stopColor="#e07a35" />
        </linearGradient>
        <radialGradient id="al-rosso">
          <stop offset="0.3" stopColor="#ff5a26" stopOpacity="0.95" />
          <stop offset="1" stopColor="#ff2a10" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="al-lama">
          <stop stopColor="#ffb98a" stopOpacity="0" />
          <stop offset="0.6" stopColor="#ffe9cf" />
          <stop offset="1" stopColor="#ffb98a" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="al-buio" r="0.62">
          <stop offset="0.35" stopOpacity="0" />
          <stop offset="1" stopOpacity="0.94" />
        </radialGradient>
        <filter id="al-grani" x="0" y="0" width="1" height="1">
          <feTurbulence type="fractalNoise" baseFrequency="0.95" numOctaves="1" seed="4" />
          <feColorMatrix values="0 0 0 0 1  0 0 0 0 0.94  0 0 0 0 0.86  2.6 0 0 0 -1.05" />
        </filter>
      </svg>
      <ul className="al-provini">
        {LOOKS.map(([cue, pattern]) => {
          const name = text.match(pattern)?.[0];
          if (!name) return null;
          const sample = (
            <>
              <svg viewBox="0 0 96 40" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
                <path d="M0 0h96v40H0z" fill="url(#al-cielo)" />
                {cue === 'alone' && <circle cx="58" cy="21" r="22" fill="url(#al-rosso)" />}
                {cue === 'sfocato' ? (
                  <g className="al-dischi">
                    {DISCS.map(({ x, y, light }, i) => (
                      <ellipse key={i} cx={x} cy={y} rx="4.7" ry="6.4" opacity={light} />
                    ))}
                  </g>
                ) : (
                  <>
                    <circle cx="58" cy="21" r="5.5" fill="#fff3dc" />
                    <path className="al-rami" d="M0 34q18-3 30-13t26-15M30 21q9 1 17 9M41 12q-3-6-10-10M96 38q-14-6-22-18t-8-20M74 20q-6 3-14 2" />
                  </>
                )}
                {cue === 'strisce' && <path d="M0 19.6h96v2.8H0z" fill="url(#al-lama)" />}
                {cue === 'grana' && <path d="M0 0h96v40H0z" filter="url(#al-grani)" opacity="0.6" />}
                {cue === 'bordi' && <path d="M0 0h96v40H0z" fill="url(#al-buio)" />}
              </svg>
              <span>{capital(name)}</span>
            </>
          );
          return (
            <li key={cue}>
              {isLive ? (
                <button type="button" data-cue={cue} aria-label={`Esagera: ${name.toLowerCase()}`}>
                  {sample}
                </button>
              ) : (
                sample
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

// ------------------------------------------------------------------ il vento che si sente

const low = (i: number): number => Math.sin(i * 0.21) * 0.6 + Math.sin(i * 0.093 + 1) * 0.4;
const high = (i: number): number => 0.25 + 0.75 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 - Math.floor(Math.sin(i * 12.9898) * 43758.5453));
const BODY = `M0 24${Array.from({ length: 130 }, (_, i) => `L${(i + 1) * 4} ${(24 - low(i) * 20 * Math.sin(((i + 1) / 131) * Math.PI)).toFixed(1)}`).join('')}`;
const RUSTLE = Array.from({ length: 173 }, (_, i) => {
  const reach = high(i) * 20 * Math.sin(((i + 1) / 174) * Math.PI) + 0.6;
  return `M${(i + 0.5) * 3} ${(24 - reach).toFixed(1)}v${(reach * 2).toFixed(1)}`;
}).join('');

/** Le due voci del vento: il corpo grave dell'albero e il fruscio dell'erba. Si gonfiano quando il fronte passa davvero. */
export function WindVoices({ text }: { text: string }) {
  const bands = useRef<HTMLDivElement>(null);
  const names = text.match(/: ([^.]+)/)?.[1]?.split(/ e (?=un )/) ?? [];
  usePresa(({ raffica }) => {
    const [tree, grass] = bands.current?.querySelectorAll('path') ?? [];
    if (!tree || !grass) return;
    tree.style.scale = `1 ${(0.24 + blowing(raffica, 1.5) * 0.76).toFixed(2)}`;
    grass.style.scale = `1 ${(0.16 + blowing(raffica, 0.4) * 0.84).toFixed(2)}`;
  });
  return (
    <div ref={bands} className="al-voci" data-reveal aria-hidden="true">
      {[BODY, RUSTLE].map((d, i) => (
        <figure key={d.length}>
          <svg viewBox="0 0 520 48" preserveAspectRatio="none">
            <path d={d} />
          </svg>
          <figcaption>{names[i] && capital(names[i])}</figcaption>
        </figure>
      ))}
    </div>
  );
}
