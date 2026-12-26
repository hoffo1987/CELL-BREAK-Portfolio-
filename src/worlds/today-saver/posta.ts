/** Ciò che i tasti della scheda chiedono al banco. Il resto passa già dal motore: `data-cue` in un verso, `signal` nell'altro. */

interface Errands {
  /** Manda il file dal campo al vassoio. */
  salva: null;
  /** Chiude la ghigliottina sull'avanzamento, o la riapre da capo. */
  ferma: null;
  /** Un foglio della pila sale o scende di un posto. */
  sposta: { sheet: number; by: 1 | -1 };
  /** Porta il video su questo fotogramma, da 0. */
  fotogramma: number;
}

const line = new EventTarget();
export const send = <E extends keyof Errands>(errand: E, what: Errands[E]): void => void line.dispatchEvent(new CustomEvent(errand, { detail: what }));
export const onErrand = <E extends keyof Errands>(errand: E, act: (what: Errands[E]) => void, signal: AbortSignal): void =>
  line.addEventListener(errand, (event) => act((event as CustomEvent<Errands[E]>).detail), { signal });
