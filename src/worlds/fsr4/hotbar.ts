import * as THREE from 'three/webgpu';
import { renderedAt, WINDOW } from './bench';
import { PAINT } from './diorama';
import type { Brick } from './bricks';
import type { Kit } from './kit';
import { INK, Print, strip, widthOf } from './prints';
import { settings } from './settings';
import { KIND } from './voxels';

/**
 * L'HUD: mirino, nove blocchi da scegliere e le due misure, quella del mondo e la sua. Non si sgrana mai.
 */

const CELL = 104;
/** La fascia sopra i quadretti, dove sta il nome del blocco scelto. */
const HEAD = 40;
const DOT = 8;
/** Un cubo visto di spigolo: sopra, sinistra, destra. */
const CUBE = ['....tt....', '..tttttt..', 'tttttttttt', 'llttttttrr', 'llllttrrrr', 'lllllrrrrr', 'lllllrrrrr', 'lllllrrrrr', '..lllrrr..', '....lr....'];

type Slot = Pick<Brick, 'tint' | 'b'> & { name: string; faces: readonly [top: string, left: string, right: string]; mark?: (x: number, y: number) => string | null };

/** I blocchi del diorama, uno per materiale. Il primo è quello già in mano: acceso, perché sulla collina al tramonto si veda subito. */
export const SLOTS: readonly Slot[] = [
  { name: 'lampada', tint: PAINT.cream!, b: KIND.lit, faces: ['#FFF0B8', '#FFD56F', '#E9AE45'], mark: (x, y) => ((x === 0 || x === 9) && y > 2 ? '#8A5A1C' : null) },
  {
    name: 'zolla', tint: PAINT.copper!, b: KIND.soil, faces: ['#A9B84C', '#8A6C86', '#5D4760'],
    mark: (x, y) => (y === (x < 5 ? 3 + (x >> 1) : 7 - (x >> 1)) + 1 ? (x < 5 ? '#8E9C3A' : '#6D7A2A') : null),
  },
  { name: 'terra', tint: PAINT.copper!, b: KIND.plain, faces: ['#A583A0', '#8A6C86', '#5D4760'], mark: (x, y) => ((x * 3 + y * 5) % 11 === 0 ? '#6B5169' : null) },
  { name: 'cemento', tint: PAINT.steel!, b: KIND.plain, faces: ['#C9CEDB', '#A6ACBE', '#737A90'] },
  { name: 'intonaco', tint: PAINT.cream!, b: KIND.plain, faces: ['#FFF3D6', '#F3E3BC', '#BFAE8A'] },
  { name: 'cassa', tint: PAINT.secondary!, b: KIND.plain, faces: ['#FF8A55', '#E8632C', '#A9421A'], mark: (_, y) => (y === 6 ? '#7C2F12' : null) },
  { name: 'trave', tint: PAINT.accent!, b: KIND.plain, faces: ['#7FA0FF', '#4A78FF', '#2C4DB8'], mark: (x, y) => (y > 4 && (x === 2 || x === 7) ? '#1D3587' : null) },
  { name: 'muro', tint: PAINT.body!, b: KIND.plain, faces: ['#7787BD', '#5A6CA0', '#3E4B74'], mark: (x, y) => (y > 4 && (x + (y & 1) * 2) % 4 === 0 ? '#34405F' : null) },
  { name: 'tegola', tint: PAINT.signal!, b: KIND.plain, faces: ['#FF6B57', '#E2432F', '#9C2A1C'], mark: (_, y) => (y === 5 || y === 7 ? '#7F1F13' : null) },
];

export class Hotbar {
  readonly group = new THREE.Group();
  selected = 0;
  private readonly bar: Print;
  private readonly sizes: Print;
  private readonly sheets: { bar: THREE.Mesh; sizes: THREE.Mesh; cross: THREE.Mesh };
  private mode = -1;

  constructor(private readonly kit: Kit) {
    this.bar = new Print(kit, CELL * SLOTS.length, CELL + HEAD, (ctx) => this.paintBar(ctx));
    this.sizes = new Print(kit, 512, 112, (ctx) => {
      // Due righe allineate a destra.
      const line = (name: string, value: string, y: number): void => {
        const from = 512 - widthOf(ctx, name, 44) - 8 - widthOf(ctx, value, 44);
        strip(ctx, value, strip(ctx, name, from, y, 44) + 8, y, 44, INK.green);
      };
      if (this.mode >= 0) line('mondo', renderedAt(this.mode), 27);
      line('HUD', `${WINDOW.w}x${WINDOW.h}`, 85);
    });
    const cross = new Print(kit, 44, 44, (ctx) => {
      ctx.fillStyle = INK.text;
      ctx.fillRect(20, 2, 4, 40);
      ctx.fillRect(2, 20, 40, 4);
    });
    this.sheets = { bar: this.bar.sheet(kit, CELL * SLOTS.length), sizes: this.sizes.sheet(kit, 512), cross: cross.sheet(kit, 44) };
    this.sheets.sizes.geometry.translate(-256, -56, 0);
    this.sheets.bar.geometry.translate(0, (CELL + HEAD) / 2, 0);
    this.sheets.cross.scale.setScalar(0.5);
    this.group.add(...Object.values(this.sheets));
  }

  private paintBar(ctx: CanvasRenderingContext2D): void {
    SLOTS.forEach(({ faces, mark }, i) => {
      const x = i * CELL;
      const isHere = i === this.selected;
      ctx.fillStyle = isHere ? INK.text : '#4A545E';
      ctx.fillRect(x, HEAD, CELL, CELL);
      ctx.fillStyle = INK.strip;
      const edge = isHere ? 8 : 4;
      ctx.fillRect(x + edge, HEAD + edge, CELL - edge * 2, CELL - edge * 2);
      CUBE.forEach((row, py) =>
        [...row].forEach((face, px) => {
          if (face === '.') return;
          ctx.fillStyle = (face !== 't' && mark?.(px, py)) || faces['tlr'.indexOf(face)]!;
          ctx.fillRect(x + 12 + px * DOT, HEAD + 12 + py * DOT, DOT, DOT);
        }),
      );
    });
    const { name } = SLOTS[this.selected]!;
    // Il nome sta sopra al suo quadretto, senza uscire dalla barra.
    const wide = widthOf(ctx, name, 33);
    strip(ctx, name, THREE.MathUtils.clamp((this.selected + 0.5) * CELL - wide / 2, 0, CELL * SLOTS.length - wide), 18, 33);
  }

  /** `rise` 0-1: la barra sale dal bordo, a scatti. */
  update(rise: number): void {
    const { pane, sim } = this.kit;
    // Con FSR spento il mondo si disegna intero, come alla prima modalità.
    const mode = settings().isOn ? sim.mode : 0;
    if (this.mode !== mode) {
      this.mode = mode;
      this.sizes.draw();
    }
    const cell = Math.min(52, (pane.w - 16) / SLOTS.length);
    const { bar, sizes, cross } = this.sheets;
    const up = Math.round(rise * 6) / 6;
    bar.scale.setScalar(cell / CELL);
    bar.position.set(0, -pane.h / 2 + 10 - (1 - up) * cell * 1.6, 0);
    const small = Math.min(0.5, pane.w / 1100);
    sizes.scale.setScalar(small);
    sizes.position.set(pane.w / 2 - 28, pane.h / 2 - 8 + (1 - up) * 90, 0);
    cross.visible = up === 1;
  }

  /** Quale quadretto c'è in quel punto del foglio, o -1. */
  slotAt({ x, y }: THREE.Vector2): number {
    const { bar } = this.sheets;
    const size = CELL * bar.scale.x;
    const i = Math.floor(x / size + SLOTS.length / 2);
    const isIn = y > bar.position.y && y < bar.position.y + size * 1.1;
    return isIn && i >= 0 && i < SLOTS.length ? i : -1;
  }

  select(i: number): void {
    if (this.selected === i) return;
    this.selected = i;
    this.bar.draw();
  }
}
