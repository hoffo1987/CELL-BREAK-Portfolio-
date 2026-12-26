import * as THREE from 'three/webgpu';
import { texture } from 'three/tsl';
import type { Vec2Node, Vec4Node } from '../../engine/worlds/types';

/**
 * Rumore già pronto, in una tessera che si ripete. Una lettura vale cinque ottave: il cielo riempie lo schermo a ogni fotogramma,
 * e calcolarle ogni volta costerebbe alla scheda grafica più di tutto il resto.
 */

const SIZE = 256;

export interface Trame {
  /** r = nubi soffici, g = nubi soffici (altro disegno), b = fiocchi tondi, a = crepe sottili. Tutto 0-1, media circa 0,5. */
  at(where: Vec2Node): Vec4Node;
  dispose(): void;
}

export function buildTrame(): Trame {
  let seed = 20261119;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const permutation = new Uint8Array(512);
  for (let i = 0; i < 256; i++) permutation[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [permutation[i], permutation[j]] = [permutation[j]!, permutation[i]!];
  }
  permutation.copyWithin(256, 0, 256);
  const slopes = Float32Array.from({ length: 512 }, (_, i) => (i % 2 ? Math.sin : Math.cos)((Math.floor(i / 2) / 256) * Math.PI * 2 * 7.13));
  const spots = Float32Array.from({ length: 512 }, random);

  /** Rumore a gradienti che si richiude dopo `period` caselle. */
  const wave = (x: number, y: number, period: number, layer: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const corner = (i: number, j: number): number => {
      const h = permutation[permutation[((x0 + i) % period) + layer]! + ((y0 + j) % period)]! * 2;
      return slopes[h]! * (fx - i) + slopes[h + 1]! * (fy - j);
    };
    const low = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * u;
    return low + (corner(0, 1) + (corner(1, 1) - corner(0, 1)) * u - low) * v;
  };
  const cloud = (u: number, v: number, period: number, layer: number, isRidged = false): number => {
    let sum = 0;
    let gain = 0.5;
    for (let p = period; p <= SIZE / 4; p *= 2, gain *= 0.5) {
      const n = wave(u * p, v * p, p, layer + p) * 1.5;
      sum += gain * (isRidged ? 1 - Math.abs(n) * 2.4 : n);
    }
    return sum;
  };
  /** Distanza dal granello più vicino: rovesciata fa un gregge di batuffoli. */
  const puff = (u: number, v: number, period: number): number => {
    const x = u * period;
    const y = v * period;
    let near = 9;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const cx = Math.floor(x) + i;
        const cy = Math.floor(y) + j;
        const h = permutation[permutation[(cx + period) % period]! + ((cy + period) % period)]! * 2;
        const dx = cx + spots[h]! - x;
        const dy = cy + spots[h + 1]! - y;
        near = Math.min(near, dx * dx + dy * dy);
      }
    }
    return 1 - Math.sqrt(near);
  };

  const data = new Uint8Array(SIZE * SIZE * 4);
  const store = (value: number): number => Math.max(0, Math.min(255, Math.round(value * 255)));
  for (let j = 0; j < SIZE; j++) {
    for (let i = 0; i < SIZE; i++) {
      const u = i / SIZE;
      const v = j / SIZE;
      const soft = cloud(u, v, 3, 0);
      const k = (j * SIZE + i) * 4;
      data[k] = store(soft * 0.95 + 0.5);
      data[k + 1] = store(cloud(u, v, 4, 90) * 0.95 + 0.5);
      data[k + 2] = store(puff(u + soft * 0.05, v - soft * 0.04, 7) * 0.55 + puff(u, v, 15) * 0.3 + puff(v, u, 31) * 0.15);
      data[k + 3] = store(cloud(u, v, 6, 170, true) * 0.62 + 0.28);
    }
  }
  const map = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return {
    at: (where) => texture(map, where) as unknown as Vec4Node,
    dispose: () => map.dispose(),
  };
}
