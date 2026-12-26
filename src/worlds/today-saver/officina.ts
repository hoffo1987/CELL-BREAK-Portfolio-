import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, dot, exp, max, mix, normalize, normalWorld, positionWorld, pow, reflect, smoothstep, step, vec4 } from 'three/tsl';
import { hexToLinear } from '../../engine/palette';
import type { Vec3Node } from '../../engine/worlds/types';
import { col, type Lume, NIGHT, TABLE } from './luce';

/** Gli attrezzi e il telaio: le poche cose opache del tavolo. La luce le prende da sotto e sale lungo i fianchi, le facce di sopra restano scure. */

type Vec3 = readonly [number, number, number];

const matrix = new THREE.Matrix4();
const place = new THREE.Vector3();
const turn = new THREE.Quaternion();
const euler = new THREE.Euler();
const ONE = new THREE.Vector3(1, 1, 1);

/** Pezzi fermi fusi in una geometria sola, ognuno col suo colore e la sua lavorazione. */
export class Pezzo {
  private readonly parts: THREE.BufferGeometry[] = [];

  /** `finish`: la lavorazione della superficie, che solo la ferramenta della pressa distingue (vedi `telaio.ts`). */
  add(geometry: THREE.BufferGeometry, hex: string, at: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0], finish = 0): this {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.deleteAttribute('uv');
    flat.applyMatrix4(matrix.compose(place.set(...at), turn.setFromEuler(euler.set(...rot)), ONE));
    const { count } = flat.getAttribute('position');
    const tone = new Float32Array(count * 3);
    const rgb = hexToLinear(hex);
    for (let i = 0; i < count; i++) tone.set(rgb, i * 3);
    flat.setAttribute('aTone', new THREE.BufferAttribute(tone, 3));
    flat.setAttribute('aFinish', new THREE.BufferAttribute(new Float32Array(count).fill(finish), 1));
    this.parts.push(flat);
    return this;
  }

  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts, false);
    for (const part of this.parts) part.dispose();
    return merged;
  }
}

/** Metallo verniciato e gomma, visti su un piano di luce. */
export function createMetal(lume: Lume): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  const tone = attribute<'vec3'>('aTone', 'vec3') as unknown as Vec3Node;
  const up = normalWorld.y;
  const height = positionWorld.y.sub(TABLE);
  /** Sotto il vetro c'è la cassa: lì arriva solo la luce della stanza. */
  const isAbove = step(-0.015, height);
  const climb = exp(max(height, 0).mul(-2.4)).mul(isAbove);
  const from = max(up.negate(), 0).mul(isAbove).mul(1.5).add(up.abs().oneMinus().mul(climb.mul(1.7).add(0.42))).add(max(up, 0).mul(0.74));
  // Le pareti luminose si specchiano negli spigoli e nei tubi: una riga chiara per volta.
  const sight = normalize(positionWorld.sub(cameraPosition));
  const mirror = reflect(sight, normalWorld).y;
  const glint = smoothstep(0.08, 0.2, mirror).mul(smoothstep(0.26, 0.44, mirror).oneMinus()).mul(0.17);
  const graze = pow(max(dot(normalWorld, sight.negate()), 0).oneMinus(), 4).mul(0.24);
  const lit = tone.mul(from).add(col('#DCEBEE').mul(glint.add(graze)));
  material.colorNode = vec4(mix(col(NIGHT).mul(0.55), lit, lume.level.mul(0.86).add(0.14)), 1);
  return material;
}
