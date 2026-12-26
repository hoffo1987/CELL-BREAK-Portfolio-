import type { CSSProperties } from 'react';
import { type Emotion, wavePath } from './onde';

/** I disegni della scheda: il marchio, le onde, le quantità, le forme della carta. Sono tutti decorativi: ciò che dicono è scritto accanto. */

/** Le quattro emozioni delle scintille sono forme d'onda: qui separano le parti del foglio. Dopo l'onda la pista va fino al taglio di rame. */
export function Wave({ emotion }: { emotion: Emotion }) {
  return (
    <div className="ci-wave" data-onda={emotion} data-reveal aria-hidden="true">
      <svg viewBox="0 0 192 24">
        <path pathLength={1} d={wavePath(emotion, 192, 12, 8)} />
      </svg>
      <i />
    </div>
  );
}

/** I fori stanno in una striscia tante volte più larga che alta. */
const HOLE_RATIO = 22;

/** Un numero fatto vedere per quello che è: tante strisce, tante righe, tanti fori. Dove non c'è nessun numero resta la sede vuota. */
export function Quantity({ value }: { value: string }) {
  const [count = 0, most] = (value.match(/\d+/g) ?? []).map(Number);
  if (count === 0) return <span className="ci-count ci-count-none" aria-hidden="true" />;
  if (most) {
    return (
      <svg className="ci-count" viewBox={`0 0 ${most} 1`} preserveAspectRatio="none" aria-hidden="true">
        <path d={lines(0, count)} />
        <path className="ci-more" d={lines(count, most)} />
      </svg>
    );
  }
  if (count <= 12) {
    return (
      <span className="ci-count ci-count-strips" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <i key={i} style={{ '--i': i } as CSSProperties} />
        ))}
      </span>
    );
  }
  const columns = Math.round(Math.sqrt(count * HOLE_RATIO));
  const holes = Array.from({ length: count }, (_, i) => `M${(i % columns) + 0.5} ${Math.floor(i / columns) + 0.5}h0`).join('');
  return (
    <svg className="ci-count ci-count-holes" viewBox={`0 0 ${columns} ${Math.ceil(count / columns)}`} preserveAspectRatio="xMinYMax" aria-hidden="true">
      <path d={holes} />
    </svg>
  );
}

const lines = (from: number, to: number): string => Array.from({ length: to - from }, (_, i) => `M${from + i + 0.5} 0V1`).join('');

/** Le stesse dodici strisce, in ognuna delle quattro forme che la prima parte nomina. */
const STRANDS = 12;
const strands = (draw: (t: number, k: number) => string): string[] => Array.from({ length: STRANDS }, (_, k) => draw(k / (STRANDS - 1), k));
const at = (x: number, y: number): string => `${x.toFixed(1)} ${y.toFixed(1)}`;
const polar = (angle: number, r: number): string => at(28 + Math.cos(angle) * r * 1.2, 20 + Math.sin(angle) * r);
const FORMS: Readonly<Record<string, readonly string[]>> = {
  riposo: strands((_, k) => {
    const a = (k / STRANDS) * Math.PI * 2;
    return `M${polar(a, 6)}Q${polar(a + 0.25, 14)} ${polar(a + 1, 19)}`;
  }),
  righe: strands((t) => `M${at(3, 3 + t * 34)}q12.5 -1.6 25 0t25 0`),
  libro: strands((t) => {
    const side = t * 2 - 1;
    return `M${at(28 + side * 1.5, 35)}Q${at(28 + side * 13, 24 - (1 - Math.abs(side)) * 12)} ${at(28 + side * 24, 6 + side * side * 17)}`;
  }),
  podio: strands((_, k) => {
    const a = (k / STRANDS) * Math.PI * 2 + 0.13;
    return `M${polar(a, 4)}L${polar(a, 18)}`;
  }),
};

export function PaperForm({ name }: { name: string }) {
  return (
    <svg className="ci-form" viewBox="0 0 56 40" aria-hidden="true">
      {FORMS[name]!.map((d, k) => (
        <path key={d} d={d} pathLength={1} style={{ '--i': k } as CSSProperties} />
      ))}
    </svg>
  );
}

/** Il marchio, dal file SVG del sito. Con `only` si vede un pezzo solo, sulla sua piastra. */
export function Mark({ only }: { only?: string }) {
  const shows = (part: string): boolean => !only || only === part;
  return (
    <svg className="ci-mark" viewBox="0 0 64 64" aria-hidden="true">
      {!only && (
        <defs>
          <linearGradient id="ci-smalto" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#22CDB7" />
            <stop offset=".5" stopColor="#0B7466" />
            <stop offset="1" stopColor="#063B36" />
          </linearGradient>
        </defs>
      )}
      {only === 'carta' ? (
        <>
          <Hoop />
          <rect x="14" y="14" width="36" height="36" rx="9.5" fill="url(#ci-smalto)" />
          <Hoop isFront />
        </>
      ) : (
        <rect width="64" height="64" rx="17" fill="url(#ci-smalto)" />
      )}
      {only === 'piastra' && <path d="M0 47H9L15 53V64M64 15H55L49 9V0" fill="none" stroke="#E39A5E" strokeWidth="2.4" />}
      {shows('c') && (
        <>
          <path d="M43.5 22.4A15 15 0 1 0 43.5 41.6" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
          <circle cx="43.5" cy="22.4" r="4.2" fill="#fff" />
        </>
      )}
      {shows('stanghetta') && (
        <>
          <path d="M31 32H47" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
          <circle cx="31" cy="32" r="3.2" fill="#fff" />
        </>
      )}
      {shows('ambra') && <circle cx="43.5" cy="41.6" r={only ? 6 : 4.2} fill="#FBBF24" stroke="#E39A5E" strokeWidth={only ? 2 : 0} />}
    </svg>
  );
}

/** Mezzo cerchio di carta col taglio di rame: dietro la piastra, o davanti. */
function Hoop({ isFront }: { isFront?: boolean }) {
  const arc = `M4 32A28 16 0 0 ${isFront ? 0 : 1} 60 32`;
  return (
    <g fill="none" transform="rotate(-14 32 32)">
      <path d={arc} stroke="#B4652A" strokeWidth="8" />
      <path d={arc} stroke={isFront ? '#FFFDF4' : '#D9D2BC'} strokeWidth="5" />
    </g>
  );
}
