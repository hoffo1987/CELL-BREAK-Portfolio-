import { instancedBufferAttribute, length, mix, mx_noise_float, smoothstep, step, uniform, uv, varying, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { Vec } from './forest';

/**
 * La radura dietro le case, vista da un palmo: bruma bassa fra i tronchi e la luna che ci passa in mezzo.
 * Dall'alto sarebbe un velo grigio sulle chiome, quindi c'è solo quando la camera è scesa lì.
 */
interface Veil {
  at: readonly [x: number, y: number, z: number];
  size: readonly [w: number, h: number];
  /** Quanto pende una lama di luce. A zero è un banco di bruma. */
  lean: number;
  alpha: number;
}

const VEILS: readonly Veil[] = [
  // Dal più lontano: si coprono a vicenda.
  { at: [-0.35, 0.2, -1.85], size: [2.6, 0.62], lean: 0, alpha: 0.6 },
  // La luna sta dietro, in alto a sinistra: le lame si aprono a ventaglio da lì, e i primi tronchi le tagliano.
  { at: [-0.86, 0.4, -1.64], size: [0.1, 1.3], lean: 0.5, alpha: 0.24 },
  { at: [-0.5, 0.36, -1.6], size: [0.2, 1.3], lean: 0.62, alpha: 0.17 },
  { at: [-0.16, 0.34, -1.62], size: [0.09, 1.3], lean: 0.7, alpha: 0.24 },
  { at: [0.2, 0.3, -1.58], size: [0.16, 1.25], lean: 0.79, alpha: 0.15 },
  { at: [-0.86, 0.12, -1.55], size: [1.3, 0.34], lean: 0, alpha: 0.46 },
  { at: [0.1, 0.13, -1.5], size: [1.2, 0.36], lean: 0, alpha: 0.42 },
  { at: [-0.45, 0.06, -1.24], size: [1.25, 0.2], lean: 0, alpha: 0.4 },
];

export interface Glade {
  /** Va col borgo. */
  group: THREE.Group;
  /** `near` 0-1: quanto si è arrivati. */
  update(near: number): void;
  dispose(): void;
}

export function buildGlade(time: FloatNode): Glade {
  const group = new THREE.Group();
  const shown = uniform(0);
  const numbers = (pick: (veil: Veil) => readonly number[], size: number): THREE.InstancedBufferAttribute =>
    new THREE.InstancedBufferAttribute(new Float32Array(VEILS.flatMap(pick)), size);
  const at = instancedBufferAttribute<'vec4'>(numbers((veil) => [...veil.at, veil.alpha], 4));
  const form = instancedBufferAttribute<'vec4'>(numbers(({ size, lean }) => [...size, lean, 0], 4));

  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, fog: false });
  material.positionNode = at.xyz as unknown as Vec3Node;
  material.scaleNode = form.xy as unknown as FloatNode;
  material.rotationNode = form.z as unknown as FloatNode;
  const q = uv().sub(0.5);
  const own = varying(at.x.mul(7).add(at.z.mul(13)));
  const isBeam = varying(step(0.01, form.z));
  const drift = mx_noise_float(vec3(q.x.mul(4.2).add(own).add(time.mul(0.05)), q.y.mul(2.2).sub(time.mul(0.03)), time.mul(0.06).add(own))).mul(0.5).add(0.5);
  const bank = smoothstep(0.5, 0.06, length(q)).mul(drift.mul(0.85).add(0.3));
  // Una lama è più netta di lato che in fondo, e a terra si perde nella bruma.
  const beam = smoothstep(0.5, 0.12, q.x.abs()).mul(smoothstep(-0.5, -0.12, q.y)).mul(smoothstep(0.5, 0.3, q.y));
  // Dove tocca il prato svanisce, altrimenti il suolo la taglierebbe con una riga.
  const height = varying(at.y).add(q.y.mul(varying(form.y)));
  const lifted = smoothstep(0.002, 0.07, height);
  material.colorNode = vec4(mix(Vec('#6C88BE'), Vec('#A9C0F2'), isBeam), 1);
  material.opacityNode = mix(bank.mul(lifted), beam, isBeam).mul(varying(at.w)).mul(shown) as unknown as FloatNode;
  const veils = new THREE.Sprite(material);
  veils.count = VEILS.length;
  veils.frustumCulled = false;
  // Nasce visibile, così lo shader si compila col mondo e non mentre la camera scende. Poi decide `update`.
  group.add(veils);

  return {
    group,
    update(near) {
      shown.value = near * near;
      group.visible = near > 0.05;
    },
    dispose() {
      material.dispose();
    },
  };
}
