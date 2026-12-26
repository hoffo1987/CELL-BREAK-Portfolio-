import * as THREE from 'three/webgpu';
import { cos, cross, dot, sin } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';

/** Prende in consegna una cosa da liberare quando il mondo chiude, e la restituisce. */
export type Keep = <T extends { dispose(): void }>(thing: T) => T;

/** Un gruppo che si mette in posa all'ultimo momento, quando l'oggetto e la camera sono già al loro posto. */
export class Set3D extends THREE.Group {
  constructor(private readonly follow: () => void) {
    super();
    this.matrixAutoUpdate = false;
  }
  override updateMatrixWorld(force?: boolean): void {
    this.follow();
    super.updateMatrixWorld(force);
  }
}

/** Gira un vettore attorno ad `axis`. */
export const spin = (axis: Vec3Node, angle: FloatNode) => (v: Vec3Node): Vec3Node =>
  v.mul(cos(angle)).add(cross(axis, v).mul(sin(angle))).add(axis.mul(dot(axis, v)).mul(cos(angle).oneMinus())) as unknown as Vec3Node;

/** I solidi di un gruppo, uno per uno. */
export function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) found.push(object);
  });
  return found;
}
