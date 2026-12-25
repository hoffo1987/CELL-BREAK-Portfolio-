import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import type { PortfolioMode } from '../types/project';
import { projectFromUrl, railProjects } from './projects';
import { type Dispatch, store } from './store';

const KEY_REPEAT = 170;

/**
 * Scorciatoie da tastiera, uguali sul palco e in regia. `dispatch` deve essere stabile, `mode` è il lato del palco comandato.
 * Senza `hotkeys` lettere e numeri tacciono; frecce, Invio, Spazio, Tab ed Esc restano.
 * Restituisce l'ultimo dispositivo usato, per sapere se il fuoco va restituito.
 */
export function useShortcuts(dispatch: Dispatch, { isStage, mode, hotkeys }: { isStage: boolean; mode: PortfolioMode; hotkeys: boolean }): RefObject<'key' | 'pointer'> {
  const lastInput = useRef<'key' | 'pointer'>('pointer');
  const latest = useRef({ mode, hotkeys });
  useLayoutEffect(() => {
    latest.current = { mode, hotkeys };
  });

  useEffect(() => {
    let isHolding = false;
    let lastStep = 0;
    /** `plancia` = l'ha aperta Tab; `uscita` = Tab l'ha appena chiusa e il prossimo Tab entra nei pulsanti. */
    let tabbing: 'plancia' | 'uscita' | null = null;

    const onKeyDown = (event: KeyboardEvent): void => {
      lastInput.current = 'key';
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : document.body;
      // Un menu a tendina aperto usa per sé frecce, Invio ed Esc.
      if (target.closest('option')) return;
      if (event.key === 'Escape') {
        dispatch({ type: 'escape' });
        return;
      }
      if (target.closest('input, select, textarea, video')) return;
      const isOnControl = target.closest('button, a, summary') !== null;
      const key = event.key.toLowerCase();
      if (key !== 'tab') tabbing = null;
      if (!latest.current.hotkeys && /^[a-z\d]$/.test(key)) return;

      switch (key) {
        case 'tab':
          // Tab comanda la plancia solo a fuoco libero, o se l'ha aperta lui: la navigazione da tastiera resta intatta.
          // Sulla tavola indice Tab passa da una vignetta all'altra, come in ogni elenco.
          if (!isStage || event.shiftKey || store.get().indexOpen || (target !== document.body && !(target.id === 'plancia' && tabbing === 'plancia'))) return;
          if (tabbing === 'uscita') {
            tabbing = null;
            document.querySelector<HTMLElement>('.hud-top button')?.focus();
            break;
          }
          dispatch({ type: 'overlay' });
          tabbing = store.get().overlayOpen ? 'plancia' : 'uscita';
          break;
        case 'arrowleft':
        case 'a':
        case 'arrowright':
        case 'd':
          if (event.repeat && event.timeStamp - lastStep < KEY_REPEAT) return;
          lastStep = event.timeStamp;
          dispatch({ type: 'step', direction: key === 'arrowleft' || key === 'a' ? -1 : 1 });
          break;
        case 'arrowup':
        case 'w':
        case 'arrowdown':
        case 's': {
          const { indexOpen, drawerOpen, overlayOpen } = store.get();
          // Su e giù servono alla tavola indice; ovunque altro scorrono il testo.
          if (!isStage || drawerOpen || overlayOpen || (event.repeat && event.timeStamp - lastStep < KEY_REPEAT)) return;
          lastStep = event.timeStamp;
          const isUp = key === 'arrowup' || key === 'w';
          if (indexOpen) dispatch({ type: 'browse', dx: 0, dy: isUp ? -1 : 1 });
          else if (!isUp && !event.repeat) dispatch({ type: 'index', open: true });
          break;
        }
        case 't':
          if (!event.repeat) dispatch({ type: 'index' });
          break;
        case ' ':
          if (isOnControl) return;
          if (!event.repeat) {
            isHolding = true;
            dispatch({ type: 'explode', open: true });
          }
          break;
        case 'enter':
          if (isOnControl) return;
          if (!event.repeat) dispatch({ type: 'drawer' });
          break;
        case 'e':
          if (!event.repeat) dispatch({ type: 'explode' });
          break;
        case 'c':
          if (!event.repeat) dispatch({ type: 'mode' });
          break;
        case 'm':
          if (!event.repeat) dispatch({ type: 'mute' });
          break;
        case 'p':
          if (!event.repeat) dispatch({ type: 'playback' });
          break;
        default: {
          // I numeri aprono i progetti nell'ordine del menu.
          const target = /^[1-9]$/.test(key) ? railProjects(latest.current.mode)[Number(key) - 1] : undefined;
          if (!target) return;
          dispatch({ type: 'open', id: target.id });
        }
      }
      event.preventDefault();
    };
    const release = (): void => {
      if (!isHolding) return;
      isHolding = false;
      dispatch({ type: 'explode', open: false });
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === ' ') release();
    };
    const onPointerDown = (): void => {
      lastInput.current = 'pointer';
    };
    const onClick = (event: MouseEvent): void => {
      // Dopo un click col mouse il pulsante non trattiene il fuoco: Spazio e Invio tornano scorciatoie.
      const active = document.activeElement;
      if (event.detail > 0 && active instanceof HTMLButtonElement && active.contains(event.target as Node)) active.blur();
    };
    const onHashChange = (): void => {
      const linked = projectFromUrl();
      if (linked) dispatch({ type: 'open', id: linked.id });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClick);
    if (isStage) window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('click', onClick);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [dispatch, isStage]);

  return lastInput;
}
