import { detectCapabilities } from '../capabilities/detectCapabilities';

export type CutType = 'impact-cut' | 'cut-back';

/** Applica `update` dentro una View Transition tipizzata; senza supporto è un taglio immediato. */
export function cutTransition(update: () => void, types: CutType[]): void {
  const caps = detectCapabilities();
  if (!caps.viewTransitions || caps.reducedMotion || document.visibilityState !== 'visible') {
    update();
    return;
  }
  const ignore = (): void => undefined;
  try {
    // Le prime versioni accettano solo la funzione: lì la dissolvenza predefinita sostituisce il taglio.
    const hasTypes = 'types' in ViewTransition.prototype;
    const transition = hasTypes ? document.startViewTransition({ update, types }) : document.startViewTransition(update);
    // Un taglio interrotto da un altro taglio rifiuta queste promesse: è previsto.
    transition.ready.catch(ignore);
    transition.finished.catch(ignore);
    transition.updateCallbackDone.catch((error: unknown) => console.error('[cell-break] cambio progetto fallito', error));
  } catch {
    update();
  }
}
