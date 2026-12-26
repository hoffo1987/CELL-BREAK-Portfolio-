import * as THREE from 'three/webgpu';
import { dot, max, normalize, vec2, vec3 } from 'three/tsl';
import type { WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { FALSE } from './colors';

/** I colori dell'oggetto in questo mondo: grigi per la profondità, tinte piene per le cornici dei dati. */
export const PALETTE: WorldPalette = {
  body: '#8A8A8A',
  chalk: '#FFFFFF',
  accent: '#3D6BFF',
  secondary: '#E3000F',
  steel: '#F2F2F2',
  gunmetal: '#B4B4B4',
  rubber: '#0B0B0B',
  copper: '#B4B4B4',
  tint1: '#B900FF',
  tint2: '#02FE87',
  tint3: '#8FA84A',
  glow: '#FFFFFF',
  signal: '#FF2A1C',
  glass: '#9A9A9A',
  cream: '#D8D8D8',
  board: '#8A8A8A',
};

export const tint = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Colore di una direzione (y verso il basso): quattro tinte ai quattro versi, sfumate in mezzo. */
export const falseColor = (v: Vec2Node): Vec3Node => {
  const d = normalize(v.add(vec2(1e-5, 0)));
  const along = (x: number, y: number): FloatNode => max(dot(d, vec2(x, y)), 0).pow(2) as unknown as FloatNode;
  return tint(FALSE.left)
    .mul(along(-1, 0))
    .add(tint(FALSE.right).mul(along(1, 0)))
    .add(tint(FALSE.up).mul(along(0, -1)))
    .add(tint(FALSE.down).mul(along(0, 1))) as unknown as Vec3Node;
};
