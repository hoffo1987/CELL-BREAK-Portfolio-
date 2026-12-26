import * as THREE from 'three/webgpu';
import { attribute, dot, fwidth, max, mix, normalize, normalWorld, pow, reflect, smoothstep, varying, vec3, vec4 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, lampLight } from './aria';

/** Il banco dove si montano gli attrezzi del set: scatole smussate, tubi, cavi, fusi in un pezzo solo. Le misure sono in centimetri. */

/** Unità della scena per centimetro. */
export const CM = 0.0042;
type Triple = readonly [x: number, y: number, z: number];

export interface Finish {
  tint: string;
  /** 0 = tela, 1 = specchio. */
  gloss: number;
}

export const FINISH = {
  black: { tint: '#17171b', gloss: 0.42 },
  body: { tint: '#26262b', gloss: 0.3 },
  rubber: { tint: '#0c0c0e', gloss: 0.12 },
  steel: { tint: '#8d8f94', gloss: 0.78 },
  brass: { tint: '#b98b3e', gloss: 0.7 },
  white: { tint: '#d9d5c9', gloss: 0.2 },
  red: { tint: '#b3261a', gloss: 0.35 },
  wood: { tint: '#8a5a2e', gloss: 0.22 },
  canvas: { tint: '#8d8066', gloss: 0.03 },
  gold: { tint: '#d9a441', gloss: 0.6 },
} as const satisfies Record<string, Finish>;

const matrix = new THREE.Matrix4();
const spin = new THREE.Quaternion();
const euler = new THREE.Euler();
const from = new THREE.Vector3();
const to = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);

export class Bench {
  private readonly pieces: THREE.BufferGeometry[] = [];

  add(geometry: THREE.BufferGeometry, { tint, gloss }: Finish, at: Triple = [0, 0, 0], turn: Triple = [0, 0, 0]): this {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of Object.keys(piece.attributes)) if (name !== 'position' && name !== 'normal') piece.deleteAttribute(name);
    piece.applyMatrix4(matrix.compose(from.set(...at), spin.setFromEuler(euler.set(...turn)), ONE));
    const { r, g, b } = new THREE.Color(tint);
    const { count } = piece.getAttribute('position');
    piece.setAttribute('aTinta', new THREE.BufferAttribute(Float32Array.from({ length: count * 4 }, (_, i) => [r, g, b, gloss][i % 4]!), 4));
    this.pieces.push(piece);
    return this;
  }

  box(size: Triple, finish: Finish, at: Triple = [0, 0, 0], turn: Triple = [0, 0, 0], bevel = Math.min(...size) * 0.12): this {
    return this.add(bevelled(size, bevel), finish, at, turn);
  }

  /** Un cilindro lungo `axis`, centrato in `at`. */
  tube(radius: number | readonly [number, number], long: number, finish: Finish, at: Triple, axis: 'x' | 'y' | 'z' = 'y', sides = 24): this {
    const [low, high] = typeof radius === 'number' ? [radius, radius] : radius;
    const turn: Triple = axis === 'y' ? [0, 0, 0] : axis === 'z' ? [Math.PI / 2, 0, 0] : [0, 0, -Math.PI / 2];
    return this.add(new THREE.CylinderGeometry(high, low, long, sides), finish, at, turn);
  }

  /** Un'asta tra due punti. */
  rod(start: Triple, end: Triple, radius: number, finish: Finish, sides = 18): this {
    from.set(...start);
    to.set(...end);
    const long = from.distanceTo(to);
    const piece = new THREE.CylinderGeometry(radius, radius, long, sides);
    piece.applyQuaternion(spin.setFromUnitVectors(UP, to.clone().sub(from).normalize()));
    return this.add(piece, finish, [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2]);
  }

  cable(points: readonly Triple[], radius: number, finish: Finish): this {
    return this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), points.length * 7, radius, 8), finish);
  }

  /** Un anello dentato: `teeth` denti alti `tooth`. */
  gear(radius: number, tooth: number, long: number, teeth: number, finish: Finish, at: Triple): this {
    const shape = new THREE.Shape();
    for (let i = 0; i < teeth * 4; i++) {
      const r = radius + (i % 4 < 2 ? tooth : 0);
      const angle = ((i + (i % 2 ? 0.25 : -0.25)) / (teeth * 4)) * Math.PI * 2;
      if (i === 0) shape.moveTo(Math.cos(angle) * r, Math.sin(angle) * r);
      else shape.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
    }
    return this.add(new THREE.ExtrudeGeometry(shape, { depth: long, bevelEnabled: false }).translate(0, 0, -long / 2), finish, at);
  }

  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.pieces, false);
    for (const piece of this.pieces) piece.dispose();
    return merged.scale(CM, CM, CM);
  }
}

/** Una scatola con gli spigoli smussati: quarantaquattro triangoli, e ogni spigolo prende la luce. */
function bevelled([w, h, d]: Triple, c: number): THREE.BufferGeometry {
  const half = [w / 2, h / 2, d / 2] as const;
  /** Il punto del vertice `s` che sta sulla faccia dell'asse `axis`. */
  const corner = (s: Triple, axis: number): THREE.Vector3 => {
    const [x, y, z] = [0, 1, 2].map((k) => s[k]! * (half[k]! - (k === axis ? 0 : c))) as [number, number, number];
    return new THREE.Vector3(x, y, z);
  };
  const position: number[] = [];
  const normal: number[] = [];
  const face = (points: THREE.Vector3[], facing: THREE.Vector3): void => {
    const [a, b, e] = points as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const isFlipped = b.clone().sub(a).cross(e.clone().sub(a)).dot(facing) < 0;
    const loop = isFlipped ? [...points].reverse() : points;
    facing.normalize();
    for (let i = 1; i < loop.length - 1; i++) {
      for (const p of [loop[0]!, loop[i]!, loop[i + 1]!]) {
        position.push(p.x, p.y, p.z);
        normal.push(facing.x, facing.y, facing.z);
      }
    }
  };
  const signs = [-1, 1] as const;
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const at = (a: number, b: number, e: number): Triple => {
      const s = [0, 0, 0];
      s[axis] = a;
      s[u] = b;
      s[v] = e;
      return s as unknown as Triple;
    };
    for (const a of signs) face([at(a, -1, -1), at(a, 1, -1), at(a, 1, 1), at(a, -1, 1)].map((s) => corner(s, axis)), new THREE.Vector3(...at(a, 0, 0)));
    // Gli spigoli paralleli a `axis`: uniscono le facce degli altri due assi.
    for (const b of signs) {
      for (const e of signs) {
        const [from, to] = [at(-1, b, e), at(1, b, e)];
        face([corner(from, u), corner(to, u), corner(to, v), corner(from, v)], new THREE.Vector3(...at(0, b, e)));
      }
    }
  }
  for (const x of signs) for (const y of signs) for (const z of signs) face([0, 1, 2].map((axis) => corner([x, y, z], axis)), new THREE.Vector3(x, y, z));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return geometry;
}

/** Vernice, metallo, tela: il cielo vero si specchia su ogni cosa, tanto più quanto è lucida e di taglio. `print`: il disegno, dove c'è. */
export function propMaterial(air: Aria, print?: Vec3Node): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  const finish = (print ? vec4(print, 0.16) : varying(attribute<'vec4'>('aTinta', 'vec4'))) as unknown as Vec4Node;
  const normal = normalize((air.toSet as unknown as THREE.Node<'mat4'>).mul(vec4(normalWorld, 0)).xyz).toVar() as unknown as Vec3Node;
  const ray = normalize(air.place.sub(air.eyeNode)).toVar() as unknown as Vec3Node;
  const gloss = finish.w as unknown as FloatNode;
  const mirror = normalize(reflect(ray, normal)).toVar() as unknown as Vec3Node;
  // Sotto l'orizzonte si specchia il prato: scuro, appena caldo.
  const field = mix(air.color.ambient.mul(0.12), air.color.hazeWarm.mul(0.1), smoothstep(-0.5, 0, mirror.y));
  const around = mix(field, air.dome(mirror), smoothstep(-0.04, 0.04, mirror.y));
  const edge = pow(max(dot(normal, ray).negate().oneMinus(), 0), 5);
  const shine = around.mul(edge.mul(0.9).add(0.06)).mul(gloss.mul(1.6).add(0.12));
  // Su un cavo largo pochi pixel il riflesso del sole è più stretto di un pixel: si allarga quanto gira la superficie, e si spegne in proporzione.
  const keen = mix(9, 180, gloss).toVar();
  const curl = fwidth(normal).toVar();
  const spare = dot(curl, curl).mul(keen).mul(0.5).add(1).toVar();
  const spark = air.color.sun.mul(pow(max(dot(mirror, air.sunNode), 0), keen.div(spare))).mul(gloss.mul(gloss).mul(9).add(0.2)).div(spare.sqrt());
  // La luce del cielo sul metallo è solo riflesso: più è lucido, meno ha un colore suo.
  const sky = air.color.ambient.mul(normal.y.mul(0.45).add(0.75)).mul(gloss.mul(-0.95).add(1.1));
  const board = max(dot(normal, air.bounceNode.xyz), 0).mul(air.bounceNode.w);
  const direct = air.color.sun.mul(max(dot(normal, air.sunNode), 0).mul(1.5).add(board));
  const lamp = lampLight(air, normal).toVar();
  material.colorNode = vec4(finish.xyz.mul(sky.add(direct).add(lamp)).add(shine).add(spark).add(lamp.mul(gloss).mul(0.05)), 1);
  return material;
}

/** Un materiale acceso di suo: spie, lampada. */
export function lightMaterial(color: Vec3Node): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = vec4(vec3(color), 1);
  return material;
}
