import * as THREE from 'three/webgpu';
import { attribute, clamp, float, floor, fract, hash, max, mix, smoothstep, uniform, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { corner, manyCubes, perCube, placeCube } from './cubes';
import { CELL, MID } from './grid';
import { K } from './kinds';
import { FALLS } from './land';
import type { Matter } from './matter';
import type { Sky } from './sky';

/**
 * I due salti d'acqua: la cascata della montagna e il ruscello che si butta giù dall'isola. Un velo è fatto di fili affiancati, e in ogni
 * filo i cubi si inseguono senza lasciare vuoti: chi cade più in fretta è più lungo. D'inverno il velo si ferma dov'è, ed è ghiaccio.
 */

interface Veil {
  /** Il centro del ciglio, e quanto è largo. */
  at: readonly [number, number, number];
  wide: number;
  /** Cubi al secondo con cui salta (x, z) e con cui comincia a scendere; poi accelera. */
  leap: readonly [number, number];
  drop: number;
  gravity: number;
  seconds: number;
  /** Cubi per filo, e quanto il velo si sfilaccia in fondo. */
  rows: number;
  fray: number;
}
/** Larghezza di un filo, in cubi. */
const STRAND = 0.67;

export function createFalls(
  matter: Matter, sky: Sky, spill: readonly [number, number, number], thaw: FloatNode & { value: number }, keep: <T extends { dispose(): void }>(thing: T) => T,
) {
  const [sx, sy, sz] = spill;
  const veils: readonly Veil[] = [
    { at: [(FALLS.x0 + FALLS.x1 + 1) / 2, FALLS.top + 0.62, FALLS.z - 0.1], wide: 8, leap: [0, 2.6], drop: 4.5, gravity: 46, seconds: 1.05, rows: 26, fray: 0.3 },
    { at: [sx, sy + 0.7, sz], wide: 5, leap: [-3.4, 8.6], drop: 1, gravity: 26, seconds: 2.7, rows: 46, fray: 1 },
  ];
  const [lip, course, strand]: [number[], number[], number[]] = [[], [], []];
  const box = new THREE.Box3();
  veils.forEach(({ at: [x, y, z], wide, leap: [vx, vz], drop, gravity, seconds, rows, fray }, v) => {
    const strands = Math.round(wide / STRAND);
    const long = Math.hypot(vx, vz);
    const depth = drop * seconds + (gravity * seconds ** 2) / 2;
    box.expandByPoint(new THREE.Vector3(x, y - MID, z)).expandByPoint(new THREE.Vector3(x + vx * seconds, y - MID - depth, z + vz * seconds));
    for (let i = 0; i < strands; i++) {
      // I fili si allineano di traverso al salto e cadendo si allargano un poco.
      const off = (i + 0.5 - strands / 2) * STRAND;
      const [ax, az] = [vz / long, -vx / long];
      for (let row = 0; row < rows; row++) {
        lip.push(x + ax * off, y, z + az * off, row);
        course.push(vx + (ax * off * fray) / 2.4, vz + (az * off * fray) / 2.4, drop, gravity);
        strand.push(seconds, rows, v * 40 + i, fray);
      }
    }
  });

  /** I secondi d'acqua corsa: gelando si fermano. */
  const run = uniform(0);
  const start = attribute<'vec4'>('lip', 'vec4');
  const speed = attribute<'vec4'>('course', 'vec4');
  const life = attribute<'vec4'>('strand', 'vec4');
  const chanceOf = (seed: FloatNode, salt: number): FloatNode => hash(seed.add(salt)) as unknown as FloatNode;
  const streak = chanceOf(life.z.mul(977) as unknown as FloatNode, 3);
  const turns = run.div(life.x).mul(life.y).add(streak.mul(9));
  // Ogni cubo scende di fila in fila portandosi dietro il suo caso.
  const seed = floor(turns).sub(start.w).add(200).mul(61).add(life.z.mul(7919)) as unknown as FloatNode;
  const [chance, other] = [chanceOf(seed, 11), chanceOf(seed, 23)];
  const t = start.w.add(fract(turns)).div(life.y);
  const s = t.mul(life.x);
  const fall = speed.z.mul(s).add(speed.w.mul(s).mul(s).mul(0.5));
  const long = speed.z.add(speed.w.mul(s)).mul(life.x).div(life.y);
  const foam = varying(clamp(chance.mul(0.62).add(streak.mul(0.42)).add(t.mul(0.3)).sub(0.42).mul(2.2), 0, 1));
  // In fondo il velo si rompe: alcuni cubi si stringono, altri mancano.
  const frayed = float(1).sub(smoothstep(0.55, 1, t).mul(other.mul(0.7).add(0.5)).mul(life.w));
  const across = float(STRAND).mul(chance.mul(0.36).add(0.96)).mul(frayed);
  const out = chance.sub(0.5).mul(0.7).add(foam.mul(0.5)).mul(smoothstep(0, 0.12, t));
  const ahead = vec3(speed.x, 0, speed.y).normalize();
  const middle = start.xyz.add(vec3(speed.x.mul(s), fall.negate(), speed.y.mul(s))).add(ahead.mul(out)).sub(vec3(0, MID, 0)).mul(CELL);

  const material = keep(new THREE.MeshLambertNodeMaterial());
  placeCube(material, middle as unknown as Vec3Node, vec3(across, max(long.mul(1.12), 0.7).mul(frayed), across).mul(CELL) as unknown as Vec3Node);
  const deep = matter.tintOf(K.acqua, varying(other) as unknown as FloatNode);
  const color = mix(deep, vec3(0.9, 0.97, 1), foam.mul(0.9).add(0.06)).mul(matter.veilOf(K.saltoAcqua, K.acqua));
  material.colorNode = vec4(color, 1) as unknown as Vec4Node;
  material.emissiveNode = color.mul(sky.u.air.mul(0.14).add(0.03)) as unknown as Vec3Node;
  const water = keep(manyCubes(corner(), { lip: perCube(lip, 4), course: perCube(course, 4), strand: perCube(strand, 4) }));
  // Dove stanno i cubi lo sa solo lo shader: questa è la sfera che contiene i due salti.
  box.expandByScalar(6).getBoundingSphere((water.boundingSphere = new THREE.Sphere()));
  water.boundingSphere.radius *= CELL;
  water.boundingSphere.center.multiplyScalar(CELL);
  const mesh = new THREE.Mesh(water, material);

  return {
    mesh,
    update(dt: number): void {
      run.value += dt * thaw.value;
    },
  };
}
