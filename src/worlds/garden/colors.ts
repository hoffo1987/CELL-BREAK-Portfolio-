/**
 * I 52 tipi di cubo del giardino originale, con le tavolozze di ogni stagione, e i suoi cieli.
 * Sono dati puri, senza Three: li usa anche la scheda per la cartella dei colori.
 */

export type VoxelMaterial = 'solid' | 'glow' | 'water' | 'fall';

export interface VoxelKind {
  /** Una tavolozza per stagione, da primavera a inverno; quelle che mancano sono uguali alla prima. */
  tones: readonly string[];
  material?: VoxelMaterial;
  /** La neve non ci si posa sopra. */
  isBare?: boolean;
}

export const KINDS = {
  erba: { tones: ['86cf5f 7bc556 93d86a 70bc4e 9fdc72', '3f9a3c 49a645 378e36 52b04b 2f8530', 'a9a544 bba548 96973e c7ab53 8c8b3b', '7d8c6c 728262 869478'] },
  erbaScura: { tones: ['5fae49 56a343 69b853', '2f7f33 29752e 368a39', '8b8a3a 9b8b3b 7f8037', '66765a 5d6c52'] },
  terriccio: { tones: ['8a5f3c 7c5535 946843 704c30'] },
  terra: { tones: ['7a5a3e 6d4f36 86644a 735440'] },
  rocciaGrigia: { tones: ['8d8a84 97948d 807d77 a29e96'] },
  rocciaScura: { tones: ['6e6b69 77736f 65625f 5e5b59'] },
  rocciaCalda: { tones: ['a08c74 958168 ab977d 8f7b63'] },
  rocciaMonte: { tones: ['8a8781 7c7974 95918a 706d69 9c988f'] },
  muschio: { tones: ['5c8f3a 4f8434 6a9b44 578a38', '3d7a2e 346f28 46852f', '7a7a34 87793a 6e7230', '5e6f4e 55654a'] },
  lastra: { tones: ['bdb7aa afa89b c8c2b6 a39d91 b6b0a3'] },
  cordolo: { tones: ['8f8a80 847f76 9a958a'] },
  gradino: { tones: ['cdc7b9 c1baac d6d0c3'] },
  ghiaia: { tones: ['e7e4db dedad0 ebe8e0'] },
  solcoGhiaia: { tones: ['b2ada1 aaa599'] },
  pietraChiara: { tones: ['aba79e 9f9b91 b5b1a8'] },
  masso: { tones: ['7e7b74 8a867e 74716b 6b6862'] },
  legnoRosso: { tones: ['9a2629 a52d2e 8e2226'] },
  laccaRossa: { tones: ['e0432b e84b31 d73d27'] },
  grata: { tones: ['efe3c4 e7d9b7 f4e9cd'] },
  cartaRiso: { tones: ['f5efe0 eee6d3'] },
  intonaco: { tones: ['efe9dc e8e1d2'] },
  tegolaTurchese: { tones: ['2ea296 37ada1 29978c 3cb6aa'] },
  tegolaTurcheseOmbra: { tones: ['1f7a72 1b6e67 22827a'] },
  oro: { tones: ['e8b738 f2c64c dcaa2f'] },
  legnoScuro: { tones: ['4a3426 3f2c20 553c2c'] },
  legnoChiaro: { tones: ['b08358 a37750 bb8e62 9c7049'] },
  tegolaBruna: { tones: ['6b4a36 60422f 78533d 6f4d38'] },
  tegolaBrunaOmbra: { tones: ['4e3527 463024 55392a'] },
  ardesia: { tones: ['4b4f5a 555a66 44484f'] },
  ardesiaOmbra: { tones: ['33363d 2d3036'] },
  tegolaBlu: { tones: ['2f5fb3 3769be 2a56a3 3a70c4'] },
  neroLacca: { tones: ['1f1c1d 272425'] },
  tronco: { tones: ['5a3d2b 4f3526 654634 4a3223'] },
  ciliegioRosa: {
    tones: ['f6b6cc f9c6d6 f2a4bf fbd5e1 ef96b5 fde4ec', '4c9a3f 58a648 418e38 62ad4f 3a8434', 'd8432c e8692a f0a12e c9302a e8bf3a b8382a', '8a7f78 7d736d 96897f 6f6660'],
  },
  ciliegioIntenso: { tones: ['e57a9f ec8bab de6c94 f09ab7', '3f8c37 4c9a3f 56a346', 'c0282a d4442a a82424 e05a2a', '8a7f78 7d736d 96897f 6f6660'] },
  ciliegioChiaro: { tones: ['fff2f6 fbe8ee fffafb f8dfe8', '5aa64a 4d983f 64b053', 'f2b233 e89a2c f6c94a e07d2a', '8a7f78 7d736d 96897f 6f6660'] },
  pino: { tones: ['2f6b3a 357540 2a6134 3b7d46', '25613a 2c6b40 1f5733 327447', '3a6a38 43723c 335f33', '2b5a3c 335f42 284f37'] },
  acero: { tones: ['a6d05a b9d65f c95a3a 94c24f', '3f8f36 4a9a3f 368530', 'd42a1e e14b1f b81e1e ef7a22 c81c2c', '7a6f68 6d635d'] },
  cannaBambu: { tones: ['7fb24a 8cbf55 6fa13f 98c75f', '5d9c3a 69a843 53913a', 'a5a44a b3a853 99993f', '8e9a6a 84915f'] },
  fogliaBambu: { tones: ['6dad45 7cbb52 5f9f3c', '4a9636 55a03f 3f8a30', 'b9a443 a89a3e c4ae4c', '6e8a5a 7a9466'] },
  cespuglio: { tones: ['e0569b d8478e 4f8f3b e86aa6 4a873a', '3e8a36 46953d 357c30 4d9c42', '9e4a2a b5602f 7a7a33 c0502c', '4f6b4a 58734f'] },
  fiore: { tones: ['f2d14b f07fa4 ffffff 9b7be0 f2994a e85a7a', 'e8483c f5c84a ffffff e86aa6 5a8fe8', 'e88a2a d8b03a b8442a d06a2a', '6f7a62 77806a'] },
  glicine: { tones: ['a77ddb b48ee3 9468cc c4a3ec 8a5cc2', '4f9a42 5aa64b 47903c', 'c8a03a b8902f d4ac46', '8a8078 7d746c'] },
  rampicante: { tones: ['4f8a39 5b9a44 467c33 3f7430', '3a7d2f 33702a 2e6826', '8c7f34 9a6a2c 7d7430', '5d6a50 6d7560'], isBare: true },
  ninfea: { tones: ['4f9a3c 5aa846 f2a4bf', '3f8f36 4a9a3f f6c0d2', '8a8a3a 9a8a3a', 'd6e9f2 cfe4ef'], isBare: true },
  tendaBlu: { tones: ['2f4f9c 2b4890'], isBare: true },
  tendaRossa: { tones: ['c43a3a b93434'], isBare: true },
  tendaBianca: { tones: ['f2ede2 ebe4d6'], isBare: true },
  acqua: { tones: ['4fb3d6 5cbedf 46a7cb', '3fa8cf 4ab3d8 36a0c8', '4a9fbf 57a9c9', 'bfe3f2 cdebf7 b3dbee'], material: 'water', isBare: true },
  saltoAcqua: { tones: ['c4ebf7 d6f3fb b2e2f3', 'c4ebf7 d6f3fb b2e2f3', 'c4ebf7 d6f3fb b2e2f3', 'e6f6fc d8f0fa'], material: 'fall', isBare: true },
  lanterna: { tones: ['ffcf73 ffc35c ffd88a'], material: 'glow', isBare: true },
  lanternaRossa: { tones: ['e8452f f05a3a e03a2a'], material: 'glow', isBare: true },
} as const satisfies Record<string, VoxelKind>;

export type KindName = keyof typeof KINDS;
export const KIND_NAMES = Object.keys(KINDS) as KindName[];

/** Le tinte di un tipo di cubo in una stagione (0 = primavera). */
export function tonesOf(name: KindName, season: number): string[] {
  const { tones }: VoxelKind = KINDS[name];
  return (tones[season] ?? tones[0]!).split(' ');
}

export const SNOW = ['f4f8fc', 'eaf1f9', 'ffffff', 'e2ebf5', 'f8fbff'];
export const PETALS = ['ffc4d6', 'ffb0c8', 'ffd9e4', 'f7a1bd', 'ffe9f0', 'ffffff'];
export const LEAVES = ['d9381e', 'e8642a', 'f29b2e', 'c42a1f', 'f2c040', 'a8331c'];
export const FIREFLIES = ['e9ff8a', 'fff6a0', 'c8ff70', 'fff2b8'];
export const FLAKES = ['ffffff', 'f1f6ff', 'e6eefc'];

// ------------------------------------------------------------------ cieli

export interface Sky {
  top: string;
  horizon: string;
  fog: string;
  sun: string;
  sunPower: number;
  above: string;
  below: string;
  fill: number;
  cloud: string;
  /** Luce propria delle nuvole: la nebbia non è mai nera. */
  cloudGlow: number;
  exposure: number;
  /** Quanto sono accese le lanterne e quante stelle ci sono, 0-1. */
  lamps: number;
  stars: number;
}

/** Alba, giorno, tramonto e notte del giardino originale. */
export const SKIES: readonly Sky[] = [
  {
    top: '#6a88c9', horizon: '#f7b89c', fog: '#efc3b1', sun: '#ffc49a', sunPower: 2.2, above: '#c6cbef', below: '#d8a98c', fill: 1.1,
    cloud: '#ffe1d4', cloudGlow: 0.2, exposure: 1.08, lamps: 0.35, stars: 0.12,
  },
  {
    top: '#2f7bd6', horizon: '#b3d9f7', fog: '#bfdcf5', sun: '#fff3df', sunPower: 3.2, above: '#d4ecff', below: '#a9c4c4', fill: 1.2,
    cloud: '#f7fbff', cloudGlow: 0.16, exposure: 1.1, lamps: 0, stars: 0,
  },
  {
    top: '#33407e', horizon: '#ff9358', fog: '#e69b78', sun: '#ff9149', sunPower: 2.5, above: '#9180c4', below: '#c98a64', fill: 0.95,
    cloud: '#ffb391', cloudGlow: 0.22, exposure: 1.1, lamps: 0.8, stars: 0.06,
  },
  {
    top: '#040818', horizon: '#1b2a52', fog: '#141d3a', sun: '#a3bbff', sunPower: 0.95, above: '#3a4d8a', below: '#161c36', fill: 0.78,
    cloud: '#8390b6', cloudGlow: 0.12, exposure: 1.15, lamps: 1, stars: 1,
  },
];

/** Quanto ogni stagione tinge orizzonte e foschia: rosa in primavera, azzurra d'inverno. */
export const SEASON_TINT: readonly { tint: string; amount: number }[] = [
  { tint: '#ffd3e3', amount: 0.1 },
  { tint: '#d4f0ff', amount: 0.05 },
  { tint: '#ffc184', amount: 0.13 },
  { tint: '#dce8ff', amount: 0.24 },
];
