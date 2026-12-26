import { useSyncExternalStore } from 'react';
import { PASSI } from './notte';

/** La scena racconta la notte con delle proprietà CSS sulla cornice della scheda: qui tornano numeri. */
const cornice = (): HTMLElement | null => document.getElementById('scheda');
const numero = (nome: `--${string}`): number => Number(cornice()?.style.getPropertyValue(nome) || 0);

function segui(avvisa: () => void): () => void {
  const elemento = cornice();
  if (!elemento) return () => undefined;
  const osserva = new MutationObserver(avvisa);
  osserva.observe(elemento, { attributes: true, attributeFilter: ['style'] });
  return () => osserva.disconnect();
}

const leggiNotte = (): string => `${Math.round(numero('--passi') * PASSI)} ${Math.round(numero('--volto') * 4)} ${numero('--alba')}`;

/** Senza 3D non c'è una notte in corso: resta quella di prima del primo volto. */
export function useNotte(isFerma: boolean): { passi: number; volto: number; isAlba: boolean } {
  const [passi, volto, alba] = useSyncExternalStore(segui, isFerma ? () => '0 0 0' : leggiNotte)
    .split(' ')
    .map(Number) as [number, number, number];
  return { passi, volto, isAlba: alba === 1 };
}

const leggiMelodia = (): string => `${numero('--note')} ${numero('--nota')}`;

/** `note`: quante tacche di fila ha fatto la corona girata con calma, 0-24, con il meno davanti se la gira la molla. `nota`: l'ultima. */
export function useMelodia(): { note: number; nota: number } {
  const [note, nota] = useSyncExternalStore(segui, leggiMelodia).split(' ').map(Number) as [number, number];
  return { note, nota };
}
