import * as THREE from 'three/webgpu';
import { circlePoints } from '../../engine/artifacts/kit';
import { Cutter, KRAFT, type Vec3, type Workshop } from './cutter';
import type { Labels } from './labels';
import { PITCH, type Pt, waveRow } from './shapes';

/**
 * Il mare è una macchina vera: due alberi di legno con un disco fuori centro per ogni fila. Il disco gira dentro un
 * anello di cartone incollato sul retro del foglio e gli fa fare un cerchio piccolo. Davanti si vedono solo onde.
 */

/** Il piano della scena. Il tavolo sta sotto la base. */
export const FLOOR = -2.6;
/** Mezza larghezza del teatro. */
export const HALF = 7.4;

const SHAFT = { x: 1.9, y: -2.1, radius: 0.065, from: -1.03, to: -10.1 };
/** Quanto i dischi stanno fuori centro: è il raggio del cerchio che fanno le onde. */
export const THROW = 0.12;
const DISC = 0.3;
/** La ruota con la maniglia, dietro la quarta fila: da lì si muove tutto a mano. Affonda in una fessura del piano. */
export const WHEEL = { z: -5.75, radius: 0.74, x: SHAFT.x, y: SHAFT.y } as const;

const BEECH = '#D6A871';
const WALNUT = '#8F5F36';
/** Cartoni di scatole diverse: il rovescio non è mai dello stesso colore. */
const BACKS = [KRAFT, '#CDA777', '#BC8F5B', '#D0AF80', '#B78A55', '#C9A06C', '#BF9562', '#D6B98E'];

export interface Row {
  mesh: THREE.Mesh;
  /** Quota della base delle onde. */
  y: number;
  z: number;
  height: number;
  phase: number;
}

export interface Sea {
  rows: Row[];
  /** La risacca sotto al byte: strisce basse che nessuna mano può premere. */
  surf: Row[];
  /** Albero, dischi e ruota: un pezzo solo che gira. */
  shafts: THREE.Mesh[];
  /** La cinghia e i cavalletti: come gli alberi, si vedono solo da dietro. */
  bench: THREE.Mesh;
}

/**
 * Dal davanti al fondo: profondità, quota della cresta, altezza, orlo, corpo, piede, spuma. Il piede scurisce verso il
 * blu del piano: l'orlo basso dei fogli non si deve vedere.
 */
const ROWS = [
  [2.3, -1.285, 0.72, '#1C86BE', '#0F6AA4', '#07365F', '#FFF6DF'],
  [1.25, -1.56, 0.58, '#2FA3BE', '#1886A8', '#0B4A74', '#FDF0D2'],
  [-1.0, -1.3, 0.62, '#1C8FC0', '#0F6BA6', '#093E6C', '#FFF6DF'],
  [-2.2, -1.27, 0.62, '#4CBDBB', '#25A0A6', '#0E5C80', '#FDF0D2'],
  [-3.6, -1.2, 0.64, '#2C9CCB', '#167DB4', '#0D5088', '#FFF6DF'],
  [-5.2, -1.12, 0.68, '#62C6C0', '#37AAB0', '#0C4D78', '#FDF0D2'],
  [-7.1, -1.03, 0.72, '#57B7DE', '#2F98CB', '#0C4F88', '#FFF6DF'],
  [-9.4, -0.94, 0.76, '#93D6E6', '#63BCDA', '#11609A', '#FFFBEE'],
] as const;

/**
 * La risacca: profondità, quota della cresta, altezza, orlo e piede. Sta tra il byte e la prima fila: da lontano se ne
 * intravede la spuma, da vicino riempie ciò che c'è sotto alla scatola. Le creste restano sotto al suo fondo.
 */
const SURF = [
  [0.94, -2.39, 0.42, '#2C9CCB', '#0B4A78'],
  [0.36, -2.13, 0.38, '#4CBDBB', '#0E5C80'],
  [-0.16, -2.03, 0.34, '#1C8FC0', '#093E6C'],
] as const;
/** Da dove a dove: di qua dalla sponda e di là dalla scheda non la vede nessuno. */
const SURF_REACH = [-5.6, 6.6] as const;

const ring = (radius: number, x = 0, y = 0): Pt[] => circlePoints(radius, 28, x, y);

interface Wave {
  cutter: Cutter;
  /** La stessa fila, solo facce: la mappa d'ombra non ha bisogno dei tagli. */
  shade: Cutter;
  y: number;
  z: number;
  height: number;
}

function wave(index: number, labels: Labels): Wave {
  const [z, crest, height, rim, body, foot, foam] = ROWS[index]!;
  const y = crest - height;
  const count = Math.ceil((2 * HALF - 0.3) / (PITCH * height));
  const width = (count * PITCH * height) / 2;
  // Il ritaglio può sbordare dal teatro di una mezza cresta: lo si restringe quel tanto che basta.
  const fit = Math.min(1, (HALF - 0.12) / width);
  const shape = waveRow(count, height, FLOOR + 0.16 - y);
  const fitted = (points: readonly Pt[]): Pt[] => points.map(([px, py]) => [px * fit, py]);
  const isDriven = z < 0;
  // Il primo foglio mosso copre la testa degli alberi: è cieco.
  const holes = z < -1.5 ? [ring(0.2, -SHAFT.x, SHAFT.y - y), ring(0.2, SHAFT.x, SHAFT.y - y)] : [];
  const cutter = new Cutter();
  const shade = new Cutter();
  cutter.sheet(fitted(shape.body), { top: rim, foot: body, low: 0, high: height, back: BACKS[index]! }, { depth: 0.06, holes });
  shade.sheet(fitted(shape.body), { top: rim }, { depth: 0.06, isShade: true });
  // Un secondo foglio più basso segue la cresta: tra i due resta un gradino d'ombra.
  const inner = fitted(shape.body).map(([px, py]): Pt => [px + 0.03 * height, py > 0 ? py * 0.8 - height * 0.05 : py]);
  // Il foglio davanti è cieco: gli alberi si vedono solo da dietro.
  cutter.sheet(inner, { top: body, foot, low: -height * 0.35, high: height * 0.75 }, { depth: 0.04, at: [0, 0, 0.052], isWater: true });
  const spume = { top: foam, foot: '#F2DFB4', low: height * 0.45, high: height * 0.95 };
  for (const crestShape of shape.foam) {
    const curl = fitted(crestShape);
    cutter.sheet(curl, spume, { depth: 0.045, at: [0, 0, 0.096] });
    shade.sheet(curl, spume, { depth: 0.045, at: [0, 0, 0.096], isShade: true });
  }

  // Il retro: listello, due bastoncini di rinforzo, nastro col numero e gli anelli per i dischi.
  const rear = -0.03;
  cutter.block(width * 2 * fit - 0.4, 0.13, 0.05, BEECH, { at: [0, FLOOR + 0.26 - y, rear - 0.026] });
  for (const x of [-4.6, -0.62, 3.4]) {
    const at = x + index * 0.13;
    cutter.block(0.17, height * 0.55 + 0.5, 0.04, '#E3C08C', { at: [at, -0.18, rear - 0.04], rot: [0, 0, (index % 3) * 0.02 - 0.02] });
    // La colla a caldo uscita dai lati, a gocce.
    for (const [side, y, size] of [[-1, 0.12, 0.05], [1, -0.02, 0.065], [-1, -0.3, 0.06], [1, -0.34, 0.045]] as const) {
      cutter.solid(new THREE.SphereGeometry(size, 9, 6), 'print', '#F1E4BE', { at: [at + side * 0.088, y - index * 0.012, rear - 0.004], scale: [0.62, 1.25, 0.42] });
    }
  }
  cutter.tape(torn(0.52, 0.36, index), labels.rows[index]!, { at: [0.42, 0.1 * height, rear - 0.006], rot: [0, Math.PI, 0.05 - (index % 3) * 0.05] });
  if (isDriven) {
    for (const x of [-SHAFT.x, SHAFT.x]) {
      cutter.sheet(ring(DISC + 0.17), { top: KRAFT }, { depth: 0.08, holes: [ring(DISC + 0.015)], at: [x, SHAFT.y - y, rear - 0.042], rot: [0, Math.PI, 0] });
    }
  }
  return { cutter, shade, y, z, height };
}

/** Una striscia di risacca: un foglio, la spuma e basta. */
function ebb(index: number): Wave {
  const [z, crest, height, rim, foot] = SURF[index]!;
  const y = crest - height;
  const [from, to] = SURF_REACH;
  const shape = waveRow(Math.round((to - from) / (PITCH * height)), height, FLOOR + 0.05 - y, 0.75);
  const cutter = new Cutter();
  const shade = new Cutter();
  // Ogni striscia parte un po' più in là: le creste non si mettono in fila.
  const shifted = (points: readonly Pt[]): Pt[] => points.map(([px, py]) => [px + (from + to) / 2 + index * 0.23, py]);
  const inks = { top: rim, foot, low: -0.42, high: height * 0.9 };
  cutter.sheet(shifted(shape.body), inks, { depth: 0.05, isWater: true });
  shade.sheet(shifted(shape.body), inks, { depth: 0.05, isShade: true });
  const spume = { top: '#FFF6DF', foot: '#F2DFB4', low: height * 0.45, high: height * 0.95 };
  for (const crestShape of shape.foam) {
    const curl = shifted(crestShape);
    cutter.sheet(curl, spume, { depth: 0.035, at: [0, 0, 0.042] });
    shade.sheet(curl, spume, { depth: 0.035, at: [0, 0, 0.042], isShade: true });
  }
  return { cutter, shade, y, z, height };
}

/** Un pezzo di nastro strappato con le dita: due lati dritti e due a dentini. */
export function torn(w: number, h: number, seed: number): Pt[] {
  const teeth = 7;
  const side = (sign: number): Pt[] =>
    Array.from({ length: teeth + 1 }, (_, i): Pt => {
      const t = i / teeth - 0.5;
      return [(sign * w) / 2 + Math.sin(i * 2.3 + seed * 1.7 + sign) * 0.022, t * h * sign];
    });
  return [...side(1), ...side(-1)];
}

export function buildSea(shop: Workshop, parent: THREE.Object3D, labels: Labels): Sea {
  const stand = ({ cutter, shade, y, z, height }: Wave, phase: number): Row => {
    const mesh = shop.put(cutter, parent, [0, y, z], false);
    shop.shade(shade, mesh);
    return { mesh, y, z, height, phase };
  };
  const rows = ROWS.map((_, index) => stand(wave(index, labels), index * 1.9));
  const surf = SURF.map((_, index) => stand(ebb(index), 0.8 + index * 2.3));

  const shafts = [-1, 1].map((side) => {
    const cutter = new Cutter();
    cutter.rod([0, 0, SHAFT.from], [0, 0, SHAFT.to], SHAFT.radius, BEECH, 'wood', 12);
    for (const { z, phase } of rows) {
      if (z > 0) continue;
      const at: Vec3 = [Math.cos(phase) * THROW, Math.sin(phase) * THROW, z - 0.075];
      cutter.solid(new THREE.CylinderGeometry(DISC, DISC, 0.07, 30), 'wood', '#E0B47E', { at, rot: [Math.PI / 2, phase, 0] });
      // Il chiodino che ferma il disco sull'albero.
      cutter.solid(new THREE.CylinderGeometry(0.022, 0.022, 0.24, 8), 'thread', '#7C848C', { at: [0, 0, z - 0.13], rot: [0, 0, 0.6] });
    }
    // Ruota a cinque raggi, tagliata nel compensato.
    const { z, radius } = WHEEL;
    const spokes = Array.from({ length: 5 }, (_, i): Pt[] => {
      const [a, b] = [(i / 5) * Math.PI * 2 + 0.16, ((i + 1) / 5) * Math.PI * 2 - 0.16];
      const arc = (r: number, from: number, to: number): Pt[] =>
        Array.from({ length: 7 }, (_, k): Pt => {
          const at = from + ((to - from) * k) / 6;
          return [Math.cos(at) * r, Math.sin(at) * r];
        });
      return [...arc(radius * 0.76, a, b), ...arc(radius * 0.3, b - 0.1, a + 0.1)];
    });
    cutter.sheet(circlePoints(radius, 48), { top: '#DDB07A' }, { depth: 0.1, holes: spokes, isWood: true, rim: 0.012, at: [0, 0, z] });
    cutter.sheet(circlePoints(radius * 0.22, 24), { top: '#C98F52' }, { depth: 0.09, isWood: true, rim: 0.012, at: [0, 0, z - 0.09] });
    if (side === 1) {
      cutter.rod([radius * 0.66, 0, z], [radius * 0.66, 0, z - 0.4], 0.035, '#B8BEC4', 'thread', 10);
      cutter.solid(new THREE.CylinderGeometry(0.085, 0.075, 0.26, 16), 'wood', '#DB4334', { at: [radius * 0.66, 0, z - 0.32], rot: [Math.PI / 2, 0, 0], along: 'y' });
    }
    return shop.put(cutter, parent, [side * SHAFT.x, SHAFT.y, 0]);
  });

  // La cinghia di spago che lega le due ruote e i cavalletti che reggono gli alberi: fermi.
  const frame = new Cutter();
  const r = WHEEL.radius + 0.012;
  const loop = [
    ...Array.from({ length: 13 }, (_, i) => new THREE.Vector3(SHAFT.x + Math.sin((i / 12) * Math.PI) * r, SHAFT.y + Math.cos((i / 12) * Math.PI) * r, WHEEL.z)),
    ...Array.from({ length: 13 }, (_, i) => new THREE.Vector3(-SHAFT.x - Math.sin((i / 12) * Math.PI) * r, SHAFT.y - Math.cos((i / 12) * Math.PI) * r, WHEEL.z)),
  ];
  frame.solid(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(loop, true, 'catmullrom', 0.05), 120, 0.017, 6, true), 'thread', '#EFE3C4');
  for (const side of [-1, 1]) {
    for (const z of [-1.62, -6.32, -9.95]) {
      const height = SHAFT.y - FLOOR + 0.12;
      const notch: Pt[] = [[-0.3, 0], [0.3, 0], [0.2, height], [0.085, height], [0.075, height - 0.17], [-0.075, height - 0.17], [-0.085, height], [-0.2, height]];
      frame.sheet(notch, { top: WALNUT }, { depth: 0.16, isWood: true, at: [side * SHAFT.x, FLOOR, z] });
    }
    frame.block(1.24, 0.01, 0.17, '#1B1410', { at: [side * SHAFT.x, FLOOR + 0.034, WHEEL.z] });
  }
  return { rows, surf, shafts, bench: shop.put(frame, parent) };
}
