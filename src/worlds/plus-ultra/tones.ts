import * as THREE from 'three/webgpu';
import { abs, atan, float, Fn, fract, hash, length, max, screenSize, smoothstep, sqrt, step, texture, uniform, vec3 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { dice } from './solids';

/** I ferri del mestiere di chi disegna a china: retino, linee di concentrazione, linee di corsa, grana della carta. */

const SIDE = 256;

/** Rosso e alfa = rumore grezzo (letto da vicino fa linee spezzate), verde = rumore morbido, blu = fibre della carta. Si ripete senza giunture. */
export function grainTexture(): THREE.DataTexture {
  const roll = dice(4711);
  const raw = Float32Array.from({ length: SIDE * SIDE }, roll);
  const other = Float32Array.from({ length: SIDE * SIDE }, roll);
  const at = (from: Float32Array, x: number, y: number): number => from[((y + SIDE) % SIDE) * SIDE + ((x + SIDE) % SIDE)]!;
  const ease = (t: number): number => t * t * (3 - 2 * t);
  /** Una ottava di rumore a griglia larga `size`, con i bordi che combaciano. */
  const octave = (x: number, y: number, size: number): number => {
    const cells = SIDE / size;
    const [cx, cy] = [Math.floor(x / size), Math.floor(y / size)];
    const [fx, fy] = [ease(x / size - cx), ease(y / size - cy)];
    const knot = (i: number, j: number): number => at(other, (i % cells) * 3 + size, (j % cells) * 5 + size * 2);
    const top = knot(cx, cy) * (1 - fx) + knot(cx + 1, cy) * fx;
    const bottom = knot(cx, cy + 1) * (1 - fx) + knot(cx + 1, cy + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  };
  const data = new Uint8Array(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++) {
      const i = (y * SIDE + x) * 4;
      let fibre = 0;
      for (let k = -4; k <= 4; k++) fibre += at(raw, x + k, y) / 9;
      data[i] = at(raw, x, y) * 255;
      data[i + 1] = (octave(x, y, 32) * 0.6 + octave(x, y, 16) * 0.28 + octave(x, y, 8) * 0.12) * 255;
      data[i + 2] = fibre * 255;
      data[i + 3] = at(other, x, y) * 255;
    }
  }
  const map = new THREE.DataTexture(data, SIDE, SIDE);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.minFilter = THREE.LinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export const linear = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Un numero fisso dentro allo shader. */
export const num = (value: number): FloatNode => float(value) as unknown as FloatNode;

export type Tones = ReturnType<typeof createTones>;

export function createTones(grain: THREE.Texture) {
  /** Un punto tipografico: un settecentoventesimo dell'altezza, meno se la tavola è piccola come sul telefono. */
  const point720 = uniform(1 / 720);
  /** Metà del lato corto della tavola: linee e vuoti si misurano con lei, così sul telefono il disegno è lo stesso. */
  const reach = uniform(0.4);
  const pt = (size: number): FloatNode => point720.mul(size) as unknown as FloatNode;
  /** Il rumore in un punto della pagina: un giro della texture ogni `size` altezze. */
  const noise = (p: Vec2Node, size: number): Vec4Node => texture(grain, p.div(size) as unknown as Vec2Node).level(num(0)) as unknown as Vec4Node;

  /** Retino a 45 gradi: il punto cresce con il tono, oltre l'85% è nero pieno. Sotto l'uno per cento svanisce. */
  const screentone = Fn(([p, tone, size]: [Vec2Node, FloatNode, FloatNode]) => {
    const px = float(1).div(screenSize.y);
    const turnedX = p.x.add(p.y).mul(Math.SQRT1_2).div(size);
    const turnedY = p.y.sub(p.x).mul(Math.SQRT1_2).div(size);
    const d = sqrt(fract(turnedX).sub(0.5).pow(2).add(fract(turnedY).sub(0.5).pow(2))).mul(size);
    const r = sqrt(tone.clamp(0, 1).div(Math.PI)).mul(size).mul(1.06);
    const dots = smoothstep(r.add(px.mul(0.8)), r.sub(px.mul(0.8)), d).mul(smoothstep(0, px.mul(0.9), r));
    return max(dots, smoothstep(0.84, 0.88, tone));
  }) as unknown as (p: Vec2Node, tone: FloatNode, size: FloatNode) => FloatNode;

  /**
   * Quale disegno di una linea si vede a questo battito. Ognuna dura cinque battiti e cambia al suo turno, una su cinque per volta:
   * il fascio ribolle anche a dodici disegni al secondo, ma nessun punto della carta passa dal bianco al nero più di tre volte al secondo.
   */
  const takeOf = (id: FloatNode, beat: FloatNode): FloatNode => beat.add(hash(id.mul(7).add(401)).mul(5).floor()).div(5).floor() as unknown as FloatNode;

  /** Linee di concentrazione: cunei che si allargano verso i bordi, con inizio e spessore a caso. */
  const burstLines = Fn(([d, inner, thickness, count, beat]: [Vec2Node, FloatNode, FloatNode, FloatNode, FloatNode]) => {
    const px = float(1).div(screenSize.y);
    const r = length(d);
    const turn = atan(d.y, d.x).div(Math.PI * 2).add(0.5).mul(count);
    const id = turn.floor();
    const take = takeOf(id as unknown as FloatNode, beat);
    const roll = hash(id.add(take.mul(131)));
    const width = hash(id.mul(3.7).add(take.mul(57)).add(11));
    const start = inner.mul(roll.mul(0.85).add(0.78));
    const half = smoothstep(0, reach.mul(1.4), r.sub(start)).mul(thickness).mul(width.mul(0.9).add(0.35));
    const off = abs(fract(turn).sub(0.5).add(roll.sub(0.5).mul(0.35)));
    const soft = px.mul(count).div(r.max(0.02).mul(Math.PI * 2));
    return smoothstep(half.add(soft), half.sub(soft), off).mul(step(start, r));
  }) as unknown as (d: Vec2Node, inner: FloatNode, thickness: FloatNode, count: FloatNode, beat: FloatNode) => FloatNode;

  /** Linee parallele inclinate come i pannelli, con interruzioni. */
  const speedLines = Fn(([p, beat]: [Vec2Node, FloatNode]) => {
    const across = p.x.mul(0.34).add(p.y).mul(130);
    const id = across.floor();
    const roll = hash(id.add(takeOf(id as unknown as FloatNode, beat).mul(91)));
    const run = fract(p.x.sub(p.y.mul(0.34)).mul(1.4).add(roll.mul(7)));
    const half = roll.mul(0.34).mul(smoothstep(0, 0.35, run)).mul(smoothstep(1, 0.75, run));
    return smoothstep(half.add(0.12), half.sub(0.12), abs(fract(across).sub(0.5))).mul(step(0.35, roll));
  }) as unknown as (p: Vec2Node, beat: FloatNode) => FloatNode;

  return { point720, reach, pt, noise, screentone, burstLines, speedLines };
}
