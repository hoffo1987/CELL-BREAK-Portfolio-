import * as THREE from 'three/webgpu';
import {
  abs, attribute, cos, dot, float, Fn, fract, hash, instanceIndex, length, max, mix, modelWorldMatrix, normalize, normalLocal, positionLocal,
  sin, smoothstep, step, uniform, varying, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldTarget } from '../../engine/worlds/types';
import { type Aria, glowThrough, linear } from './aria';
import { FORK } from './corteccia';
import { isTouching, type Prop } from './mano';
import { type Keep, spin } from './posa';
import { WIND } from './ripresa';

/** Le foglie d'ulivo viste da vicino: quelle che il vento fa passare davanti all'obiettivo, e quella rimasta nella forca, da soffiare via. */

const FLYING = 26;
/** Lunghezza di una foglia, in unità: come quelle della chioma. */
const LONG = 0.046;

/** Lanceolata, coi bordi appena arrotolati in giù e la costa in mezzo. `aFoglia` = traverso -1..1, lungo 0-1. */
function oliveLeaf(): THREE.BufferGeometry {
  const rows = 9;
  const cols = 4;
  const position: number[] = [];
  const at: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const half = 0.004 + 0.118 * Math.sin(Math.PI * v ** 0.86) ** 0.85;
    for (let c = 0; c <= cols; c++) {
      const u = (c / cols) * 2 - 1;
      position.push(v - 0.5, u * half, 0.07 * Math.sin(Math.PI * v) - half * 0.42 * u * u - 0.05 * v * v);
      at.push(u, v);
      if (r === rows || c === cols) continue;
      const i = r * (cols + 1) + c;
      index.push(i, i + cols + 1, i + 1, i + 1, i + cols + 1, i + cols + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('aFoglia', new THREE.Float32BufferAttribute(at, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Verde scuro sopra, argento sotto, e in controluce ambra con la costa in ombra. `normal` sul set. */
function leafSkin(air: Aria, normal: Vec3Node, seed: FloatNode): Vec4Node {
  const at = varying(attribute<'vec2'>('aFoglia', 'vec2')) as unknown as Vec2Node;
  const ray = normalize(air.place.sub(air.eyeNode)).toVar();
  const n = normalize(normal).toVar();
  // Da che parte la guardiamo: sotto è chiara e opaca, sopra scura e lucida.
  const side = step(0, dot(n, ray)).toVar();
  const seen = n.mul(side.mul(-2).add(1)).toVar() as unknown as Vec3Node;
  const rib = smoothstep(0.02, 0.13, abs(at.x)).toVar();
  const barbs = sin(abs(at.x).mul(9).sub(at.y.mul(62))).mul(0.5).add(0.5).mul(0.16).mul(rib);
  const face = mix(mix(linear('#3d4a22'), linear('#6f6a34'), seed.mul(seed)), linear('#7f8358'), side.mul(0.6));
  const skin = face.mul(rib.mul(0.45).add(0.55)).mul(barbs.mul(1.6).oneMinus());
  const behind = dot(seen, air.sunNode).negate().max(0);
  const ahead = dot(seen, air.sunNode).max(0);
  const amber = mix(vec3(0.62, 0.24, 0.02), vec3(1, 0.56, 0.12), seed);
  const through = amber.mul(behind.mul(0.75).add(0.25)).mul(glowThrough(air, 4).mul(1.15).add(0.12)).mul(rib.mul(0.62).add(0.38)).mul(barbs.oneMinus());
  const board = max(dot(seen, air.bounceNode.xyz), 0).mul(air.bounceNode.w);
  const color = air.color.sun.mul(through.add(skin.mul(ahead.mul(1.2).add(board.mul(0.55))))).add(air.color.ambient.mul(1.7).mul(skin));
  return vec4(color, 1) as unknown as Vec4Node;
}

/** Dove passano le foglie: attorno a che punto, quanto largo, e che strada fanno mentre si vedono. */
export interface Draught {
  center: readonly [number, number, number];
  spread: number;
  run: readonly [number, number, number];
}

export interface Fogliame {
  meshes: THREE.Mesh[];
  /** La foglia nella forca. */
  leaf: Prop;
  update(dt: number, draught: Draught | null, isAtFork: boolean): void;
}

/** I tempi della foglia: vola via, poi ne arriva un'altra. In secondi. */
const AWAY = 2.6;
const PAUSE = 2.2;
const FALL = 2.8;
const LABEL: WorldTarget = { id: 'foglia', label: 'Soffia via la foglia', kind: 'press' };

interface Options {
  isCalm: boolean;
  onBlow(): void;
}

export function buildFogliame(air: Aria, saddle: THREE.Vector3, keep: Keep, { isCalm, onBlow }: Options): Fogliame {
  const shape = keep(oliveLeaf());

  // ---------------------------------------------------------------- quelle che passano
  const center = uniform(new THREE.Vector3());
  const run = uniform(new THREE.Vector3());
  const spread = uniform(0.5);
  const flying = keep(new THREE.InstancedBufferGeometry());
  for (const name of ['position', 'normal', 'aFoglia'] as const) flying.setAttribute(name, shape.getAttribute(name));
  flying.setIndex(shape.getIndex());
  flying.instanceCount = FLYING;
  const passing = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  const vNormal = varying(vec3(0), 'vFogliaN') as unknown as Vec3Node;
  const vSeed = varying(float(0), 'vFogliaS') as unknown as FloatNode;
  passing.positionNode = Fn(() => {
    const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(7.31).add(n * 19.7)) as unknown as FloatNode;
    const { force } = air.gustAt((center as unknown as Vec3Node).xz as unknown as Vec2Node);
    const t = fract(air.timeNode.div(seed(1).mul(5).add(5)).add(seed(2)).add(force.mul(seed(3).mul(0.2).add(0.14)))).toVar();
    const home = vec3(seed(4), seed(5), seed(6)).sub(0.5).mul(2).mul(spread as unknown as FloatNode);
    const sway = sin(t.mul(seed(7).mul(9).add(9)).add(seed(8).mul(6.3)));
    const path = (run as unknown as Vec3Node).mul(t.sub(0.5)).add(vec3(sway.mul(0.07), cos(t.mul(17).add(seed(8).mul(6.3))).mul(0.05), sway.mul(-0.05)));
    const axis = normalize(vec3(seed(9), seed(10), seed(11)).sub(0.5).add(vec3(0.01, 0.02, 0.03))) as unknown as Vec3Node;
    const angle = t.mul(seed(12).mul(26).add(12)).add(seed(13).mul(6.28)) as unknown as FloatNode;
    const spot = (center as unknown as Vec3Node).add(home).add(path).toVar();
    // Nasce e sparisce a misura zero, sempre fuori dal centro del quadro; e addosso all'obiettivo non ci passa.
    const room = smoothstep(0.2, 0.48, length(spot.sub(air.eyeNode)));
    const size = smoothstep(0, 0.07, t).mul(smoothstep(0.93, 1, t).oneMinus()).mul(room).mul(seed(14).mul(0.5).add(0.7)).mul(LONG);
    const spun = spin(axis, angle);
    vNormal.assign(spun(normalLocal as unknown as Vec3Node));
    vSeed.assign(seed(15));
    return spot.add(spun(positionLocal as unknown as Vec3Node).mul(size));
  })() as unknown as Vec3Node;
  passing.colorNode = leafSkin(air, vNormal, vSeed);
  const swarm = new THREE.Mesh(flying, passing);
  swarm.frustumCulled = false;

  // ---------------------------------------------------------------- quella nella forca
  const own = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  const facing = varying((air.toSet as unknown as THREE.Node<'mat4'>).mul(modelWorldMatrix).mul(vec4(normalLocal, 0)).xyz) as unknown as Vec3Node;
  own.colorNode = leafSkin(air, facing, float(0.78) as unknown as FloatNode);
  const stuck = new THREE.Mesh(shape, own);
  stuck.scale.setScalar(LONG * 1.85);
  // In piedi, con la lama verso l'obiettivo e il sole dietro: di taglio, sul telefono, sarebbe un filo.
  const rest = saddle.clone().add(new THREE.Vector3(0, 0.032, 0.02));
  const pose = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.376, -0.273, 1.275));
  const grip = new THREE.Sphere(rest, 0.05);
  const tumble = new THREE.Quaternion();
  const axis = new THREE.Vector3(0.5, 0.7, 0.4).normalize();
  let clock = Infinity;
  let isHere = false;

  return {
    meshes: [swarm, stuck],
    leaf: {
      over: (ray, slack) => (isHere && clock > AWAY + PAUSE + FALL && isTouching(ray, grip, slack) ? LABEL : null),
      press() {
        clock = 0;
        onBlow();
      },
    },
    update(dt, draught, isAtFork) {
      isHere = isAtFork;
      stuck.visible = isAtFork;
      swarm.visible = draught !== null;
      if (draught) {
        center.value.set(...draught.center);
        run.value.set(...draught.run);
        spread.value = draught.spread;
      }
      if (!isAtFork) {
        clock = Infinity;
        return;
      }
      clock += dt;
      const time = air.time.value;
      const back = clock - AWAY - PAUSE;
      if (back >= FALL) {
        // Trema appena: è incastrata per il picciolo.
        stuck.position.copy(rest);
        stuck.quaternion.copy(pose).multiply(tumble.setFromAxisAngle(axis, isCalm ? 0 : Math.sin(time * 7) * 0.08 + Math.sin(time * 11.3) * 0.05));
      } else if (isCalm || (clock > AWAY && back < 0)) stuck.visible = false;
      else if (clock <= AWAY) {
        const t = clock;
        const gone = t * 0.42 + t * t * 0.3;
        const rise = 0.16 * Math.sin(Math.min(1.6, t * 1.5)) + Math.sin(t * 6) * 0.03 * t;
        stuck.position.set(WIND.x * gone, rise, WIND.y * gone).add(rest);
        stuck.quaternion.copy(pose).premultiply(tumble.setFromAxisAngle(axis, t * 7 + t * t));
      } else {
        // La nuova scende dondolando, sempre meno, fino al suo posto.
        const left = 1 - back / FALL;
        stuck.position.set(Math.sin(back * 3.6) * 0.1 * left, left ** 1.25 * 0.62, Math.cos(back * 3.1) * 0.06 * left).add(rest);
        stuck.quaternion.copy(pose).premultiply(tumble.setFromAxisAngle(axis, Math.sin(back * 3.6) * 1.5 * left + left * 5));
      }
    },
  };
}

/** Il punto più basso della sella fra i due rami, cercato scendendo dall'alto. */
export function findSaddle(trunk: THREE.Mesh, limbs: THREE.Mesh): THREE.Vector3 {
  const ray = new THREE.Raycaster(new THREE.Vector3(FORK.x, FORK.y + 0.42, FORK.z), new THREE.Vector3(0, -1, 0));
  // Si cerca nelle misure del pezzo, prima che l'oggetto si muova.
  const pieces = [trunk, limbs].map((mesh) => new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
  const hit = ray.intersectObjects(pieces)[0];
  for (const piece of pieces) (piece.material as THREE.Material).dispose();
  return hit ? hit.point : FORK.clone();
}
