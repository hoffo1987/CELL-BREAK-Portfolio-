import type { PortfolioMode } from '../types/project';

/** Leva MAIN // B-SIDES. */
export function ModeSwitch({ mode, onToggle }: { mode: PortfolioMode; onToggle(): void }) {
  return (
    <button
      type="button"
      role="switch"
      className="mode-switch"
      data-mode={mode}
      aria-checked={mode === 'bsides'}
      aria-label="Modalità B-Sides"
      title="MAIN // B-SIDES (C)"
      onClick={onToggle}
    >
      <span>MAIN</span>
      <span>B-SIDES</span>
    </button>
  );
}
