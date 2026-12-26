import { type KindName, SEASON_TINT, SKIES, SNOW, tonesOf } from './colors';
import { clamp, hash3, noise2 } from './noise';
import type { Dot, Painter } from './Pixels';

/** I disegni della scheda, casella per casella. Luce, cieli e foglie sono gli stessi numeri che usa la scena. */

type Rgb = readonly [number, number, number];
const parse = (hex: string): Rgb => {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const css = ([r, g, b]: Rgb): string => `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`;
const blend = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** La luce di ogni ora: sole e cielo sommati. A mezzogiorno vale circa uno; la notte si alza un po', se no il disegno sparisce. */
const LIGHT = SKIES.map(({ sun, sunPower, above, fill }, hour) => {
  const [s, a] = [parse(sun), parse(above)];
  return s.map((v, i) => (((v / 255) * sunPower * 0.2 + (a[i]! / 255) * fill * 0.45) * 0.92) ** 0.8 * (hour === 3 ? 1.55 : 1)) as unknown as Rgb;
});

export interface Palette {
  /** Il cielo, 0 = in alto, 1 = all'orizzonte. */
  sky(t: number): string;
  /** Una tinta sotto la luce di quell'ora. */
  lit(hex: string, strength?: number): string;
  /** Un cubo di quel tipo: la posizione sceglie la tinta. */
  cube(kind: KindName, x: number, y: number, strength?: number): string;
  /** Come `cube`, ma d'inverno quasi sempre coperto di neve. */
  roof(kind: KindName, x: number, y: number): string;
  cloud(strength: number): string;
  star: string;
  hasLamps: boolean;
}

function paletteOf(season: number, hour: number): Palette {
  const light = LIGHT[hour]!;
  const { top, horizon, fog, cloud, lamps } = SKIES[hour]!;
  const { tint, amount } = SEASON_TINT[season]!;
  const low = blend(parse(horizon), parse(tint), amount * (hour === 3 ? 0.12 : 1));
  const lit = (hex: string, strength = 1): string => css(parse(hex).map((v, i) => Math.min(255, v * light[i]! * strength)) as unknown as Rgb);
  const cube = (kind: KindName, x: number, y: number, strength = 1): string => {
    const tones = tonesOf(kind, season);
    return lit(tones[Math.floor(hash3(x, y, 0, 5) * tones.length)]!, strength);
  };
  return {
    sky: (t) => css(blend(parse(top), low, clamp(t))),
    lit,
    cube,
    roof: (kind, x, y) => (season === 3 && hash3(x, y, 1, 5) < 0.93 ? lit(SNOW[(x + y) % SNOW.length]!) : cube(kind, x, y)),
    cloud: (strength) => css(blend(blend(parse(fog), parse(top), 0.25), parse(cloud), strength).map((v) => v * (hour === 3 ? 0.62 : 1)) as unknown as Rgb),
    star: ['#ffe2a8', '#fff3c4', '#ffb45e', '#dfe7ff'][hour]!,
    hasLamps: lamps > 0.5,
  };
}

/** Il cielo a fasce, con una riga a scacchi fra una e l'altra. */
function drawSky(dot: Dot, { sky }: Palette, wide: number, tall: number, bands = 7): void {
  for (let y = 0; y < tall; y++)
    for (let x = 0; x < wide; x++) dot(x, y, sky(Math.floor((y / tall) * bands + ((x + y) % 2) * 0.5) / (bands - 0.5)));
}

function drawStars(dot: Dot, wide: number, tall: number, seed: number): void {
  for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) if (hash3(x, y, seed, 6) > 0.972) dot(x, y, `rgb(225 232 255 / ${0.35 + hash3(x, y, seed, 7) * 0.6})`);
}

/** Il sole o la luna: un quadrato, con due crateri se è la luna. */
function drawStar(dot: Dot, { star }: Palette, x: number, y: number, size: number, isMoon: boolean): void {
  dot(x, y, star, size, size);
  if (!isMoon) return;
  dot(x + 1, y + 1, '#aab6dc');
  dot(x + size - 2, y + size - 2, '#aab6dc');
}

/** Il mare di nuvole visto di fronte: colonne di cubi, più chiare in cima. */
function drawSea(dot: Dot, { cloud }: Palette, wide: number, tall: number, high: number, seed: number): void {
  for (let x = 0; x < wide; x++) {
    const h = Math.max(1, Math.round(high * (0.35 + 0.9 * noise2(x * 0.22, seed, 8))));
    dot(x, tall - h, cloud(1));
    if (h > 1) dot(x, tall - h + 1, cloud(0.72 + 0.2 * hash3(x, seed, 0, 9)), 1, h - 1);
  }
}

/** Una nuvola nel cielo: due file di cubi. */
function drawPuff(dot: Dot, { cloud }: Palette, x: number, y: number, wide: number): void {
  dot(x + 1, y, cloud(1), wide - 3, 1);
  dot(x, y + 1, cloud(0.86), wide, 1);
}

// ------------------------------------------------------------------ i sedici giardini

export const TILE = { wide: 44, tall: 22 };
/** Dove stanno il sole e la luna nel quadretto: basso a sinistra, alto, basso a destra, alto. */
const STAR_AT = [[8, 9], [33, 2], [34, 9], [32, 2]] as const;

/** Un giardino della tabella: l'isola in piccolo, con i colori di quella stagione a quell'ora. */
export const garden = (season: number, hour: number): Painter => (dot) => {
  const palette = paletteOf(season, hour);
  const { cube, roof, lit, hasLamps } = palette;
  const { wide, tall } = TILE;
  drawSky(dot, palette, wide, tall);
  if (hour === 3) drawStars(dot, wide, 13, 1);
  const [sx, sy] = STAR_AT[hour]!;
  drawStar(dot, palette, sx, sy, 4, hour === 3);
  if (hour !== 3) drawPuff(dot, palette, 4, 4, 8);
  drawPuff(dot, palette, 34, 7, 6);

  // Un isolotto lontano, poi l'isola: prato, terra, radici.
  dot(4, 12, roof('erba', 4, 12), 4, 1);
  dot(5, 13, cube('terra', 5, 13), 2, 1);
  dot(5, 11, cube('pino', 5, 11), 2, 1);
  [[11, 22], [11, 22], [13, 18], [16, 12], [19, 5]].forEach(([from, count], row) => {
    const soil = (x: number) => (row === 1 ? 'terriccio' : hash3(x, row, 0, 4) < 0.3 ? 'rocciaGrigia' : 'terra');
    for (let x = from!; x < from! + count!; x++) dot(x, 14 + row, row === 0 ? roof('erba', x, 14) : cube(soil(x), x, 14 + row, 1 - row * 0.08));
  });

  // La pagoda: parete, tetto con le punte in su, cinque volte; poi la guglia.
  const middle = 26;
  [[3, 6], [2, 5], [2, 5], [1, 4], [1, 3]].forEach(([wall, half], floor) => {
    const y = 13 - floor * 2;
    for (let x = middle - wall!; x <= middle + wall!; x++) dot(x, y, hasLamps && (x - middle) % 2 !== 0 ? '#ffcf73' : cube('laccaRossa', x, y, 0.86));
    for (let x = middle - half!; x <= middle + half!; x++) dot(x, y - 1, roof('tegolaTurchese', x, y));
    for (const side of [-1, 1]) dot(middle + half! * side, y - 2, lit('e8b738'));
  });
  dot(middle, 1, hasLamps ? '#ffe9b0' : lit('f2c64c'));
  dot(middle, 2, lit('e8b738'), 1, 2);

  // Il ciliegio davanti, un cespuglio in fondo.
  dot(16, 12, cube('tronco', 16, 12), 1, 2);
  [[14, 4], [12, 8], [11, 10], [11, 9], [13, 5]].forEach(([from, count], row) => {
    for (let x = from!; x < from! + count!; x++)
      if (hash3(x, row, 0, 3) > 0.08) dot(x, 7 + row, cube(row < 2 ? 'ciliegioChiaro' : 'ciliegioRosa', x, row, 1.04 - row * 0.05));
  });
  dot(30, 13, cube('cespuglio', 30, 13), 2, 1);
  drawSea(dot, palette, wide, tall, 3, season * 4 + hour);
};

// ------------------------------------------------------------------ le sei inquadrature

export const VIEW = { wide: 30, tall: 20 };
export type ViewName = 'isola' | 'pagoda' | 'torii' | 'cascata' | 'zen' | 'nuvole';

const VIEWS: Record<ViewName, (dot: Dot, palette: Palette) => void> = {
  isola: () => {},
  /** Dal basso: le gronde una sopra l'altra, sempre più strette. */
  pagoda(dot, { cube, lit, hasLamps }) {
    for (let floor = 4; floor >= 0; floor--) {
      const [y, half] = [15 - floor * 3.4, 15 - floor * 2.6];
      const top = Math.round(y);
      for (let x = Math.round(15 - half * 0.52); x < 15 + half * 0.52; x++) dot(x, top + 1, hasLamps && x % 3 === 1 ? '#ffcf73' : cube('laccaRossa', x, top, 0.8), 1, 4);
      for (let x = Math.round(15 - half); x < 15 + half; x++) {
        dot(x, top, x % 2 ? lit('e8b738') : cube('legnoScuro', x, top));
        dot(x, top - 1, cube('tegolaTurchese', x, top));
      }
      for (const side of [-1, 1]) dot(Math.round(15 + side * half) - (side > 0 ? 1 : 0), top - 2, lit('f2c64c'), 1, 1);
    }
  },
  /** Il portale con il sole nel mezzo. */
  torii(dot, palette) {
    const { cube } = palette;
    drawStar(dot, palette, 12, 9, 6, false);
    for (let x = 0; x < 30; x++) dot(x, 17 + (hash3(x, 1, 1, 2) > 0.6 ? 0 : 1), cube('erba', x, 1, 0.7), 1, 3);
    for (const x of [6, 21]) dot(x, 5, cube('laccaRossa', x, 5), 3, 13);
    dot(4, 8, cube('laccaRossa', 1, 1), 22, 2);
    dot(2, 3, cube('laccaRossa', 2, 1), 26, 2);
    dot(1, 2, cube('ardesiaOmbra', 1, 1), 28, 1);
    for (const x of [0, 28]) dot(x, 1, cube('ardesiaOmbra', x, 1), 2, 1);
  },
  /** L'acqua che cade fra le rocce, fino allo stagno. */
  cascata(dot, { cube }) {
    for (let y = 3; y < 20; y++)
      for (let x = 0; x < 30; x++) {
        const isRock = Math.abs(x - 14.5) < 15 - y * 0.1 + hash3(x, y, 0, 2) && (x < 11 || x > 18);
        if (isRock) dot(x, y, y === 3 ? cube('erba', x, y) : cube(hash3(x, y, 2, 2) < 0.25 ? 'muschio' : 'rocciaMonte', x, y, 0.94 - y * 0.016));
      }
    for (let y = 2; y < 16; y++) for (let x = 11; x < 19; x++) dot(x, y, hash3(x, y >> 2, 3, 2) < 0.4 ? cube('acqua', x, y) : cube('saltoAcqua', x, y));
    for (let x = 6; x < 24; x++) dot(x, 16, cube('saltoAcqua', x, 16), 1, 1);
    for (let y = 17; y < 20; y++) for (let x = 4; x < 26; x++) dot(x, y, cube('acqua', x, y, 0.9));
  },
  /** I solchi dritti che girano attorno a due pietre, la casa da tè in fondo. */
  zen(dot, { cube, roof }) {
    for (let y = 9; y < 20; y++)
      for (let x = 0; x < 30; x++) {
        const ring = Math.min(Math.hypot(x - 8, (y - 14) * 1.3), Math.hypot(x - 22, (y - 17) * 1.3));
        dot(x, y, (ring < 5.5 ? Math.floor(ring) : y) % 2 ? cube('solcoGhiaia', x, y, 0.82) : cube('ghiaia', x, y, 1.12));
      }
    for (const [x, y, w] of [[6, 13, 4], [21, 16, 3]] as const) {
      dot(x, y - 1, roof('masso', x, y), w - 1, 1);
      dot(x, y, cube('masso', x, y, 0.6), w, 2);
    }
    // La casa: colmo e falda con le punte in su, poi carta e legno.
    dot(9, 2, roof('ardesia', 1, 1), 14, 1);
    dot(8, 3, cube('ardesia', 2, 1, 0.8), 16, 1);
    dot(6, 4, cube('ardesia', 3, 1, 0.7), 20, 1);
    for (const x of [5, 26]) dot(x, 3, cube('ardesia', x, 1, 0.7));
    for (let x = 8; x < 24; x++) dot(x, 5, x % 5 === 3 ? cube('legnoScuro', x, 4) : cube('cartaRiso', x, 4, 1.2), 1, 3);
    dot(7, 8, cube('legnoScuro', 1, 8), 18, 1);
  },
  nuvole(dot, palette) {
    drawStar(dot, palette, 4, 8, 5, false);
    drawPuff(dot, palette, 20, 3, 8);
    drawSea(dot, { ...palette, cloud: (t) => palette.cloud(t * 0.55) }, 30, 17, 5, 3);
    drawSea(dot, palette, 30, 20, 6, 11);
  },
};

export const view = (name: ViewName, season: number, hour: number): Painter => (dot) => {
  if (name === 'isola') {
    garden(season, hour)((x, y, color, w, h) => dot(x - 9, y - 1, color, w, h));
    return;
  }
  const palette = paletteOf(season, hour);
  drawSky(dot, palette, VIEW.wide, VIEW.tall);
  VIEWS[name](dot, palette);
};

// ------------------------------------------------------------------ il prato sotto le pagode

export const LAWN = { wide: 208, tall: 4 };
export const lawnOf = (season: number, hour: number): Painter => (dot) => {
  const { cube, roof } = paletteOf(season, hour);
  for (let x = 0; x < LAWN.wide; x++) {
    dot(x, 0, roof('erba', x, 0));
    dot(x, 1, cube('erba', x, 1, 0.8));
    dot(x, 2, cube('terriccio', x, 2));
    dot(x, 3, cube('terra', x, 3, 0.8));
  }
};

// ------------------------------------------------------------------ la striscia del giorno

export const HOUR = { wide: 72, tall: 40 };
/** Quota del sole o della luna a ogni ora, da 0 in alto a 1 in basso. */
export const STAR_HEIGHT = [0.5, 0.16, 0.5, 0.16] as const;

/** Un quarto di giorno: il cielo di quell'ora, le nuvole davanti e il posto vuoto dove arriverà l'astro. */
export const skyOf = (season: number, hour: number): Painter => (dot) => {
  const palette = paletteOf(season, hour);
  const { wide, tall } = HOUR;
  drawSky(dot, palette, wide, tall, 9);
  if (hour === 3) drawStars(dot, wide, 30, 2);
  drawPuff(dot, palette, 10, 7 + hour * 2, 11);
  drawPuff(dot, palette, 50, 15 - hour * 3, 13);
  drawSea(dot, { ...palette, cloud: (t) => palette.cloud(t * 0.5) }, wide, tall - 3, 7, 21 + hour);
  drawSea(dot, palette, wide, tall, 7, 31 + hour);
};
