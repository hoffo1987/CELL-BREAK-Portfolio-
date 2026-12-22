import { SLANT } from './powers';

/** Impaginazione della tavola. Coordinate di pagina: y va da 0 a 1 verso il basso, x da 0 al rapporto dello schermo. */

export type Point = readonly [number, number];
export type Quad = readonly [Point, Point, Point, Point];

export interface Shot {
  quad: Quad;
  /** Fondo: 0 carta, 1 nero, in mezzo retino. */
  tone: number;
  /** Linee di velocità: 0 niente, 1 a raggiera, 2 parallele. */
  lines: 0 | 1 | 2;
  /** Quanto fondo prende il colore del potere. */
  spot: number;
  /** Da dove si guarda la fiala: punto mirato e posizione rispetto a quel punto, in unità dell'oggetto. */
  aim: readonly [number, number, number];
  from: readonly [number, number, number];
  fov: number;
}

export const SHOTS = 9;

/** La vignetta grande è sempre la prima: dentro c'è la fiala vera, non un'inquadratura. */
const hero = (quad: Quad, tone = 0): Shot => ({ quad, tone, lines: 1, spot: 0, aim: [0, 0, 0], from: [0, 0, 5], fov: 30 });

/** A riposo: tre vignette negli angoli che la fiala inclinata lascia liberi. */
export const REST: readonly Shot[] = [
  hero([[0.3, 0.03], [0.985, 0.03], [0.775, 0.795], [0.14, 0.795]]),
  { quad: [[-0.1, -0.1], [0.305, -0.1], [0.21, 0.35], [-0.1, 0.4]], tone: 0.3, lines: 2, spot: 0, aim: [0.36, 1.35, 0], from: [-1.5, 1.6, 2.2], fov: 32 },
  { quad: [[-0.1, 0.425], [0.203, 0.375], [0.118, 0.795], [-0.1, 0.795]], tone: 0, lines: 0, spot: 0, aim: [0.02, 0.25, 0.3], from: [-0.5, -0.5, 1.5], fov: 38 },
  { quad: [[0.898, 0.43], [0.985, 0.405], [0.985, 0.795], [0.797, 0.795]], tone: 1, lines: 0, spot: 0, aim: [-0.3, -1.3, 0.55], from: [0.55, 0.35, 1.7], fov: 40 },
];

/** Allo scoppio: nove inquadrature dello stesso istante. */
export const BURST: readonly Shot[] = [
  hero([[0.285, 0.2], [0.785, 0.158], [0.733, 0.795], [0.215, 0.795]], 1),
  { quad: [[-0.1, -0.1], [0.302, -0.1], [0.262, 0.2], [-0.1, 0.24]], tone: 0, lines: 1, spot: 0, aim: [0.4, 1.9, 0], from: [-1.6, -2.6, 2.4], fov: 38 },
  { quad: [[0.325, -0.1], [0.665, -0.1], [0.642, 0.146], [0.29, 0.176]], tone: 0, lines: 0, spot: 1, aim: [0.42, 1.8, 0], from: [0.6, 3.4, 1.4], fov: 42 },
  { quad: [[0.688, -0.1], [0.985, -0.1], [0.985, 0.113], [0.666, 0.14]], tone: 1, lines: 0, spot: 0, aim: [0.1, 0.3, 0], from: [3.2, 0.4, 6.5], fov: 36 },
  { quad: [[-0.1, 0.265], [0.259, 0.225], [0.235, 0.5], [-0.1, 0.47]], tone: 1, lines: 0, spot: 0, aim: [0.05, 0.6, 0.2], from: [-1.4, 0.3, 1.6], fov: 34 },
  { quad: [[-0.1, 0.495], [0.232, 0.526], [0.195, 0.795], [-0.1, 0.795]], tone: 0.35, lines: 2, spot: 0, aim: [-0.32, -1.3, 0.2], from: [-1.6, 1, 2.2], fov: 36 },
  { quad: [[0.806, 0.156], [0.985, 0.139], [0.985, 0.35], [0.79, 0.335]], tone: 0, lines: 1, spot: 0, aim: [0.5, 1.7, 0], from: [1.4, 0.2, 1.8], fov: 34 },
  { quad: [[0.788, 0.36], [0.985, 0.375], [0.985, 0.58], [0.771, 0.556]], tone: 0.2, lines: 0, spot: 0, aim: [0, 0, 0.3], from: [0.3, 0.1, 1.5], fov: 40 },
  { quad: [[0.769, 0.58], [0.985, 0.605], [0.985, 0.795], [0.752, 0.795]], tone: 1, lines: 1, spot: 0, aim: [0.05, -0.2, 0], from: [1.5, -3.4, 2.4], fov: 46 },
];

/** Dai numeri qui sopra (0-1 in larghezza, 0.795 = fondo del riquadro) alla pagina vera. */
export function place(quad: Quad, area: { x: number; y: number; w: number; h: number }): Point[] {
  return quad.map(([u, v]) => [area.x + u * area.w, area.y + (v / 0.795) * area.h] as Point);
}

/** Le quattro rette di un quadrilatero, come (nx, ny, d): dentro vale `n·p - d > 0`. */
export function edges(corners: readonly Point[], into: Float32Array): void {
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i]!;
    const [bx, by] = corners[(i + 1) % 4]!;
    const nx = ay - by;
    const ny = bx - ax;
    const length = Math.hypot(nx, ny) || 1;
    into[i * 3] = nx / length;
    into[i * 3 + 1] = ny / length;
    into[i * 3 + 2] = (nx * ax + ny * ay) / length;
  }
}

export const easeOutExpo = (t: number): number => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));

// ------------------------------------------------------------------ rumori stampati

export const LETTERING = { w: 1024, h: 640, bang: { x: 0, y: 0, w: 1024, h: 440 }, hum: { x: 0, y: 440, w: 420, h: 200 } } as const;

/**
 * Disegna i due rumori del potere: sopra quello dello scoppio, sotto quello della carica.
 * Rosso = inchiostro, verde = carta dietro alle lettere, blu = colore del potere.
 */
export function paintLettering(ctx: CanvasRenderingContext2D, bang: string, hum: string): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, LETTERING.w, LETTERING.h);
  for (const [text, box, thickness] of [[bang, LETTERING.bang, 26], [hum, LETTERING.hum, 13]] as const) {
    word(ctx, text, box.x + box.w / 2, box.y + box.h / 2, box.w * 0.84, box.h * 0.6, thickness);
  }
}

/** Lettere grosse, ognuna con la sua misura e un po' storta, inclinate come il resto della mod. */
function word(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, width: number, height: number, stroke: number): void {
  ctx.font = `${height}px 'Reggae One'`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 3;
  const letters = [...text].map((char, i) => ({ char, size: 1 + [0.22, -0.06, 0.12, -0.02, 0.3][i % 5]!, turn: [-0.07, 0.05, -0.03, 0.08, -0.05][i % 5]! }));
  const widths = letters.map(({ char, size }) => ctx.measureText(char).width * size * 1.02);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const fit = Math.min(1, width / total);
  const draw = (paint: (char: string) => void, dx: number, dy: number): void => {
    let x = -total / 2;
    letters.forEach(({ char, size, turn }, i) => {
      const w = widths[i]!;
      ctx.setTransform(fit, 0, -SLANT * fit, fit, cx + dx, cy + height * fit * 0.4 + dy);
      ctx.translate(x + w / 2, (i % 2 === 0 ? 0.05 : -0.05) * height);
      ctx.rotate(turn);
      ctx.scale(size, size * 1.12);
      paint(char);
      x += w;
    });
  };
  const outline = (color: string, thickness: number) => (char: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = thickness;
    ctx.strokeText(char, 0, 0);
    ctx.fillStyle = color;
    ctx.fillText(char, 0, 0);
  };
  // Carta sotto a tutto, ombra piena del colore, contorno a china, lettera bianca.
  draw(outline('#00ff00', stroke * 2.5), 0, 0);
  draw(outline('#00ffff', stroke * 1.5), stroke * 0.7, stroke * 0.7);
  draw(outline('#ff0000', stroke * 1.5), 0, 0);
  draw((char) => {
    ctx.fillStyle = '#00ff00';
    ctx.fillText(char, 0, 0);
  }, 0, 0);
}
