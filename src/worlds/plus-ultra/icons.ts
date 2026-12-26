/**
 * I quattordici simboli della ruota: le stesse figure astratte delle carte nella base, ridisegnate qui perché là sono private.
 * Ogni segno sta in un riquadro -1..1; `cut` = bucato, si vede ciò che c'è sotto.
 */

type Point = [number, number];

export interface Mark {
  shape: readonly Point[];
  cut?: boolean;
}

const { cos, sin, hypot, PI } = Math;
const TAU = PI * 2;

/** Una linea spezzata fatta di asticelle, abbastanza lunghe da toccarsi: per gli spigoli vivi. */
function stroke(path: readonly Point[], width: number): Point[][] {
  return path.slice(1).map(([x1, y1], i) => {
    const [x0, y0] = path[i]!;
    const l = (hypot(x1 - x0, y1 - y0) * 2) / width;
    const [ux, uy] = [(x1 - x0) / l, (y1 - y0) / l];
    return [[x0 - ux + uy, y0 - uy - ux], [x1 + ux + uy, y1 + uy - ux], [x1 + ux - uy, y1 + uy + ux], [x0 - ux - uy, y0 - uy + ux]];
  });
}

/** Una linea curva in un pezzo solo: il contorno va da un lato e torna dall'altro, e la curva non fa gradini. */
function ribbon(path: readonly Point[], width: number): Point[] {
  const side = (way: number): Point[] =>
    path.map(([x, y], i) => {
      const [x0, y0] = path[Math.max(0, i - 1)]!;
      const [x1, y1] = path[Math.min(path.length - 1, i + 1)]!;
      const l = (hypot(x1 - x0, y1 - y0) * 2) / (width * way);
      return [x - (y1 - y0) / l, y + (x1 - x0) / l];
    });
  return [...side(1), ...side(-1).reverse()];
}

const arc = (cx: number, cy: number, r: number, from: number, to: number, parts = 8): Point[] =>
  Array.from({ length: parts + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / parts;
    return [cx + cos(a) * r, cy + sin(a) * r];
  });

const circle = (r: number, parts: number): Point[] => arc(0, 0, r, 0, TAU - TAU / parts, parts - 1);
/** L'anello del peso, sopra al suo blocco. */
const ring = (r: number): Point[] => circle(r, 20).map(([x, y]) => [x, y + 0.47]);

function spun(points: readonly Point[], angle: number): Point[] {
  const [c, s] = [cos(angle), sin(angle)];
  return points.map(([x, y]) => [x * c - y * s, x * s + y * c]);
}

/** Una penna: dal punto `a` al punto `b`. */
function feather([x0, y0]: Point, [x1, y1]: Point, width: number): Point[] {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const l = hypot(dx, dy);
  const at = (t: number, w: number): Point => [x0 + dx * t - (dy / l) * w * width, y0 + dy * t + (dx / l) * w * width];
  return [at(0, -0.3), at(0.35, -0.5), at(0.8, -0.42), at(1, 0), at(0.8, 0.42), at(0.35, 0.5), at(0, 0.3)];
}

const marks = (...shapes: readonly (readonly Point[])[]): Mark[] => shapes.map((shape) => ({ shape }));

const FLAME: Point[] = [
  [-0.34, -0.95], [-0.68, -0.55], [-0.66, 0], [-0.44, 0.3], [-0.36, 0], [-0.2, 0.42], [0.06, 0.98],
  [0.2, 0.42], [0.36, 0.1], [0.5, 0.46], [0.7, -0.05], [0.66, -0.6], [0.34, -0.95],
];

function snow(): Mark[] {
  const arm: Point[][] = [[[0, 0], [0, 0.9]], [[0, 0.5], [0.24, 0.74]], [[0, 0.5], [-0.24, 0.74]]];
  return [0, 1, 2, 3, 4, 5].flatMap((k) => marks(...arm.flatMap((path) => stroke(spun(path, (k * TAU) / 6), 0.17))));
}

function cog(): Mark[] {
  const teeth = Array.from({ length: 32 }, (_, i): Point => {
    const r = i % 4 < 2 ? 0.92 : 0.68;
    const a = ((i + 0.5) / 32) * TAU;
    return [cos(a) * r, sin(a) * r];
  });
  return [...marks(teeth), { shape: circle(0.3, 14), cut: true }];
}

function wave(): Mark[] {
  const crest = (y: number): Point[] => Array.from({ length: 29 }, (_, i) => [-0.84 + i * 0.06, y + sin(i * 0.334) * 0.19]);
  return marks(...[-0.55, 0, 0.55].map((y) => ribbon(crest(y), 0.2)));
}

/** Un pugno chiuso visto di fronte. Le fessure tra le dita sono larghe quanto un tratto: più strette, di lontano resterebbe una macchia. */
function fist(): Mark[] {
  const fingers = [0.68, 0.77, 0.74, 0.65].map((top, i): Point[] => {
    const x = (i - 1.5) * 0.42;
    return [[x - 0.15, 0.12], [x + 0.15, 0.12], [x + 0.15, top - 0.06], [x + 0.09, top], [x - 0.09, top], [x - 0.15, top - 0.06]];
  });
  const palm: Point[] = [[-0.78, 0], [0.78, 0], [0.78, -0.42], [0.5, -0.72], [0.5, -0.96], [-0.5, -0.96], [-0.5, -0.72], [-0.78, -0.46]];
  /** Il pollice chiuso di traverso sulle dita, di mezza grossezza `w`. */
  const thumb = (w: number): Point[] => {
    const tip = 0.1 + w * 0.7;
    return [[-0.95, -0.3 - w], [0.1, -0.14 - w], [tip, -0.14 - w * 0.35], [tip, -0.08 + w * 0.4], [0.04, -0.05 + w], [-0.95, -0.2 + w]];
  };
  return [...marks(...fingers, palm), { shape: thumb(0.31), cut: true }, ...marks(thumb(0.19))];
}

function eye(): Mark[] {
  return [
    ...marks([...arc(0, -0.62, 1.08, 0.64, PI - 0.64), ...arc(0, 0.62, 1.08, PI + 0.64, TAU - 0.64)]),
    { shape: circle(0.36, 18), cut: true },
    ...marks(circle(0.15, 12)),
  ];
}

function shield(): Mark[] {
  const half: Point[] = [[0.3, 0.7], [0.72, 0.66], [0.66, -0.1], [0.4, -0.6]];
  const rim: Point[] = [[0, 0.92], ...half, [0, -0.95], ...half.map(([x, y]): Point => [-x, y]).reverse()];
  return [...marks(rim), { shape: [[-0.4, 0.4], [0, 0.55], [0.4, 0.4], [0.32, -0.12], [0, -0.55], [-0.32, -0.12]], cut: true }];
}

function arrows(): Mark[] {
  const arrow: Point[][] = [[[0.16, 0.16], [0.62, 0.62]], [[0.84, 0.3], [0.84, 0.84]], [[0.3, 0.84], [0.84, 0.84]]];
  return [0, 1, 2, 3].flatMap((k) => marks(...arrow.flatMap((path) => stroke(spun(path, (k * PI) / 2), 0.17))));
}

/** Nell'ordine in cui stanno sulla ruota: chi si somiglia non è vicino. */
export const ICONS: readonly (readonly Mark[])[] = [
  marks([[0.22, 0.98], [-0.62, -0.12], [-0.08, -0.12], [-0.3, -0.98], [0.62, 0.22], [0.08, 0.22], [0.6, 0.98]]),
  cog(),
  eye(),
  snow(),
  marks([[-0.95, -0.8], [-0.5, 0.1], [-0.16, -0.8]], [[-0.42, -0.8], [0.02, 0.92], [0.46, -0.8]], [[0.2, -0.8], [0.6, 0.35], [0.95, -0.8]]),
  shield(),
  marks(
    ribbon([[-0.88, 0.36], ...arc(0.02, 0.62, 0.26, -PI / 2, PI * 0.8, 12)], 0.17),
    ribbon([[-0.88, -0.03], ...arc(0.62, 0.22, 0.25, -PI / 2, PI * 0.72, 12)], 0.17),
    ribbon([[-0.5, -0.42], ...arc(0.22, -0.66, 0.24, PI / 2, -PI * 0.8, 12)], 0.17),
  ),
  [...marks(FLAME), { shape: FLAME.map(([x, y]): Point => [x * 0.45, y * 0.45 - 0.4]), cut: true }],
  fist(),
  marks(
    ...stroke([[-0.6, -0.66], [0.55, -0.4], [-0.55, -0.14], [0.55, 0.12], [-0.55, 0.38], [0.6, 0.64]], 0.17),
    ...stroke([[-0.6, -0.86], [0.6, -0.86]], 0.2),
    ...stroke([[-0.6, 0.86], [0.6, 0.86]], 0.2),
  ),
  [...marks([[-0.86, -0.82], [0.86, -0.82], [0.56, 0.2], [-0.56, 0.2]], ring(0.4)), { shape: ring(0.22), cut: true }],
  marks(
    feather([-0.7, -0.5], [0.3, -0.75], 0.4),
    feather([-0.75, -0.35], [0.72, -0.28], 0.42),
    feather([-0.8, -0.15], [0.9, 0.28], 0.46),
    feather([-0.85, 0], [0.85, 0.88], 0.5),
  ),
  arrows(),
  wave(),
];

/** Quale simbolo della ruota corrisponde a ogni effetto della fiala, nell'ordine di `POWERS`. */
export const ICON_OF_POWER = [0, 3, 7, 10] as const;
