import * as THREE from 'three/webgpu';
import { attribute, cos, normalGeometry, positionGeometry, sin, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Kit } from './kit';
import { facing } from './tone';

/** Un mattone: centro, misure, un giro, un colore e due numeri liberi che la materia legge come vuole. */
export interface Brick {
  at: readonly [number, number, number];
  size: readonly [number, number, number];
  turn?: number;
  tint?: readonly [number, number, number];
  a?: number;
  b?: number;
}

export interface BrickNodes {
  a: FloatNode;
  b: FloatNode;
  tint: Vec3Node;
  /** Un punto del mattone e il centro, nello spazio del gruppo. */
  at: Vec3Node;
  center: Vec3Node;
  /** Lo stesso punto dentro il mattone, -0,5..0,5, e la faccia su cui sta, prima del giro. */
  local: Vec3Node;
  normal: Vec3Node;
  /** Quanto la faccia guarda la camera. */
  facing: FloatNode;
  /** Gli stessi valori come li vede il vertice: per `offset` e `scale`. */
  vertex: { at: Vec3Node; center: Vec3Node; a: FloatNode; b: FloatNode };
}

export interface BrickLook {
  color: Vec3Node;
  /** Spostamento e grandezza in più, per ciò che si muove da solo. */
  offset?: Vec3Node;
  scale?: Vec3Node | FloatNode;
}

export interface BrickOptions {
  /** L'asse del giro. */
  axis?: 'y' | 'z';
  mrtNode?: THREE.MRTNode;
  /** Quanti se ne potranno avere, se cambiano dopo. */
  room?: number;
}

const FIELDS = ['aAt', 'aSize', 'aTint'] as const;

/** Molti mattoni in un disegno solo. */
export class Bricks {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly data: readonly THREE.InstancedBufferAttribute[];

  constructor(kit: Kit, list: readonly Brick[], look: (nodes: BrickNodes) => BrickLook, options: BrickOptions = {}) {
    const { axis = 'y', mrtNode = kit.motion.moving, room = list.length } = options;
    this.geometry = kit.keep(new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(1, 1, 1) as unknown as THREE.InstancedBufferGeometry));
    this.data = FIELDS.map((name) => {
      const field = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, room) * 4), 4);
      this.geometry.setAttribute(name, field);
      return field;
    });
    list.forEach((brick, i) => this.set(i, brick));
    this.count = list.length;

    const [place, measure, more] = FIELDS.map((name) => attribute(name, 'vec4') as unknown as Vec4Node) as [Vec4Node, Vec4Node, Vec4Node];
    const c = cos(place.w);
    const s = sin(place.w);
    const turned = (v: Vec3Node): Vec3Node =>
      (axis === 'y'
        ? vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)))
        : vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z)) as unknown as Vec3Node;
    const at = turned(positionGeometry.mul(measure.xyz) as unknown as Vec3Node).add(place.xyz) as unknown as Vec3Node;
    const shape = look({
      a: varying(measure.w) as unknown as FloatNode,
      b: varying(more.w) as unknown as FloatNode,
      tint: varying(more.xyz) as unknown as Vec3Node,
      at: varying(at) as unknown as Vec3Node,
      center: varying(place.xyz) as unknown as Vec3Node,
      local: varying(positionGeometry) as unknown as Vec3Node,
      normal: varying(normalGeometry) as unknown as Vec3Node,
      facing: facing(turned(normalGeometry as unknown as Vec3Node)),
      vertex: { at, center: place.xyz as unknown as Vec3Node, a: measure.w as unknown as FloatNode, b: more.w as unknown as FloatNode },
    });
    const material = kit.keep(new THREE.MeshBasicNodeMaterial());
    const body = shape.scale ? turned(positionGeometry.mul(measure.xyz).mul(shape.scale) as unknown as Vec3Node).add(place.xyz) : at;
    material.positionNode = (shape.offset ? body.add(shape.offset) : body) as unknown as Vec3Node;
    material.colorNode = vec4(shape.color, 1);
    material.mrtNode = mrtNode;
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
  }

  set(i: number, { at, size, turn = 0, tint = [1, 1, 1], a = 0, b = 0 }: Brick): void {
    const [place, measure, more] = this.data as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute];
    place.setXYZW(i, at[0], at[1], at[2], turn);
    measure.setXYZW(i, size[0], size[1], size[2], a);
    more.setXYZW(i, tint[0], tint[1], tint[2], b);
    for (const field of this.data) field.needsUpdate = true;
  }

  get count(): number {
    return this.geometry.instanceCount;
  }

  set count(value: number) {
    this.geometry.instanceCount = value;
    if (this.mesh) this.mesh.visible = value > 0;
  }
}
