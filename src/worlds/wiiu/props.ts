import * as THREE from 'three/webgpu';
import { circlePoints } from '../../engine/artifacts/kit';
import { card, Cutter, snip, type Vec3, type Workshop } from './cutter';
import type { Labels } from './labels';
import { curve, island, type Pt, ribbon, waveRow } from './shapes';

/** La barca, l'isola che si apre come un libro a rilievo e la girandola. */

const BEECH = '#D6A871';
const THREAD = '#EFE3C4';

// ------------------------------------------------------------------ barca

export interface Boat {
  group: THREE.Group;
  /** Vele e boma girano attorno all'albero. */
  sails: THREE.Mesh;
  pennant: THREE.Mesh;
  /** La sua acqua: creste basse davanti allo scafo, che non si inclinano con lui. */
  wake: THREE.Mesh;
}

/** Il binario della barca, tra due file d'onde. Leggendo la scheda si va da accanto alla medaglia a `port`, sotto l'isola. */
export const LANE = { y: -1.5, z: -4.4, port: -2.35 };

/** La barca naviga verso sinistra: le sagome nascono con la prua a destra e si voltano qui, scritte escluse. */
const ahead = (points: readonly Pt[]): Pt[] => points.map(([x, y]) => [-x, y]);

export function buildBoat(shop: Workshop, parent: THREE.Object3D, labels: Labels): Boat {
  const group = new THREE.Group();
  parent.add(group);
  const hull = new Cutter();
  /** Bordo dello scafo alla quota `t` (0 = chiglia, 1 = capo di banda), da poppa a prua. */
  const strake = (t: number, n = 14): Pt[] =>
    Array.from({ length: n + 1 }, (_, i): Pt => {
      const s = i / n;
      const [left, right] = [-0.4 - 0.27 * t ** 0.8, 0.36 + 0.44 * t ** 0.85];
      return [left + (right - left) * s, 0.4 * t + (s - 0.42) ** 2 * 0.34 * t];
    });
  const plank = (from: number, to: number): Pt[] => ahead([...strake(from), ...strake(to).reverse()]);
  hull.sheet(plank(0, 1), { top: '#7E2E24' }, { depth: 0.05 });
  // Quattro corsi di fasciame, ognuno un filo più in fuori di quello sotto.
  ([['#9E3B2D', '#8A3226'], ['#B2432F', '#9C392A'], ['#C44E38', '#AF4431'], ['#D35B41', '#BD4C36']] as const).forEach(([top, foot], i) => {
    const board = snip(plank(i * 0.235 + 0.01, i * 0.235 + 0.262), 0.003, 0.09, i);
    hull.sheet(board, { top, foot, low: i * 0.09, high: i * 0.09 + 0.12 }, { depth: 0.03, rim: 0.004, at: [0, 0, 0.038 + i * 0.016] });
  });
  hull.sheet(plank(0.93, 1.05), { top: '#FBEFD2', foot: '#E9D6A8', low: 0.3, high: 0.5 }, { depth: 0.05, at: [0, 0, 0.115] });
  for (const [x, y] of [[-0.45, 0.375], [-0.2, 0.345], [0.08, 0.345], [0.36, 0.375], [0.58, 0.42]] as const) {
    hull.solid(new THREE.SphereGeometry(0.013, 8, 6), 'thread', '#F0C250', { at: [-x, y + 0.036, 0.145] });
  }
  const plate = { depth: 0.012, rim: 0.002, art: labels.hull, at: [-0.4, 0.245, 0.118], rot: [0, 0, -0.07] } as const;
  hull.sheet(snip(card(0.3, 0.156), 0.004, 0.08), { top: '#FBEFD2' }, plate);
  // Timone, albero, lanterna di poppa, cima arrotolata.
  hull.sheet(ahead([[-0.5, -0.06], [-0.4, -0.06], [-0.6, 0.42], [-0.7, 0.4]]), { top: '#8A5E38' }, { depth: 0.04, isWood: true, at: [0.03, 0, -0.02] });
  hull.rod([-0.05, 0.1, 0], [-0.05, 1.86, 0], 0.021, BEECH, 'wood', 10);
  hull.rod([0.56, 0.4, 0.02], [0.56, 0.74, 0.02], 0.011, '#8A5E38');
  hull.sheet(circlePoints(0.062, 18), { top: '#FFD766', foot: '#F5B63C', low: -0.05, high: 0.05 }, { depth: 0.05, at: [0.56, 0.79, 0.02] });
  hull.sheet([[-0.05, 0.05], [0.05, 0.05], [0, 0.12]], { top: '#5B3A20' }, { depth: 0.06, at: [0.56, 0.79, 0.02] });
  hull.solid(new THREE.TorusGeometry(0.055, 0.016, 7, 20), 'thread', THREAD, { at: [0.3, 0.29, 0.15] });
  hull.solid(new THREE.TorusGeometry(0.036, 0.014, 7, 18), 'thread', THREAD, { at: [0.3, 0.29, 0.165] });
  // Sartie: filo da cucire, dalla punta dell'albero a prua e a poppa.
  hull.rod([-0.05, 1.78, 0], [-0.76, 0.46, 0.03], 0.006, THREAD, 'thread', 4);
  hull.rod([-0.05, 1.78, 0], [0.62, 0.42, 0.03], 0.006, THREAD, 'thread', 4);
  // Il bastoncino con cui si muove, con il cursore sul binario.
  hull.rod([0, 0.1, -0.05], [0, -0.92, -0.05], 0.032, BEECH);
  hull.block(0.34, 0.14, 0.2, '#C98F52', { at: [0, -0.98, -0.05] });
  shop.put(hull, group);

  const cloth = new Cutter();
  const main = curve([-0.05, 0.56], [
    [-0.05, 0.9, -0.05, 1.3, -0.05, 1.66],
    [-0.3, 1.36, -0.52, 0.98, -0.62, 0.55],
    [-0.44, 0.49, -0.24, 0.49, -0.05, 0.56],
  ], 9).slice(0, -1);
  const jib = curve([0.05, 0.6], [
    [0.22, 0.52, 0.42, 0.5, 0.6, 0.53],
    [0.42, 0.84, 0.22, 1.22, 0.05, 1.54],
    [0.09, 1.2, 0.09, 0.9, 0.05, 0.6],
  ], 9).slice(0, -1);
  const sheetInk = { top: '#FFFBF0', foot: '#EFE0BB', low: 0.5, high: 1.5, back: '#EFE3C8' };
  cloth.sheet(snip(ahead(main), 0.003, 0.12), sheetInk, { depth: 0.022 });
  cloth.sheet(snip(ahead(jib), 0.003, 0.12), sheetInk, { depth: 0.022, at: [0, 0, 0.02] });
  // Fascia blu e cuciture: la vela è fatta di pezzi incollati.
  const band = ahead([[-0.05, 0.8], [-0.05, 0.96], [-0.44, 0.9], [-0.51, 0.76]]);
  cloth.sheet(band, { top: '#2C8FC2', foot: '#1C74AC', low: 0.76, high: 0.96 }, { depth: 0.014, at: [0, 0, 0.018] });
  const STITCHES = 9;
  for (const [ax, ay, bx, by] of [[-0.06, 1.12, -0.36, 1.05], [-0.06, 1.38, -0.22, 1.32], [0.1, 0.82, 0.41, 0.78], [0.1, 1.08, 0.27, 1.05]] as const) {
    const at = (t: number): Vec3 => [-(ax + (bx - ax) * t), ay + (by - ay) * t, 0.036];
    for (let i = 0; i < STITCHES; i++) cloth.rod(at((i + 0.15) / STITCHES), at((i + 0.7) / STITCHES), 0.0045, '#B9A67C', 'thread', 4);
  }
  cloth.rod([0, 0.52, 0.01], [0.66, 0.5, 0.01], 0.014, '#8A5E38');
  const sails = shop.put(cloth, group, [-0.05, 0, 0.012]);

  const flag = new Cutter();
  flag.sheet([[0, -0.055], [0.3, 0.005], [0, 0.065]], { top: '#F0C250', foot: '#E0A83A', low: -0.05, high: 0.06, back: '#DDA83F' }, { depth: 0.012, rim: 0.002 });
  const pennant = shop.put(flag, group, [-0.05, 1.78, 0]);

  const water = new Cutter();
  const { body, foam } = waveRow(8, 0.24, -0.5);
  water.sheet(body, { top: '#4CBDBB', foot: '#0E5C80', low: -0.4, high: 0.22 }, { depth: 0.04, isWater: true });
  for (const crest of foam) water.sheet(crest, { top: '#FFF6DF' }, { depth: 0.035, at: [0, 0, 0.035] });
  return { group, sails, pennant, wake: shop.put(water, parent) };
}

// ------------------------------------------------------------------ girandola

/** Quattro ali piegate su uno spillo, come si fa a scuola. */
export function buildPinwheel(shop: Workshop, parent: THREE.Object3D, at: Vec3, size: number, colors: readonly [string, string]): THREE.Mesh {
  const cutter = new Cutter();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const rot = [0, 0, a] as const;
    const [top, back] = i % 2 === 0 ? colors : [colors[1], colors[0]];
    cutter.sheet([[0, 0], [size, 0], [size * 0.52, size * 0.5]], { top, back }, { depth: 0.008, rim: 0, rot: [0.34, -0.2, a], at: [0, 0, 0.02] });
    cutter.sheet([[0, 0], [size * 0.52, size * 0.5], [size * 0.12, size * 0.42]], { top: '#FFFDF4' }, { depth: 0.008, rim: 0, rot, at: [0, 0, 0.055] });
  }
  cutter.solid(new THREE.SphereGeometry(size * 0.12, 12, 8), 'thread', '#F0C250', { at: [0, 0, 0.075] });
  return shop.put(cutter, parent, at);
}

// ------------------------------------------------------------------ isola

export const ISLE = { x: -3.95, y: -1.02, z: -8.05 };
const PALM = 0.36;

export interface Isle {
  group: THREE.Group;
  /** Quota a cui sta quando è in scena. */
  y: number;
  /** La collina davanti: cerniera in basso, si ribalta verso chi guarda. */
  cover: THREE.Mesh;
  /** Una bandierina per ogni voce dell'equipaggio, nello stesso ordine. */
  flags: THREE.Mesh[];
  fronds: THREE.Mesh;
}

export function buildIsle(shop: Workshop, parent: THREE.Object3D, labels: Labels): Isle {
  const S = 0.0128;
  const { hill, beach, trunk, fronds } = island(S);
  const group = new THREE.Group();
  group.position.set(ISLE.x, ISLE.y, ISLE.z);
  parent.add(group);

  const land = new Cutter();
  const ridge = snip(hill.map(([x, y]): Pt => [x * 1.02, y * 1.2]), 0.004, 0.1);
  land.sheet(ridge, { top: '#4E9E49', foot: '#1F6B3C', low: 0, high: 0.36 }, { depth: 0.05, at: [0.02, 0, -0.2] });
  // La palma pende fuori dall'isola: in mezzo stanno le bandierine.
  const stem = trunk.map(([x, y]): Pt => [x * 1.04 + PALM, y * 1.16 - 0.06]);
  land.sheet(stem, { top: '#A9764A', foot: '#7A4F2C', low: 0.2, high: 0.7 }, { depth: 0.035, at: [0, 0, -0.14] });
  // Gli anelli del tronco, uno per uno.
  for (let i = 0; i < 6; i++) land.block(0.055 - i * 0.004, 0.012, 0.01, '#6B4425', { at: [PALM + 0.265 + i * 0.022, 0.3 + i * 0.058, -0.118], rot: [0, 0, -0.35] });
  land.sheet(snip(beach.map(([x, y]): Pt => [x, y - 0.02]), 0.004, 0.09), { top: '#FBE9B4', foot: '#E8CB86', low: -0.09, high: 0.05 }, { depth: 0.05, at: [0, 0, 0.13] });
  land.sheet(snip(beach.map(([x, y]): Pt => [x * 1.09, y * 0.8 - 0.06]), 0.004, 0.09), { top: '#FFFDF2' }, { depth: 0.04, at: [0, 0, 0.18] });
  // Il fondo interno del libro: carta avorio con la piega in basso.
  land.sheet(snip(hill.map(([x, y]): Pt => [x * 0.96, y * 1.1]), 0.004, 0.1), { top: '#FFF6DD', foot: '#EBD9AC', low: 0, high: 0.3 }, { depth: 0.03, at: [0, 0, -0.1] });
  land.rod([0, 0, -0.2], [0, -1.2, -0.2], 0.04, BEECH);
  // La risacca, un foglio davanti alla spiaggia: nasconde il bastone che regge l'isola. Ai lati scende e si perde tra le onde vicine, senza fianchi dritti.
  const { body, foam } = waveRow(13, 0.17, -0.9);
  const half = -body[0]![0];
  const ebb = ([x, y]: Pt): Pt => [x, Math.max(-0.9, y - 0.85 * Math.abs(x / half) ** 5)];
  land.sheet(body.map(ebb), { top: '#6FD0D2', foot: '#1A6FA8', low: -0.7, high: 0.16 }, { depth: 0.03, at: [0.1, -0.22, 0.22], isWater: true });
  for (const crest of foam) land.sheet(crest.map(ebb), { top: '#FFFDF2' }, { depth: 0.02, at: [0.1, -0.22, 0.244] });
  shop.put(land, group);

  const front = new Cutter();
  const outline = hill.map(([x, y]): Pt => [x, y + 0.026]);
  front.sheet(snip(outline, 0.004, 0.08), { top: '#8FDD6E', foot: '#3E9C4C', low: 0, high: 0.32, back: '#4FA850' }, { depth: 0.04 });
  // Ciuffi d'erba: un secondo foglio più basso, coi bordi a dentini.
  const turf: Pt[] = [];
  for (let i = 0; i <= 44; i++) {
    const x = -0.76 + (i / 44) * 1.52;
    const y = 0.21 * (1 - (x / 0.8) ** 2) ** 0.8;
    turf.push([x, Math.max(0.01, y + (i % 2 === 0 ? 0.02 : -0.012))]);
  }
  front.sheet([[-0.76, 0], [0.76, 0], ...turf.reverse()], { top: '#5FBE52', foot: '#2E8A44', low: 0, high: 0.24 }, { depth: 0.03, at: [0, 0, 0.035] });
  const path = ribbon(curve([-0.06, 0.02], [[0.12, 0.06, -0.14, 0.12, 0.02, 0.17]], 14), (t) => 0.045 - t * 0.032);
  front.sheet(path, { top: '#F6E4AA' }, { depth: 0.012, rim: 0.002, at: [0, 0, 0.056] });
  for (const [x, y] of [[-0.42, 0.07], [0.35, 0.08], [0.56, 0.05]] as const) {
    front.sheet(circlePoints(0.028, 12), { top: '#DB4334' }, { depth: 0.014, rim: 0.002, at: [x, y, 0.056] });
  }
  // Dentro è la carta dell'isola: a fogli sempre più chiari come le quote, con la rotta tratteggiata fino alla croce. Aperta
  // pende in giù, perciò è incollata sottosopra.
  const flat = (x: number, y: number, z: number, turn = 0) => ({ depth: 0.012, rim: 0.002, at: [x, y, z], rot: [Math.PI, 0, turn] }) as const;
  for (const [wide, tall, z, color] of [[0.9, 0.86, -0.026, '#6DC25F'], [0.78, 0.7, -0.038, '#93DA78'], [0.6, 0.5, -0.05, '#BDEB9A']] as const) {
    front.sheet(snip(outline.map(([x, y]): Pt => [x * wide, -y * tall]), 0.004, 0.08), { top: color }, flat(0, 0, z));
  }
  const route = curve([-0.5, 0.06], [[-0.36, 0.22, -0.22, 0.02, -0.04, 0.1], [0.1, 0.17, 0.22, 0.13, 0.36, 0.07]], 7);
  for (let i = 0; i + 1 < route.length; i += 2) {
    const [[ax, ay], [bx, by]] = [route[i]!, route[i + 1]!];
    front.sheet(card(Math.hypot(bx - ax, by - ay) * 0.92, 0.014), { top: '#FFFDF2' }, flat((ax + bx) / 2, (ay + by) / 2, -0.062, Math.atan2(ay - by, bx - ax)));
  }
  for (const side of [-1, 1]) front.sheet(card(0.12, 0.026), { top: '#DB4334' }, flat(0.44, 0.062, -0.062 - side * 0.004, side * 0.8));
  for (const [x, y, r] of [[-0.3, 0.05, 0.03], [-0.24, 0.07, 0.022], [0.14, 0.05, 0.028], [0.02, 0.19, 0.024]] as const) {
    front.sheet(circlePoints(r, 14), { top: '#3E9C4C' }, flat(x, y, -0.064));
  }
  // La cerniera sta davanti alla spiaggia e alla risacca, così la pagina ci cade sopra.
  const cover = shop.put(front, group, [0, 0, 0.27]);

  const crown = new Cutter();
  fronds.forEach((frond, i) => {
    const leaf = snip(frond.map(([x, y]): Pt => [x - 30 * S, y - 50 * S]), 0.003, 0.05, i);
    const green = { top: i % 2 === 0 ? '#4FBE5A' : '#38A04A', foot: '#1F7A3A', low: -0.16, high: 0.12 };
    crown.sheet(leaf, green, { depth: 0.02, rim: 0.003, at: [0, 0, i * 0.024], scale: 1.25 });
  });
  for (const [x, y] of [[-0.03, -0.04], [0.035, -0.05]] as const) crown.solid(new THREE.SphereGeometry(0.036, 10, 8), 'wood', '#7A4F2C', { at: [x, y, 0.12] });
  const palm = shop.put(crown, group, [30 * S * 1.04 + PALM, 50 * S * 1.16 - 0.06, -0.12]);

  const flags = labels.flags.map((art, i) => {
    const cutter = new Cutter();
    const tall = [0.6, 0.86, 0.76, 0.5][i]!;
    cutter.rod([0, -0.16, 0], [0, tall, 0], 0.011, '#8A5E38', 'wood', 8);
    cutter.solid(new THREE.SphereGeometry(0.022, 10, 8), 'thread', '#F0C250', { at: [0, tall + 0.012, 0] });
    cutter.sheet(snip(card(0.46, 0.3), 0.003, 0.06, i), { top: '#FFF6DD' }, { depth: 0.012, rim: 0.002, art, at: [0.242, tall - 0.17, 0.008] });
    if (i === 3) {
      // La bandierina di Grok: strappata e rimessa insieme con lo scotch.
      for (const [x, y, r] of [[0.23, 0.07, 0.5], [0.24, -0.06, -0.3]] as const) {
        cutter.tape(card(0.14, 0.044), labels.tape, { at: [x, tall - 0.17 + y, 0.02], rot: [0, 0, r] });
      }
    }
    return shop.put(cutter, group, [[-0.9, -0.36, 0.18, 0.62][i]!, 0.02, -0.055 + (i % 2) * 0.03]);
  });
  return { group, y: ISLE.y, cover, flags, fronds: palm };
}
