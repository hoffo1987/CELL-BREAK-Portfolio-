import { useEffect, useLayoutEffect, useRef } from 'react';
import { FIREFLIES, FLAKES, LEAVES, PETALS } from './colors';
import { useArrival } from './firstSight';
import { hash3 } from './noise';

/** I 1.500 cubetti in volo, contati uno per uno: arrivano dal cielo della pagina e si mettono in fila. Un soffio li porta via e li fa tornare. */

const COLORS = [PETALS, FIREFLIES, LEAVES, FLAKES] as const;
const STEP = 5;
const SIDE = 4;
/** Ogni dieci colonne e ogni cinque file c'è una corsia: a mucchi di cinquanta si contano. */
const GAP = 8;
/** Il cielo da cui scendono, sopra la prima fila. */
const HEADROOM = 34;
const FALL_MS = 340;
const STAGGER_MS = 330;
const ARRIVAL_MS = FALL_MS + STAGGER_MS;
const BLOW_MS = 620;

const easeOut = (t: number): number => 1 - (1 - t) ** 3;
const left = (column: number): number => column * STEP + Math.floor(column / 10) * GAP;
const top = (row: number): number => HEADROOM + row * STEP + Math.floor(row / 5) * GAP;

interface FlockProps {
  count: number;
  season: number;
  /** Cresce a ogni soffio. */
  gusts: number;
}

export function Flock({ count, season, gusts }: FlockProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const columns = matchMedia('(max-aspect-ratio: 1/1)').matches ? 50 : 100;
  const rows = Math.ceil(count / columns);

  /** Millisecondi dall'inizio dell'arrivo; se negativi, dall'inizio del soffio che li porta via. */
  const paint = (ms: number): void => {
    const pen = canvas.current?.getContext('2d');
    if (!pen) return;
    pen.clearRect(0, 0, pen.canvas.width, pen.canvas.height);
    const colors = COLORS[season]!;
    for (let i = 0; i < count; i++) {
      const [column, row] = [i % columns, Math.floor(i / columns)];
      const chance = hash3(i, 0, 0, 31);
      let [x, y, side] = [left(column), top(row), SIDE];
      if (ms < 0) {
        // La folata entra da sinistra e li stacca uno dopo l'altro.
        const t = Math.max(0, (-ms - (column / columns) * 240 - chance * 90) / (BLOW_MS - 330));
        x += t * t * (150 + chance * 190);
        y -= Math.sin(Math.min(1, t) * 2.4) * (16 + chance * 46) * t;
        side *= Math.max(0, 1 - t);
      } else {
        const t = easeOut(Math.min(1, Math.max(0, (ms - (chance * 0.7 + (1 - row / rows) * 0.3) * STAGGER_MS) / FALL_MS)));
        if (t === 0) continue;
        y -= (1 - t) * (top(row) + 8);
        x += (1 - t) * (hash3(i, 1, 0, 31) - 0.5) * 46;
      }
      if (side < 0.4) continue;
      pen.fillStyle = `#${colors[Math.floor(hash3(i, 2, 0, 31) * colors.length)]!}`;
      pen.fillRect(x, y, side, side);
      // Lo spigolo in ombra: senza, un fiocco bianco sulla pagina chiara non si vedrebbe.
      pen.fillStyle = 'rgb(20 30 60 / 0.24)';
      pen.fillRect(x, y + side - 1, side, 1);
      pen.fillRect(x + side - 1, y, 1, side - 1);
    }
  };

  useLayoutEffect(() => paint(ARRIVAL_MS), [count, season, columns]);
  useArrival(canvas, ARRIVAL_MS, (t) => paint(t * ARRIVAL_MS));

  const latest = useRef(paint);
  useEffect(() => {
    latest.current = paint;
  });
  useEffect(() => {
    if (gusts === 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number): void => {
      const ms = Math.max(0, now - start);
      latest.current(ms < BLOW_MS ? -ms - 0.01 : ms - BLOW_MS);
      if (ms < BLOW_MS + ARRIVAL_MS) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      latest.current(ARRIVAL_MS);
    };
  }, [gusts]);

  return <canvas ref={canvas} className="gd-flock" width={left(columns - 1) + SIDE} height={top(rows - 1) + SIDE} aria-hidden="true" />;
}
