import { Spring } from '../engine/physics';
import { atStretch, CAP, composeTitle, type Measure, STRETCH_MAX, STRETCH_MIN } from '../engine/title/fit';
import type { GlyphData } from '../engine/title/letters';
import font from './letters.json';

/**
 * La copertina: la prima cosa che si vede, finché il palco non è pronto. Nasce come una pagina di fumetto vera, un passo
 * alla volta: matita, china, colore. Ogni passo è un pezzo di caricamento finito davvero. Poi il trattino di CELL-BREAK
 * diventa un taglio, la pagina si apre in due e si rompe sul primo progetto.
 *
 * Vive in un worker: mentre il palco compila i suoi shader e tiene occupata la pagina, qui il pennello non perde un colpo.
 */

export type CoverStep = 'app' | 'engine' | 'object' | 'set' | 'frame';

/** Quante delle nove lettere sono a china quando un passo è finito. */
const INKED: Record<CoverStep, number> = { app: 2, engine: 4, object: 6, set: 8, frame: 9 };

export interface CoverDress {
  accent: string;
  /** L'oggetto del progetto, e dove sta sullo schermo in pixel CSS: dietro, quello vero è nello stesso punto. */
  figure: { url: string; x: number; y: number; width: number; height: number } | null;
}

export interface CoverBlow {
  x: number;
  y: number;
  angle: number;
}

export interface CoverHooks {
  /** Il foglio è tagliato e fermo: chi può lo rompe, da questo punto e con questa inclinazione. */
  onSheet(blow: CoverBlow): void;
  /** Le due metà cominciano a scivolare via. */
  onLeaving(): void;
  onGone(): void;
}

type Context = OffscreenCanvasRenderingContext2D;

const PAPER = '#f0ece4';
const INK = '#09090b';
/** L'azzurro delle matite da fumetto: in stampa non si vede. */
const PENCIL = '#6fb0dc';

/** La stessa inclinazione di tutto il sito. */
const TAN = 0.2493;
const SLOPE = Math.atan(TAN);
/** I bordi della fascia di colore, in frazione di larghezza a metà pagina: gli stessi del taglio della base. */
const SLAB = { wide: [0.262, 0.7], tall: [0.02, 0.86] } as const;

/** Secondi che servono per inchiostrare una lettera, e quanto aspetta la successiva. */
const INKING = 0.2;
const INK_EVERY = 0.075;
/** Secondi del colore che si stende e dell'oggetto che viene incollato. */
const COLOURING = 0.34;
const PASTING = 0.16;
/** Il taglio: il trattino si raccoglie, scatta fino ai bordi, le due metà si spostano e restano ferme un attimo. */
const CUT = { windup: 0.1, slash: 0.07, open: 0.2 } as const;
/** Le due metà che scivolano via, quando dietro non c'è nessuno che possa rompere il foglio. */
const LEAVING = 0.42;

const STRETCH_SPRING = { stiffness: 120, damping: 13 } as const;
const HALF_SPRING = { stiffness: 620, damping: 30 } as const;
/** Quanto si allarga la lettera che sta per passare a china. */
const SWELL = 34;
/** Disegni al secondo della matita. */
const REDRAWS = 7;

const glyphs = font.glyphs as unknown as Record<string, GlyphData>;
const kerning = font.kerning as unknown as Record<string, readonly [number, number, number]>;
const EM = font.unitsPerEm;

interface Letter {
  char: string;
  advance: readonly [number, number, number];
  width: readonly [number, number, number];
  rest: number;
  stretch: Spring;
  /** Posto nella parola, senza contare il trattino. */
  order: number;
  /** Da quando la china scorre su questa lettera, in secondi di copertina. */
  since: number;
  x: number;
}

interface Line {
  size: number;
  baseline: number;
  letters: Letter[];
}

const clamp = (value: number, low = 0, high = 1): number => Math.min(high, Math.max(low, value));
const easeOut = (t: number): number => 1 - (1 - clamp(t)) ** 3;
const easeIn = (t: number): number => clamp(t) ** 3;
/** Caso ripetibile, 0..1: lo stesso seme dà sempre lo stesso segno. */
const noise = (seed: number): number => {
  const value = Math.sin(seed * 12.9898 + 4.1414) * 43758.5453;
  return value - Math.floor(value);
};

const advanceOf = (char: string, next = ''): [number, number, number] => {
  const { w } = glyphs[char]!;
  const pair = kerning[char + next];
  return [0, 1, 2].map((i) => (w[i]! + (pair?.[i] ?? 0)) / EM) as [number, number, number];
};
const measure: Measure = (text) => {
  const steps = [...text].map((char, i) => advanceOf(char, text[i + 1]));
  return [steps.reduce((sum, step) => sum + step[0], 0), steps.reduce((sum, step) => sum + step[2], 0)];
};

export class Cover {
  private readonly context: Context;
  private width = 1;
  private height = 1;
  private ratio = 1;
  private lines: Line[] = [];
  /** Il trattino, che è un pezzo della linea di taglio. */
  private dash = { x: 0, y: 0, length: 1, thick: 1 };
  /** Carta, righe a matita e segni di stampa: si disegnano una volta sola. */
  private sheet: OffscreenCanvas | null = null;
  /** La pagina finita, com'era quando il taglio l'ha aperta. */
  private cutSheet: OffscreenCanvas | null = null;
  private dress: CoverDress | null = null;
  private figure: { colour: ImageBitmap; grey: OffscreenCanvas } | null = null;
  private pasted = Infinity;
  private coloured = Infinity;

  private raf = 0;
  private last = 0;
  private clock = 0;
  private goal = 0;
  private started = 0;
  private nextInk = 0;
  private hasColour = false;
  private phase: 'making' | 'cutting' | 'held' | 'leaving' | 'gone' = 'making';
  private phaseClock = 0;
  private hasOpened = false;
  private canShatter = false;
  private readonly shift = new Spring(HALF_SPRING);

  constructor(
    private readonly canvas: OffscreenCanvas,
    private readonly hooks: CoverHooks,
  ) {
    this.context = canvas.getContext('2d')!;
  }

  // ------------------------------------------------------------------ comandi

  start(): void {
    const loop = (now: number): void => {
      this.frame(this.last === 0 ? 0 : Math.min(0.05, (now - this.last) / 1000));
      this.last = now;
      if (this.phase !== 'gone') this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.phase = 'gone';
    cancelAnimationFrame(this.raf);
  }

  resize(width: number, height: number, ratio: number): void {
    // Dopo il taglio il foglio è un'immagine: si tiene com'è, e il browser la stira.
    if (this.phase !== 'making') return;
    [this.width, this.height, this.ratio] = [width, height, ratio];
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.compose();
    this.sheet = this.paper();
    this.draw();
  }

  /** Un passo vero del caricamento è finito. */
  reach(step: CoverStep): void {
    this.goal = Math.max(this.goal, INKED[step]);
    if (step === 'set' || step === 'frame') this.hasColour = true;
  }

  /** Di quale progetto è la copertina. */
  async wear(dress: CoverDress): Promise<void> {
    const isSame = dress.figure?.url === this.dress?.figure?.url;
    this.dress = dress;
    if (!dress.figure || isSame) return;
    try {
      const image = await createImageBitmap(await (await fetch(dress.figure.url)).blob());
      this.figure = { colour: image, grey: this.greyOf(image) };
    } catch {
      // Senza l'immagine la copertina ha solo il titolo.
    }
  }

  /** Il palco è acceso e sa rompere il foglio: finito il disegno, si taglia. */
  arm(): void {
    this.canShatter = true;
    this.reach('frame');
  }

  /** Basta aspettare: si taglia adesso, e senza un palco pronto le due metà scivolano via. */
  leave(): void {
    if (this.phase !== 'making') return;
    this.goal = 9;
    this.hasColour = true;
    this.slash();
  }

  /** Nessuno ha rotto il foglio: si apre da sé. */
  slide(): void {
    if (this.phase === 'held' || this.phase === 'cutting') this.setPhase('leaving');
  }

  // ------------------------------------------------------------------ composizione

  private get isWide(): boolean {
    return this.width > this.height * 0.95;
  }

  private compose(): void {
    const { width, height, isWide } = this;
    const edge = clamp(width * 0.022, 16, 54);
    const top = isWide ? clamp(height * 0.062, 26, 60) : clamp(height * 0.05, 26, 60);
    const before = this.lines.flatMap((line) => line.letters);
    const rows = isWide ? ['CELL-', 'BREAK'] : ['CE', 'LL-', 'BR', 'EAK'];
    const inner = { width: width - edge * 2, height: height - top * 2 };
    let order = 0;
    this.lines = rows.map((text, row) => {
      // Ogni riga si compone per conto suo: così l'aria tra le righe è quella di una copertina, non di un titolo.
      const gap = isWide ? inner.height * 0.045 : inner.height * 0.022;
      const cap = (inner.height - gap * (rows.length - 1)) / rows.length;
      const [fitted] = composeTitle(text, undefined, inner.width, cap, measure);
      const { size, stretch } = fitted!;
      const letters = [...text].map((char, i): Letter => {
        const isDash = char === '-';
        const known = isDash ? undefined : before.filter((letter) => letter.char !== '-')[order];
        const letter: Letter = {
          char,
          advance: advanceOf(char, text[i + 1]),
          width: glyphs[char]!.w.map((w) => w / EM) as [number, number, number],
          rest: stretch,
          stretch: new Spring(STRETCH_SPRING, known?.stretch.value ?? stretch),
          order: isDash ? -1 : order,
          since: known?.since ?? Infinity,
          x: 0,
        };
        letter.stretch.target = stretch;
        if (!isDash) order++;
        return letter;
      });
      return { size, baseline: top + row * (cap + gap) + size * CAP, letters };
    });
    this.settle();
  }

  /** Mette in fila le lettere: la riga resta sempre lunga quanto la pagina. */
  private settle(): void {
    const edge = clamp(this.width * 0.022, 16, 54);
    for (const line of this.lines) {
      const steps = line.letters.map((letter) => atStretch(letter.advance, letter.stretch.value) * line.size);
      const spare = this.width - edge * 2 - steps.reduce((sum, step) => sum + step, 0);
      const tracking = spare / Math.max(1, line.letters.length - 1);
      let x = edge;
      line.letters.forEach((letter, i) => {
        letter.x = x;
        if (letter.char === '-') {
          const wide = atStretch(letter.width, letter.stretch.value) * line.size;
          this.dash = { x: x + wide / 2, y: line.baseline - 0.239 * line.size, length: wide * 0.9, thick: line.size * 0.155 };
        }
        x += steps[i]! + tracking;
      });
    }
  }

  // ------------------------------------------------------------------ fotogramma

  /** `dt` in secondi. */
  frame(dt: number): void {
    if (this.phase === 'gone') return;
    this.clock += dt;
    this.phaseClock += dt;
    if (this.phase === 'making') this.make(dt);
    else if (this.phase === 'cutting') this.cut(dt);
    else if (this.phase === 'leaving' && this.phaseClock >= LEAVING) {
      this.stop();
      this.hooks.onGone();
      return;
    }
    if (this.phase !== 'held') this.draw();
  }

  private setPhase(phase: Cover['phase']): void {
    this.phase = phase;
    this.phaseClock = 0;
    if (phase === 'leaving') this.hooks.onLeaving();
  }

  private make(dt: number): void {
    // La china passa da una lettera alla successiva, mai più avanti di dove è arrivato il caricamento.
    const all = this.lines.flatMap((line) => line.letters).filter((letter) => letter.order >= 0);
    if (this.started < this.goal && this.clock >= this.nextInk) {
      const letter = all[this.started]!;
      letter.since = this.clock;
      letter.stretch.kick(260);
      this.started++;
      this.nextInk = this.clock + INK_EVERY;
    }
    if (this.figure && this.pasted === Infinity && this.started >= INKED.object) this.pasted = this.clock;
    if (this.hasColour && this.coloured === Infinity && this.started >= INKED.set) this.coloured = this.clock;

    for (const line of this.lines) {
      const next = line.letters.find((letter) => letter.order === this.started);
      // Chi sta per ricevere la china prende fiato; le altre della riga gli fanno posto.
      const breath = next ? SWELL * (0.55 + 0.45 * Math.sin(this.clock * 5.2)) : 0;
      for (const letter of line.letters) {
        const share = next && letter !== next ? breath / (line.letters.length - 1) : 0;
        letter.stretch.target = clamp(letter.rest + (letter === next ? breath : -share), STRETCH_MIN, STRETCH_MAX);
        letter.stretch.step(dt);
      }
    }
    this.settle();

    const isDrawn = this.started === all.length && this.clock > all.at(-1)!.since + INKING;
    const isPrinted = this.coloured !== Infinity && this.clock > this.coloured + COLOURING;
    if (this.canShatter && isDrawn && isPrinted) this.slash();
  }

  private slash(): void {
    // Da qui la pagina non cambia più: diventa un'immagine, e si taglia quella.
    for (const line of this.lines) {
      for (const letter of line.letters) {
        letter.since = Math.min(letter.since, this.clock - INKING);
        letter.stretch.snap(letter.rest);
      }
    }
    this.settle();
    this.coloured = Math.min(this.coloured, this.clock - COLOURING);
    if (this.figure) this.pasted = Math.min(this.pasted, this.clock - PASTING);
    this.cutSheet = this.layer((context) => this.drawPage(context));
    this.setPhase('cutting');
  }

  private cut(dt: number): void {
    const struck = CUT.windup + CUT.slash;
    if (this.phaseClock < struck) return;
    if (!this.hasOpened) {
      this.hasOpened = true;
      this.shift.target = 1;
    }
    this.shift.step(dt);
    if (this.phaseClock < struck + CUT.open) return;
    if (!this.canShatter) {
      this.setPhase('leaving');
      return;
    }
    this.draw();
    this.setPhase('held');
    // Il colpo cade sulla linea di taglio, tra il trattino e il centro.
    const x = this.dash.x + (this.width / 2 - this.dash.x) * 0.45;
    this.hooks.onSheet({ x: x / this.width, y: this.lineAt(x) / this.height, angle: -SLOPE });
  }

  /** L'altezza della linea di taglio a una certa x: passa per il trattino e sale verso destra. */
  private lineAt(x: number): number {
    return this.dash.y - (x - this.dash.x) * TAN;
  }

  // ------------------------------------------------------------------ disegno

  /** Un canvas grande come la pagina, già in pixel CSS. */
  private layer(paint: (context: Context) => void): OffscreenCanvas {
    const canvas = new OffscreenCanvas(this.canvas.width, this.canvas.height);
    const context = canvas.getContext('2d')!;
    context.scale(this.ratio, this.ratio);
    paint(context);
    return canvas;
  }

  private draw(): void {
    const { context, width, height, ratio } = this;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (this.phase === 'making') {
      this.drawPage(context);
      return;
    }
    context.clearRect(0, 0, width, height);
    const isLeaving = this.phase === 'leaving';
    const away = isLeaving ? easeIn(this.phaseClock / LEAVING) * width * 1.25 : 0;
    const along = this.shift.value * Math.max(width, height) * 0.013 + away;
    const apart = this.shift.value * Math.min(width, height) * 0.006 + away * 0.42;
    for (const side of [-1, 1] as const) this.drawHalf(side, along * -side, apart * side);
    if (!this.hasOpened) this.drawBlade();
  }

  /** Metà pagina sopra (-1) o sotto (1) la linea di taglio, spostata lungo la linea e di traverso. */
  private drawHalf(side: -1 | 1, along: number, apart: number): void {
    const { context, width, height } = this;
    const [cos, sin] = [Math.cos(SLOPE), Math.sin(SLOPE)];
    const far = side * (height + width);
    const [left, right] = [this.lineAt(-width), this.lineAt(width * 2)];
    context.save();
    context.translate(along * cos + apart * sin, -along * sin + apart * cos);
    context.beginPath();
    context.moveTo(-width, left);
    context.lineTo(width * 2, right);
    context.lineTo(width * 2, right + far * 2);
    context.lineTo(-width, left + far * 2);
    context.closePath();
    context.clip();
    context.drawImage(this.cutSheet!, 0, 0, width, height);
    if (this.hasOpened) {
      // Lo spessore del cartone: anima bianca e filo di china, come le schegge che verranno.
      const unit = Math.max(1.5, Math.min(width, height) * 0.0032);
      for (const [color, thick] of [[PAPER, 5.4], [INK, 2]] as const) {
        context.strokeStyle = color;
        context.lineWidth = unit * thick;
        context.beginPath();
        context.moveTo(-width, left);
        context.lineTo(width * 2, right);
        context.stroke();
      }
    }
    context.restore();
  }

  /** Il trattino che si raccoglie e poi scatta fino ai bordi della pagina. */
  private drawBlade(): void {
    const { context, dash, width } = this;
    const windup = easeOut(this.phaseClock / CUT.windup);
    const run = clamp((this.phaseClock - CUT.windup) / CUT.slash);
    const long = dash.length * (1 - windup * 0.42) + easeOut(run) * width * 2.3;
    const thick = dash.thick * (1 + windup * 0.28) * (1 - run * 0.72);
    context.save();
    context.translate(dash.x, dash.y);
    context.rotate(-SLOPE);
    // Lancia: grossa in mezzo, a punta ai due capi quando corre.
    const tip = run * 0.5;
    const shape = (grow: number): void => {
      const [l, t] = [long / 2 + grow, thick / 2 + grow];
      context.beginPath();
      context.moveTo(-l, t * (1 - tip * 2));
      context.lineTo(-l * (1 - tip), -t);
      context.lineTo(l * (1 - tip), -t);
      context.lineTo(l, -t * (1 - tip * 2));
      context.lineTo(l * (1 - tip), t);
      context.lineTo(-l * (1 - tip), t);
      context.closePath();
      context.fill();
    };
    context.fillStyle = INK;
    shape(4);
    context.fillStyle = PAPER;
    shape(-1);
    context.restore();
  }

  /** Carta, costruzione a matita e segni di stampa. */
  private paper(): OffscreenCanvas {
    const { width, height, isWide } = this;
    return this.layer((context) => {
      context.fillStyle = PAPER;
      context.fillRect(0, 0, width, height);
      // Fibre: puntini chiari e scuri, appena visibili.
      const flecks = Math.round((width * height) / 900);
      for (let i = 0; i < flecks; i++) {
        context.fillStyle = noise(i * 3 + 2) < 0.5 ? 'rgb(120 110 95 / 0.09)' : 'rgb(255 255 255 / 0.4)';
        const long = 1 + noise(i * 5 + 1) * 3;
        context.fillRect(noise(i * 1.37) * width, noise(i * 2.11 + 9) * height, long, 1);
      }
      // Riquadri di costruzione: linee di base, altezza delle maiuscole, i due bordi del colore e la linea di taglio.
      context.strokeStyle = PENCIL;
      context.lineWidth = 1;
      const rule = (x1: number, y1: number, x2: number, y2: number, alpha = 0.5): void => {
        context.globalAlpha = alpha;
        context.beginPath();
        context.moveTo(x1, y1);
        context.lineTo(x2, y2);
        context.stroke();
      };
      for (const { baseline, size } of this.lines) for (const y of [baseline, baseline - size * CAP]) rule(0, y, width, y);
      for (const at of isWide ? SLAB.wide : SLAB.tall) rule(at * width + (height / 2) * TAN, 0, at * width - (height / 2) * TAN, height);
      rule(0, this.lineAt(0), width, this.lineAt(width), 0.8);
      context.globalAlpha = 1;
      // Crocini di taglio agli angoli e di registro a metà dei lati.
      context.strokeStyle = INK;
      const m = clamp(Math.min(width, height) * 0.018, 9, 18);
      for (const [cx, sx] of [[m, 1], [width - m, -1]] as const) {
        for (const [cy, sy] of [[m, 1], [height - m, -1]] as const) {
          rule(cx + sx * 4, cy, cx + sx * (4 + m * 1.5), cy, 0.9);
          rule(cx, cy + sy * 4, cx, cy + sy * (4 + m * 1.5), 0.9);
        }
      }
      for (const [x, y] of [[width / 2, m * 0.95], [width / 2, height - m * 0.95]] as const) {
        rule(x - m * 0.8, y, x + m * 0.8, y, 0.9);
        rule(x, y - m * 0.8, x, y + m * 0.8, 0.9);
        context.beginPath();
        context.arc(x, y, m * 0.42, 0, Math.PI * 2);
        context.stroke();
      }
      context.globalAlpha = 1;
    });
  }

  private drawPage(context: Context): void {
    const { width, height } = this;
    context.drawImage(this.sheet!, 0, 0, width, height);
    const colour = this.coloured === Infinity ? 0 : easeOut((this.clock - this.coloured) / COLOURING);
    if (colour > 0 && this.dress) this.drawSlab(context, this.dress.accent, colour);
    const tick = Math.floor(this.clock * REDRAWS);
    for (const line of this.lines) {
      for (const letter of line.letters) {
        if (letter.char === '-') continue;
        const inked = clamp((this.clock - letter.since) / INKING);
        if (inked < 1) this.drawPencil(context, letter, line, tick);
        if (inked > 0) this.drawInk(context, letter, line, inked);
      }
    }
    if (this.phase === 'making') this.drawDash(context, tick);
    if (this.pasted !== Infinity) this.drawFigure(context, colour);
  }

  /** La fascia di colore del progetto, che sale lungo la diagonale: tinta piena a sinistra, retino sempre più rado a destra. */
  private drawSlab(context: Context, accent: string, amount: number): void {
    const { width, height, isWide } = this;
    const [a, b] = isWide ? SLAB.wide : SLAB.tall;
    const lean = (height / 2) * TAN;
    const top = height * (1 - amount);
    context.save();
    context.beginPath();
    context.moveTo(-width, height);
    context.lineTo(width * 2, height);
    context.lineTo(width * 2, top - width * 0.35 * amount);
    context.lineTo(-width, top + width * 0.35 * (1 - amount));
    context.closePath();
    context.clip();
    context.fillStyle = accent;
    context.beginPath();
    context.moveTo(a * width + lean, 0);
    context.lineTo(b * width + lean, 0);
    context.lineTo(b * width - lean, height);
    context.lineTo(a * width - lean, height);
    context.closePath();
    context.fill();
    const step = clamp(Math.min(width, height) * 0.021, 9, 22);
    const reach = Math.min(width, height) * (isWide ? 0.3 : 0.12);
    context.beginPath();
    for (let row = 0; row * step * 0.5 < height + step; row++) {
      const y = row * step * 0.5;
      const from = b * width + lean - y * TAN;
      for (let k = 0; k * step < reach; k++) {
        const x = Math.ceil(from / step - 0.5) * step + (k + (row % 2) * 0.5) * step;
        const far = (x - from) / reach;
        const radius = step * 0.52 * (1 - far);
        if (far < -0.05 || radius < 0.6) continue;
        context.moveTo(x + radius, y);
        context.arc(x, y, radius, 0, Math.PI * 2);
      }
    }
    context.fill();
    context.restore();
  }

  private pathOf(letter: Letter, line: Line): Path2D {
    const path = new Path2D();
    const { stretch, x } = letter;
    const k = line.size / EM;
    const t = Math.abs(stretch.value - 100) / 50;
    const to = stretch.value < 100 ? 0 : 4;
    const at = (p: readonly number[]): [number, number] => [x + (p[2]! + (p[to]! - p[2]!) * t) * k, line.baseline - (p[3]! + (p[to + 1]! - p[3]!) * t) * k];
    for (const { p } of glyphs[letter.char]!.c) {
      path.moveTo(...at(p[0] as readonly number[]));
      for (let i = 0; i < p.length; i += 2) {
        const control = p[i + 1];
        const end = at(p[(i + 2) % p.length] as readonly number[]);
        if (control === 0) path.lineTo(...end);
        else path.quadraticCurveTo(...at(control as readonly number[]), ...end);
      }
      path.closePath();
    }
    return path;
  }

  /** Il contorno a matita azzurra: due passate, mai identiche, che agli angoli scappano un po' oltre. */
  private drawPencil(context: Context, letter: Letter, line: Line, tick: number): void {
    const { stretch, x } = letter;
    const k = line.size / EM;
    const t = Math.abs(stretch.value - 100) / 50;
    const to = stretch.value < 100 ? 0 : 4;
    const shake = clamp(line.size * 0.007, 1, 4);
    const over = clamp(line.size * 0.03, 4, 18);
    context.strokeStyle = PENCIL;
    context.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) {
      let seed = (letter.order + 1) * 97 + pass * 31 + tick * 7.3;
      const jitter = (): number => (noise((seed += 1.7)) - 0.5) * 2 * shake;
      const at = (p: readonly number[]): [number, number] => [x + (p[2]! + (p[to]! - p[2]!) * t) * k + jitter(), line.baseline - (p[3]! + (p[to + 1]! - p[3]!) * t) * k + jitter()];
      context.globalAlpha = pass === 0 ? 0.95 : 0.55;
      context.lineWidth = clamp(line.size * 0.0062, 1.2, 3.4) * (pass === 0 ? 1 : 0.7);
      context.beginPath();
      for (const { p } of glyphs[letter.char]!.c) {
        for (let i = 0; i < p.length; i += 2) {
          const from = at(p[i] as readonly number[]);
          const control = p[i + 1];
          const end = at(p[(i + 2) % p.length] as readonly number[]);
          if (control === 0) {
            const long = Math.max(1, Math.hypot(end[0] - from[0], end[1] - from[1]));
            const [ux, uy] = [((end[0] - from[0]) / long) * over, ((end[1] - from[1]) / long) * over];
            context.moveTo(from[0] - ux, from[1] - uy);
            context.quadraticCurveTo((from[0] + end[0]) / 2 + jitter(), (from[1] + end[1]) / 2 + jitter(), end[0] + ux, end[1] + uy);
          } else {
            context.moveTo(...from);
            context.quadraticCurveTo(...at(control as readonly number[]), ...end);
          }
        }
      }
      context.stroke();
    }
    context.globalAlpha = 1;
  }

  /** La china: quattro pennellate di traverso, col bordo a setole, poi la lettera è piena. */
  private drawInk(context: Context, letter: Letter, line: Line, amount: number): void {
    const path = this.pathOf(letter, line);
    context.fillStyle = INK;
    if (amount >= 1) {
      // Filetto bianco attorno, come gli adesivi del sito: la lettera si stacca dal colore.
      if (this.coloured !== Infinity) {
        context.strokeStyle = PAPER;
        context.lineJoin = 'round';
        context.lineWidth = clamp(line.size * 0.022, 4, 14);
        context.stroke(path);
      }
      context.fill(path);
      this.drawDryBrush(context, letter, line, path);
      return;
    }
    const strokes = 4;
    const bristles = 7;
    const wide = atStretch(letter.width, letter.stretch.value) * line.size;
    const tall = line.size * CAP;
    context.save();
    context.clip(path);
    context.translate(letter.x, line.baseline);
    context.transform(1, -TAN * 0.6, 0, 1, 0, 0);
    const band = (tall * 1.3) / strokes;
    for (let i = 0; i < strokes; i++) {
      const run = amount * (strokes * 0.62 + 1) - i * 0.62;
      if (run <= 0) continue;
      for (let j = 0; j < bristles; j++) {
        const lead = noise(letter.order * 13 + i * 7 + j * 3.1) * 0.3;
        const long = clamp(run * 1.35 - lead) * wide * 1.12;
        if (long <= 0) continue;
        context.fillRect(i % 2 === 0 ? -wide * 0.06 : wide * 1.06 - long, -tall * 1.02 + band * (i + j / bristles), long, band / bristles + 0.8);
      }
    }
    context.restore();
  }

  /** Dove il pennello era quasi asciutto resta un filo di carta. */
  private drawDryBrush(context: Context, letter: Letter, line: Line, path: Path2D): void {
    const wide = atStretch(letter.width, letter.stretch.value) * line.size;
    const tall = line.size * CAP;
    context.save();
    context.clip(path);
    context.strokeStyle = PAPER;
    context.lineCap = 'butt';
    for (let i = 0; i < 16; i++) {
      const seed = letter.order * 41 + i * 5.7;
      const [x, y] = [letter.x + noise(seed) * wide, line.baseline - noise(seed + 1) ** 1.7 * tall];
      const long = (0.05 + noise(seed + 2) * 0.24) * line.size;
      context.globalAlpha = 0.35 + noise(seed + 3) * 0.6;
      context.lineWidth = Math.max(0.6, noise(seed + 4) ** 2 * line.size * 0.0065);
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + long, y - long * TAN * 0.6);
      context.stroke();
    }
    context.restore();
    context.globalAlpha = 1;
  }

  /** Il trattino è già inclinato come il taglio che diventerà. */
  private drawDash(context: Context, tick: number): void {
    const { x, y, length, thick } = this.dash;
    context.save();
    context.translate(x, y);
    context.rotate(-SLOPE);
    context.strokeStyle = PENCIL;
    context.lineWidth = clamp(thick * 0.05, 1.2, 3.4);
    const wobble = (n: number): number => (noise(tick * 3.3 + n) - 0.5) * 4;
    for (let pass = 0; pass < 2; pass++) {
      context.beginPath();
      context.moveTo(-length / 2 + wobble(pass), -thick / 2 + wobble(pass + 9));
      context.lineTo(length / 2 + wobble(pass + 1), -thick / 2 + wobble(pass + 8));
      context.lineTo(length / 2 + wobble(pass + 2), thick / 2 + wobble(pass + 7));
      context.lineTo(-length / 2 + wobble(pass + 3), thick / 2 + wobble(pass + 6));
      context.closePath();
      context.stroke();
    }
    // Si riempie quando la riga è a china: da quel momento è pronto a scattare.
    const full = clamp((this.started - 3) / 6);
    context.fillStyle = INK;
    context.fillRect(-length / 2, -thick / 2, length * full, thick);
    context.restore();
  }

  private greyOf(image: ImageBitmap): OffscreenCanvas {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    context.globalCompositeOperation = 'saturation';
    context.fillStyle = '#808080';
    context.fillRect(0, 0, image.width, image.height);
    context.globalCompositeOperation = 'destination-in';
    context.drawImage(image, 0, 0);
    return canvas;
  }

  /** L'oggetto del progetto, incollato sopra le lettere: prima in grigio, poi il colore lo attraversa insieme alla fascia. */
  private drawFigure(context: Context, colour: number): void {
    const place = this.dress?.figure;
    if (!this.figure || !place) return;
    const slap = 1 + (1 - easeOut((this.clock - this.pasted) / PASTING)) * 0.14;
    const [w, h] = [place.width * slap, place.height * slap];
    const [x, y] = [place.x + (place.width - w) / 2, place.y + (place.height - h) / 2];
    if (colour < 1) context.drawImage(this.figure.grey, x, y, w, h);
    if (colour <= 0) return;
    context.save();
    context.beginPath();
    context.rect(0, this.height * (1 - colour), this.width, this.height);
    context.clip();
    context.drawImage(this.figure.colour, x, y, w, h);
    context.restore();
  }
}
