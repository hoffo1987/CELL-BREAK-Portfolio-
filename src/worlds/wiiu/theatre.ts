import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { circlePoints, extrude } from '../../engine/artifacts/kit';
import { card, type Print } from './paper';
import { cloud, gust, island, PITCH, type Pt, swirl, waveRow } from './shapes';

/**
 * Il teatrino dietro alla medaglia: file di onde ritagliate, cielo a finestre rotonde una dentro l'altra,
 * nuvole e folate appese ai fili. L'isola e il sole sono quelli che il programma disegna in Banner.cs.
 */

/** Un pezzo di scena: `x` e `y` dicono dove deve apparire sul piano dell'oggetto, qualunque sia l'inquadratura. */
export interface Prop {
  object: THREE.Object3D;
  x: number;
  y: number;
  z: number;
}

export interface Row extends Prop {
  height: number;
  phase: number;
}

export interface Theatre {
  group: THREE.Group;
  rows: Row[];
  /** Sole e finestre del cielo: salgono insieme quando la medaglia si sblocca. */
  sky: Prop[];
  /** Nuvole e folate, che oscillano appese. */
  hanging: Prop[];
  still: Prop[];
  boat: Prop;
  dispose(): void;
}

const SKY = ['#EAF7F8', '#D2EDF4', '#B4E0EF', '#92D0E8'];

export function buildTheatre(paper: THREE.Material, wood: THREE.Material): Theatre {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const cut = (shapes: readonly (readonly Pt[])[], depth: number, holes: Pt[][] = []): THREE.BufferGeometry => {
    const pieces = shapes.map((points) => extrude(points, depth, 0, holes));
    const geometry = pieces.length === 1 ? pieces[0]! : mergeGeometries(pieces, false);
    if (pieces.length > 1) for (const piece of pieces) piece.dispose();
    geometries.push(geometry);
    return geometry;
  };
  const sheet = (parent: THREE.Object3D, shapes: readonly (readonly Pt[])[], print: Print, at: [number, number, number] = [0, 0, 0], depth = 0.05, holes: Pt[][] = []): THREE.Mesh => {
    const mesh = card(cut(shapes, depth, holes), paper, print);
    mesh.position.set(...at);
    parent.add(mesh);
    return mesh;
  };
  const prop = (x: number, y: number, z: number): Prop & { object: THREE.Group } => {
    const object = new THREE.Group();
    group.add(object);
    return { object, x, y, z };
  };
  const rod = (parent: THREE.Object3D, from: Pt, to: Pt, radius: number, color: string): void => {
    const geometry = new THREE.CylinderGeometry(radius, radius, Math.hypot(to[0] - from[0], to[1] - from[1]), 6);
    geometries.push(geometry);
    const mesh = card(geometry, paper, { top: color });
    mesh.position.set((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 0);
    mesh.rotation.z = Math.atan2(from[0] - to[0], to[1] - from[1]);
    parent.add(mesh);
  };

  // ---------------------------------------------------------------- mare
  /** Dal davanti al fondo: quota della cresta, profondità, altezza, tinta sopra e sotto. */
  const SEA = [
    [-2.24, 2.3, 0.74, '#0F6FA6', '#06345F'],
    [-2.06, 1.25, 0.6, '#1D8FB6', '#0A4A7E'],
    [-1.06, -1.0, 0.62, '#1583B4', '#0A4274'],
    [-0.8, -2.2, 0.62, '#2EAAB0', '#0E5C96'],
    [-0.55, -3.6, 0.64, '#1E93C2', '#0D548C'],
    [-0.32, -5.2, 0.68, '#3FB4BC', '#14699E'],
    [-0.12, -7.1, 0.72, '#46AFDC', '#1C78B4'],
    [0.06, -9.4, 0.76, '#76C8E4', '#2F8FC4'],
  ] as const;
  const rows = SEA.map(([y, z, height, top, foot], i): Row => {
    const count = Math.ceil((2 * (0.95 * (8 - z) + 5)) / (PITCH * height));
    const { body, foam } = waveRow(count, height, -height * 1.9);
    const row = prop(0, y, z);
    sheet(row.object, [body], { top, foot, low: -height * 0.75, high: height * 0.95 }, [0, 0, 0], 0.06);
    sheet(row.object, foam, { top: '#FFF9E8', foot: '#F6E8C6', low: height * 0.55, high: height }, [0, 0, 0.075], 0.045);
    return { ...row, height, phase: i * 1.9 };
  });

  // ---------------------------------------------------------------- cielo a finestre
  const sky: Prop[] = [];
  const plate = (radius: number, z: number, print: Print): void => {
    const pane = prop(1.72, 0, z);
    const hole = circlePoints(radius * 2.9, 96).reverse();
    sheet(pane.object, [[[-46, -26], [46, -26], [46, 26], [-46, 26]]], print, [0, 0, 0], 0.22, [hole]);
    sky.push(pane);
  };
  const far = prop(1.72, 0, -15.7);
  sheet(far.object, [[[-46, -26], [46, -26], [46, 26], [-46, 26]]], { top: '#FFF8DC', foot: '#FFF8DC' }).castShadow = false;
  sky.push(far);
  [0.72, 1.2, 1.8, 2.62].forEach((radius, i) => plate(radius, -15.1 + i * 0.42, { top: SKY[i]!, foot: SKY[i]! }));
  const sun = prop(1.72, 0, -15.4);
  sheet(sun.object, [circlePoints(1.24, 64)], { top: '#FFDF7A' }, [0, 0, 0], 0.06);
  sheet(sun.object, [circlePoints(0.98, 64)], { top: '#FFF2BC' }, [0, 0, 0.07], 0.06);
  sky.push(sun);

  // ---------------------------------------------------------------- isola e colline lontane
  const land = prop(-2.02, -0.02, -8.3);
  const { hill, beach, trunk, fronds } = island(0.0185);
  sheet(land.object, [beach], { top: '#F6E4AA' }, [0, 0, 0.12]);
  sheet(land.object, [hill], { top: '#76CE5C', foot: '#2E8C46', high: 0.46 }, [0, 0, 0]);
  sheet(land.object, [trunk], { top: '#8A5E38' }, [0, 0, 0.08], 0.04);
  fronds.forEach((frond, i) => sheet(land.object, [frond], { top: i % 2 === 0 ? '#38A04A' : '#2C8540' }, [0, 0, 0.1 + i * 0.03], 0.03));
  const shore = (x: number, z: number, scale: number): Prop => {
    const low = prop(x, 0.0, z);
    sheet(low.object, [hill.map(([a, b]): Pt => [a * scale * 1.6, b * scale])], { top: '#A5CFE0', foot: '#86BBD3', high: 0.5 });
    return low;
  };
  const still = [land, shore(3.7, -11, 1.5), shore(-4.7, -11.2, 1.8), shore(-0.9, -11.4, 1.1)];

  // ---------------------------------------------------------------- barca qualunque, su un bastoncino
  const boat = prop(1.84, -0.3, -4.4);
  boat.object.scale.setScalar(0.82);
  rod(boat.object, [0, -1.6], [0, 0.05], 0.025, '#B98A56');
  sheet(boat.object, [[[-0.5, 0], [0.42, 0], [0.62, 0.27], [-0.62, 0.24]]], { top: '#C8513E', foot: '#8E3328', high: 0.2 }, [0, 0, 0.03], 0.07);
  sheet(boat.object, [[[-0.64, 0.23], [0.64, 0.26], [0.62, 0.32], [-0.65, 0.29]]], { top: '#FBEFD2' }, [0, 0, 0.09]);
  rod(boat.object, [-0.04, 0.2], [-0.04, 1.32], 0.02, '#8A5E38');
  sheet(boat.object, [[[0.02, 0.4], [0.6, 0.44], [0.47, 0.8], [0.02, 1.26]]], { top: '#FFF9EA', foot: '#F2E2BE', low: 0.4, high: 1.2 }, [0, 0, 0.05], 0.03);
  sheet(boat.object, [[[-0.1, 0.42], [-0.1, 1.1], [-0.5, 0.42]]], { top: '#FFF9EA', foot: '#F2E2BE', low: 0.4, high: 1.1 }, [0, 0, 0.02], 0.03);

  // ---------------------------------------------------------------- nuvole e folate appese
  const hanging: Prop[] = [];
  for (const [x, y, z, w] of [
    [-2.35, 1.72, -9.6, 3.5],
    [0.35, 2.3, -10.6, 3.0],
    [3.5, 1.05, -10.2, 3.8],
    [-4.8, 1.15, -8.6, 4.2],
    [6.2, 1.9, -9.2, 4.6],
  ] as const) {
    const puff = prop(x, y, z);
    const h = w * 0.36;
    for (const side of [-0.28, 0.3]) rod(puff.object, [w * side, h * 0.2], [w * side, 14], 0.012, '#EDE4CF');
    sheet(puff.object, [cloud(w, h)], { top: '#FFFFFF', foot: '#E4F2F8', low: -h * 0.4, high: h * 0.2 }, [0, 0, 0], 0.08);
    sheet(puff.object, [cloud(w * 0.72, h * 0.46).map(([a, b]): Pt => [a + w * 0.06, b - h * 0.19])], { top: '#D6EBF5' }, [0, 0, 0.1]);
    sheet(puff.object, [swirl(h * 0.2, 1, 0.13)], { top: '#B9DCEC' }, [w * 0.02, h * 0.12, 0.09], 0.03);
    hanging.push(puff);
  }
  for (const [x, y, z, length, mirror] of [
    [-1.55, 1.15, -11.6, 3.6, -1],
    [2.75, 0.72, -11.8, 3.2, 1],
    [-3.6, 2.1, -11.2, 4.2, 1],
    [4.9, 1.65, -11.6, 4, -1],
  ] as const) {
    const wind = prop(x, y, z);
    sheet(wind.object, [gust(length, 0.62, 0.1).map(([a, b]): Pt => [a * mirror, b])], { top: '#FFFFFF' }, [0, 0, 0], 0.06);
    sheet(wind.object, [gust(length * 0.55, 0.36, 0.07).map(([a, b]): Pt => [(a - length * 0.32) * mirror, b - 0.72])], { top: '#FFFFFF' }, [0, 0, 0.02], 0.05);
    hanging.push(wind);
  }

  // ---------------------------------------------------------------- la sponda di legno: sopra ci stanno i comandi
  const lip = prop(0, -2.32, 3.1);
  const plank = new THREE.BoxGeometry(34, 5, 0.34).translate(0, -2.5, 0);
  geometries.push(plank);
  const board = new THREE.Mesh(plank, wood);
  board.receiveShadow = true;
  lip.object.add(board);
  still.push(lip);

  return {
    group,
    rows,
    sky,
    hanging,
    still,
    boat,
    dispose() {
      for (const geometry of geometries) geometry.dispose();
    },
  };
}
