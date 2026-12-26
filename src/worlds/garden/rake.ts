import * as THREE from 'three/webgpu';
import { attribute, cos, float, normalLocal, positionLocal, sin, transformNormalToView, uniform, varying, vec3, vec4 } from 'three/tsl';
import type { Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { tonesOf } from './colors';
import { CubeList, oneOf, sphereAt } from './cubes';
import type { Garden } from './forge';
import { CELL, LAWN, MID } from './grid';
import { ZEN } from './land';
import type { Matter } from './matter';
import { hash3 } from './noise';

/** Il rastrello: da solo sta sdraiato sulla ghiaia, in mano si alza. Davanti, verso chi tira, è +x; le misure sono in cubi. */

/** Distanza fra due denti, quanti sono, e metà della larghezza. */
export const TINE = 1;
const TINES = 5;
export const HALF = (TINE * TINES) / 2;
/** Il piano su cui poggiano i grani di ghiaia. */
export const BED = LAWN - 1;
const TOOTH = 1.25;
const POLE = 9.4;
/** Inclinazione del manico in mano, e di quanto si offre quando il puntatore passa sulla ghiaia. */
const HELD = 0.72;
const OFFER = 0.09;

/** Il manico è orizzontale e i denti guardano in giù: è l'inclinazione a metterlo in posa. */
function rakeCubes(): CubeList {
  const cubes = new CubeList();
  const [dark, wood, cane, red] = (['legnoScuro', 'legnoChiaro', 'cannaBambu', 'laccaRossa'] as const).map((name) => tonesOf(name, 0));
  const tone = (tones: string[] | undefined, i: number, row: number): string => oneOf(tones!, hash3(i, row, 0, 701));
  for (let i = 0; i < TINES; i++) for (let k = 0; k < 5; k++) cubes.add(0, 0.14 + k * 0.25, (i - (TINES - 1) / 2) * TINE, tone(cane, i, k), 0, 0.28);
  for (let i = -6; i <= 6; i++) cubes.add(0, TOOTH + 0.12, i * 0.39, tone(dark, i, 5), 0, 0.42);
  for (let i = 0; i * 0.29 < POLE; i++) {
    const isGrip = i * 0.29 > POLE - 1.5;
    cubes.add(0.2 + i * 0.29, TOOTH + 0.14, 0, tone(isGrip ? red : wood, i, 6), 0, isGrip ? 0.42 : 0.35);
  }
  for (const side of [-1, 1]) for (let i = 1; i < 7; i++) cubes.add(i * 0.32, TOOTH + 0.13, side * (1.75 - i * 0.27), tone(dark, i, 7), 0, 0.27);
  return cubes;
}

export function createRake(garden: Garden, matter: Matter, isStill: boolean, keep: <T extends { dispose(): void }>(thing: T) => T) {
  /** Punta dei denti (x, altezza, z) e verso in cui guarda. */
  const pose = uniform(new THREE.Vector4());
  const tilt = uniform(0);
  const at = attribute<'vec4'>('at', 'vec4');
  const paint = attribute<'vec4'>('paint', 'vec4');
  const [ct, st, cp, sp] = [cos(pose.w), sin(pose.w), cos(tilt), sin(tilt)];
  const posed = (v: Vec3Node): Vec3Node => {
    const [ahead, up] = [v.x.mul(cp).sub(v.y.mul(sp)), v.x.mul(sp).add(v.y.mul(cp))];
    return vec3(ahead.mul(ct).sub(v.z.mul(st)), up, ahead.mul(st).add(v.z.mul(ct))) as unknown as Vec3Node;
  };
  const wood = keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.75, metalness: 0 }));
  wood.positionNode = posed(at.xyz.add(positionLocal.mul(at.w)) as unknown as Vec3Node)
    .add(vec3(pose.x, pose.y.sub(MID), pose.z))
    .mul(CELL) as unknown as Vec3Node;
  wood.normalNode = varying(transformNormalToView(posed(normalLocal as unknown as Vec3Node))).normalize() as unknown as Vec3Node;
  const tone = varying(paint.rgb);
  wood.colorNode = vec4(tone, 1) as unknown as Vec4Node;
  wood.emissiveNode = tone.mul(matter.lampAt(vec3(pose.x, float(BED + 4), pose.z) as unknown as Vec3Node)) as unknown as Vec3Node;
  const mesh = new THREE.Mesh(keep(rakeCubes().geometry()), wood);
  mesh.geometry.boundingSphere = sphereAt((ZEN.x0 + ZEN.x1) / 2, BED, (ZEN.z0 + ZEN.z1) / 2, 28);
  mesh.castShadow = mesh.receiveShadow = true;

  /** L'inclinazione da sdraiato, e la velocità con cui ci cade. */
  let rest = 0;
  let spin = 0;
  let isMoving = false;

  /** Quanto è alto il terreno in un punto, sopra il letto di ghiaia. */
  const groundAt = (x: number, z: number): number => {
    for (let y = LAWN + 6; y >= BED; y--) if (garden.solids.isola.get(Math.floor(x), y, Math.floor(z)) !== 0) return y + 1 - BED;
    return 0.5;
  };

  return {
    mesh,
    /** Vero finché si inclina: la sua ombra va ridisegnata. */
    get isMoving(): boolean {
      return isMoving;
    },
    /** Il manico cerca il primo appoggio che trova sotto di sé: la ghiaia, la cornice, un sasso. */
    lay(x: number, z: number, turn: number): void {
      rest = -0.2;
      for (let far = 1.2; far <= POLE; far += 0.8) {
        const top = groundAt(x + Math.cos(turn) * far, z + Math.sin(turn) * far);
        rest = Math.max(rest, Math.atan2(top + 0.1 - TOOTH, far));
      }
      rest = Math.min(rest, HELD);
      if (isStill) tilt.value = rest;
    },
    place(x: number, y: number, z: number, turn: number): void {
      pose.value.set(x, y, z, turn);
    },
    /** Vero nell'istante in cui il manico tocca terra. */
    update(dt: number, isHeld: boolean, isNear: boolean): boolean {
      const before = tilt.value;
      const goal = isHeld ? HELD : isNear ? Math.min(HELD, rest + OFFER) : rest;
      let isDown = false;
      if (isStill) tilt.value = goal;
      else if (isHeld || goal > tilt.value) {
        tilt.value += (goal - tilt.value) * (1 - Math.exp(-dt * 15));
        spin = 0;
      } else {
        // Cade per il suo peso e rimbalza una volta.
        spin -= dt * 13;
        tilt.value += spin * dt;
        if (tilt.value <= goal) {
          tilt.value = goal;
          isDown = spin < -1.2;
          spin = isDown ? spin * -0.22 : 0;
        }
      }
      isMoving = Math.abs(tilt.value - before) > 0.0005;
      return isDown;
    },
  };
}
