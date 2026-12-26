import * as THREE from 'three/webgpu';
import {
  abs, attribute, clamp, distance, dot, float, floor, fract, fwidth, length, max, min, mix, normalize, normalLocal, positionLocal, smoothstep, step, texture, uniform,
  varying, vec3,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { CloudPaint } from './clouds';
import { manyCubes, perCube, stair } from './cubes';
import { SEA, STEEPEST, TILE } from './cumulus';
import { hash3 } from './noise';

/**
 * Il mare di nuvole: colonne di cubi che salgono e scendono una per una mentre il vento attraversa la mappa. Si scostano dove passa
 * la mano, dove arriva l'occhio e dove qualcuno tocca.
 */

/** Lato dei cubi all'orizzonte. Verso l'isola ogni cella si divide in quattro, due volte: stanno tutte sulla stessa griglia, senza buchi. */
const COARSE = 0.48;
const SPLITS = [13, 4.8] as const;
/** Lato di una zolla di mare: quelle fuori dall'inquadratura non si disegnano. */
const PATCH = 7.68;
/** Di quanto una parete scende sotto il piede: dove due misure si incontrano le quote non combaciano al millimetro. */
const SKIRT = 0.3;
/** L'onda di un tocco: quanto corre, in unità al secondo, e quanto dura. */
const RIPPLE = { speed: 3.2, seconds: 2.6 };

/** Le celle, zolla per zolla: centro (x, z) e lato. */
function patches(): number[][] {
  const found = new Map<string, number[]>();
  const split = (x: number, z: number, cell: number, level: number): void => {
    // Il confine fra due misure è frastagliato: un cerchio netto dall'alto si vedrebbe.
    const edge = SPLITS[level];
    if (edge !== undefined && Math.hypot(x, z) + (hash3(Math.round(x * 50), level, Math.round(z * 50), 411) - 0.5) * 1.6 < edge) {
      for (const dz of [-0.25, 0.25]) for (const dx of [-0.25, 0.25]) split(x + dx * cell, z + dz * cell, cell / 2, level + 1);
      return;
    }
    const key = `${Math.floor(x / PATCH)},${Math.floor(z / PATCH)}`;
    const patch = found.get(key) ?? [];
    patch.push(x, z, cell);
    found.set(key, patch);
  };
  const n = Math.ceil(SEA.radius / COARSE);
  for (let k = -n; k < n; k++)
    for (let i = -n; i < n; i++) if (Math.hypot(i + 0.5, k + 0.5) * COARSE < SEA.radius) split((i + 0.5) * COARSE, (k + 0.5) * COARSE, COARSE, 0);
  return [...found.values()];
}

/** `light` e `eye` nelle coordinate dell'isola, che girano con lei. */
export function createSea(cumulus: THREE.Texture, light: Vec3Node, eye: Vec3Node, paint: CloudPaint, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const group = new THREE.Group();
  const drift = uniform(new THREE.Vector2());
  /** Dove la mano apre le nuvole, e quanto. */
  const wake = uniform(new THREE.Vector3());
  /** Un tocco: dove (x, z), da quanti secondi, quanta forza resta. */
  const ripple = uniform(new THREE.Vector4(0, 0, RIPPLE.seconds, 0));
  /** Da che parte (x, z) l'astro tocca l'orizzonte, e quanto è basso: lì davanti il mare si abbassa e lo lascia vedere intero. */
  const sunset = uniform(new THREE.Vector3(0, 1, 0));

  const spot = attribute<'vec3'>('spot', 'vec3');
  const at = spot.xy as unknown as Vec2Node;
  const cell = spot.z;
  const mapAt = (where: Vec2Node): Vec4Node => texture(cumulus, where.add(drift).div(TILE)).level(float(0)) as unknown as Vec4Node;

  // Sotto l'isola il mare resta basso; anche in fondo, dove i cubi sono grossi e i cumuli alti sembrerebbero palazzi.
  const away = length(at);
  const isTowards = smoothstep(0.95, 0.985, dot(at.div(max(away, 0.01)), sunset.xy)).mul(smoothstep(2, 5, away)).mul(sunset.z);
  const swell = mix(0.6, 1, smoothstep(1.5, 6, away)).mul(smoothstep(8, 16, away).mul(-0.36).add(1)).mul(float(1).sub(isTowards.mul(0.8)));
  /** La quota della cima di una colonna: va a mezzi cubi, e scatta dolcemente da una all'altra. */
  const topOf = (where: Vec2Node, map: Vec4Node): FloatNode => {
    const rise = cell.mul(0.5);
    const steps = map.r.mul(SEA.tall).mul(swell).div(rise);
    const level = floor(steps).add(smoothstep(0, 0.35, fract(steps))).mul(rise);
    const dent = smoothstep(1.5, 0.25, distance(where, wake.xy)).mul(wake.z).mul(1.1).add(smoothstep(1.5, 0.3, distance(where, eye.xz)).mul(1.1));
    // Il tocco apre un buco e alza un anello di colonne che si allarga.
    const front = ripple.z.mul(RIPPLE.speed).add(0.5);
    const from = distance(where, ripple.xy);
    const wave = smoothstep(1.2, 0, abs(from.sub(front))).mul(0.62).sub(smoothstep(front, 0, from).mul(0.8)).mul(ripple.w);
    return level.sub(dent).add(wave).add(SEA.y) as unknown as FloatNode;
  };

  const isWall = float(1).sub(normalLocal.y);
  const beside = at.add(normalLocal.xz.mul(cell)) as unknown as Vec2Node;
  const [ownMap, nextMap] = [mapAt(at), mapAt(beside)];
  const [own, next] = [topOf(at, ownMap), topOf(beside, nextMap)];
  // La parete guarda verso la più bassa delle due colonne e ha il colore della più alta.
  const isMine = max(step(next, own), normalLocal.y);
  const [high, low] = [max(own, next), min(own, next)];
  const y = mix(own, mix(high, low.sub(SKIRT), positionLocal.y.negate()), isWall);
  const face = mix(vec3(0, 1, 0), normalLocal.mul(isMine.mul(2).sub(1)), isWall);
  const map = mix(nextMap, ownMap, isMine);

  const slope = map.ba.sub(0.5).mul(STEEPEST * 2).mul(swell);
  const round = normalize(vec3(slope.x.negate(), 0.72, slope.y.negate()));
  // Chi sta dietro a un cumulo più alto, verso il sole, è in ombra; e l'isola fa la sua, grande e morbida.
  const flat = max(length(light.xz), 0.001);
  const above = (far: number): FloatNode =>
    mapAt(at.add(light.xz.div(flat).mul(far)) as unknown as Vec2Node).r.sub(map.r).mul(SEA.tall).mul(swell).sub(light.y.div(flat).mul(far)) as unknown as FloatNode;
  const hidden = smoothstep(-0.12, 0.42, max(above(0.42), max(above(1.1), above(2.4))));
  const eclipse = smoothstep(1.9, 0.6, length(at.add(light.xz.div(max(light.y, 0.3)).mul(-SEA.y))));
  const sun = clamp(dot(normalize(mix(face, round, 0.66)), light), 0, 1).mul(float(1).sub(max(hidden.mul(0.8), eclipse.mul(0.8))));
  const open = clamp(map.r.sub(map.g).mul(2.3).add(map.r.mul(0.6)).add(0.22), 0, 1);

  const material = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  material.positionNode = vec3(at.x.add(positionLocal.x.mul(cell)), y, at.y.add(positionLocal.z.mul(cell))) as unknown as Vec3Node;
  // I giunti fra un cubo e l'altro, finché sono più larghi di un pixel. Ai piedi di una parete alta arriva meno luce.
  const depth = varying(high.sub(y).mul(isWall));
  const side = varying(cell);
  const across = max(abs(positionLocal.x), abs(positionLocal.z));
  const isTop = float(1).sub(varying(isWall));
  const layer = abs(fract(depth.div(side)).sub(0.5));
  const near = smoothstep(0.4, 0.08, fwidth(depth.div(side)).add(fwidth(positionLocal.x)).add(fwidth(positionLocal.z)));
  const seam = mix(smoothstep(0.4, 0.5, layer), smoothstep(0.42, 0.5, across), isTop).mul(near).mul(0.1);
  const foot = smoothstep(0, 1.3, depth).mul(0.4);
  material.colorNode = paint(varying(sun) as unknown as FloatNode, varying(open).mul(float(1).sub(foot)).sub(seam) as unknown as FloatNode);

  const cube = keep(stair());
  for (const cells of patches()) {
    const geometry = keep(manyCubes(cube, { spot: perCube(cells, 3) }));
    const box = new THREE.Box3();
    for (let i = 0; i < cells.length; i += 3) box.expandByPoint(new THREE.Vector3(cells[i], SEA.y + 1, cells[i + 1]));
    geometry.boundingSphere = box.expandByScalar(COARSE).expandByVector(new THREE.Vector3(0, SEA.tall, 0)).getBoundingSphere(new THREE.Sphere());
    group.add(new THREE.Mesh(geometry, material));
  }

  return {
    group,
    wake,
    sunset,
    drop(x: number, z: number): void {
      ripple.value.set(x, z, 0, 1);
    },
    update(dt: number, wind: number): void {
      drift.value.x += dt * 0.05 * wind;
      drift.value.y += dt * 0.021 * wind;
      ripple.value.z = Math.min(RIPPLE.seconds, ripple.value.z + dt);
      ripple.value.w = (1 - ripple.value.z / RIPPLE.seconds) ** 1.4;
    },
  };
}
