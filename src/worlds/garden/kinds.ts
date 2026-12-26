import { KIND_NAMES, KINDS, type KindName, LEAVES, PETALS, SNOW, tonesOf, type VoxelKind } from './colors';

/**
 * I numeri dei cubi dentro la griglia. I 52 tipi dell'originale stanno in `colors.ts`; qui ci sono anche quelli che servono
 * ai posti che l'originale non aveva (il sotto dell'isola, l'interno della casa da tè) e come ogni tipo risponde alla luce.
 */

/** Come un cubo risponde alla luce: finisce nell'alfa della tavolozza e lo legge lo shader. */
export const TRAIT = { matte: 0, glazed: 1, gold: 2, lamp: 3, pane: 4, crystal: 5, leaf: 6, ember: 7 } as const;
type Trait = keyof typeof TRAIT;

const EXTRAS = {
  tatami: { tones: ['c8c08c c2b984 cec796'], isBare: true },
  bordoTatami: { tones: ['2c4a3a 29443a'], isBare: true },
  corda: { tones: ['dcc48c d2b87e e6d09c'] },
  carta: { tones: ['fbfaf6 f3f1ea'], isBare: true },
  bronzo: { tones: ['6e6a4a 7a7552 625f43'] },
  ghisa: { tones: ['26272b 2e3035'], isBare: true },
  brace: { tones: ['ff7a2a ff5a1e ffa040'], isBare: true },
  andon: { tones: ['ffe2a6 ffd890'], isBare: true },
  schiuma: { tones: ['ffffff eaf7fd d8f1fb'], isBare: true },
  fondale: { tones: ['4c6a68 567672 42605f 6a7f74'], isBare: true },
  cristallo: { tones: ['7ef0e4 5fdcd6 a8fff2 48c8c8'], isBare: true },
  cristalloRosa: { tones: ['ff9ec6 f47fb0 ffc4dc'], isBare: true },
  volpe: { tones: ['f6f3ea ece8dc'] },
  bavaglino: { tones: ['d83a2e c93227'] },
  legnoGrigio: { tones: ['8e8272 84796a 998d7c'] },
} as const satisfies Record<string, VoxelKind>;
type ExtraName = keyof typeof EXTRAS;

const TRAITS: Partial<Record<KindName | ExtraName, Trait>> = {
  tegolaTurchese: 'glazed', tegolaTurcheseOmbra: 'glazed', tegolaBruna: 'glazed', tegolaBrunaOmbra: 'glazed', tegolaBlu: 'glazed',
  ardesia: 'glazed', ardesiaOmbra: 'glazed', laccaRossa: 'glazed', neroLacca: 'glazed',
  oro: 'gold', bronzo: 'gold', lanterna: 'lamp', andon: 'lamp', lanternaRossa: 'pane', grata: 'pane', cartaRiso: 'pane',
  cristallo: 'crystal', cristalloRosa: 'crystal', brace: 'ember',
  ciliegioRosa: 'leaf', ciliegioIntenso: 'leaf', ciliegioChiaro: 'leaf', acero: 'leaf', pino: 'leaf',
  fogliaBambu: 'leaf', cespuglio: 'leaf', glicine: 'leaf', rampicante: 'leaf',
};

/** Da qui in su la neve non si posa: così lo shader lo capisce dal numero. */
export const FIRST_BARE = 128;
/** Petali, foglie e neve posati: una riga per stagione. */
export const COVER = 250;
const TONE_ROWS = 8;
export const PALETTE = { width: 256, height: TONE_ROWS * 4 };

type AnyName = KindName | ExtraName;
const names: readonly AnyName[] = [...KIND_NAMES, ...(Object.keys(EXTRAS) as ExtraName[])];
const specOf = (name: AnyName): VoxelKind => (name in KINDS ? KINDS[name as KindName] : EXTRAS[name as ExtraName]);
const tones = (name: AnyName, season: number): string[] => {
  const all = specOf(name).tones;
  return (all[season] ?? all[0]!).split(' ');
};

let [nextPlain, nextBare] = [1, FIRST_BARE];
/** Il numero di ogni tipo. Zero è l'aria. */
export const K = Object.fromEntries(names.map((name) => [name, specOf(name).isBare ? nextBare++ : nextPlain++])) as Record<AnyName, number>;
/** Di che colore sono le schegge di un cubo, dal suo numero. */
export const chipTone = (kind: number, season: number): string => tones(names.find((name) => K[name] === kind) ?? 'carta', season)[0]!;

/** Quattro tinte (una per stagione) per i cubetti in mostra sui solai della pagoda. */
const samples: string[][] = [];
const firstSample = nextBare;
export function sample(...bySeason: string[]): number {
  const known = samples.findIndex((tone) => tone.join() === bySeason.join());
  return firstSample + (known >= 0 ? known : samples.push(bySeason) - 1);
}

/** 1 = cubo pieno, 0 = aria o acqua. */
export const OPAQUE = new Uint8Array(256).fill(1);
OPAQUE[0] = OPAQUE[K.acqua] = OPAQUE[K.saltoAcqua] = 0;

const channel = (hex: string, i: number): number => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);

/** La tavolozza come immagine: una colonna per tipo, otto tinte per stagione, il comportamento nell'alfa. */
export function paintPalette(): Uint8Array {
  const { width, height } = PALETTE;
  const pixels = new Uint8Array(width * height * 4);
  const column = (id: number, trait: Trait, tonesIn: (season: number) => readonly string[]): void => {
    for (let season = 0; season < 4; season++) {
      const list = tonesIn(season);
      for (let tone = 0; tone < TONE_ROWS; tone++) {
        const at = ((season * TONE_ROWS + tone) * width + id) * 4;
        const hex = list[tone % list.length]!;
        pixels.set([channel(hex, 0), channel(hex, 1), channel(hex, 2), TRAIT[trait] * 16], at);
      }
    }
  };
  for (const name of names) column(K[name], TRAITS[name] ?? 'matte', (season) => tones(name, season));
  samples.forEach((bySeason, i) => column(firstSample + i, 'matte', (season) => [bySeason[season % bySeason.length]!]));
  column(COVER, 'matte', (season) => [PETALS, PETALS, LEAVES, SNOW][season]!);
  return pixels;
}

export { KIND_NAMES, tonesOf };
