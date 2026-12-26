import * as THREE from 'three/webgpu';
import { abs, attribute, cos, dot, exp, float, Fn, max, mix, normalize, normalLocal, positionLocal, pow, sin, smoothstep, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, glowThrough } from './aria';
import { type Keep, spin } from './posa';
import { WIND } from './ripresa';

/** I semi che saltano dalla spiga quando la si sfiora: partono dalla mano, poi li porta via il vento. */

const COUNT = 72;
/** Secondi in aria. */
const LIFE = 2.8;

/** Un chicco nella sua pula, con la resta che gli va dietro. `aPula` = traverso -1..1, lungo 0-1, 1 = resta. */
function seedShape(): THREE.BufferGeometry {
  const position: number[] = [];
  const at: number[] = [];
  const index: number[] = [];
  const patch = (cols: number, rows: number, kind: number, shape: (u: number, v: number) => readonly [number, number, number]): void => {
    const start = position.length / 3;
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const [u, v] = [(c / cols) * 2 - 1, r / rows];
        position.push(...shape(u, v));
        at.push(u, v, kind);
        if (r === rows || c === cols) continue;
        const i = start + r * (cols + 1) + c;
        index.push(i, i + 1, i + cols + 1, i + 1, i + cols + 2, i + cols + 1);
      }
    }
  };
  // Due mezze barchette che si guardano, una più corta.
  for (const [side, long] of [[1, 1], [-1, 0.82]] as const) {
    patch(4, 6, 0, (u, v) => {
      const half = 0.17 * Math.sin(Math.PI * (0.05 + v * 0.95) ** 0.8) ** 0.85;
      return [u * half, (0.5 - v) * long, side * (1 - u * u) * half * 0.8];
    });
  }
  // La resta esce dal dorso, fa un ginocchio e scappa di lato: la penna del seme che cade.
  patch(1, 7, 1, (u, v) => {
    const knee = Math.max(0, v - 0.4);
    return [u * 0.013 + knee * 0.95, 0.1 - v * 1.25 + knee * 0.3, 0.13 - v * 0.05 + u * 0.013];
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('aPula', new THREE.Float32BufferAttribute(at, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Uno scarto a caso, di qua o di là, largo in tutto `wide`. */
const stray = (wide: number): number => (Math.random() - 0.5) * wide;

export class Semi {
  readonly mesh: THREE.Mesh;
  private readonly from = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4).fill(-99), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly push = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private next = 0;
  private last = -99;

  constructor(
    private readonly air: Aria,
    keep: Keep,
  ) {
    const shape = seedShape();
    const geometry = keep(new THREE.InstancedBufferGeometry());
    for (const name of ['position', 'normal', 'aPula'] as const) geometry.setAttribute(name, shape.getAttribute(name));
    geometry.setIndex(shape.getIndex());
    geometry.setAttribute('aDa', this.from);
    geometry.setAttribute('aSpinta', this.push);
    geometry.instanceCount = COUNT;
    const material = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
    const vNormal = varying(vec3(0), 'vSemeN') as unknown as Vec3Node;
    material.positionNode = Fn(() => {
      const from = attribute<'vec4'>('aDa', 'vec4') as unknown as Vec4Node;
      const push = attribute<'vec4'>('aSpinta', 'vec4') as unknown as Vec4Node;
      const t = max(air.timeNode.sub(from.w), 0).toVar();
      const alive = smoothstep(0, 0.05, t).mul(smoothstep(LIFE * 0.7, LIFE, t).oneMinus());
      // Lo slancio si spegne presto, poi comanda il vento.
      const way = push.xyz.mul(exp(t.mul(-3.2)).oneMinus().div(3.2)).add(vec3(WIND.x, 0, WIND.y).mul(t.mul(t).mul(0.028))).add(vec3(0, t.mul(t).mul(-0.022), 0));
      const axis = normalize(vec3(sin(push.w.mul(40)), cos(push.w.mul(23)), 0.4)).toVar() as unknown as Vec3Node;
      const angle = t.mul(push.w.mul(9).add(6)).add(push.w.mul(20)).toVar();
      const spun = spin(axis, angle as unknown as FloatNode);
      vNormal.assign(spun(normalLocal as unknown as Vec3Node));
      const drift = sin(t.mul(5).add(push.w.mul(9))).mul(0.006).mul(t);
      const size = alive.mul(push.w.mul(0.005).add(0.0105));
      return from.xyz.add(way).add(vec3(drift, 0, 0)).add(spun(positionLocal as unknown as Vec3Node).mul(size));
    })() as unknown as Vec3Node;
    material.colorNode = Fn(() => {
      // Sui bordi dei fili il valore a metà strada scappa fuori misura: senza limite un punto diventa un lampo.
      const at = varying(attribute<'vec3'>('aPula', 'vec3')).clamp(-1, 1) as unknown as Vec3Node;
      const ray = normalize(air.place.sub(air.eyeNode));
      const normal = normalize(vNormal.sub(ray.mul(1e-3))).toVar();
      const edge = dot(normal, ray).abs().oneMinus().max(0).toVar();
      // La stessa carta della spiga: oro dov'è sottile, ambra sulle nervature e nel mezzo, dove c'è il chicco.
      const ribs = pow(cos(at.x.mul(3.5 * Math.PI)).abs(), 7).mul(0.6);
      const thick = mix(ribs.add(abs(at.x).oneMinus().mul(1.3)).add(0.2), float(0.6), at.z);
      const through = exp(vec3(0.16, 0.52, 1.5).mul(thick).negate()).mul(dot(normal, air.sunNode).abs().mul(0.55).add(0.45));
      const light = glowThrough(air, 4).mul(1.9).add(0.16);
      const rim = pow(edge, 2).mul(0.55);
      return vec4(air.color.sun.mul(through.add(vec3(1, 0.86, 0.6).mul(rim))).mul(light).add(air.color.ambient.mul(vec3(0.62, 0.45, 0.2)).mul(1.4)), 1);
    })() as unknown as Vec4Node;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** `count` semi da dentro una bolla di raggio `radius` attorno a `at`, spinti verso `push`. */
  spill(at: THREE.Vector3, radius: number, push: THREE.Vector3, count: number): void {
    const now = this.air.time.value;
    this.last = now;
    for (let i = 0; i < count; i++) {
      const k = this.next;
      this.next = (this.next + 1) % COUNT;
      this.from.setXYZW(k, at.x + stray(radius * 1.2), at.y + stray(radius * 2), at.z + stray(radius), now + Math.random() * 0.12);
      const lift = 0.05 + Math.random() * 0.12;
      this.push.setXYZW(k, push.x + stray(0.22), push.y + lift, push.z + stray(0.22), Math.random());
    }
    this.from.needsUpdate = true;
    this.push.needsUpdate = true;
  }

  update(): void {
    this.mesh.visible = this.air.time.value - this.last < LIFE + 0.2;
  }
}
