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
/** Girato il telefono, la pagina ci mette qualche fotogramma ad assestarsi. */
const SETTLE_MS = 500;
/** Quanto resta lasciata, come minimo, una parola ritoccata col dito: qualche fotogramma. */
const AGAIN_MS = 140;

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

/** `progress`: 0 in cima alla scheda, 1 in fondo. */
export type OnRead = (marks: readonly ReadingMark[], progress: number) => void;

/**
 * Tiene il segno. Girando il telefono, o allargando la finestra, il testo cambia altezza sotto lo stesso scorrimento
 * e ci si ritroverebbe altrove: qui si ricorda a che punto di quale sezione si era, e ci si torna.
 */
class Bookmark {
  /** Dove comincia ogni sezione; prima di tutte c'è l'inizio del testo. */
  private starts: { section: HTMLElement | null; top: number }[] = [{ section: null, top: 0 }];
  private section: HTMLElement | null = null;
  private part = 0;
  /** Lo scorrimento a cui ha riportato lui: finché resta quello il segno è quello di prima, e a forza di girare non scivola. */
  private settled = -1;
  private turnedAt = -SETTLE_MS;
  private setting = '';

  constructor(private readonly scroller: HTMLElement) {}

  /** Come è impaginato il testo: la barra del browser e la tastiera cambiano solo l'altezza, e lì le righe non si muovono. */
  private get layout(): string {
    return `${this.scroller.clientWidth} ${getComputedStyle(this.scroller).fontSize}`;
  }

  private endOf(index: number): number {
    return this.starts[index + 1]?.top ?? this.scroller.scrollHeight;
  }

  /** Il punto che si legge scende con lo scorrimento: in cima è la prima riga, in fondo l'ultima. */
  mark(): void {
    const { scrollTop, scrollHeight, clientHeight } = this.scroller;
    if (scrollTop === this.settled || this.layout !== this.setting) return;
    const line = clamp(scrollTop / Math.max(1, scrollHeight - clientHeight), 0, 1) * scrollHeight;
    const index = this.starts.findLastIndex(({ top }) => top <= line);
    const { section, top } = this.starts[index] ?? this.starts[0]!;
    this.section = section;
    this.part = (line - top) / Math.max(1, this.endOf(Math.max(0, index)) - top);
    this.settled = -1;
  }

  /** Le sezioni sono state misurate di nuovo. */
  update(sections: readonly { element: HTMLElement; top: number }[]): void {
    this.starts = [{ section: null, top: 0 }, ...sections.map(({ element, top }) => ({ section: element, top }))];
    const { layout, scroller } = this;
    const isTurned = this.setting !== '' && layout !== this.setting;
    this.setting = layout;
    if (isTurned) this.turnedAt = performance.now();
    const isSettling = scroller.scrollTop === this.settled && performance.now() - this.turnedAt < SETTLE_MS;
    const index = this.starts.findIndex(({ section }) => section === this.section);
    if (!(isTurned || isSettling) || index < 0) {
      this.settled = -1;
      this.mark();
      return;
    }
    const { top } = this.starts[index]!;
    const line = top + (this.endOf(index) - top) * this.part;
    scroller.scrollTo({ top: (line / scroller.scrollHeight) * (scroller.scrollHeight - scroller.clientHeight), behavior: 'instant' });
    this.settled = scroller.scrollTop;
  }
}

/**
 * Segue la lettura: dice quanto si è dentro ogni sezione marcata con `data-shot`, a ogni scorrimento e a ogni cambio di misura.
 * Restituisce la funzione che smette.
 */
export function followReading(scroller: HTMLElement, onRead: OnRead): () => void {
  const bookmark = new Bookmark(scroller);
  let sections: Section[] = [];
  let frame = 0;

  const read = (): void => {
    frame = 0;
    bookmark.mark();
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    const marks = sections.map(({ shot, from, to }) => {
      const t = clamp((scrollTop - from) / Math.max(1, to - from), 0, 1);
      return { shot, amount: t * t * (3 - 2 * t) };
    });
    onRead(marks, clamp(scrollTop / Math.max(1, scrollHeight - clientHeight), 0, 1));
  };
  const schedule = (): void => {
    if (frame === 0) frame = requestAnimationFrame(read);
  };
  const measure = (): void => {
    // Una parte nascosta a questa misura non ha un posto nel testo.
    const elements = [...scroller.querySelectorAll<HTMLElement>('[data-shot]')].filter((element) => element.getClientRects().length > 0);
    const tops = elements.map((element) => ({ element, shot: element.dataset.shot!, top: offsetIn(scroller, element) }));
    bookmark.update(tops);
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
    onRead([], 0);
  };
}

/**
 * Mette `data-seen` su ogni `[data-reveal]` la prima volta che entra nella parte che si legge: come arriva lo decide il CSS del mondo
 * (`[data-reveal]:not([data-seen])` è la posa di partenza). Con il movimento ridotto c'è già tutto.
 */
export function followReveals(scroller: HTMLElement, isCalm: boolean): () => void {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        (target as HTMLElement).dataset.seen = '';
        observer.unobserve(target);
      }
    },
    { root: scroller, rootMargin: '0px 0px -10% 0px' },
  );
  const collect = (): void => {
    for (const element of scroller.querySelectorAll<HTMLElement>('[data-reveal]:not([data-seen])')) {
      if (isCalm) element.dataset.seen = '';
      else observer.observe(element);
    }
  };
  const changes = new MutationObserver(collect);
  changes.observe(scroller, { childList: true, subtree: true });
  collect();
  return () => {
    observer.disconnect();
    changes.disconnect();
  };
}

/**
 * Le parole indicano le cose: passando (o col fuoco) su un elemento `data-cue="nome"` la scena riceve quel nome in `frame.cue`.
 * Col dito il nome resta acceso finché non se ne tocca un altro; ritoccare lo stesso lo spegne un attimo e lo riaccende.
 */
export function followCues(root: HTMLElement, onCue: (name: string | null) => void): () => void {
  let current: string | null = null;
  /** Dove sta il mouse, o dove si è posato il dito l'ultima volta. */
  let pointed: string | null = null;
  /** Che cosa era indicato quando il dito ha toccato: il fuoco, che cambia prima del clic, non deve contare. */
  let touched: string | null = null;
  let again = 0;
  const cueOf = (target: EventTarget | null): string | null => (target instanceof Element ? target.closest<HTMLElement>('[data-cue]')?.dataset.cue : null) ?? null;
  const say = (name: string | null): void => {
    if (name === current) return;
    current = name;
    onCue(name);
  };
  const point = (target: EventTarget | null): void => {
    clearTimeout(again);
    again = 0;
    pointed = cueOf(target);
    say(pointed);
  };
  /** Col dito una parola resta indicata finché non se ne tocca un'altra: ritoccarla vale come lasciarla e riprenderla. */
  const tap = (target: EventTarget | null): void => {
    const isAgain = touched !== null && touched === cueOf(target);
    point(isAgain ? null : target);
    if (!isAgain) return;
    // Dove il 3D va piano in quel tempo può non esserci stato nemmeno un fotogramma: se ne aspetta comunque uno.
    const mine = (again = window.setTimeout(() => requestAnimationFrame(() => again === mine && point(target)), AGAIN_MS));
  };
  const stop = new AbortController();
  const { signal } = stop;
  root.addEventListener('pointerover', (event) => event.pointerType !== 'touch' && point(event.target), { signal });
  root.addEventListener('pointerleave', (event) => event.pointerType !== 'touch' && point(null), { signal });
  root.addEventListener('pointerdown', () => (touched = current), { signal });
  root.addEventListener('click', (event) => (event as PointerEvent).pointerType === 'touch' && tap(event.target), { signal });
  root.addEventListener('focusin', (event) => say(cueOf(event.target)), { signal });
  // Dopo un clic il pulsante perde il fuoco apposta (vedi `useShortcuts`): chi lo sta ancora indicando non ha smesso di farlo.
  root.addEventListener('focusout', (event) => event.relatedTarget === null && say(pointed), { signal });
  return () => {
    stop.abort();
    clearTimeout(again);
    again = 0;
    say(null);
  };
}
