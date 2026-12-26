import type { WorldShot } from '../../engine/worlds/types';
import { FLOOR, type Point, type Point3, type Quad, type View, type Vignette } from './page';
import { LAYER } from './sets/set';
import type { Leaving } from './turn';

/**
 * Il fumetto: una tavola per ogni parte della scheda. Qui c'è solo il montaggio, cioè quante vignette, che taglio hanno,
 * da dove si guarda e come se ne va la pagina di prima. Ciò che succede dentro lo decidono i pezzi di scena in `sets/`.
 * Sono solo numeri, senza Three: anche la scheda li legge, per disegnare il menabò.
 */

/** In ordine di lettura. La prima e l'ultima sono la stessa copertina. */
export const ORDER = ['', 'sorteggio', 'diagnosi', 'fiala', 'patto', 'costo', 'interfaccia', 'colpo', 'materiale', 'storie', 'avviso'] as const;
export type PageId = (typeof ORDER)[number] | 'scoppio';

export interface Page {
  id: PageId;
  panels: readonly Vignette[];
  /** Il montaggio per la tavola piccola del telefono, dove il tasto per uscire coprirebbe un pezzo del disegno. */
  small?: readonly Vignette[];
  /** Come lascia il posto la pagina di prima, andando avanti. */
  turn: Leaving;
  /** Dove sta la fiala nella tavola. */
  seat: Point;
  /** La camera; dove guarda lo decide `seat`. */
  pose: Omit<WorldShot, 'look'>;
  /** Primissimo piano: la fiala non esce dalla sua vignetta. */
  isTight?: boolean;
  /** La scena vera occupa tutta la larghezza: su una tavola più stretta la camera arretra. */
  isWide?: boolean;
}

const PAPER = { tone: 0, lines: 0, spot: 0 } as const;
const NIGHT = { tone: 1, lines: 0, spot: 0 } as const;

const place = (aim: View['aim'], from: View['from'], fov: number, sees: number): View => ({ aim, from, fov, sees, of: 'posto' });
const object = (aim: View['aim'], from: View['from'], fov: number): View => ({ aim, from, fov, of: 'fiala' });
const wheel = (aim: View['aim'], from: View['from'], fov: number, of: 'ruota' | 'rullo' = 'ruota'): View => ({ aim, from, fov, of, sees: LAYER.props });

/** Dove stanno i pezzi di scena che si vedono solo nelle vignette piccole: lontani, perché ognuna inquadri solo il suo. */
export const DEAL_AT = 20;
export const REEL_AT = -60;
export const GAUGES_AT = 30;
export const SPARKS_AT = -30;
/** Distanza in altezza tra uno strumento e l'altro. */
export const GAUGES_APART = 9;
const gauge = (i: number, [x, y, z]: View['aim'], from: View['from'], fov: number): View => place([GAUGES_AT + x, y - i * GAUGES_APART, z], from, fov, LAYER.props);

const COVER_POSE = { distance: 1, elevation: 0.05, yaw: -0.34, pitch: 0.04 } as const;
const hero = (quad: Quad, tone = 0): Vignette => ({ quad, tone, lines: 1, spot: 0 });

/** A riposo: tre vignette negli angoli che la fiala inclinata lascia liberi. */
const COVER: Page = {
  id: '',
  turn: 'gira',
  seat: [0.5, 0.3975],
  pose: COVER_POSE,
  panels: [
    hero([[0.3, 0.03], [0.985, 0.03], [0.775, 0.795], [0.14, 0.795]]),
    { quad: [[-0.1, -0.1], [0.305, -0.1], [0.21, 0.35], [-0.1, 0.4]], tone: 0.3, lines: 2, spot: 0, view: object([0.36, 1.35, 0], [-1.5, 1.6, 2.2], 32) },
    { quad: [[-0.1, 0.425], [0.203, 0.375], [0.118, 0.795], [-0.1, 0.795]], ...PAPER, view: object([0.02, 0.25, 0.3], [-0.5, -0.5, 1.5], 38) },
    { quad: [[0.898, 0.43], [0.985, 0.405], [0.985, 0.795], [0.797, 0.795]], ...NIGHT, view: object([-0.3, -1.3, 0.55], [0.55, 0.35, 1.7], 40) },
  ],
};

/** Allo scoppio: nove inquadrature dello stesso istante. */
const BURST: Page = {
  id: 'scoppio',
  turn: 'secco',
  seat: [0.5, 0.3975],
  pose: COVER_POSE,
  panels: [
    hero([[0.285, 0.2], [0.785, 0.158], [0.733, 0.795], [0.215, 0.795]], 1),
    { quad: [[-0.1, -0.1], [0.302, -0.1], [0.262, 0.2], [-0.1, 0.24]], tone: 0, lines: 1, spot: 0, view: object([0.4, 1.9, 0], [-1.6, -2.6, 2.4], 38) },
    { quad: [[0.325, -0.1], [0.665, -0.1], [0.642, 0.146], [0.29, 0.176]], tone: 0, lines: 0, spot: 1, view: object([0.42, 1.8, 0], [0.6, 3.4, 1.4], 42) },
    { quad: [[0.688, -0.1], [0.985, -0.1], [0.985, 0.113], [0.666, 0.14]], ...NIGHT, view: object([0.1, 0.3, 0], [3.2, 0.4, 6.5], 36) },
    { quad: [[-0.1, 0.265], [0.259, 0.225], [0.235, 0.5], [-0.1, 0.47]], ...NIGHT, view: object([0.05, 0.6, 0.2], [-1.4, 0.3, 1.6], 34) },
    { quad: [[-0.1, 0.495], [0.232, 0.526], [0.195, 0.795], [-0.1, 0.795]], tone: 0.35, lines: 2, spot: 0, view: object([-0.32, -1.3, 0.2], [-1.6, 1, 2.2], 36) },
    { quad: [[0.806, 0.156], [0.985, 0.139], [0.985, 0.35], [0.79, 0.335]], tone: 0, lines: 1, spot: 0, view: object([0.5, 1.7, 0], [1.4, 0.2, 1.8], 34) },
    { quad: [[0.788, 0.36], [0.985, 0.375], [0.985, 0.58], [0.771, 0.556]], tone: 0.2, lines: 0, spot: 0, view: object([0, 0, 0.3], [0.3, 0.1, 1.5], 40) },
    { quad: [[0.769, 0.58], [0.985, 0.605], [0.985, 0.795], [0.752, 0.795]], tone: 1, lines: 1, spot: 0, view: object([0.05, -0.2, 0], [1.5, -3.4, 2.4], 46) },
  ],
};

const LOTTERY: Page = {
  id: 'sorteggio',
  turn: 'gira',
  seat: [0.5, 0.285],
  pose: { distance: 1.52, elevation: 0.17, yaw: -0.34, pitch: 0.04 },
  panels: [
    { quad: [[-0.1, -0.1], [0.985, -0.1], [0.985, 0.53], [-0.1, 0.595]], tone: 0, lines: 1, spot: 0 },
    // La stessa targa altre due volte: da dentro la ruota, dove i segni sono in negativo, e di taglio con la linguetta.
    { quad: [[-0.1, 0.62], [0.47, 0.586], [0.422, 0.795], [-0.1, 0.795]], ...NIGHT, view: wheel([0, 0, 2.5], [0.3, 0.1, -2.2], 30) },
    { quad: [[0.498, 0.585], [0.985, 0.556], [0.985, 0.795], [0.45, 0.795]], ...PAPER, view: wheel([0.36, 0.28, 2.92], [2.3, 0.2, 1.7], 40) },
  ],
};

/** Il piede e le sue ossa si riprendono dallo stesso punto, dalla parte del mignolo: così la lastra combacia. */
const FOOT = [[0.98, 0.1, 0.3], [0.5, 4.2, 2.7], 34] as const;
/** Dove sta quella camera. */
export const DIAGNOSIS_EYE = FOOT[0].map((v, i) => v + FOOT[1][i]!) as unknown as Point3;
const DIAGNOSIS: Page = {
  id: 'diagnosi',
  turn: 'taglia',
  seat: [0.79, 0.42],
  pose: { distance: 1.3, elevation: 0.05, yaw: -0.34, pitch: 0.04 },
  panels: [
    { quad: [[0.745, -0.1], [0.985, -0.1], [0.985, 0.795], [0.567, 0.795]], tone: 0, lines: 1, spot: 0 },
    { quad: [[-0.1, -0.1], [0.718, -0.1], [0.54, 0.795], [-0.1, 0.795]], tone: 0.2, lines: 0, spot: 0, view: place(...FOOT, LAYER.props) },
    { quad: [[-0.1, -0.1], [0.718, -0.1], [0.54, 0.795], [-0.1, 0.795]], ...PAPER, view: place(...FOOT, LAYER.bones), isHidden: true },
  ],
};

const VIAL: Page = {
  id: 'fiala',
  isTight: true,
  turn: 'strappa',
  seat: [0.62, 0.42],
  pose: { distance: 0.56, elevation: -0.26, yaw: -0.1, pitch: 0, orbit: 0.42, roll: -0.07, fov: 50 },
  panels: [
    { quad: [[0.29, -0.1], [0.985, -0.1], [0.985, 0.795], [0.195, 0.795]], tone: 0, lines: 1, spot: 0 },
    { quad: [[-0.1, -0.1], [0.265, -0.1], [0.17, 0.795], [-0.1, 0.795]], ...PAPER, view: place([0.12, 0.16, 0], [1.5, 1.6, 5.6], 39, LAYER.kit) },
  ],
};

/** Il patto: tre vignette alte, una per scelta. `a` e `b` sono dove i due tagli passano in cima alla pagina. */
export function thirds(a: number, b: number): readonly Vignette[] {
  return [
    { quad: [[b + 0.025, -0.1], [0.985, -0.1], [0.985, 0.795], [b - 0.07, 0.795]], tone: 0, lines: 1, spot: 0 },
    { quad: [[-0.1, -0.1], [a, -0.1], [a - 0.095, 0.795], [-0.1, 0.795]], ...NIGHT, view: wheel([0.16, 0, 3], [-1.4, 0.4, 6.2], 34, 'rullo') },
    {
      quad: [[a + 0.025, -0.1], [b, -0.1], [b - 0.095, 0.795], [a - 0.07, 0.795]],
      tone: 0,
      lines: 2,
      spot: 0,
      view: place([DEAL_AT, 0, 0], [1.5, 0.5, 6.6], 36, LAYER.props),
    },
  ];
}

const DEAL: Page = {
  id: 'patto',
  turn: 'gira',
  seat: [0.825, 0.41],
  pose: { distance: 1.5, elevation: 0.04, yaw: -0.2, pitch: 0.02 },
  panels: thirds(0.35, 0.67),
};

/** Il costo: uno strumento per vignetta. `a` e `b` sono dove i due tagli toccano il bordo sinistro. */
function meters(a: number, b: number, heat: View): readonly Vignette[] {
  const rim = (v: number): number => 0.74 - 0.114 * (v + 0.1);
  /** I tagli salgono verso destra: `top` e `bottom` si misurano a sinistra, `end` è il fondo a destra. */
  const row = (top: number, end: number, bottom: number): Quad => [[-0.1, top], [rim(top), top - 0.035], [rim(end), end], [-0.1, bottom]];
  return [
    { quad: [[0.765, -0.1], [0.985, -0.1], [0.985, 0.795], [0.665, 0.795]], tone: 0, lines: 1, spot: 0 },
    { quad: [[-0.1, -0.1], [rim(-0.1), -0.1], [rim(a - 0.035), a - 0.035], [-0.1, a]], ...PAPER, view: heat },
    { quad: row(a + 0.025, b - 0.025, b), ...PAPER, view: gauge(1, [0, 0, 0], [1.5, 0.7, 5], 31) },
    { quad: row(b + 0.025, FLOOR, FLOOR), ...PAPER, view: gauge(2, [0, 0.1, 0], [-0.9, 1.7, 5], 31) },
  ];
}

const PRICE: Page = {
  id: 'costo',
  turn: 'gira',
  seat: [0.835, 0.42],
  pose: { distance: 1.2, elevation: 0.05, yaw: -0.34, pitch: 0.04 },
  // Il termometro sta un po' più giù e a destra degli altri due: in alto a sinistra c'è il tasto per uscire.
  panels: meters(0.29, 0.555, gauge(0, [-0.5, 0.36, 0], [-1.5, -0.9, 5.6], 35)),
  small: meters(0.355, 0.585, gauge(0, [-0.35, 0.84, 0], [-1.5, -0.9, 5.6], 38)),
};

const SHEETS: Page = {
  id: 'interfaccia',
  isWide: true,
  turn: 'strappa',
  seat: [0.83, 0.5],
  pose: { distance: 1.7, elevation: 0.42, yaw: -0.2, pitch: 0.02, orbit: 0.62, fov: 34 },
  panels: [{ quad: [[-0.1, -0.1], [0.985, -0.1], [0.985, 0.795], [-0.1, 0.795]], tone: 0, lines: 3, spot: 0 }],
};

const BLOW: Page = {
  id: 'colpo',
  isTight: true,
  turn: 'rompe',
  seat: [0.79, 0.34],
  pose: { distance: 1.12, elevation: -0.12, yaw: 0.2, pitch: 0.1, orbit: -0.3, roll: 0.12, fov: 52 },
  panels: [{ quad: [[-0.1, -0.1], [1, -0.1], [1, 0.795], [-0.1, 0.795]], tone: 0, lines: 0, spot: 0 }],
};

/** Il materiale della mod: tre vignette larghe, una per immagine della scheda. `a` e `b` sono dove passano i due tagli, al centro. */
export function bands(a: number, b: number): readonly Vignette[] {
  return [
    { quad: [[-0.1, -0.1], [0.985, -0.1], [0.985, a - 0.03], [-0.1, a + 0.03]], tone: 0, lines: 2, spot: 0 },
    {
      quad: [[-0.1, a + 0.055], [0.985, a - 0.005], [0.985, b - 0.018], [-0.1, b + 0.018]],
      tone: 0.2,
      lines: 0,
      spot: 0,
      view: gauge(1, [1.2, -0.1, 0], [1.9, 0.5, 3.1], 36),
    },
    { quad: [[-0.1, b + 0.043], [0.985, b + 0.007], [0.985, FLOOR], [-0.1, FLOOR]], ...NIGHT, view: place([SPARKS_AT, 0, 0], [-0.3, -0.25, 4.2], 34, LAYER.props) },
  ];
}

const PRINTS: Page = {
  id: 'materiale',
  isTight: true,
  turn: 'gira',
  seat: [0.5, 0.12],
  pose: { distance: 0.62, elevation: 0.1, yaw: -0.5, pitch: 0.1, orbit: 0.2 },
  panels: bands(0.25, 0.522),
};

/**
 * Com'è andata: tre strisce, una per storia, e la fiala di fianco. La prima ripassa lo stesso disegno finché non è buono; nella
 * seconda il colore finisce fuori registro e poi torna al suo posto; nella terza le prove sono tre, una per versione.
 * `a` e `b` sono dove passano i due tagli orizzontali.
 */
export function strips(a: number, b: number): readonly Vignette[] {
  /** Il bordo destro delle strisce segue la vignetta della fiala. */
  const rim = (v: number): number => 0.715 - 0.117 * (v + 0.1);
  const row = (top: number, bottom: number, cuts: readonly number[], looks: readonly Omit<Vignette, 'quad'>[]): Vignette[] =>
    looks.map((look, i) => {
      const slant = 0.05 * (bottom - top);
      const [left, right] = [i === 0 ? -0.1 : cuts[i - 1]!, cuts[i]];
      const leftAt = (lean: number): number => (i === 0 ? -0.1 : left + lean + 0.022);
      const rightAt = (lean: number, v: number): number => (right === undefined ? rim(v) : right + lean);
      return { ...look, quad: [[leftAt(slant), top], [rightAt(slant, top), top], [rightAt(-slant, bottom), bottom], [leftAt(-slant), bottom]] };
    });
  const same = object([0.05, 0.1, 0], [1.6, 0.5, 5.2], 34);
  return [
    { quad: [[0.74, -0.1], [0.985, -0.1], [0.985, 0.795], [0.635, 0.795]], tone: 0, lines: 1, spot: 0 },
    ...row(-0.1, a, [0.21, 0.45], [
      { ...PAPER, view: same, draft: 1 },
      { ...PAPER, view: same, draft: 0.62 },
      { tone: 0, lines: 1, spot: 0, view: same },
    ]),
    ...row(a + 0.027, b, [0.36], [
      { ...NIGHT, view: object([0, 0.5, 0], [-2.2, 0.4, 2.6], 44), slip: 34 },
      { tone: 0.3, lines: 0, spot: 0, view: object([0, 0.5, 0], [2.2, 0.4, 2.6], 44) },
    ]),
    ...row(b + 0.027, FLOOR, [0.2, 0.41], [
      { tone: 0, lines: 2, spot: 0, view: object([0, 0, 0], [1.2, 1, 5.4], 38) },
      { tone: 0, lines: 2, spot: 0, view: object([0, 0, 0], [-1.6, 0.4, 5.4], 38) },
      { tone: 0, lines: 2, spot: 0, view: object([0, 0, 0], [2.8, 0.7, 4.8], 38) },
    ]),
  ];
}

const STORIES: Page = {
  id: 'storie',
  turn: 'gira',
  seat: [0.835, 0.42],
  pose: { distance: 1.35, elevation: 0.05, yaw: -0.34, pitch: 0.04 },
  panels: strips(0.24, 0.51),
  // Il tasto per uscire coprirebbe tutta la prima prova: la riga in alto è più alta.
  small: strips(0.33, 0.57),
};

const BACK: Page = {
  id: 'avviso',
  turn: 'gira',
  seat: [0.5, 0.4],
  pose: { distance: 1.05, elevation: 0.05, yaw: -0.34, pitch: 0.04, orbit: Math.PI * 0.94 },
  panels: [{ quad: [[0.06, 0.03], [0.985, 0.03], [0.94, 0.765], [0.015, 0.765]], tone: 0, lines: 0, spot: 1 }],
};

/** La prova generale: una ripresa per ogni pezzo di scena, tutti insieme. Non la vede nessuno. */
export const REHEARSAL: readonly Vignette[] = [
  COVER.panels[0]!, COVER.panels[1]!, LOTTERY.panels[1]!, DIAGNOSIS.panels[1]!, DIAGNOSIS.panels[2]!,
  VIAL.panels[1]!, DEAL.panels[2]!, PRICE.panels[1]!, PRINTS.panels[2]!,
];

export const PAGES: Record<PageId, Page> = {
  '': COVER,
  scoppio: BURST,
  sorteggio: LOTTERY,
  diagnosi: DIAGNOSIS,
  fiala: VIAL,
  patto: DEAL,
  costo: PRICE,
  interfaccia: SHEETS,
  colpo: BLOW,
  materiale: PRINTS,
  storie: STORIES,
  avviso: BACK,
};
