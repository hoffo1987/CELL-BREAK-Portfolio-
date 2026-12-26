import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { extrude, tube } from '../../engine/artifacts/kit';
import { Bench, BRASS, FELT, type Finish, INK, OAK, RUBBER, STEEL, VELVET, WALNUT } from './workshop';

/**
 * La poltrona della sala, sulle misure di quella del gioco (`Chair()` in `VoxAuditorium.cpp`). Il modello alleggerito si accartocciava:
 * qui le file si guardano sempre da dietro e da vicino, quindi guscio, imbottitura e bordino sono costruiti da capo, puliti.
 * Metri, origine a terra, faccia verso +z.
 */

type Point = readonly [x: number, y: number];
type Size = readonly [w: number, h: number, d: number];

/** Dove fa perno lo schienale, e quanto è già inclinato. */
export const HINGE = { y: 0.36, z: -0.13 };
const LEAN = 0.23;
/** Il numero del posto sta in un vetrino sul retro. */
export const PLATE = { w: 0.15, h: 0.066 };

const PIPING: Finish = { tint: [0.46, 0.15, 0.045], roughness: 0.8 };
const CREASE = 0.6;

const rounded = (w: number, h: number, r: number, steps: number): Point[] =>
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([sx, sy], quarter) =>
    Array.from({ length: steps + 1 }, (_, i): Point => {
      const a = ((quarter + i / steps) * Math.PI) / 2;
      return [sx! * (w / 2 - r) + Math.cos(a) * r, sy! * (h / 2 - r) + Math.sin(a) * r];
    }),
  );

/** Una lastra sagomata: lo smusso prende la luce, le facce restano piane. `isSeen` butta quelle che finiscono contro un altro pezzo. */
function slab(
  outline: readonly Point[],
  depth: number,
  bevel: number,
  { hole, isSeen }: { hole?: readonly Point[]; isSeen?: (facing: number) => boolean } = {},
): THREE.BufferGeometry {
  const raw = extrude(outline, depth, bevel, hole ? [hole] : []);
  const creased = toCreasedNormals(raw, CREASE);
  raw.dispose();
  if (!isSeen) return creased;
  const facing = creased.getAttribute('normal');
  const kept = Array.from({ length: facing.count / 3 }, (_, i) => i * 3).filter((i) => isSeen(facing.getZ(i)));
  creased.setIndex(kept.flatMap((i) => [i, i + 1, i + 2]));
  return creased;
}

/** Un cuscino: scatola dagli spigoli tondi, poi `press` la modella. Le normali restano lisce, da imbottitura. */
function pad([w, h, d]: Size, radius: number, [nx, ny, nz]: Size, press?: (p: THREE.Vector3) => void): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(w, h, d, nx, ny, nz);
  const position = geometry.getAttribute('position');
  const core = new THREE.Vector3(w / 2 - radius, h / 2 - radius, d / 2 - radius);
  const low = core.clone().negate();
  const p = new THREE.Vector3();
  const near = new THREE.Vector3();
  /** Le prime e le ultime file di vertici stanno dove comincia la curva: così basta poco per farla tonda. */
  const spread = (value: number, size: number, count: number): number => {
    const i = Math.round((value / size + 0.5) * count);
    if (count < 3 || i === 0 || i === count) return value;
    return -size / 2 + radius + ((i - 1) / (count - 2)) * (size - radius * 2);
  };
  for (let i = 0; i < position.count; i++) {
    p.set(spread(position.getX(i), w, nx), spread(position.getY(i), h, ny), spread(position.getZ(i), d, nz));
    near.copy(p).clamp(low, core);
    p.sub(near);
    if (p.lengthSq() > 1e-9) p.setLength(radius);
    p.add(near);
    press?.(p);
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.deleteAttribute('uv');
  geometry.deleteAttribute('normal');
  const smooth = mergeVertices(geometry, 1e-5);
  geometry.dispose();
  smooth.computeVertexNormals();
  return smooth;
}

/** Quanto si alza al centro il bordo in cima allo schienale. */
const arch = (x: number): number => 0.024 * (1 - (x / 0.29) ** 2);

/** Lo schienale, in piedi sul perno: guscio di noce, feltro, imbottitura con le alette. */
function back(isNear: boolean): Bench {
  const bench = new Bench();
  const corner = isNear ? 4 : 2;
  bench.add(slab(rounded(0.476, 0.7, 0.07, corner), 0.05, 0.012, { isSeen: (z) => z < 0.9 }), WALNUT, { at: [0, 0.36, -0.055] });
  bench.add(slab(rounded(0.42, 0.63, 0.045, corner), 0.004, 0, { isSeen: (z) => z < -0.9 }), FELT, { at: [0, 0.355, -0.0815] });
  bench.add(slab(rounded(0.396, 0.606, 0.036, corner), 0.01, 0.004, { isSeen: (z) => z < -0.1 }), OAK, { at: [0, 0.355, -0.0835] });
  // Le feritoie in basso: da lì respira l'imbottitura.
  const behind = [0, Math.PI, 0] as const;
  bench.add(new THREE.PlaneGeometry(0.285, 0.112), INK, { at: [0, 0.19, -0.0895], turn: behind });
  for (let i = 0; i < (isNear ? 4 : 2); i++) {
    const y = isNear ? 0.149 + i * 0.0273 : 0.168 + i * 0.044;
    bench.add(new THREE.PlaneGeometry(0.285, 0.012), WALNUT, { at: [0, y, -0.0925], turn: [0.6, Math.PI, 0] });
  }
  if (isNear) bench.add(slab(rounded(0.176, 0.092, 0.016, 3), 0.014, 0.003, { hole: rounded(PLATE.w, PLATE.h, 0.008, 2) }), STEEL, { at: [0, 0.38, -0.092] });
  else bench.add(new THREE.BoxGeometry(0.182, 0.098, 0.01), STEEL, { at: [0, 0.38, -0.0905] });

  const top: Point[] = [0.27, 0.2, 0.1, 0, -0.1, -0.2, -0.27].map((x) => [x, 0.745 + arch(x)]);
  const felt: Point[] = [[-0.27, 0.02], [0.27, 0.02], [0.272, 0.69], ...(isNear ? top : top.filter((_, i) => i % 3 === 0)), [-0.272, 0.69]];
  bench.add(slab(felt, 0.075, 0.012), FELT, { at: [0, 0, 0.012] });

  // Alette ai lati e una conca in mezzo, dove si appoggia la testa.
  const wings = (p: THREE.Vector3): void => {
    if (p.y > 0) p.y += arch(p.x);
    if (p.z > 0) p.z += 0.045 * (Math.abs(p.x) / 0.285) ** 3 - 0.012;
  };
  bench.add(pad([0.57, 0.31, 0.125], 0.044, isNear ? [8, 5, 4] : [6, 3, 3], wings), VELVET, { at: [0, 0.632, 0.096] });
  bench.add(pad([0.5, 0.42, 0.08], 0.032, isNear ? [4, 3, 3] : [3, 1, 1]), VELVET, { at: [0, 0.3, 0.083] });
  // Il bordino cucito tra velluto e feltro: contro luce è lui che disegna la fila.
  const half = [[0.287, 0.5], [0.288, 0.7], [0.279, 0.755], [0.254, 0.784], [0.14, 0.799]] as const;
  const edge = [...half, [0, 0.806] as const, ...half.toReversed().map(([x, y]) => [-x, y] as const)];
  bench.add(tube(edge.map(([x, y]) => [x, y, 0.049]), isNear ? 0.0062 : 0.0075, isNear ? 30 : 14, isNear ? 5 : 3), PIPING);
  return bench;
}

/** Quello che resta fermo: fianchi, braccioli, telaio. */
function frame(isNear: boolean): Bench {
  const bench = new Bench();
  const flank: Point[] = [[-0.24, 0.595], [0.17, 0.595], [0.06, 0.175], [-0.15, 0.175]];
  const rest: Point[] = [[-0.24, 0.6], [0.26, 0.6], [0.268, 0.638], [-0.24, 0.638]];
  const across = [0, -Math.PI / 2, 0] as const;
  for (const side of [-1, 1]) {
    bench.add(slab(flank, 0.066, 0.01), WALNUT, { at: [side * 0.324, 0, 0], turn: across });
    bench.add(slab(rest, 0.084, 0.007), FELT, { at: [side * 0.324, 0, 0], turn: across });
    bench.add(pad([0.082, 0.05, 0.41], 0.02, isNear ? [3, 3, 5] : [3, 1, 1]), VELVET, { at: [side * 0.324, 0.666, -0.04] });
    bench.add(new THREE.BoxGeometry(0.085, 0.31, 0.11), RUBBER, { at: [side * 0.15, 0.19, -0.03], turn: [0.04, 0, 0] });
    if (!isNear) continue;
    // Portabicchieri.
    bench.add(new THREE.TorusGeometry(0.032, 0.006, 5, 16), BRASS, { at: [side * 0.324, 0.646, 0.215], turn: [Math.PI / 2, 0, 0] });
  }
  bench.add(new THREE.BoxGeometry(0.62, 0.055, 0.05), RUBBER, { at: [0, 0.247, -0.02] });
  bench.add(slab(rounded(0.51, 0.47, 0.05, 1), 0.045, 0, { isSeen: (z) => z < 0.9 }), INK, { at: [0, 0.026, -0.03], turn: [Math.PI / 2, 0, 0] });
  return bench;
}

/** La seduta: è lei che scende quando ci si siede. */
function seat(isNear: boolean): Bench {
  const belly = (p: THREE.Vector3): void => {
    if (p.y > 0) p.y += 0.014 * (1 - (p.x / 0.25) ** 2) * (1 - (p.z / 0.23) ** 2);
  };
  return new Bench()
    .add(new THREE.BoxGeometry(0.45, 0.045, 0.39), WALNUT, { at: [0, 0.34, 0.1] })
    .add(pad([0.5, 0.13, 0.46], 0.045, isNear ? [6, 3, 6] : [3, 1, 3], belly), VELVET, { at: [0, 0.42, 0.12] });
}

/**
 * Una poltrona intera in una geometria sola. `aGive` dice alla luce e al movimento che parte è: quanto segue lo schienale, quanto la seduta,
 * e le coordinate del vetrino col numero (negative altrove).
 */
export function buildChair(isNear: boolean): THREE.BufferGeometry {
  const give = (geometry: THREE.BufferGeometry, leans: number, sinks: number, plate?: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferGeometry => {
    const { count } = geometry.getAttribute('position');
    const values = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) values.set([leans, sinks, plate ? plate.getX(i) : -1, plate ? plate.getY(i) : -1], i * 4);
    geometry.setAttribute('aGive', new THREE.BufferAttribute(values, 4));
    return geometry;
  };
  const lean = new THREE.Matrix4().makeRotationX(-LEAN).setPosition(0, HINGE.y, HINGE.z);
  const glass = new THREE.PlaneGeometry(PLATE.w, PLATE.h).rotateY(Math.PI).translate(0, 0.38, isNear ? -0.0895 : -0.0962).toNonIndexed();
  const corners = glass.getAttribute('uv').clone();
  const number = new Bench().add(glass, INK).build();
  const pieces = [
    give(back(isNear).build(), 1, 0).applyMatrix4(lean),
    give(number, 1, 0, corners).applyMatrix4(lean),
    give(seat(isNear).build(), 0, 1),
    give(frame(isNear).build(), 0, 0),
  ];
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  // I vertici in comune si calcolano una volta sola: con centoventi poltrone conta.
  const chair = mergeVertices(merged, 1e-5);
  merged.dispose();
  return chair;
}
