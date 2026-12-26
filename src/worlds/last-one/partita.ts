import { useSyncExternalStore } from 'react';
import { PRIMA_ARENA } from './arene';

const cornice = (): HTMLElement | null => document.getElementById('scheda');

/** Il conto vero della partita: il mondo lo scrive come variabile CSS sulla cornice, qui diventa testo. */
export function usePartita(isFerma: boolean): { inPiedi: number; arena: number } {
  const stato = useSyncExternalStore(segui, isFerma ? () => `24 ${PRIMA_ARENA}` : leggi);
  const [vivi, arena] = stato.split(' ').map(Number) as [number, number];
  return { inPiedi: vivi, arena };
}

function leggi(): string {
  const stile = cornice()?.style;
  const numero = (nome: string, scala: number, riserva: number): number => Math.round(Number(stile?.getPropertyValue(nome) || riserva) * scala);
  return `${numero('--vivi', 24, 1)} ${numero('--arena', 100, PRIMA_ARENA / 100)}`;
}

function segui(avvisa: () => void): () => void {
  const elemento = cornice();
  if (!elemento) return () => undefined;
  const osserva = new MutationObserver(avvisa);
  osserva.observe(elemento, { attributes: true, attributeFilter: ['style'] });
  return () => osserva.disconnect();
}
