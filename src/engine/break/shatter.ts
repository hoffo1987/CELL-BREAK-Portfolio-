/**
 * Come si rompe un fotogramma: raggi dal punto colpito, poi tagli di traverso sempre più radi.
 * Ogni pezzo è convesso, quindi si disegna a ventaglio dal centro. Coordinate con y in su, 1 = mezza altezza di schermo.
 */

export type Point = readonly [x: number, y: number];
export type Polygon = readonly Point[];

export interface Blow {
  /** Dove cade il colpo. */
  x: number;
  y: number;
  /** Direzione del taglio principale, in radianti. */
  angle: number;
  /** 1 = cambio di progetto. Più forte, più pezzi. */
  power: number;
}

/** Sotto quest'area un pezzo non si divide più. */
const MAX_AREA = 0.2;
/** Distanze dal colpo a cui ogni spicchio si spezza di traverso. */
const RINGS = [0.13, 0.36, 0.74, 1.24, 1.9] as const;

/** Distanza con segno dalla retta che passa per (px, py) con direzione `angle`. */
const sideOf = ([x, y]: Point, px: number, py: number, angle: number): number => (x - px) * -Math.sin(angle) + (y - py) * Math.cos(angle);

/** La parte di un poligono convesso a sinistra (`keep` = 1) o a destra (-1) di una retta. */
export function clip(polygon: Polygon, px: number, py: number, angle: number, keep: 1 | -1): Polygon {
  const result: Point[] = [];
  polygon.forEach((from, i) => {
    const to = polygon[(i + 1) % polygon.length]!;
    const a = sideOf(from, px, py, angle) * keep;
    const b = sideOf(to, px, py, angle) * keep;
    if (a >= 0) result.push(from);
    if (a >= 0 !== b >= 0) {
      const t = a / (a - b);
      result.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]);
    }
  });
  return result;
}

export function areaOf(polygon: Polygon): number {
  let sum = 0;
  polygon.forEach(([x, y], i) => {
    const [nx, ny] = polygon[(i + 1) % polygon.length]!;
    sum += x * ny - nx * y;
  });
  return sum / 2;
}

export function centerOf(polygon: Polygon): Point {
  const area = areaOf(polygon);
  let cx = 0;
  let cy = 0;
  polygon.forEach(([x, y], i) => {
    const [nx, ny] = polygon[(i + 1) % polygon.length]!;
    const cross = x * ny - nx * y;
    cx += (x + nx) * cross;
    cy += (y + ny) * cross;
  });
  return [cx / (6 * area), cy / (6 * area)];
}

/** Direzione del lato più lungo: i pezzi grandi si dividono di traverso, così non restano schegge infinite. */
function grainOf(polygon: Polygon): number {
  let best = 0;
  let angle = 0;
  polygon.forEach(([x, y], i) => {
    const [nx, ny] = polygon[(i + 1) % polygon.length]!;
    const length = Math.hypot(nx - x, ny - y);
    if (length <= best) return;
    best = length;
    angle = Math.atan2(ny - y, nx - x);
  });
  return angle;
}

/** Divide lo schermo in pezzi. `random` dà numeri tra 0 e 1. */
export function shatter(aspect: number, { x, y, angle, power }: Blow, random: () => number): Polygon[] {
  // Un filo oltre i bordi: il primo fotogramma deve coprire tutto.
  const [w, h] = [aspect * 1.01, 1.01];
  const sheet: Polygon = [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ];
  const jitter = (amount: number): number => (random() - 0.5) * 2 * amount;

  // I due raggi del taglio principale sono in linea; gli altri si aprono tra loro come capita.
  const perSide = Math.round(5 + power * 1.5);
  const rays: number[] = [];
  for (const start of [angle, angle + Math.PI]) {
    for (let i = 0; i < perSide; i++) rays.push(start + ((i + (i === 0 ? 0 : jitter(0.34))) / perSide) * Math.PI);
  }

  const pieces: Polygon[] = [];
  const keep = (piece: Polygon): void => {
    if (piece.length < 3) return;
    const area = areaOf(piece);
    if (area < 1e-5) return;
    if (area <= MAX_AREA * (0.7 + random() * 0.9)) {
      pieces.push(piece);
      return;
    }
    const [cx, cy] = centerOf(piece);
    const across = grainOf(piece) + Math.PI / 2 + jitter(0.55);
    keep(clip(piece, cx, cy, across, 1));
    keep(clip(piece, cx, cy, across, -1));
  };

  rays.forEach((from, i) => {
    const to = i + 1 < rays.length ? rays[i + 1]! : rays[0]! + Math.PI * 2;
    let wedge = clip(clip(sheet, x, y, from, 1), x, y, to, -1);
    const middle = (from + to) / 2;
    for (const ring of RINGS) {
      const reach = ring * (1 + jitter(0.24));
      const [px, py] = [x + Math.cos(middle) * reach, y + Math.sin(middle) * reach];
      const across = middle + Math.PI / 2 + jitter(0.5);
      const [inner, outer] = [clip(wedge, px, py, across, 1), clip(wedge, px, py, across, -1)];
      if (inner.length < 3) continue;
      if (outer.length < 3) break;
      keep(inner);
      wedge = outer;
    }
    keep(wedge);
  });
  return pieces;
}
