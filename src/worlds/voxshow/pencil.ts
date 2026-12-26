/** La matita degli schizzi sul copione: rette, curve e tratteggi che tremano un poco, sempre nello stesso modo. Restituisce attributi `d`. */

export type Point = readonly [x: number, y: number];

const TAU = Math.PI * 2;
const at = (x: number, y: number): string => `${x.toFixed(1)} ${y.toFixed(1)}`;

export class Pencil {
  /** `shake` = quanto trema la mano, in unità del disegno. */
  constructor(
    private seed: number,
    private readonly shake = 0.8,
  ) {}

  /** Da -1 a 1, sempre la stessa fila per lo stesso seme. */
  private roll(): number {
    this.seed = (this.seed * 16807 + 11) % 2147483647;
    return (this.seed / 2147483647) * 2 - 1;
  }

  private near([x, y]: Point, amount = this.shake): Point {
    return [x + this.roll() * amount, y + this.roll() * amount];
  }

  /** Una retta tirata a mano: si inarca appena e finisce un filo oltre. */
  line(from: Point, to: Point, passes = 1): string {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
    const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
    let d = '';
    for (let pass = 0; pass < passes; pass++) {
      const past = this.shake * (1.2 + this.roll());
      const [x0, y0] = this.near([from[0] - ux * past, from[1] - uy * past]);
      const [x1, y1] = this.near([to[0] + ux * past, to[1] + uy * past]);
      const bow = this.roll() * Math.min(this.shake * 2.4, length * 0.012);
      d += `M${at(x0, y0)}Q${at((x0 + x1) / 2 - uy * bow, (y0 + y1) / 2 + ux * bow)} ${at(x1, y1)}`;
    }
    return d;
  }

  /** Spezzata: un lato alla volta, gli angoli si incrociano come negli schizzi. */
  poly(points: readonly Point[], isClosed = false, passes = 1): string {
    const last = isClosed ? points.length : points.length - 1;
    return points.slice(0, last).map((point, i) => this.line(point, points[(i + 1) % points.length]!, passes)).join('');
  }

  box(x: number, y: number, w: number, h: number, passes = 2): string {
    return this.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true, passes);
  }

  /** Curva morbida che passa per tutti i punti, in un tratto solo. */
  curve(points: readonly Point[], amount = this.shake * 0.6): string {
    const p = points.map((point) => this.near(point, amount));
    let d = `M${at(...p[0]!)}`;
    for (let i = 0; i < p.length - 1; i++) {
      const [a, b, c, e] = [p[Math.max(0, i - 1)]!, p[i]!, p[i + 1]!, p[Math.min(p.length - 1, i + 2)]!];
      d += `C${at(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6)} ${at(c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6)} ${at(...c)}`;
    }
    return d;
  }

  /** Cerchio chiuso male: la mano parte dove capita e ripassa un po' sull'inizio. */
  ring(cx: number, cy: number, rx: number, ry = rx, turns = 1.08, amount = this.shake): string {
    const start = this.roll() * Math.PI;
    const steps = Math.max(8, Math.round(turns * 12));
    const drift = (this.roll() * amount) / Math.max(rx, 1);
    const points = Array.from({ length: steps + 1 }, (_, i): Point => {
      const a = start + (i / steps) * turns * TAU;
      const r = 1 + drift * (i / steps) * 2;
      return [cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r];
    });
    return this.curve(points, amount * 0.5);
  }

  /** Arco, in giri: 0 = a destra, 0.25 = in basso. */
  arc(cx: number, cy: number, r: number, from: number, to: number, ry = r): string {
    const steps = Math.max(3, Math.round(Math.abs(to - from) * 14));
    return this.curve(Array.from({ length: steps + 1 }, (_, i): Point => {
      const a = (from + ((to - from) * i) / steps) * TAU;
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * ry];
    }), this.shake * 0.35);
  }

  /** Tratteggio parallelo dentro un poligono. `slope` in gradi. */
  hatch(shape: readonly Point[], gap: number, slope = -48): string {
    const a = (slope * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    // Si gira il poligono finché le righe sono orizzontali, si tagliano, e si torna indietro.
    const turned = shape.map(([x, y]): Point => [x * c + y * s, y * c - x * s]);
    const ys = turned.map(([, y]) => y);
    let d = '';
    for (let y = Math.min(...ys) + gap * 0.5; y < Math.max(...ys); y += gap * (1 + this.roll() * 0.18)) {
      const cuts: number[] = [];
      turned.forEach(([x0, y0], i) => {
        const [x1, y1] = turned[(i + 1) % turned.length]!;
        if (y0 <= y !== y1 <= y) cuts.push(x0 + ((y - y0) / (y1 - y0)) * (x1 - x0));
      });
      cuts.sort((m, n) => m - n);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const [from, to] = [cuts[i]! + this.roll() * gap * 0.3, cuts[i + 1]! + this.roll() * gap * 0.3];
        d += this.line([from * c - y * s, from * s + y * c], [to * c - y * s, to * s + y * c]);
      }
    }
    return d;
  }

  /** La voce su una traccia: uno zigzag fitto, alto quanto dice `level` (0-1) lungo la battuta. */
  voice(x: number, y: number, w: number, h: number, level: (t: number) => number, step = 3.1): string {
    const points: string[] = [];
    const count = Math.round(w / step);
    for (let i = 0; i <= count; i++) {
      const tall = Math.max(0.04, level(i / count) * (0.78 + 0.22 * this.roll())) * h * 0.5;
      points.push(at(x + i * step + this.roll() * 0.5, y + (i % 2 ? tall : -tall)));
    }
    return `M${points.join('L')}`;
  }
}
