import * as THREE from 'three/webgpu';
import { texture, vec4 } from 'three/tsl';
import { LiveCanvas } from '../../engine/liveTextures';
import type { Kit } from './kit';

export const MONO = '"Departure Mono", monospace';
export const INK = { strip: '#20262E', text: '#FFFFFF', green: '#02FE87', soft: '#BAC4CD', red: '#FF5A52' } as const;

export type Paint = (ctx: CanvasRenderingContext2D) => void;

/**
 * Scritte dentro la scena. Si disegnano dopo la ricostruzione, come menu e HUD nel gioco: restano nitide anche quando tutto il resto si rompe.
 * Il nero è trasparente.
 */
export class Print {
  readonly material: THREE.MeshBasicNodeMaterial;
  private readonly canvas: LiveCanvas;

  constructor(
    kit: Kit,
    readonly width: number,
    readonly height: number,
    private readonly paint: Paint,
  ) {
    this.canvas = kit.keep(new LiveCanvas(width, height));
    this.material = kit.keep(new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide }));
    const ink = texture(this.canvas.texture);
    this.material.colorNode = vec4(ink.rgb, 1);
    this.material.maskNode = ink.r.add(ink.g).add(ink.b).greaterThan(0.008) as unknown as typeof this.material.maskNode;
    this.material.mrtNode = kit.motion.crisp;
    this.draw();
    // Prima che arrivi il carattere a pixel si scrive con quello di riserva.
    void document.fonts.load(`32px ${MONO}`).then(() => this.draw(), () => undefined);
  }

  draw(): void {
    const { ctx } = this.canvas;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    this.paint(ctx);
    this.canvas.commit();
  }

  /** Un foglio largo `width` unità con tutta la stampa. */
  sheet(kit: Kit, width: number): THREE.Mesh {
    return new THREE.Mesh(kit.keep(new THREE.PlaneGeometry(width, (width * this.height) / this.width)), this.material);
  }
}

/** Aria ai lati di una parola sulla sua striscia, in rapporto al corpo. */
const PAD = 0.26;

/** Quanto è larga una parola con la sua striscia. */
export function widthOf(ctx: CanvasRenderingContext2D, text: string, size: number): number {
  ctx.font = `${size}px ${MONO}`;
  return ctx.measureText(text).width + size * PAD * 2;
}

/** Una parola sulla sua striscia scura, come nella sovrimpressione. Restituisce dove finisce la striscia. */
export function strip(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string = INK.text, back: string = INK.strip): number {
  const width = widthOf(ctx, text, size);
  ctx.fillStyle = back;
  ctx.fillRect(x, y - size * 0.58, width, size * 1.16);
  ctx.fillStyle = color;
  ctx.fillText(text, x + size * PAD, y + size * 0.03);
  return x + width;
}

/** Un testo spezzato in righe larghe al massimo `width`, col carattere già scelto. */
export function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const longer = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(longer).width > width) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  return line ? [...lines, line] : lines;
}
