import * as THREE from 'three/webgpu';
import { clamp, hash3 } from './noise';

/** Il mare di nuvole: quota della base, quanto si alzano i cumuli, raggio oltre cui c'è solo foschia. */
export const SEA = { y: -3.75, tall: 2.4, radius: 22 };
/** Lato del tappeto che si ripete, in unità. */
export const TILE = 24;
const SIZE = 256;
/** Le pendenze stanno in un byte: lo zero a metà, e una salita di `STEEPEST` a uno in cima. */
export const STEEPEST = 2.2;

/** Cumuli per misura: quanti, raggio minimo e massimo, quanto sono schiacciati. */
const HEAPS = [
  { count: 13, from: 2.4, to: 4, squash: 0.52 },
  { count: 56, from: 0.95, to: 2, squash: 0.74 },
  { count: 330, from: 0.34, to: 0.95, squash: 0.9 },
] as const;

/**
 * La mappa delle nuvole, che si ripete senza giunte: semisfere fuse fra loro, come i cumuli visti dall'aereo. Rosso = quota, verde = la
 * stessa quota sfumata (la differenza dice dov'è una cresta e dove una valle), blu e alfa = la pendenza nei due versi. Con la pendenza
 * ogni cubo prende la luce del cumulo di cui fa parte e non solo della sua faccia: da lontano si vede una nuvola, non una scalinata.
 */
export function cumulusMap(): THREE.DataTexture {
  const texel = TILE / SIZE;
  const height = new Float32Array(SIZE * SIZE);
  HEAPS.forEach(({ count, from, to, squash }, kind) => {
    for (let i = 0; i < count; i++) {
      const [cx, cz] = [hash3(i, kind, 1, 401) * TILE, hash3(i, kind, 2, 401) * TILE];
      const r = from + (to - from) * hash3(i, kind, 3, 401) ** 1.6;
      const n = Math.ceil(r / texel);
      const [ci, ck] = [Math.round(cx / texel), Math.round(cz / texel)];
      // I ciuffi piccoli stanno appoggiati su quelli grandi, non sospesi.
      const base = kind === 0 ? 0 : height[((ck + SIZE * 4) % SIZE) * SIZE + ((ci + SIZE * 4) % SIZE)]! * (0.55 + 0.4 * hash3(i, kind, 4, 401));
      for (let dk = -n; dk <= n; dk++)
        for (let di = -n; di <= n; di++) {
          const d = Math.hypot(di, dk) * texel;
          if (d >= r) continue;
          const at = ((ck + dk + SIZE * 4) % SIZE) * SIZE + ((ci + di + SIZE * 4) % SIZE);
          // Più aperte di una semisfera: i fianchi a picco, fatti di cubi, sembrerebbero palazzi.
          height[at] = Math.max(height[at]!, base + (1 - (d / r) ** 2) ** 0.78 * r * squash);
        }
    }
  });
  // Le valli si alzano vicino ai cumuli: il fondo non è mai un pavimento.
  const wide = blur(blur(height, 9), 9);
  for (let i = 0; i < height.length; i++) height[i] = Math.max(height[i]!, wide[i]! * 0.62);
  const soft = blur(blur(height, 6), 6);
  const smooth = blur(height, 2);
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const slope = (after: number, before: number): number => clamp(0.5 + (after - before) / (4 * texel * STEEPEST * 2)) * 255;
  for (let k = 0; k < SIZE; k++)
    for (let i = 0; i < SIZE; i++) {
      const at = k * SIZE + i;
      const near = (di: number, dk: number): number => smooth[((k + dk + SIZE) % SIZE) * SIZE + ((i + di + SIZE) % SIZE)]!;
      pixels[at * 4] = clamp(height[at]! / SEA.tall) * 255;
      pixels[at * 4 + 1] = clamp(soft[at]! / SEA.tall) * 255;
      pixels[at * 4 + 2] = slope(near(2, 0), near(-2, 0));
      pixels[at * 4 + 3] = slope(near(0, 2), near(0, -2));
    }
  const map = new THREE.DataTexture(pixels, SIZE, SIZE);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** Media scorrevole nei due versi, che rientra dall'altro lato. */
function blur(source: Float32Array, reach: number): Float32Array {
  let from = source;
  for (const [step, line] of [[1, SIZE], [SIZE, 1]] as const) {
    const into = new Float32Array(from.length);
    for (let row = 0; row < SIZE; row++) {
      const at = (i: number): number => row * line + ((i + SIZE) % SIZE) * step;
      let sum = 0;
      for (let i = -reach; i <= reach; i++) sum += from[at(i)]!;
      for (let i = 0; i < SIZE; i++) {
        into[at(i)] = sum / (reach * 2 + 1);
        sum += from[at(i + reach + 1)]! - from[at(i - reach)]!;
      }
    }
    from = into;
  }
  return from;
}
