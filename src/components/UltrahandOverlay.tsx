import { type ReactNode, useEffect, useRef } from 'react';
import type { Dispatch } from '../state/store';
import { useInvokerTarget } from './invoker';
import { type DeckSnapshot, TelemetryDeck } from './TelemetryDeck';

interface UltrahandOverlayProps {
  open: boolean;
  snapshot: DeckSnapshot;
  dispatch: Dispatch;
  children?: ReactNode;
}

/** Overlay rapido: entra da sinistra sopra la scena, che continua a girare. */
export function UltrahandOverlay({ open, snapshot, dispatch, children }: UltrahandOverlayProps) {
  const panel = useRef<HTMLElement>(null);
  useInvokerTarget(panel, () => dispatch({ type: 'overlay' }));

  useEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true });
  }, [open]);

  return (
    <aside
      ref={panel}
      id="plancia"
      className="ultra"
      aria-label="Telemetria e impostazioni"
      inert={!open}
      tabIndex={-1}
      onKeyDown={(event) => {
        // Il pannello ha il fuoco ma nessuna voce scelta: le frecce entrano nell'elenco.
        if (event.target === event.currentTarget && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault();
          event.stopPropagation();
          const rows = event.currentTarget.querySelectorAll<HTMLElement>('button.deck-row:not(:disabled), .deck-row input, .deck-row select');
          (event.key === 'ArrowDown' ? rows[0] : rows[rows.length - 1])?.focus();
        }
      }}
    >
      <TelemetryDeck
        snapshot={snapshot}
        dispatch={dispatch}
        footer={
          <>
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd>Scorri
            </span>
            <button type="button" onClick={() => dispatch({ type: 'overlay', open: false })}>
              <kbd>Esc</kbd>Chiudi
            </button>
          </>
        }
      >
        {children}
      </TelemetryDeck>
    </aside>
  );
}
