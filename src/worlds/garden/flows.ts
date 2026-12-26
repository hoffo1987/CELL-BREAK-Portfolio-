import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, clamp, distance, float, fract, mix, modelWorldMatrix, smoothstep, step, uniform, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { tonesOf } from './colors';
import { corner, CubeList, oneOf, perCube, placeCube } from './cubes';
import { atX, atY, CELL } from './grid';
import { K } from './kinds';
import { FALLS, POND } from './land';
import type { Matter } from './matter';
import { hash3, randomFrom } from './noise';
import type { Sky } from './sky';

/**
 * Tutto ciò che zampilla in tondo: gocce, spruzzi, il vapore del bollitore, le faville. Ogni cubo nasce in un punto, segue la sua
 * parabola e ricomincia: lo fa lo shader, la pagina non muove niente. I veli d'acqua stanno in falls.ts.
 */

interface Flow {
  count: number;
  /** Scatola da cui nascono, in cubi. */
  from: readonly [number, number, number];
  to: readonly [number, number, number];
  /** Cubi al secondo, con un po' di caso su ogni asse, e cubi al secondo quadrato. */
  speed: readonly [number, number, number];
  scatter: readonly [number, number, number];
  gravity: number;
  seconds: number;
  /** Misura alla nascita e alla fine, e quanto si allunga chi cade in fretta. */
  size: readonly [number, number];
  stretch?: number;
  tones: readonly string[];
  /** Quanto fa luce da solo. */
  glow?: number;
  /** D'inverno l'acqua gela: ne resta un filo. */
  freezes?: boolean;
}

const FOAM = ['ffffff', 'eaf7fd', 'd6f3fb', 'c4ebf7'];
/** Da più vicino di così, in unità, i cubi d'acqua si fanno piccoli: sul ciglio della cascata sarebbero lastre. */
const ARM = 0.95;

export function createFlows(matter: Matter, sky: Sky, time: FloatNode, spill: readonly [number, number, number], keep: <T extends { dispose(): void }>(thing: T) => T) {
  const water = tonesOf('saltoAcqua', 0);
  const [sx, sy, sz] = spill;
  const flows: readonly Flow[] = [
    // Il canale in cima corre verso il salto: cubetti a pelo d'acqua, più fitti vicino al ciglio.
    {
      count: 84, from: [FALLS.x0 + 0.2, FALLS.top + 0.74, FALLS.z - 18], to: [FALLS.x1 + 0.8, FALLS.top + 0.86, FALLS.z - 9.6],
      speed: [0, 0, 6.6], scatter: [0.3, 0, 1.4], gravity: 0, seconds: 1.5, size: [0.5, 0.95], tones: [...FOAM, ...water], freezes: true,
    },
    // Le gocce che si staccano davanti al velo della cascata.
    {
      count: 60, from: [FALLS.x0 + 0.5, FALLS.top + 0.6, FALLS.z + 0.2], to: [FALLS.x1 + 0.5, FALLS.top + 1.2, FALLS.z + 0.8],
      speed: [0, -4, 4.6], scatter: [1.1, 2, 1.4], gravity: -50, seconds: 1.02, size: [0.6, 0.45], stretch: 0.9, tones: FOAM, freezes: true,
    },
    // Gli spruzzi dove batte.
    {
      count: 90, from: [FALLS.x0 - 0.5, POND.level + 0.6, FALLS.z + 1], to: [FALLS.x1 + 1.5, POND.level + 0.9, FALLS.z + 4.5],
      speed: [0, 13, 3.5], scatter: [5, 6, 4], gravity: -44, seconds: 0.62, size: [0.85, 0.15], tones: FOAM, freezes: true,
    },
    // E quelle attorno al ruscello che salta giù dall'isola.
    {
      count: 70, from: [sx - 2.4, sy, sz - 1], to: [sx + 2.4, sy + 0.9, sz + 1],
      speed: [-3.4, -1, 8.6], scatter: [2.2, 1, 2.2], gravity: -26, seconds: 2.7, size: [0.7, 0.2], stretch: 0.8, tones: FOAM, freezes: true,
    },
    // Il fumo del bollitore e quello dell'incenso sono cubetti che si fanno piccoli salendo.
    {
      count: 16, from: [51, 15, -4], to: [52, 15.4, -3],
      speed: [0.4, 3.4, 1.1], scatter: [0.8, 0.8, 0.7], gravity: 0, seconds: 2.6, size: [0.62, 0.05], tones: ['ffffff', 'eef2f6'],
    },
    {
      count: 12, from: [49.2, 10.8, -4.6], to: [50.8, 11, -3.2],
      speed: [0, 3.6, 0], scatter: [1.2, 1.4, 1.2], gravity: 0, seconds: 1.5, size: [0.32, 0.02], tones: ['ffb347', 'ff7a2a'], glow: 4,
    },
  ];

  const cubes = new CubeList();
  const [run, bend]: [number[], number[]] = [[], []];
  const random = randomFrom(91);
  flows.forEach((flow, index) => {
    for (let i = 0; i < flow.count; i++) {
      const at = [0, 1, 2].map((axis) => flow.from[axis]! + (flow.to[axis]! - flow.from[axis]!) * random()) as [number, number, number];
      const speed = [0, 1, 2].map((axis) => flow.speed[axis]! + (random() * 2 - 1) * flow.scatter[axis]!) as [number, number, number];
      cubes.add(atX(at[0]), atY(at[1]), atX(at[2]), oneOf(flow.tones, hash3(i, index, 0, 501)), flow.glow ?? 0, (i + random()) / flow.count);
      run.push(speed[0] * CELL, speed[1] * CELL, speed[2] * CELL, flow.gravity * CELL * 0.5);
      bend.push(flow.seconds, flow.size[0] * (0.7 + random() * 0.6), flow.size[1] * (0.7 + random() * 0.6), (flow.stretch ?? 0) + (flow.freezes ? 10 : 0));
    }
  });

  /** 1 = l'acqua corre, 0 = è gelata. */
  const thaw = uniform(1);
  const at = attribute<'vec4'>('at', 'vec4');
  const speed = attribute<'vec4'>('run', 'vec4');
  const life = attribute<'vec4'>('bend', 'vec4');
  const paint = attribute<'vec4'>('paint', 'vec4');
  const isWater = step(5, life.w);
  const t = fract(at.w.add(time.div(life.x)));
  const s = t.mul(life.x);
  const stretch = life.w.sub(isWater.mul(10));
  const grown = smoothstep(0, 0.06, t);
  // Gelando resta un cubo su quattro.
  const flowing = mix(float(1), step(fract(at.w.mul(977)), thaw.mul(0.8).add(0.22)), isWater);
  const spot = at.xyz.add(speed.xyz.mul(s)).add(vec3(0, speed.w.mul(s).mul(s), 0));
  const inHand = clamp(distance(modelWorldMatrix.mul(vec4(spot, 1)).xyz, cameraPosition).div(ARM), 0.34, 1);
  const size = mix(life.y, life.z, t.mul(t)).mul(grown).mul(flowing).mul(mix(float(1), inHand, isWater)).mul(CELL);
  const material = keep(new THREE.MeshLambertNodeMaterial());
  placeCube(material, spot as unknown as Vec3Node, vec3(1, stretch.mul(t).add(1), 1).mul(size) as unknown as Vec3Node);
  const color = paint.rgb.mul(matter.veilOf(K.saltoAcqua));
  material.colorNode = vec4(color, 1) as unknown as Vec4Node;
  material.emissiveNode = color.mul(paint.a.add(mix(float(0.05), float(0.16), isWater).mul(sky.u.air))) as unknown as Vec3Node;
  const mesh = new THREE.Mesh(keep(cubes.geometry({ run: perCube(run, 4), bend: perCube(bend, 4) }, corner())), material);
  mesh.frustumCulled = false;
  return { mesh, thaw };
}
