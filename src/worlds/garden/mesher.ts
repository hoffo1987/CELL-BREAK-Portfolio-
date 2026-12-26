import { CELL, type Grid, MID } from './grid';
import { OPAQUE } from './kinds';

/**
 * Da griglia a triangoli. Le facce vicine e complanari diventano un rettangolo solo anche se i cubi sono di colore diverso:
 * il colore di ogni cubo lo cerca lo shader nella griglia, quindi alla geometria basta la forma.
 */

export interface MeshData {
  position: Float32Array;
  normal: Int8Array;
  /** Verso dell'angolo dentro la faccia (-127, 0, 127) e, nel quarto valore, i segni della faccia per `MARK_STEP`. */
  corner: Int8Array;
  index: Uint32Array;
}

/** Segni che valgono per tutta una faccia: si muove col vento; esiste solo perché la terra è stata tagliata; il suo cubo è sepolto fra gli altri. */
export const MARK = { sways: 1, cut: 2, buried: 4 } as const;
export const MARK_STEP = 16;

interface Options {
  /** Segno di un cubo, da `MARK`. */
  mark?: Uint8Array;
  /** La faccia di (x, y, z) verso il vicino è nata dal taglio? */
  isCut?: (x: number, y: number, z: number, axis: number, side: number) => boolean;
  /** Il cubo ha altri cubi da tutti e sei i lati? */
  isBuried?: (x: number, y: number, z: number) => boolean;
}

export async function meshGrid(g: Grid, breathe: () => Promise<void>, { mark, isCut, isBuried }: Options = {}): Promise<MeshData> {
  const position: number[] = [];
  const normal: number[] = [];
  const corner: number[] = [];
  const index: number[] = [];
  const size = [g.sx, g.sy, g.sz];
  const origin = [g.ox, g.oy, g.oz];
  const stride = [1, g.sx * g.sz, g.sx];
  const { cells } = g;
  const at = [0, 0, 0];
  const p = [0, 0, 0];
  const signs = [0, 0, 0];

  for (let axis = 0; axis < 3; axis++) {
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
    const [nu, nv, depth] = [size[u]!, size[v]!, size[axis]!];
    const mask = new Uint8Array(nu * nv);
    for (let i = 0; i < depth; i++) {
      for (const side of [1, -1]) {
        const step = stride[axis]! * side;
        const isEdge = side > 0 ? i === depth - 1 : i === 0;
        let count = 0;
        for (let b = 0; b < nv; b++) {
          let cell = i * stride[axis]! + b * stride[v]!;
          for (let a = 0; a < nu; a++, cell += stride[u]!) {
            const kind = cells[cell]!;
            const isShown = OPAQUE[kind] === 1 && (isEdge || OPAQUE[cells[cell + step]!] === 0);
            let value = 0;
            if (isShown) {
              value = 1 + (mark?.[kind] ?? 0);
              if (isCut) {
                at[axis] = i + origin[axis]!;
                at[u] = a + origin[u]!;
                at[v] = b + origin[v]!;
                if (isCut(at[0]!, at[1]!, at[2]!, axis, side)) value |= isBuried?.(at[0]!, at[1]!, at[2]!) ? 0xc0 : 0x40;
              }
              count++;
            }
            mask[b * nu + a] = value;
          }
        }
        if (count === 0) continue;
        for (let b = 0; b < nv; b++)
          for (let a = 0; a < nu; a++) {
            const value = mask[b * nu + a]!;
            if (value === 0) continue;
            let w = 1;
            while (a + w < nu && mask[b * nu + a + w] === value) w++;
            let h = 1;
            grow: for (; b + h < nv; h++) for (let k = 0; k < w; k++) if (mask[(b + h) * nu + a + k] !== value) break grow;
            for (let k = 0; k < h; k++) mask.fill(0, (b + k) * nu + a, (b + k) * nu + a + w);

            const first = position.length / 3;
            const flags = (((value & 0x3f) - 1) | (value & 0x40 ? MARK.cut : 0) | (value & 0x80 ? MARK.buried : 0)) * MARK_STEP;
            for (let n = 0; n < 4; n++) {
              const right = n === 1 || n === 2;
              const up = n > 1;
              p[axis] = i + (side > 0 ? 1 : 0) + origin[axis]!;
              p[u] = a + (right ? w : 0) + origin[u]!;
              p[v] = b + (up ? h : 0) + origin[v]!;
              signs[axis] = 0;
              signs[u] = right ? 127 : -127;
              signs[v] = up ? 127 : -127;
              position.push(p[0]! * CELL, (p[1]! - MID) * CELL, p[2]! * CELL);
              normal.push(axis === 0 ? side * 127 : 0, axis === 1 ? side * 127 : 0, axis === 2 ? side * 127 : 0, 0);
              corner.push(signs[0]!, signs[1]!, signs[2]!, flags);
            }
            if (side > 0) index.push(first, first + 1, first + 2, first, first + 2, first + 3);
            else index.push(first, first + 2, first + 1, first, first + 3, first + 2);
          }
      }
      if ((i & 3) === 0) await breathe();
    }
  }
  return { position: new Float32Array(position), normal: new Int8Array(normal), corner: new Int8Array(corner), index: new Uint32Array(index) };
}

/** Il pelo dell'acqua: solo le facce di sopra, a rettangoli. */
export function meshWater(g: Grid, water: number, drop: number): { position: Float32Array; index: Uint32Array } {
  const position: number[] = [];
  const index: number[] = [];
  for (let y = g.oy; y < g.oy + g.sy; y++) {
    const done = new Set<number>();
    for (let z = g.oz; z < g.oz + g.sz; z++)
      for (let x = g.ox; x < g.ox + g.sx; x++) {
        const isTop = (a: number, c: number): boolean => g.get(a, y, c) === water && g.get(a, y + 1, c) !== water && !done.has(c * 1000 + a);
        if (!isTop(x, z)) continue;
        let w = 1;
        while (isTop(x + w, z)) w++;
        for (let a = 0; a < w; a++) done.add(z * 1000 + x + a);
        const first = position.length / 3;
        const top = (y + 1 - drop - MID) * CELL;
        for (const [a, c] of [[x, z], [x, z + 1], [x + w, z + 1], [x + w, z]] as const) position.push(a * CELL, top, c * CELL);
        index.push(first, first + 1, first + 2, first, first + 2, first + 3);
      }
  }
  return { position: new Float32Array(position), index: new Uint32Array(index) };
}
