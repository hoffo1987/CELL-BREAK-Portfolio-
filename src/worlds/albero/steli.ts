import * as THREE from 'three/webgpu';
import {
  attribute, cos, dot, float, Fn, fwidth, length, max, mix, normalize, positionLocal, pow, sin, smoothstep, step, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, glowThrough, lampLight } from './aria';
import { spin } from './posa';
import { WIND } from './ripresa';

/** Piante vere, una per una, dove la camera arriva a pochi centimetri: fili, spighe, code di lepre, papaveri, margherite. */

type Rgb = readonly [r: number, g: number, b: number];
type Vec = [x: number, y: number, z: number];

/** Dove cresce una pianta: ogni pezzo che la compone passa da qui. */
interface Plant {
  root: THREE.Vector3;
  turn: number;
  /** Altezza: chi sta in cima si piega di più. */
  height: number;
  phase: number;
}

const ink = (hex: string): Rgb => {
  const { r, g, b } = new THREE.Color(hex);
  return [r, g, b];
};
const blend = (from: Rgb, to: Rgb, k: number): Rgb => [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k];

const GREEN = ink('#2f3f17');
const LEAF = ink('#6f8a2c');
const STRAW = ink('#c08f3c');
const CREAM = ink('#f3e2b4');
const GRAIN = ink('#b98a3a');
const POPPY = ink('#ea2f12');
const POPPY_DARK = ink('#3a0a10');
const PETAL = ink('#f6ecd8');
const YOLK = ink('#e29a18');

/** Raccoglie tutte le piante di un posto in un solo mesh. */
export class Bouquet {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly tint: number[] = [];
  private readonly root: number[] = [];
  /** Dove si è lungo la larghezza di un filo, -1..1: serve alle nervature. Zero per tutto il resto. */
  private readonly width: number[] = [];
  private readonly index: number[] = [];
  private seed: number;

  constructor(
    seed: number,
    private readonly heightAt: (x: number, z: number) => number,
  ) {
    this.seed = seed;
  }

  random(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /** A caso tra due valori. */
  between(low: number, high: number): number {
    return low + (high - low) * this.random();
  }

  plant(x: number, z: number, height: number, turn = this.random() * Math.PI * 2): Plant {
    return { root: new THREE.Vector3(x, this.heightAt(x, z) - 0.004, z), turn, height, phase: this.random() * 6.28 };
  }

  /** Una pezza curva di `nu` per `nv` caselle. `clear`: quanta luce la attraversa, 0-1; 1 = peluria, accesa da ogni lato. */
  private patch(plant: Plant, nu: number, nv: number, shape: (u: number, v: number) => Vec, paint: (u: number, v: number) => Rgb, clear: number, isBlade = false): void {
    const start = this.position.length / 3;
    const cosine = Math.cos(plant.turn);
    const sine = Math.sin(plant.turn);
    const points: Vec[] = [];
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const [x, y, z] = shape(i / nu, j / nv);
        points.push([x * cosine + z * sine, y, -x * sine + z * cosine]);
      }
    }
    const at = (i: number, j: number): Vec => points[Math.min(nv, Math.max(0, j)) * (nu + 1) + Math.min(nu, Math.max(0, i))]!;
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const [x, y, z] = at(i, j);
        const [ax, ay, az] = at(i + 1, j).map((value, k) => value - at(i - 1, j)[k]!) as Vec;
        const [bx, by, bz] = at(i, j + 1).map((value, k) => value - at(i, j - 1)[k]!) as Vec;
        const [nx, ny, nz] = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
        const long = Math.hypot(nx, ny, nz) || 1;
        this.vertex(plant, x, y, z, [nx / long, ny / long, nz / long], paint(i / nu, j / nv), clear, isBlade ? (i / nu) * 2 - 1 : 0);
        if (i === nu || j === nv) continue;
        const v = start + j * (nu + 1) + i;
        this.index.push(v, v + 1, v + nu + 1, v + 1, v + nu + 2, v + nu + 1);
      }
    }
  }

  private vertex({ root, height, phase }: Plant, x: number, y: number, z: number, normal: Vec, color: Rgb, clear: number, across = 0): void {
    this.position.push(root.x + x, root.y + y, root.z + z);
    this.normal.push(normal[0], normal[1], normal[2], clear);
    this.tint.push(color[0], color[1], color[2], Math.min(1, Math.max(0, y / height)));
    this.root.push(root.x, root.y, root.z, phase);
    this.width.push(across);
  }

  /** Un pelo: un solo triangolo, da `from` lungo `to`. */
  private hair(plant: Plant, from: Vec, to: Vec, width: number, color: Rgb, clear = 1): void {
    const start = this.position.length / 3;
    const cosine = Math.cos(plant.turn);
    const sine = Math.sin(plant.turn);
    const turn = ([x, y, z]: Vec): Vec => [x * cosine + z * sine, y, -x * sine + z * cosine];
    const angle = this.random() * Math.PI;
    const side: Vec = [Math.cos(angle) * width, 0, Math.sin(angle) * width];
    const beside = (k: number): Vec => [from[0] + side[0] * k, from[1], from[2] + side[2] * k];
    const corners: Vec[] = [beside(-1), beside(1), [from[0] + to[0], from[1] + to[1], from[2] + to[2]]];
    for (const corner of corners) this.vertex(plant, ...turn(corner), [0, 1, 0], color, clear);
    this.index.push(start, start + 1, start + 2);
  }

  /** Un gambo che sale e si incurva di lato. Restituisce la curva, per attaccarci il resto. */
  private stem(plant: Plant, bow: number, radius: number, low: Rgb, high: Rgb, tall = plant.height): (t: number) => Vec {
    const curve = (t: number): Vec => [bow * t ** 2.2, tall * (t - Math.abs(bow / tall) * 0.24 * t ** 3), bow * 0.2 * Math.sin(t * 3)];
    this.patch(plant, 3, 5, (u, v) => {
      const [x, y, z] = curve(v);
      const angle = u * Math.PI * 2;
      const r = radius * (1.25 - v * 0.6);
      return [x + Math.cos(angle) * r, y, z + Math.sin(angle) * r];
    }, (_, v) => blend(low, high, v), 0.25);
    return curve;
  }

  /** `dry`: 0 = verde pieno, 1 = paglia. */
  blade(plant: Plant, width: number, arc: number, dry = this.random()): void {
    const { height } = plant;
    const twist = this.between(-0.9, 0.9);
    const low = blend(GREEN, STRAW, dry * 0.3);
    const high = blend(LEAF, STRAW, dry);
    const long = height * 1.12;
    this.patch(plant, 2, 7, (u, v) => {
      const angle = arc * v;
      const half = width * (1 - v ** 2.3) * (0.5 + 0.5 * Math.min(1, v * 5));
      const across = (u - 0.5) * 2 * half;
      const fold = (1 - Math.abs(u - 0.5) * 2) * half * -0.55;
      const x = (long * (1 - Math.cos(angle))) / arc + Math.cos(angle) * fold + Math.sin(twist * v) * across * Math.cos(angle);
      return [x, (long * Math.sin(angle)) / arc - Math.sin(angle) * fold - Math.sin(twist * v) * across * Math.sin(angle), Math.cos(twist * v) * across];
    }, (_, v) => blend(low, high, Math.min(1, v * 1.35)), 0.82, true);
  }

  /** Coda di lepre: un batuffolo che in controluce diventa un lume. */
  hareTail(plant: Plant): void {
    const curve = this.stem(plant, plant.height * this.between(0.06, 0.24), 0.0011, LEAF, STRAW);
    const tip = curve(1);
    const long = this.between(0.021, 0.029);
    const fat = long * 0.36;
    this.patch(plant, 6, 5, (u, v) => {
      const r = fat * Math.sin(Math.PI * (0.06 + v * 0.9)) ** 0.7;
      return [tip[0] + Math.cos(u * Math.PI * 2) * r, tip[1] + (v - 0.08) * long, tip[2] + Math.sin(u * Math.PI * 2) * r];
    }, (_, v) => blend(GRAIN, CREAM, 0.35 + v * 0.4), 0.7);
    for (let i = 0; i < 110; i++) {
      const v = this.random();
      const angle = this.random() * Math.PI * 2;
      const r = fat * Math.sin(Math.PI * (0.06 + v * 0.9)) ** 0.7;
      const out = this.between(0.5, 1.1) * fat;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const root: Vec = [tip[0] + c * r * 0.8, tip[1] + (v - 0.08) * long, tip[2] + s * r * 0.8];
      this.hair(plant, root, [c * out, long * this.between(0.18, 0.42), s * out], 0.00028, CREAM);
    }
  }

  /** Orzo selvatico: due file di chicchi e le reste lunghe, che trattengono la luce. */
  barley(plant: Plant): void {
    const curve = this.stem(plant, plant.height * this.between(0.1, 0.34), 0.0013, LEAF, STRAW);
    const grains = 16;
    for (let i = 0; i < grains; i++) {
      const t = 0.76 + (0.24 * i) / (grains - 1);
      const [x, y, z] = curve(t);
      const side = i % 2 ? 1 : -1;
      const size = 0.0105 * (1.1 - Math.abs(i / grains - 0.4) * 0.8);
      this.patch(plant, 3, 3, (u, v) => {
        const r = size * 0.2 * Math.sin(Math.PI * Math.min(0.98, 0.08 + v * 0.9));
        return [x + side * (v * size * 0.45 + 0.0012) + Math.cos(u * 6.283) * r, y + v * size, z + Math.sin(u * 6.283) * r];
      }, (_, v) => blend(GRAIN, CREAM, v * 0.5), 0.5);
      for (const spread of [0.7, 1.25]) {
        const awn: Vec = [side * this.between(0.006, 0.013) * spread, this.between(0.036, 0.055), this.between(-0.009, 0.009)];
        this.hair(plant, [x + side * size * 0.45, y + size * 0.8, z], awn, 0.00042, STRAW);
      }
    }
  }

  /** Avena: rametti sottili che si aprono a ombrello e ricadono, con le glume appese in fondo. */
  oat(plant: Plant): void {
    const curve = this.stem(plant, plant.height * this.between(0.12, 0.3), 0.0012, LEAF, STRAW);
    const branches = 13;
    for (let i = 0; i < branches; i++) {
      const t = 0.56 + (0.43 * i) / (branches - 1);
      const [x, y, z] = curve(t);
      const angle = i * 2.4 + this.random();
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const reach = 0.05 * (1.12 - t) * 1.7 + 0.005;
      const branch = (v: number): Vec => [x + cos * reach * v, y + reach * (0.95 * v - 1.15 * v ** 2.6), z + sin * reach * v];
      this.patch(plant, 1, 5, (u, v) => {
        const [bx, by, bz] = branch(v);
        const half = (u - 0.5) * 0.0011 * (1.25 - v * 0.6);
        return [bx - sin * half, by + half * 0.4, bz + cos * half];
      }, () => STRAW, 0.6);
      const end = branch(1);
      for (const side of [-1, 1]) {
        this.patch(plant, 2, 4, (u, v) => {
          const half = 0.0025 * Math.sin(Math.PI * Math.min(1, 0.06 + v * 0.94)) ** 0.8;
          const open = side * (0.0004 + 0.0042 * v * v);
          return [end[0] + cos * (open + 0.0012 * v) - (u - 0.5) * 2 * half * sin, end[1] - v * 0.0135, end[2] + sin * (open + 0.0012 * v) + (u - 0.5) * 2 * half * cos];
        }, (_, v) => blend(STRAW, CREAM, 0.55 - v * 0.4), 0.9, true);
      }
      // La resta: un pelo scuro che esce dalle glume.
      this.hair(plant, [end[0], end[1] - 0.009, end[2]], [cos * 0.007, -0.0145, sin * 0.007], 0.0002, GRAIN, 0.4);
    }
  }

  poppy(plant: Plant, size = 0.021): void {
    const curve = this.stem(plant, plant.height * this.between(-0.16, 0.2), 0.0011, GREEN, LEAF);
    const [x, y, z] = curve(1);
    for (let i = 0; i < 22; i++) {
      const at = curve(this.between(0.25, 0.97));
      const angle = this.random() * Math.PI * 2;
      this.hair(plant, at, [Math.cos(angle) * 0.0042, 0.0014, Math.sin(angle) * 0.0042], 0.00016, CREAM);
    }
    for (let k = 0; k < 4; k++) {
      const face = (k * Math.PI) / 2 + this.between(-0.16, 0.16);
      const big = size * (k % 2 ? 0.93 : 1.06);
      const ruffle = this.random() * 6;
      // I petali di sotto stanno più aperti, quelli di sopra chiudono la coppa.
      const open = k % 2 ? 0.98 : 0.74;
      this.patch(plant, 7, 5, (u, v) => {
        const angle = face + (u - 0.5) * 2.05 * (0.35 + 0.65 * Math.min(1, v * 1.7));
        const rim = big * (1 - 0.16 * Math.abs(u - 0.5) ** 2 * 4);
        const lean = open * (0.45 + 0.55 * v);
        const wave = v * v * big;
        const r = rim * v * Math.sin(lean) + wave * 0.045 * Math.sin(u * 13 + ruffle);
        return [x + Math.cos(angle) * r, y + rim * v * Math.cos(lean) + wave * 0.06 * Math.cos(u * 10 + ruffle), z + Math.sin(angle) * r];
      }, (u, v) => blend(v < 0.3 ? POPPY_DARK : POPPY, POPPY_DARK, Math.abs(Math.sin(u * 22)) * 0.12), 0.94);
    }
    this.patch(plant, 5, 3, (u, v) => {
      const r = size * 0.17 * Math.sin(Math.PI * (0.12 + v * 0.6));
      return [x + Math.cos(u * 6.283) * r, y + v * size * 0.36, z + Math.sin(u * 6.283) * r];
    }, () => GREEN, 0.1);
    for (let i = 0; i < 26; i++) {
      const angle = this.random() * Math.PI * 2;
      const out = size * this.between(0.18, 0.34);
      this.hair(plant, [x, y + size * 0.06, z], [Math.cos(angle) * out, size * this.between(0.2, 0.36), Math.sin(angle) * out], 0.0003, POPPY_DARK, 0.2);
    }
  }

  daisy(plant: Plant): void {
    const curve = this.stem(plant, plant.height * this.between(-0.2, 0.2), 0.0009, GREEN, LEAF);
    const [x, y, z] = curve(1);
    const size = this.between(0.0095, 0.0125);
    const petals = 13;
    for (let k = 0; k < petals; k++) {
      const face = (k / petals) * Math.PI * 2;
      const droop = this.between(-0.1, 0.55);
      this.patch(plant, 2, 3, (u, v) => {
        const half = size * 0.17 * Math.sin(Math.PI * Math.min(0.9, 0.18 + v * 0.8));
        const r = size * (0.24 + v * 0.8);
        const across = (u - 0.5) * 2 * half;
        return [x + Math.cos(face) * r - Math.sin(face) * across, y + size * (0.12 - droop * v * v * 0.5), z + Math.sin(face) * r + Math.cos(face) * across];
      }, () => PETAL, 0.86);
    }
    this.patch(plant, 7, 3, (u, v) => {
      const r = size * 0.32 * Math.cos((v * Math.PI) / 2);
      return [x + Math.cos(u * 6.283) * r, y + size * (0.08 + Math.sin((v * Math.PI) / 2) * 0.2), z + Math.sin(u * 6.283) * r];
    }, () => YOLK, 0.3);
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const bytes = (values: number[], scale: number): Int8Array => Int8Array.from(values, (value) => Math.round(value * scale));
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('aNormale', new THREE.BufferAttribute(bytes(this.normal, 127), 4, true));
    geometry.setAttribute('aTinta', new THREE.Float32BufferAttribute(this.tint, 4));
    geometry.setAttribute('aPiede', new THREE.Float32BufferAttribute(this.root, 4));
    geometry.setAttribute('aFilo', new THREE.Float32BufferAttribute(this.width, 1));
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** Una sola materia per tutte: controluce attraverso petali e fili, peluria accesa, il basso nell'ombra. */
export function plantMaterial(air: Aria): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const vNormal = varying(vec4(0), 'vPiantaN') as unknown as Vec4Node;
  const tint = varying(attribute<'vec4'>('aTinta', 'vec4')) as unknown as Vec4Node;

  material.positionNode = Fn(() => {
    const foot = attribute<'vec4'>('aPiede', 'vec4');
    const normal = attribute<'vec4'>('aNormale', 'vec4');
    const h = attribute<'vec4'>('aTinta', 'vec4').w;
    const { force, recoil } = air.gustAt(foot.xz as unknown as Vec2Node);
    const breeze = sin(air.timeNode.mul(1.7).add(foot.w)).mul(0.07).add(sin(air.timeNode.mul(4.1).add(foot.w.mul(3))).mul(0.018));
    const flutter = sin(air.timeNode.mul(27).add(foot.w.mul(7))).mul(force).mul(0.07);
    const wind = vec2(WIND.x, WIND.y).mul(force.mul(0.95).sub(recoil).add(breeze).add(flutter));
    const bend = wind.add(air.touch(foot.xz as unknown as Vec2Node).mul(1.5)).toVar();
    const size = length(bend).max(1e-4).toVar();
    const axis = vec3(bend.y.div(size), 0, bend.x.div(size).negate()).toVar();
    const angle = size.mul(h.pow(0.8)).min(1.5).negate().toVar();
    // Tutta la pianta gira attorno al piede, la cima più del fusto: così un fiore resta un fiore anche a terra.
    const spun = spin(axis as unknown as Vec3Node, angle as unknown as FloatNode);
    vNormal.assign(vec4(spun(normal.xyz as unknown as Vec3Node), normal.w));
    return foot.xyz.add(spun(positionLocal.sub(foot.xyz) as unknown as Vec3Node));
  })() as unknown as Vec3Node;

  const ray = normalize(air.place.sub(air.eyeNode)).toVar();
  const raw = normalize(vNormal.xyz.add(vec3(0, 1e-4, 0))).toVar();
  const normal = raw.mul(step(0, dot(raw, ray)).mul(-2).add(1)).toVar();
  const facing = dot(normal, air.sunNode).toVar();
  // Le nervature corrono lungo il filo: in controluce sono righe più scure, con la costa in mezzo. Da lontano si perdono.
  const width = varying(attribute<'float'>('aFilo', 'float')) as unknown as FloatNode;
  const isFine = smoothstep(0.02, 0.09, fwidth(width)).oneMinus();
  const spine = smoothstep(0.02, 0.16, width.abs()).oneMinus().mul(step(1e-4, fwidth(width)));
  const veins = cos(width.mul(34)).mul(0.5).add(0.5).mul(isFine).mul(0.3).add(spine.mul(0.35)).toVar();
  const clear = vNormal.w.mul(veins.oneMinus());
  const isHair = step(0.98, vNormal.w);
  const deep = mix(float(0.1), 1, smoothstep(0.02, 0.75, tint.w));
  const across = facing.negate().max(0).mul(glowThrough(air, 5).mul(2.5).add(0.3)).mul(clear);
  const direct = facing.max(0).mul(0.75);
  const fuzz = glowThrough(air, 7).mul(3).add(0.25);
  const lit = mix(across.add(direct), fuzz, isHair);
  const gleam = pow(max(dot(normalize(air.sunNode.sub(ray)), normal), 0), 34).mul(0.5).mul(isHair.oneMinus());
  const sky = air.color.ambient.mul(normal.y.mul(0.5).add(0.62)).mul(1.5);
  const bounce = air.color.sun.mul(max(dot(normal, air.bounceNode.xyz).mul(0.8).add(0.2), 0)).mul(air.bounceNode.w);
  const near = lampLight(air, normal as unknown as Vec3Node);
  material.colorNode = vec4(tint.xyz.mul(air.color.sun.mul(lit).mul(2.1).add(sky).add(bounce).add(near)).add(air.color.sun.mul(gleam)).mul(deep), 1);
  return material;
}
