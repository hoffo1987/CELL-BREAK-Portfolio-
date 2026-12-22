import * as THREE from 'three/webgpu';
import type { ProjectTheme, ThemeOverride } from '../types/project';

/**
 * Superfici disegnate per gli artefatti: display, spettro ed etichette adesive.
 * Tutto è a tinte piatte su canvas 2D.
 */

export type LabelInk = 'ink' | 'chalk' | 'accent' | 'secondary' | 'tint1' | 'tint2' | 'tint3' | 'signal';

export type LiveTheme = ThemeOverride & Pick<ProjectTheme, 'inkHex' | 'tints'>;

const FIXED = { chalk: '#F7F5EF', signal: '#F2353C' } as const;
const TINT = { tint1: 0, tint2: 1, tint3: 2 } as const;

export class LiveCanvas {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;

  constructor(
    readonly width: number,
    readonly height: number,
    options: { crisp?: boolean } = {},
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D non disponibile');
    this.ctx = ctx;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = !options.crisp;
    this.texture.minFilter = options.crisp ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = options.crisp ? THREE.NearestFilter : THREE.LinearFilter;
    this.texture.anisotropy = 8;
  }

  commit(): void {
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}

export interface LabelOptions {
  bg?: LabelInk;
  fg?: LabelInk;
  /** Rapporto larghezza/altezza dell'etichetta. */
  aspect?: number;
  /** Peso 100-900 e larghezza 50-150 del font Anybody. */
  weight?: number;
  stretch?: number;
  /** Quota dell'altezza occupata dal testo, 0-1. */
  fill?: number;
  border?: boolean;
  /** Banda a righe diagonali sotto il testo. */
  hazard?: boolean;
}

export interface BarDisplay {
  readonly texture: THREE.Texture;
  /** Valori 0-1, uno per barra. */
  draw(values: ArrayLike<number>, peaks?: ArrayLike<number>): void;
  dispose(): void;
}

type ThemeListener = () => void;

export class LiveTextures {
  theme: LiveTheme;
  private readonly listeners = new Set<ThemeListener>();
  private readonly disposers = new Set<() => void>();

  constructor(theme: LiveTheme) {
    this.theme = theme;
  }

  color(name: LabelInk): string {
    if (name === 'accent') return this.theme.accentOklch;
    if (name === 'secondary') return this.theme.secondaryOklch;
    if (name === 'ink') return this.theme.inkHex;
    if (name === 'chalk' || name === 'signal') return FIXED[name];
    return this.theme.tints[TINT[name]];
  }

  setTheme(theme: LiveTheme): void {
    this.theme = theme;
    for (const listener of this.listeners) listener();
  }

  /**
   * Tela libera per display su misura: `paint` viene richiamata a ogni cambio tema, e quando arriva `font`
   * (nella sintassi di `ctx.font`) se il disegno usa un carattere non ancora scaricato.
   */
  custom(
    width: number,
    height: number,
    paint: (ctx: CanvasRenderingContext2D, live: LiveTextures) => void,
    { crisp = false, font }: { crisp?: boolean; font?: string } = {},
  ): LiveCanvas {
    const live = new LiveCanvas(width, height, { crisp });
    const redraw = (): void => {
      live.ctx.save();
      paint(live.ctx, this);
      live.ctx.restore();
      live.commit();
    };
    redraw();
    if (font && !document.fonts.check(font)) void document.fonts.load(font).then(redraw, () => undefined);
    this.listeners.add(redraw);
    this.disposers.add(() => live.dispose());
    return live;
  }

  /** Etichetta adesiva a tinta piatta. Il testo occupa tutta la larghezza utile. */
  label(text: string, options: LabelOptions = {}): THREE.Texture {
    const aspect = options.aspect ?? 3;
    const height = 128;
    const width = Math.round(height * aspect);
    return this.custom(width, height, (ctx, live) => {
      ctx.fillStyle = live.color(options.bg ?? 'chalk');
      ctx.fillRect(0, 0, width, height);
      const fg = live.color(options.fg ?? 'ink');
      if (options.hazard) {
        ctx.fillStyle = fg;
        const y = height * 0.8;
        for (let x = -height; x < width + height; x += 28) {
          ctx.beginPath();
          ctx.moveTo(x, height);
          ctx.lineTo(x + 14, height);
          ctx.lineTo(x + 14 + (height - y), y);
          ctx.lineTo(x + (height - y), y);
          ctx.fill();
        }
      }
      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const usable = options.hazard ? height * 0.78 : height;
      let size = usable * (options.fill ?? 0.62) * 1.36;
      setDisplayFont(ctx, size, options.weight ?? 800, options.stretch ?? 100);
      const measured = ctx.measureText(text).width;
      const max = width * 0.86;
      if (measured > max) {
        size *= max / measured;
        setDisplayFont(ctx, size, options.weight ?? 800, options.stretch ?? 100);
      }
      const box = ctx.measureText(text);
      const y = usable / 2 + (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
      ctx.fillText(text, width / 2, y);
      if (options.border) {
        ctx.strokeStyle = fg;
        ctx.lineWidth = 8;
        ctx.strokeRect(10, 10, width - 20, height - 20);
      }
    }).texture;
  }

  /** Barre verticali a segmenti, per spettro ed equalizzatore. */
  bars(count: number, segments: number, options: { aspect?: number; hot?: LabelInk; bg?: string } = {}): BarDisplay {
    const cell = 16;
    const width = Math.max(64, count * cell * 2);
    const height = Math.round(width / (options.aspect ?? 2));
    const state = new Float32Array(count);
    const peakState = new Float32Array(count);
    let hasPeaks = false;
    const paint = (ctx: CanvasRenderingContext2D, live: LiveTextures): void => {
      ctx.fillStyle = options.bg ?? '#0B0D12';
      ctx.fillRect(0, 0, width, height);
      const colW = width / count;
      const rowH = height / segments;
      const gapX = Math.max(2, colW * 0.16);
      const gapY = Math.max(2, rowH * 0.2);
      const on = live.color('accent');
      const hot = live.color(options.hot ?? 'chalk');
      for (let i = 0; i < count; i++) {
        const lit = Math.round((state[i] ?? 0) * segments);
        const peak = hasPeaks ? Math.round((peakState[i] ?? 0) * segments) - 1 : -1;
        for (let s = 0; s < segments; s++) {
          const active = s < lit;
          ctx.fillStyle = active || s === peak ? (s >= segments * 0.75 || s === peak ? hot : on) : 'rgb(255 255 255 / 0.07)';
          ctx.fillRect(i * colW + gapX / 2, height - (s + 1) * rowH + gapY / 2, colW - gapX, rowH - gapY);
        }
      }
    };
    const live = this.custom(width, height, paint, { crisp: true });
    return {
      texture: live.texture,
      draw: (values, peaks) => {
        for (let i = 0; i < count; i++) state[i] = values[i] ?? 0;
        hasPeaks = peaks !== undefined;
        if (peaks) for (let i = 0; i < count; i++) peakState[i] = peaks[i] ?? 0;
        paint(live.ctx, this);
        live.commit();
      },
      dispose: () => live.dispose(),
    };
  }

  dispose(): void {
    for (const dispose of this.disposers) dispose();
    this.disposers.clear();
    this.listeners.clear();
  }
}

export function setDisplayFont(ctx: CanvasRenderingContext2D, size: number, weight = 800, stretch = 100): void {
  // `fontStretch` accetta solo parole chiave: la larghezza variabile passa da lì, a scaglioni.
  const keyword =
    stretch <= 56 ? 'ultra-condensed' : stretch <= 68 ? 'extra-condensed' : stretch <= 81 ? 'condensed' : stretch <= 94 ? 'semi-condensed' : stretch <= 106 ? 'normal' : stretch <= 118 ? 'semi-expanded' : stretch <= 137 ? 'expanded' : 'extra-expanded';
  ctx.font = `${weight} ${size.toFixed(1)}px Anybody, Archivo, sans-serif`;
  if ('fontStretch' in ctx) ctx.fontStretch = keyword;
}

/** Rumore deterministico 0-1. */
export function noise(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
