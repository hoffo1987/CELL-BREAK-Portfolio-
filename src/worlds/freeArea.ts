import type { FreeArea, HubGap, Screen } from '../engine/rest';

/** Posizione nell'impaginazione, ignorando le trasformazioni: durante l'entrata il pannello è ancora fuori posto. */
function layoutBox(element: HTMLElement): { x: number; y: number; w: number; h: number } {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = element; node; node = node.offsetParent as HTMLElement | null) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y, w: element.offsetWidth, h: element.offsetHeight };
}

/** Quanto vale un rem adesso: cambia con la finestra. */
export const remNow = (): number => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

/** Il palco in cui sta un elemento della base: lo stesso rettangolo che riempie il canvas. */
export function screenOf(element: HTMLElement): Screen {
  const layer = element.offsetParent ?? document.documentElement;
  return { width: layer.clientWidth, height: layer.clientHeight, rem: remNow() };
}

/** Lo spazio che un mondo lascia all'oggetto lo decide il suo CSS, con un riquadro vuoto `data-window`. */
export function freeArea(): FreeArea {
  const opening = document.querySelector<HTMLElement>('#scheda [data-window]');
  const { innerWidth: width, innerHeight: height } = window;
  if (opening) {
    const { x, y, w, h } = layoutBox(opening);
    if (w > 0 && h > 0) return { left: x / width, top: y / height, right: (x + w) / width, bottom: (y + h) / height };
  }
  return width > height ? { left: 0, top: 0, right: 0.5, bottom: 1 } : { left: 0, top: 0.08, right: 1, bottom: 0.42 };
}

/** Nella base l'oggetto sta tra il menu, a sinistra, e la presentazione, a destra. Con il telefono sdraiato il menu è una striscia sotto: di lato non toglie posto. */
export function hubGap(): HubGap | null {
  const items = [...document.querySelectorAll<HTMLElement>('.rail-item')].map(layoutBox).filter(({ w }) => w > 0);
  const brief = document.querySelector<HTMLElement>('.brief');
  if (items.length === 0 || !brief?.offsetWidth) return null;
  const text = layoutBox(brief);
  const [first, second] = items;
  const isStrip = first !== undefined && second !== undefined && second.x >= first.x + first.w;
  return {
    menu: isStrip ? null : { edge: Math.max(...items.map(({ x, w }) => x + w)), top: Math.min(...items.map(({ y }) => y)) },
    brief: { edge: text.x, top: text.y },
  };
}
