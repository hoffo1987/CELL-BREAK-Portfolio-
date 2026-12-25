import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  cameraViewMatrix,
  cameraWorldMatrix,
  cos,
  exp,
  float,
  floor,
  Fn,
  fract,
  hash,
  length,
  mix,
  modelWorldMatrix,
  normalize,
  positionGeometry,
  positionLocal,
  positionWorld,
  smoothstep,
  step,
  texture,
  uniform,
  userData,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { JITTER, MODES } from '../../worlds/fsr4/diorama';
import type { Upscaler } from '../../worlds/fsr4/upscaler';
import { box } from '../artifacts/kit';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../celPipeline';
import type { SlotName } from '../palette';
import { clamp, random, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * FSR 4, "Il paesaggio che si ricostruisce": una sola veduta a due risoluzioni. Lontano dalla lente è fatta di blocchi grossi,
 * sul fronte i blocchi si dividono, dentro la lente ci sono la montagna, il lago e il ponte com'erano.
 */

/** La stessa pendenza del taglio tra dipinto e disegnato: il fronte gli corre parallelo. */
const CUT_TAN = 0.2493;
const EYE = 7.1;
const TAN = Math.tan((19 * Math.PI) / 180);
const WATER = -2.55;
/** Lato della cella più piccola del terreno. A riposo un blocco ne tiene quattro per lato. */
const CELL = 0.15;
const BLOCK = 4;
/** Il pezzo di mondo descritto dalla mappa del terreno. */
const MAP = { x: -18, z: -13, w: 36, d: 16, cols: 576, rows: 256 };

/** I bordi della lente a riposo, in altezze di schermo dal centro: a sinistra appena fuori dalla fascia dipinta, a destra sulla cima. */
const REST = { left: -0.47, right: 0.005 };

const SKY_Z = -13.4;
const SKY_HALF = (EYE - SKY_Z) * TAN;
const SUN = { x: 0.8, y: 0.52, r: 0.43 };

const BRIDGE = { z: -6.5, tower: 4.35, top: 3.15, deck: -1.42 };

interface Peak {
  x: number;
  z: number;
  rx: number;
  rz: number;
  top: number;
  power: number;
  ribs: number;
  carve: number;
  /** Fin dove arrivano i prati e da dove comincia la neve, in frazione dell'altezza. */
  low: number;
  snow: number;
  drip: number;
  /** Cima mozzata: un vulcano. */
  crater?: number;
  seed: number;
}

const PEAKS: readonly Peak[] = [
  { x: 1.25, z: -10.2, rx: 8.6, rz: 2.9, top: 8.75, power: 1.42, ribs: 13, carve: 0.1, low: 0.07, snow: 0.54, drip: 0.24, crater: 0.93, seed: 3 },
  { x: -8.4, z: -8, rx: 4.6, rz: 2.6, top: 3.5, power: 1.05, ribs: 7, carve: 0.26, low: 0.24, snow: 0.72, drip: 0.12, seed: 11 },
  { x: -5.1, z: -11.2, rx: 3.6, rz: 1.7, top: 3.1, power: 1.05, ribs: 7, carve: 0.24, low: 0.2, snow: 0.6, drip: 0.12, seed: 23 },
  { x: 7.4, z: -10.9, rx: 4.2, rz: 1.9, top: 4.1, power: 1.05, ribs: 7, carve: 0.26, low: 0.18, snow: 0.6, drip: 0.12, seed: 37 },
  { x: 9.6, z: -7.8, rx: 4, rz: 2.4, top: 2.7, power: 1.05, ribs: 7, carve: 0.26, low: 0.3, snow: 0.8, drip: 0.1, seed: 41 },
];

/** I monti che si toccano: il vulcano e le due catene ai lati, divisi da due piani verticali. */
const RANGES = [
  { name: 'monte grande', from: -4.4, to: 5.5, peaks: [0] },
  { name: 'monti a sinistra', from: -99, to: -4.4, peaks: [1, 2] },
  { name: 'monti a destra', from: 5.5, to: 99, peaks: [3, 4] },
] as const;

/** Da qui verso il fondo la terra è dei monti: le rive vicine non seguono la loro onda. */
const SHORE_Z = -5.7;
/** Da qui verso chi guarda ci sono le rive, dietro l'elenco e i pulsanti: blocchi mai più piccoli di due celle e poche linee. */
const NEAR_Z = -4.8;

/** Da dove arriva la luce, sul piano del terreno. */
const LIGHT_ANGLE = Math.atan2(0.46, -0.68);

const num = (node: unknown): FloatNode => node as FloatNode;
const v2 = (x: unknown, y: unknown): Vec2Node => vec2(x as number, y as number) as unknown as Vec2Node;
const v3 = (x: unknown, y: unknown, z: unknown): Vec3Node => vec3(x as number, y as number, z as number) as unknown as Vec3Node;
const paintOver = (under: Vec3Node, over: Vec3Node, amount: unknown): Vec3Node => mix(under, over, amount as number) as unknown as Vec3Node;

// ------------------------------------------------------------------ terreno, calcolato una volta

/** Rumore a reticolo tra 0 e 1. */
function latticeNoise(seed: number): (x: number, y: number) => number {
  const rnd = random(seed);
  const size = 64;
  const values = Float32Array.from({ length: size * size }, () => rnd());
  const at = (x: number, y: number): number => values[(y & (size - 1)) * size + (x & (size - 1))]!;
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
    const low = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
    return top + (low - top) * sy;
  };
}

const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Metà larghezza del lago: si allarga verso il fondo, come la vista. */
const shoreHalf = (z: number): number => 1.1 + 0.3 * (EYE - z);

/** Una costa di roccia che scende dalla cima: 0 sul filo, 1 nel canale, e da che lato si sta. */
function rib(angle: number, count: number, shift: number): { valley: number; side: number } {
  const phase = (angle / (Math.PI * 2)) * count + shift;
  const f = phase - Math.floor(phase);
  return { valley: Math.abs(f - 0.5) * 2, side: f < 0.5 ? -1 : 1 };
}

interface Land {
  /** Altezza sull'acqua, luce, strisce del pennello, quota dipinta: sotto 0 acqua, 0-1 prati, 1-2 roccia, oltre 2 neve. */
  map: THREE.DataTexture;
  heightAt(x: number, z: number): number;
  zoneAt(x: number, z: number): number;
}

function buildLand(): Land {
  const { cols, rows } = MAP;
  const noise = latticeNoise(5);
  const height = new Float32Array(cols * rows);
  const zone = new Float32Array(cols * rows);
  const data = new Uint16Array(cols * rows * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let r = 0; r < rows; r++) {
    const z = MAP.z + ((r + 0.5) / rows) * MAP.d;
    for (let c = 0; c < cols; c++) {
      const x = MAP.x + ((c + 0.5) / cols) * MAP.w;
      const i = r * cols + c;
      const rough = noise(x * 1.8 + 7, z * 1.8 + 40) * 0.6 + noise(x * 4.2 + 3, z * 4.2 + 9) * 0.4;
      const reach = (Math.abs(x) - shoreHalf(z) * (0.86 + noise(z * 0.6 + 20, x > 0 ? 3 : 30) * 0.34)) / 1.1;
      let best = clamp(reach, -1, 1) * (0.26 + rough * 0.34);
      let level = clamp(best * 1.7, -1, 0.94);
      let light = 0.32 + (noise(x * 1.1 + 50, z * 1.6 + 11) - 0.5) * 1.5;
      let streak = noise(x * 6, z * 2.4);
      for (const p of PEAKS) {
        const dx = (x - p.x) / p.rx;
        const dz = (z - p.z) / p.rz;
        const away = Math.hypot(dx, dz);
        if (away >= 1.12) continue;
        const angle = Math.atan2(dz, dx);
        const warp = noise(angle * 2.3 + p.seed * 5 + 20, away * 3.4 + p.seed) - 0.5;
        const main = rib(angle, p.ribs, warp * 0.9 + p.seed * 0.37);
        const minor = rib(angle, p.ribs * 2 + 3, warp * 2.4 + p.seed * 0.71);
        const grown = smooth(0.02, 0.34, away);
        const carved = (main.valley - 0.5) * p.carve * 2 * grown + (minor.valley - 0.5) * p.carve * 0.7 * smooth(0.25, 0.7, away);
        const far = away * (1 + carved) + (rough - 0.5) * 0.04 * smooth(0.1, 0.5, away);
        if (far >= 1) continue;
        let rel = Math.max(0, 1 - far) ** p.power;
        if (p.crater) rel = Math.min(rel, p.crater + (noise(angle * 3 + 9, p.seed) - 0.5) * 0.03);
        const h = rel * p.top;
        if (h <= best) continue;
        best = h;
        const line = p.snow + (main.valley - 0.45) * p.drip * 1.5 + (minor.valley - 0.5) * p.drip * 0.8 + (noise(angle * 11 + p.seed, away * 5) - 0.5) * p.drip * 0.7;
        level = rel < p.low ? (rel / p.low) * 0.98 : rel < line ? 1.02 + ((rel - p.low) / (line - p.low)) * 0.96 : 2.02 + (rel - line) / (1.001 - line);
        // Ogni costa ha un fianco verso il sole e uno in ombra: la luce si decide lì, non dalla pendenza.
        const turn = Math.sign(Math.sin(LIGHT_ANGLE - angle)) || 1;
        const crest = (1 - smooth(0.3, 0.72, main.valley)) * grown;
        const small = minor.side * 0.16 * smooth(0.24, 0.5, away);
        light = Math.cos(angle - LIGHT_ANGLE) * 0.5 + 0.12 + turn * (main.side * 0.46 * grown + small) + (turn * main.side < 0 ? -0.6 : 0.16) * crest;
        streak = noise(angle * 34 + p.seed * 9, away * 2.4 + 30) * 0.6 + noise(angle * 80, away * 5) * 0.4;
      }
      height[i] = best;
      zone[i] = level;
      data[i * 4] = half(best);
      data[i * 4 + 1] = half(light);
      data[i * 4 + 2] = half(streak);
      data[i * 4 + 3] = half(level);
    }
  }
  const map = new THREE.DataTexture(data, cols, rows, THREE.RGBAFormat, THREE.HalfFloatType);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const read = (field: Float32Array, x: number, z: number): number => {
    const c = clamp(Math.floor(((x - MAP.x) / MAP.w) * cols), 0, cols - 1);
    const r = clamp(Math.floor(((z - MAP.z) / MAP.d) * rows), 0, rows - 1);
    return field[r * cols + c]!;
  };
  return { map, heightAt: (x, z) => read(height, x, z), zoneAt: (x, z) => read(zone, x, z) };
}

/** Le celle di terra che la camera può vedere: indici di colonna e di fila, e quante celle piccole valgono per lato. */
function buildCells(land: Land): THREE.InstancedBufferGeometry {
  const cells: number[] = [];
  const reach = 5;
  const isNearLand = (i: number, j: number): boolean => {
    for (let b = -reach; b <= reach; b += 2.5) for (let a = -reach; a <= reach; a += 2.5) if (land.heightAt((i + a) * CELL, -(j + b) * CELL) > 0) return true;
    return false;
  };
  const first = -Math.floor((MAP.z + MAP.d - 0.6) / CELL / 4) * 4;
  const last = Math.floor(-SKY_Z / CELL / 4) * 4;
  for (let j = first; j < last; j++) {
    const z = -(j + 0.5) * CELL;
    const half = Math.ceil((0.612 * (EYE - z) + 1.1) / CELL / 4) * 4;
    for (let i = -half; i < half; i++) if (isNearLand(i + 0.5, j + 0.5)) cells.push(i + 0.5, j + 0.5, 1);
    if (j % 4 !== 0) continue;
    // Oltre i 16:9 bastano blocchi interi.
    const wide = Math.min(Math.floor(-MAP.x / CELL / 4) * 4, Math.ceil((0.92 * (EYE - z)) / CELL / 4) * 4);
    for (let i = half; i < wide; i += 4) cells.push(i + 2, j + 2, 4, -i - 2, j + 2, 4);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  // Tre facce bastano: sopra, davanti, e il fianco verso il centro.
  const at: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const face = (corners: readonly (readonly [number, number, number])[], n: readonly [number, number, number]): void => {
    const o = at.length / 3;
    for (const p of corners) {
      at.push(...p);
      normal.push(...n);
    }
    index.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  face([[-0.5, 1, 0.5], [0.5, 1, 0.5], [0.5, 1, -0.5], [-0.5, 1, -0.5]], [0, 1, 0]);
  face([[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5]], [0, 0, 1]);
  face([[0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, -0.5], [0.5, 1, 0.5]], [1, 0, 0]);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(cells), 3));
  geometry.instanceCount = cells.length / 3;
  return geometry;
}

/** Un abete vero e lo stesso abete a cubi, alti 1 e con la base a terra. */
function pineShapes(): { fine: THREE.BufferGeometry; rough: THREE.BufferGeometry } {
  const tier = (radius: number, height: number, y: number): THREE.BufferGeometry => new THREE.ConeGeometry(radius, height, 7, 1, true).translate(0, y + height / 2, 0);
  const cube = (side: number, height: number, y: number): THREE.BufferGeometry => new THREE.BoxGeometry(side, height, side).translate(0, y + height / 2, 0);
  const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    for (const part of parts) part.deleteAttribute('uv');
    const merged = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();
    return merged;
  };
  return {
    fine: merge([new THREE.CylinderGeometry(0.045, 0.06, 0.2, 5, 1, true).translate(0, 0.1, 0), tier(0.33, 0.46, 0.14), tier(0.25, 0.4, 0.38), tier(0.16, 0.36, 0.64)]),
    rough: merge([cube(0.14, 0.16, 0), cube(0.56, 0.3, 0.16), cube(0.36, 0.28, 0.46), cube(0.18, 0.22, 0.74)]),
  };
}

interface Tree {
  x: number;
  y: number;
  z: number;
  height: number;
  /** Sta dietro l'elenco o i pulsanti: si vede solo dove la veduta è dipinta. */
  isShy: boolean;
}

/** Boschi sui prati: fitti ai piedi del vulcano, pochi e grandi sulle rive vicine. */
function plantTrees(land: Land, count: number): Tree[] {
  const rnd = random(77);
  const trees: Tree[] = [];
  for (let tries = 0; tries < 9000 && trees.length < count; tries++) {
    const z = rnd() < 0.62 ? rnd(-9.4, -6.6) : rnd(-6.6, 1.4);
    const half = 0.6 * (EYE - z);
    const x = rnd(-half, half);
    const zone = land.zoneAt(x, z);
    if (zone < 0.14 || zone > 0.97) continue;
    const isFar = z < -6.6;
    const near = clamp((z + 6.6) / 7, 0, 1);
    const at = { x: x / (0.6886 * (EYE - z)), y: -(land.heightAt(x, z) + WATER) / (0.6886 * (EYE - z)) };
    const isShy = !isFar && ((at.x < -0.48 && at.y > 0.04) || (at.x > 0.42 && at.y > 0.24));
    if (isShy && rnd() < 0.55) continue;
    const height = isFar ? rnd(0.3, 0.52) : rnd(0.42, 0.62) + near * 0.34;
    if (trees.some((t) => Math.hypot(t.x - x, (t.z - z) * 0.8) < (isFar ? 0.2 : 0.4 + near * 0.25))) continue;
    trees.push({ x, y: land.heightAt(x, z), z, height, isShy });
  }
  return trees;
}

// ------------------------------------------------------------------ set

export function create({ kit, materials, rig, emit, reducedMotion }: SetContext): HubSet {
  const u = materials.uniforms;
  const c = (slot: SlotName, tone = 0): Vec3Node => kit.tone(slot, tone);
  const grain = (x: unknown, y: unknown): Vec4Node => kit.grain(v2(x, y));
  /** L'orologio di onde, nuvole, vele e gabbiani. Con reducedMotion resta su un fotogramma scelto. */
  const clock = reducedMotion ? num(float(5.2)) : kit.time;

  // ---------------------------------------------------------------- lente
  /** Bordo sinistro e destro della lente, nelle coordinate del taglio: altezze di schermo dal centro. */
  const lens = uniform(new THREE.Vector2(REST.left, REST.right));
  /** Quanto i blocchi sono più grandi di quelli a riposo: segue il selettore. */
  const pixel = uniform(1);
  /** Il campionamento trema: il reticolo si sposta di una frazione di blocco, come i punti del fotogramma piccolo. */
  const jitter = uniform(new THREE.Vector2());
  /** Quanto è scorsa la scena, verso destra. */
  const drift = uniform(0);
  /** Secondi dall'ingresso: i blocchi salgono dal fondo. */
  const since = uniform(reducedMotion ? 99 : 0);

  /** Dove cade un punto del mondo di traverso al taglio, in altezze di schermo dal centro. */
  const cutAlong = (at: Vec3Node): FloatNode => {
    const v = cameraViewMatrix.mul(vec4(at, 1)) as unknown as Vec4Node;
    const flat = v.xy.div(v.z.negate().max(0.1)).div(u.tanHalfFov).mul(0.5);
    return num(flat.x.sub(flat.y.mul(CUT_TAN)));
  };

  /** Quanto un punto del mondo è fuori dalla lente: negativo dentro. */
  const beyond = (at: Vec3Node): FloatNode => {
    const along = cutAlong(at).toVar();
    return num(lens.x.sub(along).max(along.sub(lens.y)));
  };

  /**
   * Divide lo spazio come un albero: si parte dal blocco grande e lo si spezza in quattro finché la lente è abbastanza vicina.
   * Tutti i punti di un blocco danno la stessa risposta, quindi il blocco resta intero.
   */
  const divide = (
    from: Vec2Node,
    whole: FloatNode | number,
    toWorld: (center: Vec2Node) => Vec3Node,
    least: FloatNode | number = 0,
    measure = beyond,
  ): { center: Vec2Node; size: FloatNode; away: FloatNode } => {
    const size = float(whole as number).toVar();
    // Il terreno ha celle vere, che non si possono tagliare: trema dopo, tutto insieme.
    // Tremano i bordi dei blocchi, non il punto in cui si legge il colore: se no una nuvola intera si accende e si spegne.
    const shake = measure === beyond ? jitter.mul(whole as number) : vec2(0);
    const at = from.add(shake).toVar();
    const center = floor(at.div(size)).add(0.5).mul(size).toVar() as unknown as Vec2Node & { assign: (value: unknown) => void };
    const away = measure(toWorld(center)).toVar();
    for (const limit of [0.2, 0.065]) {
      const seed = floor(at.x.div(size)).mul(17).add(floor(at.y.div(size)).mul(131)).add(40000);
      const ragged = hash(seed).sub(0.5).mul(limit * 0.5);
      const split = step(away.add(ragged), limit).mul(step(float(least as number).sub(0.01), size.mul(0.5)));
      size.assign(mix(size, size.mul(0.5), split));
      center.assign(floor(at.div(size)).add(0.5).mul(size));
      away.assign(mix(away, measure(toWorld(center)), split));
    }
    return { center, size: num(size), away: num(away) };
  };

  /** Un colpo che corre sul terreno: x e z di dove parte, da quanti secondi, con che forza. */
  const impact = uniform(new THREE.Vector4(0, 0, 9, 0));
  /** L'onda su un monte toccato: da dove parte, fin dove ha sgranato i blocchi e fin dove li ha ricomposti. Sotto zero dorme. */
  const waves = RANGES.map((range) => ({ ...range, start: uniform(new THREE.Vector3()), reach: uniform(new THREE.Vector2(-9, -9)) }));

  /** La lente vista dal terreno: conta anche l'onda che sta ricostruendo un monte. */
  const beyondLand = (at: Vec3Node): FloatNode => {
    const away = beyond(at).toVar();
    const x = at.x.sub(drift);
    const isFar = step(at.z, SHORE_Z);
    for (const { from, to, start, reach } of waves) {
      const isMine = step(from, x).mul(step(x, to)).mul(step(-5, reach.y)).mul(isFar);
      const d = length(at.sub(start));
      const waved = mix(away, 1, step(d, reach.x)).min(d.sub(reach.y).mul(0.1));
      away.assign(mix(away, waved, isMine));
    }
    return num(away);
  };

  /** Di quanto salta un punto del terreno al passaggio di un colpo o di un'onda. */
  const hop = (at: Vec3Node): FloatNode => {
    const near = (d: unknown, width: number): FloatNode => num(float(1).sub(smoothstep(0, width, num(d).abs())));
    const ring = length(at.xz.sub(impact.xy)).sub(impact.z.mul(12));
    let height = near(ring, 1.3).mul(impact.w);
    const x = at.x.sub(drift);
    for (const { from, to, start, reach } of waves) {
      const d = length(at.sub(start));
      height = height.add(near(d.sub(reach.x), 0.9).mul(0.5).add(near(d.sub(reach.y), 0.8).mul(0.42)).mul(step(from, x)).mul(step(x, to)).mul(step(at.z, SHORE_Z)));
    }
    return num(height);
  };

  /** Il filo di luce sul fronte, uguale su tutto ciò che attraversa. */
  const seam = (color: Vec3Node, at: Vec3Node): Vec3Node => {
    const away = beyond(at).toVar();
    const line = step(away.abs(), 0.0024).max(step(away.sub(0.0105).abs(), 0.0011));
    return paintOver(color, c('chalk'), line.mul(0.92));
  };

  // ---------------------------------------------------------------- cielo
  /** Nuvole piatte da stampa: gruppi di barre arrotondate. Coordinate del cielo, 1 = metà altezza dello schermo. */
  const CLOUDS: readonly (readonly [x: number, y: number, w: number, r: number])[] = [
    [-0.36, 0.9, 0.2, 0.034], [-0.22, 0.84, 0.16, 0.028], [-0.5, 0.835, 0.1, 0.022],
    [-1.36, 0.42, 0.34, 0.05], [-1.1, 0.33, 0.24, 0.04], [-1.62, 0.32, 0.18, 0.034],
    [0.86, 0.2, 0.3, 0.05], [1.14, 0.12, 0.3, 0.044], [0.62, 0.105, 0.16, 0.032],
    [1.62, 0.8, 0.22, 0.04], [1.46, 0.725, 0.14, 0.03],
    [-1.5, 0.92, 0.14, 0.026], [-0.66, 0.1, 0.3, 0.042], [-0.5, 0.02, 0.2, 0.034],
  ];
  /** Dov'è il sole nel cielo, e il lato dei suoi blocchi quando si sgrana (0 = segue la lente). */
  const sunAt = uniform(new THREE.Vector2(SUN.x, SUN.y));
  const sunGrain = uniform(0);
  /** Distanza dal centro del sole di un punto già passato dalla lente. I blocchi del sole hanno il loro reticolo, centrato su di lui. */
  const fromSun = (seen: Vec2Node, at: Vec2Node): FloatNode => {
    const side = sunGrain.max(0.001);
    const own = floor(at.sub(sunAt).div(side)).add(0.5).mul(side);
    return num(length(mix(seen.sub(sunAt), own, step(0.002, sunGrain))));
  };
  const sky = new THREE.MeshBasicNodeMaterial();
  sky.name = 'set-cielo-fsr4';
  const skyWhole = 0.108;
  const skyParts = Fn(() => {
    const at = positionLocal.xy.div(SKY_HALF).toVar() as unknown as Vec2Node;
    const cell = divide(at, pixel.mul(skyWhole) as unknown as FloatNode, (p) => v3(p.x.mul(SKY_HALF), p.y.mul(SKY_HALF), SKY_Z));
    const isSharp = step(cell.away, 0).toVar();
    const q = mix(cell.center, at, isSharp).toVar();
    const broad = grain(at.x.mul(0.16), at.y.mul(0.22)).toVar();
    const stroke = grain(at.x.mul(0.42), at.y.mul(0.6)).toVar();
    const h = q.y.add(stroke.g.sub(0.5).mul(0.09).mul(isSharp)).add(broad.g.sub(0.5).mul(0.1).mul(isSharp)).toVar();
    let color = c('glow', 0.42);
    const band = (from: number, slot: SlotName, tone: number): void => {
      color = paintOver(color, c(slot, tone), smoothstep(from, from + 0.05, h));
    };
    band(-0.02, 'glow', 0.2);
    band(0.16, 'glow', 0.02);
    band(0.34, 'accent', 0.06);
    band(0.56, 'accent', -0.06);
    band(0.78, 'accent', -0.2);
    band(0.98, 'accent', -0.34);
    const toSun = fromSun(q as unknown as Vec2Node, at).toVar();
    color = paintOver(color, c('tint1', 0.12), step(toSun, SUN.r * 1.9).mul(0.3));
    color = paintOver(color, c('tint1', 0.06), step(toSun, SUN.r * 1.42).mul(0.5));
    const isSun = step(toSun, SUN.r).toVar();
    color = paintOver(color, paintOver(c('secondary'), c('secondary', 0.07), step(sunAt.y.add(0.08), q.y.add(stroke.g.sub(0.5).mul(0.2).mul(isSharp)))), isSun);
    // Le nuvole: il bordo alto prende luce, sotto resta il blu.
    const cloud = float(9).toVar();
    const lift = float(0).toVar();
    for (const [x, y, w, r] of CLOUDS) {
      const sway = clock.mul(0.004 + r * 0.06);
      const px = fract(q.x.sub(x).sub(sway).add(2.6).div(5.2)).mul(5.2).sub(2.6);
      const d = length(vec2(px.abs().sub(w).max(0), q.y.sub(y))).sub(r);
      lift.assign(mix(lift, q.y.sub(y).div(r), step(d, cloud)));
      cloud.assign(cloud.min(d));
    }
    const isCloud = step(cloud, 0).toVar();
    const puff = paintOver(c('glow', 0.5), c('cream', 0.3), step(0.05, lift.add(stroke.g.sub(0.5).mul(0.5).mul(isSharp))));
    color = paintOver(color, puff, isCloud);
    const washed = color.mul(broad.r.sub(0.5).mul(0.14).add(stroke.g.sub(0.5).mul(0.12)).add(1)) as unknown as Vec3Node;
    return vec4(seam(washed, positionWorld as unknown as Vec3Node), isSun.mul(3).add(isCloud.mul(5)).add(199));
  })().toVar() as unknown as Vec4Node;
  sky.colorNode = vec4(skyParts.rgb, 1);
  sky.mrtNode = materials.layer('set', num(skyParts.a));
  kit.owns(sky);
  const skyMesh = new THREE.Mesh(new THREE.PlaneGeometry(90, 50), sky);
  skyMesh.name = 'cielo';
  skyMesh.position.z = SKY_Z;
  skyMesh.frustumCulled = false;
  kit.root.add(skyMesh);

  // ---------------------------------------------------------------- terreno
  const land = buildLand();
  const landAt = (at: Vec2Node): Vec4Node => texture(land.map, v2(at.x.sub(MAP.x).div(MAP.w), at.y.sub(MAP.z).div(MAP.d)), float(0)) as unknown as Vec4Node;
  /** Da indici di cella a coordinate del terreno: x a destra, z verso chi guarda. */
  const toLand = (i: Vec2Node): Vec2Node => v2(i.x.mul(CELL), i.y.mul(-CELL));
  const blockCells = num(pixel.mul(BLOCK));

  /** Quanto un pezzo di terra è già al suo posto: salgono a ondate, dal centro verso i lati e il fondo. */
  const popup = (x: unknown, z: unknown): FloatNode => {
    const wait = num(x).abs().mul(0.017).add(float(3).sub(num(z)).mul(0.012));
    const t = since.sub(wait).max(0);
    return num(float(1).sub(exp(t.mul(-8)).mul(cos(t.mul(12)))));
  };

  const ground = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  ground.name = 'set-terreno-fsr4';
  const cellAt = attribute<'vec3'>('aCell', 'vec3');
  const vSample = varying(vec2(0), 'vLandAt') as unknown as Vec2Node;
  /** Nitido o a blocchi, lato del blocco in celle, cima del blocco, quanto sotto comincia il vicino. */
  const vBlock = varying(vec4(0), 'vLandBlock') as unknown as Vec4Node;
  /** Verso il blocco vicino, in unità mondo: serve a colorare i muri con la terra che nascondono. */
  const vToward = varying(vec2(0), 'vLandToward') as unknown as Vec2Node;
  const vFace = varying(vec3(0), 'vLandFace') as unknown as Vec3Node;
  ground.positionNode = Fn(() => {
    const index = cellAt.xy as unknown as Vec2Node;
    const span = num(cellAt.z);
    const { center, size, away } = divide(
      index,
      blockCells,
      (i) => {
        const p = toLand(i);
        return v3(p.x.add(drift), landAt(p).x.max(0).add(WATER), p.y);
      },
      span.max(step(index.y, -NEAR_Z / CELL).mul(2)),
      beyondLand,
    );
    const isSharp = step(away, 0).mul(step(span, 1.5)).toVar();
    const melt = float(1).sub(smoothstep(-0.014, 0, away)).mul(isSharp).toVar();
    const middle = toLand(center).toVar() as unknown as Vec2Node;
    const face = attribute<'vec3'>('normal', 'vec3');
    const isSide = step(0.5, face.x).toVar();
    const isFront = step(0.5, face.z).toVar();
    const isWall = isSide.add(isFront).toVar();
    const inward = step(0, middle.x.add(drift)).mul(-2).add(1).toVar();
    const corner = index.add(vec2(mix(positionGeometry.x, inward.mul(0.5), isSide), positionGeometry.z.negate()).mul(span)).toVar();
    const place = toLand(corner as unknown as Vec2Node).toVar() as unknown as Vec2Node;
    const slab = size.mul(CELL * 0.5).toVar();
    const stack = (h: FloatNode): FloatNode => mix(-0.4, floor(h.div(slab).add(0.5)).max(0.4).mul(slab), step(0.001, h)) as unknown as FloatNode;
    const blockTop = stack(num(landAt(middle).x)).toVar();
    // Il muro tra due celle dello stesso blocco non serve: si chiude su se stesso.
    const next = vec2(inward.mul(isSide), isFront.negate()).toVar();
    const jump = floor(index.add(next.mul(span)).div(size)).sub(floor(index.div(size))).toVar();
    const isInner = isWall.mul(mix(step(jump.x.abs().add(jump.y.abs()), 0.5), step(away, -0.02), isSharp)).toVar();
    const toward = next.mul(vec2(1, -1)).mul(size.mul(CELL)).toVar();
    const nextTop = stack(num(landAt(middle.add(toward) as unknown as Vec2Node).x));
    const top = mix(blockTop, landAt(place).x.sub(isWall.mul(0.03)), melt).toVar();
    const base = mix(float(-1), top, isInner);
    vSample.assign(mix(middle, place, isSharp));
    vBlock.assign(vec4(isSharp, size, blockTop, blockTop.sub(nextTop).max(0.001)));
    vToward.assign(toward.mul(isWall));
    vFace.assign(vec3(isSide.mul(inward), isWall.oneMinus(), isFront));
    const spot = mix(vec3(middle.x.add(drift), blockTop.add(WATER), middle.y), vec3(place.x.add(drift), top.add(WATER), place.y), isSharp).toVar() as unknown as Vec3Node;
    const lifted = hop(spot).sub(float(1).sub(popup(spot.x, spot.z)).mul(4.6));
    const shake = jitter.mul(isSharp.oneMinus()).mul(blockCells).mul(CELL);
    return v3(place.x.add(drift).sub(shake.x), mix(base, top, positionGeometry.y).add(WATER).add(lifted).sub(shake.y), place.y);
  })() as unknown as Vec3Node;

  /** Le tre luci di una materia, scelte da una luce già calcolata. */
  const lightUp = (light: FloatNode, lit: Vec3Node, mid: Vec3Node, shade: Vec3Node): Vec3Node =>
    mix(mix(shade, mid, smoothstep(-0.2, -0.14, light)), lit, smoothstep(0.4, 0.46, light)) as unknown as Vec3Node;

  /** Il colore di un punto del terreno, uguale per blocchi e pennello. */
  const landColor = (data: Vec4Node, light: FloatNode): Vec3Node => {
    const zone = data.w;
    // In ombra la roccia è blu scura; diventa viola solo dove il sole non arriva mai.
    const dark = paintOver(paintOver(c('accent', -0.4), c('tint1', -0.34), 0.62), c('accent', -0.54), smoothstep(-0.94, -0.88, light));
    const rock = lightUp(light, c('accent', 0.1), c('accent', -0.22), dark);
    const snow = lightUp(light, c('chalk', 0.2), paintOver(c('glow', 0.5), c('accent'), 0.16), paintOver(c('accent', 0.02), c('tint1', 0.2), 0.4));
    const grass = paintOver(c('tint3', -0.26), c('accent', -0.1), 0.22);
    const meadow = lightUp(light, paintOver(c('tint3', 0.04), c('tint2'), 0.16), grass, paintOver(c('tint3', -0.6), c('accent', -0.6), 0.5));
    return paintOver(paintOver(meadow, rock, step(1, zone)), snow, step(2, zone));
  };

  const vLayer = num(floor(vBlock.z.sub(positionWorld.y.sub(WATER)).div(vBlock.y.mul(CELL)).add(0.001)).max(0).mul(step(0.5, vFace.y).oneMinus()));
  ground.colorNode = Fn(() => {
    const isSharp = step(0.5, vBlock.x).toVar();
    const isTop = step(0.5, vFace.y).toVar();
    const isSide = step(0.5, vFace.x.abs()).toVar();
    // Il cubo n-esimo di un muro prende il colore della terra a metà strada verso il vicino.
    const down = vLayer.add(0.5).mul(vBlock.y).mul(CELL).div(vBlock.w).clamp(0, 1);
    const data = landAt(mix(vSample.add(vToward.mul(down)), vSample, isSharp.max(isTop)) as unknown as Vec2Node).toVar() as unknown as Vec4Node;
    const wide = grain(positionWorld.x.mul(0.11), positionWorld.y.mul(0.15).add(positionWorld.z.mul(0.1))).toVar();
    const fine = grain(positionWorld.x.mul(0.36), positionWorld.y.mul(0.5).add(positionWorld.z.mul(0.3))).toVar();
    const light = data.y.add(data.z.sub(0.5).mul(0.3).mul(isSharp)).add(wide.g.sub(0.5).mul(0.12).mul(isSharp)).toVar();
    const color = landColor(data, num(light)).toVar();
    const lifted = mix(color, vec3(1), 0.16);
    const faces = mix(mix(color.mul(0.94), lifted, isTop), paintOver(color.mul(0.56) as unknown as Vec3Node, c('tint1', -0.5), 0.2), isSide);
    const solid = mix(faces, color, isSharp);
    const dry = smoothstep(0.62, 0.9, data.z).mul(smoothstep(0.3, 0.5, light)).mul(isSharp).mul(0.2);
    const washed = mix(solid, vec3(1), dry).mul(wide.r.sub(0.5).mul(0.18).add(fine.g.sub(0.5).mul(0.16)).add(1));
    return vec4(seam(materials.inAir(washed as unknown as Vec3Node, num(wide.r)), positionWorld as unknown as Vec3Node), 1);
  })() as unknown as Vec4Node;
  ground.normalNode = Fn(() => normalize(cameraViewMatrix.mul(vec4(mix(normalize(vFace), vec3(0, 0.6, 0.8), step(0.5, vBlock.x)), 0)).xyz))() as unknown as Vec3Node;
  const blockId = floor(vSample.x.div(CELL).mul(2).add(400.5)).mul(7).add(floor(vSample.y.div(CELL).mul(2).add(400.5)).mul(13)).add(vLayer.mul(29));
  // Sulle rive i blocchi alla stessa quota fanno un gradone solo.
  const terraceId = floor(vBlock.z.div(vBlock.y.mul(CELL * 0.5)).add(0.5)).mul(5).add(vLayer.mul(29)).add(700);
  const zoneId = step(1, landAt(vSample).w).add(step(2, landAt(vSample).w)).add(230);
  ground.mrtNode = materials.layer('set', num(mix(mix(blockId, terraceId, step(NEAR_Z, vSample.y)), zoneId, step(0.5, vBlock.x))));
  kit.owns(ground);
  const cells = buildCells(land);
  const landMesh = new THREE.Mesh(cells, ground);
  landMesh.name = 'terreno';
  landMesh.frustumCulled = false;
  landMesh.count = cells.instanceCount;
  kit.root.add(landMesh);

  // ---------------------------------------------------------------- alberi
  const trees = plantTrees(land, 130);
  const treeSpots = new THREE.InstancedBufferAttribute(new Float32Array(trees.flatMap((t) => [t.x, t.y, t.z, t.isShy ? -t.height : t.height])), 4);
  const treeAt = attribute<'vec4'>('aTree', 'vec4');
  /** Ogni albero esiste due volte, a cubi e vero: passando il fronte uno si chiude mentre l'altro si apre. */
  const forest = (shape: THREE.BufferGeometry, isRough: boolean): void => {
    // Uno su cinque prende il verde acceso, uno su otto il viola del cielo: un bosco tutto uguale è una macchia.
    const sort = varying(hash(floor(treeAt.x.mul(37)).add(floor(treeAt.z.mul(53)).mul(7)).add(40000)), isRough ? 'vRoughSort' : 'vFineSort') as unknown as FloatNode;
    const blend = (base: Vec3Node, bright: Vec3Node, violet: Vec3Node): Vec3Node => paintOver(paintOver(base, bright, step(0.8, sort)), violet, step(sort, 0.13));
    const lit = blend(paintOver(c('tint3', -0.12), c('tint2', -0.1), 0.2), c('tint2', -0.06), paintOver(c('tint1', 0.16), c('glow', 0.2), 0.25));
    const mid = blend(paintOver(c('tint3', -0.5), c('accent', -0.36), 0.36), paintOver(c('tint2', -0.42), c('accent', -0.3), 0.22), c('tint1', -0.24));
    const shade = paintOver(paintOver(c('tint3', -0.8), c('accent', -0.72), 0.66), c('tint1', -0.62), step(sort, 0.13));
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = `set-alberi-fsr4-${isRough ? 'cubi' : 'veri'}`;
    material.colorNode = materials.painted(lit, mid, shade);
    material.positionNode = Fn(() => {
      const foot = vec3(treeAt.x.add(drift), treeAt.y.add(WATER - 0.03), treeAt.z).toVar();
      const tall = treeAt.w.abs().toVar();
      const middle = foot.add(vec3(0, tall.mul(0.5), 0)) as unknown as Vec3Node;
      const away = beyondLand(middle);
      const along = cutAlong(middle).toVar();
      const isPainted = smoothstep(u.cut.x.sub(0.04), u.cut.x.add(0.03), along).mul(float(1).sub(smoothstep(u.cut.y.sub(0.03), u.cut.y.add(0.04), along))).max(u.cut.w);
      const open = (isRough ? smoothstep(0, 0.03, away) : float(1).sub(smoothstep(-0.03, 0, away))).mul(mix(isPainted, 1, step(0, treeAt.w))).toVar();
      const grown = open.mul(float(1).sub(open).mul(1.4).add(1));
      const lean = clock.mul(1.6).add(treeAt.x.mul(1.7)).sin().mul(isRough ? 0 : 0.035).mul(positionGeometry.y);
      const lifted = hop(foot as unknown as Vec3Node).mul(1.3).sub(float(1).sub(popup(foot.x, foot.z)).mul(4.6));
      return positionGeometry.add(vec3(lean, 0, 0)).mul(tall).mul(grown).add(foot).add(vec3(0, lifted, 0));
    })() as unknown as Vec3Node;
    material.mrtNode = materials.layer('set', num(varying(floor(treeAt.x.mul(37)).add(floor(treeAt.z.mul(53))).add(900), isRough ? 'vRoughTree' : 'vFineTree')));
    kit.owns(material);
    const geometry = new THREE.InstancedBufferGeometry().copy(shape as unknown as THREE.InstancedBufferGeometry);
    shape.dispose();
    geometry.setAttribute('aTree', treeSpots);
    geometry.instanceCount = trees.length;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = isRough ? 'abeti a cubi' : 'abeti';
    mesh.count = trees.length;
    mesh.frustumCulled = false;
    kit.root.add(mesh);
  };
  const pines = pineShapes();
  forest(pines.fine, false);
  forest(pines.rough, true);

  // ---------------------------------------------------------------- lago
  const BOAT_Z = -2.6;
  const boatAt = uniform(-2.75);
  /** Il gabbiano grasso in cima all'albero: di quanto è saltato e quanto sbatte le ali. */
  const perch = uniform(0);
  const flutter = uniform(0);
  /** Il gabbiano sull'albero, con le zampe sullo zero: colore e segno. */
  const perched = (b: Vec2Node, grow: FloatNode): Vec4Node => {
    const isBody = step(length(vec2(b.x.add(0.015).div(0.14), b.y.sub(0.105).div(0.086))), grow.mul(4).add(1));
    const isTail = step(b.y.sub(0.12).abs(), b.x.add(0.08).negate().mul(0.42)).mul(step(-0.215, b.x));
    const isHead = step(length(vec2(b.x.sub(0.095), b.y.sub(0.205))), grow.add(0.062));
    const isBeak = step(b.y.sub(0.195).abs(), float(0.25).sub(b.x).mul(0.36)).mul(step(0.14, b.x));
    const isEye = step(length(vec2(b.x.sub(0.108), b.y.sub(0.218))), 0.014);
    const isLeg = step(b.x.abs().sub(0.03).abs(), 0.009).mul(step(-0.01, b.y)).mul(step(b.y, 0.05));
    const folded = step(length(vec2(b.x.add(0.05).div(0.1), b.y.sub(0.115).div(0.05))), 1).mul(step(flutter, 0.12));
    // Ala alzata: una pinna che batte, con la punta nera.
    const long = clock.mul(17).sin().mul(0.4).add(0.6).mul(flutter).mul(0.3).add(0.001).toVar();
    const up = b.y.sub(0.13).div(long).toVar();
    const isWing = step(b.x.add(0.03).add(up.mul(long).mul(0.42)).abs(), float(1).sub(up).mul(0.075).add(0.012)).mul(step(0, up)).mul(step(up, 1)).mul(step(0.12, flutter));
    let color = paintOver(c('chalk', 0.3), c('glow', 0.36), folded.max(isWing.mul(0.5)));
    color = paintOver(color, c('accent', -0.86), isWing.mul(step(0.66, up)).max(isLeg).max(isEye).max(isTail.mul(step(b.x, -0.165))));
    color = paintOver(color, c('secondary', 0.16), isBeak);
    return vec4(color, isBody.max(isTail).max(isHead).mul(11).max(isLeg.mul(9)).max(folded.mul(13)).max(isWing.mul(15)).max(isBeak.mul(17))) as unknown as Vec4Node;
  };
  /** Lo stesso gabbiano fuori dalla lente: sei quadretti per quattro, messi a mano come in un vecchio gioco. */
  const pixelBird = (b: Vec2Node, side: FloatNode): Vec4Node => {
    const i = floor(b.x.div(side).add(2.5)).toVar();
    const j = floor(b.y.div(side)).toVar();
    const row = (y: number, from: number, to = from): FloatNode => num(step(j.sub(y).abs(), 0.5).mul(step(from - 0.5, i)).mul(step(i, to + 0.5)));
    const isUp = step(0.12, flutter);
    const tip = row(3, 1).mul(isUp).mul(step(0, clock.mul(17).sin()));
    const isBird = row(0, 1, 3).max(row(1, 0, 4)).max(row(2, 3, 4)).max(row(3, 3, 4)).max(row(2, 1).mul(isUp)).max(tip);
    let color = paintOver(c('chalk', 0.3), c('glow', 0.36), row(1, 2).max(row(2, 1)));
    color = paintOver(color, c('accent', -0.86), row(1, 0).max(row(2, 4)).max(tip));
    color = paintOver(color, c('secondary', 0.16), row(2, 5));
    return vec4(color, isBird.mul(11).max(row(2, 5).mul(17))) as unknown as Vec4Node;
  };
  /** La barca vista di lato, alta 1 e con lo zero sul pelo dell'acqua: colore e segno, 0 dove non c'è. */
  const boatShape = (p: Vec2Node, grow: FloatNode, base = num(grow.mul(2.2))): Vec4Node => {
    const hull = p.x.sub(0.02).abs().sub(p.y.mul(0.55).add(0.3));
    const isHull = step(hull, grow).mul(step(p.y, grow.add(0.17))).mul(step(-0.12, p.y));
    // A blocchi la prima fila è dello scafo: le vele partono dalla seconda, se no la barca perde la base (nel riflesso non serve).
    const isAbove = step(base, p.y);
    const rise = p.y.sub(0.24).div(0.76);
    const leech = float(1).sub(rise).mul(0.4).add(rise.mul(float(1).sub(rise)).mul(0.24)).add(0.05);
    const inMain = step(0.03, p.x.add(grow)).mul(step(p.x, leech.add(grow))).mul(step(0.24, p.y.add(grow))).mul(step(p.y, grow.add(1))).mul(isAbove);
    const jib = p.y.sub(0.22).div(0.6);
    const luff = float(1).sub(jib).mul(-0.33).sub(0.03).sub(grow);
    const inJib = step(p.x, grow.sub(0.02)).mul(step(luff, p.x)).mul(step(0.22, p.y.add(grow))).mul(step(p.y, grow.add(0.82))).mul(isAbove);
    const isMast = step(p.x.sub(0.005).abs(), 0.014).mul(step(0.1, p.y)).mul(step(p.y, 1.03));
    // A blocchi grossi lo scafo è una fila sola, con il centro proprio sul bordo della fascia: resta scuro, se no lampeggia.
    let color = paintOver(c('accent', -0.86), c('chalk'), step(0.115, p.y).mul(step(grow, 0.07)));
    color = paintOver(color, paintOver(c('cream', 0.25), c('glow', 0.35), step(p.x, 0.12).mul(step(grow, 0.001))), inMain);
    color = paintOver(color, paintOver(c('secondary'), c('chalk'), step(fract(p.y.mul(4.2)), 0.42).mul(step(grow, 0.001))), inJib);
    color = paintOver(color, c('accent', -0.86), isMast.mul(isHull.oneMinus()));
    return vec4(color, isHull.mul(3).max(inMain.mul(5)).max(inJib.mul(7)).max(isMast.mul(9))) as unknown as Vec4Node;
  };
  /** Il profilo di un monte visto di fronte: altezza sull'acqua. */
  const skyline = (x: FloatNode, p: Peak): FloatNode =>
    num(float(1).sub(x.sub(p.x).abs().div(p.rx)).max(0.0001).pow(p.power).min(p.crater ?? 1).mul(p.top));

  const lake = new THREE.MeshBasicNodeMaterial();
  lake.name = 'set-lago-fsr4';
  const lakeParts = Fn(() => {
    const at = v2(positionWorld.x.sub(drift).div(CELL), positionWorld.z.div(-CELL));
    const tile = divide(at, blockCells, (i) => v3(i.x.mul(CELL).add(drift), WATER, i.y.mul(-CELL)), 0.9);
    const isSharp = step(tile.away, 0).toVar();
    const p = mix(vec3(tile.center.x.mul(CELL).add(drift), WATER, tile.center.y.mul(-CELL)), positionWorld, isSharp).toVar();
    // Onde: file orizzontali che si spostano di lato, più larghe vicino a chi guarda.
    const far = p.z.sub(EYE).negate().toVar();
    const ripple = grain(p.x.mul(0.05).add(clock.mul(0.012)), float(7).div(far).mul(1.7).add(clock.mul(0.006))).toVar();
    const shiver = ripple.g.sub(0.5).mul(isSharp).toVar();
    const ray = p.sub(cameraPosition).toVar();
    const mirror = (z: number): { x: FloatNode; y: FloatNode } => {
      const s = float(z).sub(p.z).div(ray.z).max(0);
      return { x: num(p.x.add(ray.x.mul(s)).add(shiver.mul(0.9))), y: num(ray.y.negate().mul(s).add(shiver.mul(0.5))) };
    };
    const far0 = mirror(SKY_Z);
    const up = far0.y.add(WATER).div(SKY_HALF);
    let color = paintOver(c('glow', 0.1), c('accent', 0.02), smoothstep(-0.1, 0.1, up));
    color = paintOver(color, c('accent', -0.16), smoothstep(0.36, 0.42, up));
    color = paintOver(color, c('accent', -0.3), smoothstep(0.8, 0.9, up));
    const toSun = length(vec2(far0.x.div(SKY_HALF).sub(sunAt.x), up.sub(sunAt.y).mul(0.8)));
    color = paintOver(color, c('tint1', 0.04), step(toSun, SUN.r * 1.42).mul(0.45));
    color = paintOver(color, c('secondary'), step(toSun, SUN.r).mul(0.9));
    for (const peak of [PEAKS[2]!, PEAKS[3]!, PEAKS[0]!, PEAKS[1]!, PEAKS[4]!]) {
      const m = mirror(peak.z);
      const h = skyline(num(m.x.sub(drift)), peak);
      const isSnow = step(peak.top * (peak.snow + 0.06), m.y);
      const isLeft = step(m.x.sub(drift), peak.x);
      const rock = paintOver(c('accent', -0.52), c('accent', -0.3), isLeft);
      color = paintOver(color, paintOver(rock, paintOver(c('accent', 0.1), c('glow', 0.55), isLeft), isSnow), step(m.y, h).mul(0.92));
    }
    const b = mirror(BRIDGE.z);
    const bx = b.x.sub(drift).abs();
    const isBridge = step(b.y.sub(BRIDGE.deck - WATER).abs(), 0.12).max(step(bx.sub(BRIDGE.tower).abs(), 0.27).mul(step(b.y, BRIDGE.top - WATER)));
    color = paintOver(color, c('accent', -0.72), isBridge.mul(0.85));
    const sail = mirror(BOAT_Z);
    const blur = num(tile.size.mul(CELL * 0.3).mul(isSharp.oneMinus()));
    const sailed = boatShape(v2(sail.x.sub(boatAt), sail.y.sub(0.04)), blur, num(float(-1))).toVar();
    color = paintOver(color, sailed.rgb as unknown as Vec3Node, step(0.5, sailed.a).mul(step(p.z, BOAT_Z + 1.4)).mul(step(BOAT_Z, p.z)).mul(0.62));
    // Colpi di pennello chiari dove l'onda prende il cielo.
    const glint = smoothstep(0.74, 0.8, ripple.g).mul(isSharp).mul(0.5);
    color = paintOver(color, c('glow', 0.45), glint);
    const tint = hash(tile.center.x.mul(2).add(tile.center.y.mul(262)).add(40000)).sub(0.5).mul(0.12).mul(isSharp.oneMinus());
    const crest = float(1).sub(smoothstep(0, 0.9, length(p.xz.sub(impact.xy)).sub(impact.z.mul(12)).abs())).mul(impact.w);
    color = paintOver(color, c('glow', 0.5), step(0.2, crest).mul(0.75));
    const cast = materials.castShadow(num(ripple.g));
    const shaded = color.mul(tint.add(1).add(ripple.r.sub(0.5).mul(0.1))).mul(cast.mul(-0.5).add(1)) as unknown as Vec3Node;
    const id = floor(tile.center.x.mul(2).add(400.5)).mul(7).add(floor(tile.center.y.mul(2).add(400.5)).mul(13));
    return vec4(seam(shaded, positionWorld as unknown as Vec3Node), mix(id, float(226), isSharp));
  })().toVar() as unknown as Vec4Node;
  lake.colorNode = vec4(lakeParts.rgb, 1);
  lake.mrtNode = materials.layer('set', num(lakeParts.a));
  kit.owns(lake);
  const lakeMesh = new THREE.Mesh(new THREE.PlaneGeometry(60, 30).rotateX(-Math.PI / 2), lake);
  lakeMesh.name = 'lago';
  lakeMesh.position.set(0, WATER, 0);
  lakeMesh.frustumCulled = false;
  kit.root.add(lakeMesh);

  // ---------------------------------------------------------------- ponte
  /** Il ponte come disegno piatto: `grow` ingrossa le parti di mezzo blocco, così a bassa risoluzione niente sparisce. */
  const bridge = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  bridge.name = 'set-ponte-fsr4';
  const SIDE_SPAN = 5.4;
  /** Dov'è la testa del treno, lungo il ponte, e se sta correndo. */
  const trainAt = uniform(-14);
  const trainRush = uniform(0);
  const CAR = 0.66;
  const CARS = 5;
  const bridgeParts = Fn(() => {
    const at = v2(positionLocal.x, positionLocal.y);
    const cell = divide(at, pixel.mul(0.176) as unknown as FloatNode, (p) => v3(p.x.add(drift), p.y, BRIDGE.z), 0);
    const isSharp = step(cell.away, 0).toVar();
    const p = mix(cell.center, at, isSharp).toVar();
    const grow = cell.size.mul(0.5).mul(isSharp.oneMinus()).toVar();
    const ax = p.x.abs().toVar();
    const off = ax.sub(BRIDGE.tower).toVar();
    const tall = p.y.sub(WATER).div(BRIDGE.top - WATER).toVar();
    const isFineOnly = isSharp;
    // Pile: due gambe che si stringono salendo, unite da traverse.
    const legAt = mix(0.34, 0.2, tall.clamp(0, 1));
    const leg = off.abs().sub(legAt).toVar();
    // Le gambe non ingrassano più di tanto: anche coi blocchi più grossi tra l'una e l'altra passa il cielo.
    const isLeg = step(leg.abs(), grow.min(0.1).add(0.085)).mul(step(p.y, BRIDGE.top)).toVar();
    let beams: FloatNode = float(0) as unknown as FloatNode;
    for (const y of [2.98, 1.72, 0.44, -0.8]) beams = num(beams.max(step(p.y.sub(y).abs(), grow.add(0.07)).mul(step(off.abs(), legAt))));
    const bay = p.y.sub(0.44).div(1.27);
    const brace = fract(bay).sub(0.5).mul(2).mul(legAt);
    const cross = step(brace.sub(off).abs().min(brace.add(off).abs()), 0.03).mul(step(off.abs(), legAt)).mul(step(-0.8, p.y)).mul(step(p.y, 2.98)).mul(isFineOnly);
    // Funi: una parabola tra le pile, un arco teso verso le rive.
    const low = BRIDGE.deck + 0.3;
    const high = BRIDGE.top - 0.06;
    const inner = ax.div(BRIDGE.tower);
    const outer = off.div(SIDE_SPAN);
    const isOuter = step(0, off).toVar();
    const rope = mix(inner.mul(inner).mul(high - low).add(low), mix(high, BRIDGE.deck, outer).sub(outer.mul(float(1).sub(outer)).mul(2.2)), isOuter).toVar();
    const slope = mix(inner.mul((2 * (high - low)) / BRIDGE.tower), float((high - BRIDGE.deck) / SIDE_SPAN), isOuter);
    const isRope = step(p.y.sub(rope).abs().div(slope.mul(slope).add(1).sqrt()), grow.add(0.034)).toVar();
    const isHanger = step(fract(ax.div(0.29)).sub(0.5).abs().mul(0.29), 0.011).mul(step(p.y, rope)).mul(step(BRIDGE.deck, p.y)).mul(isFineOnly);
    // Impalcato: trave, parapetto, traliccio sotto.
    const under = p.y.sub(BRIDGE.deck).toVar();
    const isDeck = step(under.abs(), grow.add(0.06)).toVar();
    const isPost = step(fract(p.x.div(0.22)).sub(0.5).abs().mul(0.22), 0.012).mul(step(0, under)).mul(step(under, 0.15));
    const isRail = step(under.sub(0.15).abs(), 0.014).max(isPost).mul(isFineOnly);
    const zig = fract(p.x.div(0.44)).sub(0.5).abs().mul(2).mul(0.24).sub(0.3);
    const isTruss = step(under.sub(zig).abs(), 0.026).max(step(under.add(0.31).abs(), 0.026)).mul(isFineOnly);
    // Il treno: una locomotiva col camino e quattro vagoni. I finestrini e le ruote solo da vicino.
    const along = trainAt.sub(p.x).toVar();
    const car = floor(along.div(CAR)).toVar();
    const wagon = along.sub(car.mul(CAR)).toVar();
    const isHead = step(car.abs(), 0.5).toVar();
    const roof = mix(0.33, mix(0.25, 0.42, step(0.38, wagon)), isHead);
    const isInTrain = step(0, along).mul(step(along, CARS * CAR)).toVar();
    const isLong = step(wagon.sub(CAR / 2 - 0.02).abs(), grow.mul(0.6).add(CAR / 2 - 0.03));
    const isBoxed = isLong.mul(step(grow.mul(-0.7).add(0.065), under)).mul(step(under, roof.add(grow.mul(0.7))));
    const stack = grow.mul(0.4).add(0.04).add(step(0.39, under).mul(0.022));
    const isChimney = isHead.mul(step(wagon.sub(0.13).abs(), stack)).mul(step(0.2, under)).mul(step(under, grow.mul(0.5).add(0.44))).toVar();
    const isTrain = isInTrain.mul(isBoxed.max(isChimney)).toVar();
    const pane = step(under.sub(mix(0.23, 0.31, isHead)).abs(), 0.045).mul(step(fract(wagon.sub(0.01).div(0.15)).sub(0.5).abs(), 0.3));
    const isWindow = isTrain.mul(pane).mul(step(isHead.mul(0.42), wagon)).mul(isFineOnly);
    const isWheel = isTrain.mul(step(length(vec2(fract(wagon.div(0.165)).sub(0.5).mul(0.165), under.sub(0.09))), 0.05)).mul(isFineOnly);
    // Il fumo resta indietro a sbuffi: quadrati fuori dalla lente, tondi dentro.
    const smoke = float(0).toVar();
    for (let k = 0; k < 5; k++) {
      const t = fract(clock.mul(0.55).add(k / 5)).toVar();
      const puff = vec2(p.x.sub(trainAt).add(0.13).add(t.mul(trainRush.mul(1.6).add(1.5))), under.sub(0.54).sub(t.mul(0.55)));
      smoke.assign(smoke.max(step(length(puff), t.mul(0.15).add(0.075).mul(float(1).sub(smoothstep(0.75, 1, t))).add(grow.mul(0.5)))));
    }
    const isPier = step(off.abs(), grow.add(0.6)).mul(step(p.y, WATER + 0.3)).toVar();
    const solid = isLeg.max(beams).max(cross).max(isRope).max(isHanger).max(isDeck).max(isRail).max(isTruss).max(isPier).max(isTrain);
    // Luce da sinistra: ogni gamba ha il suo spigolo chiaro.
    const legSide = leg.mul(step(0, off).mul(2).sub(1)).mul(step(0, p.x).mul(2).sub(1));
    const dark = c('accent', -0.86);
    const isSmoke = smoke.mul(solid.oneMinus()).toVar();
    let color = paintOver(dark, c('accent', -0.2), isLeg.mul(step(legSide, -0.03)).mul(isFineOnly));
    color = paintOver(color, c('chalk', 0.2), isSmoke);
    color = paintOver(color, c('accent', -0.66), isDeck);
    color = paintOver(color, c('glow', 0.3), isDeck.mul(step(0.028, under)).mul(isFineOnly));
    color = paintOver(color, paintOver(c('accent', -0.3), c('glow', 0.4), step(WATER + 0.22, p.y)), isPier);
    color = paintOver(color, paintOver(paintOver(c('secondary'), c('cream', 0.2), isWindow), dark, isWheel.max(isChimney.mul(step(roof, under)))), isTrain);
    const beacon = step(length(vec2(off, p.y.sub(BRIDGE.top + 0.1))), grow.add(0.075));
    color = paintOver(color, c('secondary', 0.1), beacon);
    const trainId = isTrain.mul(car.mul(isFineOnly).add(17)).add(isWindow.mul(31)).add(isSmoke.mul(43));
    const id = isLeg.mul(2).add(isDeck.mul(3)).add(isPier.mul(5)).add(isRope.mul(7)).add(beacon.mul(11)).add(trainId).add(242);
    return vec4(color, solid.max(beacon).max(isSmoke).mul(id));
  })().toVar() as unknown as Vec4Node;
  bridge.colorNode = Fn(() => {
    const wash = grain(positionLocal.x.mul(0.3), positionLocal.y.mul(0.4));
    return vec4(seam(bridgeParts.rgb.mul(wash.g.sub(0.5).mul(0.3).add(1)) as unknown as Vec3Node, positionWorld as unknown as Vec3Node), 1);
  })() as unknown as Vec4Node;
  bridge.maskNode = bridgeParts.a.greaterThan(0.5) as unknown as typeof bridge.maskNode;
  bridge.mrtNode = materials.layer('set', num(bridgeParts.a));
  kit.owns(bridge);
  const bridgePiece = kit.piece('ponte', { at: [0, 0, BRIDGE.z], entrance: 'rise', delay: 0.2, loose: 0.5 });
  bridgePiece.mesh(new THREE.PlaneGeometry(24, 6.4).translate(0, 0.45, 0), bridge).frustumCulled = false;

  // ---------------------------------------------------------------- foschia
  /** Banchi piatti da stampa giapponese, tra il ponte e i monti: staccano le pile scure dal fondo. */
  const MIST_Z = -7.02;
  const BANKS: readonly (readonly [x: number, y: number, w: number, r: number])[] = [
    [-4.1, -0.78, 1.5, 0.16], [-3.1, -1.06, 1.3, 0.13], [-5.6, -1.04, 1, 0.12],
    [3.4, -0.72, 1.5, 0.15], [4.5, -1, 1.7, 0.15], [6.8, -0.5, 1.2, 0.13],
    [-8.2, -0.36, 1.4, 0.15], [-7.3, -0.64, 1.1, 0.12],
  ];
  const mist = new THREE.MeshBasicNodeMaterial();
  mist.name = 'set-foschia-fsr4';
  const mistParts = Fn(() => {
    const at = v2(positionLocal.x, positionLocal.y);
    const cell = divide(at, pixel.mul(0.34) as unknown as FloatNode, (p) => v3(p.x.add(drift), p.y, MIST_Z));
    const q = mix(cell.center, at, step(cell.away, 0)).toVar();
    const near = float(9).toVar();
    const lift = float(0).toVar();
    BANKS.forEach(([x, y, w, r], i) => {
      const px = q.x.sub(x).sub(clock.mul(0.11 + i * 0.02).sin().mul(0.5));
      const d = length(vec2(px.abs().sub(w).max(0), q.y.sub(y))).sub(r);
      lift.assign(mix(lift, q.y.sub(y).div(r), step(d, near)));
      near.assign(near.min(d));
    });
    return vec4(lift, near, 0, 0);
  })().toVar() as unknown as Vec4Node;
  mist.colorNode = Fn(() => {
    const stroke = grain(positionLocal.x.mul(0.12), positionLocal.y.mul(0.5));
    const color = paintOver(c('glow', 0.4), c('glow', 0.72), step(0, mistParts.x.add(stroke.g.sub(0.5).mul(0.7))));
    return vec4(seam(color.mul(stroke.g.sub(0.5).mul(0.1).add(1)) as unknown as Vec3Node, positionWorld as unknown as Vec3Node), 1);
  })() as unknown as Vec4Node;
  mist.maskNode = mistParts.y.lessThan(0) as unknown as typeof mist.maskNode;
  mist.mrtNode = materials.layer('set', 239);
  kit.owns(mist);
  const mistPiece = kit.piece('foschia', { at: [0, 0, MIST_Z], entrance: 'left', delay: 0.26, loose: 0 });
  mistPiece.mesh(new THREE.PlaneGeometry(26, 2.4).translate(0, -0.6, 0), mist).frustumCulled = false;

  // ---------------------------------------------------------------- barca
  const boat = new THREE.MeshBasicNodeMaterial();
  boat.name = 'set-barca-fsr4';
  const boatParts = Fn(() => {
    const at = v2(positionLocal.x, positionLocal.y);
    const cell = divide(at, pixel.mul(0.22) as unknown as FloatNode, (p) => v3(p.x.add(boatAt), p.y.add(WATER), BOAT_Z));
    const isSharp = step(cell.away, 0).toVar();
    const p = mix(cell.center, at, isSharp).toVar() as unknown as Vec2Node;
    const grow = num(cell.size.mul(0.42).mul(isSharp.oneMinus()));
    const drawn = boatShape(p, grow);
    // Il gabbiano ha quadretti più fini della barca, se no sarebbe un mattone bianco; a blocchi sta in cima all'ultimo cubo della vela.
    const fine = cell.size.mul(0.5);
    const near = at.sub(vec2(0.005, perch.add(1.035))).toVar();
    const dots = mix(floor(near.div(fine)).add(0.5).mul(fine), near, isSharp);
    const side = num(cell.size.div(3).min(0.1));
    // Quante file di cubi ha la vela; con i più grossi l'ultima è troppo stretta e sparisce.
    const rows = floor(grow.add(1).div(cell.size).add(0.5)).sub(step(0.38, cell.size));
    const top = rows.mul(cell.size).add(floor(perch.div(side).add(0.5)).mul(side));
    const isCoarse = step(0.16, cell.size).mul(isSharp.oneMinus());
    const bird = mix(perched(v2(dots.x, dots.y), num(grow.mul(0.2))), pixelBird(v2(at.x.sub(fine), at.y.sub(top)), side), isCoarse).toVar();
    return mix(drawn, bird, step(0.5, bird.a));
  })().toVar() as unknown as Vec4Node;
  boat.colorNode = vec4(boatParts.rgb, 1);
  boat.maskNode = boatParts.a.greaterThan(0.5) as unknown as typeof boat.maskNode;
  boat.mrtNode = materials.layer('set', num(boatParts.a.add(260)));
  kit.owns(boat);
  const boatPiece = kit.piece('barca', { at: [0, WATER, BOAT_Z], entrance: 'rise', delay: 0.36, tap: 'Soffia nella vela' });
  const hull = boatPiece.mesh(new THREE.PlaneGeometry(1.3, 2.8).translate(0.02, 1.15, 0), boat);
  hull.frustumCulled = false;
  // Sopra la vela c'è posto per il salto del gabbiano: quel vuoto non deve rubare i tocchi al treno.
  hull.raycast = () => undefined;

  // ---------------------------------------------------------------- fogli
  /** Da che parte scorre la scena, in radianti (0 = destra), e quanto corre: li leggono le frecce. */
  const course = uniform(0);
  const haste = uniform(0);
  const SHEET = { x: 1.5, y: 0.86 };
  /** I tre ingredienti sono la stessa veduta: 0 = colore, 1 = profondità, 2 = movimento. */
  const paper = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  paper.name = 'set-fogli-fsr4';
  const kind = userData('kind', 'float') as unknown as FloatNode;
  const billow = (at: { x: FloatNode; y: FloatNode }): FloatNode => num(at.x.mul(1.9).add(clock.mul(1.5)).sin().mul(0.05).mul(float(SHEET.y).sub(at.y)));
  paper.positionNode = v3(positionGeometry.x, positionGeometry.y, positionGeometry.z.add(billow(positionGeometry as unknown as { x: FloatNode; y: FloatNode })));
  const paperParts = Fn(() => {
    const at = v2(positionLocal.x, positionLocal.y);
    const cell = divide(at, pixel.mul(0.176) as unknown as FloatNode, (p) => (modelWorldMatrix.mul(vec4(p, 0, 1)) as unknown as Vec4Node).xyz as unknown as Vec3Node);
    const isSharp = step(cell.away, 0).toVar();
    const q = mix(cell.center, at, isSharp).toVar() as unknown as Vec2Node;
    /** Quanto è vicino a chi guarda un punto della veduta, e che cosa è: 0 cielo, 1 monte, 2 colle, 3 acqua. */
    const view = (p: Vec2Node): { near: FloatNode; what: FloatNode } => {
      const back = float(0.24).sub(p.x.sub(0.84).abs().mul(0.62)).sub(p.y);
      const mount = float(0.62).sub(p.x.add(0.26).abs().mul(0.82)).sub(p.y);
      const hill = p.x.mul(2.3).add(0.7).sin().mul(0.13).sub(0.3).sub(p.y);
      const water = float(-0.5).sub(p.y);
      const peaks = mix(back.mul(0.26).add(0.14).mul(step(0, back)), mount.mul(0.3).add(0.24), step(0, mount));
      const near = mix(mix(peaks, hill.mul(0.5).add(0.56), step(0, hill)), water.mul(0.9).add(0.72), step(0, water));
      return { near: num(near.toVar()), what: num(step(0, back.max(mount)).add(step(0, hill)).max(step(0, hill).mul(2)).max(step(0, water).mul(3)).toVar()) };
    };
    const { near, what } = view(q);
    const isWater = step(2.5, what);
    const isHill = step(1.5, what);
    const isMount = step(0.5, what);
    // Colore: macchie piene, il sole rosso, la neve in cima.
    const sun = step(length(q.sub(vec2(0.78, 0.44))), 0.25).mul(isMount.oneMinus());
    const snow = isMount.mul(isHill.oneMinus()).mul(step(0.3, q.y.add(q.x.mul(9).sin().mul(0.05))));
    let tinted = paintOver(c('tint1', 0.3), c('glow', 0.25), step(q.y, 0.3));
    tinted = paintOver(tinted, c('cream', 0.2), step(q.y, 0.02));
    tinted = paintOver(tinted, c('secondary', 0.04), sun);
    tinted = paintOver(tinted, c('accent', -0.12), isMount);
    tinted = paintOver(tinted, c('chalk', 0.2), snow);
    tinted = paintOver(tinted, c('tint3', 0.02), isHill);
    tinted = paintOver(tinted, c('accent', -0.42), isWater);
    const patch = hash(floor(cell.center.x.mul(40)).add(floor(cell.center.y.mul(40)).mul(157)).add(40000)).sub(0.5).mul(isSharp.oneMinus()).mul(0.3).add(1);
    // Profondità: gradini chiari vicino, scuri lontano.
    const level = floor(near.clamp(0, 0.999).mul(9)).toVar();
    const stepped = paintOver(c('accent', -0.9), c('chalk'), level.div(8).pow(1.25));
    // Movimento: una freccia per casella, lunga quanto la cosa è vicina.
    const slot = vec2(0.42, 0.33);
    const box0 = floor(at.div(slot).add(vec2(0, 0.5))).add(vec2(0.5, 0)).mul(slot).toVar() as unknown as Vec2Node;
    const here = view(box0);
    const reach = here.near.mul(0.1).add(0.065).mul(haste.mul(0.5).add(1)).toVar();
    const angle = course.add(clock.mul(1.4).add(box0.x.mul(2.4)).sin().mul(0.07)).toVar();
    const d = at.sub(box0).toVar();
    const lengthwise = d.x.mul(angle.cos()).add(d.y.mul(angle.sin())).toVar();
    const across = d.y.mul(angle.cos()).sub(d.x.mul(angle.sin())).abs().toVar();
    const shaft = step(across, 0.02).mul(step(lengthwise.abs(), reach));
    const tip = lengthwise.sub(reach.sub(0.05));
    const head = step(0, tip).mul(step(across, float(0.11).sub(tip).mul(0.62)));
    const isArrow = shaft.max(head).mul(step(0.05, here.near)).toVar();
    const toRight = course.cos().mul(0.5).add(0.5);
    const field = paintOver(c('accent', -0.9), paintOver(c('secondary', -0.24), c('tint2', -0.34), toRight), step(0.05, near).mul(near.mul(0.7).add(0.42)));
    const moved = paintOver(field, c('chalk', 0.3), isArrow);
    let color = paintOver(paintOver(tinted.mul(patch) as unknown as Vec3Node, stepped, step(0.5, kind)), moved, step(1.5, kind));
    const isEdge = step(SHEET.x - 0.07, at.x.abs()).max(step(SHEET.y - 0.07, at.y.abs())).toVar();
    color = paintOver(color, c('chalk'), isEdge);
    const fold = at.x.mul(1.9).add(clock.mul(1.5)).cos().mul(float(SHEET.y).sub(at.y)).mul(0.07);
    const washed = color.mul(grain(at.x.mul(0.3), at.y.mul(0.3)).g.sub(0.5).mul(0.14).add(1).add(fold)) as unknown as Vec3Node;
    const colorId = what.mul(3).add(snow.mul(11)).add(sun.mul(17));
    const id = mix(mix(colorId, level.mul(2).mul(isSharp).add(30), step(0.5, kind)), isArrow.mul(5).add(step(0.05, near).mul(3)).add(60), step(1.5, kind));
    return vec4(washed, mix(id, float(90), isEdge).add(300));
  })().toVar() as unknown as Vec4Node;
  paper.colorNode = vec4(paperParts.rgb, 1);
  paper.mrtNode = materials.layer('set', num(paperParts.a));
  kit.owns(paper);
  const PLACES = [
    { at: [-5.85, -1.5, -5.7], yaw: 0.2, scale: 0.98, kind: 1, delay: 0.4 },
    { at: [4.55, -1.5, -5.4], yaw: -0.3, scale: 0.94, kind: 2, delay: 0.48 },
    { at: [6.7, -1.16, -6.1], yaw: -0.22, scale: 0.86, kind: 0, delay: 0.56 },
  ] as const;
  /** Altezza della fune del ponte sopra un punto. */
  const ropeAt = (x: number): number => {
    const off = (Math.abs(x) - BRIDGE.tower) / SIDE_SPAN;
    const high = BRIDGE.top - 0.06;
    return off < 0 ? BRIDGE.deck + 0.3 + (x / BRIDGE.tower) ** 2 * (high - BRIDGE.deck - 0.3) : high + (BRIDGE.deck - high) * off - off * (1 - off) * 2.2;
  };
  const sheets = PLACES.map(({ at, yaw, scale, kind: first, delay }, i) => {
    const piece = kit.piece(`foglio-${i + 1}`, { at, rot: [0, yaw, 0], entrance: 'drop', delay, tap: 'Gira il foglio' });
    const knot = SHEET.y * scale + 0.42;
    const long = (ropeAt((at[0] * (EYE - BRIDGE.z)) / (EYE - at[2])) * (EYE - at[2])) / (EYE - BRIDGE.z) - at[1] - knot;
    piece.add(box(0.035, long, 0.035, 0), 'accent', { at: [0, knot + long / 2, 0], tone: -0.86 });
    const swing = piece.moving(`foglio-${i + 1}:telo`);
    swing.add(box(SHEET.x * 2 * scale + 0.16, 0.08, 0.08, 0.02), 'steel', { at: [0, SHEET.y * scale + 0.02, 0] });
    for (const side of [-1, 1]) {
      const run = SHEET.x * scale;
      const rope = box(Math.hypot(run, 0.4), 0.025, 0.025, 0);
      swing.add(rope, 'accent', { at: [(side * run) / 2, SHEET.y * scale + 0.24, 0], rot: [0, 0, side * -Math.atan2(0.4, run)], tone: -0.86 });
    }
    const face = swing.mesh(new THREE.PlaneGeometry(SHEET.x * 2, SHEET.y * 2, 14, 5), paper, { scale });
    face.userData.kind = first;
    const turn = new Spring({ stiffness: 19, damping: 3.7 });
    return { piece, swing, face, yaw, high: knot + long, turn, step: new Spring({ stiffness: 90, damping: 13 }), next: first as number, isSwapped: true };
  });

  // ---------------------------------------------------------------- gabbiani
  /** Due stormi attraversano la veduta. Fuori dalla lente un gabbiano è una dozzina di quadrati, dentro ha becco e punte nere. */
  const GULLS: readonly (readonly [at: number, y: number, z: number, size: number, way: number])[] = [
    [0, 3.86, -6.1, 1.15, -1], [1.35, 4.2, -6.14, 0.9, -1], [2.3, 3.72, -6.18, 0.82, -1], [3.5, 4.14, -6.22, 0.74, -1],
    [9, -0.86, -6.26, 0.72, 1], [9.9, -0.68, -6.3, 0.6, 1], [15.6, -0.92, -6.34, 0.66, 1],
  ];
  const ROUTE = 21;
  /** Quanto sono saliti per lo spavento. */
  const startle = uniform(0);
  const gullAt = attribute<'vec4'>('aGull', 'vec4');
  const gullWay = attribute<'float'>('aWay', 'float');
  const gull = new THREE.MeshBasicNodeMaterial();
  gull.name = 'set-gabbiani-fsr4';
  const gullCenter = varying(vec3(0), 'vGullAt') as unknown as Vec3Node;
  gull.positionNode = Fn(() => {
    const flown = fract(gullAt.x.mul(gullWay).add(clock.mul(0.62)).div(ROUTE)).sub(0.5).mul(ROUTE).mul(gullWay);
    const bob = clock.mul(1.3).add(gullAt.x.mul(2.1)).sin().mul(0.07);
    const lifted = startle.mul(fract(gullAt.x.mul(3.7)).mul(0.6).add(0.6)).add(float(1).sub(smoothstep(0.35, 1.3, since)).mul(3));
    const spot = vec3(flown, gullAt.y.add(bob).add(lifted), gullAt.z).toVar();
    gullCenter.assign(spot);
    return spot.add(positionGeometry.mul(gullAt.w));
  })() as unknown as Vec3Node;
  const gullParts = Fn(() => {
    const span = varying(gullAt.w, 'vGullSpan') as unknown as FloatNode;
    const seed = varying(gullAt.x, 'vGullSeed') as unknown as FloatNode;
    const way = varying(gullWay, 'vGullWay') as unknown as FloatNode;
    const at = v2(positionGeometry.x, positionGeometry.y);
    const cell = divide(at, 0.15, (p) => gullCenter.add(vec3(p.mul(span), 0)) as unknown as Vec3Node, 0.075);
    const isSharp = step(cell.away, 0).toVar();
    const p = mix(cell.center, at, isSharp).toVar();
    const grow = cell.size.mul(0.42).mul(isSharp.oneMinus()).toVar();
    const x = p.x.mul(way).toVar();
    // Batte le ali a raffiche, poi plana.
    const beat = clock.mul(8).add(seed.mul(5)).sin().mul(smoothstep(-0.2, 0.3, clock.mul(0.9).add(seed.mul(3)).sin().add(startle.mul(3))));
    const s = p.x.abs().mul(2).toVar();
    const curve = beat.mul(0.6).add(0.4).mul(s.mul(1.3).sub(s.mul(s).mul(0.95))).mul(0.5).toVar();
    const off = p.y.sub(curve).toVar();
    const isWing = step(off.abs(), mix(0.07, 0.012, s).add(grow)).mul(step(s, grow.add(1))).toVar();
    const isBody = step(length(vec2(x.div(0.17), p.y.add(0.012).div(0.062))), grow.mul(4).add(1)).toVar();
    const isTail = step(p.y.add(0.01).abs(), x.add(0.12).negate().mul(0.5)).mul(step(-0.25, x)).mul(isSharp);
    const isBeak = step(p.y.sub(0).abs(), float(0.225).sub(x).mul(0.4)).mul(step(0.155, x)).mul(isSharp).toVar();
    let color = paintOver(c('chalk', 0.3), c('glow', 0.42), step(off, -0.006).mul(isSharp).mul(isBody.oneMinus()));
    color = paintOver(color, c('accent', -0.86), step(0.8, s).mul(isWing));
    color = paintOver(color, c('secondary', 0.1), isBeak);
    return vec4(color, isWing.max(isBody).max(isTail).max(isBeak));
  })().toVar() as unknown as Vec4Node;
  gull.colorNode = vec4(gullParts.rgb, 1);
  gull.maskNode = gullParts.a.greaterThan(0.5) as unknown as typeof gull.maskNode;
  gull.mrtNode = materials.layer('set', num(varying(gullAt.x.mul(10).floor().add(700), 'vGullId')));
  kit.owns(gull);
  const gullGeometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1.1, 0.9) as unknown as THREE.InstancedBufferGeometry);
  gullGeometry.setAttribute('aGull', new THREE.InstancedBufferAttribute(new Float32Array(GULLS.flatMap(([at, y, z, size]) => [at, y, z, size])), 4));
  gullGeometry.setAttribute('aWay', new THREE.InstancedBufferAttribute(new Float32Array(GULLS.map((g) => g[4])), 1));
  gullGeometry.instanceCount = GULLS.length;
  const gulls = new THREE.Mesh(gullGeometry, gull);
  gulls.name = 'gabbiani';
  gulls.count = GULLS.length;
  gulls.frustumCulled = false;
  kit.root.add(gulls);

  // ---------------------------------------------------------------- schegge
  /** Cubi che si staccano dal fronte, salgono e si dividono in quattro. */
  const SPARKS = 16;
  const sparkGeometry = new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(1, 1, 1) as unknown as THREE.InstancedBufferGeometry);
  sparkGeometry.instanceCount = SPARKS * 4;
  const rnd = random(19);
  const sparkSeeds: number[] = [];
  const sparkCorners: number[] = [];
  for (let i = 0; i < SPARKS; i++) {
    const seeds = [rnd(), rnd(), rnd(), (i + rnd(0.1, 0.9)) / SPARKS];
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      sparkSeeds.push(...seeds);
      sparkCorners.push(x, y);
    }
  }
  sparkGeometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(sparkSeeds), 4));
  sparkGeometry.setAttribute('aCorner', new THREE.InstancedBufferAttribute(new Float32Array(sparkCorners), 2));
  const seedAt = attribute<'vec4'>('aSeed', 'vec4');
  const cornerAt = attribute<'vec2'>('aCorner', 'vec2');
  const spark = new THREE.MeshBasicNodeMaterial();
  spark.name = 'set-schegge-fsr4';
  spark.positionNode = Fn(() => {
    const t = fract(clock.mul(seedAt.x.mul(0.12).add(0.16)).add(seedAt.y.mul(7))).toVar();
    const isLeft = step(0.72, seedAt.z).toVar();
    // Sul bordo sinistro solo in alto: più giù c'è l'elenco dei progetti.
    const y = mix(seedAt.w.mul(0.74).sub(0.3), seedAt.w.mul(0.4).add(0.04), isLeft).add(t.mul(0.12));
    const x = mix(lens.y, lens.x, isLeft).add(y.mul(CUT_TAN)).add(t.mul(0.09).add(0.006).mul(isLeft.mul(-2).add(1)));
    // Sempre subito dietro al titolo, anche quando la camera arretra.
    const depth = cameraPosition.z.add(seedAt.x.mul(1.1).add(5.1)).toVar();
    const side = seedAt.z.mul(0.08).add(0.08).mul(float(1).sub(t.mul(0.75))).mul(step(0.001, t)).mul(depth.div(12.4)).toVar();
    const apart = smoothstep(0.24, 0.4, t).mul(1.1).add(smoothstep(0.4, 1, t).mul(1.6)).add(0.5);
    const view = vec3(x.mul(2).mul(u.tanHalfFov).mul(depth), y.mul(2).mul(u.tanHalfFov).mul(depth), depth.negate());
    const shape = positionGeometry.add(vec3(cornerAt.mul(apart), 0)).mul(side);
    return cameraWorldMatrix.mul(vec4(view.add(shape), 1)).xyz;
  })() as unknown as Vec3Node;
  spark.colorNode = Fn(() => {
    const pick = varying(floor(seedAt.y.mul(3.99)), 'vSparkPick');
    let color = paintOver(c('chalk'), c('tint2'), step(0.5, pick));
    color = paintOver(color, c('glow', 0.3), step(1.5, pick));
    color = paintOver(color, c('secondary'), step(2.5, pick));
    return vec4(color, 1);
  })() as unknown as Vec4Node;
  spark.mrtNode = materials.layer('set', num(varying(floor(seedAt.w.mul(400)).add(cornerAt.x.mul(3)).add(cornerAt.y.mul(7)).add(520), 'vSparkId')));
  kit.owns(spark);
  const sparks = new THREE.Mesh(sparkGeometry, spark);
  sparks.name = 'schegge';
  sparks.count = SPARKS * 4;
  sparks.frustumCulled = false;
  kit.root.add(sparks);

  // ---------------------------------------------------------------- fantasma
  /** La copia grande due terzi, in alto a sinistra: la stessa veduta ridotta, stampata a retino dentro la sua cornice. */
  const ghostPower = uniform(0);
  const ghostSlide = uniform(0);
  const ghostAspect = uniform(16 / 9);
  const GHOST_Z = -5.15;
  const ghostParts = Fn(() => {
    // Punti dello schermo intero, in mezze altezze: la copia ne mostra una riduzione.
    const at = v2(positionGeometry.x.mul(ghostAspect).mul(2), positionGeometry.y.mul(2));
    const turned = vec2(at.x.add(at.y), at.y.sub(at.x)).mul(Math.SQRT1_2).div(0.05).toVar();
    const middle = floor(turned).add(0.5).mul(0.05).toVar();
    const p = vec2(middle.x.sub(middle.y), middle.x.add(middle.y)).mul(Math.SQRT1_2).toVar();
    const isLand = float(0).toVar();
    const isSnow = float(0).toVar();
    for (const peak of PEAKS) {
      const wide = TAN * (EYE - peak.z);
      const high = p.y.mul(wide).sub(WATER);
      const isMine = step(high, skyline(num(p.x.mul(wide).sub(drift)), peak)).toVar();
      isSnow.assign(mix(isSnow, step(peak.top * (peak.snow + 0.1), high), isMine));
      isLand.assign(isLand.max(isMine));
    }
    const over = TAN * (EYE - BRIDGE.z);
    const bx = p.x.mul(over).sub(drift).abs();
    const by = p.y.mul(over);
    const isBridge = step(by.sub(BRIDGE.deck).abs(), 0.2).max(step(bx.sub(BRIDGE.tower).abs(), 0.36).mul(step(by, BRIDGE.top)));
    const isSun = step(length(p.sub(sunAt)), SUN.r).mul(isLand.oneMinus()).toVar();
    let tone = isSun.mul(0.6);
    tone = mix(tone, mix(float(0.36), 0.04, isSnow), isLand);
    tone = mix(tone, 0.12, step(p.y, WATER / (TAN * (EYE + 7.2))));
    tone = mix(tone, 0.95, isBridge);
    const dot = float(1).sub(smoothstep(-0.03, 0.03, length(fract(turned).sub(0.5)).sub(tone.sqrt().mul(0.6).mul(ghostPower)))).mul(step(0.01, tone));
    return vec4(paintOver(c('accent', -0.9), c('secondary', -0.3), isSun.mul(isBridge.oneMinus())), dot.mul(0.88));
  })().toVar() as unknown as Vec4Node;
  const ghost = kit.veil(ghostParts.rgb as unknown as Vec3Node, num(ghostParts.a));
  ghost.name = 'set-fantasma-fsr4';
  const ghostPiece = kit.piece('fantasma', { at: [0, 0, GHOST_Z], entrance: 'none', loose: 0 });
  ghostPiece.mesh(new THREE.PlaneGeometry(1, 1), ghost).frustumCulled = false;
  // La cornice è solida: così la copia si legge anche dove restano solo i contorni.
  for (const side of [-1, 1]) {
    ghostPiece.add(box(0.006, 1, 0.02, 0), 'chalk', { at: [side * 0.5, 0, 0.012], outline: 97 });
    ghostPiece.add(box(1, 0.0105, 0.02, 0), 'chalk', { at: [0, side * 0.5, 0.012], outline: 97 });
  }
  const ghostGroup = ghostPiece.group;
  ghostGroup.visible = false;

  // ---------------------------------------------------------------- pezzi da toccare
  // Il rilievo lo muove lo shader: a farsi trovare dal puntatore sono sagome invisibili.
  const unseen = kit.owns(new THREE.MeshBasicNodeMaterial());
  const hide = (mesh: THREE.Mesh): void => {
    mesh.visible = false;
  };
  const rangePieces = RANGES.map(({ name, peaks }) => {
    const piece = kit.piece(name, { entrance: 'none', loose: 0, tap: 'Ricostruisci il monte' });
    for (const index of peaks) {
      const p = PEAKS[index]!;
      hide(piece.mesh(new THREE.ConeGeometry(p.rx * 0.8, p.top * 0.95, 9), unseen, { at: [p.x, WATER + p.top * 0.475, p.z], scale: [1, 1, (p.rz / p.rx) * 1.1] }));
    }
    return piece;
  });
  const sunPiece = kit.piece('sole', { at: [SUN.x * SKY_HALF, SUN.y * SKY_HALF, SKY_Z + 0.05], entrance: 'none', loose: 0, tap: 'Sgrana il sole' });
  hide(sunPiece.mesh(new THREE.CircleGeometry(SUN.r * SKY_HALF, 24), unseen));
  const trainPiece = kit.piece('treno', { at: [0, 0, BRIDGE.z], entrance: 'none', loose: 0, tap: 'Fai correre il treno' });
  hide(trainPiece.mesh(new THREE.BoxGeometry(20, 0.6, 0.1), unseen, { at: [0, BRIDGE.deck + 0.06, 0] }));
  for (const side of [-1, 1]) {
    hide(trainPiece.mesh(new THREE.BoxGeometry(0.9, BRIDGE.top - WATER, 0.1), unseen, { at: [side * BRIDGE.tower, (BRIDGE.top + WATER) / 2, 0] }));
  }

  const boatProxy = boatPiece.mesh(new THREE.PlaneGeometry(0.98, 1.44).translate(0.03, 0.6, 0), unseen);
  hide(boatProxy);

  // ---------------------------------------------------------------- vita
  const sim = (rig.root.userData as { upscaler?: Upscaler }).upscaler;
  const plates = ['lastra-profondita', 'lastra-movimento', 'lastra-colore'].map((name) => rig.root.getObjectByName(name));
  const PLATE_OF_KIND = [2, 0, 1] as const;
  /** Quello che scorre con la scena. */
  const drifting = [bridgePiece, mistPiece, trainPiece, ...rangePieces];

  const left = new Spring({ stiffness: 60, damping: 12 }, REST.left);
  const right = new Spring({ stiffness: 46, damping: 10.5 }, REST.right);
  const grainSpring = new Spring({ stiffness: 130, damping: 13 }, 1);
  const course0 = new Spring({ stiffness: 60, damping: 10 });
  const rush = new Spring({ stiffness: 40, damping: 11 });
  const sail = new Spring({ stiffness: 3.4, damping: 1.7 });
  const tilt = new Spring({ stiffness: 60, damping: 5 });
  const lean = new Spring({ stiffness: 16, damping: 1.7 });
  const sunY = new Spring({ stiffness: 52, damping: 9 }, SUN.y);
  const fright = new Spring({ stiffness: 7, damping: 3.4 });
  const hopper = new Spring({ stiffness: 24, damping: 3.6 });
  let mode = sim?.mode ?? 1;
  let heading = 1;
  let trainSpeed = 1.1;
  let sunAge = -1;
  let ghostAge = -1;
  let wasGhost = false;
  /** Tutti i monti ricostruiti insieme: passa il fantasma, una volta sola, e finché c'è la lente si apre su tutto. */
  let isFeast = false;
  let impactAge = 9;
  const ages = RANGES.map(() => -1);
  /** Il lato dei blocchi del sole toccato, un gradino ogni sesto di secondo: fino a due cubi per lato, poi oltre la risoluzione di partenza. */
  const SUN_STEPS = [0.1, 0.15, 0.215, 0.33, 0.43, 0.43, 0.43, 0.43, 0.33, 0.215, 0.15, 0.1, 0.055, 0.03, 0.015] as const;
  /** Con reducedMotion il treno non corre: passa da una fermata all'altra, ai due capi del ponte. */
  const TRAIN_STOPS = [-3.45, 3.1] as const;
  /** Secondi in cui un monte resta com'era, prima di tornare a blocchi. */
  const HOLD = 9;

  /** Punti del fotogramma in cui si muove solo la camera: niente mulino e niente figure. */
  const STILL_POINTS = [[0.62, 0.86], [0.8, 0.84], [0.92, 0.7], [0.78, 0.6]] as const;
  /** Da che parte va la scena: lo dicono i vettori veri dell'oggetto, su punti che stanno fermi. */
  const readHeading = (): void => {
    if (!sim) return;
    const { vectors, w, h } = sim;
    let sum = 0;
    for (const [x, y] of STILL_POINTS) sum += vectors[(Math.floor(y * h) * w + Math.floor(x * w)) * 2]!;
    if (Math.abs(sum) > 1e-4) heading = Math.sign(sum);
  };

  const placeGhost = (): void => {
    const aspect = globalThis.innerWidth / Math.max(1, globalThis.innerHeight);
    const half = u.tanHalfFov.value * (EYE + u.back.value - GHOST_Z);
    ghostAspect.value = aspect;
    ghostGroup.scale.set((half * 2 * aspect * 2) / 3, (half * 4) / 3, 1);
    ghostGroup.position.x = -half * aspect * (1 / 3 + ghostSlide.value * 1.5);
    ghostGroup.position.y = half * (1 / 3 + ghostSlide.value * 0.3);
  };

  const rebuild = (index: number, from: THREE.Vector3): void => {
    waves[index]!.start.value.copy(from);
    ages[index] = 0;
    emit({ type: 'sfx', id: 'press_stamp', gain: 0.5, rate: 1.1 });
  };

  const flipSheet = (index: number): void => {
    const sheet = sheets[index]!;
    const other = sheets[(index + 1) % sheets.length]!;
    [sheet.next, other.next] = [other.next, sheet.next];
    for (const [one, wait] of [[sheet, 0], [other, 0.35]] as const) {
      if (reducedMotion) {
        one.face.userData.kind = one.next;
        continue;
      }
      one.isSwapped = false;
      one.turn.snap(-wait);
      one.turn.target = Math.PI;
      one.turn.kick(2);
    }
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.7 });
  };

  const showGhost = (): void => {
    ghostAge = 0;
    ghostSlide.value = 0;
    emit({ type: 'sfx', id: 'mask_swap', gain: 0.5, rate: 0.8 });
  };

  return {
    air: { slot: 'glow', tone: 0.2, from: 13, to: 34, max: 0.5 },
    shadow: 1,
    onEnter() {
      left.snap(reducedMotion ? REST.left : -1.7);
      right.snap(reducedMotion ? REST.right : -1.7);
      sunY.snap(SUN.y);
      // Si può andare via a metà di una reazione: al ritorno il sole è tondo e il fantasma torna se l'interruttore è giù.
      sunAge = ghostAge = -1;
      sunGrain.value = 0;
      isFeast = wasGhost = false;
      ages.fill(-1);
      for (const { reach } of waves) reach.value.set(-9, -9);
      trainAt.value = reducedMotion ? TRAIN_STOPS[0] : -7;
    },
    update({ dt, onTwos, since: time, pointer, presence }) {
      since.value = reducedMotion ? 99 : time;
      const isRunning = sim?.isRunning ?? false;

      // Selettore: cambia la grandezza dei blocchi; a 1 non c'è niente da ricostruire e la lente si apre su tutto.
      if (sim && sim.mode !== mode) {
        mode = sim.mode;
        impact.value.set(0, 0, 0, 0);
        impactAge = reducedMotion ? 9 : 0;
        grainSpring.kick(3);
      }
      if (mode > 0) grainSpring.target = MODES[mode]!.ratio / 1.5;
      grainSpring.step(dt);
      if (reducedMotion) pixel.value = grainSpring.target;
      else if (onTwos) {
        pixel.value = Math.max(0.5, grainSpring.value);
        const [x, y] = JITTER[Math.floor(time * 6) % JITTER.length]!;
        jitter.value.set(x - 0.5, y - 0.5).multiplyScalar(0.07 + haste.value * 0.16);
      }

      // Lente: all'arrivo il fronte attraversa tutto lo schermo, poi torna al suo posto; dopo segue il puntatore.
      const aspect = globalThis.innerWidth / Math.max(1, globalThis.innerHeight);
      const isPortrait = aspect < 0.95;
      const edge = aspect * 0.5 + 0.3;
      const half = u.tanHalfFov.value * (EYE + u.back.value) * 2;
      const along = pointer.x / half - (pointer.y / half) * CUT_TAN;
      const wide = isPortrait ? 0.13 : 0.33;
      const isOpen = mode === 0 || (isFeast && ghostAge >= 0);
      const restLeft = isOpen ? -edge : isPortrait ? -0.3 : REST.left;
      const restRight = isOpen ? edge : isPortrait ? 0 : REST.right;
      const pull = isOpen ? 0 : presence;
      left.target = restLeft + (along - wide - restLeft) * pull;
      right.target = restRight + (along + wide - restRight) * pull;
      if (!reducedMotion && time < 1.05) {
        left.target = time < 0.8 ? -edge : left.target;
        right.target = time < 0.34 ? -edge : edge;
      }
      if (reducedMotion) {
        left.snap(left.target);
        right.snap(right.target);
      }
      lens.value.set(left.step(dt), right.step(dt));

      // La scena scorre dove dicono i vettori; correndo va dieci volte più in fretta.
      if (onTwos) readHeading();
      rush.target = isRunning ? 1 : 0;
      haste.value = clamp(rush.step(dt), 0, 1.2);
      course0.target = heading > 0 ? 0 : Math.PI;
      course.value = reducedMotion ? course0.target : course0.step(dt);
      if (!reducedMotion) {
        const home = isRunning ? 0 : clamp(-drift.value * 0.12, -0.3, 0.3);
        drift.value = clamp(drift.value + (heading * (0.08 + haste.value * 2.3) + home) * dt, -4, 4);
        if (trainAt.value > 13) {
          trainAt.value = -14;
          trainSpeed = 1.1;
        }
        trainAt.value += dt * trainSpeed;
        trainRush.value += ((trainSpeed > 2 ? 1 : 0) - trainRush.value) * (1 - Math.exp(-dt * 4));
        sail.step(dt);
        // Barca e fogli restano indietro quando la scena parte: si inclinano dalla parte opposta.
        tilt.target = heading * haste.value * 0.2;
        hull.rotation.z = tilt.step(dt) + Math.sin(time * 1.7) * 0.025;
        lean.target = heading * haste.value * -0.13;
        lean.step(dt);
      }
      boatAt.value = (isPortrait ? -1.62 : -2.75) + drift.value * 0.8 + sail.value;
      hull.position.x = boatProxy.position.x = boatAt.value;
      startle.value = fright.step(dt);
      // Ricadendo il gabbiano rimbalza sull'albero; quando la scena corre si tiene in equilibrio con le ali.
      perch.value = Math.abs(hopper.step(dt));
      flutter.value = reducedMotion ? 0 : clamp(perch.value * 6 + haste.value, 0, 1);
      for (const piece of drifting) piece.group.position.x = drift.value;

      // Colpo sul terreno.
      impactAge += dt;
      impact.value.z = impactAge;
      impact.value.w = impactAge < 2 ? 1.05 * Math.exp(-impactAge * 1.5) * (1 - impactAge / 2) : 0;

      // Monti: prima l'onda che sgrana, poi quella che ricompone; dopo un po' tornano a blocchi.
      let whole = 0;
      for (let i = 0; i < waves.length; i += 1) {
        const { reach } = waves[i]!;
        const age = ages[i]!;
        if (age < 0) continue;
        const now = age + dt;
        ages[i] = now;
        const back = now - HOLD;
        if (reducedMotion) reach.value.set(-9, back < 0 ? 16 : -9);
        else if (back < 0) reach.value.set(now < 2.6 ? Math.min(16, now * 17) : -9, Math.min(16, Math.max(-0.9, (now - 0.42) * 8.5)));
        else reach.value.set(-9, 16 - back * 15);
        if (back > 1.15) {
          ages[i] = -1;
          reach.value.set(-9, -9);
        } else if (now > 1.9 && back < 0) whole += 1;
        if (age < 1.7 && now >= 1.7) emit({ type: 'sfx', id: 'glass_clink', gain: 0.5, rate: 0.9 + i * 0.12 });
      }
      if (whole < waves.length) isFeast = false;
      else if (!isFeast) {
        isFeast = true;
        if (!reducedMotion) fright.kick(2.4);
        showGhost();
      }

      // Sole: scende e perde risoluzione, poi risale e la ritrova.
      if (sunAge >= 0) {
        sunAge += dt;
        const at = Math.min(Math.floor(sunAge / 0.17), SUN_STEPS.length - 1);
        sunGrain.value = reducedMotion ? 0.33 : SUN_STEPS[at]!;
        // A ogni gradino perso cade un po', a ogni gradino ritrovato risale.
        if (!reducedMotion) sunY.target = SUN.y - Math.max(0, sunGrain.value - 0.1) * (at < SUN_STEPS.length / 2 ? 0.85 : 0.3);
        if (sunAge > (reducedMotion ? 2.2 : 4.2)) {
          sunAge = -1;
          sunGrain.value = 0;
        }
      }
      // Sul telefono il sole sta più al centro, se no resta fuori.
      sunAt.value.set(isPortrait ? 0.34 : SUN.x, sunY.step(dt));
      sunPiece.group.position.set((sunAt.value.x - SUN.x) * SKY_HALF, (sunAt.value.y - SUN.y) * SKY_HALF, 0);

      // Fantasma: resta finché l'interruttore è giù; da sorpresa passa e scivola via.
      const isGhost = (sim?.ghost ?? 0) > 0.5;
      if (isGhost !== wasGhost) {
        wasGhost = isGhost;
        if (isGhost) showGhost();
        else ghostAge = 1.5;
      }
      if (ghostAge >= 0) {
        ghostAge = isGhost ? Math.min(1.4, ghostAge + dt) : ghostAge + dt;
        ghostPower.value = reducedMotion ? 1 : Math.min(1, ghostAge * 3.4);
        const slide = Math.max(0, ghostAge - 1.5) ** 2 * 1.4;
        ghostSlide.value = reducedMotion ? 0 : slide;
        if (slide > (reducedMotion ? 0.01 : 1)) ghostAge = -1;
      }
      ghostGroup.visible = ghostAge >= 0;
      if (ghostGroup.visible) placeGhost();

      // Fogli: girando, a metà giro cambiano ingrediente. Il foglio della lastra alzata si fa avanti.
      for (const sheet of sheets) {
        const angle = sheet.turn.step(dt);
        if (!sheet.isSwapped && angle > Math.PI / 2) {
          sheet.isSwapped = true;
          sheet.face.userData.kind = sheet.next;
        }
        sheet.swing.group.rotation.y = sheet.isSwapped && sheet.turn.target > 0 ? angle - Math.PI : Math.max(0, angle);
        const plate = plates[PLATE_OF_KIND[sheet.face.userData.kind as 0 | 1 | 2]];
        sheet.step.target = plate && plate.position.y > 0.05 ? 1 : 0;
        const ahead = reducedMotion ? sheet.step.target : sheet.step.step(dt);
        // Il posto del foglio è ruotato: lo scorrimento resta lungo lo schermo.
        const angle0 = reducedMotion ? 0 : lean.value * (1 + sheet.high * 0.08) + Math.sin(time * 0.9 + sheet.high * 2) * 0.012;
        const swung = Math.sin(angle0) * sheet.high;
        sheet.piece.group.position.set(drift.value * Math.cos(sheet.yaw) + swung, (1 - Math.cos(angle0)) * sheet.high, drift.value * Math.sin(sheet.yaw));
        sheet.piece.group.rotation.z = angle0;
        // A metà giro si gonfia: il cambio di faccia si legge anche da lontano.
        sheet.swing.group.scale.setScalar(1 + ahead * 0.16 + Math.sin(clamp(angle, 0, Math.PI)) * 0.26);
      }
    },
    onImpact(origin, strength) {
      if (reducedMotion) return;
      impact.value.set(origin.x, origin.z, 0, 0);
      fright.kick(2.4 * strength);
      hopper.kick(3.6 * strength);
      lean.kick(clamp(-origin.x, -1, 1) * 0.5 * strength + 0.2 * strength);
      impactAge = 0.02 + (1 - strength) * 0.2;
    },
    onTap(name, point) {
      const range = RANGES.findIndex((r) => r.name === name);
      if (range >= 0) rebuild(range, point);
      else if (name.startsWith('foglio-')) flipSheet(Number(name.slice(7)) - 1);
      else if (name === 'sole') {
        sunAge = 0;
        emit({ type: 'sfx', id: 'dial_click', gain: 0.7, rate: 0.7 });
      } else if (name === 'treno') {
        if (reducedMotion) trainAt.value = trainAt.value === TRAIN_STOPS[0] ? TRAIN_STOPS[1] : TRAIN_STOPS[0];
        else trainAt.value = Math.max(trainAt.value > 9 ? -9 : trainAt.value, -9);
        trainSpeed = 6;
        emit({ type: 'sfx', id: 'medal_ring', gain: 0.5, rate: 1.5 });
      } else if (name === 'barca') {
        if (reducedMotion) sail.snap(sail.value < 0 ? 0 : -0.3);
        else {
          // Poca strada e molto sbandamento: la barca non deve sparire dietro l'oggetto.
          sail.kick(1.7);
          tilt.kick(3.6);
          hopper.kick(5);
        }
        emit({ type: 'sfx', id: 'wind_gust', gain: 0.6, rate: 1.2 });
      }
    },
    dispose() {
      land.map.dispose();
    },
  };
}
