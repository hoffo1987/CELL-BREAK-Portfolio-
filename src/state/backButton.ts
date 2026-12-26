import { useLayoutEffect, useRef } from 'react';
import { projectById, writeProjectUrl } from './projects';
import { store } from './store';

/**
 * Il tasto Indietro del browser, e il gesto di Android, chiude ciò che è aperto invece di portare fuori dal sito.
 * Ogni cosa aperta sopra la base ha una voce nella cronologia: Indietro la toglie, e da qui si chiude la cosa.
 * Se la si chiude col suo pulsante, è la voce ad andarsene.
 */

/** Ciò che resta scritto in ogni voce della cronologia. */
export interface HistoryEntry {
  /** Quante cose erano aperte. */
  depth: number;
  /** Dentro un mondo: ricaricando la pagina, o tornando Avanti, ci si ritrova lì. */
  isInside: boolean;
}

const readEntry = (): HistoryEntry | null => {
  const entry = history.state as Partial<HistoryEntry> | null;
  return typeof entry?.depth === 'number' ? { depth: entry.depth, isInside: entry.isInside === true } : null;
};

/** Come si chiude ogni cosa aperta, dalla più bassa. */
const layers: (() => void)[] = [];
/** Quante voci nostre ci sono sotto la pagina adesso. Ricaricandola, sono ancora lì. */
let depth = readEntry()?.depth ?? 0;
/** Un salto chiesto da qui sta arrivando: fino ad allora la cronologia non si tocca. */
let isMoving = false;

/** Porta la cronologia alla pari con ciò che è aperto. */
function settle(): void {
  if (isMoving) return;
  const { drawerOpen: isInside } = store.get();
  while (depth < layers.length) history.pushState({ depth: ++depth, isInside } satisfies HistoryEntry, '');
  if (depth > layers.length) {
    isMoving = true;
    history.go(layers.length - depth);
  } else if (readEntry()?.isInside !== isInside) history.replaceState({ depth, isInside } satisfies HistoryEntry, '');
}

/** Da chiamare una volta sola. `enter` riapre il mondo su cui si torna con Avanti. */
export function watchBackButton(enter: () => void): () => void {
  const onPop = (): void => {
    const wasOurs = isMoving;
    isMoving = false;
    const entry = readEntry();
    if (!entry) {
      // Un altro progetto scritto a mano nell'indirizzo: è una voce nuova sopra a ciò che è aperto, e di aprirlo si occupa `hashchange`.
      history.replaceState({ depth, isInside: store.get().drawerOpen } satisfies HistoryEntry, '');
      return;
    }
    // Da dentro un mondo si può passare ad altri progetti: la voce di sotto ricorda ancora quello di partenza.
    if (wasOurs || entry.depth !== depth) writeProjectUrl(projectById(store.get().projectId));
    depth = entry.depth;
    if (!wasOurs) {
      while (layers.length > depth) layers.pop()!();
      if (entry.isInside && layers.length < depth) enter();
    }
    queueMicrotask(settle);
  };
  window.addEventListener('popstate', onPop);
  queueMicrotask(settle);
  return () => window.removeEventListener('popstate', onPop);
}

/** Finché `isOpen` è vero, Indietro chiama `close`. */
export function useBackButton(isOpen: boolean, close: () => void): void {
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });
  useLayoutEffect(() => {
    if (!isOpen) return;
    const layer = (): void => latest.current();
    layers.push(layer);
    // A cose fatte: passando da un mondo all'indice una si chiude e l'altra si apre, e la voce resta la stessa.
    queueMicrotask(settle);
    return () => {
      const at = layers.indexOf(layer);
      if (at >= 0) layers.splice(at, 1);
      queueMicrotask(settle);
    };
  }, [isOpen]);
}
