import { type RefObject, useEffect, useRef } from 'react';
import { projectFromUrl } from './projects';
import type { Dispatch } from './store';

const KEY_REPEAT = 170;

/**
 * Scorciatoie da tastiera, uguali sul palco e in regia. `dispatch` deve essere stabile.
 * Restituisce l'ultimo dispositivo usato, per sapere se il fuoco va restituito.
 */
export function useShortcuts(dispatch: Dispatch, { isStage }: { isStage: boolean }): RefObject<'key' | 'pointer'> {
  const lastInput = useRef<'key' | 'pointer'>('pointer');

  useEffect(() => {
    let isHolding = false;
    let lastStep = 0;

    const onKeyDown = (event: KeyboardEvent): void => {
      lastInput.current = 'key';
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : document.body;
      if (event.key === 'Escape') {
        dispatch({ type: 'escape' });
        return;
      }
      if (target.closest('input, select, textarea, video')) return;
      const isOnControl = target.closest('button, a') !== null;
      const key = event.key.toLowerCase();

      switch (key) {
        case 'tab':
          // Tab apre la plancia solo quando il fuoco non è su nessun elemento: la navigazione da tastiera resta intatta.
          if (!isStage || event.shiftKey || (target !== document.body && target.id !== 'plancia')) return;
          dispatch({ type: 'overlay' });
          break;
        case 'arrowleft':
        case 'a':
        case 'arrowright':
        case 'd':
          if (event.repeat && event.timeStamp - lastStep < KEY_REPEAT) return;
          lastStep = event.timeStamp;
          dispatch({ type: 'step', direction: key === 'arrowleft' || key === 'a' ? -1 : 1 });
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
        case '0':
          dispatch({ type: 'filter', model: null });
          break;
        case '1':
        case '2':
        case '3':
          dispatch({ type: 'filter', model: (['claude', 'gemini', 'gpt'] as const)[Number(key) - 1]! });
          break;
        default:
          return;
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
      if (event.detail > 0 && active instanceof HTMLButtonElement) active.blur();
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
