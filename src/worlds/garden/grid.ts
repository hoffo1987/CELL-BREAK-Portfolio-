import { hash3, lerp } from './noise';
import { MIDDLE, VOXEL } from './plan';

/**
 * Il giardino è costruito con cubi di mezzo passo: due per ogni cubo di `plan.ts`. Qui tutte le coordinate sono in questi cubi fini,
 * con y = 8 il primo cubo sopra il prato. È la stessa finezza dell'originale, che sta in 148 per 140 per 134.
 */
export const CELL = VOXEL / 2;
export const MID = MIDDLE * 2;
/** Primo cubo libero sopra l'erba. */
export const LAWN = 8;

/** Da cubi fini a unità della scena, senza creare niente. */
export const atX = (x: number): number => x * CELL;
export const atY = (y: number): number => (y - MID) * CELL;
export const place = (x: number, y: number, z: number): [number, number, number] => [x * CELL, (y - MID) * CELL, z * CELL];

export type Pick = (x: number, y: number, z: number) => number;

export class Grid {
  readonly cells: Uint8Array;

  constructor(
    readonly ox: number,
    readonly oy: number,
    readonly oz: number,
    readonly sx: number,
    readonly sy: number,
    readonly sz: number,
  ) {
    this.cells = new Uint8Array(sx * sy * sz);
  }

  /** Posto nella lista, -1 fuori. L'ordine è x, z, y: lo stesso della texture a tre dimensioni. */
  index(x: number, y: number, z: number): number {
    const i = x - this.ox;
    const j = y - this.oy;
    const k = z - this.oz;
    return i < 0 || j < 0 || k < 0 || i >= this.sx || j >= this.sy || k >= this.sz ? -1 : (j * this.sz + k) * this.sx + i;
  }
  get(x: number, y: number, z: number): number {
    const i = this.index(x, y, z);
    return i < 0 ? 0 : this.cells[i]!;
  }
  set(x: number, y: number, z: number, kind: number): void {
    const i = this.index(x, y, z);
    if (i >= 0) this.cells[i] = kind;
  }
  /** Solo dove è vuoto. */
  fill(x: number, y: number, z: number, kind: number): void {
    const i = this.index(x, y, z);
    if (i >= 0 && this.cells[i] === 0) this.cells[i] = kind;
  }
  /** Una scatola, estremi compresi. Con kind 0 scava. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: number | Pick): void {
    for (let y = y0; y <= y1; y++)
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.set(x, y, z, typeof kind === 'number' ? kind : kind(x, y, z));
  }
  /** Un segmento che riempie solo l'aria; con un raggio diventa un ramo. */
  line(from: readonly number[], to: readonly number[], kind: number, r0 = 0, r1 = r0): void {
    const [x0, y0, z0] = from as [number, number, number];
    const [x1, y1, z1] = to as [number, number, number];
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)) * 1.6));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const [x, y, z, r] = [lerp(x0, x1, t), lerp(y0, y1, t), lerp(z0, z1, t), lerp(r0, r1, t)];
      if (r <= 0.5) this.fill(Math.floor(x), Math.floor(y), Math.floor(z), kind);
      else this.ball(x, y, z, r, r, r, () => kind);
    }
  }
  /** Un ellissoide pieno; `holes` mangia il bordo a caso. */
  ball(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, pick: Pick, holes = 0): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let z = Math.floor(cz - rz); z <= Math.ceil(cz + rz); z++)
        for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          const d = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 + ((z + 0.5 - cz) / rz) ** 2;
          if (d > 1 || (holes > 0 && d > 0.55 && hash3(x, y, z, 77) < holes)) continue;
          this.fill(x, y, z, pick(x, y, z));
        }
  }
  /** Un disco orizzontale alto `tall` cubi. */
  disc(cx: number, y: number, cz: number, r: number, kind: number | Pick, tall = 1): void {
    for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++)
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if (Math.hypot(x + 0.5 - cx, z + 0.5 - cz) > r) continue;
        for (let up = 0; up < tall; up++) this.set(x, y + up, z, typeof kind === 'number' ? kind : kind(x, y + up, z));
      }
  }
  /** Quota del cubo più alto della colonna, null se è vuota. */
  top(x: number, z: number): number | null {
    for (let y = this.oy + this.sy - 1; y >= this.oy; y--) if (this.get(x, y, z) !== 0) return y;
    return null;
  }
  /** Sposta in un'altra griglia tutto ciò che sta in una scatola: qui resta il vuoto. */
  moveTo(other: Grid, isMine: (x: number, y: number, z: number) => boolean): void {
    let i = 0;
    for (let y = 0; y < this.sy; y++)
      for (let z = 0; z < this.sz; z++)
        for (let x = 0; x < this.sx; x++, i++) {
          if (this.cells[i] === 0 || !isMine(x + this.ox, y + this.oy, z + this.oz)) continue;
          other.set(x + this.ox, y + this.oy, z + this.oz, this.cells[i]!);
          this.cells[i] = 0;
        }
  }
}
