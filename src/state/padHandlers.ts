import type { PadHandlers } from '../capabilities/gamepadController';
import { adjustDeckValue, stepDeckFocus } from '../components/deckFocus';
import type { CellBreakEngine } from '../engine/CellBreakEngine';
import { type Dispatch, store } from './store';

/** Traduce i tasti del pad negli stessi comandi di tastiera e HUD. `onPress` parte a ogni pressione, prima del comando. */
export function createPadHandlers(dispatch: Dispatch, engine: () => CellBreakEngine | null, onPress: () => void): PadHandlers {
  let selected = 0;
  let held: string | null = null;

  const openDeck = (): HTMLElement | null => (store.get().overlayOpen ? document.getElementById('plancia') : null);

  const vertical = (step: 1 | -1): void => {
    const deck = openDeck();
    if (deck) {
      stepDeckFocus(deck, step);
      return;
    }
    if (store.get().drawerOpen) {
      document.querySelector('#scheda .drawer-scroll')?.scrollBy({ top: step * 180, behavior: 'smooth' });
      return;
    }
    const { controls } = store.get();
    if (controls.length === 0) return;
    selected = (selected + step + controls.length) % controls.length;
    store.set({ notice: `Tasto A: ${controls[selected]!.label}` });
  };

  const horizontal = (direction: 1 | -1): void => {
    const deck = openDeck();
    if (deck && adjustDeckValue(deck, direction)) return;
    dispatch({ type: 'step', direction });
  };

  return {
    onAction(action) {
      onPress();
      switch (action) {
        case 'previous':
          horizontal(-1);
          break;
        case 'next':
          horizontal(1);
          break;
        case 'up':
          vertical(-1);
          break;
        case 'down':
          vertical(1);
          break;
        case 'back':
          dispatch({ type: 'escape' });
          break;
        case 'details':
          dispatch({ type: 'drawer' });
          break;
        default:
          dispatch({ type: action });
      }
    },
    onPrimary(phase) {
      if (phase === 'up') {
        if (held) dispatch({ type: 'control', id: held, phase });
        held = null;
        return;
      }
      onPress();
      const deck = openDeck();
      if (deck) {
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== deck && deck.contains(active)) active.click();
        return;
      }
      const { controls, flat } = store.get();
      const control = controls[selected % controls.length];
      if (!control || flat) return;
      held = control.id;
      dispatch({ type: 'control', id: control.id, phase });
    },
    onSteer: (x, y) => engine()?.setSteer(x, y),
    onTrigger: (amount) => dispatch({ type: 'explode', open: amount > 0.5, amount }),
    onConnection: (pad) =>
      store.set({ pad, notice: pad ? `${pad} collegato. Stick destro ruota, grilletto destro esplode, □ o X apre la scheda.` : 'Gamepad scollegato.' }),
  };
}
