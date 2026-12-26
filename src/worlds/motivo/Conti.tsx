import type { CSSProperties, ReactNode } from 'react';
import type { ProjectFact } from '../../types/project';

const LUNE = 9;
const TACCHE = 97;
const LAMELLE = 64;

/** La parte in luce di una luna larga 7, dalla falce al tondo: `t` 0-1. */
function fase(t: number): string {
  const terminatore = 7 * Math.abs(1 - 2 * t);
  return `M0-7A7 7 0 0 1 0 7A${terminatore.toFixed(1)} 7 0 0 ${t < 0.5 ? 0 : 1} 0-7Z`;
}

/** Un labirinto di dieci caselle per otto, e l'unica via che ne esce. */
const LABIRINTO = {
  muri:
    'M8 0H80M0 8H8M16 8H24M40 8H48M64 8H80M8 16H32M56 16H64M8 24H16M32 24H40M48 24H56M64 24H72M0 32H8M16 32H48M8 40H16M24 40H32M48 40H56M8 48H16M40 48H64' +
    'M0 56H8M32 56H56M0 64H72M0 0V64M8 8V16M8 40V48M16 0V8M16 24V40M16 48V56M24 16V24M24 40V64M32 8V16M32 24V32M32 40V56M40 0V24M40 32V48M48 16V24M56 8V40' +
    'M64 8V16M64 24V56M72 16V24M72 32V64M80 0V64',
  via: 'M4-5.6V4H12V12H28V4H36V20H28V28H20V20H4V28H12V36H4V52H12V60H20V36H36V52H60V60H68V28H76V60V69.6',
} as const;

/** Ogni numero disegnato contando davvero: nove lune, novantasette tacche, sessantaquattro lamelle, una via d'uscita sola. */
const DISEGNI: Readonly<Record<string, ReactNode>> = {
  Notti: (
    <svg className="mo-lune" viewBox="0 0 62 62">
      {Array.from({ length: LUNE }, (_, i) => (
        <g key={i} transform={`translate(${9 + (i % 3) * 22} ${9 + Math.floor(i / 3) * 22})`}>
          <circle r="7" />
          <path style={{ '--i': i } as CSSProperties} d={fase(0.14 + (i / (LUNE - 1)) * 0.86)} />
        </g>
      ))}
    </svg>
  ),
  'Passi, il minimo per finirlo': (
    <svg className="mo-ghiera" viewBox="0 0 62 62">
      <circle r="27" cx="31" cy="31" pathLength={TACCHE} />
      <circle r="20" cx="31" cy="31" />
      <path d="M31 31V14M27.5 20 31 13.5 34.5 20" />
    </svg>
  ),
  'Registrazioni vere': (
    <svg className="mo-pettine" viewBox="0 0 128 62">
      <path d={Array.from({ length: LAMELLE }, (_, i) => `M${i * 2 + 1} 56V${(4 + i * 0.52).toFixed(1)}`).join('')} />
      <path d="M0 58.5H128" />
    </svg>
  ),
  'Situazioni provate, nessuna senza uscita': (
    <svg className="mo-labirinto" viewBox="-1 -6 82 76">
      <path d={LABIRINTO.muri} />
      <path d={LABIRINTO.via} pathLength="1" />
    </svg>
  ),
};

export function Conti({ facts }: { facts: readonly ProjectFact[] }) {
  return (
    <dl className="mo-conti" data-reveal>
      {facts.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <span aria-hidden="true">{DISEGNI[label]}</span>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
