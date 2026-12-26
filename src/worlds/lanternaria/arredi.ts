import * as THREE from 'three/webgpu';
import { cylinder, softLathe, torus, tube } from '../../engine/artifacts/kit';
import { Bench, box } from './materia';

/** Gli arredi della cripta: tomba, cella, forziere, bracieri, stendardo, radici. Un pezzo solo, ma ognuno nasce al suo momento. */

const IRON = '#3E434C';
const WOOD = '#6A4528';
const PLANK = '#7C5433';
const GOLD = '#E3B45C';
const BONE = '#CFC6AE';
const TOMB = '#A7ADB6';
const CLOTH = '#7A2529';

interface FurnishPlan {
  ceiling: number;
  upper: number;
  lower: number;
  /** Attacchi delle torce al muro o ai pilastri. */
  brackets: readonly { at: readonly [number, number, number]; born: number }[];
  random(): number;
}

export function furnish({ ceiling, upper, lower, brackets, random }: FurnishPlan): THREE.BufferGeometry {
  const bench = new Bench();
  const skull = (x: number, y: number, z: number, turn: number, born: number): void => {
    bench.seat(x, y, z, born).at({ at: [x, y, z], rot: [0, turn, 0] });
    bench.add(new THREE.SphereGeometry(0.034, 9, 7), BONE, { at: [0, 0.04, 0], scale: [0.86, 0.9, 1.05] });
    bench.add(box(0.036, 0.024, 0.026, 0.006), BONE, { at: [0, 0.014, 0.024] });
    for (const side of [-1, 1]) bench.add(new THREE.SphereGeometry(0.011, 6, 5), '#15120E', { at: [side * 0.014, 0.038, 0.03] });
    bench.at();
  };

  // Le torce: manico, coppa di ferro, braccetto.
  for (const { at: [x, y, z], born } of brackets) {
    bench.seat(x, y, z, born - 0.03).at({ at: [x, y, z] });
    bench.add(cylinder(0.011, 0.008, 0.12, 7, 0), WOOD, { at: [0, -0.055, -0.012], rot: [0.22, 0, 0] });
    bench.add(softLathe([[0.008, -0.03], [0.018, -0.012], [0.024, 0.008]], 8), IRON, {});
    bench.add(box(0.012, 0.012, 0.07, 0), IRON, { at: [0, -0.06, -0.05] });
  }

  // La tomba al centro del piano di sopra: zoccolo, cassa, coperchio con la figura distesa, due candele.
  const tombZ = -0.62;
  bench.seat(0, upper, tombZ, 0.3).at({ at: [0, upper, tombZ] });
  bench.add(box(0.74, 0.045, 0.36, 0.01), TOMB, { at: [0, 0.022, 0] });
  bench.add(box(0.52, 0.12, 0.2, 0.012), TOMB, { at: [0, 0.105, 0] });
  for (const x of [-0.17, 0, 0.17]) bench.add(box(0.12, 0.07, 0.012, 0.004), '#868D98', { at: [x, 0.105, 0.102] });
  bench.add(box(0.58, 0.035, 0.26, 0.012), '#B7BCC3', { at: [0, 0.182, 0] });
  bench.add(box(0.3, 0.03, 0.075, 0.014), TOMB, { at: [-0.03, 0.21, 0.02] });
  bench.add(new THREE.SphereGeometry(0.03, 9, 7), TOMB, { at: [0.155, 0.216, 0.02] });
  bench.add(box(0.2, 0.014, 0.014, 0.003), IRON, { at: [-0.02, 0.232, 0.03] });
  for (const side of [-1, 1]) bench.add(cylinder(0.012, 0.014, 0.1, 8, 0), '#E8DFC4', { at: [side * 0.31, 0.092, 0.1] });

  // Lo stendardo sul muro in fondo, con il segno della lanterna.
  bench.seat(0, ceiling, -1.43, 0.34).at({ at: [0, ceiling - 0.25, -1.44] });
  bench.add(cylinder(0.01, 0.01, 0.38, 8, 0), GOLD, { at: [0, 0.2, 0.012], rot: [0, 0, Math.PI / 2] });
  bench.add(new THREE.PlaneGeometry(0.31, 0.34, 1, 1), CLOTH, { at: [0, 0.03, 0.012] });
  for (const side of [-1, 1]) {
    const tail = new THREE.ConeGeometry(0.0775 * Math.SQRT2, 0.09, 4, 1, true);
    bench.add(tail, CLOTH, { at: [side * 0.0775, -0.185, 0.012], rot: [Math.PI, Math.PI / 4, 0], scale: [1, 1, 0.02] });
  }
  bench.add(cylinder(0.035, 0.05, 0.02, 4, 0), GOLD, { at: [0, 0.1, 0.02], rot: [0, Math.PI / 4, 0], scale: [1, 1, 0.15] });
  bench.add(cylinder(0.052, 0.04, 0.1, 4, 0), GOLD, { at: [0, 0.03, 0.02], rot: [0, Math.PI / 4, 0], scale: [1, 1, 0.12] });
  bench.add(torus(0.018, 0.005, Math.PI * 2, 12), GOLD, { at: [0, 0.13, 0.02] });

  // La cella: sbarre, pagliericcio e chi c'è rimasto.
  for (let i = 0; i < 9; i++) {
    const x = -1.33 + i * 0.068;
    bench.seat(x, ceiling, -0.36, 0.44 + i * 0.006).at();
    bench.add(cylinder(0.0085, 0.0085, ceiling - upper, 6, 0), IRON, { at: [x, (ceiling + upper) / 2, -0.36] });
  }
  bench.seat(-1.06, upper, -0.36, 0.5).at();
  for (const y of [0.12, 0.42]) bench.add(box(0.58, 0.016, 0.022, 0), IRON, { at: [-1.06, upper + y, -0.36] });
  bench.add(box(0.03, 0.05, 0.03, 0.004), GOLD, { at: [-0.92, upper + 0.27, -0.345] });
  bench.seat(-1.1, upper, -0.62, 0.48).at({ at: [-1.1, upper, -0.62], rot: [0, 0.3, 0] });
  bench.add(box(0.34, 0.03, 0.15, 0.012), '#B99A58', { at: [0, 0.015, 0] });
  skull(-1.0, upper + 0.03, -0.6, 0.5, 0.5);

  // Botti e casse accanto alla scala.
  for (const [x, z, s] of [[0.98, -0.62, 1], [1.12, -0.44, 0.86], [0.82, -0.9, 0.92]] as const) {
    bench.seat(x, upper, z, 0.2).at({ at: [x, upper, z], scale: s });
    bench.add(softLathe([[0, 0], [0.058, 0], [0.072, 0.05], [0.076, 0.085], [0.072, 0.12], [0.058, 0.17], [0, 0.17]], 14), PLANK, {});
    for (const y of [0.035, 0.135]) bench.add(cylinder(0.0715, 0.0715, 0.012, 14, 0), IRON, { at: [0, y, 0] });
  }

  // Il forziere sotto la prima scala: coperchio alzato, monete.
  bench.seat(1.14, lower, 0.46, 0.86).at({ at: [1.14, lower, 0.46], rot: [0, -0.5, 0] });
  bench.add(box(0.22, 0.1, 0.14, 0.008), WOOD, { at: [0, 0.05, 0] });
  for (const x of [-0.085, 0, 0.085]) bench.add(box(0.018, 0.104, 0.146, 0.003), GOLD, { at: [x, 0.05, 0] });
  bench.add(cylinder(0.07, 0.07, 0.22, 14, 0.004), WOOD, { at: [0, 0.13, -0.085], rot: [0, 0, Math.PI / 2], scale: [1, 1, 0.75] });
  // Il tesoro è un mucchio di monete: riflette le torce, non fa luce da solo.
  bench.add(new THREE.SphereGeometry(0.1, 12, 6), GOLD, { at: [0, 0.092, 0.002], scale: [0.95, 0.34, 0.56], kind: 'ottone' });
  for (let i = 0; i < 18; i++) {
    const [x, z] = [(random() - 0.5) * 0.17, (random() - 0.5) * 0.1];
    bench.add(cylinder(0.013, 0.013, 0.005, 8, 0), '#FFD98A', {
      at: [x, 0.096 + 0.032 * Math.sqrt(Math.max(0, 1 - (x / 0.095) ** 2 - (z / 0.056) ** 2)), z],
      rot: [(random() - 0.5) * 1.4, 0, (random() - 0.5) * 1.4],
      kind: 'ottone',
    });
  }
  for (let i = 0; i < 12; i++) {
    bench.add(cylinder(0.013, 0.013, 0.005, 8, 0), GOLD, {
      at: [(random() - 0.5) * 0.26, 0.006 + random() * 0.01, 0.09 + random() * 0.1],
      rot: [(random() - 0.5) * 0.6, 0, (random() - 0.5) * 0.6],
    });
  }

  // I bracieri ai lati del portale.
  for (const side of [-1, 1]) {
    bench.seat(side * 0.42, lower, -0.82, 0.9).at({ at: [side * 0.42, lower, -0.82] });
    bench.add(softLathe([[0.02, 0.1], [0.055, 0.135], [0.075, 0.185], [0.062, 0.19]], 12), IRON, {});
    for (const a of [0, 2.1, 4.2]) {
      bench.add(cylinder(0.007, 0.01, 0.17, 6, 0), IRON, { at: [Math.cos(a) * 0.04, 0.08, Math.sin(a) * 0.04], rot: [Math.sin(a) * -0.3, 0, Math.cos(a) * 0.3] });
    }
    bench.add(new THREE.SphereGeometry(0.055, 9, 5), '#FF7A2A', { at: [0, 0.165, 0], scale: [1, 0.4, 1], kind: 'acceso' });
  }

  // Ossa e pietre cadute sul bordo rotto.
  skull(-0.62, lower, 0.62, 0.7, 0.7);
  skull(0.5, lower, -0.5, -0.4, 0.88);
  for (let i = 0; i < 5; i++) {
    const [x, z] = [-0.78 + i * 0.05, 0.66 + random() * 0.12];
    bench.seat(x, lower, z, 0.7).at();
    bench.add(cylinder(0.006, 0.006, 0.09, 6, 0), BONE, { at: [x, lower + 0.008, z], rot: [Math.PI / 2, random() * 3, 0] });
  }
  for (let i = 0; i < 16; i++) {
    const angle = -1 + (i / 15) * 2;
    const [x, z] = [Math.sin(angle) * (1.22 + random() * 0.14), Math.cos(angle) * 0.98 + random() * 0.06];
    const s = 0.04 + random() * 0.05;
    bench.seat(x, lower, z, 0.78 + x * 0.08).at();
    bench.add(new THREE.DodecahedronGeometry(s, 0), random() < 0.5 ? '#5B626E' : '#7C838D', {
      at: [x, lower + s * 0.4, z],
      rot: [random() * 3, random() * 3, 0],
      scale: [1, 0.72, 1],
    });
  }

  // Il soffitto è la terra del prato, vista da sotto: sassi e radici.
  bench.seat(0, ceiling, 0, -0.1).at();
  // Tanti anelli: la luce delle torce si calcola nei vertici.
  bench.add(new THREE.RingGeometry(0.02, 1.58, 40, 9), '#5A4534', { at: [0, ceiling + 0.004, 0], rot: [Math.PI / 2, 0, 0] });
  for (let i = 0; i < 26; i++) {
    const [angle, r] = [random() * Math.PI * 2, 0.3 + random() * 1.15];
    bench.add(new THREE.DodecahedronGeometry(0.03 + random() * 0.05, 0), random() < 0.5 ? '#4A3829' : '#4C4E52', {
      at: [Math.sin(angle) * r, ceiling, Math.cos(angle) * r],
      rot: [0, random() * 3, 0],
      scale: [1.3, 0.5, 1],
    });
  }
  for (let i = 0; i < 11; i++) {
    const x = -1.35 + i * 0.25 + (random() - 0.5) * 0.12;
    const z = 0.55 + random() * 0.62;
    if (Math.hypot(x, z) > 1.5) continue;
    const long = 0.08 + random() * 0.22;
    const sway = (): number => (random() - 0.5) * 0.09;
    const bends = [0.4, 0.75, 1].map((t): [number, number, number] => [x + sway(), ceiling - long * t, t < 1 ? z + sway() : z]);
    bench.add(tube([[x, ceiling + 0.02, z], ...bends], 0.007 + random() * 0.006, 9, 5), '#5A4330', {});
  }
  // Una catena con il suo gancio, dimenticata lì.
  for (let i = 0; i < 7; i++) {
    const link = torus(0.016, 0.004, Math.PI * 2, 10);
    bench.add(link, IRON, { at: [-0.62, ceiling - 0.02 - i * 0.026, 0.42], rot: [0, (i % 2) * (Math.PI / 2), 0], scale: [0.7, 1, 1] });
  }

  return bench.finish();
}
