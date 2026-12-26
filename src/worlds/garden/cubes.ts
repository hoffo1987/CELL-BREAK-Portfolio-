import * as THREE from 'three/webgpu';
import { cameraPosition, dot, modelWorldMatrixInverse, normalLocal, positionLocal, step, transformNormalToView, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { atX, atY, CELL } from './grid';

/** Un cubo ripetuto tante volte: ogni copia porta i suoi dati in attributi con nome, che lo shader usa per metterla al suo posto. */
export function manyCubes(cube: THREE.BufferGeometry, data: Readonly<Record<string, THREE.InstancedBufferAttribute>>): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(cube.index);
  geometry.setAttribute('position', cube.getAttribute('position'));
  geometry.setAttribute('normal', cube.getAttribute('normal'));
  let count = 0;
  for (const [name, attribute] of Object.entries(data)) {
    geometry.setAttribute(name, attribute);
    count = attribute.count;
  }
  geometry.instanceCount = count;
  return geometry;
}

/** Dove stanno dei cubi che solo lo shader sa mettere a posto, in cubi fini dell'isola: fuori vista, o fuori dalla luce, non si disegnano. */
export const sphereAt = (x: number, y: number, z: number, reach: number): THREE.Sphere =>
  new THREE.Sphere(new THREE.Vector3(atX(x), atY(y), atX(z)), reach * CELL);

export const perCube = (values: readonly number[] | Float32Array, size: number): THREE.InstancedBufferAttribute =>
  new THREE.InstancedBufferAttribute(values instanceof Float32Array ? values : Float32Array.from(values), size);

/** Una cima e due pareti sole, verso +x e verso +z, dalla quota `top` alla quota `foot`. I primi sei indici sono la cima. */
function threeFaces(top: number, foot: number): THREE.BufferGeometry {
  const h = 0.5;
  const faces = [
    { normal: [0, 1, 0], at: [-h, top, -h, -h, top, h, h, top, h, h, top, -h] },
    { normal: [1, 0, 0], at: [h, top, h, h, foot, h, h, foot, -h, h, top, -h] },
    { normal: [0, 0, 1], at: [-h, top, h, -h, foot, h, h, foot, h, h, top, h] },
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(faces.flatMap(({ at }) => at), 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(faces.flatMap(({ normal }) => [normal, normal, normal, normal].flat()), 3));
  geometry.setIndex(faces.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((corner) => corner + i * 4)));
  return geometry;
}
/** Per i campi di colonne, dove le altre due pareti sono delle celle accanto e ogni cella sa quanto è alta quella vicina. y = -1 è il piede. */
export const stair = (): THREE.BufferGeometry => threeFaces(0, -1);
/** Di un cubo non si vedono mai più di tre facce: queste, girate da `towards` verso chi guarda. Sono metà dei triangoli. */
export const corner = (): THREE.BufferGeometry => threeFaces(0.5, -0.5);

/** Come è girato un cubo: porta una direzione dalle sue misure a quelle della mesh. */
export type Turn = (way: Vec3Node) => Vec3Node;
const upright: Turn = (way) => way;

/**
 * I segni che girano le facce di `corner()` verso chi guarda: la camera, o la luce quando si disegna l'ombra. `middle` è il centro del cubo
 * nelle coordinate della mesh. Specchiandosi i triangoli cambiano verso, quindi il materiale li disegna da tutti e due i lati.
 */
export function towards(middle: Vec3Node, turn = upright): Vec3Node {
  const gaze = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz.sub(middle);
  const along = (x: number, y: number, z: number): FloatNode => dot(turn(vec3(x, y, z) as unknown as Vec3Node), gaze) as unknown as FloatNode;
  return step(vec3(0), vec3(along(1, 0, 0), along(0, 1, 0), along(0, 0, 1))).mul(2).sub(1) as unknown as Vec3Node;
}

/** Mette al suo posto un cubo fatto con `corner()`: dove sta il centro, quanto è grande e come è girato. */
export function placeCube(material: THREE.NodeMaterial, middle: Vec3Node, size: Vec3Node | FloatNode, turn = upright): void {
  const flip = towards(middle, turn);
  material.side = THREE.DoubleSide;
  material.positionNode = middle.add(turn(positionLocal.mul(flip).mul(size) as unknown as Vec3Node)) as unknown as Vec3Node;
  material.normalNode = varying(transformNormalToView(turn(normalLocal.mul(flip) as unknown as Vec3Node))).normalize() as unknown as Vec3Node;
}

/** Cubetti messi uno per uno, ognuno col suo colore: di questi è fatto tutto ciò che si muove. */
export class CubeList {
  private readonly at: number[] = [];
  private readonly paint: number[] = [];
  private readonly color = new THREE.Color();

  /** `tag` dice allo shader di che pezzo fa parte. */
  add(x: number, y: number, z: number, hex: string, tag = 0, size = 1): void {
    this.at.push(x, y, z, size);
    this.color.set(`#${hex}`);
    this.paint.push(this.color.r, this.color.g, this.color.b, tag);
  }

  /** `cube`: quello intero, oppure `corner()` se lo shader sa girarlo. */
  geometry(
    extra: Readonly<Record<string, THREE.InstancedBufferAttribute>> = {},
    cube: THREE.BufferGeometry = new THREE.BoxGeometry(1, 1, 1),
  ): THREE.InstancedBufferGeometry {
    return manyCubes(cube, { at: perCube(this.at, 4), paint: perCube(this.paint, 4), ...extra });
  }
}

/** Una tinta fra quelle di un tipo di cubo, scelta dal caso. */
export const oneOf = (tones: readonly string[], chance: number): string => tones[Math.min(tones.length - 1, Math.floor(chance * tones.length))]!;
