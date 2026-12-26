import { type RefObject, useEffect, useRef } from 'react';
import { gust } from './ripresa';

/** Ciò che la ripresa scrive sulla scheda, dieci volte al secondo e solo quando cambia. */
export interface Presa {
  /** Millimetri. */
  focale: number;
  diaframma: number;
  /** Distanza a cui è a fuoco, in metri. */
  metri: number;
  /** 0 = primo soggetto, 1 = secondo. */
  fuoco: number;
  /** 0-1: quanto il sole è sceso col suo comando. */
  sole: number;
  /** Secondi da quando è partita la raffica; dopo sei è passata. */
  raffica: number;
}

/** Prima che la scena parli, o se la scena 3D non c'è: spiga a fuoco, aria ferma. */
const STILL: Presa = { focale: 0, diaframma: 2, metri: 0.85, fuoco: 0, sole: 0, raffica: 6 };
export const GUST_LENGTH = 6;

/** Rilegge i valori a ogni cambio e li passa a `onNews`, che li scrive dove servono senza ridisegnare la scheda. */
export function usePresa(onNews: (presa: Presa) => void): void {
  const latest = useRef(onNews);
  useEffect(() => {
    latest.current = onNews;
  });
  useEffect(() => {
    const sheet = document.getElementById('scheda');
    if (!sheet) return;
    const presa = { ...STILL };
    const read = (): void => {
      for (const name of Object.keys(STILL) as (keyof Presa)[]) {
        const written = sheet.style.getPropertyValue(`--${name}`);
        presa[name] = written === '' ? STILL[name] : Number(written);
      }
      latest.current(presa);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(sheet, { attributes: true, attributeFilter: ['style'] });
    return () => watch.disconnect();
  }, []);
}

/** 0-1: quanto soffia adesso dove il fronte arriva dopo `delay` secondi. */
export const blowing = (age: number, delay: number): number => gust(age - delay);

/** Metri come sulla ghiera: due decimali da vicino, uno da lontano. */
export const inMetres = (metres: number): string => (metres < 9.995 ? metres.toFixed(2) : metres.toFixed(1)).replace('.', ',');

/** Vero finché l'elemento si vede: chi disegna di continuo si ferma quando esce. */
export function useOnScreen(target: RefObject<Element | null>, onChange: (isSeen: boolean) => void): void {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => {
    if (!target.current) return;
    // Gli avvisi possono arrivare a gruppi, «nascosto» e «visibile» insieme: vale l'ultimo.
    const watch = new IntersectionObserver((entries) => latest.current(entries.at(-1)?.isIntersecting ?? false));
    watch.observe(target.current);
    return () => watch.disconnect();
  }, [target]);
}
