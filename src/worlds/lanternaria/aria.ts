import {
  attribute, exp, float, fract, hash, instanceIndex, length, mix, mx_noise_float, positionWorld, sin, smoothstep, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { Vec } from './forest';
import { CRYPT, FIRE, HOUSES, LAMPS, outOf, POND } from './pianta';

/** Ciò che sta nell'aria attorno alla lanterna: l'alone della fiamma, il pulviscolo e le scintille dei colpi. */

export interface Air {
  group: THREE.Group;
  /** Un colpo sull'oggetto. */
  spark(origin: THREE.Vector3): void;
  update(dt: number, flame: THREE.Vector3, halo: number): void;
  dispose(): void;
}

/** Macchia tonda e morbida per tutte le luci disegnate a mano. */
const glowDisc = smoothstep(0.5, 0, length(uv().sub(0.5))) as unknown as FloatNode;
export const lightSprite = (): THREE.SpriteNodeMaterial =>
  new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });

export function buildAir(time: FloatNode, lit: FloatNode, lampAt: Vec3Node, isCalm: boolean): Air {
  const group = new THREE.Group();
  const presence = uniform(1);
  const haloMaterial = lightSprite();
  haloMaterial.colorNode = vec4(Vec('#FFA24A').mul(glowDisc.mul(glowDisc).mul(glowDisc)).mul(mix(0.1, 0.34, lit)).mul(presence), 1);
  const halo = new THREE.Sprite(haloMaterial);
  halo.scale.setScalar(3.4);

  const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(7.13).add(n * 91.7)) as unknown as FloatNode;
  const wander = (n: number): FloatNode => sin(time.mul(seed(n).mul(0.35).add(0.12)).add(seed(n + 1).mul(6.28))) as unknown as FloatNode;
  const moteMaterial = lightSprite();
  const moteAt = vec3(seed(1).sub(0.5).mul(4.6).add(wander(4).mul(0.3)), seed(2).mul(2.6).sub(1).add(wander(6).mul(0.25)), seed(3).sub(0.5).mul(4).add(wander(8).mul(0.3)));
  moteMaterial.positionNode = moteAt as unknown as Vec3Node;
  moteMaterial.scaleNode = seed(9).mul(0.012).add(0.007).mul(mix(0.5, 1, presence)) as unknown as FloatNode;
  const reach = varying(exp(length(moteAt.sub(lampAt)).mul(-1.25)));
  moteMaterial.colorNode = vec4(Vec('#FFC98A').mul(glowDisc).mul(reach).mul(mix(0.5, 2.4, lit)), 1);
  const motes = new THREE.Sprite(moteMaterial);
  motes.count = isCalm ? 40 : 110;
  motes.frustumCulled = false;

  const sparkAge = uniform(9);
  const sparkFrom = uniform(new THREE.Vector3());
  const sparkMaterial = lightSprite();
  const spread = vec3(seed(11).sub(0.5).mul(2.4), seed(12).mul(1.9).add(0.5), seed(13).sub(0.5).mul(2.4));
  sparkMaterial.positionNode = sparkFrom.add(spread.mul(sparkAge)).add(vec3(0, sparkAge.mul(sparkAge).mul(-1.9), 0)) as unknown as Vec3Node;
  sparkMaterial.scaleNode = seed(14).mul(0.022).add(0.012).mul(smoothstep(0.95, 0.3, sparkAge));
  sparkMaterial.colorNode = vec4(Vec('#FFB347').mul(glowDisc).mul(3), 1);
  const sparks = new THREE.Sprite(sparkMaterial);
  sparks.count = 26;
  sparks.frustumCulled = false;
  sparks.visible = false;
  group.add(halo, motes, sparks);

  return {
    group,
    spark(origin) {
      if (isCalm) return;
      sparkFrom.value.copy(origin);
      sparkAge.value = 0;
      sparks.visible = true;
    },
    update(dt, flame, shown) {
      halo.position.copy(flame);
      presence.value = shown;
      halo.visible = shown > 0.01;
      if (!sparks.visible) return;
      sparkAge.value += dt;
      if (sparkAge.value > 1) sparks.visible = false;
    },
    dispose() {
      for (const material of [haloMaterial, moteMaterial, sparkMaterial]) material.dispose();
    },
  };
}

/** Un cerchio di luce sul prato. */
interface Pool {
  at: readonly [x: number, z: number];
  size: number;
  color: string;
  /** 1 = segue il falò. */
  isFire?: boolean;
}

const POOLS: readonly Pool[] = [
  ...LAMPS.map(([x, z, turn]): Pool => ({ at: [x + Math.sin(turn) * 0.062, z + Math.cos(turn) * 0.062], size: 0.46, color: '#FFB057' })),
  { at: [FIRE.x, FIRE.z], size: 0.95, color: '#FF7E2E', isFire: true },
  { at: outOf(CRYPT, 0, 0.24), size: 0.42, color: '#2E6BE6' },
  ...[-1, 1].map((side): Pool => ({ at: outOf(CRYPT, side * 0.225, 0.15), size: 0.3, color: '#FF8A3A' })),
];
/** Sbuffi per camino. */
const PUFFS = 24;

export interface VillageAir {
  /** Sta sul disco e lo segue. */
  group: THREE.Group;
  dispose(): void;
}

/** L'aria del borgo: fumo dei camini, lucciole, luce che le lampade posano a terra. */
export function buildVillageAir(time: FloatNode, lit: FloatNode, lampAt: Vec3Node, fire: FloatNode, smoke: FloatNode, isCalm: boolean): VillageAir {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(5.71).add(n * 37.3)) as unknown as FloatNode;

  // ---------------------------------------------------------------- cerchi di luce a terra
  const poolMaterial = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  poolMaterial.polygonOffset = true;
  poolMaterial.polygonOffsetFactor = -2;
  const shine = attribute<'vec4'>('aShine', 'vec4');
  poolMaterial.colorNode = vec4(varying(shine.rgb).mul(glowDisc.mul(glowDisc)).mul(varying(mix(float(0.42), fire.mul(0.95), shine.w))), 1);
  const disc = keep(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const pools = new THREE.InstancedMesh(disc, poolMaterial, POOLS.length);
  const place = new THREE.Matrix4();
  const tone = new THREE.Color();
  const shines = new Float32Array(POOLS.length * 4);
  POOLS.forEach(({ at: [x, z], size, color, isFire }, i) => {
    pools.setMatrixAt(i, place.makeScale(size, 1, size).setPosition(x, 0.007, z));
    tone.set(color);
    shines.set([tone.r, tone.g, tone.b, isFire ? 1 : 0], i * 4);
  });
  disc.setAttribute('aShine', new THREE.InstancedBufferAttribute(shines, 4));

  // ---------------------------------------------------------------- fumo: sale, si piega col vento, si slarga e sparisce
  const chimneys = HOUSES.flatMap(({ chimney }) => (chimney ? [chimney] : []));
  const mouths = new Float32Array(chimneys.flatMap((at) => Array.from({ length: PUFFS }, () => at).flat()));
  const smokeMaterial = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }));
  const mouth = attribute<'vec3'>('aMouth', 'vec3');
  const own = seed(3);
  const life = fract(time.mul(0.085).add(float(instanceIndex).mod(PUFFS).div(PUFFS)).add(own.mul(0.03)));
  const wind = sin(time.mul(0.31).add(mouth.x.mul(3))).mul(0.35).add(0.9);
  const blown = life.mul(life).mul(0.36).mul(wind).add(sin(life.mul(9).add(own.mul(6.28))).mul(0.018));
  smokeMaterial.positionNode = mouth.add(vec3(blown, life.mul(0.92), life.mul(life).mul(0.12))) as unknown as Vec3Node;
  smokeMaterial.scaleNode = mix(0.055, 0.36, life) as unknown as FloatNode;
  smokeMaterial.rotationNode = own.mul(6.28).add(life.mul(1.4)) as unknown as FloatNode;
  const q = uv().sub(0.5);
  const cloud = mx_noise_float(vec3(q.mul(5), varying(own.mul(30).add(life.mul(1.2))))).mul(0.5).add(0.5);
  const soft = smoothstep(0.5, 0.08, length(q).add(cloud.mul(0.16)));
  const warmth = varying(exp(length(positionWorld.sub(lampAt)).mul(-1.5)).mul(lit));
  smokeMaterial.colorNode = vec4(mix(Vec('#5E7396'), Vec('#FFC48A'), warmth.mul(0.85)).mul(mix(0.5, 1.1, cloud)), 1);
  smokeMaterial.opacityNode = soft.mul(varying(smoothstep(0, 0.12, life).mul(smoothstep(1, 0.35, life)))).mul(smoke).mul(0.55) as unknown as FloatNode;
  const plume = new THREE.Sprite(smokeMaterial);
  const quad = keep(plume.geometry.clone());
  quad.setAttribute('aMouth', new THREE.InstancedBufferAttribute(mouths, 3));
  plume.geometry = quad;
  plume.count = chimneys.length * PUFFS;
  plume.frustumCulled = false;

  // ---------------------------------------------------------------- lucciole sullo stagno e sull'orto
  const flyMaterial = keep(lightSprite());
  const turnOf = (n: number, speed: number): FloatNode => sin(time.mul(seed(n).mul(speed).add(speed * 0.5)).add(seed(n + 1).mul(6.28))) as unknown as FloatNode;
  const isPond = seed(20).greaterThan(0.42).select(float(1), float(0));
  const scatter = vec2(seed(21).sub(0.5).mul(mix(1.7, 0.75, isPond)), seed(22).sub(0.5).mul(mix(1.5, 0.5, isPond)));
  const home = mix(vec2(0.62, 0.2), vec2(POND.x, POND.z - 0.06), isPond).add(scatter);
  const hover = vec3(turnOf(23, 0.5).mul(0.09), turnOf(26, 0.7).mul(0.03), turnOf(28, 0.45).mul(0.08));
  flyMaterial.positionNode = vec3(home.x, seed(25).mul(0.17).add(0.05), home.y).add(hover) as unknown as Vec3Node;
  flyMaterial.scaleNode = seed(30).mul(0.01).add(0.015) as unknown as FloatNode;
  const pulse = varying(smoothstep(0.1, 0.9, turnOf(31, 1.1).mul(0.5).add(0.5)));
  const point = smoothstep(0.16, 0, length(q)).mul(2.6).add(glowDisc.mul(glowDisc).mul(0.35));
  flyMaterial.colorNode = vec4(Vec('#D8F06A').mul(point).mul(isCalm ? float(0.7) : pulse), 1);
  const flies = new THREE.Sprite(flyMaterial);
  flies.count = isCalm ? 14 : 30;
  flies.frustumCulled = false;

  group.add(pools, plume, flies);
  return {
    group,
    dispose() {
      pools.dispose();
      for (const thing of disposables) thing.dispose();
    },
  };
}
