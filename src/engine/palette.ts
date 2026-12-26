import type { ProjectTheme, ThemeOverride } from '../types/project';

/** Matematica OKLCH e costruzione delle tre bande tonali. Nessuna dipendenza da Three.js. */

export interface Oklch {
  l: number;
  c: number;
  h: number;
}
export type Rgb = [number, number, number];

const OKLCH_RE = /oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)/i;

export function parseOklch(css: string): Oklch {
  const match = OKLCH_RE.exec(css);
  if (!match) return { l: 0.7, c: 0, h: 0 };
  const l = Number(match[1]) / (match[2] === '%' ? 100 : 1);
  return { l, c: Number(match[3]), h: Number(match[4]) };
}

export function formatOklch({ l, c, h }: Oklch): string {
  return `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)})`;
}

function toOklab({ l, c, h }: Oklch): Rgb {
  const rad = (h * Math.PI) / 180;
  return [l, c * Math.cos(rad), c * Math.sin(rad)];
}

/** OKLCH -> sRGB lineare, senza clamp (i valori fuori 0-1 sono fuori gamut). */
export function oklchToLinear(color: Oklch): Rgb {
  const [L, a, b] = toOklab(color);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function linearToOklch([r, g, b]: Rgb): Oklch {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: (h + 360) % 360 };
}

/**
 * La tinta con cui un colore arretra: scura, e mai del tutto satura. Un giallo scurito e basta diventa verde oliva: lo si porta verso l'ocra, come farebbe un pennello.
 */
export function recede({ c, h }: Oklch): Oklch {
  return { l: 0.4, c: Math.min(c, 0.13), h: h > 70 && h < 115 ? h - 34 : h };
}

const srgbToLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export function hexToLinear(hex: string): Rgb {
  const n = Number.parseInt(hex.replace('#', '').slice(0, 6), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}

export function linearToHex(rgb: Rgb): string {
  const channel = (v: number): string =>
    Math.round(linearToSrgb(Math.min(1, Math.max(0, v))) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${rgb.map(channel).join('')}`.toUpperCase();
}

export const hexToOklch = (hex: string): Oklch => linearToOklch(hexToLinear(hex));

/** sRGB lineare -> Display-P3 lineare, solo per il test di gamut. */
function linearToP3([r, g, b]: Rgb): Rgb {
  return [
    0.8224619687 * r + 0.1775380313 * g,
    0.0331941989 * r + 0.9668058011 * g,
    0.0170826307 * r + 0.0723974407 * g + 0.9105199286 * b,
  ];
}

const inGamut = (rgb: Rgb): boolean => rgb.every((v) => v >= -0.0005 && v <= 1.0005);

/** Riduce il croma finché il colore entra nel gamut, senza toccare luminosità e tinta. */
export function fitGamut(color: Oklch, wide: boolean): Rgb {
  const test = (c: number): Rgb => oklchToLinear({ ...color, c });
  const ok = (rgb: Rgb): boolean => inGamut(wide ? linearToP3(rgb) : rgb);
  let rgb = test(color.c);
  if (!ok(rgb)) {
    let lo = 0;
    let hi = color.c;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (ok(test(mid))) lo = mid;
      else hi = mid;
    }
    rgb = test(lo);
  }
  return wide ? rgb : [Math.max(0, rgb[0]), Math.max(0, rgb[1]), Math.max(0, rgb[2])];
}

// ------------------------------------------------------------------ slot materiali

/** Ogni superficie dell'artefatto indica uno slot, non un colore: cambiare tema ricolora tutto. */
export const SLOTS = [
  'body',
  'chalk',
  'accent',
  'secondary',
  'steel',
  'gunmetal',
  'rubber',
  'copper',
  'tint1',
  'tint2',
  'tint3',
  'glow',
  'signal',
  'glass',
  'cream',
  'board',
] as const;
export type SlotName = (typeof SLOTS)[number];
export const slotIndex = (slot: SlotName): number => SLOTS.indexOf(slot);

export interface ToneBands {
  lit: Rgb;
  mid: Rgb;
  shade: Rgb;
}

export type EngineTheme = Pick<ProjectTheme, 'inkHex' | 'tints'> & ThemeOverride;

/** Avvicina una tinta a un'altra lungo l'arco più corto. */
function hueToward(from: number, to: number, amount: number): number {
  const delta = ((to - from + 540) % 360) - 180;
  return (from + delta * amount + 360) % 360;
}

/**
 * Le ombre di un anime non sono il colore scurito: scivolano verso una tinta fredda comune.
 * È questo che tiene insieme materiali diversi sotto la stessa luce.
 */
function bandsFor(color: Oklch, shadowHue: number, wide: boolean, contrast = 1): ToneBands {
  const neutral = color.c < 0.03;
  const mid: Oklch = {
    l: color.l * (1 - 0.21 * contrast),
    c: neutral ? color.c + 0.022 : color.c * 0.98,
    h: neutral ? shadowHue : hueToward(color.h, shadowHue, 0.1),
  };
  const shade: Oklch = {
    l: color.l * (1 - 0.46 * contrast),
    c: neutral ? color.c + 0.045 : color.c * 0.82,
    h: neutral ? shadowHue : hueToward(color.h, shadowHue, 0.24),
  };
  return { lit: fitGamut(color, wide), mid: fitGamut(mid, wide), shade: fitGamut(shade, wide) };
}

export function buildPalette(theme: EngineTheme, wide: boolean): ToneBands[] {
  const accent = parseOklch(theme.accentOklch);
  const secondary = parseOklch(theme.secondaryOklch);
  const bg = parseOklch(theme.bgOklch);
  const shadowHue = bg.c > 0.005 ? bg.h : 280;

  const base: Record<SlotName, Oklch> = {
    body: { l: 0.36, c: 0.03, h: shadowHue },
    chalk: { l: 0.965, c: 0.008, h: 90 },
    accent,
    secondary,
    steel: { l: 0.82, c: 0.015, h: shadowHue },
    gunmetal: { l: 0.52, c: 0.025, h: shadowHue },
    rubber: { l: 0.24, c: 0.02, h: shadowHue },
    copper: { l: 0.74, c: 0.13, h: 58 },
    tint1: parseOklch(theme.tints[0]),
    tint2: parseOklch(theme.tints[1]),
    tint3: parseOklch(theme.tints[2]),
    glow: { l: Math.max(accent.l, 0.72), c: accent.c, h: accent.h },
    signal: { l: 0.64, c: 0.24, h: 27 },
    glass: { l: 0.9, c: 0.04, h: 220 },
    cream: { l: 0.91, c: 0.045, h: 88 },
    board: { l: 0.42, c: Math.max(0.08, secondary.c), h: secondary.c > 0.03 ? secondary.h : accent.h },
  };
  // I materiali scuri hanno poca escursione: senza contrasto extra le bande spariscono.
  return SLOTS.map((slot) => bandsFor(base[slot], shadowHue, wide, slot === 'rubber' || slot === 'body' ? 1.15 : 1));
}

/** Da un pixel qualsiasi del desktop a un tema completo (usato dal contagocce). */
export function themeFromHex(hex: string): ThemeOverride {
  const picked = hexToOklch(hex);
  const accent: Oklch = {
    l: Math.min(0.86, Math.max(0.62, picked.l)),
    c: picked.c < 0.025 ? picked.c : Math.max(0.15, picked.c),
    h: picked.h,
  };
  const rim = fitGamut({ ...accent, l: Math.max(0.7, accent.l) }, false);
  const peak = Math.max(...rim, 0.001);
  return {
    accentHex: linearToHex(fitGamut(accent, false)),
    accentOklch: formatOklch(accent),
    secondaryOklch: formatOklch({ l: 0.9, c: accent.c * 0.45, h: (accent.h + 150) % 360 }),
    bgOklch: formatOklch({ l: 0.13, c: Math.min(0.03, accent.c * 0.15), h: accent.h }),
    hdrRimRgb: rim.map((v) => Number((0.2 + (v / peak) * 1.6).toFixed(2))) as [number, number, number],
  };
}
