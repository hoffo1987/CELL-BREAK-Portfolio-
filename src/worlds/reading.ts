import { clamp } from '../engine/physics';
import type { ReadingMark } from '../engine/worlds/Director';

/** Dove cade l'occhio, come frazione dell'altezza che scorre: una sezione è arrivata quando il suo inizio è qui. */
const EYE = 0.4;
/** Il viaggio verso un'inquadratura dura al massimo questo tratto di scorrimento, in altezze. */
const TRAVEL = 0.46;
/** Quanta parte dello spazio fra due sezioni resta ferma sulla prima, anche quando sono corte. */
const HOLD = 0.4;
/** Distanza minima tra due arrivi in fondo alla scheda, dove le ultime sezioni non possono più salire. */
const MIN_GAP = 0.1;

interface Section {
  shot: string;
  /** Scorrimento a cui la camera parte e a cui è arrivata, in pixel. */
  from: number;
  to: number;
}

/** Distanza dall'inizio del contenuto, senza trasformazioni: durante l'entrata il pannello è ancora fuori posto. */
function offsetIn(scroller: HTMLElement, element: HTMLElement): number {
  let top = 0;
  for (let node: HTMLElement | null = element; node && node !== scroller; node = node.offsetParent as HTMLElement | null) {
    // Se chi scorre non fa da riferimento, il conto è partito da un suo antenato: si toglie la sua parte.
    if (node.contains(scroller)) return top - offsetIn(node, scroller);
    top += node.offsetTop;
  }
  return top;
}

/** Dagli inizi delle sezioni ai tratti di scorrimento in cui la camera si muove. `end` = scorrimento massimo. */
export function planSections(tops: readonly { shot: string; top: number }[], height: number, end: number): Section[] {
  const arrivals = tops.map(({ top }) => top - height * EYE);
  // Le ultime non arrivano mai all'altezza degli occhi: si dividono lo scorrimento che resta.
  for (let i = arrivals.length - 1, limit = end; i >= 0; i--, limit = arrivals[i + 1]! - height * MIN_GAP) {
    arrivals[i] = Math.min(arrivals[i]!, limit);
  }
  return tops.map(({ shot }, i) => {
    const to = arrivals[i]!;
    // Ciò che si vede già all'apertura non ha strada da fare: è lì da subito.
    if (to <= 0) return { shot, from: -2, to: -1 };
    const before = Math.max(0, arrivals[i - 1] ?? 0);
    return { shot, from: Math.max(to - height * TRAVEL, before + (to - before) * HOLD), to };
  });
}

/**
 * Segue la lettura: dice quanto si è dentro ogni sezione marcata con `data-shot`, a ogni scorrimento e a ogni cambio di misura.
 * Restituisce la funzione che smette.
 */
export function followReading(scroller: HTMLElement, onRead: (marks: readonly ReadingMark[]) => void): () => void {
  let sections: Section[] = [];
  let frame = 0;

  const read = (): void => {
    frame = 0;
    const { scrollTop } = scroller;
    onRead(
      sections.map(({ shot, from, to }) => {
        const t = clamp((scrollTop - from) / Math.max(1, to - from), 0, 1);
        return { shot, amount: t * t * (3 - 2 * t) };
      }),
    );
  };
  const schedule = (): void => {
    if (frame === 0) frame = requestAnimationFrame(read);
  };
  const measure = (): void => {
    const tops = [...scroller.querySelectorAll<HTMLElement>('[data-shot]')].map((element) => ({ shot: element.dataset.shot!, top: offsetIn(scroller, element) }));
    sections = planSections(tops, scroller.clientHeight, scroller.scrollHeight - scroller.clientHeight);
    schedule();
  };

  const observer = new ResizeObserver(measure);
  observer.observe(scroller);
  for (const child of scroller.children) observer.observe(child);
  // I pezzi smontati e le schede che si aprono cambiano l'elenco delle sezioni.
  const changes = new MutationObserver(measure);
  changes.observe(scroller, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-shot', 'open'] });
  scroller.addEventListener('scroll', schedule, { passive: true });
  measure();
  return () => {
    observer.disconnect();
    changes.disconnect();
    scroller.removeEventListener('scroll', schedule);
    cancelAnimationFrame(frame);
    onRead([]);
  };
}
