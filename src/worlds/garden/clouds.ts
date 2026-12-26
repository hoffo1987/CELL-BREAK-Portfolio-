import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, clamp, distance, dot, float, floor, fract, fwidth, max, mix, modelWorldMatrix, normalize, normalLocal, positionLocal, pow,
  smoothstep, uniform, varying, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { corner, manyCubes, perCube, towards } from './cubes';
import { hash3 } from './noise';
import { createSea } from './sea';
import type { Sky } from './sky';

/** Le nuvole: il mare sotto, e i cumuli di cubi che stanno attorno all'isola e in alto nel cielo. */

/** Il colore di un cubo di nuvola: `sun` 0-1 è quanta luce diretta prende, `open` 0-1 quanto cielo vede. */
export type CloudPaint = (sun: FloatNode, open: FloatNode) => Vec4Node;

interface Cumulus {
  /** Centro della base, in unità e nelle coordinate dell'isola. */
  at: readonly [number, number, number];
  /** Larghezza in cubi e lato di un cubo. */
  wide: number;
  cell: number;
}
const FINE = 0.12;
const FAR = 0.3;
const CUMULI: readonly Cumulus[] = [
  // Bassi, attorno all'isola: escono dal mare.
  { at: [-4.1, -1.7, 1.3], wide: 24, cell: FINE },
  { at: [4.6, -1.35, -1.6], wide: 29, cell: FINE },
  { at: [-5.6, -0.9, -2.8], wide: 31, cell: FINE },
  // Alti e lontani: ognuno sta dietro a un'inquadratura.
  { at: [-9.5, 2.6, -11], wide: 25, cell: FAR },
  { at: [4.5, 4.4, -14.5], wide: 27, cell: FAR },
  { at: [12.5, 2, -9.5], wide: 24, cell: FAR },
  { at: [-1.5, 8.6, -11], wide: 22, cell: FAR },
  { at: [-15, 3.6, -5.5], wide: 25, cell: FAR },
  { at: [-10.5, 0.4, 12.5], wide: 24, cell: FAR },
  { at: [2.5, 2.4, 16], wide: 24, cell: FAR },
  { at: [15, 1.6, 4.5], wide: 24, cell: FAR },
];

/** Una nuvola di cubi: base quasi piatta e cupole sopra. Di ogni colonna servono cima, altezza, e da che parte guarda la cupola lì. */
function columnsOf({ wide, cell }: Cumulus, seed: number): { spots: Float32Array; rounds: Float32Array } {
  const [a, b] = [wide / 2, wide * 0.29];
  const lumps = Array.from({ length: 11 }, (_, i) => {
    // Le cupole più grosse stanno in mezzo, le piccole ai bordi.
    const turn = i * 2.4 + hash3(seed, i, 0, 421) * 1.2;
    const out = Math.sqrt((i + 0.4) / 11) * 0.74;
    return { x: Math.cos(turn) * out * a, z: Math.sin(turn) * out * b, r: wide * (0.25 - out * 0.15 + hash3(seed, i, 1, 421) * 0.07), y: (1 - out) * wide * 0.05 };
  });
  const spots: number[] = [];
  const rounds: number[] = [];
  for (let z = -Math.ceil(b * 1.4); z <= b * 1.4; z++)
    for (let x = -Math.ceil(a * 1.2); x <= a * 1.2; x++) {
      let [top, nx, ny, nz] = [0, 0, 1, 0];
      for (const lump of lumps) {
        const d2 = (x - lump.x) ** 2 + (z - lump.z) ** 2;
        if (d2 >= lump.r ** 2) continue;
        const up = Math.sqrt(lump.r ** 2 - d2);
        if (lump.y + up <= top) continue;
        [top, nx, ny, nz] = [lump.y + up, (x - lump.x) / lump.r, up / lump.r, (z - lump.z) / lump.r];
      }
      const tall = Math.round(top + (hash3(x, seed, z, 422) - 0.5) * 0.7);
      if (tall < 1) continue;
      // Sotto la pancia è appena tonda, a gradini.
      const foot = -Math.round(Math.max(0, 1 - (x / a) ** 2 - (z / b) ** 2) * wide * 0.06 + hash3(x >> 1, seed, z >> 1, 423) * 0.9);
      spots.push(x * cell, tall * cell, z * cell, (tall - foot) * cell);
      rounds.push(nx, ny, nz, hash3(x, seed, z, 424));
    }
  return { spots: Float32Array.from(spots), rounds: Float32Array.from(rounds) };
}

export function createClouds(sky: Sky, cumulus: THREE.Texture, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const group = new THREE.Group();
  const { u, star } = sky;
  /** L'occhio, nelle coordinate dell'isola. */
  const eye = uniform(new THREE.Vector3());

  const paint: CloudPaint = (sun, open) => {
    // Nelle valli il blu del cielo, sulle creste il colore della luce: è il contrasto che fa il volume.
    const shade = mix(u.top, u.above, open.mul(0.55).add(0.12)).mul(open.mul(0.42).add(0.3));
    const bright = mix(u.sun, u.cloud, 0.6).mul(u.power.mul(0.36).add(0.12)).mul(open.mul(open).mul(0.82).add(0.18)).mul(smoothstep(0.16, 1, sun));
    // Guardando verso l'astro i bordi sottili si accendono da dietro.
    const lining = pow(max(dot(sky.ray, u.star), 0), 9).mul(open).mul(float(1.15).sub(sun)).mul(u.power).mul(0.32);
    const body = shade.add(bright).mul(u.air).add(u.cloud.mul(u.cloudGlow).mul(open).mul(0.42));
    return vec4(body.add(u.sun.mul(lining)), 1) as unknown as Vec4Node;
  };

  const sea = createSea(cumulus, u.key as unknown as Vec3Node, eye as unknown as Vec3Node, paint, keep);
  group.add(sea.group);

  // ---------------------------------------------------------------- i cumuli
  const cube = attribute<'vec4'>('spot', 'vec4');
  const round = attribute<'vec4'>('round', 'vec4');
  const cell = attribute<'float'>('cell', 'float');
  const middle = vec3(cube.x, cube.y.sub(cube.w.mul(0.5)), cube.z);
  const place = modelWorldMatrix.mul(vec4(middle, 1)).xyz;
  // Davanti all'occhio, e fra l'occhio e l'isola, i cubi si fanno piccoli fino a sparire: la camera arriva e le nuvole si aprono.
  const along = clamp(dot(place.sub(cameraPosition), cameraPosition.negate()).div(dot(cameraPosition, cameraPosition)), 0, 1);
  const parted = smoothstep(1.1, 3, distance(place, cameraPosition)).mul(smoothstep(0.9, 1.9, distance(place, cameraPosition.mul(float(1).sub(along)))));
  const flip = towards(middle as unknown as Vec3Node);
  const [at, face] = [positionLocal.mul(flip), varying(normalLocal.mul(flip))];
  const material = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  material.positionNode = middle.add(at.mul(vec3(cell, cube.w, cell)).mul(parted)) as unknown as Vec3Node;
  const side = varying(cell);
  const depth = varying(float(0.5).sub(at.y).mul(cube.w));
  const isTop = max(face.y, 0);
  // Scendendo lungo una colonna la cupola si gira verso l'esterno, e in fondo guarda in giù.
  const layer = floor(depth.div(side).add(0.001).min(cube.w.div(cell).sub(0.5)));
  const down = varying(cube.w.div(cell));
  const curved = normalize(varying(round.xyz).sub(vec3(0, layer.div(max(down, 1)).mul(1.35), 0)));
  const facing = normalize(mix(face, curved, 0.66));
  const sun = clamp(dot(facing, u.key).mul(0.85).add(0.15), 0, 1);
  const inFace = max(max(abs(positionLocal.x).mul(float(1).sub(abs(normalLocal.x))), abs(positionLocal.z).mul(float(1).sub(abs(normalLocal.z)))), 0);
  const near = smoothstep(0.4, 0.08, fwidth(depth.div(side)).add(fwidth(positionLocal.x)).add(fwidth(positionLocal.z)));
  const seam = max(smoothstep(0.42, 0.5, inFace), smoothstep(0.42, 0.5, abs(fract(depth.div(side)).sub(0.5))).mul(float(1).sub(isTop))).mul(near).mul(0.08);
  const open = clamp(curved.y.mul(0.34).add(0.62).add(varying(round.w).sub(0.5).mul(0.12)), 0, 1);
  material.colorNode = paint(sun as unknown as FloatNode, open.sub(seam) as unknown as FloatNode);

  const box = keep(corner());
  const cumuli = CUMULI.map((cloud, i) => {
    const { spots, rounds } = columnsOf(cloud, i);
    const geometry = keep(manyCubes(box, { spot: perCube(spots, 4), round: perCube(rounds, 4), cell: perCube(new Float32Array(spots.length / 4).fill(cloud.cell), 1) }));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), cloud.wide * cloud.cell * 0.72);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.fromArray(cloud.at);
    group.add(mesh);
    return mesh;
  });

  return {
    group,
    wake: sea.wake,
    eye,
    /** Un sasso nelle nuvole, nelle coordinate dell'isola. */
    drop: sea.drop,
    /** `wind` 1 = brezza normale; `now` in secondi. */
    update(dt: number, now: number, wind: number): void {
      sea.update(dt, wind);
      const flat = Math.max(0.001, Math.hypot(star.x, star.z));
      sea.sunset.value.set(star.x / flat, star.z / flat, 1 - THREE.MathUtils.smoothstep(star.y, 0.04, 0.2));
      // Vanno e vengono di poco: dietro a ogni inquadratura la sua nuvola ci resta.
      for (let i = 0; i < cumuli.length; i++) {
        const { at, cell: size } = CUMULI[i]!;
        const reach = size === FAR ? 0.9 : 0.35;
        const { position } = cumuli[i]!;
        position.x = at[0] + Math.sin(now * 0.045 + i * 1.7) * reach;
        position.y = at[1] + Math.sin(now * 0.21 + i) * 0.05;
        position.z = at[2] + Math.cos(now * 0.037 + i * 2.3) * reach * 0.5;
      }
    },
  };
}
