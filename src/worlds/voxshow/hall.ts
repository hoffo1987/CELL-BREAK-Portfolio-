import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { attribute, mx_noise_float, positionLocal, vec4 } from 'three/tsl';
import type { Model, ModelPart } from '../../engine/models';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';

/**
 * Il cinema di VoxShow 3D con i suoi modelli e le sue quote (`VoxAuditorium.cpp`), in metri.
 * Il leggio sta su una pedana a metà platea: davanti le prime file, il boccascena e il telo.
 */

/** Unità della scena per ogni metro della sala: la stessa scala dell'oggetto. */
const UNIT = 2.45;
/** Dove si trova la pedana, nelle coordinate del gioco: distanza dal fondo e quota. */
const HERE = { x: 39.7, z: -5.55 };
/** Quota della pedana nella scena, sotto i piedi del leggio. */
export const HALL_FLOOR = -1.62;

/** Da coordinate del gioco (x verso il fondo sala, y a sinistra di chi guarda, z in alto) a quelle della scena. */
const at = (x: number, y: number, z: number): [number, number, number] => [-y * UNIT, (z - HERE.z) * UNIT + HALL_FLOOR, (x - HERE.x) * UNIT];

const TELO = { x: 24, z: -4.48, w: 11.2, h: 6.3 };
const [, screenY, screenZ] = at(TELO.x, 0, TELO.z);
export const SCREEN = { w: TELO.w * UNIT, h: TELO.h * UNIT, y: screenY, z: screenZ };

const ROWS = 6;
const SEATS = 20;
/** Campate di parete davanti alla camera. Nel gioco sono sei: le altre due qui starebbero alle sue spalle. */
const BAYS = 4;
const PITCH = 1.54;

interface Finish {
  /** Colore lineare, come nel sorgente del gioco. */
  tint: readonly [number, number, number];
  roughness: number;
  metalness?: number;
  /** Quanto si accende con le luci di sala. */
  glow?: number;
}

const FELT: Finish = { tint: [0.029, 0.045, 0.05], roughness: 0.95 };
const INK: Finish = { tint: [0.005, 0.006, 0.009], roughness: 0.6 };
const RUBBER: Finish = { tint: [0.019, 0.023, 0.026], roughness: 0.62 };
const WALNUT: Finish = { tint: [0.094, 0.046, 0.024], roughness: 0.45 };
const OAK: Finish = { tint: [0.189, 0.094, 0.05], roughness: 0.5 };
const STEEL: Finish = { tint: [0.46, 0.48, 0.5], roughness: 0.32, metalness: 0.74 };
const BRASS: Finish = { tint: [0.44, 0.212, 0.066], roughness: 0.38, metalness: 0.68 };
const MILK: Finish = { tint: [1, 0.59, 0.315], roughness: 0.6, glow: 1 };
const VELVET: Finish = { tint: [0.2, 0.036, 0.018], roughness: 0.86 };
const DRAPE: Finish = { tint: [0.05, 0.066, 0.076], roughness: 0.92 };
const INSET: Finish = { tint: [0.081, 0.106, 0.112], roughness: 0.92 };
const GRAPHITE: Finish = { tint: [0.054, 0.075, 0.081], roughness: 0.84 };
const CANOPY: Finish = { tint: [0.05, 0.062, 0.07], roughness: 0.84 };

/** Come `Finish` in VoxAuditorium.cpp: ogni materiale dei modelli prende il rivestimento della sala. */
const finishes = (cloth: Finish, felt: Finish = FELT): Record<string, Finish> => ({
  Petrolio: cloth,
  Parete: felt,
  Noce: WALNUT,
  Legno: OAK,
  Ottone: BRASS,
  Alluminio: STEEL,
  Ocra: { tint: [0.265, 0.078, 0.037], roughness: 0.9 },
  Tela: INK,
  Metallo: RUBBER,
  Opale: MILK,
});

/** Fonde i materiali di un modello in una sola geometria: colore e finitura viaggiano sui vertici. */
function dress(part: ModelPart | undefined, cloth: Record<string, Finish>): THREE.BufferGeometry {
  if (!part) throw new Error('sala.glb: manca un pezzo');
  const pieces = [...part].map(([name, source]) => {
    const geometry = source.clone();
    geometry.deleteAttribute('uv');
    const { tint, roughness, metalness = 0, glow = 0 } = cloth[name] ?? RUBBER;
    const count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    const surface = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors.set(tint, i * 3);
      surface.set([roughness, metalness, glow], i * 3);
    }
    geometry.setAttribute('aTint', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aFinish', new THREE.BufferAttribute(surface, 3));
    return geometry;
  });
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  return merged;
}

export interface Hall {
  group: THREE.Group;
  dispose(): void;
}

/** `house`: 1 = luci di sala da proiezione, 0 = buio. */
export function buildHall(model: Model, house: FloatNode): Hall {
  const group = new THREE.Group();
  const trash: { dispose(): void }[] = [];

  const material = new THREE.MeshStandardNodeMaterial();
  const finish = attribute<'vec3'>('aFinish', 'vec3');
  const tint = attribute<'vec3'>('aTint', 'vec3');
  // Una grana finissima toglie l'aria di plastica a velluto, feltro e legno.
  const nap = mx_noise_float(positionLocal.mul(85)).mul(0.14).add(1);
  material.colorNode = vec4(tint.mul(nap).mul(finish.z.oneMinus()), 1);
  material.roughnessNode = finish.x;
  material.metalnessNode = finish.y;
  material.emissiveNode = tint.mul(finish.z).mul(house).mul(1.6) as unknown as Vec3Node;
  trash.push(material);

  const pose = new THREE.Object3D();
  const matrices = (places: readonly Placement[]): THREE.Matrix4[] =>
    places.map(({ x, y, z, turn = 0, scale = [1, 1, 1] }) => {
      pose.position.set(...at(x, y, z));
      pose.rotation.set(0, turn, 0);
      pose.scale.set(scale[0] * UNIT, scale[1] * UNIT, scale[2] * UNIT);
      pose.updateMatrix();
      return pose.matrix.clone();
    });
  const add = (name: string, cloth: Record<string, Finish>, places: readonly Placement[], part = model.get(name)): void => {
    const geometry = dress(part, cloth);
    const mesh = new THREE.InstancedMesh(geometry, material, places.length);
    matrices(places).forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    // Le istanze stanno sparse per tutta la sala: il riquadro della prima non basta a decidere se si vedono.
    mesh.frustumCulled = false;
    group.add(mesh);
    trash.push(geometry, mesh);
  };

  // ---------------------------------------------------------------- telo e boccascena
  add('maschera', finishes(DRAPE), [{ x: TELO.x, y: 0, z: TELO.z }]);
  add('tenda', finishes(DRAPE), [{ x: 24.04, y: 0, z: -7.88, scale: [1, 0.985, 1] }]);
  add('portale', { ...finishes(FELT), Opale: INK }, [{ x: 24.88, y: 0, z: -7.88, scale: [1, 1.055, 1] }]);

  // ---------------------------------------------------------------- poltrone, come in `Chair()`
  const near: Placement[] = [];
  const far: Placement[] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let n = 0; n < SEATS; n++) {
      const rank = Math.abs(n - 9.5) - 0.5;
      const seat = { x: 29.9 + PITCH * row - 0.002 * rank * rank, y: (n < 10 ? -1 : 1) * (1.3 + 0.74 * rank), z: -8.02 + 0.34 * row, turn: Math.PI };
      (row === ROWS - 1 && rank < 6 ? near : far).push(seat);
    }
  }
  add('poltrona', finishes(VELVET), near);
  // Quasi metà dei triangoli della poltrona lontana sono le cuciture ocra: oltre la prima fila non si vedono.
  const plain = new Map([...(model.get('poltrona_lontana') ?? [])].filter(([name]) => name !== 'Ocra'));
  add('poltrona_lontana', finishes(VELVET), far, plain);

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
  guide.colorNode = vec4(1.1, 0.6, 0.28, 1);
  trash.push(carpet, step, guide);
  const block = (size: readonly [number, number, number], center: readonly [number, number, number], paint: THREE.Material): void => {
    const mesh = new THREE.Mesh(step, paint);
    mesh.position.set(...at(...center));
    mesh.scale.set(size[1] * UNIT, size[2] * UNIT, size[0] * UNIT);
    group.add(mesh);
  };
  block([6.4, 21, 0.3], [26.1, 0, -8.03], carpet);
  for (let row = 0; row < ROWS; row++) {
    const z = -8.02 + 0.34 * row;
    block([PITCH, 21, 0.6], [29.8 + PITCH * row, 0, z - 0.3], carpet);
    // I segnapasso restano accesi anche in proiezione: sono la riga di punti che porta l'occhio allo schermo.
    for (const side of [-1, 1]) block([0.1, 0.012, 0.03], [29.95 + PITCH * row, 0.9 * side, z + 0.12], guide);
  }
  for (const side of [-1, 1]) block([24, 0.3, 9], [34, 10.55 * side, -4.4], carpet);

  return {
    group,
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
