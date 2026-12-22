import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { CalloutPoint } from '../engine/CellBreakEngine';
import { modelName } from '../state/projects';
import type { AiModelId, ProjectEntry } from '../types/project';

export interface CalloutHandle {
  /** Chiamata dal motore a ogni frame mentre l'oggetto è aperto; lista vuota = chiuso. */
  update(points: readonly CalloutPoint[], progress: number): void;
}

interface CalloutLayerProps {
  ref: Ref<CalloutHandle>;
  project: ProjectEntry;
  filter: AiModelId | null;
  /** In Flat Mode non ci sono coordinate 3D: le schede si dispongono da sole in griglia. */
  asGrid: boolean;
}

interface Card {
  element: HTMLElement;
  lines: SVGPolylineElement[];
  dot: SVGCircleElement;
  side: -1 | 1;
  x: number;
  y: number;
  height: number;
  placed: boolean;
}

const GAP = 12;
const REACH = 64;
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
  return ys;
}

/** Callout tecnici: una scheda per pezzo, colorata con il modello che lo ha curato. */
export function CalloutLayer({ ref, project, filter, asGrid }: CalloutLayerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, Card>());
  const size = useRef({ width: 0, height: 0, stageWidth: 0, card: 0 });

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
      size.current = { width: root.clientWidth, height: root.clientHeight, stageWidth: window.innerWidth, card: width };
    };
    for (const callout of project.explodedCallouts) {
      const element = root.querySelector<HTMLElement>(`[data-card="${callout.partId}"]`);
      const line = root.querySelector<SVGGElement>(`[data-line="${callout.partId}"]`);
      if (!element || !line) continue;
      cards.current.set(callout.partId, {
        element,
        lines: [...line.querySelectorAll('polyline')],
        dot: line.querySelector('circle')!,
        side: 1,
        x: 0,
        y: 0,
        height: 0,
        placed: false,
      });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    measure();
    return () => observer.disconnect();
  }, [project, asGrid]);

  useImperativeHandle(
    ref,
    () => ({
      update(points, progress) {
        const root = layer.current;
        if (!root) return;
        const visible = progress > SHOW_AT && points.length > 0;
        if (root.dataset.on !== String(visible)) {
          root.dataset.on = String(visible);
          for (const card of cards.current.values()) card.placed = false;
        }
        if (!visible) return;

        const { width, height, card: cardWidth } = size.current;
        const entries = points.flatMap((point) => {
          const card = cards.current.get(point.partId);
          return card ? [{ card, point }] : [];
        });
        if (entries.length === 0 || width === 0) return;
        const xs = entries.map((entry) => entry.point.x);
        const ys = entries.map((entry) => entry.point.y);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const edge = Math.max(16, width * 0.022);

        const place = (card: Card, x: number, y: number, point: CalloutPoint, from: 'side' | 'above' | 'below' = 'side'): void => {
          // Le schede seguono l'oggetto con calma; piccole oscillazioni non le spostano.
          if (!card.placed) {
            card.x = x;
            card.y = y;
            card.placed = true;
          } else {
            if (Math.abs(x - card.x) > 10) card.x += (x - card.x) * 0.22;
            if (Math.abs(y - card.y) > 10) card.y += (y - card.y) * 0.22;
          }
          card.element.style.transform = `translate(${card.x.toFixed(1)}px, ${card.y.toFixed(1)}px)`;
          const isLeft = card.x + cardWidth / 2 < point.x;
          let startX = isLeft ? card.x + cardWidth : card.x;
          let startY = card.y + Math.min(20, card.height / 2);
          let bendX = startX + (isLeft ? 1 : -1) * Math.min(26, Math.abs(point.x - startX) / 2);
          let bendY = startY;
          if (from !== 'side') {
            // Scheda sopra o sotto l'oggetto: il filo esce dal bordo che guarda il pezzo.
            startX = Math.max(card.x + 18, Math.min(card.x + cardWidth - 28, point.x));
            startY = from === 'above' ? card.y + card.height : card.y;
            bendX = startX;
            bendY = startY + (from === 'above' ? 14 : -14);
          }
          const path = `${startX.toFixed(1)},${startY.toFixed(1)} ${bendX.toFixed(1)},${bendY.toFixed(1)} ${point.x.toFixed(1)},${point.y.toFixed(1)}`;
          for (const line of card.lines) line.setAttribute('points', path);
          card.dot.setAttribute('cx', point.x.toFixed(1));
          card.dot.setAttribute('cy', point.y.toFixed(1));
        };

        if (width < height) {
          // Schermo verticale: le schede vanno sopra e sotto l'oggetto, su due colonne.
          entries.sort((a, b) => a.point.y - b.point.y);
          const half = Math.floor(entries.length / 2);
          const groups = [entries.slice(0, half), entries.slice(half)];
          groups.forEach((group, g) => {
            const byX = [...group].sort((a, b) => a.point.x - b.point.x);
            const tallest = Math.max(...group.map((entry) => entry.card.height), 0) + GAP;
            byX.forEach(({ card, point }, i) => {
              const row = Math.floor(i / 2);
              const isAlone = i === byX.length - 1 && byX.length % 2 === 1;
              const x = isAlone ? (width - cardWidth) / 2 : i % 2 === 0 ? edge : width - edge - cardWidth;
              const y =
                g === 0
                  ? Math.max(height * 0.1, Math.min(...ys) - 70 - tallest * (Math.ceil(byX.length / 2) - row))
                  : Math.min(height * 0.8 - tallest * (Math.ceil(byX.length / 2) - row), Math.max(...ys) + 70 + tallest * row);
              place(card, x, y, point, g === 0 ? 'above' : 'below');
            });
          });
          return;
        }

        const center = (minX + maxX) / 2;
        for (const { card, point } of entries) {
          const lean = point.x - center;
          // Isteresi: una scheda cambia lato solo se il pezzo ci è passato davvero.
          if (!card.placed || Math.abs(lean) > width * 0.06) card.side = lean < 0 ? -1 : 1;
        }
        const top = height * 0.115;
        const bottom = height * 0.875;
        for (const side of [-1, 1] as const) {
          const column = entries
            .filter((entry) => entry.card.side === side)
            .sort((a, b) => a.point.y - b.point.y)
            .map(({ card, point }) => ({ card, point, want: point.y - card.height * 0.5 }));
          const stackY = stack(column, top, bottom);
          const x = side < 0 ? Math.max(edge, minX - REACH - cardWidth) : Math.min(width - edge - cardWidth, maxX + REACH);
          column.forEach(({ card, point }, i) => place(card, x, stackY[i]!, point));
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
            <g key={callout.partId} data-line={callout.partId} data-model={callout.owner} data-dim={filter !== null && filter !== callout.owner}>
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
          data-model={callout.owner}
          data-dim={filter !== null && filter !== callout.owner}
          style={{ '--i': i } as React.CSSProperties}
        >
          <h3>{callout.label}</h3>
          <p>{callout.detail}</p>
          <b>{modelName(callout.owner)}</b>
        </article>
      ))}
    </div>
  );
}
