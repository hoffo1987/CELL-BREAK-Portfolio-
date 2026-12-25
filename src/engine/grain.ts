import * as THREE from 'three/webgpu';

/**
 * Carta e pennello: una sola texture ripetibile, calcolata all'avvio e sempre uguale.
 * R = macchie morbide, G = pennellate orizzontali, B = grana della carta, A = velature larghe.
 */

const SIZE = 256;

/** Rumore a reticolo che si ripete ogni `period` celle. */
function lattice(seed: number, periodX: number, periodY: number): (x: number, y: number) => number {
  let state = seed;
  const values = Float32Array.from({ length: periodX * periodY }, () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  });
  const at = (x: number, y: number): number => values[(y % periodY) * periodX + (x % periodX)]!;
  const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = ease(x - x0);
    const fy = ease(y - y0);
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
    const low = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
    return top + (low - top) * fy;
  };
}

/** Somma di ottave, ciascuna col suo reticolo: resta ripetibile. */
function clouds(seed: number, cellsX: number, cellsY: number, octaves: number): (u: number, v: number) => number {
  const layers = Array.from({ length: octaves }, (_, i) => {
    const px = cellsX * 2 ** i;
    const py = cellsY * 2 ** i;
    return { noise: lattice(seed + i * 977, px, py), px, py, weight: 0.5 ** i };
  });
  const total = layers.reduce((sum, layer) => sum + layer.weight, 0);
  return (u, v) => layers.reduce((sum, { noise, px, py, weight }) => sum + noise(u * px, v * py) * weight, 0) / total;
}

/** Allarga il contrasto attorno a metà: il rumore sommato si schiaccia sempre verso il grigio. */
const stretch = (value: number, gain: number): number => Math.min(1, Math.max(0, (value - 0.5) * gain + 0.5));

export function createGrain(): THREE.DataTexture {
  const blot = clouds(11, 5, 5, 4);
  const stroke = clouds(23, 3, 34, 3);
  const bristle = clouds(41, 6, 90, 1);
  const wash = clouds(67, 2, 2, 3);
  const paper = lattice(97, SIZE / 2, SIZE / 2);
  const speck = lattice(131, SIZE, SIZE);
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const i = (y * SIZE + x) * 4;
      data[i] = stretch(blot(u, v), 2.1) * 255;
      data[i + 1] = stretch(stroke(u, v) * 0.72 + bristle(u, v) * 0.28, 2.2) * 255;
      data[i + 2] = stretch(paper(x / 2, y / 2) * 0.6 + speck(x, y) * 0.4, 1.5) * 255;
      data[i + 3] = stretch(wash(u, v), 2) * 255;
    }
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = 'grana';
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
