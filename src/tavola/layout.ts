import { clamp, Spring } from '../engine/physics';
import type { PortfolioMode, ProjectEntry } from '../types/project';

/**
 * La griglia della tavola indice: file di riquadri inclinati come il taglio del sito, che si dividono la pagina a molla.
 * Tutto è in pixel della pagina a riposo; a portarli sullo schermo pensa una `View`.
 */

/** tan(14°): la stessa pendenza di `--tan`. */
export const TAN = 0.2493;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Un riquadro è un parallelogramma: `x` e `w` si misurano a metà altezza. */
export interface Cell extends Box {
  /** 1 = inclinato come il taglio, -1 = al contrario: sono le file del lato B. */
  slant: 1 | -1;
  row: number;
  column: number;
}

/** schermo = pagina * k + (x, y) */
export interface View {
  x: number;
  y: number;
  k: number;
}

const GROW = { stiffness: 230, damping: 23 } as const;
/** Quanto spazio in più si prende il riquadro sotto la mano, in larghezza e in altezza. */
const REACH = { wide: [0.72, 0.24], tall: [0.34, 0.2] } as const;
/** Al massimo cinque riquadri per fila su schermo largo; sul telefono due, e tre nell'ultima se i progetti sono dispari. */
const PER_ROW = { wide: 5, tall: 2 } as const;
/** Un po' di disordine, sempre lo stesso: in una pagina di fumetto le vignette non sono mai uguali. */
const UNEVEN = [0.16, -0.05, 0.06, -0.12, 0.02];
const ROW_HEIGHT: Record<PortfolioMode, readonly number[]> = { main: [1.1, 0.94, 1, 1.06], bsides: [1.02, 1.08] };

/** Quanti riquadri per fila. */
export function rowsOf(count: number, isTall: boolean): number[] {
  if (count <= 0) return [];
  if (isTall) {
    const rows = Array.from({ length: Math.max(1, Math.floor(count / PER_ROW.tall)) }, () => Math.min(count, PER_ROW.tall));
    if (count > PER_ROW.tall && count % PER_ROW.tall === 1) rows[rows.length - 1]! += 1;
    return rows;
  }
  const rows = Math.ceil(count / PER_ROW.wide);
  return Array.from({ length: rows }, (_, i) => Math.floor(count / rows) + (i < count % rows ? 1 : 0));
}

interface Row {
  cells: number[];
  slant: 1 | -1;
  height: number;
  spring: Spring;
}

export class Grid {
  readonly cells: Cell[] = [];
  /** Dove comincia e finisce ogni lato: ci va la linguetta col suo nome. */
  readonly sides: { mode: PortfolioMode; from: number; to: number }[] = [];
  frame: Box = { x: 0, y: 0, w: 1, h: 1 };
  gutter = 12;
  private readonly rows: Row[] = [];
  private readonly widths: { base: number; spring: Spring }[] = [];
  private focused: number | null = null;

  constructor(
    projects: readonly ProjectEntry[],
    readonly isTall: boolean,
  ) {
    let index = 0;
    for (const mode of ['main', 'bsides'] as const) {
      const side = projects.filter((project) => project.mode === mode);
      if (side.length === 0) continue;
      const from = this.rows.length;
      let taken = 0;
      rowsOf(side.length, isTall).forEach((count, r) => {
        const cells: number[] = [];
        for (let column = 0; column < count; column++) {
          // I titoli lunghi hanno vignette più larghe.
          const letters = side[taken]!.title.length;
          const base = 1 + clamp((letters - 11) / 26, -0.08, 0.3) + (isTall ? 0.5 : 1) * UNEVEN[(column + r * 2) % UNEVEN.length]!;
          this.widths.push({ base, spring: new Spring(GROW, base) });
          this.cells.push({ x: 0, y: 0, w: 0, h: 0, slant: mode === 'main' ? 1 : -1, row: this.rows.length, column });
          cells.push(index++);
          taken++;
        }
        const heights = ROW_HEIGHT[mode];
        const height = isTall ? 1 + (count === 3 ? 0.06 : 0) : heights[r % heights.length]!;
        this.rows.push({ cells, slant: mode === 'main' ? 1 : -1, height, spring: new Spring(GROW, height) });
      });
      this.sides.push({ mode, from, to: this.rows.length - 1 });
    }
  }

  resize(frame: Box, gutter: number): void {
    this.frame = frame;
    this.gutter = gutter;
    this.write();
  }

  /** Il riquadro sotto la mano si allarga, i vicini gli fanno posto. */
  focus(index: number | null, instant = false): void {
    this.focused = index;
    const [wide, tall] = REACH[this.isTall ? 'tall' : 'wide'];
    const row = index === null ? -1 : this.cells[index]!.row;
    this.widths.forEach(({ base, spring }, i) => {
      spring.target = base + (i === index ? wide : 0);
      if (instant) spring.snap(spring.target);
    });
    this.rows.forEach(({ height, spring }, r) => {
      spring.target = height + (r === row ? tall : 0);
      if (instant) spring.snap(spring.target);
    });
    if (instant) this.write();
  }

  /** Vero finché qualcosa si muove. */
  step(dt: number): boolean {
    const springs = [...this.widths, ...this.rows].map(({ spring }) => spring);
    if (springs.every((spring) => spring.settled)) return false;
    for (const spring of springs) spring.step(dt);
    this.write();
    return true;
  }

  private write(): void {
    const { frame, gutter } = this;
    const room = frame.h - gutter * (this.rows.length - 1);
    const heights = this.rows.reduce((sum, { spring }) => sum + spring.value, 0);
    let y = frame.y;
    for (const { cells, slant, spring } of this.rows) {
      const h = (room * spring.value) / heights;
      // Ai due capi la fila esce dalla pagina di mezza inclinazione: il bordo della tavola la rifila dritta.
      const lean = h * TAN;
      const free = frame.w + lean - gutter * (cells.length - 1);
      const widths = cells.reduce((sum, i) => sum + this.widths[i]!.spring.value, 0);
      let x = frame.x - lean / 2;
      for (const i of cells) {
        const w = (free * this.widths[i]!.spring.value) / widths;
        Object.assign(this.cells[i]!, { x, y, w, h, slant });
        x += w + gutter;
      }
      y += h + gutter;
    }
  }

  /** Il riquadro nel punto dato, null sui margini. Mezzo bordo bianco per parte: passando da uno all'altro non c'è un vuoto. */
  at(x: number, y: number): number | null {
    const { frame, gutter } = this;
    if (x < frame.x || x > frame.x + frame.w) return null;
    const index = this.cells.findIndex((cell) => {
      const dy = y - (cell.y + cell.h / 2);
      const dx = x - (cell.x + cell.w / 2) + dy * TAN * cell.slant;
      return Math.abs(dy) <= (cell.h + gutter) / 2 && Math.abs(dx) <= (cell.w + gutter) / 2;
    });
    return index < 0 ? null : index;
  }

  /** Il riquadro più vicino nella direzione data, partendo dal centro di quello attuale. */
  neighbour(from: number, dx: number, dy: number): number {
    const start = this.cells[from];
    if (!start) return 0;
    if (dx !== 0) return (from + dx + this.cells.length) % this.cells.length;
    const row = (start.row + dy + this.rows.length) % this.rows.length;
    const center = start.x + start.w / 2;
    return this.rows[row]!.cells.reduce((best, i) => {
      const gap = (at: number): number => Math.abs(this.cells[at]!.x + this.cells[at]!.w / 2 - center);
      return gap(i) < gap(best) ? i : best;
    });
  }

  /** La fetta verticale di pagina di una fila, per le linguette MAIN e B-SIDES. */
  span(from: number, to: number): { y: number; h: number } {
    const first = this.cells[this.rows[from]!.cells[0]!]!;
    const last = this.cells[this.rows[to]!.cells[0]!]!;
    return { y: first.y, h: last.y + last.h - first.y };
  }

  get current(): number | null {
    return this.focused;
  }
}

/** Il rettangolo che contiene la parte di un riquadro rimasta dentro la pagina. */
export function visibleBox(cell: Cell, frame: Box): Box {
  const lean = (cell.h * TAN) / 2;
  const left = Math.max(cell.x - lean, frame.x);
  const right = Math.min(cell.x + cell.w + lean, frame.x + frame.w);
  return { x: left, y: cell.y, w: right - left, h: cell.h };
}

/** Il riquadro senza le punte rifilate dal bordo della pagina: è un parallelogramma intero, e ci si può entrare. */
function wholeBox(cell: Cell, frame: Box): Box {
  const lean = (cell.h * TAN) / 2;
  const left = Math.max(cell.x, frame.x + lean);
  const right = Math.min(cell.x + cell.w, frame.x + frame.w - lean);
  return { x: left, y: cell.y, w: Math.max(1, right - left), h: cell.h };
}

export interface Size {
  width: number;
  height: number;
}

/** Il tuffo in un riquadro: `at(0)` = il riquadro copre tutto lo schermo, `at(1)` = la tavola intera. */
export function dive(cell: Cell, frame: Box, screen: Size, border: number): (progress: number) => View {
  const box = wholeBox(cell, frame);
  const k0 = Math.max((screen.width + screen.height * TAN) / (box.w - border * 2), screen.height / (box.h - border * 2)) * 1.012;
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  // Il punto che resta fermo mentre la pagina si ingrandisce: attorno a lui il centro del riquadro finisce al centro dello schermo.
  const fx = (screen.width / 2 - k0 * cx) / (1 - k0);
  const fy = (screen.height / 2 - k0 * cy) / (1 - k0);
  return (progress) => {
    // La scala cambia in proporzione, non in somma: così l'avvicinamento sembra a velocità costante.
    const k = k0 ** (1 - progress);
    return { k, x: fx * (1 - k), y: fy * (1 - k) };
  };
}

export const RESTING: View = { x: 0, y: 0, k: 1 };

/** Quanto sta la testa del soggetto sopra il centro dell'immagine ferma, in frazioni della sua altezza. */
const HEAD = 0.35;

/** Dove va messo il palco (grande come lo schermo) perché riempia la parte visibile di un riquadro, con il soggetto al centro. */
export function stageIn(cell: Cell, frame: Box, view: View, screen: Size, focus: StillFrame): View {
  const box = visibleBox(cell, frame);
  const left = Math.max(0, box.x * view.k + view.x);
  const top = Math.max(0, box.y * view.k + view.y);
  const right = Math.min(screen.width, (box.x + box.w) * view.k + view.x);
  const bottom = Math.min(screen.height, (box.y + box.h) * view.k + view.y);
  const k = Math.max((right - left) / screen.width, (bottom - top) / screen.height, 0.01);
  // Il soggetto va al centro, finché il palco copre ancora tutto il riquadro. Se è più alto del riquadro si taglia il piede, mai la testa: lì sotto c'è comunque il titolo.
  const middle = Math.min(focus.y, focus.y - focus.height * HEAD + (bottom - top) / k / 2);
  const x = clamp((left + right) / 2 - focus.x * k, right - screen.width * k, left);
  const y = clamp((top + bottom) / 2 - middle * k, bottom - screen.height * k, top);
  return { k, x, y };
}

/** Dove cade, sul palco, l'inquadratura di riferimento con cui sono fatte le immagini ferme: centro e altezza in pixel. */
export interface StillFrame {
  x: number;
  y: number;
  height: number;
}

/** La stessa posa di `.stage-poster` nel CSS: in orizzontale riempie l'altezza, sul telefono sta tra la testata e il menu. */
export function stillOnStage({ width, height }: Size): StillFrame {
  if (width > height) return { x: width / 2, y: height / 2, height };
  const size = Math.min(1.254 * width, 1.254 * (height - 310));
  return { x: width / 2, y: height / 2 - Math.max(0.05 * height, size / 2.508 + 240 - height / 2), height: size };
}
