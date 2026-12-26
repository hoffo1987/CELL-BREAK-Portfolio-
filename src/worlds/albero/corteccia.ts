import * as THREE from 'three/webgpu';
import {
  abs, cross, dFdx, dFdy, dot, exp, float, length, max, min, mix, mx_noise_float, mx_noise_vec3, normalize, positionView, smoothstep, vec3,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { linear } from './aria';

/**
 * La corteccia dell'ulivo. Ogni vertice sa da che parte cresce il ramo, così i solchi seguono il legno anche dove si biforca.
 * Attorno alla forca, dove la camera arriva a quaranta centimetri, un guscio più fitto è scolpito davvero, con lo stesso disegno
 * che poi la materia colora: per questo il rumore della scheda grafica è rifatto qui numero per numero.
 */

/** Il punto in cui il tronco si apre. */
export const FORK = new THREE.Vector3(0.247, -0.591, -0.559);

/** I disegni del legno, in onde per unità: attorno al ramo, e salendo. Più sono stirati, più i solchi si allungano e si intrecciano. */
type Weave = readonly [around: number, along: number];
/** I muscoli del tronco vecchio. */
const BULGE: Weave = [6.5, 1.1];
const FURROW: Weave = [16, 1.05];
/** Le screpolature che tagliano le creste. */
const SPLIT: Weave = [46, 9];
const FIBRE: Weave = [118, 5];
/** La grana del sughero: solo colore. */
const GRIT: Weave = [210, 60];
/** Chiazze e storture: larghe come una mano. */
const SLOW: Weave = [3.2, 1.6];
/** Quanto sono alti, in unità. */
const HIGH = { bulge: 0.014, furrow: 0.0098, split: 0.0034, fibre: 0.0017 };
/** Quanto il disegno lento storce i solchi. */
const WARP = 0.55;
/** Quanto sono ripidi i fianchi di un muscolo e di un solco. */
const STEEP = { bulge: 5, furrow: 9 };

/** Da che parte scorre il disegno salendo lungo il ramo: una direzione qualunque, purché non sia quella di un ramo vero. */
const DRIFT = new THREE.Vector3(0.48, 0.62, -0.62);
/** Fin dove arriva il guscio scolpito, e fin dove la venatura è quella misurata. */
export const REACH = 0.6;
const MEASURED = 0.48;
/** Quante volte si liscia il modello perché ogni ramo si chiuda sulla sua linea di mezzo. */
const COLLAPSE = 34;
/** Tronco e rami sono stati compressi ognuno per conto suo: sul taglio i punti uguali distano fino a due decimillesimi. */
const WELD = 4e-4;

const point = new THREE.Vector3();
const a = new THREE.Vector3();
const b = new THREE.Vector3();

type Triple = [x: number, y: number, z: number];

/**
 * Le linee di mezzo del legno attorno alla forca, misurate sul modello: prima il tronco, che scende, poi i rami, ognuno dopo quello da cui esce.
 * Da vicino la venatura si legge da qui, perché è liscia: quella ricavata dai vertici cambia a ogni triangolo, e i solchi si spezzerebbero.
 */
const LIMBS: readonly (readonly Triple[])[] = [
  [
    [0.247, -0.583, -0.56], [0.227, -0.711, -0.553], [0.225, -0.824, -0.573], [0.223, -0.92, -0.554],
    [0.213, -1.02, -0.518], [0.225, -1.121, -0.512], [0.237, -1.21, -0.514], [0.218, -1.3, -0.5],
  ],
  [
    [0.247, -0.583, -0.56], [0.363, -0.444, -0.485], [0.432, -0.384, -0.443], [0.499, -0.319, -0.393],
    [0.55, -0.257, -0.331], [0.603, -0.19, -0.272], [0.606, -0.115, -0.175],
  ],
  [[0.531, -0.293, -0.359], [0.608, -0.269, -0.405], [0.727, -0.221, -0.48], [0.839, -0.187, -0.55]],
  [[0.247, -0.583, -0.56], [0.145, -0.454, -0.669], [0.112, -0.351, -0.784], [0.033, -0.251, -0.865], [-0.06, -0.144, -0.831], [-0.109, 0, -0.698]],
  [[0.1, -0.335, -0.77], [-0.072, -0.208, -0.655], [-0.185, -0.161, -0.542], [-0.292, -0.14, -0.47]],
  [
    [0.247, -0.583, -0.56], [0.321, -0.48, -0.712], [0.351, -0.433, -0.799], [0.369, -0.389, -0.888],
    [0.382, -0.356, -0.995], [0.448, -0.305, -1.055], [0.458, -0.233, -1.125],
  ],
];
/** Quanto in fretta un ramo cede al vicino, allontanandosi: 1/unità. */
const HOLD = 55;

/** Un tratto di linea: da dove, verso dove, e a che altezza del ramo comincia. */
interface Bone {
  from: Triple;
  run: Triple;
  long: number;
  start: number;
}
const BONES: Bone[] = [];

/** La venatura in un punto: quanto dista dalla linea di mezzo, e a che altezza sta, contata dalla forca. Dove due rami si toccano sfuma. */
function strandAt(x: number, y: number, z: number): [x: number, y: number, z: number, up: number] {
  let [cx, cy, cz, up, total] = [0, 0, 0, 0, 0];
  for (const { from, run, long, start } of BONES) {
    const t = Math.min(1, Math.max(0, ((x - from[0]) * run[0] + (y - from[1]) * run[1] + (z - from[2]) * run[2]) / (long * long)));
    const [px, py, pz] = [from[0] + run[0] * t, from[1] + run[1] * t, from[2] + run[2] * t];
    const weight = Math.exp(-HOLD * Math.hypot(x - px, y - py, z - pz));
    cx += px * weight;
    cy += py * weight;
    cz += pz * weight;
    up += (start + Math.sign(start || 1) * long * t) * weight;
    total += weight;
  }
  return [x - cx / total, y - cy / total, z - cz / total, up / total];
}

LIMBS.forEach((line, limb) => {
  // Il tronco conta all'indietro, i rami in su; un ramo che esce da un altro comincia dall'altezza a cui esce.
  let start = limb === 0 ? -1e-6 : line[0]![0] === FORK.x ? 0 : strandAt(...line[0]!)[3];
  for (let i = 1; i < line.length; i++) {
    const [from, to] = [line[i - 1]!, line[i]!];
    const run: Triple = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const long = Math.hypot(...run);
    BONES.push({ from, run, long, start });
    start += limb === 0 ? -long : long;
  }
});

/** Più pezzi letti come uno: tronco e rami sono la stessa superficie, tagliata in due alla forca. */
interface Wood {
  position: THREE.BufferAttribute;
  normal: THREE.BufferAttribute;
  index: Uint32Array;
  /** Per ogni vertice, il primo che sta nello stesso punto. */
  same: Uint32Array;
}

function gather(pieces: readonly THREE.BufferGeometry[]): Wood {
  const join = (name: string): THREE.BufferAttribute =>
    new THREE.BufferAttribute(Float32Array.from(pieces.flatMap((piece) => {
      const from = piece.getAttribute(name);
      return Array.from({ length: from.count * 3 }, (_, i) => from.getComponent(Math.floor(i / 3), i % 3));
    })), 3);
  const position = join('position');
  let start = 0;
  const index = Uint32Array.from(pieces.flatMap((piece) => {
    const offset = start;
    start += piece.getAttribute('position').count;
    return Array.from(piece.getIndex()!.array, (v) => v + offset);
  }));
  // Un reticolo a caselle larghe quattro volte la tolleranza: per trovare un punto vicino se ne guardano al massimo otto.
  const cells = new Map<number, number[]>();
  const cellAt = (by: number): number => [a.x + (by & 1 ? WELD : -WELD), a.y + (by & 2 ? WELD : -WELD), a.z + (by & 4 ? WELD : -WELD)]
    .reduce((key, value) => key * 8192 + Math.floor(value / (WELD * 4)) + 4096, 0);
  const same = Uint32Array.from({ length: position.count }, (_, i) => {
    a.fromBufferAttribute(position, i);
    const around = new Set(Array.from({ length: 8 }, (_, by) => cellAt(by)));
    for (const cell of around) {
      const twin = cells.get(cell)?.find((j) => b.fromBufferAttribute(position, j).distanceTo(a) < WELD);
      if (twin !== undefined) return twin;
    }
    for (const cell of around) cells.set(cell, [...(cells.get(cell) ?? []), i]);
    return i;
  });
  return { position, normal: join('normal'), index, same };
}

/**
 * Lisciando il modello all'estremo ogni ramo si chiude sulla propria linea di mezzo. In `aGrain`: quanto un vertice dista da lì, che dice
 * a che punto del giro sta, e quanto la linea dista dalla forca, che dice a che altezza del ramo. Vicino alla forca valgono le linee misurate.
 */
export function combGrain(pieces: readonly THREE.BufferGeometry[]): void {
  const { position, index, same } = gather(pieces);
  const { count } = position;
  let core = Float32Array.from(position.array);
  for (let pass = 0; pass < COLLAPSE; pass++) {
    const sum = new Float32Array(count * 3);
    const links = new Uint16Array(count);
    for (let i = 0; i < index.length; i++) {
      const from = same[index[i]!]!;
      const to = same[index[i % 3 === 2 ? i - 2 : i + 1]!]!;
      for (let k = 0; k < 3; k++) {
        sum[from * 3 + k]! += core[to * 3 + k]!;
        sum[to * 3 + k]! += core[from * 3 + k]!;
      }
      links[from]!++;
      links[to]!++;
    }
    core = sum.map((value, i) => value / Math.max(1, links[Math.floor(i / 3)]!));
  }
  let start = 0;
  for (const piece of pieces) {
    const length = piece.getAttribute('position').count;
    const grain = new Float32Array(length * 4);
    for (let i = 0; i < length; i++) {
      a.fromArray(core, same[start + i]! * 3);
      point.fromBufferAttribute(position, start + i);
      const far = THREE.MathUtils.smoothstep(point.distanceTo(FORK), MEASURED, REACH);
      const near = strandAt(point.x, point.y, point.z);
      const rough = [point.x - a.x, point.y - a.y, point.z - a.z, a.distanceTo(FORK)];
      near.forEach((value, k) => (grain[i * 4 + k] = value + (rough[k]! - value) * far));
    }
    piece.setAttribute('aGrain', new THREE.BufferAttribute(grain, 4));
    start += length;
  }
}

/** Per i pezzi che non sono legno: la materia è una sola e l'attributo lo vuole comunque. */
export function plainGrain(geometry: THREE.BufferGeometry): void {
  geometry.setAttribute('aGrain', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 4), 4));
}

// ------------------------------------------------------------------ lo stesso rumore, sul processore

const roll = (x: number, by: number): number => (x << by) | (x >>> (32 - by));

/** Il numero a caso di un nodo del reticolo: i tre canali stanno nei suoi primi tre byte. */
function knot(x: number, y: number, z: number): number {
  const seed = (0xdeadbeef + 25) | 0;
  let [p, q, r] = [(seed + x) | 0, (seed + y) | 0, (seed + z) | 0];
  r = ((r ^ q) - roll(q, 14)) | 0;
  p = ((p ^ r) - roll(r, 11)) | 0;
  q = ((q ^ p) - roll(p, 25)) | 0;
  r = ((r ^ q) - roll(q, 16)) | 0;
  p = ((p ^ r) - roll(r, 4)) | 0;
  q = ((q ^ p) - roll(p, 14)) | 0;
  return ((r ^ q) - roll(q, 24)) | 0;
}

const slant = (h: number, x: number, y: number, z: number): number => {
  const k = h & 15;
  const u = k < 8 ? x : y;
  const v = k < 4 ? y : k === 12 || k === 14 ? x : z;
  return (k & 1 ? -u : u) + (k & 2 ? -v : v);
};

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** `mx_noise_vec3`, conto per conto. */
function noise([x, y, z]: Triple): Triple {
  const [ix, iy, iz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [fx, fy, fz] = [x - ix, y - iy, z - iz];
  const [u, v, w] = [fade(fx), fade(fy), fade(fz)];
  const sum: Triple = [0, 0, 0];
  for (let c = 0; c < 8; c++) {
    const [i, j, k] = [c & 1, (c >> 1) & 1, c >> 2];
    const h = knot(ix + i, iy + j, iz + k);
    const weight = (i ? u : 1 - u) * (j ? v : 1 - v) * (k ? w : 1 - w) * 0.982;
    for (let n = 0; n < 3; n++) sum[n]! += slant(h >>> (n * 8), fx - i, fy - j, fz - k) * weight;
  }
  return sum;
}

const wovenAt = ([x, y, z, up]: readonly [number, number, number, number], [around, along]: Weave): Triple => [
  x * around + DRIFT.x * up * along, y * around + DRIFT.y * up * along, z * around + DRIFT.z * up * along,
];

// ------------------------------------------------------------------ guscio scolpito

/** Da dove il guscio comincia a sparire sotto la corteccia liscia. */
const FULL = 0.47;
/** I lati più lunghi di così si dividono: una dozzina di pixel nel primo piano più stretto. */
const EDGE = 0.012;
/** Numeri per vertice mentre si divide: punto, normale, venatura. */
const STRIDE = 10;

/** Il legno vicino alla forca, diviso e scolpito. Va appoggiato sopra: ai bordi rientra sotto l'originale. `aFondo` = 1 sulle creste, 0 nelle valli. */
export function carve(pieces: readonly THREE.BufferGeometry[], eyes: readonly THREE.Vector3[]): THREE.BufferGeometry {
  const { position, normal, index, same } = gather(pieces);
  const grains = pieces.flatMap((piece) => Array.from(piece.getAttribute('aGrain').array));
  const points: number[] = [];
  const kept = new Map<number, number>();
  const take = (v: number): number => {
    const i = same[v]!;
    let at = kept.get(i);
    if (at !== undefined) return at;
    at = points.length / STRIDE;
    for (const from of [position, normal]) points.push(from.getX(i), from.getY(i), from.getZ(i));
    for (let k = 0; k < 4; k++) points.push(grains[i * 4 + k]!);
    kept.set(i, at);
    return at;
  };
  let faces: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i]!, index[i + 1]!, index[i + 2]!];
    point.fromBufferAttribute(position, corners[0]!);
    if (point.distanceTo(FORK) > REACH) continue;
    a.fromBufferAttribute(normal, corners[0]!);
    // Le facce che nessuna inquadratura può vedere restano fuori.
    if (!eyes.some((eye) => b.copy(eye).sub(point).normalize().dot(a) > -0.35)) continue;
    faces.push(...corners.map(take));
  }

  // Ogni lato decide da solo se dividersi, così due facce vicine sono sempre d'accordo e non si aprono fessure.
  for (let isDone = false; !isDone; ) {
    isDone = true;
    const middle = new Map<number, number>();
    const split = (i: number, j: number): number => {
      const value = (v: number, k: number): number => points[v * STRIDE + k]!;
      if (Math.hypot(value(i, 0) - value(j, 0), value(i, 1) - value(j, 1), value(i, 2) - value(j, 2)) < EDGE) return -1;
      const key = Math.min(i, j) * 4e6 + Math.max(i, j);
      let at = middle.get(key);
      if (at !== undefined) return at;
      at = points.length / STRIDE;
      // Il punto di mezzo si appoggia alla curva che le due normali descrivono, non alla corda.
      const lift = [0, 0];
      [i, j].forEach((v, side) => {
        for (let k = 0; k < 3; k++) lift[side]! += ((value(i, k) + value(j, k)) / 2 - value(v, k)) * value(v, 3 + k);
      });
      const fresh = Array.from({ length: STRIDE }, (_, k) => (value(i, k) + value(j, k)) / 2);
      const long = Math.hypot(fresh[3]!, fresh[4]!, fresh[5]!) || 1;
      for (let k = 0; k < 3; k++) {
        fresh[k]! -= (lift[0]! * value(i, 3 + k) + lift[1]! * value(j, 3 + k)) * 0.375;
        fresh[3 + k]! /= long;
      }
      points.push(...fresh);
      middle.set(key, at);
      return at;
    };
    const finer: number[] = [];
    for (let i = 0; i < faces.length; i += 3) {
      let corners = [faces[i]!, faces[i + 1]!, faces[i + 2]!] as const;
      let cuts = [split(corners[0], corners[1]), split(corners[1], corners[2]), split(corners[2], corners[0])] as const;
      const count = cuts.filter((cut) => cut >= 0).length;
      if (count === 0) {
        finer.push(...corners);
        continue;
      }
      isDone = false;
      // Si gira il triangolo finché il lato intero, o l'unico tagliato, sta dove serve.
      while (count < 3 && (count === 1 ? cuts[0] < 0 : cuts[2] >= 0)) {
        corners = [corners[1], corners[2], corners[0]];
        cuts = [cuts[1], cuts[2], cuts[0]];
      }
      const [p, q, r] = corners;
      const [pq, qr, rp] = cuts;
      if (count === 3) finer.push(p, pq, rp, pq, q, qr, rp, qr, r, pq, qr, rp);
      else if (count === 2) finer.push(p, pq, r, pq, q, qr, pq, qr, r);
      else finer.push(p, pq, r, pq, q, r);
    }
    faces = finer;
  }

  const count = points.length / STRIDE;
  const at = new Float32Array(count * 3);
  const swollen = new Float32Array(count * 3);
  const strands = new Float32Array(count * 4);
  const crest = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const [x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0, ...rest] = points.slice(i * STRIDE, (i + 1) * STRIDE);
    const off = Math.hypot(x - FORK.x, y - FORK.y, z - FORK.z);
    const near = 1 - THREE.MathUtils.smoothstep(off, FULL, REACH - 0.03);
    // Ogni punto nuovo rilegge la sua venatura: a mezza strada tra due vertici non è la media delle loro.
    const grain = (off < MEASURED ? strandAt(x, y, z) : rest) as ReturnType<typeof strandAt>;
    const slow = noise(wovenAt(grain, SLOW));
    const bulge = 1 - Math.exp(-Math.abs(noise(wovenAt(grain, BULGE))[0]) * STEEP.bulge);
    const [n, m, k] = noise(wovenAt(grain, FURROW).map((value, axis) => value + slow[axis]! * WARP) as Triple);
    const furrow = (1 - Math.exp(-Math.min(Math.abs(n), Math.abs(m)) * STEEP.furrow)) * (k * 0.5 + 0.85);
    // Ai bordi del guscio tutto rientra di un capello, e la giuntura sparisce.
    const lift = (bulge - 0.5) * HIGH.bulge * near - 0.0035 * (1 - near);
    const deep = lift + (furrow - 0.75) * HIGH.furrow * near;
    swollen.set([x + nx * lift, y + ny * lift, z + nz * lift], i * 3);
    at.set([x + nx * deep, y + ny * deep, z + nz * deep], i * 3);
    strands.set(grain, i * 4);
    crest[i] = 1 + (bulge - 1) * near;
  }
  const shell = new THREE.BufferGeometry();
  shell.setIndex(faces);
  // La normale è quella dei muscoli: i solchi, più stretti, li piega la materia pixel per pixel.
  shell.setAttribute('position', new THREE.BufferAttribute(swollen, 3));
  shell.computeVertexNormals();
  shell.setAttribute('position', new THREE.BufferAttribute(at, 3));
  shell.setAttribute('aGrain', new THREE.BufferAttribute(strands, 4));
  shell.setAttribute('aFondo', new THREE.BufferAttribute(crest, 1));
  return shell;
}

// ------------------------------------------------------------------ materia

export interface Skin {
  color: Vec3Node;
  /** Quanto cambia il rilievo, in unità della scena, passando al pixel di fianco e a quello sopra. */
  slope: readonly [aside: FloatNode, above: FloatNode];
}

const woven = (grain: Vec4Node, [around, along]: Weave): Vec3Node =>
  grain.xyz.mul(around).add(vec3(DRIFT.x, DRIFT.y, DRIFT.z).mul(grain.w.mul(along))) as unknown as Vec3Node;

/** Il disegno in un pixel, in quello di fianco e in quello sopra: le derivate pronte valgono per quadretti di due pixel, e i solchi verrebbero a puntini. */
function around<T>(at: Vec3Node, read: (at: Vec3Node) => T): readonly [here: T, beside: T, above: T] {
  return [read(at), read(at.add(dFdx(at)) as unknown as Vec3Node), read(at.add(dFdy(at)) as unknown as Vec3Node)];
}

/** `hollow`: 0 nelle valli fra i muscoli del tronco, 1 sulle creste. */
export function barkSkin(grain: Vec4Node, hollow: FloatNode = float(1) as unknown as FloatNode): Skin {
  const slow = mx_noise_vec3(woven(grain, SLOW)).toVar();
  const path = woven(grain, FURROW).add(slow.mul(WARP)).toVar() as unknown as Vec3Node;
  // I solchi stanno dove uno di due disegni lunghi passa per lo zero: si incrociano di sbieco, e in mezzo restano creste a losanga.
  const [here, beside, above] = around(path, (at) => mx_noise_vec3(at).toVar());
  // Un solco più stretto di un pixel si arrotonda; quando sono più fitti dei pixel ne resta la media, senza brulichio.
  const tight = abs(beside.sub(here)).add(abs(above.sub(here))).toVar();
  const blur = tight.mul(tight).toVar();
  const legible = smoothstep(0.3, 0.9, max(tight.x, tight.y)).oneMinus().toVar();
  const ridge = (n: THREE.Node<'vec3'>): FloatNode => {
    const soft = n.xy.mul(n.xy).add(blur.xy).sqrt() as unknown as Vec2Node;
    return exp(min(soft.x, soft.y).mul(-STEEP.furrow)).oneMinus().mul(n.z.mul(0.5).add(0.85)) as unknown as FloatNode;
  };
  const high = ridge(here).toVar();
  const lines = (weave: Weave, shape: (thread: FloatNode, blur: FloatNode) => FloatNode): { here: FloatNode; aside: FloatNode; above: FloatNode } => {
    const [mid, right, up] = around(woven(grain, weave).add(path.mul(0.8)).toVar() as unknown as Vec3Node, (at) => mx_noise_float(at).toVar());
    const thin = abs(right.sub(mid)).add(abs(up.sub(mid))).toVar();
    const isClear = smoothstep(0.35, 0.9, thin).oneMinus().toVar();
    const of = (thread: THREE.Node): FloatNode => shape(thread as unknown as FloatNode, thin.mul(thin) as unknown as FloatNode);
    const center = of(mid).toVar();
    const step = (thread: THREE.Node): FloatNode => of(thread).sub(center).mul(isClear) as unknown as FloatNode;
    return { here: mix(0.45, center, isClear).toVar() as unknown as FloatNode, aside: step(right), above: step(up) };
  };
  const rope = lines(FIBRE, (thread, thin) => thread.mul(thread).add(thin).sqrt().oneMinus().max(0).pow(3) as unknown as FloatNode);
  const crack = lines(SPLIT, (thread, thin) => exp(thread.mul(thread).add(thin).sqrt().mul(-13)) as unknown as FloatNode);
  const slope = (n: THREE.Node<'vec3'>, way: 'aside' | 'above'): FloatNode =>
    ridge(n).sub(high).mul(legible).mul(HIGH.furrow).add(rope[way].mul(HIGH.fibre)).sub(crack[way].mul(high).mul(HIGH.split)) as unknown as FloatNode;

  const patch = slow.z.add(slow.x.mul(0.4)).toVar();
  // Dove la scorza si sfoglia le fibre si aprono in fessure sottili e scure, e tutto è macchiettato.
  const torn = rope.here.sub(0.62).max(0).mul(2.4).mul(smoothstep(-0.25, 0.3, patch.negate())).toVar();
  const grit = mx_noise_float(woven(grain, GRIT)).mul(smoothstep(0.25, 0.8, length(dFdx(grain.xyz)).mul(GRIT[0])).oneMinus()).toVar();
  const top = mix(0.6, high, legible).toVar();
  const lichen = smoothstep(0.12, 0.5, patch.add(rope.here.mul(0.2)).sub(0.05)).mul(top);
  const wood = mix(linear('#544840'), linear('#a89a88'), top.mul(0.45).add(rope.here.mul(0.3)).add(patch.mul(0.45)).clamp(0, 1));
  const aged = mix(wood, linear('#a3a27c'), lichen.mul(0.55));
  // In fondo ai solchi la luce non arriva: lì il legno è bruno, non grigio.
  const depth = mix(vec3(0.17, 0.12, 0.09), vec3(1), smoothstep(0.08, 0.72, top)).mul(crack.here.mul(-0.62).add(1.08)).mul(hollow.mul(0.6).add(0.4))
    .mul(torn.mul(-0.75).add(1).max(0.25)).mul(grit.mul(0.42).add(1));
  return { color: aged.mul(depth) as unknown as Vec3Node, slope: [slope(beside, 'aside'), slope(above, 'above')] };
}

/** Piega la normale secondo il rilievo. `normal` in spazio camera. */
export function emboss(normal: Vec3Node, [aside, above]: Skin['slope']): Vec3Node {
  const right = dFdx(positionView);
  const up = dFdy(positionView);
  const across = cross(up, normal);
  const along = cross(normal, right);
  const area = dot(right, across).toVar();
  const slope = across.mul(aside).add(along.mul(above)).mul(area.sign()).div(max(area.abs(), float(1e-9))).toVar();
  // Di taglio il conto esplode e lascia puntini accesi: la pendenza ha un tetto, e sul bordo la normale torna liscia.
  const steep = length(slope).max(1e-4);
  const kept = steep.min(1.3).div(steep).mul(smoothstep(0.08, 0.42, normal.z));
  return normalize(normal.sub(slope.mul(kept))) as unknown as Vec3Node;
}
