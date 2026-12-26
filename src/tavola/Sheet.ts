import { clamp, Spring } from '../engine/physics';
import { CAP, composeTitle, type FittedLine, type Measure } from '../engine/title/fit';
import type { ProjectEntry } from '../types/project';
import { remNow } from '../worlds/freeArea';
import { type Box, type Cell, dive, Grid, RESTING, type Size, stageIn, type StillFrame, stillOnStage, TAN, type View, visibleBox } from './layout';
import { PagePrinter, type Print } from './PagePrinter';

/**
 * Il regista della tavola indice: riquadri a molla, pennello, tuffo della camera e vignetta viva.
 * React gli dà gli elementi e il testo; lui, a ogni fotogramma, li mette al loro posto e fa stampare la pagina.
 */

export type SheetPhase = 'closed' | 'opening' | 'open' | 'entering';

/** Il titolo di una vignetta, composto alla misura di riposo: poi cresce insieme al suo riquadro. */
export interface Lettering {
  lines: FittedLine[];
  height: number;
}

export interface SheetElements {
  layer: HTMLElement;
  canvas: HTMLCanvasElement;
  /** Riquadro vuoto messo dal CSS: è lo spazio della tavola. */
  frame: HTMLElement;
  /** Ciò che segue la camera: pulsanti e linguette. */
  page: HTMLElement;
  items: readonly HTMLElement[];
  tabs: readonly HTMLElement[];
}

export interface SheetHooks {
  /** Il palco: è grande come lo schermo, e si infila nella vignetta viva. */
  stage(): HTMLElement | null;
  measure: Measure;
  /** La vignetta sotto la mano è cambiata. `isChosen` è falso quando la tavola si apre su quella del progetto in scena. */
  onFocus(index: number, isChosen: boolean): void;
  onTitles(titles: readonly Lettering[]): void;
  /** Scarica e costruisce oggetto e set di un progetto, senza toccare la scena. */
  prepare(project: ProjectEntry): Promise<void>;
  /** Porta in scena un progetto; risolve quando il palco l'ha disegnato. */
  perform(project: ProjectEntry, direction: 1 | -1): Promise<void>;
  /** Una vignetta ha appena preso vita. */
  onAlive(): void;
  /** La camera si tuffa in una vignetta. */
  onDive(): void;
  /** Quanto è grande il palco sullo schermo: disegnare più pixel di così non serve. */
  onScale(k: number): void;
  /** Il tuffo sta per finire: tornano i comandi della base. */
  onLanding(project: ProjectEntry): void;
  /** Il palco vero è di nuovo in vista: torna il titolo. */
  onArrival(): void;
}

/** Durate in secondi. */
const OPENING = 0.78;
const ENTERING = 0.6;
/** Quanto ci si ferma su una vignetta prima che prenda vita. */
const DWELL = 0.34;
/** Quanto ci mettono i punti del retino a bucare la stampa, e a richiudersi. */
const PUNCH = 0.17;
const PRINTING = 0.85;
/** Vita di una pennellata. */
const WET = 1.5;
/** Raggio di una macchia nel campo del colore, in pixel: quella che si vede è circa la metà. */
const BRUSH = 104;
const MAX_DABS = 90;
/** Disegni al secondo del tratto a mano. */
const REDRAWS = 5;
const PAPER = [0.945, 0.927, 0.894] as const;
const INK = [0.036, 0.036, 0.044] as const;

const FLOOD = { stiffness: 58, damping: 13.5 } as const;
const HOP = { stiffness: 300, damping: 15 } as const;
const MARK = { stiffness: 420, damping: 30 } as const;
/** Quanto l'oggetto salta fuori dal riquadro scelto. */
const LEAP = 0.11;
/** Il colore versato arriva fuori registro e ci torna a scatti, un dodicesimo di secondo l'uno. In punti di retino. */
const SLIPS = [1.3, 1.3, 1.3, 1.3, 0.4, 0.4] as const;
const SLIP_STEP = 1 / 12;
/** Larghezza minima delle lettere, sull'asse `wdth`: più strette di così il contorno a china le impasta in una macchia sola. */
const NARROWEST = 72;

interface Panel {
  readonly project: ProjectEntry;
  readonly accent: readonly [number, number, number];
  readonly flood: Spring;
  readonly hop: Spring;
  readonly mark: Spring;
  /** Da dove si versa il colore, in frazioni del riquadro: lo segue mentre si allarga. */
  origin: { x: number; y: number };
  /** Secondi da quando il colore è stato versato. */
  poured: number;
  /** 1 = buco sul palco. */
  live: number;
  /** Secondi dall'inizio della sua stampa; negativo = aspetta il suo turno. */
  age: number;
  isLoaded: boolean;
}

const channels = (hex: string): [number, number, number] => {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
};
/** Quanto il colore di una vignetta è ancora fuori registro. */
const slipAt = ({ poured }: Panel): number => SLIPS[Math.floor(poured / SLIP_STEP)] ?? 0;
const smooth = (t: number): number => t * t * (3 - 2 * t);
const easeOut = (t: number): number => smooth(t) * 0.35 + (1 - (1 - t) ** 3.2) * 0.65;
const easeIn = (t: number): number => smooth(t) * 0.45 + t ** 2.6 * 0.55;

export class Sheet {
  private grid!: Grid;
  /** La stessa griglia senza nessuna vignetta scelta: dà ai titoli la misura di partenza. */
  private rest!: Grid;
  private readonly panels: Panel[];
  private printer: PagePrinter | null = null;
  private titles: Lettering[] = [];
  private phase: SheetPhase = 'closed';
  private screen: Size = { width: 1, height: 1 };
  /** La densità dello schermo per cui è stampata la pagina. */
  private density = 1;
  private still: StillFrame = { x: 0, y: 0, height: 1 };
  private pad = 10;
  private view: View = RESTING;
  /** 0 = dentro la vignetta `lead`, 1 = tavola intera. */
  private progress = 0;
  private from = 0;
  private clock = 0;
  private lead = 0;
  /** La vignetta da cui si è usciti: «Torna» riporta lì, anche se intanto il palco ha dato vita ad altre. */
  private home = 0;
  /** Il progetto che il palco sta mostrando, e la vignetta in cui lo si vede. */
  private onStage = 0;
  private alive: number | null = null;
  private canLive = false;
  private ticket = 0;
  private calling: number | null = null;
  private dwell = 0;
  private calm = 0;
  private scale = 1;
  private isKeyed = false;
  private hasLanded = false;
  private hasArrived = false;
  private readonly dabs: { x: number; y: number; age: number; size: number }[] = [];
  private readonly timers: { left: number; done(): void }[] = [];
  private raf = 0;
  private last = 0;
  private time = 0;
  private drawing = -1;
  private isDirty = true;

  constructor(
    projects: readonly ProjectEntry[],
    private readonly elements: SheetElements,
    private readonly hooks: SheetHooks,
    private readonly options: { folder: string; reducedMotion: boolean },
  ) {
    this.panels = projects.map((project) => ({
      project,
      accent: channels(project.theme.accentHex),
      flood: new Spring(FLOOD),
      hop: new Spring(HOP),
      mark: new Spring(MARK),
      origin: { x: 0.5, y: 0.5 },
      poured: Infinity,
      live: 0,
      age: 0,
      isLoaded: false,
    }));
    elements.canvas.addEventListener('webglcontextlost', this.onContextLost);
    elements.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  get isOpen(): boolean {
    return this.phase === 'opening' || this.phase === 'open';
  }

  /** La tavola copre ancora il palco, anche se i comandi della base sono già tornati. */
  get isCovering(): boolean {
    return this.phase !== 'closed';
  }

  get focused(): number {
    return this.grid?.current ?? this.lead;
  }

  // ------------------------------------------------------------------ misure

  /** Rilegge dalla pagina lo spazio a disposizione e ricompone i titoli. */
  resize(): void {
    if (this.phase === 'closed') return;
    const { layer, frame } = this.elements;
    const { clientWidth: width, clientHeight: height } = layer;
    if (width < 1 || height < 1) return;
    this.screen = { width, height };
    this.still = stillOnStage({ ...this.screen, rem: remNow() });
    const isTall = height > width;
    if (!this.grid || this.grid.isTall !== isTall) {
      const projects = this.panels.map(({ project }) => project);
      const focused = this.focused;
      this.grid = new Grid(projects, isTall);
      this.rest = new Grid(projects, isTall);
      this.grid.focus(focused, true);
    }
    const box: Box = { x: frame.offsetLeft, y: frame.offsetTop, w: frame.offsetWidth, h: frame.offsetHeight };
    const gutter = clamp(width * 0.0072, 7, 15);
    this.pad = isTall ? 8 : clamp(width * 0.0085, 9, 18);
    this.grid.resize(box, gutter);
    this.rest.resize(box, gutter);
    this.density = window.devicePixelRatio;
    this.printer?.resize(width, height, Math.min(2, this.density || 1));
    this.titles = this.panels.map(({ project }, i) => this.letter(project, this.rest.cells[i]!));
    this.hooks.onTitles(this.titles);
    this.isDirty = true;
  }

  private letter(project: ProjectEntry, cell: Cell): Lettering {
    // Più la vignetta è bassa, più il titolo se ne prende.
    const small = clamp((220 - cell.h) / 120, 0, 1);
    const tall = cell.h * (this.grid.isTall ? 0.36 : 0.25 + small * 0.17);
    const { w } = this.band(cell, tall);
    // Nelle vignette strette il titolo si prende tutta la riga, nelle altre lascia vedere il disegno.
    const wide = this.grid.isTall ? w * 0.92 : Math.max(w * 0.74, Math.min(w * 0.97, cell.h * 0.72));
    // Sul lato B le lettere sono staccate e storte: occupano un po' più di quanto misura la parola.
    const slack = project.mode === 'bsides' ? 0.9 : 1;
    const lines = composeTitle(project.title, project.titleLines, wide * slack, tall, this.hooks.measure, { narrowest: NARROWEST + small * 10 });
    const last = lines.at(-1)!;
    return { lines, height: last.y + last.size * CAP };
  }

  /** La fascia in basso dove sta scritto il titolo: dove comincia e quanto è larga, tolte le punte rifilate dalla pagina. */
  private band(cell: Cell, height: number): { x: number; bottom: number; w: number } {
    const { frame } = this.grid;
    const bottom = cell.y + cell.h - this.pad * 1.15;
    const lean = (y: number): number => (cell.y + cell.h / 2 - y) * TAN * cell.slant;
    const [high, low] = [lean(bottom - height), lean(bottom)];
    const left = Math.max(frame.x, cell.x + Math.max(high, low)) + this.pad;
    const right = Math.min(frame.x + frame.w, cell.x + cell.w + Math.min(high, low)) - this.pad;
    return { x: left, bottom, w: Math.max(1, right - left) };
  }

  // ------------------------------------------------------------------ apertura e chiusura

  /** Il palco 3D si può infilare in una vignetta (dipinge da sé il set, e non è fermo). */
  setLive(canLive: boolean): void {
    if (this.canLive === canLive) return;
    this.canLive = canLive;
    this.dwell = 0;
    if (this.phase === 'closed') return;
    if (!canLive) {
      this.recall();
      this.alive = null;
      this.placeStage(null);
      // Il tuffo è già cominciato: la vignetta scelta va in scena anche senza 3D.
      if (this.phase === 'entering' && this.lead !== this.onStage) void this.bring(this.lead);
    } else if (this.phase === 'open' && this.focused === this.onStage) this.wake(this.onStage);
    this.isDirty = true;
  }

  /** Dalla base alla tavola: la camera arretra dalla vignetta del progetto in scena. */
  open(index: number): void {
    const wasClosed = this.phase === 'closed';
    if (this.isOpen) return;
    // Ripensandoci a metà tuffo la tavola è ancora quella: se il palco sta preparando la vignetta scelta va avanti, e si esce sempre da dove si era entrati.
    if (wasClosed || this.hasLanded) this.home = index;
    this.isKeyed = false;
    this.setPhase('opening');
    if (wasClosed) {
      this.lead = this.onStage = index;
      this.startPrinter();
      this.resize();
      this.grid.focus(index, true);
      const center = (i: number): [number, number] => {
        const { x, y, w, h } = this.grid.cells[i]!;
        return [x + w / 2, y + h / 2];
      };
      const [cx, cy] = center(index);
      const order = this.panels.map((panel, i) => {
        const [x, y] = center(i);
        return { panel, i, far: Math.hypot(x - cx, y - cy) / Math.max(this.screen.width, this.screen.height) };
      });
      // Si stampa a onda, partendo dalla vignetta da cui si esce.
      for (const { panel, i, far } of order.sort((a, b) => a.far - b.far)) {
        panel.age = this.options.reducedMotion || i === index ? PRINTING : -0.08 - far * 0.5;
        panel.live = i === index ? 1 : 0;
        panel.flood.snap(i === index ? 1 : 0);
        panel.hop.snap(0);
        panel.mark.snap(0);
        panel.origin = { x: 0.5, y: 0.5 };
        void this.load(panel);
      }
      this.alive = this.canLive ? index : null;
      this.view = dive(this.grid.cells[index]!, this.grid.frame, this.screen, this.border)(0);
      this.progress = 0;
      this.hooks.onFocus(index, false);
    }
    this.from = this.progress;
    this.clock = 0;
    this.hasLanded = this.hasArrived = false;
    this.start();
  }

  /** Dentro una vignetta: la camera ci si tuffa, e se il palco non mostra ancora quel progetto intanto si vede dipinta. Senza dire quale, si torna in quella da cui si era usciti. */
  enter(index = this.home): void {
    if (!this.isOpen) return;
    this.setPhase('entering');
    this.lead = index;
    this.select(index);
    this.hooks.onDive();
    this.hooks.onScale((this.scale = 1));
    this.from = this.progress;
    this.clock = 0;
    this.hasLanded = this.hasArrived = false;
    if (this.onStage !== index || this.calling === index) void this.bring(index);
    else {
      // Se il palco stava preparando un'altra vignetta, lascia stare: si resta su questa.
      this.recall();
      if (this.canLive) this.alive = index;
    }
  }

  /** Via la tavola, senza passaggi: il palco ha altro da mostrare. Se stava ancora preparando la vignetta scelta, ce lo porta chi la toglie. */
  dismiss(): void {
    if (this.phase === 'closed') return;
    if (!this.hasLanded) this.hooks.onLanding(this.panels[this.onStage]!.project);
    if (!this.hasArrived) this.hooks.onArrival();
    this.finish();
  }

  private finish(): void {
    this.recall();
    this.setPhase('closed');
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.alive = null;
    this.dabs.length = 0;
    this.placeStage(null);
    this.hooks.onScale((this.scale = 1));
    for (const { done } of this.timers.splice(0)) done();
  }

  private setPhase(phase: SheetPhase): void {
    this.phase = phase;
    this.elements.layer.dataset.phase = phase;
  }

  private startPrinter(): void {
    const { layer, canvas } = this.elements;
    if (this.printer || layer.dataset.plain === 'true') return;
    try {
      this.printer = new PagePrinter(canvas, this.options.folder, Math.min(screen.width, screen.height) < 700);
    } catch (error) {
      console.warn('[cell-break] la tavola non si può stampare, resta a colori', error);
      this.usePlain();
    }
  }

  private usePlain(): void {
    this.printer = null;
    this.elements.layer.dataset.plain = 'true';
    this.isDirty = true;
  }

  /** Il sistema si è ripreso la scheda grafica: intanto restano le immagini a colori. Senza `preventDefault` il browser non la restituirebbe più. */
  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.usePlain();
  };

  /** Di ciò che c'era non è rimasto niente: si ristampa da capo. */
  private readonly onContextRestored = (): void => {
    delete this.elements.layer.dataset.plain;
    if (this.phase === 'closed') return;
    this.startPrinter();
    this.resize();
    for (const panel of this.panels) void this.load(panel);
  };

  private async load(panel: Panel): Promise<void> {
    await this.printer?.load(panel.project.artifact);
    panel.isLoaded = true;
    this.isDirty = true;
  }

  // ------------------------------------------------------------------ scelta

  /** Il puntatore, in pixel dello schermo: passa il pennello e sceglie la vignetta che ha sotto. */
  point(x: number, y: number): number | null {
    const at = { x: (x - this.view.x) / this.view.k, y: (y - this.view.y) / this.view.k };
    this.paint(at.x, at.y);
    const index = this.grid.at(at.x, at.y);
    if (index !== null && (this.phase === 'open' || (this.phase === 'opening' && this.progress > 0.75))) this.select(index, at);
    return index;
  }

  /** Il pennello si alza: la prossima pennellata non parte da qui. */
  lift(): void {
    this.lastDab = null;
  }

  private lastDab: { x: number; y: number } | null = null;

  private paint(x: number, y: number): void {
    if (this.options.reducedMotion || !this.isOpen) return;
    const from = this.lastDab ?? { x, y };
    const reach = Math.hypot(x - from.x, y - from.y);
    if (this.lastDab && reach < 5) return;
    const steps = Math.min(12, Math.max(1, Math.ceil(reach / 24)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      // Più la mano è svelta, più il pennello si assottiglia.
      this.dabs.push({ x: from.x + (x - from.x) * t, y: from.y + (y - from.y) * t, age: 0, size: BRUSH * (1 - Math.min(0.28, reach / 900)) });
    }
    if (this.dabs.length > MAX_DABS) this.dabs.splice(0, this.dabs.length - MAX_DABS);
    this.lastDab = { x, y };
    this.isDirty = true;
  }

  /** `at` c'è se a scegliere è il puntatore: il colore si versa da lì. */
  select(index: number, at?: { x: number; y: number }): void {
    this.isKeyed = at === undefined;
    if (index === this.grid.current) return;
    const { reducedMotion } = this.options;
    const { x, y, w, h } = this.grid.cells[index]!;
    const panel = this.panels[index]!;
    if (panel.flood.value < 0.05) {
      panel.origin = at ? { x: (at.x - x) / w, y: (at.y - y) / h } : { x: 0.5, y: 0.62 };
      if (!reducedMotion) panel.poured = 0;
    }
    this.grid.focus(index, reducedMotion);
    this.dwell = 0;
    this.isDirty = true;
    this.hooks.onFocus(index, true);
  }

  move(dx: number, dy: number): void {
    if (this.phase === 'open' || this.phase === 'opening') this.select(this.grid.neighbour(this.focused, dx, dy));
  }

  // ------------------------------------------------------------------ vignetta viva

  private wake(index: number): void {
    this.alive = index;
    this.hooks.onAlive();
  }

  /** Il palco non aspetta più il progetto che stava preparando. */
  private recall(): void {
    this.ticket++;
    this.calling = null;
  }

  /** Porta sul palco il progetto di una vignetta. Finché non è pronto, nell'altra il palco continua a girare. */
  private async bring(index: number): Promise<void> {
    if (this.calling === index) return;
    this.calling = index;
    const ticket = ++this.ticket;
    const isStale = (): boolean => ticket !== this.ticket || this.phase === 'closed';
    const { project } = this.panels[index]!;
    if (this.canLive) await this.hooks.prepare(project);
    if (isStale()) return;
    // Prima di cambiare scena la vignetta di prima torna stampata.
    if (this.alive !== null) {
      this.alive = null;
      await this.after(PUNCH);
      if (isStale()) return;
    }
    const direction = index < this.onStage ? -1 : 1;
    this.onStage = index;
    await this.hooks.perform(project, direction);
    if (isStale()) return;
    this.calling = null;
    if (this.canLive) this.wake(index);
  }

  private after(seconds: number): Promise<void> {
    return new Promise((done) => this.timers.push({ left: seconds, done }));
  }

  // ------------------------------------------------------------------ fotogramma

  private start(): void {
    if (this.raf !== 0) return;
    this.last = performance.now();
    this.render();
    this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    // Passando a un monitor di densità diversa le dimensioni CSS non cambiano: l'observer non se ne accorge.
    if (this.density !== window.devicePixelRatio) this.resize();
    const dt = clamp((now - this.last) / 1000, 0, 1 / 20);
    this.last = now;
    this.step(dt);
    if (this.phase !== 'closed') this.render();
  };

  private step(dt: number): void {
    this.time += dt;
    for (const timer of this.timers) timer.left -= dt;
    const due = this.timers.filter(({ left }) => left <= 0);
    for (const timer of due) {
      this.timers.splice(this.timers.indexOf(timer), 1);
      timer.done();
    }
    this.advance(dt);
    if (this.grid.step(dt)) {
      this.isDirty = true;
      this.calm = 0;
    } else this.calm += dt;
    this.settle(dt);

    const { reducedMotion } = this.options;
    const { focused } = this;
    this.panels.forEach((panel, i) => {
      const { flood, hop, mark } = panel;
      const isChosen = i === focused && this.phase !== 'opening';
      flood.target = isChosen || i === this.alive || i === this.onStage && this.phase !== 'open' ? 1 : 0;
      hop.target = isChosen && this.phase === 'open' && this.onStage !== i && !reducedMotion ? LEAP : 0;
      mark.target = isChosen && this.isKeyed && this.phase === 'open' ? 1 : 0;
      const hole = i === this.alive || (!this.canLive && i === this.onStage && this.progress < 0.01 && this.phase === 'entering') ? 1 : 0;
      const live = clamp(panel.live + Math.sign(hole - panel.live) * (reducedMotion ? 1 : dt / PUNCH), 0, 1);
      if (reducedMotion) {
        flood.snap(flood.target);
        mark.snap(mark.target);
      }
      const before = slipAt(panel);
      panel.poured += dt;
      if (before !== slipAt(panel)) this.isDirty = true;
      if (live !== panel.live || !flood.settled || !hop.settled || !mark.settled) this.isDirty = true;
      panel.live = live;
      flood.step(dt);
      hop.step(dt);
      mark.step(dt);
      if (panel.age < 0 || (panel.isLoaded && panel.age < PRINTING)) {
        panel.age += dt;
        this.isDirty = true;
      }
    });

    for (const dab of this.dabs) dab.age += dt;
    if (this.dabs.length > 0) this.isDirty = true;
    while (this.dabs[0] && this.dabs[0].age > WET) this.dabs.shift();

    const drawing = reducedMotion ? 0 : Math.floor(this.time * REDRAWS) % 41;
    if (drawing !== this.drawing) this.isDirty = true;
    this.drawing = drawing;

    if (this.phase !== 'entering') return;
    const { live, project } = this.panels[this.lead]!;
    if (!this.hasLanded && this.progress < 0.3) {
      this.hasLanded = true;
      this.hooks.onLanding(project);
    }
    if (this.hasLanded && !this.hasArrived && live > 0.6) {
      this.hasArrived = true;
      this.hooks.onArrival();
    }
    if (this.progress === 0 && live === 1) this.finish();
  }

  private advance(dt: number): void {
    if (this.phase !== 'opening' && this.phase !== 'entering') return;
    this.clock += dt;
    this.isDirty = true;
    const isOpening = this.phase === 'opening';
    const t = this.options.reducedMotion ? 1 : clamp(this.clock / (isOpening ? OPENING : ENTERING), 0, 1);
    this.progress = t === 1 ? (isOpening ? 1 : 0) : this.from + ((isOpening ? 1 : 0) - this.from) * (isOpening ? easeOut(t) : easeIn(t));
    if (t === 1 && isOpening) this.setPhase('open');
  }

  /** A tavola ferma: la vignetta su cui ci si sofferma prende vita, e il palco disegna solo i pixel che servono. */
  private settle(dt: number): void {
    if (this.phase !== 'open') return;
    const { focused } = this;
    if (this.onStage === focused) {
      if (this.canLive && this.alive === null && this.calling === null) this.wake(focused);
      // La mano è tornata indietro mentre un altro progetto si preparava.
      else if (this.calling !== null && this.calling !== focused) this.recall();
    } else if (this.canLive || this.options.reducedMotion) {
      this.dwell += dt;
      if (this.canLive && this.dwell > DWELL) void this.bring(focused);
    }
    if (this.alive === null || this.calm < 0.3) return;
    const { k } = stageIn(this.grid.cells[this.alive]!, this.grid.frame, RESTING, this.screen, this.still);
    if (Math.abs(k / this.scale - 1) > 0.12) this.hooks.onScale((this.scale = k));
  }

  private get border(): number {
    return clamp(this.screen.height * 0.0034, 2, 4.2);
  }

  private render(): void {
    if (!this.isDirty) return;
    this.isDirty = false;
    const { grid, screen, panels } = this;
    const dots = clamp(screen.height * 0.0056, 4.3, 7);
    this.view = this.progress >= 1 ? RESTING : dive(grid.cells[this.lead]!, grid.frame, screen, this.border)(this.progress);
    this.placeItems();
    this.placeStage(this.canLive ? this.alive : null);

    const prints = panels.map((panel, i): Print => {
      const cell = grid.cells[i]!;
      const reach = Math.hypot(cell.w + cell.h * TAN, cell.h) + 80;
      const slip = slipAt(panel) * dots;
      return {
        artifact: panel.project.artifact,
        cell,
        still: this.stillIn(i),
        flood: { x: cell.x + panel.origin.x * cell.w, y: cell.y + panel.origin.y * cell.h, r: clamp(panel.flood.value, 0, 1.1) * reach },
        slip: { x: slip, y: slip * -0.5 },
        live: panel.live,
        inked: clamp(panel.age / PRINTING, 0, 1),
        hop: Math.max(0, panel.hop.value),
        mark: clamp(panel.mark.value, 0, 1),
        accent: panel.accent,
      };
    });
    const brush: number[] = [];
    for (const { x, y, age, size } of this.dabs) {
      const grown = 1 - (1 - Math.min(1, age / 0.1)) ** 2;
      const dried = clamp((age - 0.5) / (WET - 0.5), 0, 1) ** 1.6;
      brush.push(x, y, size * grown * (1 - dried));
    }
    this.printer?.draw({
      prints,
      brush,
      view: this.view,
      frame: grid.frame,
      gutter: grid.gutter,
      border: this.border,
      dots,
      boil: this.drawing * 0.271,
      lead: this.focused,
      paper: PAPER,
      ink: INK,
    });
  }

  /** L'immagine ferma cade dove cadrebbe il palco: dal disegno alla scena vera non si muove niente. */
  private stillIn(index: number): StillFrame {
    // Le altre vignette durante il tuffo escono dallo schermo: lì conta solo la pagina.
    const view = index === this.lead ? this.view : RESTING;
    const at = stageIn(this.grid.cells[index]!, this.grid.frame, view, this.screen, this.still);
    const { x, y, height } = this.still;
    return { x: (at.x + x * at.k - view.x) / view.k, y: (at.y + y * at.k - view.y) / view.k, height: (height * at.k) / view.k };
  }

  private placeStage(index: number | null): void {
    const stage = this.hooks.stage();
    if (!stage) return;
    if (index === null) {
      // Chi non è in una vignetta resta sotto la tavola, a tutto schermo.
      if (this.phase === 'closed' || !this.canLive) stage.style.transform = '';
      return;
    }
    const { x, y, k } = stageIn(this.grid.cells[index]!, this.grid.frame, this.view, this.screen, this.still);
    stage.style.transform = k > 0.9995 ? '' : `translate(${x}px, ${y}px) scale(${k})`;
  }

  private placeItems(): void {
    const { page, items, tabs, layer } = this.elements;
    const { grid, rest, titles, view } = this;
    const isPlain = layer.dataset.plain === 'true';
    page.style.transform = view === RESTING ? '' : `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    items.forEach((item, i) => {
      const cell = grid.cells[i]!;
      const box = visibleBox(cell, grid.frame);
      item.style.transform = `translate(${box.x}px, ${box.y}px)`;
      item.style.width = `${box.w}px`;
      item.style.height = `${box.h}px`;
      const title = titles[i];
      if (title) {
        const before = this.band(rest.cells[i]!, title.height);
        const now = this.band(cell, title.height);
        const s = clamp(Math.min(cell.h / rest.cells[i]!.h, now.w / before.w), 0.5, 2.2);
        const { x, bottom } = this.band(cell, title.height * s);
        item.style.setProperty('--title', `translate(${x - box.x}px, ${bottom - box.y - title.height * s}px) scale(${s})`);
      }
      // In alto a sinistra il riquadro comincia più a destra se pende in avanti.
      const lean = (cell.h / 2) * TAN * cell.slant;
      item.style.setProperty('--tag', `${Math.max(0, cell.x + lean - box.x)}px`);
      // La vignetta da cui si arretra aspetta che il titolo 3D si sia ripiegato.
      const isEarly = i === this.lead && this.canLive && this.phase === 'opening' && this.progress < 0.42;
      item.dataset.inked = String(this.panels[i]!.age > PRINTING * 0.3 && !isEarly);
      if (isPlain) item.style.setProperty('--shape', shapeOf(cell, box));
    });
    grid.sides.forEach(({ from, to }, i) => {
      const { y, h } = grid.span(from, to);
      const tab = tabs[i];
      if (!tab) return;
      tab.style.transform = `translateY(${y}px)`;
      tab.style.height = `${h}px`;
    });
  }

  dispose(): void {
    if (this.phase !== 'closed') this.finish();
    this.recall();
    this.elements.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.elements.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.printer?.dispose();
  }
}

/** Il parallelogramma di una vignetta come ritaglio CSS, per chi non può stampare. */
function shapeOf(cell: Cell, box: Box): string {
  const lean = (cell.h / 2) * TAN * cell.slant;
  const at = (x: number, y: number): string => `${x - box.x}px ${y}px`;
  return `polygon(${at(cell.x + lean, 0)}, ${at(cell.x + cell.w + lean, 0)}, ${at(cell.x + cell.w - lean, cell.h)}, ${at(cell.x - lean, cell.h)})`;
}
