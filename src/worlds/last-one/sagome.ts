import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type * as THREE from 'three/webgpu';
import { type Faccia, geometria, type P3 } from './isola';
import { pezzoDi } from './lastre';

/**
 * I concorrenti: sagome di carta su un piedino, come nel gioco. Quattro figure tagliate a pezzi dritti, senza volto.
 * Ogni sagoma nasce già tagliata in due lungo la stessa diagonale: finché è viva le metà combaciano.
 */

export type P2 = readonly [number, number];
export type Forma = readonly P2[];

/** Figure alte circa 1,9 nelle misure del gioco, fatte di pezzi convessi che si sovrappongono. */
const FIGURE: readonly (readonly Forma[])[] = [
  // Con la spada.
  [
    [[-0.13, 1.5], [0.05, 1.44], [0.19, 1.54], [0.18, 1.72], [0.03, 1.8], [-0.13, 1.72]],
    [[-0.46, 1.52], [-0.1, 1.6], [0.1, 1.79], [-0.14, 1.8]],
    [[-0.18, 0.88], [0.2, 0.9], [0.33, 1.4], [0.2, 1.5], [-0.2, 1.5], [-0.31, 1.42]],
    [[-0.38, 0.46], [0.02, 0.64], [0.02, 1], [-0.2, 1]],
    [[0.02, 0.64], [0.42, 0.5], [0.22, 1], [0.02, 1]],
    [[-0.38, 0.1], [-0.17, 0.1], [0.03, 0.76], [-0.17, 0.76]],
    [[0.14, 0.1], [0.36, 0.1], [0.2, 0.76], [0.01, 0.76]],
    [[0.36, 0.98], [0.52, 1.04], [0.36, 1.4], [0.22, 1.42]],
    [[0.4, 1], [0.49, 0.96], [0.9, 1.84], [0.87, 2], [0.78, 1.9]],
    [[0.36, 1.17], [0.62, 1.05], [0.65, 1.13], [0.39, 1.25]],
  ],
  // Con l'arco e la faretra.
  [
    [[-0.17, 1.46], [0.15, 1.46], [0.18, 1.66], [0.02, 1.92], [-0.16, 1.68]],
    [[-0.17, 0.84], [0.17, 0.84], [0.26, 1.44], [0.12, 1.52], [-0.14, 1.52], [-0.26, 1.44]],
    [[-0.32, 0.54], [0.32, 0.54], [0.18, 0.94], [-0.18, 0.94]],
    [[-0.28, 0.1], [-0.09, 0.1], [-0.03, 0.62], [-0.21, 0.62]],
    [[0.12, 0.1], [0.31, 0.1], [0.22, 0.62], [0.04, 0.62]],
    [[-0.6, 1.14], [-0.16, 1.28], [-0.2, 1.45], [-0.62, 1.27]],
    [[-0.63, 1.2], [-0.52, 1.2], [-0.36, 1.78], [-0.43, 1.82]],
    [[-0.44, 0.58], [-0.36, 0.62], [-0.52, 1.24], [-0.63, 1.2]],
    [[0.12, 1.36], [0.26, 1.3], [0.43, 1.74], [0.29, 1.82]],
  ],
  // Con l'ascia.
  [
    [[-0.14, 1.5], [0.14, 1.5], [0.17, 1.7], [0.06, 1.82], [-0.1, 1.81], [-0.18, 1.68]],
    [[-0.3, 0.84], [0.3, 0.84], [0.47, 1.32], [0.3, 1.52], [-0.3, 1.52], [-0.47, 1.32]],
    [[-0.44, 0.1], [-0.14, 0.1], [-0.01, 0.92], [-0.3, 0.92]],
    [[0.15, 0.1], [0.45, 0.1], [0.3, 0.92], [0.01, 0.92]],
    [[0.43, 0.82], [0.59, 0.84], [0.49, 1.34], [0.34, 1.42]],
    [[0.49, 0.3], [0.58, 0.3], [0.62, 1.86], [0.53, 1.86]],
    [[0.56, 1.4], [0.88, 1.28], [0.97, 1.58], [0.86, 1.86], [0.57, 1.74]],
    [[-0.6, 0.86], [-0.46, 0.82], [-0.34, 1.4], [-0.48, 1.34]],
  ],
  // Col mantello, il cappello largo e la lancia.
  [
    [[-0.38, 1.58], [0.36, 1.62], [0.09, 1.92], [-0.05, 1.94]],
    [[-0.12, 1.4], [0.12, 1.4], [0.14, 1.64], [-0.14, 1.64]],
    [[-0.4, 0.46], [0.02, 0.32], [0.44, 0.42], [0.18, 1.48], [-0.16, 1.48]],
    [[-0.26, 0.1], [-0.08, 0.1], [-0.05, 0.54], [-0.23, 0.54]],
    [[0.1, 0.1], [0.29, 0.1], [0.23, 0.54], [0.05, 0.54]],
    [[-0.55, 0.1], [-0.47, 0.1], [-0.45, 1.76], [-0.52, 1.76]],
    [[-0.6, 1.7], [-0.38, 1.7], [-0.48, 2.08]],
    [[-0.54, 0.98], [-0.1, 1.2], [-0.12, 1.38], [-0.56, 1.13]],
  ],
];
export const TIPI = FIGURE.length;
/** La variante del segno che resta un attimo dove la lama è passata. */
export const TAGLIO = TIPI * 2;
/** Dove passa la lama: a quale altezza sull'asse e con che pendenza. */
export const LAMA = { alta: 1.02, pende: 0.62 };

const SPESSO = 0.09;
const MARGINE = 0.075;

export const antiorario = (p: Forma): Forma => {
  const area = p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * y, 0);
  return area < 0 ? [...p].reverse() : p;
};

/** Allarga un pezzo convesso di un margine uguale su ogni lato: è la carta che resta attorno all'inchiostro. */
function allarga(p: Forma, m: number): Forma {
  const n = p.length;
  return p.map(([x, y], i) => {
    const [ax, ay] = p[(i + n - 1) % n]!;
    const [bx, by] = p[(i + 1) % n]!;
    const la = Math.hypot(x - ax, y - ay);
    const lb = Math.hypot(bx - x, by - y);
    const [ux, uy] = [(y - ay) / la, -(x - ax) / la];
    const [vx, vy] = [(by - y) / lb, -(bx - x) / lb];
    // Sulle punte strette lo spigolo scapperebbe lontano.
    const k = m / Math.max(0.42, 1 + ux * vx + uy * vy);
    return [x + (ux + vx) * k, y + (uy + vy) * k];
  });
}

/** Tiene la parte di un pezzo da un lato della lama. */
function mezzo(p: Forma, lato: 1 | -1): Forma {
  const d = ([x, y]: P2): number => (y - LAMA.alta - x * LAMA.pende) * lato;
  const o: P2[] = [];
  p.forEach((q, i) => {
    const r = p[(i + 1) % p.length]!;
    if (d(q) >= 0) o.push(q);
    if (d(q) * d(r) < 0) {
      const t = d(q) / (d(q) - d(r));
      o.push([q[0] + (r[0] - q[0]) * t, q[1] + (r[1] - q[1]) * t]);
    }
  });
  return o;
}

export const piano = (p: Forma, z: number): Faccia => (z > 0 ? p : [...p].reverse()).map(([x, y]): P3 => [x, y, z]);
export const bordo = (p: Forma, z: number): Faccia[] => p.map(([x, y], i) => {
  const [bx, by] = p[(i + 1) % p.length]!;
  return [[x, y, z], [x, y, -z], [bx, by, -z], [bx, by, z]];
});

/**
 * Tutte le sagome in una geometria sola. `variante` = tipo x 2 + metà (0 sopra la lama, 1 sotto), `carta` = il tono di ogni faccia.
 * Davanti è carta, dietro è tinta, il taglio è carta viva.
 */
export function sagome(): THREE.BufferGeometry {
  const pezzi: THREE.BufferGeometry[] = [];
  // Un seme per figura e per tono, uguale nelle due metà: finché è intera non si deve vedere dove passerà la lama.
  const metti = (facce: Faccia[], variante: number, carta: number): void => {
    if (facce.length > 0) pezzi.push(pezzoDi(geometria(facce), 'body', 760 + (variante >> 1) * 5 + carta, { variante, carta }));
  };
  FIGURE.forEach((figura, tipo) => {
    ([1, -1] as const).forEach((lato, k) => {
      const variante = tipo * 2 + k;
      const taglia = (forme: readonly Forma[]): Forma[] => forme.map((p) => mezzo(antiorario(p), lato)).filter((p) => p.length > 2);
      const carte = taglia(figura.map((p) => allarga(antiorario(p), MARGINE)));
      const neri = taglia(figura);
      metti(carte.map((p) => piano(p, SPESSO / 2)), variante, 4);
      metti(carte.map((p) => piano(p, -SPESSO / 2)), variante, 2);
      metti(carte.flatMap((p) => bordo(p, SPESSO / 2)), variante, 2.6);
      metti(neri.flatMap((p) => [piano(p, SPESSO / 2 + 0.014), piano(p, -SPESSO / 2 - 0.014)]), variante, 0);
      if (lato < 0) {
        const piede: Forma = [[-0.46, 0], [0.46, 0], [0.36, 0.13], [-0.36, 0.13]];
        metti([piano(piede, 0.17), piano(piede, -0.17), ...bordo(piede, 0.17)], variante, 0);
      }
    });
  });
  // Il colpo di lama: una scheggia di carta lunga e sottile, a punta da tutte e due le parti.
  const lama: Forma = [[-1.7, 0], [-0.3, -0.05], [1.7, 0], [0.2, 0.06]];
  // Più che carta: neanche in ombra prende tinta.
  metti([piano(lama, 0.1), piano(lama, -0.1)], TAGLIO, 4.6);
  const unita = mergeGeometries(pezzi);
  for (const pezzo of pezzi) pezzo.dispose();
  return unita;
}
