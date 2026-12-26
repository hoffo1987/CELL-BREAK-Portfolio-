import * as THREE from 'three/webgpu';
import {
  abs, attribute, dot, float, length, max, mix, modelWorldMatrix, negateOnBackSide, normalize, normalLocal, normalWorld, positionGeometry,
  positionLocal, pow, sin, smoothstep, step, transformNormalToView, userData, varying, vec3, vec4,
} from 'three/tsl';
import { slotIndex } from '../../engine/palette';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, glowThrough } from './aria';
import { type Sway, treeBend } from './chioma';
import { barkSkin, emboss, FORK, REACH } from './corteccia';

/**
 * La materia dell'oggetto dentro il mondo: corteccia. Ciò che non è legno serve solo a farsi toccare: la spiga che si guarda è un'altra, più fine.
 * `carved`: 1 quando attorno alla forca si vede il guscio scolpito, e il legno liscio gli si ritira sotto: tappa le facce che il guscio non ha.
 * `lit`: 0-1, la scheda sta parlando del legno.
 */
export function solidMaterial(air: Aria, sway: Sway, carved: { value: number }, lit: { value: number }): THREE.MeshLambertNodeMaterial {
  const solid = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const covered = step(length(positionLocal.sub(vec3(FORK.x, FORK.y, FORK.z))), REACH - 0.06).mul(carved as unknown as FloatNode);
  solid.positionNode = treeBend(positionLocal.sub(normalLocal.mul(covered).mul(0.017)) as unknown as Vec3Node, air, sway);
  const bark = barkSkin(varying(attribute<'vec4'>('aGrain', 'vec4')) as unknown as Vec4Node);
  // Sui rametti più sottili due vertici dello stesso triangolo guardano da parti opposte e a metà strada la normale si annulla:
  // un filo verso la camera evita il punto senza valore, che lo sfocato allargava in una macchia nera.
  const facing = varying(transformNormalToView(normalLocal)) as unknown as Vec3Node;
  const smooth = negateOnBackSide(normalize(facing.add(vec3(0, 0, 1e-3)))) as unknown as Vec3Node;
  solid.normalNode = emboss(smooth, bark.slope);
  const isWood = step(abs(attribute<'vec4'>('aCel', 'vec4').x.sub(slotIndex('tint1'))), 0.5);
  solid.maskNode = varying(isWood).greaterThan(0.5) as unknown as typeof solid.maskNode;
  const dusk = saddleShade(0.03);
  solid.colorNode = vec4(bark.color.mul(dusk), 1);
  // Filo di luce sul bordo dei rami. Segue la forma, non il rilievo: sennò brulica.
  const ray = normalize(air.place.sub(air.eyeNode));
  const form = onSet(air, varying(transformDirection(normalLocal)) as unknown as Vec3Node);
  const rim = pow(dot(form, ray).abs().oneMinus().max(0), 5).mul(max(dot(form, air.sunNode).add(0.55), 0)).mul(glowThrough(air, 3)).mul(dusk);
  const hover = (userData('hover', 'float') as unknown as FloatNode).clamp(0, 1);
  solid.emissiveNode = air.color.sun
    .mul(rim)
    .mul(0.6)
    .add(bounceLight(air, onSet(air, normalWorld as unknown as Vec3Node)).add(LAMP.mul(hover.add(lit as unknown as FloatNode))).mul(bark.color)) as unknown as Vec3Node;
  return solid;
}

/** Il guscio scolpito attorno alla forca: stessa luce del legno, più rilievo. */
export function shellMaterial(air: Aria, sway: Sway, lit: { value: number }): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  material.positionNode = treeBend(positionLocal as unknown as Vec3Node, air, sway);
  const bark = barkSkin(varying(attribute<'vec4'>('aGrain', 'vec4')) as unknown as Vec4Node, varying(attribute<'float'>('aFondo', 'float')) as unknown as FloatNode);
  const smooth = normalize(varying(transformNormalToView(normalLocal))) as unknown as Vec3Node;
  material.normalNode = emboss(smooth, bark.slope);
  const dusk = saddleShade(0.25);
  material.colorNode = vec4(bark.color.mul(dusk), 1);
  const setNormal = onSet(air, normalWorld as unknown as Vec3Node);
  const ray = normalize(air.place.sub(air.eyeNode));
  const form = onSet(air, varying(transformDirection(normalLocal)) as unknown as Vec3Node);
  const rim = pow(dot(form, ray).abs().oneMinus().max(0), 4).mul(max(dot(form, air.sunNode).add(0.55), 0)).mul(glowThrough(air, 3)).mul(dusk);
  const soft = bounceLight(air, setNormal).add(LAMP.mul(lit as unknown as FloatNode));
  material.emissiveNode = air.color.sun.mul(rim).mul(0.6).add(soft.mul(bark.color)) as unknown as Vec3Node;
  return material;
}

/** Quando si indica il legno: la luce calda di una lampada, non una vernice chiara. */
const LAMP = vec3(0.84, 0.54, 0.27);

/** Nella sella fra i rami la luce entra poco: senza, il moncone in mezzo alla forca si accende da solo e pare una palla. `least`: quanta ne resta in fondo. */
const saddleShade = (least: number): FloatNode =>
  mix(float(least), 1, smoothstep(0.08, 0.25, length(varying(positionGeometry).sub(vec3(0.31, -0.42, -0.47))))) as unknown as FloatNode;

const transformDirection = (direction: THREE.Node): Vec3Node => modelWorldMatrix.mul(vec4(direction as unknown as Vec3Node, 0)).xyz as unknown as Vec3Node;
/** Una direzione del mondo portata sul set. */
export const onSet = (air: Aria, direction: Vec3Node): Vec3Node =>
  normalize((air.toSet as unknown as THREE.Node<'mat4'>).mul(vec4(direction, 0)).xyz) as unknown as Vec3Node;

/** Ciò che il pannello riflettente rimanda su una superficie: è l'unica luce che arriva dalla parte della camera. */
export const bounceLight = (air: Aria, normal: Vec3Node): Vec3Node =>
  air.color.sun.mul(max(dot(normal, air.bounceNode.xyz).mul(0.88).add(0.12), 0)).mul(air.bounceNode.w) as unknown as Vec3Node;

/** L'avena si piega più in alto che in basso, e le spighette appese dondolano per conto loro. `at` nelle misure del pezzo. */
export function oatBend(at: Vec3Node, air: Aria, sway: { value: number }): Vec3Node {
  const force = sway as unknown as FloatNode;
  const height = max(at.y, 0).div(2.8);
  const push = force.mul(height.pow(1.8)).mul(0.62).add(sin(air.timeNode.mul(3.5).add(at.y.mul(2))).mul(height.pow(2)).mul(0.018));
  const dangle = sin(air.timeNode.mul(5.3).add(at.x.mul(9)).add(at.z.mul(13))).mul(force.abs().mul(0.03).add(0.005)).mul(height);
  return at.add(vec3(push.mul(0.92).add(dangle), push.mul(push).mul(-0.34), push.mul(-0.35))) as unknown as Vec3Node;
}
