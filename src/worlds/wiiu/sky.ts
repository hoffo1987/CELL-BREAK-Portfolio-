import * as THREE from 'three/webgpu';
import { circlePoints } from '../../engine/artifacts/kit';
import { Cutter, snip, type Workshop } from './cutter';
import { GRID } from './frame';
import type { Labels } from './labels';
import { FLOOR, HALF } from './sea';
import { cloud, gust, island, type Pt, ribbon, swirl } from './shapes';

/** Il cielo: finestre tonde una dentro l'altra, con al centro la medaglia. Nuvole e folate pendono dai fili. */

/** Il centro delle finestre, in fondo, cade dietro alla medaglia per chi guarda dalla posa di riposo. */
export const DAWN = { y: -0.5, z: -11.9 };

export interface Hanging {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
}

export interface Sky {
  /** Tutti i fogli forati, che si sollevano insieme nel cambio di scena. */
  plates: THREE.Mesh;
  sun: THREE.Mesh;
  /** Raggi di carta dorata: spuntano da dietro la medaglia quando si sblocca. */
  rays: THREE.Mesh;
  clouds: Hanging[];
  /** Le tre isole ancora da colorare, una per ogni voce di «Mare ancora da esplorare». */
  shores: Hanging[];
}

/** Dal fondo verso chi guarda: raggio del foro, profondità, tinta in alto e in basso. */
const PLATES = [
  [4.55, -11.95, '#CBEAF0', '#E3F4F2'],
  [5.55, -11.55, '#97D3E8', '#BFE5EE'],
  [6.5, -11.15, '#66B9DF', '#96D2E8'],
  [7.3, -10.75, '#3F97CB', '#74C0E0'],
] as const;

export function buildSky(shop: Workshop, parent: THREE.Object3D, labels: Labels): Sky {
  const top = GRID + 1.5;
  const edge: Pt[] = [[-HALF, FLOOR + 0.1], [HALF, FLOOR + 0.1], [HALF, top], [-HALF, top]];
  const sheets = new Cutter();
  sheets.sheet(edge, { top: '#FFF6DC', foot: '#FBD7A0', low: -1.2, high: 3.4 }, { at: [0, 0, -12.35], isTissue: true });
  PLATES.forEach(([radius, z, high, low], i) => {
    // Il foro è tagliato a mano con le forbici: tondo, ma non da compasso.
    const hole = circlePoints(radius, 110).map(([x, y], k): Pt => {
      const r = 1 + Math.sin(k * 0.41 + i) * 0.0022 + Math.sin(k * 0.93 + i * 2) * 0.0014;
      return [x * r, y * r + DAWN.y];
    });
    // Il foro più largo esce dai lati: si taglia via ciò che non è foglio.
    const inside = hole.map(([x, y]): Pt => [THREE.MathUtils.clamp(x, -HALF + 0.12, HALF - 0.12), Math.max(y, FLOOR + 0.2)]);
    sheets.sheet(snip(edge, 0.01, 0.5, i), { top: high, foot: low, low: -1.5, high: 6 }, { depth: 0.1, holes: [inside], at: [0, 0, z] });
  });
  const plates = shop.put(sheets, parent);

  const disc = new Cutter();
  disc.sheet(circlePoints(2.7, 84), { top: '#FF9A52', foot: '#FF6F45', low: -1.6, high: 2.4 }, { depth: 0.09, isTissue: true });
  disc.sheet(circlePoints(2.28, 78), { top: '#FFC96B', foot: '#FF9550', low: -1.2, high: 2 }, { depth: 0.06, at: [0, 0, 0.085], isTissue: true });
  for (const [r, z, color] of [[1.72, 0.13, '#FFF3C4'], [0.84, 0.17, '#FFE08A']] as const) {
    disc.sheet(swirl(r, 1, 0.11), { top: color }, { depth: 0.05, at: [0, 0, z], isTissue: true });
  }
  disc.rod([0, -2.4, -0.06], [0, -6, -0.06], 0.07, '#D6A871');
  const sun = shop.put(disc, parent, [0, DAWN.y, DAWN.z - 0.2]);

  const fan = new Cutter();
  const RAYS = 18;
  for (let i = 0; i < RAYS; i++) {
    const a = (i / RAYS) * Math.PI * 2;
    const [long, half] = i % 2 === 0 ? [8.4, 0.078] : [6.3, 0.05];
    const at = (r: number, da: number): Pt => [Math.cos(a + da) * r, Math.sin(a + da) * r];
    const ray = snip([at(1.6, -half * 0.9), at(long, -half), at(long + 0.28, 0), at(long, half), at(1.6, half * 0.9)], 0.008, 0.6, i);
    fan.sheet(ray, { top: i % 2 === 0 ? '#FFD873' : '#FFF0C4' }, { depth: 0.05, at: [0, 0, i % 2 === 0 ? 0 : 0.06] });
  }
  const rays = shop.put(fan, parent, [0, DAWN.y, -10.5]);

  // ---------------------------------------------------------------- nuvole e folate
  const clouds: Hanging[] = [];
  const hang = (cutter: Cutter, x: number, y: number, z: number, threads: readonly number[], from: number): void => {
    for (const side of threads) cutter.rod([side, from, -0.02], [side, GRID + 4 - y, -0.02], 0.011, '#EFE3C4', 'thread', 5);
    clouds.push({ mesh: shop.put(cutter, parent, [x, y, z]), x, y, z });
  };
  for (const [x, y, z, w, flip] of [
    [-4.15, 2.75, -8.7, 3.5, 1],
    [3.1, 3.35, -9.9, 3.6, -1],
    [5.7, 1.5, -8.4, 3.1, 1],
    [-1.6, 4.35, -9.3, 2.5, -1],
  ] as const) {
    const h = w * 0.38;
    const puff = new Cutter();
    /** Un foglio di nuvola, spostato di `dx` e `dy` rispetto a quello dietro. */
    const leaf = (wide: number, tall: number, dx = 0, dy = 0): Pt[] => cloud(wide, tall).map(([a, b]) => [(a + dx) * flip, b + dy]);
    puff.sheet(leaf(w, h), { top: '#FFFFFF', foot: '#CFE6F0', low: -h * 0.42, high: h * 0.1 }, { depth: 0.07 });
    puff.sheet(leaf(w * 0.8, h * 0.66, w * 0.05, -h * 0.13), { top: '#F2F9FB', foot: '#B9DAE8', low: -h * 0.4, high: h * 0.05 }, { depth: 0.05, at: [0, 0, 0.09] });
    puff.sheet(leaf(w * 0.5, h * 0.4, -w * 0.14, -h * 0.25), { top: '#DCEFF6', foot: '#A8D0E2', low: -h * 0.42, high: -h * 0.05 }, { depth: 0.05, at: [0, 0, 0.17] });
    puff.sheet(swirl(h * 0.24, flip, 0.13), { top: '#9CCDE2' }, { depth: 0.03, at: [w * 0.1 * flip, h * 0.1, 0.13] });
    // Dietro, il bastoncino incollato che la tiene dritta.
    puff.block(w * 0.62, 0.12, 0.04, '#E3C08C', { at: [0, h * 0.08, -0.055] });
    hang(puff, x, y, z, [-0.27 * w, 0.27 * w], h * 0.08);
  }
  for (const [x, y, z, long, mirror] of [
    [-3.1, 1.35, -10.05, 3.4, -1],
    [4.6, 2.35, -10.25, 3.7, 1],
  ] as const) {
    const wind = new Cutter();
    const flipped = (points: Pt[]): Pt[] => points.map(([a, b]) => [a * mirror, b]);
    wind.sheet(flipped(gust(long, 0.66, 0.1)), { top: '#FFFFFF', foot: '#E4F2F8', low: -0.7, high: 0.3 }, { depth: 0.05 });
    wind.sheet(flipped(gust(long * 0.56, 0.36, 0.07)).map(([a, b]): Pt => [a - long * 0.3 * mirror, b - 0.72]), { top: '#FFFFFF' }, { depth: 0.045, at: [0, 0, 0.03] });
    wind.sheet(ribbon([[0, 0.62], [-0.6 * mirror, 0.2], [-1.3 * mirror, -0.74]], () => 0.02), { top: '#F4EDDA' }, { depth: 0.02, at: [0, 0, -0.04] });
    hang(wind, x, y, z, [0], 0.6);
  }

  // ---------------------------------------------------------------- isole a matita, sull'orizzonte
  const { hill } = island(0.0125);
  const shores = ([[-2.55, 1.12], [0.1, 1], [2.8, 1.2]] as const).map(([x, scale], i): Hanging => {
    const cutter = new Cutter();
    const outline = hill.map(([a, b]): Pt => [a * 1.28 * scale, b * 3.5 * scale]);
    cutter.sheet(snip(outline, 0.008, 0.2, i), { top: '#FBF7EC' }, { depth: 0.05, art: labels.shores[i]! });
    cutter.rod([0, 0.1, -0.05], [0, -1.1, -0.05], 0.03, '#D6A871');
    // Il piede resta sotto alle creste dell'ultima fila: un'isola non galleggia.
    const at = [x, -1.36, -10.02 - i * 0.12] as const;
    return { mesh: shop.put(cutter, parent, at), x: at[0], y: at[1], z: at[2] };
  });
  return { plates, sun, rays, clouds, shores };
}
