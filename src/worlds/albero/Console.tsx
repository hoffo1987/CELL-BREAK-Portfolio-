import { type CSSProperties, useEffect, useRef } from 'react';
import { CASA, isManopola, type Manopola, manopole, rimetti } from './manopole';
import profile from './profilo.json';

/** Il monitor della macchina da presa, da usare: i quattro cursori muovono la ripresa di fianco, il tasto toglie e rimette le guide. */

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** L'erba sul colle del piccolo schermo: ciuffi che si piegano col vento. */
const TUFTS = Array.from({ length: 24 }, (_, i) => {
  const x = i * 7.6 + ((i * 37) % 5);
  const tall = 7 + ((i * 53) % 7);
  return `M${x} 74q.6 ${-tall * 0.6} 0 ${-tall}M${x + 2.6} 74q-.4 ${-tall * 0.5} .8 ${-tall * 0.75}`;
}).join('');
const RAYS = Array.from({ length: 9 }, (_, i) => {
  const turn = 0.18 + i * 0.35;
  const tip = (angle: number): string => `${(Math.cos(angle) * 120).toFixed(1)} ${(Math.sin(angle) * 120).toFixed(1)}`;
  return `M0 0L${tip(turn)}L${tip(turn + 0.09)}z`;
}).join('');

interface ConsoleProps {
  text: string;
  isGuided: boolean;
  onGuide: () => void;
  /** C'è la scena 3D a seguire i cursori. */
  isLive: boolean;
}

export function MonitorConsole({ text, isGuided, onGuide, isLive }: ConsoleProps) {
  const root = useRef<HTMLDivElement>(null);
  const key = text.match(/tasto (\w)/)?.[1];
  const names = (text.match(/cursori per ([^.]+)/)?.[1]?.split(/, | e /) ?? []).filter(isManopola);
  // Uscendo dal mondo si rimette tutto com'era: la prossima visita comincia dall'inquadratura di sempre.
  useEffect(() => rimetti, []);
  const turn = (name: Manopola, value: number): void => {
    manopole[name] = value;
    root.current?.style.setProperty(`--k-${name}`, String(value));
  };
  const home = Object.fromEntries(names.map((name) => [`--k-${name}`, CASA[name]])) as CSSProperties;
  return (
    <div ref={root} className="al-consolle" data-live={isLive || undefined} data-reveal style={home}>
      <div className="al-schermo" aria-hidden="true">
        <svg viewBox="0 0 172 100" preserveAspectRatio="xMidYMid slice">
          <path className="al-notte" d="M0 0h172v100H0z" />
          <g className="al-lontano">
            <g className="al-astro">
              <path className="al-raggio" d={RAYS} />
              <circle r="6.5" />
            </g>
            <path d="M0 71q34-9 70-3t102-2v36H0z" />
            <g className="al-ulivo" transform="translate(116 86) scale(1.02)">
              <path d={profile.crown} />
              <path d={profile.wood} />
            </g>
          </g>
          <path className="al-ciuffi" d={TUFTS} />
          <path className="al-bande" d="M0 0h172v15H0zM0 85h172v15H0z" />
        </svg>
        <b data-timecode />
        <i />
      </div>
      <ul>
        {names.map((name, i) => (
          <li key={name} style={{ '--n': i, '--casa': CASA[name] } as CSSProperties}>
            <label>
              <span>{capital(name)}</span>
              <input type="range" min={0} max={100} defaultValue={CASA[name] * 100} onChange={(event) => turn(name, Number(event.currentTarget.value) / 100)} />
            </label>
          </li>
        ))}
      </ul>
      {key && (
        <button type="button" className="al-guide" onClick={onGuide}>
          <kbd aria-hidden="true">{key}</kbd>
          {isGuided ? 'Nascondi le guide' : 'Mostra le guide'}
        </button>
      )}
    </div>
  );
}
