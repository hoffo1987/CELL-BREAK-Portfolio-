import * as THREE from 'three/webgpu';
import { cylinder, extrude, softLathe, torus, tube } from '../../engine/artifacts/kit';
import { cellCenter } from './borgo';
import { Bench, box, mulberry, type Place } from './materia';
import { BRIDGE, CART, CRYPT, FIRE, GARDEN, LAMPS, outOf, type Plot, POND, STREAM, within } from './pianta';

/** Ciò che il mondo aggiunge al borgo: ingresso della cripta, ponticello, orto, carro, lampioni, falò, sassi dello stagno. Un pezzo solo. */

const PALE = '#9BA1A6';
const STONE = '#7E858C';
const MOSS = '#55704E';
const WOOD = '#6E4B2D';
const PLANK = '#8A6038';
const IRON = '#3B4048';
const BRASS = '#C49A57';
const STRAW = '#C9A453';
const SOIL = '#4A3423';

const on = ({ x, z, turn }: Plot): { at: [number, number, number]; rot: [number, number, number] } => ({ at: [x, 0, z], rot: [0, turn, 0] });

/** Quota del ponte in un punto: chi ci cammina sale e scende con lui. Ai due capi si parte da terra, se no sarebbe uno scatto. */
export function bridgeHeight(x: number, z: number): number {
  const [across, along] = within(BRIDGE, x, z);
  return Math.abs(across) > 1.1 || Math.abs(along) > 1 ? 0 : (1 - along * along) * BRIDGE.rise + 0.012 * Math.min(1, (1 - Math.abs(along)) / 0.3);
}

/** Un tavolino in ogni casa di legno, in un angolo che il modello lascia libero: tetto rosso, paglia a sinistra, paglia a destra. */
const TABLE_CELLS = [14 + 19 * 28, 22 + 19 * 28, 8 + 10 * 28];
/** Dove arde la candela di ogni tavolino. Il primo è quello che la scheda va a vedere. */
export const CANDLES = TABLE_CELLS.map((cell) => {
  const { x, z } = cellCenter(cell);
  return [x, 0.108, z] as const;
});

/** Le celle in cui non si cammina più. */
export function coveredCells(): Set<number> {
  const covered = new Set<number>(TABLE_CELLS);
  const isIn = (plot: Plot, x: number, z: number, margin: number): boolean => within(plot, x, z).every((t, i) => Math.abs(t) * plot.half[i]! < plot.half[i]! + margin);
  for (let cell = 0; cell < 28 * 28; cell++) {
    const { x, z } = cellCenter(cell);
    const isInStream = STREAM.some((spot, i) => i > 0 && distance(STREAM[i - 1]!, spot, x, z) < 0.075);
    const isWet = Math.hypot(...within(POND, x, z)) < 1.12 || (isInStream && !isIn(BRIDGE, x, z, 0));
    if (isWet || isIn(CRYPT, x, z, 0.02) || isIn(GARDEN, x, z, 0.02) || isIn(CART, x, z, 0) || Math.hypot(x - FIRE.x, z - FIRE.z) < 0.07) covered.add(cell);
  }
  return covered;
}

function distance(a: readonly [number, number], b: readonly [number, number], x: number, z: number): number {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

export function buildVillage(): THREE.BufferGeometry {
  const bench = new Bench();
  const random = mulberry(3102);
  const blue = new THREE.Color();
  const pale = new THREE.Color('#5CA2FF');
  const spread = (size: number): number => (random() - 0.5) * size;
  const rock = (x: number, z: number, size: number, color: string): void => {
    bench.add(new THREE.DodecahedronGeometry(size, 0), color, { at: [x, size * 0.25, z], rot: [random() * 3, random() * 3, 0], scale: [1.1, 0.7, 1] });
  };

  // ---------------------------------------------------------------- cripta: portale chiaro, architrave e soglia azzurri
  bench.at(on(CRYPT));
  bench.add(box(0.42, 0.03, 0.34, 0.008), STONE, { at: [0, 0.012, 0.01] });
  for (const side of [-1, 1]) {
    bench.add(box(0.075, 0.2, 0.24, 0.008), STONE, { at: [side * 0.145, 0.125, -0.015] });
    bench.add(cylinder(0.021, 0.024, 0.17, 10, 0.003), PALE, { at: [side * 0.128, 0.11, 0.135] });
    bench.add(box(0.06, 0.025, 0.06, 0.005), PALE, { at: [side * 0.128, 0.037, 0.135] });
    bench.add(box(0.062, 0.024, 0.062, 0.005), PALE, { at: [side * 0.128, 0.205, 0.135] });
    // Un braciere per parte.
    bench.add(softLathe([[0.012, 0], [0.008, 0.05], [0.026, 0.075], [0.022, 0.08]], 9), IRON, { at: [side * 0.225, 0.004, 0.15] });
    bench.add(new THREE.SphereGeometry(0.018, 7, 4), '#FF8A3A', { at: [side * 0.225, 0.077, 0.15], scale: [1, 0.5, 1], kind: 'acceso' });
  }
  bench.add(box(0.24, 0.2, 0.02, 0), '#0B1220', { at: [0, 0.12, -0.1] });
  // La luce sta in fondo e sale dalla scala: più chiara in basso.
  for (let i = 0; i < 12; i++) {
    const shine = blue.setRGB(0.012, 0.06, 0.3).lerp(pale, (1 - i / 11) ** 2.2 * 0.7).getHexString();
    bench.add(new THREE.PlaneGeometry(0.2, 0.0145), `#${shine}`, { at: [0, 0.03 + i * 0.0145, -0.085], kind: 'acceso' });
  }
  for (let i = 0; i < 3; i++) bench.add(box(0.17, 0.02, 0.05, 0.003), i ? '#3F4A5C' : PALE, { at: [0, 0.022 - i * 0.012, 0.1 - i * 0.055] });
  bench.add(box(0.34, 0.052, 0.09, 0.008), PALE, { at: [0, 0.242, 0.115] });
  // Le rune dell'architrave: quella di mezzo è un rombo.
  bench.add(box(0.026, 0.026, 0.006, 0.001), '#5CA0FF', { at: [0, 0.242, 0.162], rot: [0, 0, Math.PI / 4], kind: 'acceso' });
  for (const x of [-0.1, -0.05, 0.05, 0.1]) bench.add(box(0.02, 0.012, 0.006, 0.001), '#5CA0FF', { at: [x, 0.242, 0.162], kind: 'acceso' });
  bench.add(box(0.4, 0.03, 0.32, 0.007), STONE, { at: [0, 0.283, -0.005] });
  bench.add(box(0.29, 0.026, 0.22, 0.007), PALE, { at: [-0.01, 0.31, -0.015] });
  for (const [x, y, z, s] of [[-0.15, 0.3, 0.09, 0.06], [0.12, 0.3, -0.1, 0.09], [-0.05, 0.325, 0, 0.05]] as const) {
    bench.add(box(s, 0.012, s * 0.8, 0.004), MOSS, { at: [x, y, z], rot: [0, random() * 3, 0] });
  }
  bench.add(tube([[0.19, 0.29, 0.12], [0.205, 0.22, 0.14], [0.19, 0.14, 0.13], [0.21, 0.05, 0.14]], 0.006, 12, 5), '#3E5B3A');
  for (let i = 0; i < 9; i++) {
    const leaf = new THREE.OctahedronGeometry(0.012 + random() * 0.006, 0);
    bench.add(leaf, '#4F7547', { at: [0.2 + spread(0.03), 0.06 + i * 0.026, 0.138 + spread(0.03)], scale: [1, 0.5, 1] });
  }

  // ---------------------------------------------------------------- ponticello ad arco
  bench.at(on(BRIDGE));
  const [halfWide, halfLong] = BRIDGE.half;
  const deck = (t: number): number => (1 - t * t) * BRIDGE.rise + 0.008;
  for (let i = 0; i < 11; i++) {
    const t = ((i + 0.5) / 11) * 2 - 1;
    const plank = box(halfWide * 2 + spread(0.008), 0.011, (halfLong * 2) / 11 - 0.003, 0.002);
    bench.add(plank, i % 3 ? PLANK : WOOD, { at: [0, deck(t), t * halfLong], rot: [(2 * t * BRIDGE.rise) / halfLong, spread(0.03), 0], kind: 'legno' });
  }
  for (const side of [-1, 1]) {
    const x = side * (halfWide - 0.006);
    for (const t of [-0.94, -0.32, 0.32, 0.94]) bench.add(box(0.014, 0.085, 0.014, 0.002), WOOD, { at: [x, deck(t) + 0.036, t * halfLong], kind: 'legno' });
    // Il corrimano segue le assi; la trave sotto parte da terra.
    const bent = (height: (t: number) => number): [number, number, number][] => [-1, -0.4, 0.4, 1].map((t) => [x, height(t), t * halfLong]);
    bench.add(tube(bent((t) => deck(t) + 0.07), 0.0065, 14, 6), PLANK, { kind: 'legno' });
    bench.add(tube(bent((t) => (Math.abs(t) === 1 ? 0.002 : deck(t) - 0.014)), 0.009, 14, 6), WOOD, { kind: 'legno' });
  }

  // ---------------------------------------------------------------- orto con lo spaventapasseri
  bench.at(on(GARDEN));
  const [gw, gd] = GARDEN.half;
  bench.add(box(gw * 2, 0.012, gd * 2, 0.004), SOIL, { at: [0, 0.004, 0] });
  for (let row = 0; row < 4; row++) {
    const z = -gd + ((row + 0.5) / 4) * gd * 2;
    bench.add(box(gw * 1.86, 0.02, 0.034, 0.008), '#5A4029', { at: [0, 0.013, z] });
    for (let i = 0; i < 6; i++) {
      const x = -gw * 0.8 + (i / 5) * gw * 1.6;
      if (row % 2 === 0) {
        bench.add(new THREE.IcosahedronGeometry(0.017, 0), i % 2 ? '#6E9A52' : '#7FAA5C', { at: [x, 0.031, z], scale: [1.1, 0.72, 1.1], rot: [0, i, 0] });
        bench.add(new THREE.IcosahedronGeometry(0.01, 0), '#A9C877', { at: [x, 0.04, z] });
      } else if (i % 2 === 0) {
        bench.add(new THREE.SphereGeometry(0.021, 8, 5), '#D9782B', { at: [x + spread(0.02), 0.032, z], scale: [1.1, 0.78, 1.1] });
        bench.add(cylinder(0.003, 0.004, 0.014, 5, 0), '#5E6B34', { at: [x, 0.05, z] });
      }
    }
  }
  for (const [x, z, long, turn] of [[0, -gd - 0.008, gw * 2, 0], [-gw - 0.008, 0, gd * 2, Math.PI / 2], [gw + 0.008, 0, gd * 2, Math.PI / 2]] as const) {
    for (const y of [0.03, 0.055]) bench.add(box(long, 0.008, 0.006, 0.001), PLANK, { at: [x, y, z], rot: [0, turn, spread(0.02)], kind: 'legno' });
    for (let i = 0; i <= 4; i++) {
      const s = (i / 4 - 0.5) * long;
      bench.add(box(0.011, 0.075, 0.011, 0.002), WOOD, { at: [x + (turn ? 0 : s), 0.036, z + (turn ? s : 0)], rot: [spread(0.1), 0, spread(0.1)], kind: 'legno' });
    }
  }
  bench.add(box(0.01, 0.2, 0.01, 0.001), WOOD, { at: [0.03, 0.1, -0.02], kind: 'legno' });
  bench.add(box(0.13, 0.009, 0.009, 0.001), WOOD, { at: [0.03, 0.135, -0.02], rot: [0, 0, 0.09], kind: 'legno' });
  bench.add(new THREE.CylinderGeometry(0.02, 0.036, 0.07, 6), '#7A3B34', { at: [0.03, 0.115, -0.02] });
  bench.add(new THREE.SphereGeometry(0.018, 8, 6), '#D9C48E', { at: [0.03, 0.172, -0.02] });
  bench.add(new THREE.ConeGeometry(0.034, 0.034, 9), STRAW, { at: [0.03, 0.197, -0.02], rot: [0.1, 0, 0.12] });

  // ---------------------------------------------------------------- carro del fieno
  bench.at(on(CART));
  bench.add(box(0.12, 0.012, 0.2, 0.002), PLANK, { at: [0, 0.066, 0], kind: 'legno' });
  for (const side of [-1, 1]) {
    for (const y of [0.084, 0.104]) bench.add(box(0.007, 0.013, 0.2, 0.001), WOOD, { at: [side * 0.063, y, 0], rot: [0, 0, side * -0.2], kind: 'legno' });
    bench.add(torus(0.05, 0.0065, Math.PI * 2, 18), WOOD, { at: [side * 0.075, 0.054, 0.015], rot: [0, Math.PI / 2, 0], kind: 'legno' });
    bench.add(cylinder(0.011, 0.011, 0.016, 8, 0), IRON, { at: [side * 0.075, 0.054, 0.015], rot: [0, 0, Math.PI / 2] });
    for (let i = 0; i < 4; i++) bench.add(box(0.005, 0.098, 0.007, 0), PLANK, { at: [side * 0.075, 0.054, 0.015], rot: [(i / 4) * Math.PI, 0, 0] });
    bench.add(box(0.01, 0.01, 0.17, 0.001), WOOD, { at: [side * 0.038, 0.04, 0.17], rot: [0.38, 0, 0], kind: 'legno' });
  }
  bench.add(cylinder(0.006, 0.006, 0.15, 6, 0), IRON, { at: [0, 0.054, 0.015], rot: [0, 0, Math.PI / 2] });
  for (const [x, y, z, s] of [[0, 0.1, -0.03, 0.062], [0.02, 0.12, 0.03, 0.045], [-0.03, 0.096, 0.055, 0.04], [0.015, 0.1, -0.075, 0.042]] as const) {
    bench.add(new THREE.IcosahedronGeometry(s, 1), random() < 0.5 ? STRAW : '#B8913F', { at: [x, y, z], rot: [0, s * 40, 0], scale: [1, 0.72, 1.1] });
  }
  for (let i = 0; i < 16; i++) {
    bench.add(box(0.0025, 0.0025, 0.05, 0), '#DDBC6A', { at: [spread(0.1), 0.118 + spread(0.03), spread(0.15)], rot: [spread(1.4), random() * 3, 0] });
  }
  bench.add(cylinder(0.0035, 0.0035, 0.2, 5, 0), WOOD, { at: [0.02, 0.18, -0.02], rot: [0.35, 0, -0.3] });

  // ---------------------------------------------------------------- tavolini in casa: candela, pane, boccale, sgabello
  for (const [x, , z] of CANDLES) {
    bench.at({ at: [x, 0.012, z], rot: [0, x * 5, 0] });
    bench.add(cylinder(0.046, 0.044, 0.007, 14, 0.001), PLANK, { at: [0, 0.062, 0], kind: 'legno' });
    bench.add(cylinder(0.006, 0.009, 0.056, 7, 0), WOOD, { at: [0, 0.03, 0], kind: 'legno' });
    for (const turn of [0, Math.PI / 2]) bench.add(box(0.05, 0.007, 0.009, 0.001), WOOD, { at: [0, 0.004, 0], rot: [0, turn, 0], kind: 'legno' });
    bench.add(cylinder(0.011, 0.012, 0.004, 9, 0), BRASS, { at: [0, 0.068, 0], kind: 'ottone' });
    bench.add(cylinder(0.0042, 0.0045, 0.02, 7, 0), '#EFE6CE', { at: [0, 0.079, 0] });
    bench.add(new THREE.SphereGeometry(0.0105, 8, 6), '#B9803F', { at: [0.025, 0.071, 0.012], scale: [1.35, 0.72, 1], rot: [0, 0.6, 0] });
    bench.add(cylinder(0.0065, 0.0065, 0.014, 8, 0.001), '#8E99A8', { at: [-0.022, 0.072, 0.02], kind: 'ottone' });
    bench.add(cylinder(0.018, 0.016, 0.006, 9, 0.001), PLANK, { at: [-0.012, 0.034, 0.062], kind: 'legno' });
    for (const a of [0.4, 2.5, 4.6]) {
      bench.add(cylinder(0.0025, 0.003, 0.034, 5, 0), WOOD, { at: [-0.012 + Math.cos(a) * 0.011, 0.016, 0.062 + Math.sin(a) * 0.011], kind: 'legno' });
    }
  }

  // ---------------------------------------------------------------- lampioni
  for (const [x, z, turn] of LAMPS) {
    bench.at({ at: [x, 0, z], rot: [0, turn, 0] });
    bench.add(cylinder(0.014, 0.018, 0.022, 8, 0.002), IRON, { at: [0, 0.01, 0] });
    bench.add(cylinder(0.0055, 0.0075, 0.3, 7, 0), IRON, { at: [0, 0.15, 0] });
    bench.add(tube([[0, 0.27, 0], [0, 0.31, 0.012], [0, 0.318, 0.045], [0, 0.302, 0.062]], 0.0042, 10, 5), IRON);
    bench.add(box(0.026, 0.034, 0.026, 0.002), '#FFC46B', { at: [0, 0.272, 0.062], kind: 'acceso' });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) bench.add(box(0.004, 0.04, 0.004, 0), IRON, { at: [dx * 0.014, 0.272, 0.062 + dz * 0.014] });
    bench.add(new THREE.ConeGeometry(0.027, 0.018, 4), BRASS, { at: [0, 0.301, 0.062], rot: [0, Math.PI / 4, 0], kind: 'ottone' });
    bench.add(box(0.034, 0.006, 0.034, 0.001), IRON, { at: [0, 0.251, 0.062] });
  }

  // ---------------------------------------------------------------- falò
  bench.at({ at: [FIRE.x, 0, FIRE.z] });
  bench.add(new THREE.CylinderGeometry(0.052, 0.056, 0.008, 12), '#1E1713', { at: [0, 0.004, 0] });
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    bench.add(new THREE.DodecahedronGeometry(0.014 + random() * 0.005, 0), i % 2 ? STONE : '#5E646B', {
      at: [Math.cos(a) * 0.058, 0.007, Math.sin(a) * 0.058],
      rot: [random() * 3, random() * 3, 0],
    });
  }
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const leaning: Place = { at: [Math.cos(a) * 0.016, 0.03, Math.sin(a) * 0.016], rot: [Math.sin(a) * -0.72, 0, Math.cos(a) * 0.72] };
    bench.add(cylinder(0.0065, 0.0085, 0.074, 6, 0), '#3B2517', { ...leaning, kind: 'legno' });
    // La cima sta dentro la fiamma ed è brace: di legno scuro, dall'alto sarebbe un buco nero nel fuoco.
    bench.add(cylinder(0.0068, 0.0068, 0.024, 6, 0).translate(0, 0.0262, 0), '#FF9A45', { ...leaning, kind: 'acceso' });
  }
  bench.add(new THREE.SphereGeometry(0.03, 8, 4), '#FF6A22', { at: [0, 0.006, 0], scale: [1, 0.35, 1], kind: 'acceso' });

  // ---------------------------------------------------------------- riva dello stagno e del ruscello
  bench.at();
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2;
    const [x, z] = outOf(POND, Math.cos(a) * POND.half[0] * shore(a) * 1.03, Math.sin(a) * POND.half[1] * shore(a) * 1.03);
    if (Math.hypot(x, z) > 1.7 || distance(STREAM[4]!, STREAM[5]!, x, z) < 0.055) continue;
    rock(x + spread(0.012), z + spread(0.012), 0.013 + random() * 0.014, random() < 0.3 ? MOSS : random() < 0.5 ? PALE : STONE);
  }
  for (let i = 0; i < STREAM.length - 1; i++) {
    const [a, b] = [STREAM[i]!, STREAM[i + 1]!];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [nx, nz] = [-(b[1] - a[1]) / long, (b[0] - a[0]) / long];
    for (let s = 0; s < 1; s += 0.03 / long) {
      for (const side of [-1, 1]) {
        if (random() < 0.45) continue;
        const [x, z] = [a[0] + (b[0] - a[0]) * s + nx * side * 0.046, a[1] + (b[1] - a[1]) * s + nz * side * 0.046];
        if (Math.hypot(...within(POND, x, z)) < 1.02 || Math.hypot(x, z) > 1.69) continue;
        rock(x, z, 0.009 + random() * 0.012, random() < 0.35 ? MOSS : random() < 0.5 ? PALE : STONE);
      }
    }
  }
  // La sorgente: cinque sassi più grossi.
  for (const [dx, dz, s] of [[-0.02, -0.03, 0.045], [-0.07, 0, 0.032], [0.01, -0.075, 0.036], [-0.04, -0.08, 0.025], [0.03, -0.04, 0.026]] as const) {
    rock(STREAM[0]![0] + dx, STREAM[0]![1] + dz, s, random() < 0.4 ? MOSS : STONE);
  }
  // Canne e ninfee.
  for (let i = 0; i < 12; i++) {
    const a = 2.4 + (i / 12) * 1.5 + spread(0.2);
    const [x, z] = outOf(POND, Math.cos(a) * POND.half[0] * 0.98, Math.sin(a) * POND.half[1] * 0.98);
    const tall = 0.07 + random() * 0.05;
    bench.add(cylinder(0.0014, 0.0022, tall, 4, 0), '#6D8A4C', { at: [x, tall / 2, z], rot: [spread(0.25), 0, spread(0.25)] });
    if (i % 2) bench.add(cylinder(0.0042, 0.0042, 0.02, 6, 0), '#6B4327', { at: [x, tall, z] });
  }
  for (const [u, v, s] of [[0.09, -0.05, 0.024], [0.115, -0.02, 0.018], [-0.07, 0.06, 0.022], [-0.1, 0.035, 0.016]] as const) {
    const [x, z] = outOf(POND, u, v);
    bench.add(new THREE.CylinderGeometry(s, s * 0.94, 0.003, 11, 1, false, 0.4, 5.6), '#4C7A4A', { at: [x, 0.0125, z], rot: [0, random() * 6, 0] });
    if (s > 0.02) bench.add(new THREE.OctahedronGeometry(0.009, 0), '#F0D9E4', { at: [x, 0.02, z] });
  }
  // Un cartello dove la strada esce dal borgo.
  bench.at({ at: [-1.06, 0, 1.19], rot: [0, -0.5, 0] });
  bench.add(cylinder(0.005, 0.006, 0.15, 6, 0), WOOD, { at: [0, 0.075, 0], kind: 'legno' });
  const right = extrude([[-0.045, -0.014], [0.035, -0.014], [0.052, 0], [0.035, 0.014], [-0.045, 0.014]], 0.008, 0.001);
  const left = extrude([[0.045, -0.012], [-0.035, -0.012], [-0.05, 0], [-0.035, 0.012], [0.045, 0.012]], 0.008, 0.001);
  bench.add(right, PLANK, { at: [0.012, 0.125, 0.006], rot: [0, 0.2, 0.05], kind: 'legno' });
  bench.add(left, WOOD, { at: [-0.008, 0.092, 0.006], rot: [0, -0.25, -0.04], kind: 'legno' });
  return bench.finish();
}

/** La riva non è un'ellisse perfetta: lo stesso contorno serve all'acqua e ai sassi. */
export const shore = (angle: number): number => 1 + Math.sin(angle * 3 + 0.6) * 0.07 + Math.sin(angle * 5 + 2) * 0.045;
