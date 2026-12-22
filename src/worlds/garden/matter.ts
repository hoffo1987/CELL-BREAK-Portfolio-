import * as THREE from 'three/webgpu';
import { attribute, clamp, float, floor, fract, hash, max, mix, positionLocal, select, sin, sRGBTransferEOTF, step, uniform, userData, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { POLE, toScene, VOXEL } from './plan';
import { ROLE, type VoxelGeometry } from './voxels';

/** La materia dei cubi: un colore per stagione dentro a ogni vertice, e lo shader che passa da uno all'altro cubo per cubo. */

/** Durate dell'originale: un cubo cambia colore in 1,4 secondi; qui l'onda ne impiega un altro ad attraversare l'isola. */
const CUBE_SECONDS = 1.4;
const WAVE_SECONDS = 1;
const JITTER_SECONDS = 0.3;
export const SWEEP_SECONDS = CUBE_SECONDS + WAVE_SECONDS + JITTER_SECONDS;

export function toBufferGeometry({ position, normal, index, cube, look }: VoxelGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('cube', new THREE.BufferAttribute(cube, 4));
  const packed = new THREE.InterleavedBuffer(look, 20);
  for (let i = 0; i < 4; i++) geometry.setAttribute(`tone${i}`, new THREE.InterleavedBufferAttribute(packed, 4, i * 4, true));
  geometry.setAttribute('bake', new THREE.InterleavedBufferAttribute(packed, 4, 16, true));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  // Il motore misura l'ingombro dell'oggetto smontato da qui.
  geometry.computeBoundingBox();
  return geometry;
}

export function createMatter(time: FloatNode) {
  /** Stagione di prima, stagione di adesso, secondi dal cambio. */
  const from = uniform(0);
  const to = uniform(0);
  const sweep = uniform(SWEEP_SECONDS);
  const lamps = uniform(0);
  const sunGlow = uniform(1);
  const moonGlow = uniform(0);

  const cube = attribute<'vec4'>('cube', 'vec4');
  const tones = [0, 1, 2, 3].map((i) => attribute<'vec4'>(`tone${i}`, 'vec4'));
  const bake = attribute<'vec4'>('bake', 'vec4');
  const role = floor(cube.w);
  const chance = fract(cube.w);
  const is = (which: number): FloatNode => step(float(which - 0.5), role).mul(step(role, float(which + 0.5))) as unknown as FloatNode;

  const toneIn = (season: FloatNode): Vec4Node =>
    select(season.lessThan(0.5), tones[0]!, select(season.lessThan(1.5), tones[1]!, select(season.lessThan(2.5), tones[2]!, tones[3]!))) as unknown as Vec4Node;
  const before = toneIn(from as unknown as FloatNode);
  const after = toneIn(to as unknown as FloatNode);

  // La neve arriva dalla guglia e scende fino al prato; le altre stagioni partono dal ciliegio grande e si allargano.
  const [tx, , tz] = toScene(-22, 0, 17);
  const fromTree = cube.xz.sub(vec2(tx, tz)).length().div(3.1);
  const fromTop = float(1.95).sub(cube.y).div(3.6);
  const wave = clamp(mix(fromTree, fromTop, step(2.5, to)), 0, 1);
  const age = clamp(sweep.sub(wave.mul(WAVE_SECONDS)).sub(fract(chance.mul(91.7)).mul(JITTER_SECONDS)).div(CUBE_SECONDS), 0, 1);

  // ---------------------------------------------------------------- forma
  const local = positionLocal;
  const offset = local.sub(cube.xyz);
  // Neve, petali e foglie: quelli vecchi si ritirano, i nuovi cadono al loro posto.
  const gone = clamp(age.mul(4), 0, 1);
  const come = clamp(age.sub(0.2).div(0.8), 0, 1);
  const hasCome = step(0.0001, come);
  const thick = (season: FloatNode): FloatNode => mix(0.13, 0.42, step(2.5, season)) as unknown as FloatNode;
  const capSize = mix(before.w.mul(gone.oneMinus()), after.w, hasCome);
  const capHeight = mix(thick(from as unknown as FloatNode), thick(to as unknown as FloatNode), hasCome).mul(step(0.001, capSize));
  const drop = come.oneMinus().mul(come.oneMinus()).mul(hasCome).mul(fract(chance.mul(37.1)).mul(0.4).add(0.35));
  const cap = vec3(cube.x.add(offset.x.mul(capSize)), cube.y.sub(VOXEL / 2).add(offset.y.add(VOXEL / 2).mul(capHeight)).add(drop), cube.z.add(offset.z.mul(capSize)));

  const along = cube.x.sub(POLE.x * VOXEL).div(12 * VOXEL);
  const cloth = vec3(
    0,
    sin(along.mul(3.6).sub(time.mul(3.1))).mul(along).mul(VOXEL * 0.7),
    sin(along.mul(4.6).sub(time.mul(4.2)).add(cube.y.mul(9))).mul(along).mul(VOXEL * 1.5),
  );
  const ripple = vec3(0, sin(time.mul(1.7).add(cube.x.mul(23)).add(cube.z.mul(17))).mul(VOXEL * 0.12), 0);
  const life = fract(time.mul(0.55).add(chance.mul(7.3)));
  const fall = vec3(life.mul(-3.4 * VOXEL), life.mul(life).mul(-30 * VOXEL), life.mul(6 * VOXEL)).sub(offset.mul(life.mul(0.75)));
  const flap = vec3(0, sin(time.mul(4.2).add(chance.mul(6.283)).sub(bake.y.mul(0.8))).mul(bake.y).mul(bake.y.mul(0.4).add(0.6)).mul(VOXEL * 2.1), 0);
  const moved = local
    .add(cloth.mul(is(ROLE.cloth)))
    .add(ripple.mul(is(ROLE.water)))
    .add(fall.mul(is(ROLE.drop)))
    .add(flap.mul(is(ROLE.wing)));

  // ---------------------------------------------------------------- colore
  const isCap = is(ROLE.cap);
  const eased = age.mul(age).mul(float(3).sub(age.mul(2)));
  const srgb = mix(before.xyz, after.xyz, mix(eased, hasCome, isCap));
  // L'acqua scorre accendendo e spegnendo cubi, non scivolando sopra ai cubi.
  const stream = hash(floor(cube.x.div(VOXEL)).add(floor(cube.y.div(VOXEL).add(time.mul(9))).mul(57.3)).add(400));
  const glint = step(0.9, hash(floor(cube.x.div(VOXEL)).mul(31.7).add(floor(cube.z.div(VOXEL)).mul(17.3)).add(floor(time.mul(1.4).add(chance.mul(3))).mul(5.1)).add(900)));
  const wet = float(1).add(is(ROLE.fall).mul(stream.sub(0.45).mul(0.5))).add(is(ROLE.water).mul(glint).mul(0.45));
  // Una faccia vista di taglio estrapola i valori dei vertici: senza limiti il bagliore ne farebbe un lampo.
  const tone = clamp(varying((sRGBTransferEOTF as unknown as (c: Vec3Node) => Vec3Node)(srgb as unknown as Vec3Node).mul(wet)), 0, 1.6) as unknown as Vec3Node;
  const shade = clamp(varying(bake.x), 0, 1) as unknown as FloatNode;

  // Le lanterne si accendono una dopo l'altra, dal prato alla guglia.
  const lit = clamp(lamps.mul(1.2).sub(bake.z).mul(9), 0, 1).mul(lamps);
  const star = is(ROLE.star).mul(select(chance.lessThan(0.5), sunGlow, moonGlow));
  const glow = clamp(varying(
    vec3(1, 0.44, 0.13)
      .mul(bake.y.mul(lit).mul(2.6).mul(is(ROLE.wing).oneMinus()))
      .add(vec3(1, 0.62, 0.28).mul(bake.w.mul(lit).mul(4.2)))
      .add(vec3(star)),
  ), 0, 7) as unknown as Vec3Node;
  const hover = (userData('hover', 'float') as unknown as FloatNode).clamp(0, 1);

  const solid = new THREE.MeshStandardNodeMaterial({ roughness: 0.86, metalness: 0 });
  solid.positionNode = mix(moved, cap, isCap) as unknown as Vec3Node;
  solid.colorNode = vec4(tone.mul(mix(0.24, 1, shade)), 1);
  solid.emissiveNode = tone.mul(max(glow, vec3(hover.mul(0.28)))) as unknown as Vec3Node;

  return { solid, from, to, sweep, lamps, sunGlow, moonGlow };
}

export type Matter = ReturnType<typeof createMatter>;
