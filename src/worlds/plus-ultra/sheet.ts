import { followReading } from '../reading';

/** La parte scritta vista dalla tavola: voltando pagina con la mano il testo va alla sezione giusta, leggendo si sa a che pagina si è. */

/** Da quanto dentro una sezione la pagina è la sua. Più alto di metà: a cavallo tra due sezioni la pagina non deve ballare. */
export const COMMIT = 0.55;

const scroller = (): HTMLElement | null => document.querySelector<HTMLElement>('#scheda [data-scroll]');

/** Porta sotto gli occhi la sezione numero `index` fra quelle che chiamano una tavola. */
export function readSection(index: number, isCalm: boolean): void {
  const box = scroller();
  const section = box?.querySelectorAll<HTMLElement>('[data-shot]')[index];
  if (!box || !section) return;
  const top = index === 0 ? 0 : box.scrollTop + section.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight * 0.16;
  box.scrollTo({ top, behavior: isCalm ? 'auto' : 'smooth' });
}

/** Dice a che pagina si è, seguendo la lettura: serve senza 3D, quando non c'è una scena a dirlo. Restituisce la funzione che smette. */
export function followPages(onPage: (place: number) => void): () => void {
  const box = scroller();
  if (!box) return () => undefined;
  return followReading(box, (marks) => onPage(Math.max(0, marks.findLastIndex(({ amount }) => amount > COMMIT))));
}
