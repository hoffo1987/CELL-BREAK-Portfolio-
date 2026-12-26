import { useSyncExternalStore } from 'react';

/** Dalla scena alla scheda: i numeri che la scena scrive su `#scheda` con `signal`, letti da React. */

const sheet = (): HTMLElement | null => document.getElementById('scheda');

function onSignal(listener: () => void): () => void {
  const element = sheet();
  if (!element) return () => undefined;
  const observer = new MutationObserver(listener);
  observer.observe(element, { attributes: true, attributeFilter: ['style'] });
  return () => observer.disconnect();
}

/** Senza 3D non lo scrive nessuno, e vale `fallback`. */
export function useSignal(name: `--pu-${string}`, fallback: number): number {
  return useSyncExternalStore(onSignal, () => {
    const text = sheet()?.style.getPropertyValue(name);
    return text ? Number(text) : fallback;
  });
}

/** Lo scrive la scheda al posto della scena, quando la scena non c'è. */
export const writeSignal = (name: `--pu-${string}`, value: number): void => sheet()?.style.setProperty(name, String(value));
