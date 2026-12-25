import { railProjects } from '../state/projects';
import type { PortfolioMode } from '../types/project';

const COUNT = { main: railProjects('main').length, bsides: railProjects('bsides').length };

/** Leva MAIN // B-SIDES. */
export function ModeSwitch({ mode, hasKey = true, onToggle }: { mode: PortfolioMode; hasKey?: boolean; onToggle(): void }) {
  return (
    <button
      type="button"
      role="switch"
      className="mode-switch"
      data-mode={mode}
      aria-checked={mode === 'bsides'}
      aria-label={`B-SIDES, altri ${COUNT.bsides} progetti`}
      title={`${mode === 'main' ? `Passa ai ${COUNT.bsides} lati B` : `Torna ai ${COUNT.main} progetti principali`}${hasKey ? ' (C)' : ''}`}
      onClick={onToggle}
    >
      <span>MAIN</span>
      <span>B-SIDES</span>
    </button>
  );
}
