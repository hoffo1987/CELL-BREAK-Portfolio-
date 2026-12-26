/**
 * Il segno fatto a mano sul foglio a quadretti: il marchio disegnato con la matita, e i tratti di chi prova.
 * Le coordinate sono in quadretti, dall'angolo in alto a sinistra.
 */

type Point = readonly [x: number, y: number];
/** Un punto ogni tanto lungo il disegno; `down` = la matita tocca il foglio. */
interface PenPoint {
  x: number;
  y: number;
  down: boolean;
}

const TAU = Math.PI * 2;
/** Tremito di una mano ferma: poche onde lente, mai rumore. */
const wobble = (a: number, seed: number): number => 0.1 * Math.sin(a * 3 + seed) + 0.07 * Math.sin(a * 7.3 + seed * 2.1);

function arc(cx: number, cy: number, r: number, from: number, to: number, seed: number): Point[] {
  const count = Math.max(8, Math.round(Math.abs(to - from) * r * 2.6));
  return Array.from({ length: count + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / count;
    const at = r + wobble(a, seed) * Math.min(1, r / 4);
    return [cx + Math.cos(a) * at, cy + Math.sin(a) * at] as const;
  });
}

function line(a: Point, b: Point, seed: number): Point[] {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const count = Math.max(4, Math.round(length * 2.6));
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    const off = 0.09 * Math.sin(t * 5 + seed);
    return [a[0] + (b[0] - a[0]) * t - ((b[1] - a[1]) / length) * off, a[1] + (b[1] - a[1]) * t + ((b[0] - a[0]) / length) * off] as const;
  });
}

/** Un pallino riempito a spirale, come si fa con la matita. */
const blob = (cx: number, cy: number, r: number, turns: number, seed: number): Point[] =>
  Array.from({ length: turns * 14 }, (_, i) => {
    const t = i / (turns * 14 - 1);
    const a = t * turns * TAU + seed;
    const at = r * (1 - t * 0.92) + wobble(a, seed) * 0.5;
    return [cx + Math.cos(a) * at, cy + Math.sin(a) * at] as const;
  });

const OPEN = 0.7;
/** La C, il nodo in alto, quello in basso, la stanghetta col suo: lo stesso giro dell'impulso di luce nel marchio. */
export function drawSign(cx: number, cy: number, r: number): Point[][] {
  const node = (a: number): Point => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  const [high, low] = [node(-OPEN), node(OPEN)];
  return [
    blob(...high, r * 0.17, 3, 0.4),
    arc(cx, cy, r, -OPEN, OPEN - TAU, 1.3),
    arc(cx, cy, r * 1.035, -OPEN - 0.5, OPEN - TAU + 0.25, 4.1),
    blob(...low, r * 0.24, 5, 2.2),
    blob(cx - r * 0.1, cy, r * 0.13, 3, 1.1),
    line([cx + r * 0.04, cy - 0.05], [cx + r * 0.98, cy + 0.1], 0.6),
  ];
}

/** Dai tratti al percorso della matita, con i salti in aria tra uno e l'altro. */
export function penPath(strokes: readonly Point[][]): PenPoint[] {
  const HOP = 7;
  return strokes.flatMap((stroke, i) => {
    const points = stroke.map(([x, y]) => ({ x, y, down: true }));
    const next = strokes[i + 1]?.[0];
    if (!next) return points;
    const [ex, ey] = stroke[stroke.length - 1]!;
    const hop = Array.from({ length: HOP }, (_, k) => {
      const t = (k + 1) / (HOP + 1);
      return { x: ex + (next[0] - ex) * t, y: ey + (next[1] - ey) * t, down: false };
    });
    return [...points, ...hop];
  });
}
