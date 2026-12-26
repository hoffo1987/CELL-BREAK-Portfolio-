import * as THREE from 'three/webgpu';
import {
  abs, attribute, cos, dot, exp, float, Fn, fract, fwidth, max, mix, modelWorldMatrix, mx_noise_float, normalize, positionLocal, pow, sin,
  smoothstep, step, varying, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, glowThrough } from './aria';
import { bounceLight, oatBend, onSet } from './legno';
import type { Keep } from './posa';

/**
 * L'avena del primo piano, a 85 centimetri dall'obiettivo: glume di carta con le nervature e il chicco in controluce, reste piegate, rametti.
 * Lo scheletro è quello del pezzo che la mano tocca, spighetta per spighetta: qui c'è solo più roba da guardare.
 */

type Vec = readonly [x: number, y: number, z: number];

/** Di che cosa è fatta una superficie: decide come la attraversa la luce. */
const STEM = 0;
const HUSK = 1;
const GRAIN = 2;
const AWN = 3;
const LEAF = 4;

/** Quanto manca, sotto il pezzo da toccare, per arrivare a terra. */
const ROOT = 2.8;

/** Verso il sole, dal posto della pannocchia a riposo. */
const SUNWARD = new THREE.Vector3(0.19, 0.1, -0.98).normalize();

/** La stessa sequenza di numeri a caso del pezzo da toccare. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const spinX = ([x, y, z]: Vec, a: number): Vec => [x, y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
const spinY = ([x, y, z]: Vec, a: number): Vec => [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)];
const spinZ = ([x, y, z]: Vec, a: number): Vec => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];

/** Il culmo: sale quasi dritto e si piega in cima sotto il peso della pannocchia. */
function spine(length: number, t: number): Vec {
  const steps = 40;
  let [x, y] = [0, 0];
  for (let i = 1; i <= Math.round(t * steps); i++) {
    const angle = -0.1 + 1.15 * (i / steps) ** 2.6;
    x += (Math.sin(angle) * length) / steps;
    y += (Math.cos(angle) * length) / steps;
  }
  return [x, y, 0];
}

/** Da dove a dove la mano la può prendere: un tratto di culmo e tutta la pannocchia. */
export const GRIP_ENDS = [0.3, 1].map((t) => new THREE.Vector3(...spine(2.5, t))) as [THREE.Vector3, THREE.Vector3];

/** Un rametto che esce, sale appena e ricade. */
const droop = (node: Vec, azimuth: number, reach: number, t: number): Vec => [
  node[0] + Math.cos(azimuth) * reach * t,
  node[1] + reach * (0.55 * t - 0.72 * t * t),
  node[2] + Math.sin(azimuth) * reach * t * 0.7,
];

class Straw {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  /** Di traverso -1..1, lungo 0-1, materia, un numero a caso per pezzo. */
  private readonly weave: number[] = [];
  /** Il punto da cui pende, chi non pende ha se stesso; e quanta altra paglia ha tra sé e il sole. */
  private readonly hang: number[] = [];
  private readonly index: number[] = [];
  /** Dove sta il culmo che si sta costruendo. */
  place: (p: Vec) => Vec = (p) => p;
  /** La spighetta che si sta costruendo: dondola attorno a questo punto. */
  pivot: Vec | null = null;
  luck = 0;
  cover = 0;

  patch(kind: number, nu: number, nv: number, shape: (u: number, v: number) => Vec): void {
    const start = this.position.length / 3;
    const points: Vec[] = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) points.push(this.place(shape(i / nu, j / nv)));
    const at = (i: number, j: number): Vec => points[Math.min(nv, Math.max(0, j)) * (nu + 1) + Math.min(nu, Math.max(0, i))]!;
    const pivot = this.pivot && this.place(this.pivot);
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const here = at(i, j);
        const [a, b, c, d] = [at(i - 1, j), at(i + 1, j), at(i, j - 1), at(i, j + 1)];
        const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const [vx, vy, vz] = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
        const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        const long = Math.hypot(...n) || 1;
        this.position.push(...here);
        this.normal.push(n[0]! / long, n[1]! / long, n[2]! / long);
        this.weave.push((i / nu) * 2 - 1, j / nv, kind, this.luck);
        this.hang.push(...(pivot ?? here), this.cover);
        if (i === nu || j === nv) continue;
        const v = start + j * (nu + 1) + i;
        this.index.push(v, v + 1, v + nu + 1, v + 1, v + nu + 2, v + nu + 1);
      }
    }
  }

  /** Un filo tondo che segue `path`; `radius` cambia lungo il filo. */
  tube(kind: number, sides: number, steps: number, path: (t: number) => Vec, radius: (t: number) => number): void {
    this.patch(kind, sides, steps, (u, v) => {
      const [x, y, z] = path(v);
      const [ax, ay, az] = path(Math.min(1, v + 0.02));
      const [bx, by, bz] = path(Math.max(0, v - 0.02));
      const along = new THREE.Vector3(ax - bx, ay - by, az - bz).normalize();
      const side = new THREE.Vector3(0, 0, 1).cross(along).normalize();
      const over = along.clone().cross(side);
      const angle = -u * Math.PI * 2;
      const r = radius(v);
      const out = side.multiplyScalar(Math.cos(angle)).addScaledVector(over, Math.sin(angle)).multiplyScalar(r);
      return [x + out.x, y + out.y, z + out.z];
    });
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('aTrama', new THREE.Float32BufferAttribute(this.weave, 4));
    geometry.setAttribute('aAppeso', new THREE.Float32BufferAttribute(this.hang, 4));
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** Una spighetta appesa in `hook`, punta in basso: due glume aperte di `open`, due fiori col chicco, due reste a ginocchio. */
function spikelet(straw: Straw, hook: Vec, size: number, open: number, turn: number, tilt: number): void {
  const pose = (p: Vec, side: number, lean: number): Vec => add(hook, spinZ(spinY(spinX(p, -side * lean), turn), tilt));
  for (const side of [1, -1]) {
    // La glume: una barchetta di carta. Stretta all'attaccatura, larga a un terzo, punta sottile che piega in fuori.
    straw.patch(HUSK, 6, 9, (u, v) => {
      const k = u * 2 - 1;
      const half = size * 0.185 * Math.sin(Math.PI * Math.min(1, 0.035 + v * 0.965) ** 0.72) ** 0.85 * (1.12 - 0.35 * v);
      const cup = (1 - k * k) * half * 0.85 + 0.003;
      return pose([k * half, -v * size * (1 + 0.04 * side), side * (cup + size * 0.05 * v ** 3)], side, open);
    });
    // Il fiore dentro, più corto e più pieno.
    straw.patch(GRAIN, 5, 6, (u, v) => {
      const angle = (u - 0.5) * Math.PI * 1.5;
      const r = size * 0.075 * Math.sin(Math.PI * Math.min(1, 0.06 + v * 0.94) ** 0.8) ** 0.7;
      return pose([Math.sin(angle) * r, -size * (0.07 + v * 0.74), side * (Math.cos(angle) * r * 0.9 + 0.004)], side, open * 0.35);
    });
    // La resta: scende attorcigliata, fa un ginocchio e scappa di lato.
    const bend = 0.36 + straw.luck * 0.1;
    const awn = (t: number): Vec => {
      const knee = Math.max(0, t - bend);
      const out = 0.05 * t + knee * 0.95 + knee * knee * 0.35;
      return pose([side * size * out, -size * (0.42 + t * 1.5 - knee * 0.34), side * size * (0.05 + knee * 0.3)], side, open * 0.5);
    };
    straw.tube(AWN, 3, 12, awn, (t) => 0.006 * (1 - 0.45 * t));
  }
}

/** Una spighetta decisa ma non ancora costruita. */
interface Hung {
  place: Straw['place'];
  hook: Vec;
  size: number;
  open: number;
  spin: number;
  tilt: number;
  luck: number;
}

/** Quante altre spighette la luce attraversa prima di arrivare a questa: chi sta davanti al mucchio resta d'ambra, chi ha il cielo dietro si accende. */
function coverOf({ place, hook }: Hung, all: readonly Hung[]): number {
  const at = new THREE.Vector3(...place(hook));
  const gap = new THREE.Vector3();
  let sum = 0;
  for (const other of all) {
    const ahead = gap.set(...other.place(other.hook)).sub(at).dot(SUNWARD);
    // Due spighette vicine si coprono anche solo di striscio: la penombra è larga quanto loro.
    if (ahead > 0.02) sum += Math.exp(-(gap.lengthSq() - ahead * ahead) / 0.012);
  }
  return Math.min(sum, 2.6);
}

function build(): THREE.BufferGeometry {
  const straw = new Straw();
  const hung: Hung[] = [];
  const random = seeded(29);
  const spread = (from: number, to: number): number => from + (to - from) * random();
  const stalks = [
    { at: [0, 0, 0] as Vec, length: 2.5, turn: 0 },
    { at: [-0.42, -0.05, -0.35] as Vec, length: 1.85, turn: 0.35 },
  ];
  for (const { at, length, turn } of stalks) {
    straw.place = (p) => add(spinY(p, -turn), at);
    straw.pivot = null;
    straw.luck = 0.5;
    const thick = (t: number): number => {
      // I nodi: due rigonfiamenti dove si attacca la foglia.
      const knot = Math.exp(-(((t - 0.18) / 0.009) ** 2)) + Math.exp(-(((t - 0.4) / 0.008) ** 2));
      return 0.0145 * (1 - 0.52 * t) + knot * 0.0075;
    };
    straw.tube(STEM, 10, 64, (t) => spine(length, t), thick);
    // Il pezzo da toccare finisce qui, a mezz'aria: il culmo vero continua fino a terra, nella direzione in cui comincia.
    straw.tube(STEM, 10, 1, (t) => [0.1 * ROOT * (1 - t), -ROOT * (1 - t), 0], () => 0.0145);
    for (const [t, side, reach] of [[0.18, 1, 0.8], [0.4, -1, 0.95]] as const) {
      const from = spine(length, t);
      straw.patch(LEAF, 4, 16, (u, v) => {
        const k = u * 2 - 1;
        const half = 0.03 * (1 - v) ** 0.62 * Math.min(1, v * 5 + 0.4);
        // Sale, si piega e ricade; a metà larghezza fa la piega della nervatura.
        const rise = reach * (1.05 * v - 0.95 * v ** 2.4) + (k * 0.6 - (1 - k * k) * 0.5) * half;
        return [from[0] + side * reach * (0.25 * v + 0.6 * v * v), from[1] + rise, from[2] + k * half];
      });
    }
    [5, 4, 4, 3, 3, 2, 2, 2, 1].forEach((count, ring) => {
      const node = spine(length, 0.56 + (ring / 8) * 0.44);
      const first = spread(0, Math.PI * 2);
      for (let k = 0; k < count; k++) {
        const azimuth = first + (k / count) * Math.PI * 2 + spread(-0.4, 0.4);
        const reach = (count === 1 ? 0.08 : 0.66 * (1 - ring / 9.5) * spread(0.55, 1.05)) * (length / 2.95);
        const size = spread(0.135, 0.175);
        const open = spread(0.1, 0.3);
        const [spin, tilt] = [spread(0, Math.PI), spread(-0.22, 0.12)];
        // Il pezzo da toccare gira ognuna delle sue cinque parti per conto suo: qui si scartano gli stessi numeri, e i posti restano uguali.
        for (let i = 0; i < 8; i++) random();
        straw.pivot = null;
        straw.luck = (spin * 7.31) % 1;
        straw.tube(STEM, 4, 12, (t) => droop(node, azimuth, reach, t), (t) => 0.0062 * (1 - 0.3 * t));
        hung.push({ place: straw.place, hook: droop(node, azimuth, reach, 1), size: size * 1.12, open: open + 0.06, spin, tilt, luck: straw.luck });
      }
    });
  }
  for (const one of hung) {
    straw.place = one.place;
    straw.pivot = one.hook;
    straw.luck = one.luck;
    straw.cover = coverOf(one, hung);
    spikelet(straw, one.hook, one.size, one.open, one.spin, one.tilt);
  }
  return straw.build();
}

/** `sway`: piega lungo il vento. `hover`: 0-1, la mano è sulla spiga. */
export function buildSpiga(air: Aria, sway: { value: number }, hover: { value: number }, keep: Keep): THREE.Mesh {
  const material = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  const weave = varying(attribute<'vec4'>('aTrama', 'vec4')) as unknown as Vec4Node;
  // Sui fili più sottili il valore a metà strada scappa fuori misura: senza limite un punto diventa un lampo.
  const across = weave.x.clamp(-1, 1) as unknown as FloatNode;
  const along = weave.y.clamp(0, 1) as unknown as FloatNode;
  const cover = varying(attribute<'vec4'>('aAppeso', 'vec4').w) as unknown as FloatNode;
  const is = (kind: number): FloatNode => step(abs(weave.z.sub(kind)), 0.5) as unknown as FloatNode;

  material.positionNode = Fn(() => {
    const hang = attribute<'vec4'>('aAppeso', 'vec4');
    const pivot = hang.xyz as unknown as Vec3Node;
    // Ogni spighetta trema per conto suo, e la raffica la spinge tutta da una parte.
    const force = sway as unknown as FloatNode;
    const beat = air.timeNode.mul(4.4).add(attribute<'vec4'>('aTrama', 'vec4').w.mul(40));
    const swing = sin(beat).mul(force.abs().mul(0.16).add(0.035)).add(force.mul(0.5)).toVar();
    const nod = cos(beat.mul(0.83).add(1.7)).mul(force.abs().mul(0.12).add(0.03)).toVar();
    const arm = positionLocal.sub(pivot).toVar();
    const swung = vec3(arm.x.mul(cos(swing)).sub(arm.y.mul(sin(swing))), arm.x.mul(sin(swing)).add(arm.y.mul(cos(swing))), arm.z.sub(arm.y.mul(nod)));
    return oatBend(pivot, air, sway).add(swung);
  })() as unknown as Vec3Node;

  material.colorNode = Fn(() => {
    const ray = normalize(air.place.sub(air.eyeNode)).toVar() as unknown as Vec3Node;
    const raw = onSet(air, varying(modelWorldMatrix.mul(vec4(attribute<'vec3'>('normal', 'vec3'), 0)).xyz) as unknown as Vec3Node).toVar();
    const normal = raw.mul(step(0, dot(raw, ray)).mul(-2).add(1)).toVar() as unknown as Vec3Node;
    const face = dot(normal, ray).abs().min(1).toVar();
    const edge = face.oneMinus().toVar();
    const isHusk = is(HUSK);
    const isGrain = is(GRAIN);
    const isLeaf = is(LEAF);
    const isAwn = is(AWN);
    const isStem = is(STEM);

    // Quanto è spessa la carta: niente al bordo, una riga per nervatura, e dove dietro c'è il chicco quasi non passa luce.
    const ribs = mix(float(7), 11, isLeaf);
    const fine = smoothstep(0.25, 0.7, fwidth(across).mul(ribs)).oneMinus();
    const rib = pow(cos(across.mul(ribs).mul(Math.PI / 2)).abs(), 9).mul(fine);
    const middle = smoothstep(0.2, 0.62, across.abs().add(smoothstep(0.55, 0.92, along).mul(0.5)).add(smoothstep(0, 0.12, along).oneMinus().mul(0.4))).oneMinus();
    const mottle = mx_noise_float(positionLocal.mul(vec3(90, 26, 90))).mul(0.5).add(0.5);
    const husk = float(0.22).add(across.abs().oneMinus().mul(0.32)).add(rib.mul(0.62)).add(middle.mul(1.35)).add(mottle.mul(0.25));
    // All'attaccatura le scaglie si sovrappongono, in punta restano sole.
    const base = along.oneMinus().mul(along.oneMinus()).mul(isHusk.mul(0.9).add(isGrain.mul(0.6)));
    const thick = husk.mul(isHusk).add(isGrain.mul(rib.mul(0.4).add(2.2))).add(isLeaf.mul(rib.mul(0.6).add(0.75))).add(isAwn.mul(0.75)).add(isStem.mul(2.6));
    const depth = thick.add(base).add(cover.mul(0.62)).toVar();
    // Attraversando la paglia la luce perde prima il blu e poi il verde: sottile è oro pallido, spesso è ambra.
    const isGreen = isLeaf.add(isStem.mul(0.75));
    const dye = mix(vec3(0.15, 0.43, 1.4), vec3(0.6, 0.5, 1.5), isGreen);
    const through = exp(dye.mul(depth).negate()).mul(exp(depth.mul(-0.34))).mul(isGreen.mul(-0.4).add(1));
    const slant = dot(normal, air.sunNode).abs().mul(0.5).add(0.5);
    const light = glowThrough(air, 4).toVar();
    const lit = through.mul(slant).mul(light.mul(2.5).add(0.12)).toVar();

    // Il filo di luce che gira attorno a ogni cosa tonda: è lui che stacca la spiga dallo sfondo.
    const round = isStem.add(isAwn.mul(0.6)).add(isGrain.mul(0.6)).add(isHusk.mul(0.3)).add(isLeaf.mul(0.2));
    const rim = pow(edge, 1.7).mul(max(dot(normal, air.sunNode).mul(0.6).add(0.7), 0)).mul(light.mul(1.5).add(0.05)).mul(round);
    lit.addAssign(vec3(1, 0.86, 0.6).mul(rim));
    // Le reste sono attorcigliate: brillano appena, a tratti.
    lit.mulAssign(mix(1, sin(along.mul(34).add(weave.w.mul(30))).mul(0.14).add(1), isAwn));

    const straw = mix(vec3(0.62, 0.45, 0.2), vec3(0.3, 0.33, 0.12), isGreen).mul(mottle.mul(0.3).add(0.8)).mul(fract(weave.w.mul(5.7)).mul(0.25).add(0.85));
    const sky = air.color.ambient.mul(normal.y.mul(0.5).add(0.75)).mul(1.5);
    const lifted = air.color.sun.mul(straw).mul(hover as unknown as FloatNode).mul(0.35);
    return vec4(air.color.sun.mul(lit).mul(1.25).add(straw.mul(sky.add(bounceLight(air, normal)))).add(lifted), 1);
  })() as unknown as Vec4Node;

  const geometry = keep(build());
  geometry.computeBoundingSphere();
  // Il vento la piega: la sfera la contiene anche tutta coricata.
  geometry.boundingSphere!.radius *= 1.4;
  const mesh = new THREE.Mesh(geometry, material);
  // La posa è quella del pezzo da toccare, copiata a ogni passo.
  mesh.matrixAutoUpdate = false;
  mesh.matrixWorldAutoUpdate = false;
  return mesh;
}
