import * as THREE from 'three/webgpu';
import { clamp } from './physics';
import type { WorldView } from './worlds/types';

/** La base a riposo: da dove guarda la camera, in che posa sta l'oggetto e quanto posto occupa. */

export const REST_DISTANCE = 7.1;
/** Metà campo visivo a riposo: su questo sono tarate tutte le distanze. */
export const REST_TAN = Math.tan((19 * Math.PI) / 180);
/** Posa dell'oggetto nel cel shading di base. */
export const HUB_VIEW: Required<WorldView> = { elevation: 0, distance: 1, yaw: -0.3, pitch: 0.1, isGrounded: false, sway: 1 };

/** Metà larghezza inquadrata, a un'unità di distanza, su un telefono normale. */
const PHONE_REACH = 0.165;
/** In quante fasce si legge il profilo dell'oggetto, e quale altezza coprono: 1 = metà schermo. */
const FEET = { bands: 40, from: -1.3, to: 0.7 };

export interface Girth {
  center: number;
  half: number;
  /** Quanto sporge a sinistra e a destra tutto ciò che sta sotto ogni fascia, dal basso in su, visto dalla distanza di riposo. */
  feet: { left: number; right: number }[];
}

/** La fascia di `Girth.feet` a cui appartiene un'altezza dello schermo. */
export const bandOf = (height: number): number => clamp(Math.floor(((height - FEET.from) / (FEET.to - FEET.from)) * FEET.bands), 0, FEET.bands - 1);

/** Larghezza vera dell'oggetto nella posa della base. Un pezzo più vicino alla camera ne occupa di più: `half` ne tiene conto. */
export function girthOf(root: THREE.Object3D, meshes: readonly THREE.Mesh[]): Girth {
  root.updateWorldMatrix(true, true);
  const toHub = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(HUB_VIEW.pitch, HUB_VIEW.yaw, 0)).multiply(new THREE.Matrix4().copy(root.matrixWorld).invert());
  const at = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const points: [x: number, z: number][] = [];
  const feet: Girth['feet'] = Array.from({ length: FEET.bands }, () => ({ left: 0, right: 0 }));
  for (const mesh of meshes) {
    if (mesh.userData.only === 'world') continue;
    const position = mesh.geometry.getAttribute('position');
    matrix.multiplyMatrices(toHub, mesh.matrixWorld);
    const step = Math.max(1, Math.ceil(position.count / 1500));
    for (let i = 0; i < position.count; i += step) {
      at.fromBufferAttribute(position, i).applyMatrix4(matrix);
      points.push([at.x, at.z]);
      const depth = REST_DISTANCE - at.z;
      const foot = feet[bandOf(at.y / depth / REST_TAN)]!;
      foot.left = Math.min(foot.left, at.x / depth);
      foot.right = Math.max(foot.right, at.x / depth);
    }
  }
  feet.forEach((foot, i) => {
    const below = feet[i - 1];
    if (below) [foot.left, foot.right] = [Math.min(foot.left, below.left), Math.max(foot.right, below.right)];
  });
  const xs = points.map(([x]) => x);
  const min = xs.reduce((a, b) => Math.min(a, b), 0);
  const max = xs.reduce((a, b) => Math.max(a, b), 0);
  const center = (min + max) / 2;
  return { center, half: points.reduce((half, [x, z]) => Math.max(half, Math.abs(x - center) + z * PHONE_REACH), 0), feet };
}
