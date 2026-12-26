import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import type { PortfolioMode } from '../types/project';
import { projectFromUrl, railProjects } from './projects';
import { type Dispatch, store } from './store';

const KEY_REPEAT = 170;
/** Sotto questi millisecondi Spazio è un colpo, sopra è tenuto premuto. */
const SPACE_TAP = 260;
/** Da soli non comandano niente. */
const MODIFIERS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

/** Il tasto come lo intendono le scorciatoie. Dove la fila in alto dà accenti e simboli valgono i numeri stampati; dove le lettere non sono latine, quella nello stesso posto. */
const keyOf = ({ key, code, shiftKey }: KeyboardEvent): string => {
  if (!shiftKey && /^Digit\d$/.test(code)) return code.slice(-1);
  if (key.length === 1 && key > '\x7f' && /^Key[A-Z]$/.test(code)) return code.slice(-1).toLowerCase();
  return key.toLowerCase();
};

interface ShortcutOptions {
  isStage: boolean;
  /** Il lato e l'oggetto del palco comandato: in regia stanno in un'altra finestra. */
  mode: PortfolioMode;
  isExploded: boolean;
  hotkeys: boolean;
}

/**
 * Scorciatoie da tastiera, uguali sul palco e in regia. `dispatch` deve essere stabile.
 * Senza `hotkeys` lettere e numeri tacciono; frecce, Invio, Spazio, Tab ed Esc restano.
 * Restituisce l'ultimo dispositivo usato, per sapere se il fuoco va restituito.
 */
export function useShortcuts(dispatch: Dispatch, { isStage, mode, isExploded, hotkeys }: ShortcutOptions): RefObject<'key' | 'pointer'> {
  const lastInput = useRef<'key' | 'pointer'>('pointer');
  const latest = useRef({ mode, isExploded, hotkeys });
  useLayoutEffect(() => {
    latest.current = { mode, isExploded, hotkeys };
  });

  useEffect(() => {
    /** Da quando Spazio è giù. */
    let heldSince: number | null = null;
    let lastStep = 0;
    /** Le impostazioni le ha aperte Tab: una volta chiuse, il Tab dopo entra nei pulsanti del sito. */
    let isTabbing = false;

    const onKeyDown = (event: KeyboardEvent): void => {
      lastInput.current = 'key';
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : document.body;
      // Un menu a tendina aperto usa per sé frecce, Invio ed Esc.
      if (target.closest('option')) return;
      // Nelle impostazioni si gira coi tasti quanto si vuole; un comando dato fuori di lì vuol dire che si è ripreso a giocare.
      if (event.key !== 'Tab' && !MODIFIERS.has(event.key) && !store.get().overlayOpen) isTabbing = false;
      if (event.key === 'Escape') {
        dispatch({ type: 'escape' });
        return;
      }
      if (target.closest('input, select, textarea, video')) return;
      const isOnControl = target.closest('button, a, summary') !== null;
      const key = keyOf(event);
      if (!latest.current.hotkeys && /^[a-z\d]$/.test(key)) return;

      switch (key) {
        case 'tab':
          // Tab apre le impostazioni solo a fuoco libero. Da lì in poi è il Tab di sempre: scorre le voci, e sulla tavola indice le vignette.
          if (!isStage || event.shiftKey || target !== document.body || store.get().indexOpen || store.get().overlayOpen) return;
          if (isTabbing) {
            isTabbing = false;
            // Dentro un mondo l'insegna non c'è: si comincia dal primo che si vede.
            [...document.querySelectorAll<HTMLElement>('.hud-top button')].find((button) => button.checkVisibility?.({ visibilityProperty: true }) !== false)?.focus();
            break;
          }
          dispatch({ type: 'overlay', open: true });
          isTabbing = true;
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
            heldSince = latest.current.isExploded ? null : event.timeStamp;
            dispatch({ type: 'explode' });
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
    /** Un colpo di Spazio smonta e lascia smontato. Tenuto premuto, smonta solo finché lo si tiene. */
    const release = (now: number): void => {
      const isHold = heldSince !== null && now - heldSince > SPACE_TAP;
      heldSince = null;
      if (isHold) dispatch({ type: 'explode', open: false });
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === ' ') release(event.timeStamp);
    };
    const onBlur = (): void => release(Infinity);
    const onPointerDown = (): void => {
      lastInput.current = 'pointer';
      isTabbing = false;
    };
    const onClick = (event: MouseEvent): void => {
      // Dopo un click col mouse il pulsante non trattiene il fuoco: Spazio e Invio tornano scorciatoie.
      const active = document.activeElement;
      if (event.detail > 0 && active instanceof HTMLButtonElement && active.contains(event.target as Node)) active.blur();
    };
    const onHashChange = (): void => {
      const linked = projectFromUrl();
      // Aprendo e chiudendo le cose l'indirizzo cambia per conto suo, e il progetto è già quello.
      if (linked && linked.id !== store.get().projectId) dispatch({ type: 'open', id: linked.id });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClick);
    if (isStage) window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('click', onClick);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [dispatch, isStage]);

  return lastInput;
}
