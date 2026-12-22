import * as THREE from 'three/webgpu';
import { SQUAD } from '../state/projects';
import type { AiModelId, ThemeOverride } from '../types/project';

/**
 * Schermi vivi per gli artefatti: telecamere CRT, VU meter, spettro ed etichette adesive.
 * Tutto è disegnato a tinte piatte su canvas 2D; se il progetto ha un video vero, lo sostituisce.
 */

export type LabelInk = 'ink' | 'chalk' | 'accent' | 'secondary' | 'claude' | 'gemini' | 'gpt' | 'signal';

export interface LiveTheme extends ThemeOverride {
  inkHex: string;
}

const squadHex = (id: AiModelId): string => SQUAD.find((model) => model.id === id)?.hex ?? '#F7F5EF';

const FIXED: Record<Exclude<LabelInk, 'accent' | 'secondary' | 'ink'>, string> = {
  chalk: '#F7F5EF',
  claude: squadHex('claude'),
  gemini: squadHex('gemini'),
  gpt: squadHex('gpt'),
  signal: '#F2353C',
};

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

export interface CrtFeed {
  readonly texture: THREE.Texture;
  readonly channel: number;
  setChannel(channel: number): void;
  /** Disturbo a bande per `seconds`. */
  glitch(seconds: number): void;
  update(dt: number, time: number, tick12: number): void;
  dispose(): void;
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
    return FIXED[name];
  }

  setTheme(theme: LiveTheme): void {
    this.theme = theme;
    for (const listener of this.listeners) listener();
  }

  /** Tela libera per display su misura: `paint` viene richiamata a ogni cambio tema. */
  custom(width: number, height: number, paint: (ctx: CanvasRenderingContext2D, live: LiveTextures) => void, crisp = false): LiveCanvas {
    const live = new LiveCanvas(width, height, { crisp });
    const redraw = (): void => {
      live.ctx.save();
      paint(live.ctx, this);
      live.ctx.restore();
      live.commit();
    };
    redraw();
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
    const live = this.custom(width, height, paint, true);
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

  /** Feed di sorveglianza a quattro canali. Con `videoUrl` mostra il gameplay reale. */
  crtFeed(videoUrl?: string): CrtFeed {
    const feed = new ProceduralCrt(this, videoUrl);
    this.disposers.add(() => feed.dispose());
    return feed;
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

// ------------------------------------------------------------------ telecamere

const W = 384;
const H = 288;

class ProceduralCrt implements CrtFeed {
  channel = 0;
  private readonly live: LiveCanvas;
  private readonly video: HTMLVideoElement | null = null;
  private glitchLeft = 0;
  private lastTick = -1;

  constructor(
    private readonly owner: LiveTextures,
    videoUrl?: string,
  ) {
    this.live = new LiveCanvas(W, H);
    if (videoUrl) {
      const video = document.createElement('video');
      video.src = videoUrl;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.crossOrigin = 'anonymous';
      void video.play().catch(() => undefined);
      this.video = video;
    }
    this.paint(0, 0);
  }

  get texture(): THREE.Texture {
    return this.live.texture;
  }

  setChannel(channel: number): void {
    this.channel = channel;
    this.glitch(0.22);
  }

  glitch(seconds: number): void {
    this.glitchLeft = Math.max(this.glitchLeft, seconds);
  }

  update(dt: number, time: number, tick12: number): void {
    const glitching = this.glitchLeft > 0;
    if (glitching) this.glitchLeft = Math.max(0, this.glitchLeft - dt);
    const videoReady = this.video !== null && this.video.readyState >= 2;
    if (!glitching && !videoReady && tick12 === this.lastTick) return;
    this.lastTick = tick12;
    this.paint(time, tick12);
  }

  dispose(): void {
    this.video?.pause();
    this.video?.removeAttribute('src');
    this.live.dispose();
  }

  private paint(time: number, tick: number): void {
    const { ctx } = this.live;
    const accent = this.owner.color('accent');
    ctx.fillStyle = '#0A0B0D';
    ctx.fillRect(0, 0, W, H);
    // Il video reale occupa CAM-01; le altre telecamere restano disegnate.
    if (this.video && this.video.readyState >= 2 && this.channel === 0) {
      const scale = Math.max(W / this.video.videoWidth, H / this.video.videoHeight);
      const w = this.video.videoWidth * scale;
      const h = this.video.videoHeight * scale;
      ctx.drawImage(this.video, (W - w) / 2, (H - h) / 2, w, h);
    } else {
      [hallway, stage, storage, office][this.channel]?.(ctx, accent, tick);
    }
    if (this.glitchLeft > 0) this.tear(ctx, accent, time);
    this.overlay(ctx, accent, tick);
    this.live.commit();
  }

  /** Strappo a bande orizzontali: blocchi netti, niente grana. */
  private tear(ctx: CanvasRenderingContext2D, accent: string, time: number): void {
    const step = Math.floor(time * 30);
    for (let i = 0; i < 9; i++) {
      const y = Math.floor(noise(step * 13 + i) * H);
      const h = 6 + Math.floor(noise(step * 7 + i * 3) * 26);
      const shift = Math.round((noise(step * 5 + i * 11) - 0.5) * 120);
      ctx.drawImage(this.live.canvas, 0, y, W, h, shift, y, W, h);
      if (i % 3 === 0) {
        ctx.fillStyle = i % 2 ? accent : '#F7F5EF';
        ctx.fillRect(noise(step + i) * W, y, 40 + noise(step * 3 + i) * 120, 5);
      }
    }
  }

  private overlay(ctx: CanvasRenderingContext2D, accent: string, tick: number): void {
    ctx.fillStyle = 'rgb(0 0 0 / 0.26)';
    for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1.6);
    ctx.fillStyle = accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    setDisplayFont(ctx, 26, 900, 125);
    ctx.fillText(`CAM-0${this.channel + 1}`, 24, 22);
    ctx.textAlign = 'right';
    setDisplayFont(ctx, 22, 800, 100);
    const minute = 12 + (Math.floor(tick / 720) % 47);
    ctx.fillText(`03:${String(minute).padStart(2, '0')}`, W - 24, H - 44);
    if (tick % 12 < 7) {
      ctx.fillStyle = '#F2353C';
      ctx.beginPath();
      ctx.arc(W - 34, 34, 9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Rumore deterministico 0-1. */
export function noise(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

const SHADES = ['#15171B', '#22252B', '#343842', '#4B505C'] as const;

function poly(ctx: CanvasRenderingContext2D, fill: string, ...pts: number[]): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i]!, pts[i + 1]!);
  ctx.fill();
}

function animatronic(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, body: string, eyes: string | null, ears: 'bear' | 'rabbit' | 'bird'): void {
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.roundRect(x - 30 * s, y - 34 * s, 60 * s, 52 * s, 20 * s);
  ctx.roundRect(x - 40 * s, y + 14 * s, 80 * s, 90 * s, 18 * s);
  if (ears === 'bear') {
    ctx.arc(x - 26 * s, y - 34 * s, 12 * s, 0, Math.PI * 2);
    ctx.arc(x + 26 * s, y - 34 * s, 12 * s, 0, Math.PI * 2);
  } else if (ears === 'rabbit') {
    ctx.roundRect(x - 24 * s, y - 84 * s, 15 * s, 56 * s, 7 * s);
    ctx.roundRect(x + 9 * s, y - 78 * s, 15 * s, 50 * s, 7 * s);
  } else {
    ctx.moveTo(x - 6 * s, y - 32 * s);
    ctx.lineTo(x, y - 58 * s);
    ctx.lineTo(x + 8 * s, y - 32 * s);
  }
  ctx.fill();
  if (eyes) {
    ctx.fillStyle = eyes;
    ctx.beginPath();
    ctx.arc(x - 12 * s, y - 12 * s, 5.5 * s, 0, Math.PI * 2);
    ctx.arc(x + 12 * s, y - 12 * s, 5.5 * s, 0, Math.PI * 2);
    ctx.fill();
  }
}

function hallway(ctx: CanvasRenderingContext2D, accent: string, tick: number): void {
  poly(ctx, SHADES[1], 0, 0, W, 0, 250, 96, 134, 96);
  poly(ctx, SHADES[2], 0, 0, 134, 96, 134, 196, 0, H);
  poly(ctx, SHADES[0], W, 0, 250, 96, 250, 196, W, H);
  for (let i = 0; i < 6; i++) {
    const a = i / 6;
    const b = (i + 1) / 6;
    const x0 = (t: number): number => t * 134;
    const x1 = (t: number): number => W - t * (W - 250);
    const y = (t: number): number => H - t * (H - 196);
    poly(ctx, i % 2 ? SHADES[1] : SHADES[3], x0(a), y(a), x1(a), y(a), x1(b), y(b), x0(b), y(b));
  }
  poly(ctx, '#08090A', 168, 112, 216, 112, 216, 196, 168, 196);
  const lampOn = noise(Math.floor(tick / 5)) > 0.22;
  if (lampOn) {
    poly(ctx, accent, 176, 74, 208, 74, 214, 82, 170, 82);
    ctx.globalAlpha = 0.16;
    poly(ctx, accent, 170, 82, 214, 82, 284, 240, 100, 240);
    ctx.globalAlpha = 1;
  }
  const phase = Math.floor(tick / 40) % 5;
  if (phase >= 2) animatronic(ctx, 192, 150 + (phase - 2) * 8, 0.42 + (phase - 2) * 0.2, '#0C0D10', lampOn ? null : accent, 'bear');
}

function stage(ctx: CanvasRenderingContext2D, accent: string, tick: number): void {
  for (let i = 0; i < 12; i++) poly(ctx, i % 2 ? SHADES[0] : SHADES[1], i * 32, 0, i * 32 + 32, 0, i * 32 + 32, 214, i * 32, 214);
  poly(ctx, SHADES[3], 0, 208, W, 208, W, 226, 0, 226);
  poly(ctx, SHADES[2], 0, 226, W, 226, W, H, 0, H);
  ctx.globalAlpha = 0.18;
  poly(ctx, accent, 150, 0, 234, 0, 316, 214, 68, 214);
  ctx.globalAlpha = 1;
  const stare = Math.floor(tick / 30) % 4;
  const missing = Math.floor(tick / 130) % 3 === 2;
  if (!missing) animatronic(ctx, 92, 124, 0.86, '#101216', stare === 1 ? accent : null, 'rabbit');
  animatronic(ctx, 192, 118, 1, '#0B0C0F', stare >= 2 ? accent : null, 'bear');
  animatronic(ctx, 292, 124, 0.86, '#101216', stare === 3 ? accent : null, 'bird');
}

function storage(ctx: CanvasRenderingContext2D, accent: string, tick: number): void {
  ctx.fillStyle = SHADES[1];
  ctx.fillRect(0, 0, W, H);
  for (let r = 0; r < 3; r++) {
    const y = 84 + r * 72;
    poly(ctx, SHADES[3], 20, y, W - 20, y, W - 20, y + 9, 20, y + 9);
    for (let i = 0; i < 6; i++) {
      const w = 26 + noise(r * 9 + i) * 24;
      const h = 20 + noise(r * 5 + i * 3) * 34;
      ctx.fillStyle = i % 2 ? SHADES[2] : SHADES[0];
      ctx.fillRect(34 + i * 54, y - h, w, h);
    }
  }
  // Una testa sullo scaffale: gira verso di te solo ogni tanto.
  const turned = Math.floor(tick / 22) % 4 === 0;
  ctx.fillStyle = '#0B0C0F';
  ctx.beginPath();
  ctx.roundRect(168, 106, 62, 50, 18);
  ctx.arc(176, 108, 12, 0, Math.PI * 2);
  ctx.arc(222, 108, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = turned ? accent : SHADES[3];
  ctx.beginPath();
  ctx.arc(turned ? 188 : 208, 128, 6, 0, Math.PI * 2);
  if (turned) ctx.arc(210, 128, 6, 0, Math.PI * 2);
  ctx.fill();
}

function office(ctx: CanvasRenderingContext2D, accent: string, tick: number): void {
  poly(ctx, SHADES[1], 0, 0, W, 0, W, 190, 0, 190);
  poly(ctx, SHADES[0], 0, 190, W, 190, W, H, 0, H);
  poly(ctx, '#07080A', 40, 52, 128, 52, 128, 190, 40, 190);
  poly(ctx, SHADES[3], 250, 60, 350, 60, 350, 132, 250, 132);
  poly(ctx, '#0B0D12', 257, 67, 343, 67, 343, 125, 257, 125);
  poly(ctx, SHADES[2], 150, 200, W, 200, W, 226, 150, 226);
  // Ventola da scrivania: tre pale a scatti.
  ctx.save();
  ctx.translate(196, 160);
  ctx.fillStyle = SHADES[3];
  ctx.fillRect(-4, 0, 8, 42);
  ctx.rotate((tick % 6) * 0.7);
  ctx.fillStyle = accent;
  for (let i = 0; i < 3; i++) {
    ctx.rotate((Math.PI * 2) / 3);
    ctx.beginPath();
    ctx.ellipse(0, -16, 7, 15, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  if (Math.floor(tick / 60) % 3 === 1) animatronic(ctx, 84, 128, 0.7, '#111318', accent, 'rabbit');
}
