import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { CalloutBounds, CalloutPoint } from '../engine/CellBreakEngine';
import type { ProjectEntry } from '../types/project';

export interface CalloutHandle {
  /** Chiamata dal motore a ogni frame mentre l'oggetto è aperto; lista vuota = chiuso. */
  update(points: readonly CalloutPoint[], progress: number, bounds: Readonly<CalloutBounds>): void;
}

interface CalloutLayerProps {
  ref: Ref<CalloutHandle>;
  project: ProjectEntry;
  /** In Flat Mode non ci sono coordinate 3D: le schede si dispongono da sole in griglia. */
  asGrid: boolean;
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

/** Callout tecnici: una scheda per pezzo, legata da un filo. */
export function CalloutLayer({ ref, project, asGrid }: CalloutLayerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, Card>());
  const size = useRef({ width: 0, height: 0, card: 0, top: 0, bottom: 0 });
  const lastUpdate = useRef(0);

  useLayoutEffect(() => {
    const root = layer.current!;
    cards.current.clear();
    if (asGrid) return;
    const measure = (): void => {
      let width = 0;
      for (const card of cards.current.values()) {
        card.height = card.element.offsetHeight;
        card.placed = false;
        width = card.element.offsetWidth;
      }
      const { clientWidth, clientHeight } = root;
      const isPortrait = clientWidth < clientHeight;
      // offsetTop ignora le trasformazioni: vale anche mentre la barra è fuori campo per la scheda aperta.
      const header = root.parentElement!.querySelector<HTMLElement>('.hud-top')!;
      const footer = root.parentElement!.querySelector<HTMLElement>(isPortrait ? '.brief' : '.state')!;
      size.current = {
        width: clientWidth,
        height: clientHeight,
        card: width,
        top: Math.max(isPortrait ? 0 : clientHeight * 0.115, header.offsetTop + header.offsetHeight + 8),
        bottom: Math.min(clientHeight * 0.875, footer.offsetTop - 8),
      };
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const callout of project.explodedCallouts) {
      const element = root.querySelector<HTMLElement>(`[data-card="${callout.partId}"]`);
      const line = root.querySelector<SVGGElement>(`[data-line="${callout.partId}"]`);
      if (!element || !line) continue;
      cards.current.set(callout.partId, {
        element,
        lines: [...line.querySelectorAll('polyline')],
        dot: line.querySelector('circle')!,
        side: 1,
        slot: 0,
        x: 0,
        y: 0,
        height: 0,
        placed: false,
      });
      // Anche le schede: cambiano altezza quando arriva il font o il titolo va a capo.
      observer.observe(element);
    }
    measure();
    return () => observer.disconnect();
  }, [project, asGrid]);

  useImperativeHandle(
    ref,
    () => ({
      update(points, progress, bounds) {
        const root = layer.current;
        if (!root) return;
        const visible = progress > SHOW_AT && points.length > 0;
        if (root.dataset.on !== String(visible)) {
          root.dataset.on = String(visible);
          for (const card of cards.current.values()) card.placed = false;
        }
        if (!visible) return;

        const { width, height, card: cardWidth, top, bottom } = size.current;
        const entries = points.flatMap((point) => {
          const card = cards.current.get(point.partId);
          return card ? [{ card, point }] : [];
        });
        if (entries.length === 0 || width === 0) return;
        const xs = entries.map((entry) => entry.point.x);
        const edge = Math.max(16, width * 0.022);
        // Aria tra schede e sagoma: comprende il contorno chiaro, che cresce con l'altezza dello schermo.
        const air = Math.max(22, height * 0.028);

        // Passo legato al tempo: su uno schermo lento le schede arrivano nello stesso momento.
        const now = performance.now();
        const follow = 1 - Math.exp(-(now - lastUpdate.current) * 0.015);
        lastUpdate.current = now;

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
          const below = Math.min(bottom - tall - (entries.length > 5 ? GAP + tall : 0), bounds.maxY + air);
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
          const stackY = stack(column, top, bottom);
          const x = side < 0 ? Math.max(edge, bounds.minX - air - cardWidth) : Math.min(width - edge - cardWidth, bounds.maxX + air);
          column.forEach((entry, i) => place(entry, x, stackY[i]!));
        }
      },
    }),
    [],
  );

  return (
    <div ref={layer} className="layer-callouts callouts" data-grid={asGrid} data-on={asGrid}>
      {!asGrid && (
        <svg aria-hidden="true">
          {project.explodedCallouts.map((callout) => (
            <g key={callout.partId} data-line={callout.partId}>
              <polyline />
              <polyline />
              <circle r="6" />
            </g>
          ))}
        </svg>
      )}
      {project.explodedCallouts.map((callout, i) => (
        <article
          key={callout.partId}
          className="callout"
          data-card={callout.partId}
          style={{ '--i': i } as React.CSSProperties}
        >
          <h3>{callout.label}</h3>
          <p>{callout.detail}</p>
        </article>
      ))}
    </div>
  );
}
