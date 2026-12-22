import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { documentPip } from '../capabilities/documentPip';
import { type PopoutView, store } from '../state/store';
import { applyTheme } from '../state/theme';
import type { ProjectEntry, ThemeOverride } from '../types/project';

const SIZE: Record<PopoutView, [number, number]> = { deck: [420, 640], player: [400, 230] };

/** Gestisce la finestra in primo piano: ce n'è al massimo una, e aprirne un'altra la sostituisce. */
export function usePopOut(): { window: Window | null; toggle(view: PopoutView): Promise<void> } {
  const [pip, setPip] = useState<Window | null>(null);
  const current = useRef<Window | null>(null);

  useEffect(() => () => current.current?.close(), []);

  return {
    window: pip,
    async toggle(view) {
      const isSame = store.get().popout === view;
      if (isSame) {
        current.current?.close();
        return;
      }
      const next = await documentPip.open(...SIZE[view]);
      if (!next) {
        store.set({ notice: 'Il browser non ha aperto la finestra. Riprova dal pulsante.' });
        return;
      }
      current.current = next;
      next.addEventListener('pagehide', () => {
        // Se nel frattempo se n'è aperta un'altra, questa è solo la vecchia che se ne va.
        if (current.current !== next) return;
        current.current = null;
        setPip(null);
        store.set({ popout: null });
      });
      setPip(next);
      store.set({ popout: view });
    },
  };
}

interface PopOutProps {
  target: Window;
  project: ProjectEntry;
  palette: ThemeOverride | null;
  children: ReactNode;
}

/** Disegna i figli nell'altra finestra. Stesso albero React, quindi stesso stato in tempo reale. */
export function PopOut({ target, project, palette, children }: PopOutProps) {
  useLayoutEffect(() => {
    applyTheme(target.document, project, palette);
  }, [target, project, palette]);
  return createPortal(<div className="deck-window">{children}</div>, target.document.body);
}
