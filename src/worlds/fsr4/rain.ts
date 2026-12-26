import * as THREE from 'three/webgpu';
import { attribute, floor, max, mix, positionGeometry, step, uniform, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Kit } from './kit';
import { tint } from './palette';

/** Quadretti nati ogni secondo: sono davvero 1.750, uno per errore. E quante ondate restano in giro prima di ricominciare. */
const WAVE = { count: 1750, kept: 7 };
/** Da che altezza cadono, e quanto si alza il mucchio a ogni ondata. */
const FALL = { from: 5.2, seconds: 0.75, pile: 0.17 };
const SIZE = 0.062;

/** La notte dei 1.750 errori al secondo: quadretti rossi che cadono sulla strada e si ammucchiano. */
export class Rain {
  readonly mesh: THREE.Mesh;
  private readonly seconds = uniform(0);
  private readonly isOn = uniform(0);
  private readonly isCleared = uniform(0);

  constructor(kit: Kit, now: THREE.UniformNode<'float', number>, roadAt: (i: number) => { x: number; y: number; z: number }) {
    const count = WAVE.count * WAVE.kept;
    const geometry = kit.keep(new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1) as unknown as THREE.InstancedBufferGeometry));
    geometry.instanceCount = count;
    const drop = new Float32Array(count * 4);
    const born = new Float32Array(count * 2);
    const dice = (i: number, k: number): number => {
      const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
      return v - Math.floor(v);
    };
    for (let i = 0; i < count; i++) {
      const stop = dice(i, 1) * 25.99;
      const { x, y, z } = roadAt(stop);
      const wave = Math.floor(i / WAVE.count);
      // Sul bordo il mucchio è più basso: è un argine, non un muro.
      const side = (dice(i, 2) + dice(i, 3) - 1) * 1.9;
      const top = (wave + dice(i, 4)) * FALL.pile * Math.max(0.1, 1 - Math.abs(side) / 1.9);
      drop.set([x + side, y - 0.1 + top, z + (dice(i, 5) - 0.5) * 0.9, stop], i * 4);
      born.set([wave + (i % WAVE.count) / WAVE.count, 0.7 + dice(i, 6) * 0.6], i * 2);
    }
    geometry.setAttribute('aDrop', new THREE.InstancedBufferAttribute(drop, 4));
    geometry.setAttribute('aBorn', new THREE.InstancedBufferAttribute(born, 2));
    const { seconds, isOn, isCleared } = this;
    const place = attribute('aDrop', 'vec4') as unknown as Vec4Node;
    const birth = attribute('aBorn', 'vec2') as unknown as THREE.Node<'vec2'>;
    const age = seconds.sub(birth.x);
    // Finito il giro delle ondate si resta pieni: chi è già caduto non sparisce più.
    const isBorn = step(0, age);
    const fall = age.div(FALL.seconds).clamp(0, 1);
    const y = mix(place.y.add(FALL.from), place.y, fall.mul(fall));
    const isStill = step(place.w, now.sub(0.01)).mul(isCleared).oneMinus();
    const size = isBorn.mul(isOn).mul(isStill).mul(birth.y).mul(SIZE) as unknown as FloatNode;
    const material = kit.keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
    material.positionNode = positionGeometry.mul(size).add(vec3(place.x, floor(y.div(SIZE)).mul(SIZE), place.z)) as unknown as Vec3Node;
    const glow = varying(mix(1.25, 0.34, step(0.999, fall)).mul(birth.y));
    material.colorNode = vec4(tint('#FF2A1C').mul(glow).mul(max(kit.tone.depth, 0.12)), 1);
    material.mrtNode = kit.motion.changing;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  /** `seconds` dall'arrivo; col comando lanciato spariscono al suo passaggio. */
  update(seconds: number, isNight: boolean, isRunning: boolean): void {
    this.seconds.value = Math.min(seconds, WAVE.kept + 1);
    this.isOn.value = isNight ? 1 : 0;
    this.isCleared.value = isRunning ? 1 : 0;
    this.mesh.visible = isNight;
  }
}
