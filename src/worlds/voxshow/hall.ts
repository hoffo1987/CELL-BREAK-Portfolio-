import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { attribute, mx_noise_float, positionLocal, vec4 } from 'three/tsl';
import type { Model, ModelPart } from '../../engine/models';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { BRASS, CANOPY, DRAPE, FELT, type Finish, finished, GRAPHITE, INK, INSET, MILK, OAK, RUBBER, STEEL, WALNUT } from './workshop';

/**
 * Il cinema di VoxShow 3D con i suoi modelli e le sue quote (`VoxAuditorium.cpp`), in metri.
 * Il leggio sta su una pedana a metà platea: davanti le prime file, il boccascena e il telo.
 */

/** Unità della scena per ogni metro della sala: la stessa scala dell'oggetto. */
export const UNIT = 2.45;
/** Dove si trova la pedana, nelle coordinate del gioco: distanza dal fondo e quota. */
const HERE = { x: 39.7, z: -5.55 };
/** Quota della pedana nella scena, sotto i piedi del leggio. */
export const HALL_FLOOR = -1.62;

/** Da coordinate del gioco (x verso il fondo sala, y a sinistra di chi guarda, z in alto) a quelle della scena. */
export const at = (x: number, y: number, z: number): [number, number, number] => [-y * UNIT, (z - HERE.z) * UNIT + HALL_FLOOR, (x - HERE.x) * UNIT];

const TELO = { x: 24, z: -4.48, w: 11.2, h: 6.3 };
const [, screenY, screenZ] = at(TELO.x, 0, TELO.z);
export const SCREEN = { w: TELO.w * UNIT, h: TELO.h * UNIT, y: screenY, z: screenZ };

/** Le file davanti alla pedana: sei su quattordici. */
export const ROWS = 6;
/** Campate di parete davanti alla camera. Nel gioco sono sei: le altre due qui starebbero alle sue spalle. */
const BAYS = 4;
/** Passo tra una fila e l'altra, in metri. */
export const PITCH = 1.54;

/** Come `Finish` in VoxAuditorium.cpp: ogni materiale dei modelli prende il rivestimento della sala. */
const finishes = (cloth: Finish, felt: Finish = FELT): Record<string, Finish> => ({
  Petrolio: cloth,
  Parete: felt,
  Noce: WALNUT,
  Legno: OAK,
  Ottone: BRASS,
  Alluminio: STEEL,
  Tela: INK,
  Metallo: RUBBER,
  Opale: MILK,
});

/** Fonde i materiali di un modello in una sola geometria: colore e finitura viaggiano sui vertici. */
function dress(part: ModelPart | undefined, cloth: Record<string, Finish>): THREE.BufferGeometry {
  if (!part) throw new Error('sala.glb: manca un pezzo');
  const pieces = [...part].map(([name, source]) => finished(source.clone(), cloth[name] ?? RUBBER));
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  return merged;
}

interface Hall {
  group: THREE.Group;
  /** Il materiale di tutta la sala, buono per qualunque pezzo uscito dal `Bench`. */
  material: THREE.MeshStandardNodeMaterial;
  dispose(): void;
}

/** `house`: 1 = luci di sala da proiezione, 0 = buio. */
export function buildHall(model: Model, house: FloatNode): Hall {
  const group = new THREE.Group();
  const trash: { dispose(): void }[] = [];

  const finish = attribute<'vec3'>('aFinish', 'vec3');
  const tint = attribute<'vec3'>('aTint', 'vec3');
  const material = new THREE.MeshStandardNodeMaterial();
  // Una grana finissima toglie l'aria di plastica a feltro e legno.
  const nap = mx_noise_float(positionLocal.mul(85)).mul(0.14).add(1);
  material.colorNode = vec4(tint.mul(nap).mul(finish.z.oneMinus()), 1);
  material.roughnessNode = finish.x;
  material.metalnessNode = finish.y;
  material.emissiveNode = tint.mul(finish.z).mul(house).mul(1.6) as unknown as Vec3Node;
  trash.push(material);

  /** Ogni copia è un oggetto a sé: quelle fuori quadro non si disegnano, e nei dettagli lo sono quasi tutte. */
  const add = (name: string, cloth: Record<string, Finish>, places: readonly Placement[]): void => {
    const geometry = dress(model.get(name), cloth);
    trash.push(geometry);
    for (const { x, y, z, turn = 0, scale: [w, h, d] = [1, 1, 1] } of places) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...at(x, y, z));
      mesh.rotation.y = turn;
      mesh.scale.set(w, h, d).multiplyScalar(UNIT);
      group.add(mesh);
    }
  };

  // ---------------------------------------------------------------- telo e boccascena
  add('maschera', finishes(DRAPE), [{ x: TELO.x, y: 0, z: TELO.z }]);
  add('tenda', finishes(DRAPE), [{ x: 24.04, y: 0, z: -7.88, scale: [1, 0.985, 1] }]);
  add('portale', { ...finishes(FELT), Opale: INK }, [{ x: 24.88, y: 0, z: -7.88, scale: [1, 1.055, 1] }]);

  // ---------------------------------------------------------------- pareti, campata per campata
  const panels: Placement[] = [];
  const sconces: Placement[] = [];
  const speakers: Placement[] = [];
  for (let bay = 0; bay < BAYS; bay++) {
    const width = bay === 0 ? 2.36 : 3.08;
    const x = 30.64 + bay * 3.08 - width / 2;
    const floor = -8.36 + bay * 0.68;
    const height = -0.83 - floor;
    const skirt = Math.min(0.79, Math.max(0.32, 0.12 * height));
    for (const side of [-1, 1]) {
      const turn = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      const wall = { x, y: 10.23 * side, z: floor + skirt, turn, scale: [width / 3.08, (height - skirt) / 4.05, 1] as const };
      (bay % 2 === 0 ? panels : sconces).push(wall);
      if (bay % 2 === 0) speakers.push({ x: x + 0.58, y: 9.73 * side, z: floor + Math.min(2.05, height * 0.54), turn });
    }
  }
  add('pannello', finishes(INSET, GRAPHITE), panels);
  add('applique', finishes(INSET, GRAPHITE), sconces);
  add('diffusore', finishes(INK, INSET), speakers);
  add('cielo', finishes(CANOPY), [28.9, 38.3].map((x) => ({ x, y: 0, z: -0.18, turn: -Math.PI / 2 })));

  // ---------------------------------------------------------------- gradoni, zoccoli e segnapasso
  const carpet = new THREE.MeshStandardNodeMaterial({ roughness: 0.94, metalness: 0 });
  carpet.colorNode = vec4(0.026, 0.036, 0.043, 1);
  const step = new THREE.BoxGeometry(1, 1, 1);
  const guide = new THREE.MeshBasicNodeMaterial();
  guide.colorNode = vec4(0.72, 0.38, 0.16, 1);
  trash.push(carpet, step, guide);
  const block = (size: readonly [number, number, number], center: readonly [number, number, number], paint: THREE.Material): void => {
    const mesh = new THREE.Mesh(step, paint);
    mesh.position.set(...at(...center));
    mesh.scale.set(size[1] * UNIT, size[2] * UNIT, size[0] * UNIT);
    group.add(mesh);
  };
  for (let row = 0; row < ROWS; row++) {
    const z = -8.02 + 0.34 * row;
    block([PITCH, 21, 0.6], [29.8 + PITCH * row, 0, z - 0.3], carpet);
    // I segnapasso restano accesi anche in proiezione: un filo di luce sul bordo di ogni gradino porta l'occhio allo schermo.
    block([0.022, 1.36, 0.008], [29.8 + PITCH * row - PITCH / 2 + 0.03, 0, z + 0.002], guide);
  }
  for (const side of [-1, 1]) block([24, 0.3, 9], [34, 10.55 * side, -4.4], carpet);

  return {
    group,
    material,
    dispose() {
      for (const thing of trash) thing.dispose();
    },
  };
}

interface Placement {
  x: number;
  y: number;
  z: number;
  /** Rotazione attorno alla verticale. */
  turn?: number;
  scale?: readonly [number, number, number];
}
