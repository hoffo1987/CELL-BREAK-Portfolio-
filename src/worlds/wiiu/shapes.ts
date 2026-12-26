/**
 * Le curve del programma originale, in coordinate con la y verso l'alto: `WaveShape`, la spuma e la voluta
 * di GameStyle.cs, nuvole, isola e palma di Banner.cs. Qui diventano sagome da ritagliare.
 */

export type Pt = [number, number];

const cubic = (p: readonly number[], steps: number, isFirst: boolean): Pt[] => {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = p as [number, number, number, number, number, number, number, number];
  const out: Pt[] = [];
  for (let i = isFirst ? 0 : 1; i <= steps; i++) {
    const t = i / steps;
    const s = 1 - t;
    const [a, b, c, d] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    out.push([a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3]);
  }
  return out;
};

/** Spezzata di curve cubiche in fila: ogni voce prosegue dall'ultimo punto. */
export function curve(start: Pt, segments: readonly (readonly number[])[], steps = 10): Pt[] {
  const out: Pt[] = [];
  let from = start;
  segments.forEach((segment, i) => {
    out.push(...cubic([...from, ...segment], steps, i === 0));
    from = [segment[4]!, segment[5]!];
  });
  return out;
}

/** Quanto è larga un'onda alta 1, e ogni quanto si ripete. */
const WIDTH = 2.6;
export const PITCH = WIDTH * 0.78;
const wide = (segments: readonly (readonly number[])[]): number[][] => segments.map((s) => s.map((v, i) => (i % 2 === 0 ? v * WIDTH : v)));

/** Quanti segmenti per tratto di curva: `detail` 1 è la misura dell'oggetto, di più serve a chi si guarda da vicino. */
const stepsOf = (steps: number, detail: number): number => Math.max(3, Math.round(steps * detail));

/** Una cresta sola, dal punto in cui esce dall'onda prima a quello in cui la copre la seguente. */
const crestOf = (detail: number): Pt[] => {
  const rise = curve([0, 0], wide([[0.18, 0.3, 0.3, 0.98, 0.58, 1]]), stepsOf(16, detail));
  const roll = curve([0.58 * WIDTH, 1], wide([[0.8, 1.02, 0.92, 0.7, 0.8, 0.54]]), stepsOf(12, detail));
  const fall = curve([0.8 * WIDTH, 0.54], wide([[0.72, 0.44, 0.86, 0.2, 1.08, 0]]), stepsOf(16, detail));
  const heightOf = (x: number): number => {
    for (let i = 1; i < rise.length; i++) {
      const [ax, ay] = rise[i - 1]!;
      const [bx, by] = rise[i]!;
      if (x >= ax && x <= bx) return ay + ((by - ay) * (x - ax)) / (bx - ax);
    }
    return 0;
  };
  const end = fall.findIndex(([x, y]) => x > PITCH && y < heightOf(x - PITCH));
  const cut = fall[end]!;
  return [...rise.filter(([x]) => x > cut[0] - PITCH), ...roll.slice(1), ...fall.slice(1, end + 1)];
};

/** La spuma: una striscia che segue la cresta e si arriccia. */
const foamOf = (detail: number): Pt[] => ribbon(
  curve(
    [0.22 * WIDTH, 0.58],
    wide([
      [0.32, 0.9, 0.46, 0.96, 0.6, 0.94],
      [0.78, 0.92, 0.82, 0.66, 0.7, 0.64],
      [0.62, 0.63, 0.62, 0.74, 0.68, 0.76],
    ]),
    stepsOf(9, detail),
  ),
  (t) => 0.1 * Math.min(1, 0.12 + t * 3.2) * (t > 0.6 ? 1 - (t - 0.6) * 1.55 : 1),
);

/** Contorno di un tratto di penna con spessore variabile (mezza larghezza in funzione di 0-1). */
export function ribbon(line: readonly Pt[], half: (t: number) => number): Pt[] {
  const left: Pt[] = [];
  const right: Pt[] = [];
  line.forEach(([x, y], i) => {
    const [ax, ay] = line[Math.max(0, i - 1)]!;
    const [bx, by] = line[Math.min(line.length - 1, i + 1)]!;
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const w = half(i / (line.length - 1));
    const nx = (-(by - ay) / length) * w;
    const ny = ((bx - ax) / length) * w;
    left.push([x + nx, y + ny]);
    right.push([x - nx, y - ny]);
  });
  // Punta tonda in fondo, come il tratto della penna originale.
  const [ex, ey] = line[line.length - 1]!;
  const [px, py] = line[line.length - 2]!;
  const a = Math.atan2(ey - py, ex - px);
  const w = half(1);
  const cap: Pt[] = [0.25, 0.5, 0.75].map((k) => [ex + Math.cos(a + Math.PI / 2 - k * Math.PI) * w, ey + Math.sin(a + Math.PI / 2 - k * Math.PI) * w]);
  return [...left, ...cap, ...right.reverse()];
}

export interface Waves {
  body: Pt[];
  foam: Pt[][];
}

/** Una fila di onde alte `height`, larga `count` creste, con il cartone che scende fino a `bottom`. Centrata in x. */
export function waveRow(count: number, height: number, bottom: number, detail = 1): Waves {
  const [crest, spume] = [crestOf(detail), foamOf(detail)];
  const pitch = PITCH * height;
  const shift = -(count * pitch) / 2 - crest[0]![0] * height;
  const at = (k: number, [x, y]: Pt): Pt => [x * height + k * pitch + shift, y * height];
  const crests = Array.from({ length: count }, (_, k) => crest.map((p) => at(k, p))).flat();
  const first = crests[0]!;
  const last = crests[crests.length - 1]!;
  return {
    body: [[first[0], bottom], [last[0], bottom], ...crests.reverse()],
    foam: Array.from({ length: count }, (_, k) => spume.map((p) => at(k, p))),
  };
}

/** Le stesse onde piegate in cerchio: `inner` è il raggio della base. */
export function waveCrown(count: number, inner: number, height: number, detail = 1): Waves {
  const [crest, spume] = [crestOf(detail), foamOf(detail)];
  const turn = (Math.PI * 2) / count;
  const at = (k: number, [x, y]: Pt): Pt => {
    const a = Math.PI / 2 - (x / PITCH + k) * turn;
    const r = inner + y * height;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  return {
    body: Array.from({ length: count }, (_, k) => crest.map((p) => at(k, p))).flat().reverse(),
    foam: Array.from({ length: count }, (_, k) => spume.map((p) => at(k, p))),
  };
}

/** La voluta di vento: 28 punti a spirale, con la coda sottile. */
export function swirl(radius: number, mirror = 1, thickness = 0.14): Pt[] {
  const line = Array.from({ length: 40 }, (_, i): Pt => {
    const t = i / 39;
    const a = Math.PI * (0.15 + 1.75 * t);
    const r = radius * (1 - 0.68 * t);
    return [Math.cos(a) * r * mirror, Math.sin(a) * r];
  });
  return ribbon(line, (t) => radius * thickness * (0.25 + 0.75 * Math.min(1, t * 2.4)));
}

/** Folata lunga che finisce nella voluta: la testa del disegno `Curl`. */
export function gust(length: number, radius: number, thickness: number): Pt[] {
  const tail = Array.from({ length: 22 }, (_, i): Pt => {
    const t = i / 21;
    return [-length * (1 - t), -radius + Math.sin(t * Math.PI * 1.5) * radius * 0.16 * (1 - t)];
  });
  const head = Array.from({ length: 34 }, (_, i): Pt => {
    const t = (i + 1) / 34;
    const a = -Math.PI / 2 + Math.PI * 1.85 * t;
    const r = radius * (1 - 0.62 * t);
    return [Math.cos(a) * r, Math.sin(a) * r * (1 - 0.1 * t)];
  });
  return ribbon([...tail, ...head], (t) => thickness * (0.12 + 0.88 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.5)) * (t > 0.86 ? 1 - (t - 0.86) * 3 : 1));
}

/** Nuvola di `Cloud()`: cinque sbuffi con la base dritta, larga `w`. */
export function cloud(w: number, h: number): Pt[] {
  const puffs = [
    [0.06, 0.52, 0.3],
    [0.24, 0.3, 0.42],
    [0.48, 0.14, 0.5],
    [0.7, 0.32, 0.38],
    [0.84, 0.5, 0.26],
  ].map(([x, y, d]) => ({ x: w * x! + h * d! * 1.05, y: h - h * y! - h * d! * 1.05, r: h * d! * 1.05 }));
  const base = h * 0.1;
  const left = Math.min(...puffs.map((p) => p.x - p.r));
  const right = Math.max(...puffs.map((p) => p.x + p.r));
  const steps = 72;
  const top = Array.from({ length: steps + 1 }, (_, i): Pt => {
    // Fitto ai bordi, dove il profilo scende dritto.
    const x = left + (right - left) * (0.5 - Math.cos((i / steps) * Math.PI) / 2);
    const y = Math.max(...puffs.map((p) => (Math.abs(x - p.x) < p.r ? p.y + Math.sqrt(p.r * p.r - (x - p.x) ** 2) : 0)));
    return [x - (left + right) / 2, Math.max(base, y) - h / 2];
  });
  return top.reverse();
}

/** L'isola del banner: collina, spiaggia, tronco e cinque foglie di palma. `s` = una unità del disegno. */
export function island(s: number): { hill: Pt[]; beach: Pt[]; trunk: Pt[]; fronds: Pt[][] } {
  const oval = (cx: number, cy: number, rx: number, ry: number, turn = 0, n = 28): Pt[] =>
    Array.from({ length: n }, (_, i): Pt => {
      const a = (i / n) * Math.PI * 2;
      const [x, y] = [Math.cos(a) * rx, Math.sin(a) * ry];
      return [(cx + x * Math.cos(turn) - y * Math.sin(turn)) * s, (cy + x * Math.sin(turn) + y * Math.cos(turn)) * s];
    });
  const scaled = (points: Pt[]): Pt[] => points.map(([x, y]) => [x * s, y * s]);
  return {
    hill: scaled(curve([-70, -2], [[-46, 16, -20, 26, 4, 25], [30, 24, 52, 12, 74, -2]], 16)).reverse(),
    beach: oval(2, -1, 84, 6),
    trunk: scaled(ribbon(curve([18, 20], [[20, 34, 24, 44, 30, 50]], 12), (t) => 2.4 - t * 0.9)),
    fronds: Array.from({ length: 5 }, (_, k) => {
      const a = ((160 - k * 50) * Math.PI) / 180;
      return oval(30 + Math.cos(a) * 11, 50 + Math.sin(a) * 11, 12.5, 4.2, a, 18);
    }),
  };
}
