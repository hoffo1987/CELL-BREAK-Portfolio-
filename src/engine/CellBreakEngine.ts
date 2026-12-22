import { DisplayP3ColorSpace, DisplayP3ColorSpaceImpl } from 'three/addons/math/ColorSpaces.js';
import * as THREE from 'three/webgpu';
import { detectCapabilities, yieldToMain } from '../capabilities/detectCapabilities';
import type { AiModelId, ProjectEntry, RenderQuality, ThemeOverride } from '../types/project';
import { createArtifact } from './artifacts';
import { ArtifactKit } from './artifacts/kit';
import type { ArtifactControl, ArtifactEvent, ArtifactFrame, ArtifactPart, ArtifactRig, AudioBands } from './artifacts/types';
import { type CelComposer, CelMaterials, createCelComposer } from './celPipeline';
import { LiveTextures, type LiveTheme } from './liveTextures';
import { createParticles, type ParticleSystem } from './particles';
import { clamp, GameFeel, staggeredExplode } from './physics';

export type Backend = 'webgpu' | 'webgl2';

export interface Telemetry {
  fps: number;
  frameMs: number;
  /** Millisecondi GPU reali, null se il dispositivo non espone timestamp-query. */
  gpuMs: number | null;
  /** Tempo CPU speso nel frame. */
  cpuMs: number;
  backend: Backend;
  hdr: boolean;
  outline: 'mrt' | 'hull';
  drawCalls: number;
  particles: number;
  pixelRatio: number;
}

export interface CalloutPoint {
  partId: string;
  x: number;
  y: number;
}

export interface HoverInfo {
  partId: string;
  control: ArtifactControl | null;
}

export type PointerTarget = 'control' | 'artifact' | 'empty';

export interface EngineHooks {
  onArtifactEvent(event: ArtifactEvent): void;
  onHover(info: HoverInfo | null): void;
  /** Coordinate schermo dei pezzi, a ogni frame, solo mentre l'artefatto è aperto. */
  onCallouts(points: readonly CalloutPoint[], progress: number): void;
  onHitstop?(ms: number): void;
  /** L'artefatto in scena è cambiato: ecco i suoi comandi. */
  onControls?(controls: readonly ArtifactControl[]): void;
}

const SILENCE: AudioBands = { live: false, bass: 0, mid: 0, high: 0, spectrum: new Float32Array(16) };
const REST_DISTANCE = 7.1;
/** Metà larghezza e metà altezza che devono sempre stare nell'inquadratura. */
const FRAME_HALF_W = 1.95;
const FRAME_HALF_H = 1.95;
/** Frazione di altezza che la testata del sito occupa sul telefono. */
const HUD_TOP = 0.09;
/** Aperto, l'oggetto si allarga: in verticale la camera arretra per tenerlo tutto nello schermo. */
const EXPLODED_ZOOM = { landscape: 0.17, portrait: 0.52 };
const TICK = 1 / 12;

interface RigSlot {
  rig: ArtifactRig;
  kit: ArtifactKit;
  /** Contenitori per squash e rotazione. */
  holder: THREE.Group;
  byPart: Map<string, ArtifactPart>;
  hulls: THREE.Mesh[];
}

interface Hit {
  partId: string;
  control: ArtifactControl | null;
  point: THREE.Vector3;
}

export class CellBreakEngine {
  readonly feel = new GameFeel();
  private readonly renderer: THREE.WebGPURenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, 40);
  private readonly pivot = new THREE.Group();
  private readonly materials = new CelMaterials();
  private readonly live: LiveTextures;
  private composer: CelComposer | null = null;
  private particles: ParticleSystem | null = null;
  private gpuTimer: THREE.GPUTimer | null = null;
  private gpuBusy = false;

  private readonly rigs = new Map<string, RigSlot>();
  private active: RigSlot | null = null;
  private activeProject: ProjectEntry | null = null;
  private themeOverride: ThemeOverride | null = null;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private hoverPending = false;
  private hoverKey = '';
  private filter: AiModelId | null = null;
  /** Punto colpito, valido solo durante onPartClick: le scintille partono da lì. */
  private hitPoint: THREE.Vector3 | null = null;
  private captured: { control: ArtifactControl; lastY: number } | null = null;

  private raf = 0;
  private lastTime = 0;
  private time = 0;
  private tick12 = 0;
  private paused = false;
  private disposed = false;
  private ready = false;
  private drawerOpen = false;
  private drawerCoverage = 0.5;
  private width = 1;
  private height = 1;
  private quality: RenderQuality = 'auto';
  private pixelRatio = 1;
  private slowFrames = 0;
  private audio: AudioBands = SILENCE;
  private readAudio: (() => AudioBands) | null = null;
  private steerInput = { x: 0, y: 0 };
  private bassHold = 0;
  private lastExplodeEmit = false;
  private readonly stats: Telemetry;
  private readonly callouts: CalloutPoint[] = [];
  private readonly wantHdr: boolean;
  private readonly tmp = new THREE.Vector3();
  private readonly reducedMotion: boolean;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly hooks: EngineHooks,
    initial: ProjectEntry,
    options: { forceWebGL?: boolean; forceHull?: boolean } = {},
  ) {
    const caps = detectCapabilities();
    this.reducedMotion = caps.reducedMotion;
    this.forceHull = options.forceHull ?? false;
    // L'HDR va deciso prima di creare il renderer: cambia il formato del canvas.
    this.wantHdr = caps.hdr && caps.webgpu && !options.forceWebGL;
    this.renderer = new THREE.WebGPURenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      // Senza WebGPU si passa dritti a WebGL2: Three arriverebbe allo stesso punto, ma con un avviso in console.
      forceWebGL: options.forceWebGL || !caps.webgpu,
      ...(this.wantHdr ? { outputType: THREE.HalfFloatType } : {}),
    });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x000000, 0);
    this.scene.add(this.pivot);
    this.live = new LiveTextures(this.liveTheme(initial));
    this.stats = {
      fps: 0,
      frameMs: 0,
      gpuMs: null,
      cpuMs: 0,
      backend: 'webgl2',
      hdr: false,
      outline: 'mrt',
      drawCalls: 0,
      particles: 0,
      pixelRatio: 1,
    };
  }

  private readonly forceHull: boolean;

  // ------------------------------------------------------------------ avvio

  async init(): Promise<void> {
    // Le etichette 3D sono disegnate su canvas: i font devono essere già in memoria.
    await Promise.allSettled([document.fonts.load('900 64px Anybody'), document.fonts.load('700 32px Archivo')]);
    await this.renderer.init();
    if (this.disposed) return;
    const isWebGPU = this.isWebGpuBackend();
    this.stats.backend = isWebGPU ? 'webgpu' : 'webgl2';
    if (this.wantHdr && isWebGPU) this.enableHdr();
    this.applySize();

    if (this.forceHull) this.fallBackToHull(new Error('richiesto via ?outline=hull'));
    else {
      try {
        this.composer = createCelComposer(this.renderer, this.scene, this.camera, this.materials);
      } catch (error) {
        this.fallBackToHull(error);
      }
    }
    this.particles = createParticles(this.renderer, isWebGPU);
    this.scene.add(this.particles.object);
    try {
      this.gpuTimer = new THREE.GPUTimer(this.renderer);
    } catch {
      this.gpuTimer = null;
    }
    this.ready = true;
  }

  private isWebGpuBackend(): boolean {
    return (this.renderer.backend as { isWebGPUBackend?: boolean } | null)?.isWebGPUBackend === true;
  }

  /** Canvas in virgola mobile, Display-P3 ed Extended Range. Se il driver rifiuta, resta sRGB. */
  private enableHdr(): void {
    try {
      // Il getter di Three configura il canvas al primo accesso: va letto prima, o sovrascrive la nostra scelta.
      const { context, device } = this.renderer.backend as { context?: GPUCanvasContext; device?: GPUDevice };
      if (!context || !device) return;
      context.configure({
        device,
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        alphaMode: 'premultiplied',
        colorSpace: 'display-p3',
        toneMapping: { mode: 'extended' },
      });
      THREE.ColorManagement.define({ [DisplayP3ColorSpace]: DisplayP3ColorSpaceImpl });
      this.renderer.outputColorSpace = DisplayP3ColorSpace;
      this.materials.uniforms.hdrBoost.value = 1.65;
      this.stats.hdr = true;
    } catch (error) {
      console.warn('[cell-break] HDR esteso non disponibile, resto in SDR', error);
    }
  }

  /** Senza MRT: contorno a guscio invertito, disegnato direttamente sul canvas. */
  private fallBackToHull(error: unknown): void {
    if (this.stats.outline === 'hull') return;
    console.warn('[cell-break] contorni MRT non disponibili, uso il guscio invertito', error);
    this.composer?.dispose();
    this.composer = null;
    this.stats.outline = 'hull';
    for (const slot of this.rigs.values()) this.addHulls(slot);
  }

  private addHulls(slot: RigSlot): void {
    if (slot.hulls.length > 0) return;
    const solids: THREE.Mesh[] = [];
    slot.rig.root.traverse((object) => {
      if (object instanceof THREE.Mesh && object.material === this.materials.solid) solids.push(object);
    });
    for (const mesh of solids) {
      const hull = new THREE.Mesh(mesh.geometry, this.materials.hull);
      hull.raycast = () => undefined;
      mesh.add(hull);
      slot.hulls.push(hull);
    }
  }

  // ------------------------------------------------------------------ progetti

  /** Porta in scena un progetto. `direction` è il verso del cambio (-1 indietro, 1 avanti). */
  setProject(project: ProjectEntry, direction = 1, instant = false): void {
    if (this.activeProject?.id === project.id) return;
    const previous = this.active;
    this.activeProject = project;
    const swap = (): void => {
      if (this.activeProject !== project) return;
      previous?.rig.onLeave?.();
      if (previous) previous.holder.visible = false;
      this.applyTheme();
      const slot = this.rigFor(project);
      slot.holder.visible = true;
      this.active = slot;
      this.hoverKey = '';
      this.hooks.onHover(null);
      this.hooks.onControls?.(slot.rig.controls);
      if (!instant && !this.reducedMotion) {
        this.feel.enter(direction);
        this.feel.fovKick(1);
      }
    };
    this.releasePointer();
    if (instant || !this.ready || this.paused) swap();
    else {
      this.hooks.onHitstop?.(40);
      this.feel.hitstop(() => {
        swap();
        this.burst(this.tmp.set(0, 0, 0.6), 1);
      });
    }
  }

  /** Costruisce in anticipo gli altri artefatti, cedendo il main thread tra uno e l'altro. */
  async prewarm(projects: readonly ProjectEntry[]): Promise<void> {
    for (const project of projects) {
      if (this.disposed) return;
      if (!this.rigs.has(project.id)) this.rigFor(project).holder.visible = false;
      await yieldToMain();
    }
  }

  private rigFor(project: ProjectEntry): RigSlot {
    const cached = this.rigs.get(project.id);
    if (cached) return cached;
    const kit = new ArtifactKit(this.materials);
    const rig = createArtifact(project.artifact, {
      kit,
      live: this.live,
      project,
      emit: (event) => {
        if (this.active?.rig === rig || event.type === 'rim') this.handleArtifactEvent(event);
      },
    });
    const holder = new THREE.Group();
    holder.add(rig.root);
    this.pivot.add(holder);
    const slot: RigSlot = { rig, kit, holder, byPart: new Map(rig.parts.map((p) => [p.id, p])), hulls: [] };
    this.rigs.set(project.id, slot);
    if (this.filter) rig.onFilterChange?.(this.filter);
    if (this.stats.outline === 'hull') this.addHulls(slot);
    return slot;
  }

  private liveTheme(project: ProjectEntry): LiveTheme {
    return { ...project.theme, ...this.themeOverride, inkHex: project.theme.inkHex };
  }

  private applyTheme(): void {
    if (!this.activeProject) return;
    const theme = this.liveTheme(this.activeProject);
    this.materials.setTheme(theme, this.stats.hdr);
    this.live.setTheme(theme);
    this.particles?.setColors(this.materials);
  }

  /** Palette campionata con il contagocce; null torna ai colori del progetto. */
  setThemeOverride(theme: ThemeOverride | null): void {
    this.themeOverride = theme;
    this.applyTheme();
  }

  setFilter(model: AiModelId | null): void {
    this.filter = model;
    for (const slot of this.rigs.values()) slot.rig.onFilterChange?.(model);
  }

  /** La musica è partita o si è fermata da fuori: il tasto PLAY dell'artefatto si allinea. */
  notifyTrack(playing: boolean): void {
    this.active?.rig.onTrackChange?.(playing);
  }

  get controls(): readonly ArtifactControl[] {
    return this.active?.rig.controls ?? [];
  }

  /** Attiva un controllo dal HUD (tastiera, lettore di schermo, touch). */
  triggerControl(controlId: string, phase: 'down' | 'up' = 'down'): void {
    this.active?.rig.onControl(controlId, phase);
  }

  // ------------------------------------------------------------------ stato vista

  /** 0-1: accetta anche i valori analogici del grilletto. */
  setExplode(target: number): void {
    this.feel.explode.target = clamp(target, 0, 1);
    if (this.reducedMotion) this.feel.explode.snap(this.feel.explode.target);
  }

  /** `coverage` è la frazione di schermo occupata dalla scheda: l'oggetto si centra in quella che resta. */
  setDrawerOpen(open: boolean, coverage = 0.5): void {
    this.drawerOpen = open;
    this.drawerCoverage = clamp(coverage, 0, 0.8);
    this.updateFraming();
  }

  setAudioSource(read: (() => AudioBands) | null): void {
    this.readAudio = read;
  }

  setSteer(x: number, y: number): void {
    this.steerInput.x = x;
    this.steerInput.y = y;
  }

  setQuality(quality: RenderQuality): void {
    this.quality = quality;
    this.applySize();
  }

  /** Meno scintille quando il sistema è sotto stress (0-1). */
  setParticleBudget(scale: number): void {
    this.particles?.setBudget(scale);
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.canvas.hidden = paused;
    if (paused) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.ticker?.stop();
      this.releasePointer();
      this.hooks.onCallouts([], 0);
      this.stats.fps = 0;
      this.stats.gpuMs = null;
    } else if (this.ready) this.start();
  }

  start(): void {
    if (this.raf !== 0 || this.paused || this.disposed) return;
    this.lastTime = performance.now();
    this.ticker?.start();
    this.raf = requestAnimationFrame(this.frame);
  }

  /**
   * WebGPURenderer tiene un proprio requestAnimationFrame sempre acceso, senza un'API pubblica per fermarlo.
   * In Flat Mode deve tacere anche lui; se un giorno sparisse, il sito perderebbe solo questo risparmio.
   */
  private get ticker(): { start(): void; stop(): void } | null {
    return (this.renderer as unknown as { _animation: { start(): void; stop(): void } | null })._animation ?? null;
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1) return;
    this.width = width;
    this.height = height;
    this.applySize();
  }

  private applySize(): void {
    const dpr = window.devicePixelRatio || 1;
    const cap = this.quality === 'performance' ? 1 : this.quality === 'sharp' ? 2 : Math.min(2, dpr);
    this.pixelRatio = this.quality === 'sharp' ? Math.min(2, Math.max(1.5, dpr)) : Math.min(cap, dpr);
    this.stats.pixelRatio = this.pixelRatio;
    this.camera.aspect = this.width / this.height;
    if (this.renderer.initialized) {
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.setSize(this.width, this.height, false);
    }
    this.applyLineWeights();
    this.updateFraming(!this.ready);
  }

  /** I tratti sono in pixel reali: crescono con la densità e con l'altezza dello schermo. */
  private applyLineWeights(): void {
    const u = this.materials.uniforms;
    const scale = this.pixelRatio * clamp(this.height / 1000, 0.72, 1.5);
    u.outlineThickness.value = Math.max(1.5, 1.7 * scale);
    u.silhouette.value = 3.4 * scale;
    u.keylineWidth.value = 7.4 * scale;
    u.dotSpacing.value = Math.max(5.5, 8 * scale);
  }

  private updateFraming(snap = false): void {
    const aspect = this.width / this.height;
    const tan = Math.tan((19 * Math.PI) / 180);
    const portrait = aspect < 0.95;
    // In verticale l'oggetto deve stare nella larghezza, in orizzontale nell'altezza.
    const distance = Math.max(REST_DISTANCE, FRAME_HALF_W / (tan * aspect));
    const { shiftX, shiftY, distance: zoom } = this.feel;
    if (this.drawerOpen) {
      const free = 1 - this.drawerCoverage;
      if (portrait) {
        // Scheda dal basso: l'oggetto sale nella fascia libera in alto.
        zoom.target = Math.max(distance, FRAME_HALF_H / (tan * (free - HUD_TOP)));
        shiftX.target = 0;
        shiftY.target = -(this.drawerCoverage - HUD_TOP) * zoom.target * tan;
      } else {
        // Scheda da destra: l'oggetto scivola nel terzo sinistro, intero e ancora cliccabile.
        zoom.target = Math.max(distance, FRAME_HALF_W / (tan * aspect * free));
        shiftX.target = this.drawerCoverage * zoom.target * tan * aspect;
        shiftY.target = 0;
      }
    } else {
      shiftX.target = 0;
      shiftY.target = portrait ? -distance * tan * 0.1 : 0;
      zoom.target = distance;
    }
    if (snap || this.reducedMotion) {
      shiftX.snap(shiftX.target);
      shiftY.snap(shiftY.target);
      zoom.snap(zoom.target);
    }
  }

  // ------------------------------------------------------------------ puntatore

  pointerDown(x: number, y: number): PointerTarget {
    this.setPointer(x, y);
    const hit = this.pick();
    if (!hit) return 'empty';
    if (hit.control) {
      this.captured = { control: hit.control, lastY: y };
      if (hit.control.kind !== 'drag-y') this.active?.rig.onControl(hit.control.id, 'down');
      return 'control';
    }
    this.feel.beginDrag();
    return 'artifact';
  }

  pointerMove(x: number, y: number, dx: number, dy: number): void {
    this.setPointer(x, y);
    if (this.captured) {
      if (this.captured.control.kind === 'drag-y') {
        const worldPerPixel = (2 * this.camera.position.z * Math.tan((19 * Math.PI) / 180)) / this.height;
        this.active?.rig.onControlDrag?.(this.captured.control.id, (this.captured.lastY - y) * worldPerPixel);
      }
      this.captured.lastY = y;
    } else if (this.feel.isDragging) this.feel.drag(dx, dy);
    else this.hoverPending = true;
  }

  /** `moved` distingue un click da un trascinamento. */
  pointerUp(vx: number, vy: number, moved: boolean): void {
    if (this.captured) {
      const { control } = this.captured;
      if (control.kind === 'hold') this.active?.rig.onControl(control.id, 'up');
      this.captured = null;
      return;
    }
    if (!this.feel.isDragging) return;
    this.feel.endDrag(moved ? vx : 0, moved ? vy : 0);
    if (moved || !this.active) return;
    const hit = this.pick();
    if (!hit || hit.control) return;
    this.hitPoint = hit.point;
    this.active.rig.onPartClick(hit.partId, this.active.rig.root.worldToLocal(hit.point.clone()));
    this.hitPoint = null;
  }

  pointerLeave(): void {
    this.hoverPending = false;
    this.setHover(null);
  }

  private releasePointer(): void {
    if (this.captured?.control.kind === 'hold') this.active?.rig.onControl(this.captured.control.id, 'up');
    this.captured = null;
    this.feel.endDrag();
  }

  private setPointer(x: number, y: number): void {
    this.pointer.set((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1);
  }

  private pick(): Hit | null {
    if (!this.active) return null;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const first = this.raycaster.intersectObject(this.active.holder, true).find((i) => i.object.visible);
    if (!first) return null;
    let controlId: string | null = null;
    let partId = '';
    for (let node: THREE.Object3D | null = first.object; node; node = node.parent) {
      if (controlId === null && typeof node.userData.controlId === 'string') controlId = node.userData.controlId;
      if (typeof node.userData.partId === 'string') {
        partId = node.userData.partId;
        break;
      }
    }
    const control = this.active.rig.controls.find((c) => c.id === controlId) ?? null;
    return { partId, control, point: first.point };
  }

  private setHover(hit: Hit | null): void {
    const key = hit ? `${hit.partId}/${hit.control?.id ?? ''}` : '';
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.active?.rig.root.traverse((object) => {
      if (object instanceof THREE.Mesh && 'hover' in object.userData) object.userData.hover = 0;
    });
    if (hit?.control && this.active) {
      const id = hit.control.id;
      this.active.rig.root.traverse((object) => {
        if (object.userData.controlId !== id) return;
        object.traverse((child) => {
          if ('hover' in child.userData) child.userData.hover = 1;
        });
      });
    }
    this.hooks.onHover(hit ? { partId: hit.partId, control: hit.control } : null);
  }

  // ------------------------------------------------------------------ eventi artefatto

  private handleArtifactEvent(event: ArtifactEvent): void {
    switch (event.type) {
      case 'impact':
        this.impact(event.strength, event.partId);
        break;
      case 'tap':
        this.feel.punch(event.strength * 0.6);
        break;
      case 'spin':
        this.feel.yaw.kick(event.yaw);
        if (event.pitch) this.feel.pitch.kick(event.pitch);
        break;
      case 'rim':
        this.materials.uniforms.rimPower.value = event.power;
        break;
      default:
        break;
    }
    this.hooks.onArtifactEvent(event);
  }

  /** Congela 40 ms, poi rilascia squash, FOV kick e scintille insieme. */
  impact(strength = 1, partId?: string): void {
    const origin = new THREE.Vector3();
    const part = partId ? this.active?.byPart.get(partId) : undefined;
    if (this.hitPoint) origin.copy(this.hitPoint);
    else if (part) part.object.localToWorld(origin.copy(part.anchor));
    else origin.set(0, 0, 0.8);
    this.hooks.onHitstop?.(40);
    this.feel.hitstop(() => {
      this.feel.punch(strength);
      if (!this.reducedMotion) this.feel.fovKick(strength);
      this.burst(origin, strength);
    });
  }

  private burst(origin: THREE.Vector3, strength: number): void {
    if (!this.reducedMotion) this.particles?.burst(origin, strength);
  }

  // ------------------------------------------------------------------ loop

  private readonly frame = (now: number): void => {
    if (this.disposed || this.paused) return;
    this.raf = requestAnimationFrame(this.frame);
    const started = performance.now();
    const rawDt = clamp((now - this.lastTime) / 1000, 0, 0.1);
    this.lastTime = now;
    this.step(rawDt);
    this.draw();
    this.measure(rawDt, performance.now() - started);
  };

  private step(realDt: number): void {
    const { feel } = this;
    this.time += realDt;
    const tick = Math.floor(this.time / TICK);
    const onTwos = tick !== this.tick12;
    this.tick12 = tick;

    this.audio = this.readAudio?.() ?? SILENCE;
    if (onTwos) {
      this.bassHold = Math.floor(this.audio.bass * 4) / 4;
      this.materials.uniforms.audioBass.value = this.audio.bass;
    }

    feel.steer(this.steerInput.x, this.steerInput.y, realDt);
    const { dt } = feel.update(realDt);

    if (this.hoverPending && !feel.isDragging) {
      this.hoverPending = false;
      this.setHover(this.pick());
    }

    const slot = this.active;
    if (slot) {
      const explode = feel.explode.value;
      const breathe = this.reducedMotion ? 0 : Math.sin(this.time * 1.1) * 0.05;
      const sway = this.reducedMotion ? 0 : Math.sin(this.time * 0.7) * 0.07;
      const squash = feel.squash.value;
      // Micro-scala a scatti sui bassi: quattro gradini, dodici volte al secondo.
      const beat = 1 + this.bassHold * 0.022;
      const scale = feel.entrance.value * beat;
      slot.holder.scale.set((1 - squash) * scale, (1 + squash) * scale, (1 - squash) * scale);
      this.pivot.rotation.set(0.1 + feel.pitch.value, -0.3 + feel.yaw.value + sway, 0);
      this.pivot.position.y = breathe;

      const { parts } = slot.rig;
      parts.forEach((part, i) => {
        const p = staggeredExplode(explode, i, parts.length);
        part.object.position.copy(part.base).addScaledVector(part.explodedOffset, p);
        part.object.rotation.set(part.explodedRotation.x * p, part.explodedRotation.y * p, part.explodedRotation.z * p);
      });

      const frame: ArtifactFrame = {
        dt,
        time: this.time,
        tick12: this.tick12,
        onTwos,
        audio: this.audio,
        explode,
        reducedMotion: this.reducedMotion,
      };
      slot.rig.update(frame);
    }

    // Esplodendo i pezzi occupano più spazio: la camera arretra quanto basta.
    const pullBack = 1 + Math.max(0, feel.explode.value) * (this.width < this.height ? EXPLODED_ZOOM.portrait : EXPLODED_ZOOM.landscape);
    this.camera.position.set(feel.shiftX.value, feel.shiftY.value, feel.distance.value * pullBack);
    if (this.camera.fov !== feel.fov.value) this.camera.fov = feel.fov.value;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    const u = this.materials.uniforms;
    u.cameraNear.value = this.camera.near;
    u.cameraFar.value = this.camera.far;
    u.tanHalfFov.value = Math.tan((this.camera.fov * Math.PI) / 360);
    this.particles?.update(dt, this.time);
    this.emitCallouts();
  }

  private emitCallouts(): void {
    const progress = this.feel.explode.value;
    const visible = progress > 0.04 && this.active !== null;
    if (!visible) {
      if (this.lastExplodeEmit) this.hooks.onCallouts([], 0);
      this.lastExplodeEmit = false;
      return;
    }
    this.lastExplodeEmit = true;
    const parts = this.active!.rig.parts;
    this.callouts.length = 0;
    this.scene.updateMatrixWorld();
    for (const part of parts) {
      part.object.localToWorld(this.tmp.copy(part.anchor)).project(this.camera);
      this.callouts.push({
        partId: part.id,
        x: (this.tmp.x * 0.5 + 0.5) * this.width,
        y: (-this.tmp.y * 0.5 + 0.5) * this.height,
      });
    }
    this.hooks.onCallouts(this.callouts, progress);
  }

  private draw(): void {
    const timing = this.gpuTimer !== null && !this.gpuBusy && this.tick12 % 4 === 0;
    if (timing) this.gpuTimer!.begin();
    try {
      if (this.composer) this.composer.render();
      else this.renderer.render(this.scene, this.camera);
    } catch (error) {
      if (this.composer === null) throw error;
      this.fallBackToHull(error);
    }
    if (timing) {
      this.gpuBusy = true;
      this.gpuTimer!
        .end()
        .then((result) => {
          if (result) this.stats.gpuMs = this.stats.gpuMs === null ? result.delta : this.stats.gpuMs * 0.7 + result.delta * 0.3;
        })
        .catch(() => {
          this.gpuTimer = null;
        })
        .finally(() => {
          this.gpuBusy = false;
        });
    }
  }

  private measure(dt: number, cpuMs: number): void {
    const s = this.stats;
    if (dt > 0) {
      s.frameMs = s.frameMs === 0 ? dt * 1000 : s.frameMs * 0.92 + dt * 1000 * 0.08;
      s.fps = 1000 / s.frameMs;
    }
    s.cpuMs = s.cpuMs * 0.9 + cpuMs * 0.1;
    s.drawCalls = this.renderer.info.render.drawCalls;
    s.particles = this.particles?.count ?? 0;
    if (this.quality !== 'auto') return;
    // Risoluzione adattiva: scende solo sugli schermi densi, mai sotto 1 pixel per pixel CSS.
    this.slowFrames = dt > 1 / 50 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames > 90 && this.pixelRatio > 1) {
      this.slowFrames = 0;
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.25);
      s.pixelRatio = this.pixelRatio;
      this.renderer.setPixelRatio(this.pixelRatio);
      this.applyLineWeights();
    }
  }

  get telemetry(): Readonly<Telemetry> {
    return this.stats;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const slot of this.rigs.values()) {
      slot.rig.dispose();
      slot.holder.removeFromParent();
    }
    this.rigs.clear();
    this.composer?.dispose();
    this.particles?.dispose();
    this.live.dispose();
    this.materials.dispose();
    if (this.renderer.initialized) this.renderer.dispose();
  }
}
