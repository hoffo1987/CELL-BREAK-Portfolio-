import * as THREE from 'three/webgpu';
import { cos, float, instanceIndex, mix, sin, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl';
import type { Vec3Node } from '../../engine/worlds/types';
import { col, type Lume, NIGHT } from './luce';

/**
 * Le due molle dietro la freccia: la riportano su dopo ogni pressata. Le spire si allargano davvero:
 * il filo resta dello stesso spessore e cambia solo il passo.
 */

const TURNS = 17;
const RADIUS = 0.072;
const WIRE = 0.0135;
/** Dove stanno, in misure della pressa: il gancio di sopra è sulla traversa, quello di sotto sta `hook` sopra la punta della freccia. Chiuse, sono lunghe `short`. */
export const SPOT = { x: 0.56, z: -0.42, top: 0.9, hook: 0.68, short: 0.17 } as const;

export function createMolla(lume: Lume) {
  const high = uniform(SPOT.top);
  const long = uniform(1);
  const geometry = new THREE.PlaneGeometry(1, 1, TURNS * 14, 6);
  const material = new THREE.MeshBasicNodeMaterial();
  {
    const u = uv().x;
    const turn = u.mul(TURNS * Math.PI * 2);
    const round = uv().y.mul(Math.PI * 2);
    // Ai capi il filo si raddrizza verso il gancio.
    const wide = smoothstep(0, 0.035, u).mul(smoothstep(0, 0.035, u.oneMinus())).mul(RADIUS);
    const out = wide.add(cos(round).mul(WIRE));
    const side = float(instanceIndex).mul(2).sub(1).mul(SPOT.x);
    const height = high.sub(u.mul(long)).add(sin(round).mul(WIRE));
    material.positionNode = vec3(cos(turn).mul(out).add(side), height, sin(turn).mul(out).add(SPOT.z)) as unknown as Vec3Node;
    // La luce viene da sotto: ogni spira è chiara nel ventre e scura in cima.
    const under = sin(round).mul(0.5).add(0.5);
    const steel = mix(col('#E9F4F6'), col('#234F66'), smoothstep(0.15, 0.85, under));
    material.colorNode = vec4(mix(col(NIGHT), steel, lume.level.mul(0.85).add(0.15)), 1);
    material.side = THREE.DoubleSide;
  }
  const mesh = new THREE.InstancedMesh(geometry, material, 2);
  mesh.frustumCulled = false;

  return {
    mesh,
    /** Le altezze dei due ganci. */
    stretch(top: number, hook: number) {
      high.value = top;
      long.value = top - hook;
    },
    dispose() {
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
