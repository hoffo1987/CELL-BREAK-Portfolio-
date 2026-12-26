import * as THREE from 'three/webgpu';
import { Block, brick, carve, type Oval, type Vec3 } from '../solids';

/** Mani e braccia a blocchi, come un pupazzo di legno: pelle bianca, polsino del colore del potere, manica nera. */

const slice = (at: Vec3, wide: number, high: number): Oval => ({ at, wide, high });

/** La manica, dal polso in giù per `long`; `turn` è l'inclinazione del braccio attorno a z. */
function sleeve(block: Block, [x, y, z]: Vec3, turn: number, long: number, wide = 0.9): Block {
  const down = (far: number): Vec3 => [x + Math.sin(turn) * far, y - Math.cos(turn) * far, z];
  return block
    .add(brick(wide + 0.1, 0.2, wide + 0.1, 0.03), 'accent', { at: down(0), rot: [0, 0, turn] })
    .add(brick(wide, long, wide, 0.03), 'gunmetal', { at: down(0.1 + long / 2), rot: [0, 0, turn] });
}

/**
 * La piega di una giuntura e l'unghia: segni piatti sulla faccia davanti del dito, da aggiungere subito dopo di lui. In rilievo,
 * piccoli così, ogni loro fianco farebbe una riga in più, e il dito sarebbe uno scarabocchio.
 */
function sign(block: Block, [x, y, z]: Vec3, wide: number, high: number, turn = 0): Block {
  const flat = (w: number, h: number, ink: 'rubber' | 'chalk', lift: number): Block =>
    block.add(new THREE.PlaneGeometry(w, h), ink, { at: [x, y, z + lift], rot: [0, 0, turn], isPrint: true });
  flat(wide, high, 'rubber', 0.005);
  return wide > LINE ? flat(wide - LINE * 2, high - LINE * 2, 'chalk', 0.01) : block;
}
/** Quanto è spesso un segno: meno del contorno. */
const LINE = 0.026;

/** Mezza larghezza del collo che la mano stringe. */
export const GRIP = 0.6;
/** Il cardine delle dita, sullo spigolo del palmo. */
export const KNUCKLES: Vec3 = [-GRIP - 0.26, 0, GRIP * 0.5];

/** Una mano che stringe un collo quadrato da sinistra: il palmo di lato, il pollice e il braccio che scende. */
export function palm(): Block {
  const x = -GRIP;
  // Palmo e polso sono un pezzo solo: due blocchi accostati lascerebbero una ferita nera dove si toccano.
  const flesh: Oval[] = [
    slice([x - 0.2, 0.5, -0.02], 0.45, 0.18), slice([x - 0.21, -0.5, -0.02], 0.45, 0.19),
    slice([x - 0.42, -0.82, -0.02], 0.38, 0.22), slice([x - 0.56, -1.02, -0.02], 0.35, 0.28),
  ];
  const block = new Block()
    .add(carve(flesh), 'chalk')
    .add(brick(0.34, 0.34, 0.6, 0.06), 'chalk', { at: [x - 0.18, 0.6, 0.34], rot: [-0.25, 0.3, 0] })
    .add(brick(0.84, 0.31, 0.27, 0.06), 'chalk', { at: [x + 0.29, 0.745, GRIP + 0.15], rot: [0, 0, 0.12] });
  sign(block, [x + 0.28, 0.745, GRIP + 0.285], LINE, 0.24, 0.12);
  sign(block, [x + 0.53, 0.775, GRIP + 0.285], 0.25, 0.2, 0.12);
  return sleeve(block, [x - 0.6, -1.06, -0.02], -0.42, 3.4);
}

/** Le quattro dita della stessa mano, già chiuse sul davanti; il cardine è in `KNUCKLES`. */
export function fingers(): Block {
  const block = new Block();
  const [kx, , kz] = KNUCKLES;
  const x = -GRIP - kx;
  const front = GRIP - kz;
  for (const [i, long] of [0.94, 1.06, 1, 0.82].entries()) {
    const y = 0.375 - i * 0.25;
    const tip = x + 0.42 + long * 0.41;
    // Ogni dito sporge un po' diverso dal vicino e lo sormonta: a filo, tra i due resterebbe una fessura che trema.
    const z = front + [0.02, 0.05, 0.03, -0.01][i]!;
    block
      .add(brick(0.44, 0.265, 0.24, 0.05), 'chalk', { at: [0.05, y, z - front * 0.45], rot: [0, -0.95, 0] })
      .add(brick(tip - x + 0.06, 0.265, 0.24, 0.05), 'chalk', { at: [(tip + x - 0.06) / 2, y, z + 0.12] });
    sign(block, [x + 0.4, y, z + 0.24], LINE, 0.2);
    sign(block, [tip - 0.17, y, z + 0.24], 0.21, 0.155);
  }
  return block;
}

/**
 * Un pugno visto da chi lo riceve: le nocche stanno in z = 0, il braccio va indietro. Le falangi scendono dalle nocche, si piegano
 * sotto, e il pollice ci passa davanti di traverso.
 */
export function fist(): Block {
  const block = new Block();
  const long = [0.62, 0.68, 0.62, 0.52];
  for (const [i, tall] of long.entries()) {
    const x = (i - 1.5) * 0.265;
    const back = [0.05, 0, 0.035, 0.11][i]!;
    const top = 0.36 + [0.03, 0.07, 0.03, -0.05][i]!;
    const at = (y: number, z: number, wide: number, high: number): Oval => slice([x, y, z - back], wide, high);
    block
      // La nocca, la falange che si vede di faccia, e quella che si ripiega nel palmo.
      .add(carve([at(top + 0.05, -0.62, 0.13, 0.13), at(top + 0.02, -0.26, 0.135, 0.16), at(top - 0.09, -0.1, 0.125, 0.12)]), 'chalk')
      .add(carve([at(top - 0.02, -0.16, 0.128, 0.13), at(top - tall * 0.42, -0.13, 0.124, 0.13), at(top - tall * 0.82, -0.17, 0.128, 0.12)]), 'chalk')
      .add(carve([at(top - tall * 0.84, -0.2, 0.122, 0.12), at(top - tall * 1.02, -0.36, 0.118, 0.13), at(top - tall * 0.96, -0.62, 0.11, 0.12)]), 'chalk');
  }
  return block
    .add(carve([
      slice([-0.02, 0.02, -0.4], 0.5, 0.4), slice([-0.02, 0.04, -0.8], 0.53, 0.45),
      slice([0, 0.03, -1.3], 0.42, 0.38), slice([0, 0.03, -1.62], 0.4, 0.37),
    ]), 'chalk')
    .add(carve([slice([-0.6, 0.02, -0.92], 0.18, 0.2), slice([-0.63, -0.18, -0.5], 0.17, 0.18), slice([-0.5, -0.33, -0.16], 0.15, 0.155)]), 'chalk')
    .add(carve([slice([-0.49, -0.34, -0.13], 0.145, 0.15), slice([-0.22, -0.4, -0.04], 0.15, 0.155), slice([0.08, -0.41, -0.09], 0.1, 0.11)]), 'chalk')
    .add(brick(0.2, 0.17, 0.05, 0.02), 'chalk', { at: [-0.12, -0.39, 0.1], rot: [0, 0.1, -0.1] })
    .add(brick(1.04, 0.98, 0.24, 0.03), 'accent', { at: [0, 0.03, -1.72] })
    .add(brick(0.94, 0.88, 6, 0.03), 'gunmetal', { at: [0, 0.03, -4.84] });
}
