import * as THREE from 'three/webgpu';
import { dFdx, dFdy, floor, fract, mix, mod, step, texture, vec2 } from 'three/tsl';
import type { FloatNode, Vec2Node } from '../../engine/worlds/types';

/** Le scritte del banco, incise o stampate su pellicola: un foglio solo di caratteri, e ogni cosa ne legge il suo pezzo. */

const MONO = '"Fragment Mono", Consolas, monospace';
const SANS = '"Libre Franklin", "Franklin Gothic Medium", Arial, sans-serif';
const SIZE = 1024;

/** Una scritta: carattere, corpo in pixel, e dove comincia nel foglio. */
interface Riga {
  text: string;
  font: string;
  x?: number;
  y: number;
  h: number;
}
const lines = <K extends string>(all: Record<K, Riga>): Record<K, Riga> => all;
const LINES = lines({
  cifre: { text: '0123456789', font: `400 118px ${MONO}`, y: 8, h: 128 },
  https: { text: 'https://', font: `400 150px ${MONO}`, y: 146, h: 176 },
  titolo: { text: 'TODAY SAVER ', font: `400 84px ${MONO}`, y: 332, h: 104 },
  elenco: { text: 'elenco', font: `400 84px ${MONO}`, y: 442, h: 104 },
  pdf: { text: 'PDF', font: `800 92px ${SANS}`, x: 520, y: 442, h: 104 },
  html: { text: 'pagina HTML', font: `400 84px ${MONO}`, y: 552, h: 104 },
  mp4: { text: 'MP4', font: `800 92px ${SANS}`, x: 520, y: 662, h: 104 },
  javascript: { text: 'JavaScript', font: `400 84px ${MONO}`, y: 662, h: 104 },
  cookie: { text: 'cookie', font: `400 84px ${MONO}`, y: 772, h: 104 },
  registro: { text: 'registro', font: `400 60px ${MONO}`, y: 878, h: 76 },
  ferma: { text: 'Ferma', font: `800 54px ${SANS}`, y: 958, h: 64 },
});
type Line = keyof typeof LINES;

export class Scritte {
  readonly map: THREE.CanvasTexture;
  /** Larghezza di ogni scritta, in pixel del foglio. */
  private readonly widths: Record<string, number> = {};

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    for (const [name, { text, font, x = 0, y, h }] of Object.entries<Riga>(LINES)) {
      ctx.font = font;
      ctx.fillText(text, x + 4, y + h / 2);
      this.widths[name] = Math.ceil(ctx.measureText(text).width) + 8;
    }
    this.map = new THREE.CanvasTexture(canvas);
    this.map.colorSpace = THREE.NoColorSpace;
    this.map.anisotropy = 8;
  }

  /** Larghezza della scritta quando è alta 1. */
  aspect(name: Line): number {
    return this.widths[name]! / LINES[name].h;
  }

  /** La scritta dentro un riquadro alto `height`, con `p` misurato dal suo centro (y verso il basso). */
  write(name: Line, p: Vec2Node, height: number): FloatNode {
    const { x = 0, y, h } = LINES[name];
    const w = this.widths[name]!;
    const at = vec2(p.x.div((height * w) / h), p.y.div(height)).add(0.5);
    return this.read(at as unknown as Vec2Node, x, y, w, h);
  }

  /** La stessa scritta ripetuta in fila lungo x: lontano è un filetto, da vicino si legge. */
  repeat(name: Line, p: Vec2Node, height: number): FloatNode {
    const { x = 0, y, h } = LINES[name];
    const w = this.widths[name]! - 8;
    const run = p.x.div((height * w) / h);
    const at = vec2(fract(run), p.y.div(height).add(0.5)) as unknown as Vec2Node;
    return this.read(at, x + 4, y, w, h, vec2(run.mul(w), p.y.div(height).mul(h)) as unknown as Vec2Node);
  }

  /** Il numero `n`, fino a tre cifre, allineato a sinistra: `p` parte dal suo angolo in alto (y verso il basso). */
  number(n: FloatNode, p: Vec2Node, height: number): FloatNode {
    const { y, h } = LINES.cifre;
    const cell = (this.widths.cifre! - 8) / 10;
    const advance = (height * cell) / h;
    // Interpolato lungo la faccia un numero intero non lo è mai del tutto: senza arrotondare le cifre sfarfallano.
    const whole = floor(n.add(0.5)).toVar();
    const digits = step(10, whole).add(step(100, whole)).add(1);
    const place = floor(p.x.div(advance));
    const left = digits.sub(1).sub(place);
    const unit = mix(mix(1, 10, step(0.5, left)), 100, step(1.5, left));
    const digit = mod(floor(whole.div(unit).add(0.001)), 10);
    const at = vec2(p.x.div(advance).sub(place), p.y.div(height));
    const inside = step(0, place).mul(step(place, digits.sub(0.5)));
    const slope = p.mul(vec2(cell / advance, h / height)) as unknown as Vec2Node;
    return this.read(at as unknown as Vec2Node, digit.mul(cell).add(4) as unknown as FloatNode, y, cell, h, slope).mul(inside) as unknown as FloatNode;
  }

  /** `slope`: la posizione in pixel senza i salti da una cella all'altra. Serve a scegliere quanto sfumare: sui salti la scheda video sbaglierebbe. */
  private read(at: Vec2Node, x: FloatNode | number, y: number, w: number, h: number, slope = at.mul(vec2(w, h)) as unknown as Vec2Node): FloatNode {
    const inside = step(0, at.x).mul(step(at.x, 1)).mul(step(0, at.y)).mul(step(at.y, 1));
    const spot = at.clamp(0, 1).mul(vec2(w, h)).add(vec2(x as FloatNode, y)).div(SIZE);
    const smooth = slope.div(SIZE);
    // Il foglio è disegnato dall'alto in basso, la texture si legge dal basso.
    return texture(this.map, vec2(spot.x, spot.y.oneMinus())).grad(dFdx(smooth), dFdy(smooth)).r.mul(inside) as unknown as FloatNode;
  }

  dispose(): void {
    this.map.dispose();
  }
}

/** I caratteri servono prima di disegnare il foglio: dopo, le lettere resterebbero quelle di ripiego. */
export const loadFonts = (): Promise<unknown> => Promise.allSettled([document.fonts.load(`400 64px ${MONO}`), document.fonts.load(`800 64px ${SANS}`)]);
