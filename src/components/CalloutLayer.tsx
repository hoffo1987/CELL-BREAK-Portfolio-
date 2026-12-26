import { type Ref, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import anchors from '../data/anchors.json';
import type { CalloutBounds, CalloutPoint } from '../engine/CellBreakEngine';
import type { ProjectEntry } from '../types/project';

export interface CalloutHandle {
  /** Chiamata dal motore a ogni frame mentre l'oggetto è aperto; lista vuota = chiuso. */
  update(points: readonly CalloutPoint[], progress: number, bounds: Readonly<CalloutBounds>): void;
}

interface CalloutLayerProps {
  ref: Ref<CalloutHandle>;
  project: ProjectEntry;
  /** Senza 3D l'oggetto non si apre: i fili vanno ai pezzi della sua immagine ferma. */
  isStill: boolean;
  /** Con le impostazioni aperte il Tab non ci passa: qualcuna è coperta. */
  isMute: boolean;
}

interface Card {
  element: HTMLElement;
  lines: SVGPolylineElement[];
  dot: SVGCircleElement;
  side: -1 | 1;
  /** Schermo verticale: indice del posto occupato. */
  slot: number;
  x: number;
  y: number;
  height: number;
  placed: boolean;
}

interface Entry {
  card: Card;
  point: CalloutPoint;
}

/** Un posto sopra o sotto l'oggetto: il filo esce tra `from` e `to` e piega solo arrivato a `bendY`. */
interface Slot {
  x: number;
  y: number;
  from: number;
  to: number;
  bendY: number;
}

const GAP = 12;
/** Scarto dal posto ideale entro cui una scheda resta ferma: metà di GAP, così due vicine non si toccano mai. */
const SLACK = GAP / 2;
/** Tratto verticale del filo prima della piega. */
const STUB = 14;
/** Pixel da guadagnare perché valga la pena scambiare due schede. */
const SWAP_GAIN = 16;
const SHOW_AT = 0.55;

/** Misurati da `scripts/build-stills.mjs`, in parti del lato dell'immagine. */
const ANCHORS: Record<string, { box: number[]; parts: Record<string, number[]> }> = anchors;

/** Dove accanto all'oggetto c'è posto solo per i nomi, le schede sono pulsanti e la spiegazione si legge una per volta. Stessa condizione in `components.css`. */
const NAMES_ONLY = matchMedia('(max-aspect-ratio: 1/1) and (max-width: 40rem), (max-height: 640px)');
const onNamesOnly = (notify: () => void): (() => void) => {
  NAMES_ONLY.addEventListener('change', notify);
  return () => NAMES_ONLY.removeEventListener('change', notify);
};

/** Impila le schede di un lato senza sovrapposizioni, restando il più vicino possibile al proprio pezzo. */
function stack(cards: { card: Card; want: number }[], top: number, bottom: number): number[] {
  const ys: number[] = [];
  let cursor = top;
  for (const { card, want } of cards) {
    const y = Math.max(cursor, want);
    ys.push(y);
    cursor = y + card.height + GAP;
  }
  let limit = bottom;
  for (let i = cards.length - 1; i >= 0; i--) {
    ys[i] = Math.min(ys[i]!, limit - cards[i]!.card.height);
    limit = ys[i]! - GAP;
  }
  // Se la colonna è più alta dello spazio sborda in basso: in alto coprirebbe la testata.
  cursor = top;
  for (let i = 0; i < cards.length; i++) {
    ys[i] = Math.max(ys[i]!, cursor);
    cursor = ys[i]! + cards[i]!.card.height + GAP;
  }
  return ys;
}

const exitX = (slot: Slot, point: CalloutPoint): number => Math.max(slot.from, Math.min(slot.to, point.x));
const isAbove = (slot: Slot): boolean => slot.bendY > slot.y;
const reach = (slot: Slot, point: CalloutPoint): number => Math.hypot(exitX(slot, point) - point.x, slot.bendY - point.y);

/**
 * Scambia le schede finché conviene: sopra restano i pezzi più alti, sotto i più bassi,
 * e tra vicine vince il filo più corto. A lunghezza minima nessun filo ne incrocia un altro.
 */
function untangle(entries: readonly Entry[], slots: readonly Slot[]): void {
  let isTangled = true;
  while (isTangled) {
    isTangled = false;
    for (const a of entries) {
      for (const b of entries) {
        const [slotA, slotB] = [slots[a.card.slot]!, slots[b.card.slot]!];
        const gain =
          isAbove(slotA) === isAbove(slotB)
            ? reach(slotA, a.point) + reach(slotB, b.point) - reach(slotB, a.point) - reach(slotA, b.point)
            : (a.point.y - b.point.y) * (isAbove(slotA) ? 1 : -1);
        // Scritto così un NaN non scambia nulla e il ciclo finisce sempre.
        if (!(gain > SWAP_GAIN)) continue;
        [a.card.slot, b.card.slot] = [b.card.slot, a.card.slot];
        isTangled = true;
      }
    }
  }
}

/** Mette le schede attorno all'oggetto e tira i fili. */
class Board {
  private readonly cards = new Map<string, Card>();
  /** Dove c'è posto solo per i nomi: l'ingombro della spiegazione più lunga. Le targhette le stanno sopra e non si muovono quando se ne sceglie un'altra. */
  private readonly ruler: HTMLElement | null;
  private size = { width: 0, height: 0, card: 0, top: 0, bottom: 0, aboveDetail: 0 };
  /** Larghezza lasciata alla spiegazione. */
  private room = 0;
  private lastUpdate = 0;

  constructor(
    private readonly root: HTMLElement,
    project: ProjectEntry,
  ) {
    for (const { partId } of project.explodedCallouts) {
      const element = root.querySelector<HTMLElement>(`[data-card="${partId}"]`);
      const line = root.querySelector<SVGGElement>(`[data-line="${partId}"]`);
      if (!element || !line) continue;
      const [lines, dot] = [[...line.querySelectorAll('polyline')], line.querySelector('circle')!];
      this.cards.set(partId, { element, lines, dot, side: 1, slot: 0, x: 0, y: 0, height: 0, placed: false });
    }
    this.ruler = root.querySelector('.callout-ruler');
  }

  /** Da rifare quando cambia lo schermo o l'altezza di una scheda: arriva il font, un titolo va a capo. */
  measure(): void {
    let width = 0;
    for (const card of this.cards.values()) {
      card.height = card.element.offsetHeight;
      card.placed = false;
      width = card.element.offsetWidth;
    }
    const { clientWidth, clientHeight, parentElement } = this.root;
    const isPortrait = clientWidth < clientHeight;
    // offsetTop ignora le trasformazioni: vale anche mentre la barra è fuori campo per la scheda aperta.
    const header = parentElement!.querySelector<HTMLElement>('.hud-top')!;
    const state = parentElement!.querySelector<HTMLElement>('.state')!;
    // Sdraiando il telefono la riga dello stato non c'è: in fondo restano i pulsanti.
    const footer = isPortrait || state.offsetHeight === 0 ? parentElement!.querySelector<HTMLElement>('.brief')! : state;
    const bottom = Math.min(clientHeight * 0.875, footer.offsetTop - 8);
    this.size = {
      width: clientWidth,
      height: clientHeight,
      card: width,
      top: Math.max(isPortrait ? 0 : clientHeight * 0.115, header.offsetTop + header.offsetHeight + 8),
      bottom,
      aboveDetail: this.ruler ? Math.min(bottom, this.ruler.offsetTop - GAP) : bottom,
    };
  }

  watch(observer: ResizeObserver): void {
    observer.observe(this.root);
    for (const { element } of this.cards.values()) observer.observe(element);
    if (this.ruler) observer.observe(this.ruler);
  }

  /** Senza 3D: i pezzi sono dove li mostra l'immagine. */
  updateStill(poster: Element, artifact: string): void {
    const { box, parts } = ANCHORS[artifact] ?? { box: [0, 0, 1, 1], parts: {} };
    const [frame, origin] = [poster.getBoundingClientRect(), this.root.getBoundingClientRect()];
    const x = (u: number): number => frame.left - origin.left + u * frame.width;
    const y = (v: number): number => frame.top - origin.top + v * frame.height;
    const points = Object.entries(parts).map(([partId, [u, v]]) => ({ partId, x: x(u!), y: y(v!) }));
    this.update(points, 1, { minX: x(box[0]!), minY: y(box[1]!), maxX: x(box[2]!), maxY: y(box[3]!) });
  }

  readonly update: CalloutHandle['update'] = (points, progress, bounds) => {
    const { root, cards } = this;
    const visible = progress > SHOW_AT && points.length > 0;
    if (root.dataset.on !== String(visible)) {
      root.dataset.on = String(visible);
      for (const card of cards.values()) card.placed = false;
    }
    if (!visible) return;

    const { width, height, card: cardWidth, top, bottom, aboveDetail } = this.size;
    const entries = points.flatMap((point) => {
      const card = cards.get(point.partId);
      return card ? [{ card, point }] : [];
    });
    if (entries.length === 0 || width === 0) return;
    const xs = entries.map((entry) => entry.point.x);
    const edge = Math.max(16, width * 0.022);
    // Aria tra schede e sagoma: comprende il contorno chiaro, che cresce con l'altezza dello schermo.
    const air = Math.max(22, height * 0.028);

    // Passo legato al tempo: su uno schermo lento le schede arrivano nello stesso momento.
    const now = performance.now();
    const follow = 1 - Math.exp(-(now - this.lastUpdate) * 0.015);
    this.lastUpdate = now;

    const place = ({ card, point }: Entry, x: number, y: number, slot?: Slot): void => {
      // Le schede seguono l'oggetto con calma; piccole oscillazioni non le spostano.
      if (!card.placed) {
        card.x = x;
        card.y = y;
        card.placed = true;
      } else {
        if (Math.abs(x - card.x) > SLACK) card.x += (x - card.x) * follow;
        if (Math.abs(y - card.y) > SLACK) card.y += (y - card.y) * follow;
      }
      card.element.style.transform = `translate(${card.x.toFixed(1)}px, ${card.y.toFixed(1)}px)`;
      const isLeft = card.x + cardWidth / 2 < point.x;
      let startX = isLeft ? card.x + cardWidth : card.x;
      let startY = card.y + Math.min(20, card.height / 2);
      let bendX = startX + (isLeft ? 1 : -1) * Math.min(26, Math.abs(point.x - startX) / 2);
      let bendY = startY;
      if (slot) {
        // Scheda sopra o sotto l'oggetto: il filo esce dal bordo che guarda il pezzo.
        startX = exitX(slot, point) + card.x - slot.x;
        startY = isAbove(slot) ? card.y + card.height : card.y;
        bendX = startX;
        bendY = slot.bendY;
      }
      const path = `${startX.toFixed(1)},${startY.toFixed(1)} ${bendX.toFixed(1)},${bendY.toFixed(1)} ${point.x.toFixed(1)},${point.y.toFixed(1)}`;
      for (const line of card.lines) line.setAttribute('points', path);
      card.dot.setAttribute('cx', point.x.toFixed(1));
      card.dot.setAttribute('cy', point.y.toFixed(1));
    };

    if (width < height) {
      // Schermo verticale: tre schede sopra e tre sotto. Quella esterna è sola e il suo filo passa tra le due che ha accanto.
      const tall = Math.max(...entries.map((entry) => entry.card.height));
      const above = Math.max(top + tall + GAP, bounds.minY - air - tall);
      const below = Math.min(aboveDetail - tall - (entries.length > 5 ? GAP + tall : 0), bounds.maxY + air);
      const right = width - edge - cardWidth;
      const seat = (x: number, y: number, bendY: number): Slot => ({ x, y, from: x + 18, to: x + cardWidth - 28, bendY });
      const slots = [
        seat(edge, above, above + tall + STUB),
        seat(right, above, above + tall + STUB),
        { x: (width - cardWidth) / 2, y: above - GAP - tall, from: width / 2, to: width / 2, bendY: above + tall + STUB },
        seat(edge, below, below - STUB),
        seat(right, below, below - STUB),
        { x: (width - cardWidth) / 2, y: below + tall + GAP, from: width / 2, to: width / 2, bendY: below - STUB },
      ];
      // I posti sono sei: un pezzo in più resta senza scheda, non senza disegno.
      entries.length = Math.min(entries.length, slots.length);
      if (entries.some((entry) => !entry.card.placed)) {
        entries.sort((a, b) => a.point.y - b.point.y).forEach((entry, i) => (entry.card.slot = i));
      }
      untangle(entries, slots);
      for (const entry of entries) {
        const slot = slots[entry.card.slot]!;
        place(entry, slot.x, slot.y, slot);
      }
      return;
    }

    const center = (Math.min(...xs) + Math.max(...xs)) / 2;
    for (const { card, point } of entries) {
      const lean = point.x - center;
      // Isteresi: una scheda cambia lato solo se il pezzo ci è passato davvero.
      if (!card.placed || Math.abs(lean) > width * 0.06) card.side = lean < 0 ? -1 : 1;
    }
    const most = Math.ceil(entries.length / 2);
    for (const side of [-1, 1] as const) {
      // Colonna troppo piena: i pezzi più vicini al centro passano dall'altra parte.
      const crowd = entries.filter((entry) => entry.card.side === side).sort((a, b) => side * (b.point.x - a.point.x));
      for (const { card } of crowd.slice(most)) card.side = side < 0 ? 1 : -1;
    }
    for (const side of [-1, 1] as const) {
      const column = entries
        .filter((entry) => entry.card.side === side)
        .sort((a, b) => a.point.y - b.point.y)
        .map(({ card, point }) => ({ card, point, want: point.y - card.height * 0.5 }));
      const stackY = stack(column, top, side < 0 ? aboveDetail : bottom);
      const x = side < 0 ? Math.max(edge, bounds.minX - air - cardWidth) : Math.min(width - edge - cardWidth, bounds.maxX + air);
      column.forEach((entry, i) => place(entry, x, stackY[i]!));
      if (side > 0 || !this.ruler) continue;
      // La spiegazione sta sotto la colonna: a filo con lei se è vicina al margine, altrimenti dal margine in poi.
      const start = x - edge < 24 ? x : edge;
      const room = Math.round(x + cardWidth - start);
      // L'oggetto dondola: si rifà solo se il posto è cambiato davvero, altrimenti andrebbe a capo di continuo.
      if (Math.abs(room - this.room) <= SWAP_GAIN) continue;
      this.room = room;
      root.style.setProperty('--room', `${room}px`);
      root.style.setProperty('--start', `${start.toFixed(1)}px`);
    }
  };
}

/** Le targhette dell'oggetto aperto: una per pezzo, legata da un filo. Va rimontata a ogni progetto. */
export function CalloutLayer({ ref, project, isStill, isMute }: CalloutLayerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const board = useRef<Board | null>(null);
  const isNamesOnly = useSyncExternalStore(onNamesOnly, () => NAMES_ONLY.matches);
  const [chosen, setChosen] = useState(0);
  const { explodedCallouts: pieces, artifact } = project;

  useLayoutEffect(() => {
    const instance = new Board(layer.current!, project);
    board.current = instance;
    const poster = isStill ? layer.current!.parentElement!.querySelector('.stage-poster') : null;
    const measure = (): void => {
      instance.measure();
      if (poster) instance.updateStill(poster, artifact);
    };
    const observer = new ResizeObserver(measure);
    instance.watch(observer);
    if (poster) observer.observe(poster);
    measure();
    return () => observer.disconnect();
  }, [project, artifact, isStill, isNamesOnly]);

  useImperativeHandle(ref, () => ({ update: (points, progress, bounds) => board.current?.update(points, progress, bounds) }), []);

  return (
    <div ref={layer} className="layer-callouts callouts">
      <svg aria-hidden="true">
        {pieces.map(({ partId }, i) => (
          <g key={partId} data-line={partId} data-chosen={isNamesOnly && i === chosen}>
            <polyline />
            <polyline />
            <circle r="6" />
          </g>
        ))}
      </svg>
      {pieces.map(({ partId, label, detail }, i) => {
        const shared = { className: 'callout', 'data-card': partId, style: { '--i': i } as React.CSSProperties };
        return isNamesOnly ? (
          <button key={partId} type="button" {...shared} tabIndex={isMute ? -1 : undefined} aria-pressed={i === chosen} onClick={() => setChosen(i)}>
            <b>{label}</b>
          </button>
        ) : (
          <article key={partId} {...shared}>
            <h2>{label}</h2>
            <p>{detail}</p>
          </article>
        );
      })}
      {isNamesOnly && (
        <>
          <div className="callout-detail callout-ruler" aria-hidden="true">
            {pieces.map((piece) => (
              <p key={piece.partId}>
                <b>{piece.label}.</b> {piece.detail}
              </p>
            ))}
          </div>
          <p className="callout-detail" role="status">
            <b>{pieces[chosen]?.label}.</b> {pieces[chosen]?.detail}
          </p>
        </>
      )}
    </div>
  );
}
