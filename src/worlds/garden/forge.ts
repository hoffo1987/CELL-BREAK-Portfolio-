import { Grid, LAWN } from './grid';
import { buildIslet, ISLETS } from './islets';
import { K, OPAQUE, paintPalette } from './kinds';
import { buildLand, LEDGE, WEDGE } from './land';
import { bakeLight, type LightVolume } from './light';
import { MARK, meshGrid, meshWater, type MeshData } from './mesher';
import { type Lamp, pagodaFloor, slatePagoda, spire } from './pagodas';
import { hash3 } from './noise';
import { buildPlaces } from './places';
import { FRAMINGS, type Framing } from './shots';
import { TIERS } from './plan';
import { bamboo, boulder, bush, cherryTree, flowerbed, mapleTree, meadow, onGround, pineTree, type Tree } from './plants';

/** Mette insieme il giardino: griglie, luce ferma e geometrie. Non sa niente di Three, così si può provare anche fuori dal browser. */

export interface Garden {
  /** Tutti i cubi fermi in una griglia sola: lo shader ci cerca i colori, la mano ci cerca che cosa tocca. */
  volume: Grid;
  light: LightVolume;
  palette: Uint8Array;
  /** Le geometrie per nome: `isola`, `ciliegi`, `piano-1`…, `guglia`, `spicchio` e un isolotto per nome. */
  pieces: ReadonlyMap<string, MeshData>;
  water: { position: Float32Array; index: Uint32Array };
  trees: readonly Tree[];
  spill: readonly [number, number, number];
  /** Le griglie dei due pezzi troppo grandi per cercare il tocco triangolo per triangolo. */
  solids: { isola: Grid; ciliegi: Grid };
}

/** I ciliegi dell'isola grande: sono il comando delle stagioni. */
const CHERRIES = [
  { x: -44, z: 34, size: 1.16 },
  { x: 30, z: 46, size: 0.82 },
  { x: -21, z: -8, size: 0.6 },
  { x: -63, z: 8, size: 0.6 },
] as const;

/** Costruire tutto prende qualche decimo di secondo: a pezzetti, così la base resta fluida mentre si aspetta. */
const SLICE_MS = 9;
let sliceStart = 0;
async function breathe(): Promise<void> {
  if (performance.now() - sliceStart < SLICE_MS) return;
  await new Promise((resolve) => setTimeout(resolve));
  sliceStart = performance.now();
}

function plant(g: Grid, isFree: (x: number, z: number) => boolean, trees: Tree[]): void {
  for (const [x, z, s] of [[-66, -4, 0.62], [44, -42, 0.95], [-46, -46, 0.8], [18, -52, 0.8]] as const) onGround(g, x, z, (y) => pineTree(g, x, y, z, s, 300 + x));
  for (const [x, z, h] of [[30, -44, 33], [34, -41, 30], [27, -40, 27], [36, -47, 35], [31, -49, 29], [24, -46, 31], [39, -44, 25], [28, -53, 26]] as const)
    onGround(g, x, z, (y) => bamboo(g, x, y, z, h));
  onGround(g, 56, -28, (y) => {
    mapleTree(g, 56, y, -28, 0.95, 2026);
    trees.push({ x: 56, y: y + 16, z: -28, reach: 12 });
  });
  const bushes = [
    [-22, 27, 3], [22, 33, 3.2], [-19, 41, 2.6], [11, 44, 2.6], [30, 13, 2.4],
    [-29, -9, 2.8], [33, 3, 2.6], [-50, 31, 2.6], [-15, 17, 2.4], [32, 35, 2.8],
  ] as const;
  for (const [x, z, r] of bushes) bush(g, x, z, r);
  for (const [x, z, r] of [[-18, 33, 5], [14, 34, 5], [24, 41, 4], [-30, 42, 4.4], [-14, 24, 3.4], [20, 17, 3.4]] as const) flowerbed(g, x, z, r);
  for (const [x, z, r] of [[20, 45, 2.8], [-58, 30, 2.6], [36, -26, 3], [-31, 19, 2], [-12, 48, 2.2]] as const) boulder(g, x, z, r);
  meadow(g, isFree);
}

/** Toglie i fiori fra un'inquadratura e ciò che guarda: un varco che si allarga (`spread`, tangente) fino a `far` cubi, con i bordi sfrangiati. */
function clearView(g: Grid, { eye, look }: Framing, spread: number, far: number): void {
  const way = [look[0] - eye[0], look[1] - eye[1], look[2] - eye[2]] as const;
  const length = Math.hypot(...way);
  g.moveTo(new Grid(0, 0, 0, 1, 1, 1), (x, y, z) => {
    const v = [x + 0.5 - eye[0], y + 0.5 - eye[1], z + 0.5 - eye[2]] as const;
    const along = (v[0] * way[0] + v[1] * way[1] + v[2] * way[2]) / length;
    if (along < -7 || along > far || g.get(x, y, z) === K.tronco) return false;
    const off = Math.sqrt(Math.max(0, v[0] ** 2 + v[1] ** 2 + v[2] ** 2 - along ** 2));
    return off < 5.5 + Math.max(0, along) * spread + (hash3(x >> 1, y >> 1, z >> 1, 131) - 0.5) * 4;
  });
}

export async function buildGarden(): Promise<Garden> {
  sliceStart = performance.now();
  const lamps: Lamp[] = [];
  const trees: Tree[] = [];
  const { grid: island, spill, isFree } = buildLand(lamps);
  await breathe();
  buildPlaces(island, lamps);
  slatePagoda(island, LEDGE.x, LEDGE.top, LEDGE.z, lamps);
  plant(island, isFree, trees);
  await breathe();

  const cherries = new Grid(-82, LAWN - 2, -76, 164, 84, 152);
  CHERRIES.forEach(({ x, z, size }, i) => onGround(island, x, z, (y) => trees.push(cherryTree(cherries, x, y, z, size, 1000 + i * 37))));
  // Davanti alla casa da tè non pendono rami.
  clearView(cherries, FRAMINGS.zen, 0.62, 34);
  // Dove una chioma entra in un'altra cosa vince l'altra cosa: due facce nello stesso posto sfarfallano.
  cherries.moveTo(new Grid(0, 0, 0, 1, 1, 1), (x, y, z) => island.get(x, y, z) !== 0);
  await breathe();

  const floors = TIERS.map((_, i) => pagodaFloor(i, lamps));
  const tip = spire(lamps);
  const islets = ISLETS.map((islet) => buildIslet(islet, lamps, trees));
  await breathe();

  const wedge = new Grid(WEDGE.x0, -62, WEDGE.z0, WEDGE.x1 - WEDGE.x0 + 1, WEDGE.y1 + 63, 64);
  const isWedge = (x: number, y: number, z: number): boolean => x >= WEDGE.x0 && x <= WEDGE.x1 && y <= WEDGE.y1 && z >= WEDGE.z0;
  island.moveTo(wedge, isWedge);
  const cutAgainst = (other: Grid) => (x: number, y: number, z: number, axis: number, side: number): boolean =>
    other.get(x + (axis === 0 ? side : 0), y + (axis === 1 ? side : 0), z + (axis === 2 ? side : 0)) !== 0;

  const volume = new Grid(-82, -62, -76, 164, 206, 152);
  for (const g of [island, wedge, cherries, ...floors, tip, ...islets]) {
    let i = 0;
    for (let y = 0; y < g.sy; y++)
      for (let z = 0; z < g.sz; z++) for (let x = 0; x < g.sx; x++, i++) if (g.cells[i] !== 0) volume.set(x + g.ox, y + g.oy, z + g.oz, g.cells[i]!);
    await breathe();
  }

  // Le lanterne si accendono dal basso verso l'alto.
  lamps.sort((a, b) => (a.height ?? a.y) - (b.height ?? b.y));
  const light = await bakeLight(volume, lamps, trees, breathe);

  const mark = new Uint8Array(256);
  for (const kind of [K.ciliegioRosa, K.ciliegioIntenso, K.ciliegioChiaro, K.acero, K.fogliaBambu, K.glicine]) mark[kind] = MARK.sways;
  const pieces = new Map<string, MeshData>();
  const isFull = (x: number, y: number, z: number): boolean => OPAQUE[volume.get(x, y, z)] === 1;
  const isBuried = (x: number, y: number, z: number): boolean =>
    isFull(x + 1, y, z) && isFull(x - 1, y, z) && isFull(x, y + 1, z) && isFull(x, y - 1, z) && isFull(x, y, z + 1) && isFull(x, y, z - 1);
  pieces.set('isola', await meshGrid(island, breathe, { mark, isCut: cutAgainst(wedge), isBuried }));
  pieces.set('spicchio', await meshGrid(wedge, breathe, { mark, isCut: cutAgainst(island), isBuried }));
  pieces.set('ciliegi', await meshGrid(cherries, breathe, { mark }));
  for (const [i, g] of floors.entries()) pieces.set(`piano-${i + 1}`, await meshGrid(g, breathe));
  pieces.set('guglia', await meshGrid(tip, breathe));
  for (const [i, g] of islets.entries()) pieces.set(ISLETS[i]!.name, await meshGrid(g, breathe, { mark }));
  return { volume, light, palette: paintPalette(), pieces, water: meshWater(island, K.acqua, 0.28), trees, spill, solids: { isola: island, ciliegi: cherries } };
}
