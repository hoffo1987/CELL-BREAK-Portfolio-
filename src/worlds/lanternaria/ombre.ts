import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { box, extrude } from '../../engine/artifacts/kit';
import type { Model, ModelPart } from '../../engine/models';
import { CELL, PLACES, ROOMS } from './borgo';
import { HOUSES, HOUSE_TURN } from './pianta';

/**
 * Le ombre costavano quanto il disegno: luna e lanterna ridisegnavano il borgo intero, tegola per tegola.
 * Qui ci sono le sue sagome, che stanno solo nel livello delle ombre: le vedono le luci e non la camera.
 */
export const SHADOW_LAYER = 2;

/** Quanto le sagome stanno dentro alla forma vera, così non la macchiano. */
const INSET = 0.012;
/** I muri bassi restano in piedi anche quando la casa si apre. */
const LOW = 0.68 * CELL;

const plain = (part: ModelPart): THREE.BufferGeometry[] =>
  [...part.values()].map((source) => {
    const geometry = source.index ? source.toNonIndexed() : source.clone();
    geometry.deleteAttribute('uv');
    return geometry;
  });
const bare = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
  const solid = geometry.index ? geometry.toNonIndexed() : geometry;
  if (solid !== geometry) geometry.dispose();
  solid.deleteAttribute('uv');
  return solid;
};

/** I quattro muri bassi, con il vuoto della porta dove c'è davvero. */
function lowWalls(house: number): THREE.BufferGeometry[] {
  const { at, size } = HOUSES[house]!;
  const { area, door } = ROOMS[house]!;
  const [w, d] = [size[0] * CELL, size[1] * CELL];
  const thick = 0.02;
  const inside = [door[0] % 28, Math.floor(door[0] / 28)] as const;
  const outside = [door[1] % 28, Math.floor(door[1] / 28)] as const;
  // Nel sistema della casa x segue le colonne della griglia e z le righe.
  const along = inside[0] === outside[0] ? (inside[0] - area[0] + 0.5 - size[0] / 2) * CELL : (inside[1] - area[2] + 0.5 - size[1] / 2) * CELL;
  const side = inside[0] === outside[0] ? (outside[1] > inside[1] ? 'z+' : 'z-') : outside[0] > inside[0] ? 'x+' : 'x-';
  const pieces: THREE.BufferGeometry[] = [];
  const wall = (name: string, length: number, place: (piece: THREE.BufferGeometry, shift: number) => THREE.BufferGeometry): void => {
    if (name !== side) {
      pieces.push(place(box(length, LOW, thick, 0), 0));
      return;
    }
    const gap = 0.6 * CELL;
    for (const [from, to] of [[-length / 2, along - gap / 2], [along + gap / 2, length / 2]] as const) {
      pieces.push(place(box(to - from, LOW, thick, 0), (from + to) / 2));
    }
  };
  const inX = w / 2 - INSET - thick / 2;
  const inZ = d / 2 - INSET - thick / 2;
  wall('z+', w - INSET * 2, (piece, shift) => piece.translate(shift, LOW / 2, inZ));
  wall('z-', w - INSET * 2, (piece, shift) => piece.translate(shift, LOW / 2, -inZ));
  wall('x+', d - INSET * 2, (piece, shift) => piece.rotateY(Math.PI / 2).translate(inX, LOW / 2, shift));
  wall('x-', d - INSET * 2, (piece, shift) => piece.rotateY(Math.PI / 2).translate(-inX, LOW / 2, shift));
  return pieces.map((piece) => piece.rotateY(HOUSE_TURN).translate(at[0], 0, at[1]));
}

/** Pareti alte e tetto, in un profilo solo con le gronde. */
function lidShape(house: number): THREE.BufferGeometry {
  const { at, size, wall, rise, ridge } = HOUSES[house]!;
  const [span, along] = ridge === 'x' ? [(size[1] * CELL) / 2 - INSET, size[0] * CELL] : [(size[0] * CELL) / 2 - INSET, size[1] * CELL];
  const top = wall * CELL;
  const eave = top - rise * CELL * 0.16;
  const profile = [[-span, LOW * 0.9], [span, LOW * 0.9], [span, eave], [span * 1.15, eave], [0, top + rise * CELL - INSET], [-span * 1.15, eave], [-span, eave]] as const;
  return extrude(profile, along * 1.1, 0)
    .rotateY((ridge === 'x' ? Math.PI / 2 : 0) + HOUSE_TURN)
    .translate(at[0], 0, at[1]);
}

/** Le chiome in forme semplici: tre coni per i pini, tre masse per le querce. */
const CONES = [[0.13, 0.17, 0.17], [0.1, 0.27, 0.16], [0.065, 0.37, 0.16]] as const;
const CROWNS = [[0.02, 0.31, 0, 0.1], [-0.09, 0.28, 0.05, 0.075], [0.08, 0.27, -0.07, 0.08]] as const;

function treeShapes(): THREE.BufferGeometry[] {
  const shapes: THREE.BufferGeometry[] = [];
  for (const [name, copies] of Object.entries(PLACES)) {
    const isPine = name.startsWith('pino');
    if (!isPine && !name.startsWith('quercia')) continue;
    for (const [x, y, z, turn, scale] of copies) {
      const add = (piece: THREE.BufferGeometry): void => {
        shapes.push(piece.rotateY(turn).scale(scale, scale, scale).translate(x, y, z));
      };
      add(new THREE.CylinderGeometry(0.016, 0.022, 0.2, 5).translate(0, 0.1, 0));
      if (isPine) for (const [radius, at, tall] of CONES) add(new THREE.ConeGeometry(radius, tall, 7).translate(0, at, 0));
      else for (const [dx, dy, dz, radius] of CROWNS) add(new THREE.IcosahedronGeometry(radius, 0).translate(dx, dy, dz));
    }
  }
  return shapes;
}

export interface Shades {
  group: THREE.Group;
  /** Porta le sagome dove sta l'oggetto. `isOpen(casa)`: tetto e pareti alte non ci sono più. */
  follow(isOpen: (house: number) => boolean): void;
  dispose(): void;
}

export function buildShades(model: Model, root: THREE.Object3D): Shades {
  const group = new THREE.Group();
  const material = new THREE.MeshBasicNodeMaterial();
  const village = root.getObjectByName('borgo')!;
  const pieces = [
    ...plain(model.get('terra')!),
    ...plain(model.get('oggetti')!),
    ...HOUSES.flatMap((_, i) => lowWalls(i)).map(bare),
    ...treeShapes().map(bare),
    // Il disco stesso, per ciò che gli sta sotto.
    bare(new THREE.CylinderGeometry(1.86, 1.86, 0.3, 48).translate(0, -0.2, 0)),
  ];
  const still = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  const mesh = (geometry: THREE.BufferGeometry, follows: THREE.Object3D): { mesh: THREE.Mesh; follows: THREE.Object3D } => {
    const shape = new THREE.Mesh(geometry, material);
    shape.castShadow = true;
    shape.layers.set(SHADOW_LAYER);
    shape.matrixAutoUpdate = false;
    group.add(shape);
    return { mesh: shape, follows };
  };
  const base = mesh(still, village);
  const lids = HOUSES.map((_, i) => mesh(lidShape(i), root.getObjectByName(`tetto${i}`)!));
  const all = [base, ...lids];
  return {
    group,
    follow(isOpen) {
      for (const { mesh: shape, follows } of all) {
        shape.matrix.copy(follows.matrixWorld);
        shape.matrixWorldNeedsUpdate = true;
      }
      for (let i = 0; i < lids.length; i++) lids[i]!.mesh.visible = !isOpen(i);
    },
    dispose() {
      material.dispose();
      for (const { mesh: shape } of all) shape.geometry.dispose();
    },
  };
}
