import { useState } from 'react';
import { detectCapabilities } from '../../capabilities/detectCapabilities';
import { clamp } from '../../engine/physics';
import { FLOOR, type Vignette } from './page';
import { ORDER, PAGES } from './pages';
import { readSection } from './sheet';
import { useSignal } from './signals';

/** Il menabò: tutte le pagine in piccolo, disegnate con i tagli veri. Si vede dove si è, e si salta dove si vuole. */
export function Menabo({ names }: { names: readonly string[] }) {
  // In fondo si torna sulla copertina: per il menabò è di nuovo la prima pagina.
  const here = useSignal('--pu-page', -1) % ORDER.length;
  const [pointed, setPointed] = useState(-1);
  const shown = pointed >= 0 ? pointed : Math.max(0, here);
  return (
    <nav className="pu-strip" aria-label="Pagine del fumetto">
      <ol onPointerLeave={() => setPointed(-1)}>
        {ORDER.map((id, i) => (
          <li key={id}>
            <button
              type="button"
              aria-label={`Vai a: ${names[i]}`}
              aria-current={i === here ? 'page' : undefined}
              onPointerEnter={() => setPointed(i)}
              onFocus={() => setPointed(i)}
              onBlur={() => setPointed(-1)}
              onClick={() => readSection(i, detectCapabilities().reducedMotion)}
            >
              <svg viewBox={`0 0 1 ${FLOOR}`} preserveAspectRatio="none" aria-hidden="true">
                {PAGES[id].panels.map(
                  (panel, k) => panel.isHidden || <path key={k} d={outline(panel)} data-ink={panel.tone > 0.9 ? 'nero' : k === 0 ? 'colore' : undefined} />,
                )}
              </svg>
            </button>
          </li>
        ))}
      </ol>
      <p aria-hidden="true">
        <b>{shown + 1}</b> {names[shown]}
      </p>
    </nav>
  );
}

/** Le vignette al vivo escono dalla pagina: qui si fermano al bordo. */
const outline = ({ quad }: Vignette): string => `M${quad.map(([u, v]) => `${clamp(u, 0, 1).toFixed(3)} ${clamp(v, 0, FLOOR).toFixed(3)}`).join('L')}Z`;
