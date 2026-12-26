import * as THREE from 'three/webgpu';
import { card, Cutter, type Ink, KRAFT, peg, snip, type Vec3, type Workshop } from './cutter';
import type { Labels } from './labels';
import { FLOOR, HALF } from './sea';
import { cloud, curve, type Pt, ribbon, swirl, waveRow } from './shapes';

/** La scatola del teatro: legno, boccascena blu e oro, sipario a fisarmonica, graticcio con le carrucole, fondali di ricambio. */

const BEECH = '#D6A871';
const WALNUT = '#8F5F36';
const GOLD = '#F0C250';
const THREAD = '#EFE3C4';
/** Altezza dei travi: sopra ci sono solo i fondali infilati nelle guide. */
export const GRID = 6.25;
const BACK = -12.6;
/** Filo del bordo di legno su cui stanno i comandi, com'è visto dalla posa di riposo. */
export const LIP = { y: -1.14, z: 3.1 };
/** Il trave da cui pendono i cartellini, sopra alla ruota. */
const TAGS = -5.6;
/** Dove scende il cartiglio: le due carrucole stanno sopra alla medaglia. */
export const PULLEYS = { x: 1.12, y: GRID - 0.42, z: 0.9 };

/** I cielini, dal davanti al fondo: profondità, tinta in alto e all'orlo. Così fitti che dal basso non si vede il soffitto della stanza. */
const BORDERS = [
  [0.7, '#1C74AC', '#3F97CB'],
  [-0.5, '#2382B8', '#4FA6D3'],
  [-1.5, '#2C8FC2', '#62B4DC'],
  [-3.5, '#3F9CCC', '#78C0DE'],
  [-5.4, '#4FA9D6', '#8CCBE4'],
  [-8.7, '#7CC3E2', '#BFE5EE'],
] as const;
/** Le quinte di sinistra, dove il teatro è aperto alla finestra: profondità, larghezza e tinte. */
const LEGS = [[-5.4, 2.1, '#4FA9D6', '#8CCBE4'], [-8.7, 1.6, '#7CC3E2', '#BFE5EE']] as const;

/** Quanto sporge l'orlo di un cielino o di una quinta in ogni punto: sbuffi di nuvola, mai uguali. */
function billow(x: number, seed: number): number {
  let low = 0;
  for (let k = -6; k <= 6; k++) {
    const r = 0.84 + Math.sin(k * 2.1 + seed) * 0.17;
    const away = x - k * 1.26 - Math.sin(k * 1.7 + seed * 3) * 0.2;
    if (Math.abs(away) < r) low = Math.max(low, Math.sqrt(r * r - away * away));
  }
  return low;
}

export interface Frame {
  /** I due mezzi sipari, da stringere e allargare: a 1 coprono metà palco ciascuno. */
  curtains: THREE.Mesh[];
  /** Il fianco destro: chiude il cielo per chi sta davanti e si ribalta sul tavolo per chi gira attorno. */
  flap: THREE.Mesh;
  /** Il sinistro fa il contrario: sta giù, perché di lì entra la luce, e si alza quando dal boccascena si vedrebbe la stanza. */
  wall: THREE.Mesh;
  /** I cartellini coi tempi del programma, appesi dietro le quinte. */
  tags: THREE.Mesh;
  /** La sponda davanti: scende quando si guarda la base da vicino. */
  sill: THREE.Mesh;
  /** Pezzi che si vedono solo da fuori: a riposo non si disegnano. */
  outside: THREE.Object3D[];
}

/** Contorno di mezzo boccascena, da ripetere allo specchio. */
const mirrored = (half: readonly Pt[]): Pt[] => [...half, ...half.map(([x, y]): Pt => [-x, y]).reverse()];

export function buildFrame(shop: Workshop, parent: THREE.Object3D, labels: Labels): Frame {
  // ---------------------------------------------------------------- legno
  const wood = new Cutter();
  const depth = LIP.z - BACK + 0.5;
  const middle = (LIP.z + 0.3 + BACK) / 2;
  wood.block(HALF * 2 + 0.9, 0.28, depth, BEECH, { at: [0, FLOOR - 0.14, middle], along: 'x' });
  for (const x of [-HALF - 0.12, HALF + 0.12]) {
    for (const z of [2.72, BACK + 0.16]) wood.block(0.3, GRID - FLOOR, 0.3, BEECH, { at: [x, (GRID + FLOOR) / 2, z] });
    wood.block(0.3, 0.34, 2.72 - BACK, WALNUT, { at: [x, GRID + 0.02, (2.72 + BACK + 0.16) / 2] });
    // Le guide: coppie di dentini tra cui si infilano i fondali.
    for (const z of [-2.9, -4.5, -10.7, -11.1, -11.5, -11.9]) for (const side of [-0.13, 0.13]) wood.block(0.36, 0.3, 0.09, BEECH, { at: [x, GRID + 0.32, z + side] });
  }
  for (const z of [PULLEYS.z, -1.7, TAGS, -8.9]) wood.block(HALF * 2, 0.24, 0.2, WALNUT, { at: [0, GRID - 0.02, z] });
  for (const z of [-0.6, -3.6]) wood.block(HALF * 2, 0.1, 0.1, WALNUT, { at: [0, GRID + 0.05, z] });
  const deck = { depth: 0.03, at: [0, FLOOR + 0.014, (LIP.z + BACK + 0.3) / 2], rot: [-Math.PI / 2, 0, 0], isWater: true } as const;
  wood.sheet(card(HALF * 2, LIP.z - BACK - 0.3), { top: '#0B3E6B' }, deck);
  // Carrucole del cartiglio: disco con la gola e staffa.
  for (const side of [-1, 1]) {
    const at: Vec3 = [side * PULLEYS.x, PULLEYS.y, PULLEYS.z];
    wood.solid(new THREE.TorusGeometry(0.15, 0.045, 10, 28), 'wood', '#DDB07A', { at });
    wood.solid(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 24), 'wood', '#C98F52', { at, rot: [Math.PI / 2, 0, 0] });
    wood.solid(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 10), 'thread', '#B8BEC4', { at, rot: [Math.PI / 2, 0, 0] });
    for (const z of [-0.09, 0.09]) wood.block(0.09, 0.42, 0.03, '#B8BEC4', { at: [at[0], at[1] + 0.17, at[2] + z] });
  }
  // Gli spaghi vanno ai chiodi sul montante di sinistra.
  for (const [i, x] of [-PULLEYS.x, PULLEYS.x].entries()) {
    wood.rod([x - 0.17, PULLEYS.y, PULLEYS.z], [-HALF - 0.1, GRID - 0.35 - i * 0.16, 2.5], 0.012, THREAD, 'thread', 5);
    wood.rod([-HALF - 0.1, GRID - 0.35 - i * 0.16, 2.5], [-HALF - 0.1, 0.4 + i * 0.5, 2.55], 0.012, THREAD, 'thread', 5);
    wood.rod([-HALF - 0.22, 0.4 + i * 0.5, 2.55], [-HALF + 0.22, 0.46 + i * 0.5, 2.55], 0.045, '#C98F52', 'wood', 8);
  }
  // Uno zoccolo davanti alla prima fila mossa: nasconde il piede dei fogli, che dondolano staccati dal piano.
  wood.block(HALF * 2, 0.42, 0.04, '#0A3C68', { at: [0, FLOOR + 0.21, -0.8] });
  shop.put(wood, parent, [0, 0, 0], false);

  // La sponda, con lo smusso consumato dalle dita: scorre nelle sue guide.
  const board = new Cutter();
  const lip = LIP.y - FLOOR;
  board.block(HALF * 2 + 0.5, lip, 0.3, '#C08850', { at: [0, FLOOR + lip / 2, LIP.z], along: 'x' });
  board.block(HALF * 2 + 0.56, 0.05, 0.36, '#D9A768', { at: [0, LIP.y - 0.02, LIP.z], along: 'x' });
  const sill = shop.put(board, parent, [0, 0, 0], false);

  // ---------------------------------------------------------------- boccascena
  const arch = new Cutter();
  const opening = [[6.35, FLOOR - 0.28], ...curve([6.35, 3.1], [[6.35, 4.35, 5.6, 5.1, 4.3, 5.1]], 12)] as Pt[];
  const crown = curve([8.05, 5.9], [[7.4, 5.9, 7.1, 6.3, 6.3, 6.3], [5, 6.3, 4.6, 7.5, 2.7, 7.35], [1.8, 7.28, 1.2, 7.7, 0, 7.7]], 12);
  const outline = [[8.05, FLOOR - 0.28], ...crown] as Pt[];
  // Contorno di fuori da destra a sinistra, poi quello di dentro al contrario: una sagoma sola a ferro di cavallo.
  const gate = (outer: readonly Pt[], inner: readonly Pt[]): Pt[] => [...mirrored(outer), ...mirrored(inner).reverse()];
  arch.sheet(snip(gate(outline, opening), 0.01, 0.3), { top: '#1E7DBB', foot: '#0B4C86', low: -2, high: 7 }, { depth: 0.1 });
  const inset = (points: readonly Pt[], dx: number, dy: number): Pt[] => points.map(([x, y]) => [x > 0.05 ? x + dx : x, y > FLOOR ? y + dy : y]);
  const blue = gate(inset(outline, -0.32, -0.32), inset(opening, 0.3, 0.3));
  arch.sheet(snip(blue, 0.01, 0.3, 3), { top: '#0F5F9F', foot: '#083F73', low: -2, high: 7 }, { depth: 0.06, at: [0, 0, 0.08] });
  for (const [line, w, z] of [[mirrored(inset(opening, 0.12, 0.12)), 0.085, 0.09], [mirrored(inset(outline, -0.14, -0.14)), 0.07, 0.09]] as const) {
    arch.sheet(ribbon(line, () => w), { top: GOLD, foot: '#D9A23A', low: -2, high: 6 }, { depth: 0.07, at: [0, 0, z] });
  }
  // Fregio d'onde sull'architrave e targa col titolo.
  const frieze = waveRow(6, 0.62, -0.16);
  arch.sheet(frieze.body, { top: '#3FB4BC', foot: '#167DB4', low: -0.1, high: 0.6 }, { depth: 0.06, at: [0, 5.42, 0.14] });
  for (const foam of frieze.foam) arch.sheet(foam, { top: '#FFF6DF' }, { depth: 0.05, at: [0, 5.42, 0.19] });
  arch.sheet(snip(card(5.5, 0.9), 0.006, 0.3), { top: GOLD }, { depth: 0.08, at: [0, 6.68, 0.15] });
  arch.sheet(card(5.26, 0.72), { top: '#0B4C86' }, { depth: 0.04, art: labels.title, at: [0, 6.68, 0.21] });
  for (const side of [-1, 1]) {
    for (const [y, r] of [[-1.5, 0.46], [4.7, 0.4]] as const) {
      arch.sheet(swirl(r, side, 0.2), { top: '#FFF1CB', foot: '#EBCF92', low: -r, high: r }, { depth: 0.06, at: [side * 7.2, y, 0.14] });
    }
    const stem: Pt[] = [[0, -1], [side * 0.1, 0.4], [0, 1.6], [side * -0.08, 2.9], [0, 4.1]];
    arch.sheet(ribbon(stem, (t) => 0.05 + Math.sin(t * Math.PI) * 0.05), { top: '#5CB6DA' }, { depth: 0.05, at: [side * 7.2, 0.1, 0.13] });
  }
  // Il rovescio: due listelli incollati e il nastro.
  for (const x of [-7.2, 7.2]) arch.block(0.36, 7.6, 0.08, '#E3C08C', { at: [x, 1.3, -0.09] });
  arch.block(13.6, 0.36, 0.08, '#E3C08C', { at: [0, 5.75, -0.09] });
  const gateMesh = shop.put(arch, parent, [0, 0, 3.36], false);

  // ---------------------------------------------------------------- sipario piegato a fisarmonica: il catalogo neutro, tutto da sbloccare
  const FOLDS = 13;
  const curtains = [-1, 1].map((side) => {
    const cutter = new Cutter();
    const [w, top, low] = [6.5 / FOLDS, 5.35, FLOOR + 0.03];
    for (let i = 0; i < FOLDS; i++) {
      // Ogni piega è un foglio inclinato: allargando o stringendo il gruppo si apre e si chiude come un ventaglio.
      const slant = i % 2 === 0 ? 1 : -1;
      const long = Math.hypot(w, 0.36);
      const x = side * (i + 0.5) * w;
      const rot: Vec3 = [0, slant * Math.atan2(0.36, w), 0];
      const pleat: Pt[] = [[-long / 2, low], [long / 2, low], [long / 2, top], [-long / 2, top]];
      cutter.sheet(pleat, { top: '#FFF3D9', foot: '#E9D7B2', low, high: top }, { depth: 0.03, rim: 0, at: [x, 0, 0], rot });
      for (let k = 0; k < 4; k++) {
        cutter.sheet(card(0.44, 1.32), { top: '#FFFFFF' }, { depth: 0.03, rim: 0.002, art: labels.entries[(i + k) % 2], at: [x, low + 1.05 + k * 1.75, 0.034], rot });
      }
      // Il lembo che si incontra al centro ha l'orlo d'oro.
      if (i === 0) {
        const edge = -side * long * 0.5;
        const trim: Pt[] = [[edge, low], [edge + side * 0.1, low], [edge + side * 0.1, top], [edge, top]];
        cutter.sheet(trim, { top: GOLD, foot: '#D9A23A', low, high: top }, { depth: 0.06, at: [x, 0, 0], rot });
      }
    }
    // Il perno sta sul bordo esterno: il sipario si raccoglie verso le quinte.
    const mesh = shop.put(cutter, parent, [0, 0, 2.72], false);
    mesh.userData.side = side;
    return mesh;
  });

  // ---------------------------------------------------------------- cielini e quinte: nuvole appese ai travi, per chi guarda dal basso
  const borders = new Cutter();
  const top = GRID + 0.12;
  /** Orlo a sbuffi tra due quote o due ascisse, campionato fitto. */
  const hem = (from: number, to: number, at: (t: number) => Pt): Pt[] => {
    const count = Math.round(Math.abs(to - from) * 7);
    return Array.from({ length: count + 1 }, (_, k) => at(from + ((to - from) * k) / count));
  };
  BORDERS.forEach(([z, high, low], i) => {
    const strip = (drop: number, seed: number, big: number): Pt[] =>
      [[-HALF, top], [HALF, top], ...hem(HALF, -HALF, (x) => [x, top - drop - billow(x, seed) * big])];
    borders.sheet(strip(0.42, i * 1.9, 1), { top: high, foot: low, low: 4.9, high: 5.9 }, { depth: 0.06, at: [0, 0, z] });
    borders.sheet(strip(0.16, i * 1.9 + 4, 0.8), { top: '#FFFFFF', foot: '#C9E4F0', low: 5.3, high: 6.1 }, { depth: 0.05, at: [0, 0, z + 0.1] });
    for (const x of [-4.8, 4.1]) peg(borders, [x + i * 0.4, top - 0.16, z + 0.05]);
  });
  LEGS.forEach(([z, wide, high, low], i) => {
    const wing = (width: number, seed: number): Pt[] =>
      [[-HALF, FLOOR + 0.2], ...hem(FLOOR + 0.2, top, (y) => [-HALF + width + billow(y, seed) * 0.6, y]), [-HALF, top]];
    borders.sheet(wing(wide, i * 2.3 + 1), { top: high, foot: low, low: -1, high: 6 }, { depth: 0.06, at: [0, 0, z - 0.07] });
    borders.sheet(wing(wide * 0.5, i * 2.3 + 5), { top: '#EAF5FA', foot: '#B9DAE8', low: -1, high: 6 }, { depth: 0.05, at: [0, 0, z + 0.03] });
  });
  shop.put(borders, parent, [0, 0, 0], false);

  // ---------------------------------------------------------------- fianchi: cielo dipinto, cerniera di nastro in basso
  const [tall, long] = [GRID - FLOOR - 0.1, 2.5 - BACK - 0.3];
  /** `clouds`: ascissa, quota e larghezza, sulla faccia che guarda dentro. */
  const flank = (side: number, ink: Pick<Ink, 'top' | 'foot'>, clouds: readonly Vec3[]): THREE.Mesh => {
    const cutter = new Cutter();
    cutter.sheet(snip([[0, 0], [long, 0], [long, tall], [0, tall]], 0.008, 0.5), { ...ink, low: 0.5, high: tall }, { depth: 0.08 });
    for (const [x, y, w] of clouds) {
      cutter.sheet(cloud(w, w * 0.34), { top: '#FFFFFF', foot: '#DDF0F7', low: -w * 0.12, high: w * 0.08 }, { depth: 0.06, at: [x, y, 0.09] });
      cutter.sheet(swirl(w * 0.07, 1, 0.15), { top: '#B9DCEC' }, { depth: 0.03, at: [x + 0.1, y, 0.14] });
    }
    for (const x of [2, 6.5, 11]) cutter.tape(card(1, 0.48), labels.tape, { at: [x, 0.12, 0.05] });
    // Il foglio nasce nel piano XY, si gira di un quarto verso l'interno e il perno è il suo bordo basso.
    const mesh = shop.put(cutter, parent, [side * (HALF + 0.3), FLOOR, side > 0 ? BACK + 0.35 : BACK + 0.35 + long], false);
    mesh.rotation.order = 'ZYX';
    mesh.rotation.y = (-side * Math.PI) / 2;
    return mesh;
  };
  const flap = flank(1, { top: '#4FA3D0', foot: '#8CCBE4' }, [[2.6, 5.9, 3.4], [6.6, 4.6, 4.2], [11.4, 6.3, 3.8]]);
  // Il sinistro prende luce da fuori: la stampa è più chiara perché dentro non sembri spenta. Le nuvole stanno dove arriva lo sguardo.
  const wall = flank(-1, { top: '#7CC6E8', foot: '#D3EEF6' }, [[2.5, 2.9, 2.3], [6.4, 4.3, 3.4], [9.9, 3.1, 2.8], [13.1, 2.6, 2.4]]);

  // ---------------------------------------------------------------- fondali di ricambio nelle guide, solo abbozzati
  const spares = labels.spares.map((art, i) => {
    const cutter = new Cutter();
    const [w, h] = [11.6, 4.86];
    cutter.sheet(snip([[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]], 0.012, 0.4, i + 5), { top: '#FBF8EF' }, { depth: 0.09, art });
    cutter.block(HALF * 2 + 0.7, 0.16, 0.12, KRAFT, { at: [0, 0.3, -0.06] });
    for (const x of [-4.4, 4.4]) peg(cutter, [x, h - 0.1, 0]);
    // In fila nelle loro guide: quello davanti è infilato a metà, quello dietro aspetta più in alto.
    return shop.put(cutter, parent, [0, GRID - 1.2 + i * 2.7, -2.9 - i * 1.6], false);
  });

  // ---------------------------------------------------------------- cartellini: ogni spago ha il suo tempo, scritto a matita
  const tagged = new Cutter();
  const { every, settle, reads, toast } = labels.notes;
  const tag: Pt[] = [[-0.56, -0.19], [0.5, -0.19], [0.6, 0], [0.5, 0.19], [-0.56, 0.19]];
  for (const [i, art] of [every, settle, reads, toast].entries()) {
    const [x, y] = [[1.75, -0.05], [1.05, 0.5], [0.12, 1], [-0.45, 0.12]][i] as [number, number];
    tagged.rod([x, y + 0.2, 0], [x, GRID - 0.1, 0], 0.011, THREAD, 'thread', 5);
    const hang = { at: [x, y, 0], rot: [0, 2.3, 0.05 - i * 0.03], scale: 0.86 } as const;
    tagged.sheet(snip(tag, 0.004, 0.1, i), { top: '#FFF6DD', back: '#EFE3C8' }, { depth: 0.014, rim: 0.002, art, ...hang });
  }
  const tags = shop.put(tagged, parent, [0, 0, TAGS], false);
  return { curtains, flap, wall, tags, sill, outside: [gateMesh, ...curtains, ...spares, tags] };
}
