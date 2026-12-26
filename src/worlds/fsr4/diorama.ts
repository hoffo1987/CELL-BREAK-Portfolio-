import type { SlotName } from '../../engine/palette';

/**
 * La scena dentro le lastre, disegnata apposta: metà collina a cubi con un mulino, metà cortile con ballatoio.
 * Un solo elenco di scatole serve a tutto: disegno a china nella base, bassorilievo, scena vera del mondo.
 */

type Vec3 = readonly [number, number, number];

export interface Block {
  at: Vec3;
  size: Vec3;
  slot: SlotName;
  /** Rotazione attorno a Z, in radianti. */
  tilt: number;
  /** Gira con le pale. */
  isBlade: boolean;
  /** Troppo sottile per la china e per il rilievo. */
  isFine: boolean;
  /** Superficie accesa: finestra e lampadina. */
  isLit: boolean;
}

export const CAMERA = { at: [0.35, 3.3, 11.6] as Vec3, look: [0.1, 2.1, 0] as Vec3, fov: 30, near: 6.2, far: 26 };
export const ASPECT = 16 / 9;
/** Perno delle pale. */
export const HUB: Vec3 = [-2.7, 3.62, -0.72];
const BLADE = 1.42;

const CELL = 0.9;
const STEP = 0.45;
const FLOOR = -2 * STEP;
/** Altezza dei gradoni, in passi: dalla fila davanti a quella in fondo, da sinistra a destra. */
const TERRACES = [
  [1, 1, 0, 0, 0, -1, -1],
  [3, 2, 1, 0, 0, 0, -1],
  [4, 3, 3, 2, 1, 0, 0],
  [6, 5, 4, 3, 2, 1, 0],
  [7, 6, 5, 4, 4, 3, 1],
  [8, 7, 7, 5, 5, 4, 2],
  [8, 8, 7, 6, 5, 5, 3],
] as const;

function buildBlocks(): Block[] {
  const blocks: Block[] = [];
  const add = (at: Vec3, size: Vec3, slot: SlotName, more: Partial<Block> = {}): void => {
    blocks.push({ at, size, slot, tilt: 0, isBlade: false, isFine: false, isLit: false, ...more });
  };
  /** Scatola data dagli estremi, più comoda per muri e solai. */
  const span = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, slot: SlotName, more?: Partial<Block>): void =>
    add([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0], slot, more);

  // Collina: ogni colonna ha la sua zolla d'erba sopra e la terra sotto.
  TERRACES.forEach((row, k) =>
    row.forEach((steps, i) => {
      const x = -5.85 + i * CELL;
      const z = 2.6 - k * CELL;
      const top = steps * STEP;
      span(x - CELL / 2, x + CELL / 2, top - 0.17, top, z - CELL / 2, z + CELL / 2, 'tint3');
      span(x - CELL / 2, x + CELL / 2, FLOOR - 0.6, top - 0.17, z - CELL / 2, z + CELL / 2, 'copper');
    }),
  );
  // Una staccionata in primo piano: è lei il bianco della profondità.
  for (const x of [-2.75, -2.0, -1.25]) span(x - 0.07, x + 0.07, 0.1, 1.24, 4.93, 5.07, 'cream');
  for (const y of [0.72, 1.04]) span(-3.4, -1.05, y - 0.055, y + 0.055, 5.07, 5.13, 'cream');
  span(-7, 8, FLOOR - 0.7, FLOOR, 3.05, 5.6, 'copper');

  // Mulino: fusto a tre scatole, cappello, mozzo e quattro pale.
  const [hx, hy, hz] = HUB;
  add([hx, 2.25, -1.45], [0.98, 0.92, 0.98], 'cream');
  add([hx, 3.02, -1.45], [0.8, 0.66, 0.8], 'cream');
  add([hx, 3.62, -1.45], [0.66, 0.56, 0.66], 'cream');
  add([hx, 4.02, -1.45], [0.86, 0.24, 0.92], 'signal');
  add([hx, 2.12, -0.94], [0.3, 0.6, 0.06], 'rubber');
  add([hx, hy, -0.95], [0.2, 0.2, 0.42], 'gunmetal');
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.42;
    const arm = BLADE / 2 + 0.06;
    const spin = { tilt: a, isBlade: true };
    // Longherone e vela, spostata da un lato come nelle pale vere.
    add([hx + Math.cos(a) * arm, hy + Math.sin(a) * arm, hz], [BLADE, 0.1, 0.08], 'gunmetal', spin);
    add([hx + Math.cos(a) * (arm + 0.12) - Math.sin(a) * 0.2, hy + Math.sin(a) * (arm + 0.12) + Math.cos(a) * 0.2, hz + 0.01], [BLADE * 0.8, 0.34, 0.05], 'chalk', spin);
  }

  // Cortile: lastre di cemento, muro, porta, finestra accesa.
  for (let i = 0; i < 5; i++) {
    for (let k = 0; k < 4; k++) span(0.45 + i * 1.6, 2.02 + i * 1.6, FLOOR - 0.5, FLOOR + (k % 2 === i % 2 ? 0.02 : 0), 3.03 - (k + 1) * 1.6, 3.0 - k * 1.6, 'steel');
  }
  span(-1.2, 9, FLOOR - 0.6, FLOOR - 0.02, -4.6, 3.05, 'gunmetal');
  span(1.05, 9, FLOOR - 0.4, 4.25, -4.6, -3.2, 'body');
  span(0.93, 9, 4.25, 4.45, -4.7, -3.05, 'steel');
  span(1.75, 2.75, FLOOR, 1.05, -3.22, -3.12, 'gunmetal');
  span(3.35, 4.85, -0.1, 0.95, -3.22, -3.12, 'cream', { isLit: true });
  for (const x of [3.35, 4.1, 4.85]) span(x - 0.05, x + 0.05, -0.1, 0.95, -3.14, -3.06, 'rubber', { isFine: true });
  span(1.8, 2.7, 1.86, 3.5, -3.22, -3.12, 'gunmetal');
  span(3.4, 4.8, 2.95, 3.75, -3.22, -3.12, 'cream', { isLit: true });
  // Serbatoio sul tetto.
  for (const x of [2.0, 2.9]) span(x - 0.06, x + 0.06, 4.45, 4.7, -4.2, -4.08, 'gunmetal');
  span(1.75, 3.15, 4.7, 5.3, -4.6, -3.7, 'secondary');

  // Ballatoio a tralicci.
  const deck = 1.62;
  span(0.7, 9, deck, deck + 0.2, -3.2, -1.15, 'accent');
  for (const x of [0.86, 3.1, 5.34, 7.58]) span(x - 0.12, x + 0.12, FLOOR, deck, -1.45, -1.21, 'accent');
  span(0.7, 9, deck + 1.06, deck + 1.2, -1.3, -1.17, 'accent');
  for (let i = 0; i < 7; i++) {
    const x = 0.78 + i * 1.12;
    span(x - 0.07, x + 0.07, deck + 0.2, deck + 1.06, -1.3, -1.17, 'accent');
    const rise = 0.86;
    add([x + 0.56, deck + 0.63, -1.235], [Math.hypot(1.0, rise), 0.09, 0.08], 'accent', { tilt: Math.atan2(rise, 1.0) * (i % 2 ? -1 : 1) });
  }
  // Scala che sale al ballatoio.
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const top = FLOOR + ((i + 1) / steps) * (deck + 0.2 - FLOOR);
    span(-1.05 + i * 0.22, -0.83 + i * 0.22, FLOOR, top, -2.3, -1.35, 'steel');
  }
  // Lampadina, casse, bidone.
  span(1.94, 1.98, 0.98, deck, -0.92, -0.88, 'rubber', { isFine: true });
  add([1.96, 0.94, -0.9], [0.16, 0.14, 0.16], 'gunmetal');
  add([1.96, 0.74, -0.9], [0.26, 0.28, 0.26], 'chalk', { isLit: true });
  add([3.55, FLOOR + 0.36, 0.3], [1.0, 0.72, 0.8], 'secondary');
  add([4.45, FLOOR + 0.28, 0.75], [0.8, 0.56, 0.7], 'secondary');
  add([3.72, FLOOR + 0.98, 0.25], [0.62, 0.5, 0.6], 'cream');

  // Traliccio lontano, nel taglio di cielo tra collina e casa.
  for (const x of [-0.62, -0.02]) span(x - 0.05, x + 0.05, 0, 5.2, -9.1, -9, 'gunmetal');
  for (let i = 0; i < 6; i++) add([-0.32, 1.9 + i * 0.62, -9.05], [0.86, 0.08, 0.08], 'gunmetal', { tilt: i % 2 ? 0.72 : -0.72, isFine: true });
  return blocks;
}

export const BLOCKS: readonly Block[] = buildBlocks();

// ------------------------------------------------------------------ facce

/** Le sei facce di una scatola: normale, poi quattro angoli in senso antiorario visti da fuori (segni di x, y, z). */
export const FACES: readonly { normal: Vec3; corners: readonly [Vec3, Vec3, Vec3, Vec3] }[] = [
  { normal: [0, 0, 1], corners: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { normal: [0, 0, -1], corners: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
  { normal: [1, 0, 0], corners: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]] },
  { normal: [-1, 0, 0], corners: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]] },
  { normal: [0, 1, 0], corners: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
  { normal: [0, -1, 0], corners: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
];

type Point = [number, number, number];

const turnZ = ([x, y, z]: Point, angle: number, [ox, oy]: readonly [number, number, ...number[]]): Point => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [ox + (x - ox) * c - (y - oy) * s, oy + (x - ox) * s + (y - oy) * c, z];
};

/** Angolo di una faccia nel mondo della scena, con le pale girate di `spin`. */
function corner(block: Block, sign: Vec3, spin: number): Point {
  const p: Point = [block.at[0] + (sign[0] * block.size[0]) / 2, block.at[1] + (sign[1] * block.size[1]) / 2, block.at[2] + (sign[2] * block.size[2]) / 2];
  const tilted = block.tilt ? turnZ(p, block.tilt, block.at) : p;
  return block.isBlade && spin ? turnZ(tilted, spin, HUB) : tilted;
}

const pitch = Math.atan2(CAMERA.look[1] - CAMERA.at[1], CAMERA.at[2] - CAMERA.look[2]);
const yaw = Math.atan2(CAMERA.look[0] - CAMERA.at[0], CAMERA.at[2] - CAMERA.look[2]);
const focal = 1 / Math.tan((CAMERA.fov * Math.PI) / 360);
const cosYaw = Math.cos(yaw);
const sinYaw = Math.sin(yaw);
const cosPitch = Math.cos(pitch);
const sinPitch = Math.sin(pitch);

/** Dal mondo della scena al fotogramma: x e y in -1..1, z = distanza dalla camera. `pan` sposta la camera di lato. */
export function project([x, y, z]: Point, pan = 0): Point {
  const dx = x - CAMERA.at[0] - pan;
  const dy = y - CAMERA.at[1];
  const dz = z - CAMERA.at[2];
  const rx = dx * cosYaw + dz * sinYaw;
  const rz = -dx * sinYaw + dz * cosYaw;
  const ry = dy * cosPitch + rz * sinPitch;
  const d = dy * sinPitch - rz * cosPitch;
  return [(rx * focal) / (d * ASPECT), (ry * focal) / d, d];
}

/** Vicinanza 0-1 come la salva una profondità invertita: 1 vicino, 0 lontano. È lineare in 1/d, quindi i piani restano piani. */
export const nearness = (d: number): number => Math.min(1, Math.max(0, (1 / d - 1 / CAMERA.far) / (1 / CAMERA.near - 1 / CAMERA.far)));

// ------------------------------------------------------------------ rasterizzatore

export interface Raster {
  w: number;
  h: number;
  /** Indice della scatola, -1 = cielo. */
  block: Int16Array;
  face: Uint8Array;
  distance: Float32Array;
  /** Da dove comincia e quanto è larga la fetta disegnata, 0-1 della larghezza. Senza: tutta l'immagine. */
  slice?: Slice;
}

type Slice = readonly [left: number, width: number];
const WHOLE: Slice = [0, 1];

export interface Shot {
  /** Angolo delle pale. */
  spin: number;
  /** Spostamento della camera di lato. */
  pan: number;
  /** Spostamento del campione dentro il pixel, 0-1. */
  jitter: readonly [number, number];
  /** Solo una fetta verticale della scena, che allora occupa tutto il fotogramma. */
  slice?: Slice;
}

export const createRaster = (size: number): Raster => ({ w: 0, h: 0, block: new Int16Array(size), face: new Uint8Array(size), distance: new Float32Array(size) });

/** Gli angoli di ogni faccia si calcolano una volta sola; le pale si girano al volo. */
const CORNERS = BLOCKS.map((b) => FACES.map((f) => f.corners.map((c) => corner(b, c, 0))));
const TRIANGLES = [[0, 1, 2], [0, 2, 3]] as const;
const sx = new Float64Array(4);
const sy = new Float64Array(4);
const sz = new Float64Array(4);

/** Disegna la scena un campione per pixel, senza sfumare i bordi: è il fotogramma piccolo di cui parla il progetto. */
export function rasterize(into: Raster, w: number, h: number, { spin, pan, jitter, slice = WHOLE }: Shot): void {
  const { block, face, distance } = into;
  const [left, wide] = slice;
  into.w = w;
  into.h = h;
  into.slice = slice;
  block.fill(-1, 0, w * h);
  distance.fill(1e9, 0, w * h);
  const cs = Math.cos(spin);
  const sn = Math.sin(spin);
  for (let index = 0; index < BLOCKS.length; index++) {
    const isBlade = BLOCKS[index]!.isBlade;
    for (let side = 0; side < 6; side++) {
      const points = CORNERS[index]![side]!;
      let isBehind = false;
      for (let i = 0; i < 4; i++) {
        const p = points[i]!;
        let x = p[0];
        let y = p[1];
        if (isBlade) {
          x = HUB[0] + (p[0] - HUB[0]) * cs - (p[1] - HUB[1]) * sn;
          y = HUB[1] + (p[0] - HUB[0]) * sn + (p[1] - HUB[1]) * cs;
        }
        const dx = x - CAMERA.at[0] - pan;
        const dy = y - CAMERA.at[1];
        const dz = p[2] - CAMERA.at[2];
        const rx = dx * cosYaw + dz * sinYaw;
        const rz = -dx * sinYaw + dz * cosYaw;
        const d = dy * sinPitch - rz * cosPitch;
        if (d < 0.5) isBehind = true;
        sx[i] = ((((rx * focal) / (d * ASPECT) + 1) * 0.5 - left) / wide) * w + 0.5 - jitter[0];
        sy[i] = (1 - ((dy * cosPitch + rz * sinPitch) * focal) / d) * 0.5 * h + 0.5 - jitter[1];
        sz[i] = 1 / d;
      }
      if (isBehind) continue;
      // Rivolta dall'altra parte.
      if ((sx[1]! - sx[0]!) * (sy[2]! - sy[0]!) - (sx[2]! - sx[0]!) * (sy[1]! - sy[0]!) >= 0) continue;
      for (const [i, j, k] of TRIANGLES) {
        const ax = sx[i]!, ay = sy[i]!, bx = sx[j]!, by = sy[j]!, cx = sx[k]!, cy = sy[k]!;
        const full = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if (Math.abs(full) < 1e-9) continue;
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
        const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
        const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
        const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const px = x + 0.5, py = y + 0.5;
            const u = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / full;
            const v = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / full;
            const t = 1 - u - v;
            if (u < 0 || v < 0 || t < 0) continue;
            const d = 1 / (u * sz[i]! + v * sz[j]! + t * sz[k]!);
            const at = y * w + x;
            if (d >= distance[at]!) continue;
            distance[at] = d;
            block[at] = index;
            face[at] = side;
          }
        }
      }
    }
  }
}

/** Spostamento apparente di un pixel tra due fotogrammi, in frazioni di larghezza e di altezza (y verso il basso). */
export function motionAt(raster: Raster, index: number, pan: number, spin: number, out: Float64Array): void {
  const b = BLOCKS[raster.block[index]!];
  out[0] = 0;
  out[1] = 0;
  if (!b) return;
  out[0] = (-pan * focal) / (raster.distance[index]! * ASPECT * 2);
  if (!b.isBlade) return;
  const x = ((index % raster.w) + 0.5) / raster.w;
  const y = (Math.floor(index / raster.w) + 0.5) / raster.h;
  out[0] += ((y - HUB_AT[1]) * spin) / ASPECT;
  out[1] = -(x - HUB_AT[0]) * spin * ASPECT;
}

/** Dove cade il perno delle pale nel fotogramma, 0-1 dall'alto a sinistra. */
const hubPoint = project([...HUB]);
export const HUB_AT = [hubPoint[0] * 0.5 + 0.5, 0.5 - hubPoint[1] * 0.5] as const;

// ------------------------------------------------------------------ luce

type Rgb = readonly [number, number, number];
const hex = (value: string): Rgb => [1, 3, 5].map((i) => (Number.parseInt(value.slice(i, i + 2), 16) / 255) ** 2.2) as unknown as Rgb;

/** Colori della scena, in luce piena. */
export const PAINT: Partial<Record<SlotName, Rgb>> = {
  tint3: hex('#A9B84C'),
  copper: hex('#8A6C86'),
  cream: hex('#F3E3BC'),
  chalk: hex('#FBF4E6'),
  signal: hex('#E2432F'),
  body: hex('#5A6CA0'),
  steel: hex('#A6ACBE'),
  gunmetal: hex('#363E58'),
  accent: hex('#4A78FF'),
  secondary: hex('#E8632C'),
  rubber: hex('#1C2030'),
};
export const HORIZON = hex('#FFC58F');
export const ZENITH = hex('#3F63C8');
export const SUN = hex('#FFDCA8');
export const SHADE = hex('#7C8FD8');
export const LAMP = hex('#FFB65C');
export const SUN_AT: Vec3 = [-0.52, 0.55, 0.65];
/** Lampadina sotto il ballatoio e finestra: dove, quanto forte. */
export const LAMPS: readonly { at: Vec3; power: number }[] = [
  { at: [1.96, 0.74, -0.75], power: 1.15 },
  { at: [4.1, 0.45, -2.4], power: 0.8 },
];

/**
 * Colore di un pixel in luce lineare. È l'ora blu: il sole basso prende la collina e il tetto,
 * il cortile è già in ombra e lo accendono la lampadina e la finestra.
 */
export function colorAt(raster: Raster, index: number, pan: number, out: Float64Array): void {
  const [left, wide] = raster.slice ?? WHOLE;
  const u = (left + (((index % raster.w) + 0.5) / raster.w) * wide) * 2 - 1;
  const v = 1 - ((Math.floor(index / raster.w) + 0.5) / raster.h) * 2;
  const b = BLOCKS[raster.block[index]!];
  if (!b) {
    // Il cielo è a fasce piatte, come una stampa.
    const t = Math.min(1, Math.max(0, Math.round((v * 0.62 + 0.36) * 9) / 9));
    for (let i = 0; i < 3; i++) out[i] = HORIZON[i]! + (ZENITH[i]! - HORIZON[i]!) * t;
    return;
  }
  const d = raster.distance[index]!;
  const rx = (u * d * ASPECT) / focal;
  const ry = (v * d) / focal;
  const y = CAMERA.at[1] + ry * cosPitch + d * sinPitch;
  const rz = ry * sinPitch - d * cosPitch;
  const x = CAMERA.at[0] + pan + rx * cosYaw - rz * sinYaw;
  const z = CAMERA.at[2] + rx * sinYaw + rz * cosYaw;
  const n = FACES[raster.face[index]!]!.normal;
  const paint = PAINT[b.slot] ?? PAINT.steel!;
  // L'ombra della collina taglia il cortile in diagonale.
  const isShaded = x > -0.35 && y < 2.75 - x * 0.16;
  const sun = isShaded ? 0 : Math.max(0, n[0] * SUN_AT[0] + n[1] * SUN_AT[1] + n[2] * SUN_AT[2]);
  const sky = 0.2 + 0.16 * n[1] + 0.05 * n[2];
  let lamp = 0;
  for (const { at, power } of LAMPS) {
    const lx = at[0] - x, ly = at[1] - y, lz = at[2] - z;
    const far = Math.sqrt(lx * lx + ly * ly + lz * lz) + 0.05;
    lamp += (power * Math.max(0.12, (n[0] * lx + n[1] * ly + n[2] * lz) / far)) / (0.35 + far * far * 0.8);
  }
  for (let i = 0; i < 3; i++) out[i] = b.isLit ? LAMP[i]! * 1.5 : paint[i]! * (SUN[i]! * sun * 1.25 + SHADE[i]! * sky + LAMP[i]! * lamp);
}

// ------------------------------------------------------------------ bassorilievo

export interface ReliefFace {
  block: Block;
  /** Vertici del poligono visibile, già tagliati sul bordo: x e y in -1..1, z = vicinanza 0-1. */
  points: Point[];
}

/** Taglia un poligono contro un lato del fotogramma. */
function clip(points: Point[], axis: 0 | 1, sign: 1 | -1): Point[] {
  const out: Point[] = [];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const da = 1 - a[axis] * sign;
    const db = 1 - b[axis] * sign;
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  });
  return out;
}

/** La scena schiacciata nel fotogramma: ogni faccia visibile con la sua vicinanza al posto della profondità. */
export function reliefFaces(filter: (block: Block) => boolean = () => true): ReliefFace[] {
  const faces: ReliefFace[] = [];
  for (const block of BLOCKS) {
    if (!filter(block)) continue;
    for (const f of FACES) {
      const p = f.corners.map((c) => project(corner(block, c, 0)));
      const area = (p[1]![0] - p[0]![0]) * (p[2]![1] - p[0]![1]) - (p[2]![0] - p[0]![0]) * (p[1]![1] - p[0]![1]);
      if (area <= 0) continue;
      let points: Point[] = p.map(([x, y, d]) => [x, y, nearness(d)]);
      for (const axis of [0, 1] as const) for (const sign of [1, -1] as const) points = clip(points, axis, sign);
      if (points.length > 2) faces.push({ block, points });
    }
  }
  return faces;
}

// ------------------------------------------------------------------ jitter e modalità

/** Successione di Halton, basi 2 e 3: gli spostamenti sotto il pixel usati da FSR. */
function radical(index: number, base: number): number {
  let f = 1;
  let r = 0;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    f /= base;
    r += f * (i % base);
  }
  return r;
}
/** Il ciclo più lungo dell'API, e sei giri di posti sempre nuovi per chi vuole continuare. */
export const MAX_PHASES = 71;
export const JITTER: readonly (readonly [number, number])[] = Array.from({ length: MAX_PHASES * 6 }, (_, i) => [radical(i + 1, 2), radical(i + 1, 3)] as const);

/**
 * Le cinque modalità della mod di Minecraft, per la finestra 3440x1369 delle misure.
 * Le fasi sono quelle che chiede l'API: 8 per il quadrato del rapporto tra le due larghezze vere, senza decimali.
 * La regola torna con i valori letti in FF7 Remake, dove Quality ne vuole 17 perché le misure sono altre.
 */
export const MODES = [
  { name: 'AA nativo', code: 'NATIVE_AA', ratio: 1, phases: 8 },
  { name: 'Qualità', code: 'QUALITY', ratio: 1.5, phases: 18 },
  { name: 'Bilanciata', code: 'BALANCED', ratio: 1.7, phases: 23 },
  { name: 'Prestazioni', code: 'PERFORMANCE', ratio: 2, phases: 32 },
  { name: 'Ultra prestazioni', code: 'ULTRA_PERFORMANCE', ratio: 3, phases: 71 },
] as const;

/** Misura dell'immagine ricomposta dentro le lastre. */
export const OUTPUT = { w: 320, h: 180 } as const;
/** Ogni pixel mostrato vale tre pixel dell'uscita: così la griglia si vede a occhio, e le fasi bastano a riempirla. */
const COARSE = 3;
const SIZES = MODES.map(({ ratio }): [number, number] => [Math.round(OUTPUT.w / COARSE / ratio), Math.round(OUTPUT.h / COARSE / ratio)]);
export const renderSize = (mode: number): [number, number] => SIZES[mode]!;
