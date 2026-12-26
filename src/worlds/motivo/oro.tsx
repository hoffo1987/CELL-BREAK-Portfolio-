import type { CSSProperties, ReactNode } from 'react';
import { storta } from './carta';
import { CREPE, VENE } from './crepe';

/** Quello che si era rotto, e che l'oro ricuce. Come sulla luna: si vede dove, e regge meglio di prima. */

/** Tra una parte e l'altra della scheda: una crepa nella notte. L'oro ci cola dal filo della luna. */
export function Vena({ quale }: { quale: number }) {
  const oro = VENE[quale % VENE.length]!;
  return (
    <svg className="mo-vena" viewBox="0 0 640 60" preserveAspectRatio="xMinYMid slice" aria-hidden="true" data-reveal>
      <path className="mo-rotto" d={oro} />
      <path className="mo-colata" d={oro} />
    </svg>
  );
}

/** Una lastra di luna spezzata. Il pezzo caduto porta l'emblema di quello che non andava: torna al suo posto e l'oro lo salda. */
export function Lastra({ quale, gradi, sposta, emblema, children }: { quale: number; gradi: number; sposta: number; emblema: ReactNode; children: ReactNode }) {
  const { oro, linea } = CREPE[quale % CREPE.length]!;
  const bordo = linea.map(([x, y]) => `calc(100% - var(--rotta) - ${140 - x} * var(--passo)) ${y}%`).join(',');
  const tagli = {
    '--grande': `polygon(0 7px, 9px 0, 31% 2px, ${bordo}, 38% calc(100% - 2px), 12px 100%, 0 calc(100% - 10px), 2px 46%)`,
    '--piccolo': `polygon(${bordo}, calc(100% - 14px) 100%, 100% calc(100% - 9px), calc(100% - 3px) 58%, 100% 11px, calc(100% - 8px) 1px)`,
  };
  return (
    <p className="mo-lastra" style={{ ...storta(gradi, sposta), ...tagli } as CSSProperties} data-reveal>
      <span className="mo-pezzo" aria-hidden="true" />
      <span className="mo-pezzo mo-caduto" aria-hidden="true">
        {emblema}
      </span>
      <svg className="mo-crepa" viewBox="0 0 140 300" preserveAspectRatio="none" aria-hidden="true">
        <path className="mo-colata" d={oro} />
      </svg>
      {children}
    </p>
  );
}
