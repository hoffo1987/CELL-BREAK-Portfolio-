import { SNOW } from './colors';
import { Grid } from './grid';
import { buildIslet, ISLETS, type IsletName } from './islets';
import { FIRST_BARE, K, OPAQUE, PALETTE, paintPalette } from './kinds';
import { hash3 } from './noise';
import type { Lamp } from './pagodas';
import { pagodaFloor, slatePagoda, spire } from './pagodas';
import type { Painter } from './Pixels';
import { TIERS } from './plan';

/** I prospetti della scheda: gli stessi cubi della scena, visti di fronte e senza prospettiva, come li disegnerebbe un architetto. */

export interface Elevation {
  wide: number;
  tall: number;
  /** Riga per riga dall'alto: il tipo del primo cubo che si incontra (0 = aria), a che profondità sta e se lo coprono tutti e sei i vicini. */
  kinds: Uint8Array;
  depths: Uint8Array;
  hidden: Uint8Array;
}

/** Il blocco di cubi da disegnare e la scatola che lo contiene, estremi compresi. */
export interface Block {
  grids: readonly Grid[];
  from: readonly [x: number, y: number, z: number];
  to: readonly [x: number, y: number, z: number];
}

function blockOf(...grids: readonly Grid[]): Block {
  const [from, to] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const { cells, ox, oy, oz, sx, sz } of grids)
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === 0) continue;
      [ox + (i % sx), oy + Math.floor(i / (sx * sz)), oz + (Math.floor(i / sx) % sz)].forEach((v, axis) => {
        from[axis] = Math.min(from[axis]!, v);
        to[axis] = Math.max(to[axis]!, v);
      });
    }
  return { grids, from: from as [number, number, number], to: to as [number, number, number] };
}

/** Il prospetto di un blocco. Con `cut` si toglie ciò che sta davanti a quella profondità, da 0 (niente) a 1 (tutto tranne l'ultima fetta). */
export function elevationOf({ grids, from: [x0, y0, z0], to: [x1, y1, z1] }: Block, cut = 0): Elevation {
  const [wide, tall] = [x1 - x0 + 1, y1 - y0 + 1];
  const [kinds, depths, hidden] = [new Uint8Array(wide * tall), new Uint8Array(wide * tall).fill(255), new Uint8Array(wide * tall)];
  const front = Math.round(z1 + (z0 - z1) * cut);
  const kindAt = (x: number, y: number, z: number): number => {
    for (const g of grids) {
      const kind = g.get(x, y, z);
      if (kind !== 0) return kind;
    }
    return 0;
  };
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      for (let z = front; z >= z0; z--) {
        const kind = kindAt(x, y, z);
        if (kind === 0) continue;
        const at = (y1 - y) * wide + x - x0;
        kinds[at] = kind;
        depths[at] = front - z;
        hidden[at] = AROUND.every(([dx, dy, dz]) => OPAQUE[kindAt(x + dx, y + dy, z + dz)] === 1) ? 1 : 0;
        break;
      }
  return { wide, tall, kinds, depths, hidden };
}
const AROUND = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

const lamps: Lamp[] = [];
const once = <T>(make: () => T): (() => T) => {
  let made: T | undefined;
  return () => (made ??= make());
};
export const greatPagoda = once(() => elevationOf(blockOf(...TIERS.map((_, i) => pagodaFloor(i, lamps)), spire(lamps))));
export const smallPagoda = once(() => {
  const g = new Grid(-20, 0, -20, 40, 74, 40);
  slatePagoda(g, 0, 2, 0, lamps);
  return elevationOf(blockOf(g));
});
const blocks = new Map<IsletName, Block>();
export function isletBlock(name: IsletName): Block {
  let block = blocks.get(name);
  if (!block) blocks.set(name, (block = blockOf(buildIslet(ISLETS.find((islet) => islet.name === name)!, lamps, []))));
  return block;
}

const paints = once(paintPalette);
const GLOWING = new Set<number>([K.lanterna, K.lanternaRossa, K.grata, K.cartaRiso]);
const parse = (hex: string): number[] => [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

interface Look {
  season: number;
  /** Di notte lanterne e finestre restano accese. */
  isNight: boolean;
  /** Lato di un cubo nel disegno. */
  side?: number;
  /** Quanto scurisce a ogni cubo di profondità. */
  haze?: number;
}

/** Il prospetto con i colori di una stagione. I cubi nascosti restano caselle vuote. */
export const paintElevation = ({ wide, tall, kinds, depths, hidden }: Elevation, { season, isNight, side = 1, haze = 0.006 }: Look): Painter => (dot) => {
  const pixels = paints();
  for (let y = 0; y < tall; y++)
    for (let x = 0; x < wide; x++) {
      const at = y * wide + x;
      const kind = kinds[at]!;
      if (kind === 0) continue;
      if (hidden[at] === 1) {
        dot(x * side, y * side, HOLLOW, side, 1);
        dot(x * side, y * side + 1, HOLLOW, 1, side - 1);
        continue;
      }
      const depth = depths[at]!;
      const above = y > 0 ? depths[at - wide]! : 255;
      const chance = hash3(x, y, 0, 12);
      const isSnow = season === 3 && kind < FIRST_BARE && above > depth + 1 && chance < 0.93;
      const paint = ((season * (PALETTE.height / 4) + Math.floor(chance * 8)) * PALETTE.width + kind) * 4;
      // Ciò che sta sotto una sporgenza è in ombra, ciò che sta indietro è un po' più scuro.
      const isLit = isNight && GLOWING.has(kind);
      const shade = isLit ? 1.15 : (above < depth - 1 ? 0.66 : 1) * (1 - Math.min(0.3, depth * haze)) * (isNight ? 0.6 : 1);
      const [r, g, b] = isSnow ? parse(SNOW[(x + y) % SNOW.length]!) : pixels.subarray(paint, paint + 3);
      // La luce delle lanterne è calda, quella della notte azzurra.
      const [green, blue] = isLit ? [0.9, 0.62] : [1, isNight ? 1.25 : 1];
      dot(x * side, y * side, `rgb(${Math.min(255, r! * shade)} ${Math.min(255, g! * shade * green)} ${Math.min(255, b! * shade * blue)})`, side, side);
    }
};
/** Si legge sulla pagina chiara e su quella della notte. */
const HOLLOW = 'rgb(118 138 176 / 0.6)';
