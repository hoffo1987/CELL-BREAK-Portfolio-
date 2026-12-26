import { frameInHub, silhouetteOf } from '../engine/rest';
import type { TitlePlace } from '../engine/title/shadow';
import type { ArtifactType } from '../types/project';
import { hubGap, screenOf } from '../worlds/freeArea';

/** Il riquadro del titolo gigante sul palco. Misure di impaginazione, non di schermo: valgono anche quando il palco è rimpicciolito nella tavola indice. */
export function titleBox(): TitlePlace['box'] | null {
  const title = document.querySelector<HTMLElement>('.hero-title');
  return title && title.offsetWidth > 0 ? { left: title.offsetLeft, top: title.offsetTop, width: title.offsetWidth, height: title.offsetHeight } : null;
}

/** Dove starebbe l'oggetto in 3D, a riposo: ci si mettono la sua immagine ferma e, attorno, il titolo in HTML. `element` sta nella base. */
export function restOn(element: HTMLElement, type: ArtifactType): Pick<TitlePlace, 'screen' | 'framing'> {
  const screen = screenOf(element);
  return { screen, framing: frameInHub(screen, silhouetteOf(type), hubGap()) };
}

/** Chiama `read` subito e ogni volta che cambia lo spazio: la finestra, il menu, la presentazione. */
export function watchSpace(element: HTMLElement, read: () => void): () => void {
  read();
  const observer = new ResizeObserver(read);
  for (const target of [element.offsetParent ?? element, ...document.querySelectorAll('.rail, .brief')]) observer.observe(target);
  return () => observer.disconnect();
}
