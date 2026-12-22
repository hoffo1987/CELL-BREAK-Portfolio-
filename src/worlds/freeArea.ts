import type { FreeArea } from '../engine/CellBreakEngine';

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
