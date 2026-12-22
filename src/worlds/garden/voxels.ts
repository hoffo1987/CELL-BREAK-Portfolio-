import { KIND_NAMES, LEAVES, PETALS, SNOW, tonesOf } from './colors';
import { boulder, buildCherries, buildIsland, bush, cherryTree, FIRST_PLAIN, Grid, fbm2, hash3, isOpaque, K, kindOf, LAYERS, type Lamp, materialOf, pagodaTier, pineTree, PLAIN, spire } from './build';
import { AXIS, CHERRIES, FLOORS, MIDDLE, POLE, TIERS, toScene, VOXEL } from './plan';

/** Dalle griglie di cubi a poche geometrie grandi, con le facce nascoste tolte e luci e ombre d'angolo già calcolate. */

/** Come si comporta un cubo nello shader. */
export const ROLE = { still: 0, water: 1, fall: 2, cap: 3, cloth: 4, drop: 5, wing: 6, star: 7 } as const;

export interface VoxelGeometry {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  /** Centro del cubo e, nel quarto valore, ruolo + un caso fra 0 e 0.99. */
  cube: Float32Array;
  /**
   * 20 byte per vertice: quattro colori sRGB (uno per stagione) e [ombra d'angolo, luce di lanterna, ordine di accensione, accesa].
   * L'alfa dei colori è la misura del cubo in quella stagione: serve a neve, petali e foglie.
   */
  look: Uint8Array;
}

type Rgba = readonly [number, number, number, number];
type Seasons<T> = readonly [T, T, T, T];

const FACES = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

const channel = (hex: string, i: number): number => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);

class Writer {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly index: number[] = [];
  private readonly cube: number[] = [];
  private readonly look: number[] = [];

  /** Una faccia di un cubo di lati `size` con centro in `at` (in cubi). `shade` ha un valore per angolo. */
  face(at: readonly number[], size: readonly number[], face: number, role: number, colors: Seasons<Rgba>, shade: readonly number[], bake: readonly [number, number, number]): void {
    const n = FACES[face]!;
    const [x, y, z] = toScene(at[0]!, at[1]!, at[2]!);
    const first = this.position.length / 3;
    const corners = cornersOf(face);
    corners.forEach((c, i) => {
      this.position.push(x + (c[0] * size[0]! * VOXEL) / 2, y + (c[1] * size[1]! * VOXEL) / 2, z + (c[2] * size[2]! * VOXEL) / 2);
      this.normal.push(...n);
      this.cube.push(x, y, z, role);
      for (const color of colors) this.look.push(...color);
      this.look.push(Math.round(shade[i]! * 255), Math.round(bake[0] * 255), Math.round(bake[1] * 255), Math.round(bake[2] * 255));
    });
    // La diagonale segue l'angolo più scuro, altrimenti l'ombra si spezza.
    const [a, b, c, d] = shade as [number, number, number, number];
    this.index.push(...(a + c >= b + d ? [0, 1, 2, 0, 2, 3] : [1, 2, 3, 1, 3, 0]).map((i) => i + first));
  }

  finish(): VoxelGeometry {
    return {
      position: new Float32Array(this.position),
      normal: new Float32Array(this.normal),
      index: new Uint32Array(this.index),
      cube: new Float32Array(this.cube),
      look: new Uint8Array(this.look),
    };
  }
}

/** I quattro angoli di una faccia, in senso antiorario visti da fuori. */
const CORNERS = FACES.map(([nx, ny, nz]) => {
  const u: [number, number, number] = [ny !== 0 ? 1 : nz, 0, ny !== 0 ? 0 : -nx];
  const v: [number, number, number] = [ny * u[2] - nz * u[1], nz * u[0] - nx * u[2], nx * u[1] - ny * u[0]];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [nx + u[0] * a! + v[0] * b!, ny + u[1] * a! + v[1] * b!, nz + u[2] * a! + v[2] * b!] as [number, number, number]);
});
const cornersOf = (face: number): readonly (readonly [number, number, number])[] => CORNERS[face]!;

function toneOf(id: number, season: number, r: number): string {
  if (id >= FIRST_PLAIN) return PLAIN[id - FIRST_PLAIN]!;
  const tones = tonesOf(KIND_NAMES[id - 1]!, season);
  return tones[Math.floor(r * tones.length) % tones.length]!;
}

const jittered = (hex: string, j: number, alpha: number): Rgba => [0, 1, 2].map((i) => Math.min(255, Math.round(channel(hex, i) * j))).concat(Math.round(alpha * 255)) as unknown as Rgba;

/** Le geometrie dell'isola per nome: `isola`, `ciliegi`, `piano-1`… */
export type Garden = ReadonlyMap<string, VoxelGeometry>;

const REACH = 13;

/** Costruire tutto prende qualche decimo di secondo: a pezzetti, così la base resta fluida mentre si aspetta. */
const SLICE_MS = 9;
let sliceStart = 0;
async function breathe(): Promise<void> {
  if (performance.now() - sliceStart < SLICE_MS) return;
  await new Promise((resolve) => setTimeout(resolve));
  sliceStart = performance.now();
}

export async function buildGarden(): Promise<Garden> {
  sliceStart = performance.now();
  const lamps: Lamp[] = [];
  const { grid: island, spill } = buildIsland(lamps);
  const cherries = buildCherries(island);
  const tiers = TIERS.map((_, i) => {
    const g = new Grid(AXIS.x - 14, FLOORS[i]! - 2, AXIS.z - 14, 29, 20, 29);
    pagodaTier(g, i, lamps);
    return g;
  });
  const tip = new Grid(AXIS.x - 3, FLOORS[TIERS.length]! - 1, AXIS.z - 3, 7, 26, 7);
  spire(tip, lamps);
  // Le lanterne si accendono dal basso verso l'alto.
  lamps.sort((a, b) => a.y - b.y);

  const all = [island, cherries, ...tiers, tip];
  const isSolidAnywhere = (x: number, y: number, z: number): boolean => all.some((g) => isOpaque(g.get(x, y, z)));
  const isEmptyAnywhere = (x: number, y: number, z: number): boolean => all.every((g) => g.get(x, y, z) === 0);

  /** Quanta luce arriva a una faccia, e da quale lanterna viene soprattutto. */
  const lampAt = (x: number, y: number, z: number, n: readonly [number, number, number]): [number, number] => {
    let sum = 0;
    let best = 0;
    let order = 0;
    lamps.forEach((lamp, i) => {
      const [dx, dy, dz] = [lamp.x - x, lamp.y - y, lamp.z - z];
      const d = Math.hypot(dx, dy, dz);
      if (d > REACH || d < 0.01) return;
      const facing = (dx * n[0] + dy * n[1] + dz * n[2]) / d;
      if (facing <= 0.02) return;
      // Un raggio a passi di un cubo: le pareti fermano la luce.
      for (let s = 1.2; s < d - 1.4; s++) if (isSolidAnywhere(Math.floor(x + (dx / d) * s), Math.floor(y + (dy / d) * s), Math.floor(z + (dz / d) * s))) return;
      const light = lamp.power * (0.35 + 0.65 * facing) * (1 - d / REACH) ** 2;
      sum += light;
      if (light > best) {
        best = light;
        order = i / lamps.length;
      }
    });
    return [Math.min(1, sum), order];
  };

  const mesh = async (g: Grid, tier = -1): Promise<VoxelGeometry> => {
    const out = new Writer();
    const visit = (x: number, y: number, z: number, id: number): void => {
      const material = materialOf(id);
      const seen = FACES.map(([nx, ny, nz]) => {
        const other = g.get(x + nx, y + ny, z + nz);
        return !(isOpaque(other) || (other !== 0 && materialOf(other) === material));
      });
      if (!seen.includes(true)) return;
      const [r1, r2] = [hash3(x, y, z, 1), hash3(x, y, z, 2)];
      const jitter = id >= FIRST_PLAIN ? 1 : 0.91 + r2 * 0.18;
      const colors = [0, 1, 2, 3].map((season) => jittered(toneOf(id, season, r1), jitter, 1)) as unknown as Seasons<Rgba>;
      const role = (material === 'water' ? ROLE.water : material === 'fall' ? ROLE.fall : ROLE.still) + r1 * 0.99;
      const at = [x + 0.5, y + (material === 'water' ? 0.35 : 0.5), z + 0.5];
      const size = [1, material === 'water' ? 0.7 : 1, 1];
      FACES.forEach((n, face) => {
        // Il ventre dell'isola non si vede mai: la camera guarda sempre dall'alto.
        if (!seen[face] || (face === 3 && y < 0)) return;
        const shade = cornersOf(face).map((c) => {
          // Ombra d'angolo classica dei mondi a cubi: due lati e uno spigolo per ogni vertice.
          const t = c.map((value, axis) => (n[axis] !== 0 ? 0 : value)) as [number, number, number];
          const axes = [0, 1, 2].filter((axis) => n[axis] === 0);
          const side = (keep: number[]): boolean => {
            const o = [0, 1, 2].map((axis) => (n[axis] !== 0 ? n[axis]! : keep.includes(axis) ? t[axis]! : 0));
            return isOpaque(g.get(x + o[0]!, y + o[1]!, z + o[2]!));
          };
          const [s1, s2, corner] = [side([axes[0]!]), side([axes[1]!]), side(axes)];
          const open = s1 && s2 ? 0 : 3 - Number(s1) - Number(s2) - Number(corner);
          return [0.52, 0.7, 0.86, 1][open]!;
        });
        const isLamp = material === 'glow';
        const isWindow = id === K.grata && y < (FLOORS[tier]! + TIERS[Math.max(0, tier)]!.height - 1);
        const [light, order] = isLamp ? [1, lampOrder(lamps, x, y, z)] : lampAt(x + 0.5 + n[0] * 0.6, y + 0.5 + n[1] * 0.6, z + 0.5 + n[2] * 0.6, n);
        out.face(at, size, face, role, colors, shade, [light, isWindow ? 0.1 + tier * 0.16 : order, isLamp ? 1 : isWindow ? 0.34 : 0]);
      });
      if (material !== 'solid' || !seen[2] || kindOf(id)?.isBare || id >= FIRST_PLAIN) return;
      cap(out, x, y, z, tier < 0);
    };
    for (let layer = 0; layer < g.sy; layer++) {
      g.layer(layer, visit);
      await breathe();
    }
    return out.finish();
  };

  /** Ciò che la stagione posa su un cubo scoperto: neve, un petalo, una foglia. */
  const cap = (out: Writer, x: number, y: number, z: number, isGround: boolean): void => {
    // Per la neve conta solo il cubo subito sopra, come nell'originale: così imbianca ogni tetto della pagoda.
    if (!isEmptyAnywhere(x, y + 1, z)) return;
    // Petali e foglie cadono dove sopra c'è cielo.
    let isOpen = true;
    for (let up = 2; up < 46 && isOpen; up++) isOpen = !isSolidAnywhere(x, y + up, z);
    const near = Math.min(...CHERRIES.map((tree) => Math.hypot(x - tree.x, z - tree.z) / (tree.size * 11)));
    const chance = isGround ? Math.max(0.035, 0.34 * (1 - near)) : 0.05;
    const [r1, r2, r3] = [hash3(x, y, z, 21), hash3(x, y, z, 22), hash3(x, y, z, 23)];
    const petal = isOpen && r1 < chance ? 0.42 + r2 * 0.12 : 0;
    const leaf = isOpen && r1 > 1 - chance * 1.2 ? 0.5 + r2 * 0.14 : 0;
    // Come nell'originale, sette cubi su cento restano scoperti.
    const snow = (hash3(x, y, z, 1) * 13.7) % 1 > 0.07 ? 1 : 0;
    if (!petal && !leaf && !snow) return;
    const pick = (tones: readonly string[]): string => tones[Math.floor(r3 * tones.length)]!;
    const colors: Seasons<Rgba> = [jittered(pick(PETALS), 1, petal), jittered(pick(PETALS), 1, 0), jittered(pick(LEAVES), 1, leaf), jittered(pick(SNOW), 1, snow)];
    const [light, order] = lampAt(x + 0.5, y + 1.3, z + 0.5, FACES[2]);
    FACES.forEach((_, face) => {
      if (face !== 3) out.face([x + 0.5, y + 1.5, z + 0.5], [1, 1, 1], face, ROLE.cap + r2 * 0.99, colors, [1, 1, 1, 1], [light, order, 0]);
    });
  };

  const pieces = new Map<string, VoxelGeometry>([
    ['carpe', carps()],
    ['gocce', drops(spill)],
    ['sole', star(true)],
    ['luna', star(false)],
  ]);
  pieces.set('isola', await mesh(island));
  pieces.set('ciliegi', await mesh(cherries));
  for (const [i, g] of tiers.entries()) pieces.set(`piano-${i + 1}`, await mesh(g, i));
  pieces.set('guglia', await mesh(tip));
  return pieces;
}

function lampOrder(lamps: readonly Lamp[], x: number, y: number, z: number): number {
  let best = 0;
  let distance = Infinity;
  lamps.forEach((lamp, i) => {
    const d = Math.hypot(lamp.x - x - 0.5, lamp.y - y - 0.5, lamp.z - z - 0.5);
    if (d < distance) [distance, best] = [d, i / lamps.length];
  });
  return best;
}

const everySeason = (hex: string): Seasons<Rgba> => {
  const color = jittered(hex, 1, 1);
  return [color, color, color, color];
};

/** Le carpe di stoffa sul loro palo: una nera, una rossa, una blu, sotto al nastro a cinque colori. */
function carps(): VoxelGeometry {
  const out = new Writer();
  const cube = (x: number, y: number, z: number, hex: string, s: number): void => {
    for (let face = 0; face < 6; face++) out.face([x, y, z], [s, s, s], face, ROLE.cloth + 0.5, everySeason(hex), [1, 1, 1, 1], [0, 0, 0]);
  };
  const [x0, z0] = [POLE.x + 1.4, POLE.z + 0.5];
  for (let i = 0; i < 11; i++) ['2f5fc4', 'd83a2e', 'f4f1ea', 'f0c03a', '2f9a5a'].forEach((hex, r) => cube(x0 + i * 0.86, POLE.top - 1 - r * 0.8, z0, hex, 0.84));
  const fish = [
    { y: POLE.top - 8, n: 12, s: 1, main: '1c2030', light: '38425e', back: '11141e', belly: 'e9e3d5', ring: 'd8b24a' },
    { y: POLE.top - 12, n: 10, s: 0.9, main: 'd42e28', light: 'ee5a3c', back: 'a81f1e', belly: 'f7e8d8', ring: 'f0c04a' },
    { y: POLE.top - 15.6, n: 8, s: 0.8, main: '2961c8', light: '4a86e2', back: '1d4a9e', belly: 'eef2f8', ring: 'e8b83a' },
  ];
  for (const { y, n, s, main, light, back, belly, ring } of fish)
    for (let i = 0; i < n; i++)
      for (let r = -1; r <= 1; r++)
        for (let c = -1; c <= 1; c++) {
          if (r === 0 && c === 0) continue;
          const isTail = i >= n - 2;
          if (isTail && c !== 0) continue;
          const hex = i === 0 ? ring : isTail ? main : i === 2 && r === 0 ? 'ffffff' : r === 1 ? back : r === -1 ? belly : i % 2 ? light : main;
          cube(x0 + i * 0.86 * s, y + r * s * (isTail ? 1.35 : 1), z0 + c * s, hex, s * 0.98);
        }
  return out.finish();
}

/** Le gocce del ruscello che salta nel vuoto e lo spruzzo ai piedi della cascata: cadono in tondo nello shader. */
function drops([sx, sy, sz]: [number, number, number]): VoxelGeometry {
  const out = new Writer();
  const tones = ['ffffff', 'e8f7fd', 'cdeefa', 'b8e6f6'];
  for (let i = 0; i < 90; i++) {
    const r = hash3(i, 0, 0, 70);
    const s = 0.55 + hash3(i, 1, 0, 70) * 0.6;
    const at = [sx + (hash3(i, 2, 0, 70) - 0.5) * 2.6, sy, sz + (hash3(i, 3, 0, 70) - 0.5) * 1.6];
    for (let face = 0; face < 6; face++) out.face(at, [s, s * 1.5, s], face, ROLE.drop + r * 0.99, everySeason(tones[i % 4]!), [1, 1, 1, 1], [0, 0, 0]);
  }
  return out.finish();
}

/** Il sole o la luna: una sfera di cubi grandi, centrata nell'origine. */
function star(isSun: boolean): VoxelGeometry {
  const out = new Writer();
  const tones = isSun ? ['ffd25a', 'ffc23c', 'ffdf80'] : ['eef2ff', 'd3dcf2', 'bcc8e6'];
  const inside = (x: number, y: number, z: number): boolean => Math.hypot(x, y, z) < 2.6;
  for (let x = -2; x <= 2; x++)
    for (let y = -2; y <= 2; y++)
      for (let z = -2; z <= 2; z++)
        FACES.forEach(([nx, ny, nz], face) => {
          if (!inside(x, y, z) || inside(x + nx, y + ny, z + nz)) return;
          const s = 1.5;
          const hex = tones[Math.floor(hash3(x, y, z, 80) * tones.length)]!;
          out.face([x * s, y * s + MIDDLE, z * s], [s, s, s], face, ROLE.star + (isSun ? 0.2 : 0.8), everySeason(hex), [1, 1, 1, 1], [0, 0, 0]);
        });
  return out.finish();
}

/** Una gru in volo, con il muso verso +Z e le misure dell'originale. Le ali si muovono nello shader. */
export function buildCrane(phase: number): VoxelGeometry {
  const out = new Writer();
  const slab = (size: readonly [number, number, number], x: number, y: number, z: number, hex: string, span = 0): void => {
    for (let face = 0; face < 6; face++) out.face([x, y + MIDDLE, z], size, face, ROLE.wing + phase, everySeason(hex), [1, 1, 1, 1], [0, span, 0]);
  };
  slab([1.1, 0.95, 2.6], 0, 0, 0, 'f5f4ef');
  slab([0.46, 0.46, 1], 0, 0.35, 1.7, 'f5f4ef');
  slab([0.4, 0.4, 0.9], 0, 0.5, 2.55, '1c1b1e');
  slab([0.5, 0.48, 0.7], 0, 0.62, 3.25, 'f5f4ef');
  slab([0.32, 0.12, 0.36], 0, 0.91, 3.2, 'd4282a');
  slab([0.16, 0.16, 0.85], 0, 0.56, 3.95, 'c8b57e');
  slab([0.95, 0.45, 0.9], 0, 0.12, -1.6, '1c1b1e');
  for (const x of [-0.22, 0.22]) slab([0.12, 0.12, 1.9], x, -0.32, -2.3, '3b3a3c');
  for (const side of [-1, 1])
    for (let i = 0; i < 5; i++) slab([1, 0.16, 1.5 - i * 0.12], side * (1.05 + i), 0.25, 0.1 - i * 0.06, i > 2 ? '1c1b1e' : 'f5f4ef', (i + 1) / 5);
  return out.finish();
}

/** Un isolotto satellite con le stesse regole di quella grande: stessa pietra, stesse radici, una pianta sola. */
export function buildIslet(seed: number, radius: number, plant: 'ciliegio' | 'pino' | 'santuario'): VoxelGeometry {
  const g = new Grid(-18, -26, -18, 36, 60, 36);
  for (let z = -15; z <= 15; z++)
    for (let x = -15; x <= 15; x++) {
      const a = Math.atan2(z, x);
      const d = Math.hypot(x, z) / radius + (fbm2(Math.cos(a) * 1.6 + seed, Math.sin(a) * 1.6, 2, seed) - 0.5) * 0.32;
      if (d > 1) continue;
      const h = d < 0.5 ? 1 : 0;
      const bottom = Math.max(-22, Math.round(h - 2 - (1 - d) ** 0.85 * radius * 1.8 * (0.75 + 0.5 * fbm2(x * 0.15 + seed, z * 0.15, 2, seed + 3))));
      for (let y = bottom; y <= h; y++) g.set(x, y, z, y === h ? K.erba : h - y <= 1 ? K.terriccio : LAYERS[((Math.floor((y + seed) / 3) % 5) + 5) % 5]!);
      if (d > 0.55 && hash3(x, 1, z, seed) < 0.3) for (let i = 1; i <= 2 + hash3(x, 2, z, seed) * 7; i++) g.fill(x, bottom - i, z, hash3(x, 3, z, seed) < 0.25 ? K.tronco : K.rampicante);
    }
  if (plant === 'ciliegio') cherryTree(g, 0, 2, 0, 0.95, 1101, 0.5, 0.3);
  else if (plant === 'pino') pineTree(g, 0, 2, 0, 1, 2202);
  else {
    g.box(-2, 2, -5, 2, 2, -1, K.pietraChiara);
    g.box(-1, 3, -4, 1, 4, -2, K.legnoScuro);
    g.box(-2, 5, -5, 2, 5, -1, K.ardesia);
    g.box(-1, 6, -4, 1, 6, -2, K.ardesiaOmbra);
    for (const x of [-2, 2]) g.box(x, 1, 4, x, 5, 4, K.laccaRossa);
    g.box(-3, 4, 4, 3, 4, 4, K.laccaRossa);
    g.box(-4, 6, 4, 4, 6, 4, K.neroLacca);
  }
  boulder(g, 4, 3, 1.1);
  bush(g, -4, 2, 1.3);
  const out = new Writer();
  g.each((x, y, z, id) => {
    const [r1, r2] = [hash3(x, y, z, 1), hash3(x, y, z, 2)];
    const hasSky = g.get(x, y + 1, z) === 0;
    // Qui la neve è un colore, come nell'originale: da lontano basta.
    const colors = [0, 1, 2, 3].map((s) => jittered(s === 3 && hasSky && !kindOf(id)?.isBare ? SNOW[Math.floor(r1 * SNOW.length)]! : toneOf(id, s, r1), 0.91 + r2 * 0.18, 1)) as unknown as Seasons<Rgba>;
    FACES.forEach(([nx, ny, nz], face) => {
      if (!isOpaque(g.get(x + nx, y + ny, z + nz))) out.face([x + 0.5, y + 0.5 + MIDDLE, z + 0.5], [1, 1, 1], face, r1 * 0.99, colors, [1, 1, 1, 1], [0, 0, 0]);
    });
  });
  return out.finish();
}

