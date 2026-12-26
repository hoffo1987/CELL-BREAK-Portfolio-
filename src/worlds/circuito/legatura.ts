import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, mix, normalWorld, positionWorld, texture, vec2 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { BOOK_Z, PAGE, PAGE_HALF, SPINE_Y } from './forme';
import { hex, K, type Light } from './luce';
import type { Enamel } from './marchio';

/** La copertina del libro: due piatti di tela con gli angoli di rame. Le pagine sono le strisce, che qui trovano dove posare. */

const THICK = 0.075;
/** Quanto sporge la copertina dalle pagine. */
const OVER = 0.13;
const LONG = PAGE * 1.02 * K + OVER;
const HALF = PAGE_HALF * K + OVER;
/** Sotto alla copertina comincia il tavolo. */
export const TABLE = SPINE_Y * K - THICK - 0.02;
const { smoothstep: ease } = THREE.MathUtils;

/** Un piatto disteso verso +x, incernierato nell'origine. */
function boardGeometry(): THREE.BufferGeometry {
  const tinted = (geometry: THREE.BufferGeometry, copper: number): THREE.BufferGeometry => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.setAttribute('rame', new THREE.Float32BufferAttribute(new Float32Array(flat.attributes.position!.count).fill(copper), 1));
    return flat;
  };
  const board = new RoundedBoxGeometry(LONG, THICK, HALF * 2, 2, 0.03).translate(LONG / 2 + 0.05, 0, 0);
  // Il dorso, metà per piatto.
  const spine = new RoundedBoxGeometry(0.34, THICK * 0.7, HALF * 2, 2, 0.02).translate(0.02, -THICK * 0.12, 0);
  const corner = (side: number): THREE.BufferGeometry => {
    const [reach, x, z] = [0.52, LONG + 0.056, side * (HALF + 0.006)];
    const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(-reach, 0), new THREE.Vector2(0, reach)]);
    const plate = new THREE.ExtrudeGeometry(shape, { depth: THICK + 0.014, bevelEnabled: false }).translate(0, 0, -(THICK + 0.014) / 2);
    // La sagoma nasce in piedi: si corica verso l'interno del piatto.
    return plate.rotateX((side * -Math.PI) / 2).translate(x, 0, z);
  };
  return mergeGeometries([tinted(board, 0), tinted(spine, 0), tinted(corner(1), 1), tinted(corner(-1), 1)]);
}

export function createCover(light: Light, { polished }: Enamel, words: THREE.Texture) {
  const copper = attribute<'float'>('rame', 'float') as unknown as FloatNode;
  // La tela: la stessa fibra della carta, più fitta nei due versi.
  const weave = texture(words, vec2(positionWorld.x.mul(0.9), positionWorld.z.mul(0.9))).b;
  const cloth = light.day(hex('#0A5A4F'), hex('#0B3A34')).mul(weave.mul(0.9).add(0.72)) as unknown as Vec3Node;
  const material = polished(mix(cloth, light.day(hex('#D98A48'), hex('#E39A5E')), copper) as unknown as Vec3Node, 0.6, 0);
  material.metalnessNode = copper.mul(0.92) as unknown as FloatNode;
  material.roughnessNode = mix(0.72, 0.26, copper) as unknown as FloatNode;
  material.emissiveNode = cloth.mul(light.ambient(normalWorld as unknown as Vec3Node)).mul(0.5) as unknown as Vec3Node;
  const geometry = boardGeometry();
  const group = new THREE.Group();
  const boards = [0, Math.PI].map((turn) => {
    const hinge = new THREE.Group();
    hinge.rotation.y = turn;
    const board = new THREE.Mesh(geometry, material);
    board.castShadow = board.receiveShadow = true;
    board.frustumCulled = false;
    hinge.add(board);
    group.add(hinge);
    return board;
  });
  return {
    group,
    /** Mentre le pagine arrivano i due piatti salgono dal tavolo e si aprono sotto di loro. */
    update(amount: number): void {
      const open = ease(amount, 0.45, 0.97);
      group.visible = open > 0;
      group.position.set(0, SPINE_Y * K - THICK / 2 - 0.01 - (1 - open) * 2.6, BOOK_Z * K);
      for (const board of boards) board.rotation.z = (1 - open) * 1.1;
    },
    dispose: () => (geometry.dispose(), material.dispose()),
  };
}
