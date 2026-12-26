import { attribute, float, fract, length, mix, mx_noise_float, pow, sin, smoothstep, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { lightSprite } from './aria';
import { Vec } from './forest';

/** Una fiamma e la luce che la circonda, in un solo riquadro rivolto a chi guarda. */
export interface FlameSpot {
  at: readonly [x: number, y: number, z: number];
  /** Altezza della fiamma. */
  size: number;
  /** Quando si accende, 0-1: vedi `awake`. */
  born?: number;
}

export interface Flames {
  sprite: THREE.Sprite;
  dispose(): void;
}

/** Il riquadro è più grande della fiamma: attorno ci sta l'alone. */
const ROOM = 5;

/** `awake` 0-1 accende le fiamme in ordine di `born`; `power` è quanto sono vive adesso. */
export function buildFlames(spots: readonly FlameSpot[], time: FloatNode, awake: FloatNode, power: FloatNode = float(1) as unknown as FloatNode): Flames {
  const material = lightSprite();
  const seats = new Float32Array(spots.flatMap(({ at, size }) => [...at, size]));
  const births = new Float32Array(spots.map(({ born = -1 }) => born));
  const seat = attribute<'vec4'>('aFlame', 'vec4');
  const born = attribute<'float'>('aBorn', 'float');
  const own = varying(fract(seat.x.mul(7.31).add(seat.z.mul(3.77)))) as unknown as FloatNode;
  /** Un guizzo più alto nel momento in cui prende fuoco. */
  const caught = varying(smoothstep(born, born.add(0.04), awake).mul(smoothstep(born.add(0.02), born.add(0.12), awake).oneMinus().mul(0.5).add(1))) as unknown as FloatNode;
  const live = caught.mul(power);
  // Poca forza vuol dire anche fiamma bassa.
  const tall = seat.w.mul(mix(0.45, 1, power));
  material.positionNode = seat.xyz.add(vec3(0, tall.mul(0.42), 0)) as unknown as Vec3Node;
  material.scaleNode = tall.mul(ROOM) as unknown as FloatNode;

  const p = uv().sub(vec2(0.5, 0.5)).mul(ROOM);
  const beat = time.add(own.mul(40));
  const curl = mx_noise_float(vec3(p.x.mul(2.2), p.y.mul(1.7).sub(beat.mul(2.6)), own.mul(20)));
  const rise = p.y.add(0.5);
  const lean = sin(beat.mul(3.1)).mul(0.05).add(curl.mul(0.2)).mul(rise.clamp(0, 1));
  const half = smoothstep(-0.02, 0.28, rise).mul(pow(rise.oneMinus().clamp(0, 1), 0.8)).mul(0.42);
  const inside = smoothstep(0, 0.13, half.sub(p.x.add(lean).abs()));
  const heart = smoothstep(0.05, 0.24, half.sub(p.x.add(lean).abs()));
  const body = mix(Vec('#FF5A14'), Vec('#FFD27A'), heart).mul(inside).mul(mix(1.6, 3.2, heart));
  const flicker = sin(beat.mul(11.1)).mul(0.07).add(sin(beat.mul(27)).mul(0.05)).add(1);
  const halo = smoothstep(ROOM * 0.5, 0, length(p.add(vec2(0, 0.12))));
  material.colorNode = vec4(body.add(Vec('#FF8A35').mul(halo.pow(3)).mul(0.42)).mul(live).mul(flicker), 1);

  const sprite = new THREE.Sprite(material);
  // Le sprite di Three condividono una geometria sola: qui servono attributi propri.
  const geometry = sprite.geometry.clone();
  geometry.setAttribute('aFlame', new THREE.InstancedBufferAttribute(seats, 4));
  geometry.setAttribute('aBorn', new THREE.InstancedBufferAttribute(births, 1));
  sprite.geometry = geometry;
  sprite.count = spots.length;
  sprite.frustumCulled = false;
  return {
    sprite,
    dispose() {
      material.dispose();
      geometry.dispose();
    },
  };
}
