import { SLANT } from './powers';

/**
 * I rumori stampati: un foglio di caratteri disegnato su tela. Sono parole inventate qui.
 * Rosso = inchiostro, verde = carta dietro alle lettere, blu = colore del potere.
 */

export const SHEET = 1024;

/** Dove sta ogni scritta sul foglio, in pixel. Le prime due cambiano con il potere. */
export const WORDS = {
  bang: { x: 0, y: 0, w: 1024, h: 330 },
  hum: { x: 0, y: 330, w: 340, h: 150 },
  tum: { x: 340, y: 330, w: 320, h: 150 },
  krak: { x: 660, y: 330, w: 364, h: 150 },
  skraak: { x: 0, y: 480, w: 620, h: 210 },
  trrr: { x: 620, y: 480, w: 404, h: 130 },
  tac: { x: 620, y: 610, w: 220, h: 130 },
  gradi: { x: 840, y: 610, w: 184, h: 130 },
  zan: { x: 0, y: 690, w: 320, h: 160 },
  uno: { x: 320, y: 690, w: 130, h: 160 },
  due: { x: 450, y: 690, w: 150, h: 160 },
  gocce: { x: 620, y: 740, w: 404, h: 150 },
} as const;
export type WordId = keyof typeof WORDS;

const STILL: readonly (readonly [WordId, string, number])[] = [
  ['tum', 'TUM', 13],
  ['krak', 'KRAK', 13],
  ['skraak', 'SKRAAK', 18],
  ['trrr', 'TRRRR', 10],
  ['tac', 'TAC', 11],
  ['gradi', '12°', 9],
  ['zan', 'ZAN', 14],
  ['uno', '1', 13],
  ['due', '2', 13],
  ['gocce', 'BLUB', 12],
];

/** Le scritte che non cambiano mai: si disegnano una volta. */
export function paintWords(ctx: CanvasRenderingContext2D): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, SHEET, SHEET);
  for (const [id, text, stroke] of STILL) write(ctx, id, text, stroke);
}

/** I due rumori del potere: quello dello scoppio e quello della carica. */
export function paintPower(ctx: CanvasRenderingContext2D, bang: string, hum: string): void {
  for (const [id, text, stroke] of [['bang', bang, 24], ['hum', hum, 12]] as const) {
    const { x, y, w, h } = WORDS[id];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(x, y, w, h);
    write(ctx, id, text, stroke);
  }
}

/** Lettere grosse, ognuna con la sua misura e un po' storta, inclinate come il resto della mod. */
function write(ctx: CanvasRenderingContext2D, id: WordId, text: string, stroke: number): void {
  const box = WORDS[id];
  const height = box.h * 0.66;
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.font = `${height}px 'Reggae One'`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 3;
  const letters = [...text].map((char, i) => ({ char, size: 1 + [0.22, -0.06, 0.12, -0.02, 0.3, 0.05][i % 6]!, turn: [-0.07, 0.05, -0.03, 0.08, -0.05, 0.04][i % 6]! }));
  const widths = letters.map(({ char, size }) => ctx.measureText(char).width * size * 1.02);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const fit = Math.min(1, (box.w * 0.84 - stroke * 2) / total);
  const draw = (paint: (char: string) => void, dx: number, dy: number): void => {
    let x = -total / 2;
    letters.forEach(({ char, size, turn }, i) => {
      const w = widths[i]!;
      ctx.setTransform(fit, 0, -SLANT * fit, fit, box.x + box.w / 2 + dx, box.y + box.h / 2 + height * fit * 0.4 + dy);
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
  ctx.restore();
}
