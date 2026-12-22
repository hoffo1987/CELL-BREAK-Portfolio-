import * as THREE from 'three/webgpu';
import { abs, add, float, Fn, fract, interleavedGradientNoise, mix, normalLocal, positionLocal, screenCoordinate, sin, smoothstep, texture, transformNormalToView, userData, vec2, vec3, vogelDiskSample } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { type Pt, waveRow, PITCH } from './shapes';

/** La carta: fibra, taglio bianco, ombre morbide. Tutto ciò che sta nel teatro usa questi pezzi. */

const GRAIN = 512;

/** Numeri uguali a ogni visita. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Una tessera di carta da disegno: R = tono, GB = pendenza della superficie. Si ripete senza giunte. */
export function paperGrain(): THREE.DataTexture {
  const next = random(145);
  const height = new Float32Array(GRAIN * GRAIN);
  for (const [cells, gain] of [[6, 0.5], [32, 0.22], [128, 0.3], [256, 0.34]] as const) {
    const lattice = Float32Array.from({ length: cells * cells }, next);
    const smooth = (t: number): number => t * t * (3 - 2 * t);
    for (let y = 0; y < GRAIN; y++) {
      const v = (y / GRAIN) * cells;
      const y0 = Math.floor(v);
      const fy = smooth(v - y0);
      for (let x = 0; x < GRAIN; x++) {
        const u = (x / GRAIN) * cells;
        const x0 = Math.floor(u);
        const fx = smooth(u - x0);
        const at = (i: number, j: number): number => lattice[((j % cells) * cells) + (i % cells)]!;
        const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
        const low = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
        height[y * GRAIN + x]! += (top * (1 - fy) + low * fy - 0.5) * gain;
      }
    }
  }
  // Le fibre: tratti corti e storti, alcuni in rilievo e altri schiacciati.
  for (let i = 0; i < 1500; i++) {
    let x = next() * GRAIN;
    let y = next() * GRAIN;
    let a = next() * Math.PI * 2;
    const depth = (next() - 0.42) * 0.42;
    for (let k = 14 + next() * 44; k > 0; k--) {
      height[(Math.floor(y) & (GRAIN - 1)) * GRAIN + (Math.floor(x) & (GRAIN - 1))]! += depth;
      a += (next() - 0.5) * 0.34;
      x += Math.cos(a) + GRAIN;
      y += Math.sin(a) + GRAIN;
    }
  }
  const data = new Uint8Array(GRAIN * GRAIN * 4);
  const read = (x: number, y: number): number => height[(y & (GRAIN - 1)) * GRAIN + (x & (GRAIN - 1))]!;
  for (let y = 0; y < GRAIN; y++) {
    for (let x = 0; x < GRAIN; x++) {
      const i = (y * GRAIN + x) * 4;
      data[i] = THREE.MathUtils.clamp(128 + read(x, y) * 150, 0, 255);
      data[i + 1] = THREE.MathUtils.clamp(128 + (read(x - 1, y) - read(x + 1, y)) * 150, 0, 255);
      data[i + 2] = THREE.MathUtils.clamp(128 + (read(x, y - 1) - read(x, y + 1)) * 150, 0, 255);
      data[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(data, GRAIN, GRAIN);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

export interface Fibre {
  /** Moltiplica il colore: attorno a 1. */
  tone: FloatNode;
  /** Normale in spazio camera, con la grana. */
  normal: Vec3Node;
  /** 1 sul taglio del foglio, 0 sulla faccia. Vale per le sagome estruse lungo Z. */
  edge: FloatNode;
}

export function fibre(grain: THREE.Texture, seed: FloatNode, relief = 0.55): Fibre {
  const shift = vec2(fract(seed.mul(0.3719)), fract(seed.mul(0.7313)));
  const sample = texture(grain, positionLocal.xy.mul(0.8).add(shift));
  const face = abs(normalLocal.z);
  return {
    tone: sample.r.sub(0.5).mul(0.3).add(1) as unknown as FloatNode,
    normal: transformNormalToView(normalLocal.add(vec3(sample.gb.sub(0.5).mul(relief).mul(face), 0))) as unknown as Vec3Node,
    edge: smoothstep(0.75, 0.4, face) as unknown as FloatNode,
  };
}

/** Legno di faggio: venature lunghe lungo X. */
export function woodTone(grain: THREE.Texture, seed: FloatNode): FloatNode {
  const p = positionLocal;
  const across = p.y.add(p.z.mul(0.7)).add(seed.mul(0.37));
  const vein = texture(grain, vec2(p.x.mul(0.045).add(seed.mul(0.21)), across.mul(1.6))).r;
  const ring = sin(across.mul(34).add(vein.mul(16)).add(p.x.mul(0.9))).mul(0.5).add(0.5);
  return ring.mul(0.2).add(vein.sub(0.5).mul(0.55)).add(0.88) as unknown as FloatNode;
}

/** Penombra larga con otto campioni: la luce di una finestra, non di un faretto. */
export const softShadow = Fn((inputs: { depthTexture: THREE.DepthTexture; shadowCoord: Vec3Node; shadow: THREE.LightShadow }) => {
  const { depthTexture, shadowCoord, shadow } = inputs;
  const reach = shadow.radius / shadow.mapSize.width;
  const turn = interleavedGradientNoise(screenCoordinate.xy).mul(Math.PI * 2);
  const SAMPLES = 8;
  const taps = Array.from({ length: SAMPLES }, (_, i) =>
    texture(depthTexture, shadowCoord.xy.add(vogelDiskSample(float(i), float(SAMPLES), turn).mul(reach))).compare(shadowCoord.z),
  );
  return (add as (...nodes: unknown[]) => FloatNode)(...taps).div(SAMPLES);
});

/**
 * Un solo materiale per tutte le sagome del teatro. Ogni foglio porta i suoi colori in `userData`:
 * `top` e `foot` sono le due tinte della stampa, `low` e `high` le quote tra cui sfumano.
 */
export function cardMaterial(grain: THREE.Texture): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  const number = (name: string): FloatNode => userData(name, 'float') as unknown as FloatNode;
  const color = (name: string): Vec3Node => userData(name, 'color') as unknown as Vec3Node;
  const { tone, normal, edge } = fibre(grain, number('seed'));
  const height = smoothstep(number('low'), number('high'), positionLocal.y);
  const print = mix(color('foot'), color('top'), height).mul(tone);
  material.colorNode = mix(print, vec3(0.93, 0.91, 0.86), edge);
  material.normalNode = normal;
  return material;
}

export interface Print {
  top: string;
  foot?: string;
  low?: number;
  high?: number;
}

let seeds = 1;

/** Una sagoma pronta da mettere in scena. */
export function card(geometry: THREE.BufferGeometry, material: THREE.Material, { top, foot = top, low = 0, high = 1 }: Print): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  Object.assign(mesh.userData, { top: new THREE.Color(top), foot: new THREE.Color(foot), low, high, seed: seeds++ });
  return mesh;
}

/** Ciò che si specchia nella lamina e nell'acetato: una stanza chiara con una finestra a sinistra e il tavolo sotto. */
export function studioReflections(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const wall = ctx.createLinearGradient(0, 0, 0, 256);
  wall.addColorStop(0, '#F4EFE2');
  wall.addColorStop(0.42, '#A9BAC2');
  wall.addColorStop(0.52, '#6B7E88');
  wall.addColorStop(0.6, '#7A5A3C');
  wall.addColorStop(1, '#3A2A1C');
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, 512, 256);
  ctx.filter = 'blur(5px)';
  ctx.fillStyle = '#FFFFFF';
  for (const [x, y, w, h] of [[60, 34, 46, 62], [112, 34, 46, 62], [250, 18, 90, 26]] as const) ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#1D2A33';
  for (const x of [20, 196, 470]) ctx.fillRect(x, 40, 18, 90);
  // Alle spalle di chi guarda: strisce di finestra in diagonale, che scorrono sull'anello quando si muove.
  ctx.translate(384, 128);
  ctx.rotate(0.5);
  for (const [x, w, color] of [[-74, 22, '#2B3A44'], [-46, 34, '#FFFFFF'], [-6, 8, '#FFFFFF'], [10, 26, '#33424C'], [42, 24, '#FFFFFF']] as const) {
    ctx.fillStyle = color;
    ctx.fillRect(x, -70, w, 140);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

/** Larghezza su altezza della tessera di `waveMask`. */
export const MASK_ASPECT = 1.6;

/** La sagoma di una sola onda, da ripetere sullo schermo durante il passaggio. R = cartone, G = spuma. */
export function waveMask(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 320 * MASK_ASPECT;
  canvas.height = 320;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const k = canvas.width / PITCH;
  const trace = (points: readonly Pt[]): void => {
    ctx.beginPath();
    // La base della cresta sta a tre quarti: sotto è tutto cartone.
    for (const [x, y] of points) ctx.lineTo((x + PITCH / 2) * k, canvas.height * 0.94 - y * k);
    ctx.fill();
  };
  const { body, foam } = waveRow(5, 1, -1);
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = '#F00';
  trace(body);
  ctx.fillStyle = '#0F0';
  for (const crest of foam) trace(crest);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  return map;
}

