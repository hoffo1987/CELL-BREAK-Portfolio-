import type { Grid } from './grid';
import { OPAQUE } from './kinds';
import type { Lamp } from './pagodas';
import type { Tree } from './plants';

/**
 * La luce che sta ferma, calcolata una volta in una griglia grande la metà: quanto cielo vede ogni punto, quanta luce di lanterna
 * gli arriva e da quale, quanti petali gli cadono addosso. Lo shader la legge sfumata, quindi angoli e interni vengono da soli.
 */

export interface LightVolume {
  sx: number;
  sy: number;
  sz: number;
  /** Quattro byte per punto: lanterne, lanterne × ordine d'accensione, cielo, petali. */
  data: Uint8Array;
}

/** Direzioni da cui arriva il cielo, con il loro peso. */
const SKYWARD = [
  [0, 0, 0.2], [1, 0, 0.13], [-1, 0, 0.13], [0, 1, 0.13], [0, -1, 0.13],
  [1, 1, 0.07], [-1, 1, 0.07], [1, -1, 0.07], [-1, -1, 0.07],
] as const;
const REACH = 24;

export async function bakeLight(volume: Grid, lamps: readonly Lamp[], trees: readonly Tree[], breathe: () => Promise<void>): Promise<LightVolume> {
  const [sx, sy, sz] = [volume.sx >> 1, volume.sy >> 1, volume.sz >> 1];
  const data = new Uint8Array(sx * sy * sz * 4);
  /** Quanta luce passa da un punto: le chiome bucate ne lasciano passare un po'. */
  const clear = new Float32Array(sx * sy * sz);
  const { cells, sx: wide, sz: long } = volume;
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++)
      for (let x = 0; x < sx; x++) {
        const base = (y * 2 * long + z * 2) * wide + x * 2;
        let full = 0;
        for (const d of [0, 1, wide, wide + 1, wide * long, wide * long + 1, wide * long + wide, wide * long + wide + 1]) full += OPAQUE[cells[base + d]!]!;
        clear[(y * sz + z) * sx + x] = 1 - full / 8;
      }
    if ((y & 7) === 0) await breathe();
  }

  // Il cielo: ogni direzione scende uno strato alla volta, quindi costa quanto leggere la griglia.
  const layer = sx * sz;
  const [above, here] = [new Float32Array(layer), new Float32Array(layer)];
  for (const [dx, dz, weight] of SKYWARD) {
    above.fill(1);
    for (let y = sy - 1; y >= 0; y--) {
      for (let z = 0; z < sz; z++)
        for (let x = 0; x < sx; x++) {
          const [px, pz] = [x + dx, z + dz];
          const isOut = px < 0 || pz < 0 || px >= sx || pz >= sz || y === sy - 1;
          const seen = isOut ? 1 : above[pz * sx + px]! * clear[((y + 1) * sz + pz) * sx + px]!;
          here[z * sx + x] = seen;
          data[((y * sz + z) * sx + x) * 4 + 2]! += seen * weight * 255;
        }
      above.set(here);
    }
    await breathe();
  }

  // Le lanterne: un raggio per ogni punto vicino, che si ferma contro i cubi pieni.
  const sum = new Float32Array(sx * sy * sz);
  const order = new Float32Array(sx * sy * sz);
  for (const [i, lamp] of lamps.entries()) {
    const reach = (lamp.reach ?? REACH) / 2;
    const [lx, ly, lz] = [(lamp.x - volume.ox) / 2, (lamp.y - volume.oy) / 2, (lamp.z - volume.oz) / 2];
    for (let y = Math.max(0, Math.floor(ly - reach)); y < Math.min(sy, ly + reach); y++)
      for (let z = Math.max(0, Math.floor(lz - reach)); z < Math.min(sz, lz + reach); z++)
        for (let x = Math.max(0, Math.floor(lx - reach)); x < Math.min(sx, lx + reach); x++) {
          const [dx, dy, dz] = [lx - x - 0.5, ly - y - 0.5, lz - z - 0.5];
          const d = Math.hypot(dx, dy, dz);
          if (d >= reach) continue;
          const cell = (y * sz + z) * sx + x;
          let passed = 1;
          for (let s = 0.9; s < d - 1.6 && passed > 0.05; s += 0.9) {
            const t = s / d;
            passed *= clear[(Math.floor(y + 0.5 + dy * t) * sz + Math.floor(z + 0.5 + dz * t)) * sx + Math.floor(x + 0.5 + dx * t)]!;
          }
          const light = lamp.power * passed * (1 - d / reach) ** 1.8;
          sum[cell]! += light;
          order[cell]! += light * (i / lamps.length);
        }
    if (i % 4 === 0) await breathe();
  }
  for (let y = 0; y < sy; y++)
    for (let z = 0; z < sz; z++)
      for (let x = 0; x < sx; x++) {
        const cell = (y * sz + z) * sx + x;
        const [px, py, pz] = [x * 2 + volume.ox + 1, y * 2 + volume.oy + 1, z * 2 + volume.oz + 1];
        const light = Math.min(1, sum[cell]!);
        data[cell * 4] = light * 255;
        data[cell * 4 + 1] = sum[cell]! > 0 ? (light * order[cell]! * 255) / sum[cell]! : 0;
        let near = 0;
        for (const tree of trees) if (py < tree.y + 4) near = Math.max(near, 1 - Math.hypot(px - tree.x, pz - tree.z) / (tree.reach * 1.7));
        data[cell * 4 + 3] = (0.03 + 0.34 * near) * 255;
      }
  return { sx, sy, sz, data };
}
