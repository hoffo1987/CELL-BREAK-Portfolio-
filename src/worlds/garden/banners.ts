import * as THREE from 'three/webgpu';
import { abs, attribute, cos, float, int, mix, sin, step, uniform, uniformArray, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { corner, CubeList, placeCube } from './cubes';
import { atX, atY, CELL } from './grid';
import { hash3 } from './noise';
import { POLE } from './plan';

/**
 * I koinobori: girandola in cima al palo, cinque nastri e tre carpe di stoffa gonfie di vento. Sono gusci di cubi: ogni anello segue
 * quello prima, quindi l'onda parte dalla bocca e arriva alla coda come nella stoffa vera.
 */

/** Quota dell'attacco, lunghezza, mezza altezza della bocca, sfasamento. */
const CARPS = [
  { y: 58, length: 31, half: 4.4, coat: ['23232b', '3b3e4c', '14141a'], phase: 0.4 },
  { y: 47.5, length: 27, half: 3.9, coat: ['d23a33', 'ea5a48', 'b22c28'], phase: 1.9 },
  { y: 38.5, length: 22, half: 3.3, coat: ['2f5fb3', '4a80d0', '254c94'], phase: 3.1 },
] as const;
const RIBBONS = ['3fa35b', 'e0432b', 'f2c23e', 'f6f1e6', '6a4fb0'] as const;
const RIBBON = { y: 68, length: 26 };
/** I pezzi nell'ordine dei numeri che portano i cubi. */
const [FIRST_RIBBON, WHEEL] = [CARPS.length, CARPS.length + RIBBONS.length];

/** Mezza altezza della carpa a `t` (0 = bocca, 1 = coda). */
function girth(t: number): number {
  if (t < 0.07) return 1;
  if (t < 0.34) return 1.06;
  if (t < 0.8) return 1.06 - ((t - 0.34) / 0.46) ** 1.4 * 0.6;
  return 0.46 + ((t - 0.8) / 0.2) * 0.72;
}

function sew(): CubeList {
  const cubes = new CubeList();
  CARPS.forEach(({ length, half, coat }, tag) => {
    for (let s = 0; s < length; s++) {
      const t = s / (length - 1);
      const isTail = t > 0.8;
      const ry = girth(t) * half;
      const rz = isTail ? Math.max(0.5, (1 - t) * half * 1.6) : ry * 0.84;
      const [ny, nz] = [Math.ceil(ry), Math.ceil(rz)];
      for (let y = -ny; y < ny; y++)
        for (let z = -nz; z < nz; z++) {
          const [cy, cz] = [y + 0.5, z + 0.5];
          const inside = (dy: number, dz: number): boolean => ((cy + dy) / (ry + 0.2)) ** 2 + ((cz + dz) / (rz + 0.2)) ** 2 <= 1;
          if (!inside(0, 0)) continue;
          // La stoffa è un guscio: si vede dentro dalla bocca. La coda è piatta e spaccata in due.
          if (!isTail && inside(1, 0) && inside(-1, 0) && inside(0, 1) && inside(0, -1)) continue;
          if (isTail && Math.abs(cy) < (t - 0.86) * half * 3.4) continue;
          cubes.add(s, cy, cz, paint(s, cy, cz, t, half, coat), tag);
        }
    }
    // Le pinne ai lati, e la bocca con il suo cerchio.
    for (const side of [-1, 1])
      for (let i = 0; i < 5; i++) for (let k = 0; k < 3 - (i >> 1); k++) cubes.add(length * 0.36 + i, -half * 0.34 - i * 0.5, side * (half * 0.86 + k), coat[1], tag);
  });
  RIBBONS.forEach((hex, i) => {
    for (let s = 0; s < RIBBON.length; s++) for (let y = 0; y < 2; y++) cubes.add(s, y - 0.5, (i - 2) * 1.6, s % 7 === 6 ? 'fbf7ee' : hex, FIRST_RIBBON + i);
  });
  // La girandola: otto frecce d'oro attorno al mozzo.
  for (let ray = 0; ray < 8; ray++)
    for (let r = 1; r < 7; r++) cubes.add((ray / 8) * Math.PI * 2, r, 0, r > 4 ? 'e8b738' : ray % 2 ? 'e0432b' : 'f6f1e6', WHEEL, r === 6 ? 1.35 : 0.9);
  cubes.add(0, 0, 0, 'e8b738', WHEEL, 2);
  return cubes;
}

/** Bocca bianca, occhio, branchie, squame a scaglie alterne, pancia chiara. */
function paint(s: number, y: number, z: number, t: number, half: number, coat: readonly [string, string, string]): string {
  if (s === 0) return 'fbf7ee';
  const isSide = Math.abs(z) > half * 0.4;
  const [ex, ey] = [s - 4.5, y - half * 0.32];
  if (isSide && Math.hypot(ex, ey) < 1.1) return '16161c';
  if (isSide && Math.hypot(ex, ey) < 2.3) return 'fffdf6';
  if (Math.abs(s - 8 - Math.abs(y) * 0.35) < 0.7) return 'fbf7ee';
  if (t > 0.8) return s % 3 === 0 ? 'fbf7ee' : coat[0];
  if (y < -half * 0.62) return 'f3ead8';
  if (t < 0.24) return coat[0];
  const row = Math.floor(y + 20);
  const scale = (s + (row % 2) * 2) % 4;
  return scale === 0 ? 'fbf0dc' : scale === 1 ? coat[2] : hash3(s, row, Math.sign(z), 611) < 0.2 ? coat[1] : coat[0];
}

export function createBanners(time: FloatNode, veil: FloatNode, keep: <T extends { dispose(): void }>(thing: T) => T) {
  /** Quanto tira il vento (1 = brezza buona) e strada fatta dalla girandola. */
  const wind = uniform(1);
  const spun = uniform(0);
  const starts = [
    ...CARPS.map(({ y, phase }) => new THREE.Vector4(y, 0, phase, 1)),
    ...RIBBONS.map((_, i) => new THREE.Vector4(RIBBON.y, 0, i * 1.3, 0)),
    new THREE.Vector4(POLE.top * 2 + 5, 0, 0, 0),
  ];
  const at = attribute<'vec4'>('at', 'vec4');
  const color = attribute<'vec4'>('paint', 'vec4');
  const start = uniformArray(starts, 'vec4').element(int(color.w.add(0.5))) as unknown as Vec4Node;
  const isWheel = step(WHEEL - 0.5, color.w);
  const isRibbon = step(FIRST_RIBBON - 0.5, color.w).mul(float(1).sub(isWheel));
  const along = at.x.div(28);
  const phase = start.z;
  // L'onda cresce verso la coda; senza vento la stoffa pende.
  const swell = along.mul(mix(float(2.1), float(3), isRibbon)).add(0.16);
  const wave = (speed: number, pace: number, shift: number): FloatNode => sin(at.x.mul(pace).sub(time.mul(speed)).add(phase.mul(shift))) as unknown as FloatNode;
  const droop = along.mul(along).mul(float(1).sub(wind).max(0)).mul(16).add(along.mul(1.6));
  const breath = float(0.9).add(wind.mul(0.1)).add(wave(5.2, 0.42, 1.3).mul(0.06));
  const cloth = vec3(
    at.x.mul(float(0.97).sub(abs(wave(3.1, 0.23, 1)).mul(0.02))),
    start.x.add(at.y.mul(breath)).add(wave(3.1, 0.23, 1).mul(swell)).sub(droop),
    at.z.mul(breath).add(wave(2.3, 0.19, 1.7).mul(swell).mul(1.15)),
  );
  const turn = at.x.add(spun);
  const wheel = vec3(sin(turn).mul(at.y).mul(0.12), start.x.add(cos(turn).mul(at.y)), sin(turn).mul(at.y));
  const material = keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.82, metalness: 0 }));
  placeCube(material, mix(cloth, wheel, isWheel).mul(CELL) as unknown as Vec3Node, at.w.mul(1.02 * CELL) as unknown as FloatNode);
  const dye = varying(color.rgb).mul(veil);
  material.colorNode = vec4(dye, 1) as unknown as Vec4Node;
  // La stoffa lascia passare un po' di luce: in controluce non diventa nera.
  material.emissiveNode = dye.mul(0.07) as unknown as Vec3Node;
  const mesh = new THREE.Mesh(keep(sew().geometry({}, corner())), material);
  mesh.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(14.5, 54.5, 0).multiplyScalar(CELL), 34 * CELL);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.position.set(atX(POLE.x * 2 + 1.6), atY(0), atX(POLE.z * 2 + 1));
  return { mesh, wind, update: (dt: number): void => void (spun.value += dt * (0.6 + wind.value * 2.2)) };
}
