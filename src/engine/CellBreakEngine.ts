import { DisplayP3ColorSpace, DisplayP3ColorSpaceImpl } from 'three/addons/math/ColorSpaces.js';
import * as THREE from 'three/webgpu';
import { detectCapabilities, savesData } from '../capabilities/detectCapabilities';
import { isSfxId, type SfxId } from '../data/audioManifest';
import type { ArtifactType, ProjectEntry, RenderQuality, ThemeOverride } from '../types/project';
import { loadArtifact } from './artifacts';
import { ArtifactKit } from './artifacts/kit';
import type { ArtifactControl, ArtifactEvent, ArtifactFactory, ArtifactFrame, ArtifactPart, ArtifactRig, AudioBands } from './artifacts/types';
import { CRACK_SECONDS, FrameBreak } from './break/FrameBreak';
import { type CelComposer, createCelComposer, CUT_TAN } from './celComposer';
import { CelMaterials } from './celPipeline';
import { HubStage } from './HubStage';
import { LiveTextures, type LiveTheme } from './liveTextures';
import { createParticles, type ParticleSystem } from './particles';
import { clamp, GameFeel, staggeredExplode } from './physics';
import { bandOf, type Girth, girthOf, HUB_VIEW, REST_DISTANCE, REST_TAN } from './rest';
import { loadSet } from './sets';
import { loadSketches, sketchOf } from './sketch';
import { PencilSketch } from './sketch/PencilSketch';
import type { GlyphFile } from './title/letters';
import type { TitleBox } from './title/TitleRig';
import { loadWorld } from '../worlds/scenes';
import { Director, type Pose, type ReadingMark } from './worlds/Director';
import type { WorldHand, WorldTarget, WorldView } from './worlds/types';
import { HUB_FAR, WorldStage } from './worlds/WorldStage';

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

/** Ingombro sullo schermo di tutto l'oggetto aperto, compresi i pezzi senza scheda. */
export interface CalloutBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface HoverInfo {
  partId: string;
  control: ArtifactControl | null;
}

export type PointerTarget = 'control' | 'artifact' | 'empty';

export interface EngineHooks {
  /** Si è entrati nel mondo di un progetto (true) o se ne sta uscendo (false). */
  onWorld(isLive: boolean): void;
  /** Lo spazio che il pannello del mondo lascia all'oggetto. */
  freeArea(): FreeArea;
  /** Il riquadro del titolo gigante sul palco, in pixel. */
  titleBox(): TitleBox | null;
  /** Dove finisce il menu e dove comincia la presentazione, in pixel. */
  hubGap(): HubGap | null;
  /** Un mondo comunica un suo stato (0-1) alla parte scritta, come proprietà CSS. */
  onWorldSignal(name: string, value: number): void;
  onArtifactEvent(event: ArtifactEvent): void;
  onHover(info: HoverInfo | null): void;
  /** Coordinate schermo dei pezzi, a ogni frame, solo mentre l'artefatto è aperto. */
  onCallouts(points: readonly CalloutPoint[], progress: number, bounds: Readonly<CalloutBounds>): void;
  onHitstop?(ms: number): void;
  /** I comandi dell'oggetto in scena. `isNew` è falso quando è cambiata solo un'etichetta. */
  onControls?(controls: readonly ArtifactControl[]): void;
  /** Vero se il palco dipinge da sé sfondo e titolo; falso se deve pensarci la pagina, col contorno di riserva. */
  onPainted?(isPainted: boolean): void;
  /** Il driver ha tolto la GPU alla pagina: questo motore non disegnerà più. */
  onLost?(reason: unknown): void;
  /** Il progetto scelto si sta ancora scaricando, e il palco ne mostra solo lo schizzo. Falso quando arriva o rinuncia. */
  onAwait?(isAwaiting: boolean): void;
}

const SILENCE: AudioBands = { live: false, bass: 0, mid: 0, high: 0, spectrum: new Float32Array(16) };
/** Metà larghezza e metà altezza che devono sempre stare nell'inquadratura. */
const FRAME_HALF_W = 1.95;
const FRAME_HALF_H = 1.95;
/** Quanto si sposta la camera seguendo il puntatore, in unità mondo. L'oggetto resta quasi fermo, il set scorre. */
const PARALLAX = { x: 0.46, y: 0.2, hold: 0.62 };
const HUB_POSE: Readonly<Pose> = { x: 0, y: 0, z: 0, distance: 1, elevation: 0, orbit: 0, yaw: HUB_VIEW.yaw, pitch: HUB_VIEW.pitch, roll: 0, fov: 38 };
/** Entrando in un mondo la camera parte un po' più lontana e si avvicina. */
const ARRIVAL = 1.16;
/** Aperto, l'oggetto si allarga: la camera arretra per tenerlo tutto nello schermo. In verticale sopra e sotto servono anche le schede. */
const EXPLODED_ZOOM = { landscape: 0.17, portrait: 0.6 };
/** Metà ingombro dell'oggetto aperto, in unità mondo. */
const EXPLODED_HALF_W = 2.9;
const EXPLODED_HALF_H = 2.45;
/** Pixel che le schede occupano a sinistra e a destra, o sopra e sotto in verticale. Seguono le misure di `.callout`. */
function calloutMargin(width: number, height: number, rem: number): number {
  if (width < height) return (height > 720 ? 17.3 : 14) * rem;
  return Math.max(12.3 * rem, width * 0.2 + 1.4 * rem);
}
/** In verticale, i rem occupati in alto dalla testata e in basso da menu, presentazione e bottoni. Seguono `.rail` e `.brief`, e `.stage-poster` segue loro. */
const PHONE_HUD = { top: 4.7, bottom: 16 };
/** Fino a quest'altezza in pixel un telefono è sdraiato: menu e pulsanti stanno su una riga sola, alta tanti rem. */
const LOW_HUD = { height: 520, bottom: 4.2 };
/** Aria tra l'oggetto e i testi accanto, in rem: comprende il suo bordo bianco e il suo dondolio. */
const ELBOW_ROOM = 1.5;
/** Se non basta spostarsi, la camera arretra al massimo di tanto. */
const STEP_BACK = 1.2;
/** Per quanto le crepe aspettano un oggetto non ancora scaricato: se arriva prima, il posto vuoto non si vede mai. */
const HOLD_MS = 220;
const TICK = 1 / 12;
/** Quanti fotogrammi possono aspettare la GPU: abbastanza per gli schermi veloci, pochi se ognuno dura più di `SLOW_MS`. */
const MAX_IN_FLIGHT = { fast: 4, slow: 2 };
const SLOW_MS = 50;

/** La parte di schermo che il pannello lascia all'oggetto, in frazioni 0-1 dall'angolo in alto a sinistra. */
export interface FreeArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** I due blocchi di testo ai lati dell'oggetto, nella base: `edge` è il bordo che guarda verso di lui, `top` dove cominciano. */
export interface HubGap {
  menu: { edge: number; top: number } | null;
  brief: { edge: number; top: number };
}

interface Framing {
  x: number;
  y: number;
  distance: number;
}

interface RigSlot {
  rig: ArtifactRig;
  kit: ArtifactKit;
  /** Contenitori per squash e rotazione. */
  holder: THREE.Group;
  byPart: Map<string, ArtifactPart>;
  hulls: THREE.Mesh[];
  /** Solidi e superfici di cui si proietta l'ingombro. */
  meshes: THREE.Mesh[];
  /** Quanto è largo nella base e dove sta il suo centro: sui telefoni è la larghezza a decidere la distanza. */
  girth: Girth;
}

/** Dove e come cade il taglio che cambia progetto: frazioni di schermo dall'alto a sinistra, e la direzione del gesto se c'è. */
export interface CutBlow {
  x: number;
  y: number;
  /** Radianti, con y verso il basso. */
  angle?: number;
  /** 1 = da un progetto all'altro, di più per i cambi più grandi. */
  power?: number;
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
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, HUB_FAR);
  private readonly pivot = new THREE.Group();
  /** Ciò che esiste solo nella base: sparisce dentro i mondi. */
  private readonly hubFx = new THREE.Group();
  private worlds: WorldStage | null = null;
  private hub: HubStage | null = null;
  /** Il pannello è aperto: appena il mondo è pronto ci si entra. */
  private wantsWorld = false;
  /** Si va da un mondo a uno non ancora pronto: intanto al suo posto c'è l'immagine ferma. */
  private isBridging = false;
  /** Porta in scena subito l'oggetto in arrivo, senza aspettare il fermo immagine o il suo mondo. */
  private swapNow: (() => void) | null = null;
  private readonly materials = new CelMaterials();
  private readonly live: LiveTextures;
  private composer: CelComposer | null = null;
  private frameBreak: FrameBreak | null = null;
  private sketch: PencilSketch | null = null;
  private particles: ParticleSystem | null = null;
  private gpuTimer: THREE.GPUTimer | null = null;
  private gpuBusy = false;

  private readonly rigs = new Map<string, RigSlot>();
  private readonly factories = new Map<ArtifactType, ArtifactFactory>();
  private active: RigSlot | null = null;
  /** Il progetto richiesto. */
  private activeProject: ProjectEntry | null = null;
  /** Quello il cui oggetto è in scena. */
  private shownProject: ProjectEntry | null = null;
  /** Quello che si sta ancora scaricando, e di cui il palco mostra il titolo e lo schizzo. */
  private awaited: ProjectEntry | null = null;
  private themeOverride: ThemeOverride | null = null;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private hoverPending = false;
  /** Il pezzo del set sotto il puntatore. */
  private hoveredProp: string | undefined;
  /** Il mouse è fermo sopra il palco: se è l'oggetto a spostarsi, l'etichetta va ricontrollata. */
  private isHovering = false;
  private wasMoving = false;
  private hoverKey = '';
  /** Punto colpito, valido solo durante onPartClick: le scintille partono da lì. */
  private hitPoint: THREE.Vector3 | null = null;
  private captured: { control: ArtifactControl; lastY: number } | null = null;
  /** Il mondo ha preso il gesto in corso. */
  private hand: WorldHand | null = null;
  private readonly director: Director;
  /** Ciò che la scheda sta indicando nella scena. */
  private cue: string | null = null;
  /** Quanto dista la camera da ciò che inquadra. */
  private reach = REST_DISTANCE;

  private raf = 0;
  /** Fotogrammi consegnati alla GPU e non ancora finiti. */
  private inFlight = 0;
  private lastTime = 0;
  private time = 0;
  private tick12 = 0;
  private paused = false;
  private disposed = false;
  private ready = false;
  private width = 1;
  private height = 1;
  private quality: RenderQuality = 'auto';
  /** Dimensione base del testo in pixel: la testata e il menu sono misurati su questa. */
  private rem = 16;
  private gap: HubGap | null = null;
  private pixelRatio = 1;
  private slowFrames = 0;
  private sizeDirty = false;
  private ratioDirty = false;
  /** Quanto è grande il palco sullo schermo: nella tavola indice è una vignetta, e i pixel in più li butterebbe il browser. */
  private stageScale = 1;
  /** Chi aspetta che la scena di adesso sia arrivata sullo schermo. */
  private readonly watchers: { frames: number; done(): void }[] = [];
  /** Densità e tempo per fotogramma prima che la risoluzione adattiva iniziasse a scendere. */
  private beforeDrop: { ratio: number; frameMs: number } | null = null;
  private isRatioSettled = false;
  private hasExplodeBurst = false;
  private audio: AudioBands = SILENCE;
  private readAudio: (() => AudioBands) | null = null;
  private steerInput = { x: 0, y: 0 };
  private bassHold = 0;
  private lastExplodeEmit = false;
  private readonly stats: Telemetry;
  private readonly callouts: CalloutPoint[] = [];
  private readonly calloutBounds: CalloutBounds = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  private readonly wantHdr: boolean;
  private readonly tmp = new THREE.Vector3();
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpExtent = new THREE.Box3();
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly reducedMotion: boolean;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly hooks: EngineHooks,
    initial: ProjectEntry,
    options: { forceWebGL?: boolean; forceHull?: boolean } = {},
  ) {
    const caps = detectCapabilities();
    this.reducedMotion = caps.reducedMotion;
    this.director = new Director(caps.reducedMotion);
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
    // Le usano solo i mondi: la base non ha luci di Three, quindi qui non costa nulla.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(0x000000, 0);
    this.scene.add(this.pivot, this.hubFx);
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
    // Il gestore di Three va comunque chiamato: è lui a fermare i disegni successivi.
    const stopRendering = this.renderer.onDeviceLost;
    this.renderer.onDeviceLost = (info) => {
      stopRendering.call(this.renderer, info);
      if (!this.disposed) this.hooks.onLost?.(info);
    };
    // Se cade il processo grafico, Chrome dichiara il dispositivo "destroyed" come in una chiusura voluta, e Three non avvisa.
    void (this.renderer.backend as { device?: GPUDevice }).device?.lost.then((info) => {
      if (info.reason !== 'destroyed' || this.disposed) return;
      this.renderer.onDeviceLost({ api: 'WebGPU', message: info.message, reason: info.reason, originalEvent: info });
    });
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
    const { materials, renderer, scene, camera, reducedMotion } = this;
    const { default: glyphs } = await import('./title/glyphs.json');
    if (this.disposed) return;
    this.hub = new HubStage({ renderer, materials, scene, camera, bodies: this.pivot, glyphs: glyphs as unknown as GlyphFile, emit: (event) => this.hooks.onArtifactEvent(event), isWebGPU, reducedMotion }, this.composer);
    this.hub.resize(this.width, this.height);
    if (this.composer && !reducedMotion) {
      this.frameBreak = new FrameBreak(renderer, materials, this.stats.hdr);
      void this.frameBreak.compile().catch(() => undefined);
    }
    if (this.composer) this.sketch = new PencilSketch(renderer, materials, reducedMotion);
    this.particles = createParticles(this.renderer, isWebGPU);
    this.hubFx.add(this.particles.object);
    this.worlds = new WorldStage({
      renderer: this.renderer,
      hub: this.scene,
      camera: this.camera,
      isWebGPU,
      reducedMotion: this.reducedMotion,
      bodies: this.pivot,
      current: () => this.activeProject,
      signal: (name, value) => this.hooks.onWorldSignal(name, value),
      emit: (event) => this.handleArtifactEvent(event),
    });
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
    if (this.hub) this.hub.root.visible = false;
    this.hooks.onPainted?.(false);
    for (const slot of this.rigs.values()) this.addHulls(slot);
  }

  private addHulls(slot: RigSlot): void {
    if (slot.hulls.length > 0) return;
    const solids: THREE.Mesh[] = [];
    slot.rig.root.traverse((object) => {
      if (object instanceof THREE.Mesh && object.userData.isSolid) solids.push(object);
    });
    for (const mesh of solids) {
      const hull = new THREE.Mesh(mesh.geometry, this.materials.hull);
      hull.raycast = () => undefined;
      mesh.add(hull);
      slot.hulls.push(hull);
    }
  }

  // ------------------------------------------------------------------ progetti

  /**
   * Porta in scena un progetto. `direction` è il verso del cambio (-1 indietro, 1 avanti).
   * Se il suo oggetto si sta ancora scaricando, quello di prima esce lo stesso e intanto si vede lo schizzo del nuovo.
   * Con `blow` il fotogramma di prima si rompe in quel punto e vola via a pezzi.
   * Fallisce solo se il download fallisce mentre il progetto è ancora quello richiesto: il tentativo dopo riparte da capo.
   */
  async setProject(project: ProjectEntry, direction = 1, instant = false, blow?: CutBlow): Promise<void> {
    if (this.activeProject?.id === project.id) return;
    this.activeProject = project;
    this.swapNow = null;
    if (this.wantsWorld && this.worlds?.world && !this.worlds.has(project)) {
      // Il mondo di prima parlerebbe di un altro progetto, e i suoi comandi pure.
      this.isBridging = true;
      this.hooks.onWorld(false);
      this.hooks.onControls?.([]);
    }
    if (!this.factories.has(project.artifact)) {
      const isOnStage = this.ready && !this.paused && !this.wantsWorld && !this.worlds?.world;
      if (!instant && isOnStage) this.vacate(project, direction, blow);
      try {
        await this.load(project);
      } catch (error) {
        if (this.disposed || this.activeProject !== project) return;
        this.activeProject = this.shownProject;
        this.isBridging = false;
        this.settleAwait();
        throw error;
      }
      if (this.disposed || this.activeProject !== project) return;
    }
    // Il fotogramma di prima si è già rotto quando il posto si è liberato. Se è soltanto crepato, il posto vuoto non si è mai visto.
    const isAwaited = this.awaited === project;
    const isEarly = isAwaited && this.frameBreak?.isWhole === true;
    if (isAwaited) blow = undefined;
    const previous = this.active;
    let isDone = false;
    const swap = (): void => {
      if (this.activeProject !== project || isDone) return;
      isDone = true;
      this.swapNow = null;
      const isInstant = instant || this.reducedMotion || this.isBridging || this.paused;
      this.isBridging = false;
      const slot = this.rigFor(project);
      // Appena costruito è già visibile, ma l'ultima immagine da congelare è ancora di chi se ne va.
      if (slot !== previous) slot.holder.visible = false;
      // Da un mondo all'altro senza ripassare dalla base: l'ultimo fotogramma si congela prima di toccare la scena.
      const isTravelling = this.wantsWorld && this.worlds?.world != null && this.worlds.open(project, this.drawScene, isInstant);
      const isBreaking = blow !== undefined && !isInstant && !isTravelling && !this.worlds?.world && this.composer !== null && this.frameBreak !== null;
      // Il fotogramma di prima si congela adesso, che la scena è ancora la sua.
      if (isBreaking) this.frameBreak!.freeze(this.drawScene);
      if (!isTravelling && this.worlds?.world) this.leaveWorld(true);
      previous?.rig.onLeave?.();
      if (previous) previous.holder.visible = false;
      this.applyTheme();
      slot.holder.visible = true;
      this.active = slot;
      this.shownProject = project;
      const isLanding = isAwaited && !isEarly && !isInstant;
      this.settleAwait(isLanding);
      this.showSet(project, slot, direction, isInstant);
      if (isTravelling) {
        this.arrive();
        if (!this.paused) this.hooks.onWorld(true);
      } else if (this.wantsWorld) this.enterWhenReady();
      else this.updateFraming(isInstant);
      this.hoverKey = '';
      this.hooks.onHover(null);
      this.hooks.onControls?.(slot.rig.controls);
      if (isLanding) {
        this.feel.land();
        this.feel.fovKick(0.5);
      } else if (!instant && !this.reducedMotion && !isTravelling) {
        this.feel.enter(direction);
        this.feel.fovKick(1);
      }
      if (isBreaking) this.breakFrame(blow!, direction);
    };
    this.releasePointer();
    if (this.wantsWorld && this.worlds?.world && !instant && !this.paused) {
      this.swapNow = swap;
      void this.prepareWorld(project).then(swap, swap);
    } else if (instant || !this.ready || this.paused || this.isCovered) {
      // Il fermo immagine finisce solo se il palco disegna.
      swap();
    } else if (blow && this.frameBreak && this.composer && !this.worlds?.world) {
      // Il fermo immagine è quello delle crepe: la scena nuova si muove quando i pezzi si staccano.
      swap();
    } else if (isEarly) {
      swap();
      this.feel.thaw(this.frameBreak!.crackLeft * 1000);
    } else {
      this.swapNow = swap;
      this.hooks.onHitstop?.(40);
      this.feel.hitstop(() => {
        if (isDone) return;
        swap();
        this.burst(this.tmp.set(0, 0, 0.6), 1);
        if (isAwaited) this.hooks.onArtifactEvent({ type: 'sfx', id: 'press_stamp', gain: 0.6 });
      });
    }
  }

  /**
   * Libera il palco per un progetto che si sta ancora scaricando, così la pagina e la scena parlano sempre della stessa cosa.
   * Restano il titolo nuovo, un foglio bianco al posto del set e lo schizzo di chi arriva.
   */
  private vacate(project: ProjectEntry, direction: number, blow?: CutBlow): void {
    const { active: previous, frameBreak, composer, reducedMotion } = this;
    this.releasePointer();
    const isBreaking = blow !== undefined && composer !== null && frameBreak !== null;
    if (isBreaking) frameBreak.freeze(this.drawScene);
    previous?.rig.onLeave?.();
    if (previous) previous.holder.visible = false;
    this.active = this.shownProject = null;
    this.awaited = project;
    this.applyTheme();
    if (composer) {
      this.hub?.announce(project, direction, reducedMotion);
      this.draft(project);
    }
    this.updateFraming(reducedMotion);
    this.hoverKey = '';
    this.hooks.onHover(null);
    this.hooks.onControls?.([]);
    this.hooks.onAwait?.(true);
    if (!reducedMotion) this.feel.fovKick(1);
    if (isBreaking) this.breakFrame(blow, direction, HOLD_MS);
  }

  /** Lo schizzo di chi arriva, e il titolo messo dove starà con lui. */
  private draft(project: ProjectEntry): void {
    const sketch = sketchOf(project.artifact);
    if (sketch) this.sketch?.show(sketch);
    else {
      this.sketch?.hide();
      // Al primissimo cambio può mancare anche lui: quando c'è, si comincia a disegnare.
      void loadSketches().then(() => {
        if (this.awaited !== project || this.disposed || !sketchOf(project.artifact)) return;
        this.draft(project);
        this.updateFraming();
      });
    }
    this.layoutTitle();
  }

  /** L'attesa è finita, in un modo o nell'altro. `isLanding`: l'oggetto sta cadendo sul suo schizzo. */
  private settleAwait(isLanding = false): void {
    if (!this.awaited) return;
    this.awaited = null;
    this.sketch?.hide(isLanding);
    this.hooks.onAwait?.(false);
  }

  /** La pagina parla già di un progetto che qui non è ancora arrivato: meglio il suo schizzo dell'oggetto di un altro. */
  private catchUp(): void {
    const { activeProject: project } = this;
    if (project && project !== this.shownProject && project !== this.awaited) this.vacate(project, 1);
  }

  /** `holdMs`: per quanto il fotogramma resta crepato prima di andare in pezzi. */
  private breakFrame(blow: CutBlow, direction: number, holdMs = CRACK_SECONDS * 1000): void {
    const aspect = this.width / this.height;
    const [x, y] = [(blow.x * 2 - 1) * aspect, 1 - blow.y * 2];
    // Senza un gesto il taglio segue la diagonale del sito, inclinata come il logo.
    const angle = blow.angle === undefined ? Math.PI / 2 - Math.atan(CUT_TAN) * direction : -blow.angle;
    const power = blow.power ?? 1;
    this.frameBreak!.start(aspect, { x, y, angle, power, direction });
    this.hooks.onHitstop?.(holdMs);
    this.feel.hitstop(() => {
      // Le scintille partono da dove è caduto il colpo, sul piano dell'oggetto.
      this.raycaster.setFromCamera(new THREE.Vector2(blow.x * 2 - 1, 1 - blow.y * 2), this.camera);
      const { origin, direction: ray } = this.raycaster.ray;
      this.burst(this.tmp.copy(origin).addScaledVector(ray, (0.6 - origin.z) / ray.z), power);
    }, holdMs);
  }

  /**
   * La copertina di apertura si rompe come un fotogramma qualsiasi, e dietro il progetto in scena fa la sua entrata.
   * Si risolve quando il palco mostra già i pezzi; null se qui il foglio non si può rompere.
   */
  breakCover(cover: ImageBitmap, blow: CutBlow): Promise<void> | null {
    const { active, shownProject: project, frameBreak } = this;
    if (!frameBreak || !this.composer || !active || !project || !this.ready || this.isCovered || this.paused || this.worlds?.world) return null;
    frameBreak.freezeImage(cover);
    this.showSet(project, active, 1, false);
    this.feel.enter(1);
    this.feel.fovKick(1);
    this.breakFrame(blow, 1);
    return this.drawn();
  }

  /** Il set segue l'oggetto. Se non è ancora pronto, l'oggetto entra lo stesso e il set gli si monta intorno. */
  private showSet(project: ProjectEntry, slot: RigSlot, direction: number, isInstant: boolean): void {
    if (!this.hub || !this.composer) return;
    this.hub.show(project, direction, isInstant);
    this.layoutTitle();
    if (!this.hub.has(project)) void this.hub.prepare(project, slot.rig);
  }

  /** Scarica il codice e i modelli di un oggetto, e intanto il codice del suo set. */
  private async load(project: ProjectEntry): Promise<void> {
    if (this.composer) void loadSet(project.artifact).catch(() => undefined);
    const factory = await loadArtifact(project.artifact);
    this.factories.set(project.artifact, factory);
  }

  /** Qualcuno sta per scegliere questo progetto: comincia ad arrivare. Se non ci riesce, si riprova quando serve davvero. */
  fetch(project: ProjectEntry): void {
    if (this.ready && !this.factories.has(project.artifact) && !savesData()) void this.load(project).catch(() => undefined);
  }

  /** Porta qui gli schizzi di tutti gli oggetti e prepara la matita: sono pochi kilobyte, e servono proprio a chi ha la rete lenta. */
  async sharpen(): Promise<void> {
    await loadSketches();
    const sketch = this.shownProject && sketchOf(this.shownProject.artifact);
    if (sketch && !this.disposed) await this.sketch?.compile(sketch, this.camera).catch(() => undefined);
  }

  /** Scarica e costruisce oggetto e set di un progetto, senza portarlo in scena. Null se non si può, e lo si riproverà quando serve. */
  async prepareHub(project: ProjectEntry): Promise<RigSlot | null> {
    if (!this.ready) return null;
    try {
      await this.load(project);
    } catch (error) {
      console.warn(`[cell-break] oggetto "${project.id}" non scaricato`, error);
      return null;
    }
    if (this.disposed) return null;
    const slot = this.rigFor(project);
    if (slot !== this.active) slot.holder.visible = false;
    if (this.composer) await this.hub?.prepare(project, slot.rig);
    return this.disposed ? null : slot;
  }

  /** Il palco diventa una vignetta della tavola indice, o torna a tutto schermo. */
  setIndexed(isIndexed: boolean): void {
    this.hub?.setIndexed(isIndexed);
  }

  /** La vignetta sotto la mano ha preso vita: l'oggetto sobbalza e il set con lui. */
  greet(): void {
    this.feel.punch(0.5);
    this.burst(this.tmp.set(0, 0, 0.6), 0.45);
  }

  /** `scale` 0-1: quanto si vede grande il palco. Le linee restano spesse uguali sullo schermo. */
  setStageScale(scale: number): void {
    if (this.stageScale === scale) return;
    this.stageScale = scale;
    this.ratioDirty = true;
  }

  /** Si risolve quando la scena com'è adesso è sullo schermo. */
  drawn(): Promise<void> {
    if (this.paused || this.disposed || this.raf === 0) return Promise.resolve();
    return new Promise((done) => this.watchers.push({ frames: 2, done }));
  }

  private notifyDrawn(): void {
    for (let i = this.watchers.length - 1; i >= 0; i--) {
      const watcher = this.watchers[i]!;
      if (--watcher.frames > 0) continue;
      this.watchers.splice(i, 1);
      watcher.done();
    }
  }

  // ------------------------------------------------------------------ mondi

  /** Prepara in anticipo il mondo di un progetto: da qui in poi entrarci è immediato. */
  async prepareWorld(project: ProjectEntry): Promise<void> {
    const slot = await this.prepareHub(project);
    if (slot) await this.worlds?.prepare(project, slot, () => loadWorld(project.artifact));
  }

  /** Apre o chiude il mondo del progetto in scena. `instant`: la base riappare di netto, senza viaggio. */
  setWorld(isOpen: boolean, instant = false): void {
    if (this.wantsWorld === isOpen) return;
    this.wantsWorld = isOpen;
    if (this.paused || !this.ready) return;
    if (!this.active) {
      // Il palco è vuoto. Se nel mondo si è passati a un altro progetto, qui c'è ancora lo schizzo di quello di prima.
      if (!isOpen) this.catchUp();
      return;
    }
    if (!isOpen) {
      this.leaveWorld(instant || this.isBridging || this.reducedMotion);
      this.swapNow?.();
      this.isBridging = false;
      this.catchUp();
    } else if (this.swapNow) this.swapNow();
    else this.enterWhenReady();
  }

  /** Dove si sta leggendo la scheda: la camera va verso le inquadrature di quelle parti. */
  read(marks: readonly ReadingMark[], progress: number): void {
    this.director.read(marks, progress);
  }

  /** La scheda indica qualcosa della scena, o smette. */
  point(cue: string | null): void {
    this.cue = cue;
  }

  /** Il pannello ha cambiato misura: l'oggetto si ricentra nello spazio che resta. */
  layoutChanged(): void {
    this.updateFraming();
  }

  private enterWhenReady(): void {
    const project = this.activeProject;
    if (!project || !this.worlds || this.paused) return;
    if (project !== this.shownProject) {
      // Il suo oggetto sta ancora arrivando: quando arriva si entra da lì. Intanto i comandi di quello vecchio non servono.
      this.hooks.onControls?.([]);
      return;
    }
    // Se è pronto si vede il passaggio dal cel shading; se arriva dopo, intanto c'è la sua immagine ferma e il 3D la sostituisce di netto.
    if (this.worlds.has(project)) {
      this.enter(project, this.reducedMotion);
      return;
    }
    void this.prepareWorld(project).then(() => {
      if (this.wantsWorld && !this.disposed && !this.paused && this.activeProject === project && !this.worlds?.world) this.enter(project, true);
    });
  }

  private enter(project: ProjectEntry, isInstant: boolean): void {
    if (!this.worlds?.open(project, this.drawScene, isInstant)) return;
    this.arrive();
    this.hooks.onWorld(true);
  }

  /** La camera prende la posa del mondo appena aperto e ci arriva con un piccolo carrello. */
  private arrive(): void {
    this.updateFraming(true);
    this.director.arrive();
    if (!this.reducedMotion) this.feel.distance.value *= ARRIVAL;
  }

  private leaveWorld(isInstant = this.reducedMotion): void {
    if (this.worlds?.world) this.worlds.close(this.drawHub, this.settleHub, isInstant);
    else this.updateFraming();
    this.hooks.onWorld(false);
  }

  /** Il mondo non si vede più: la camera è già dove la base la vuole. */
  private readonly settleHub = (): void => this.updateFraming(true);

  /** Disegna la base com'è a riposo, mentre in scena c'è ancora un mondo: serve per il fotogramma congelato dell'uscita. */
  private readonly drawHub = (): void => {
    const { shiftX, shiftY, distance } = this.feel;
    const saved = [shiftX.value, shiftY.value, distance.value] as const;
    const hub = this.framing(HUB_VIEW, null);
    [shiftX.value, shiftY.value, distance.value] = [hub.x, hub.y, hub.distance];
    this.pose(HUB_VIEW);
    this.drawBase();
    [shiftX.value, shiftY.value, distance.value] = saved;
    this.pose(this.view);
  };

  private get view(): WorldView {
    return this.worlds?.world?.view ?? (this.worlds?.world ? {} : HUB_VIEW);
  }

  private rigFor(project: ProjectEntry): RigSlot {
    const cached = this.rigs.get(project.id);
    if (cached) return cached;
    const kit = new ArtifactKit(this.materials);
    const factory = this.factories.get(project.artifact);
    if (!factory) throw new Error(`oggetto non ancora caricato: ${project.artifact}`);
    const rig = factory({
      kit,
      live: this.live,
      project,
      interactSfx: this.interactSfx(project),
      emit: (event) => {
        if (event.type === 'control') this.updateControl(rig, event);
        else if (this.active?.rig === rig || event.type === 'rim') this.handleArtifactEvent(event);
      },
    });
    const holder = new THREE.Group();
    holder.add(rig.root);
    this.pivot.add(holder);
    const meshes: THREE.Mesh[] = [];
    rig.root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.computeBoundingBox();
      meshes.push(object);
    });
    const slot: RigSlot = { rig, kit, holder, byPart: new Map(rig.parts.map((p) => [p.id, p])), hulls: [], meshes, girth: girthOf(rig.root, meshes) };
    this.rigs.set(project.id, slot);
    if (this.stats.outline === 'hull') this.addHulls(slot);
    return slot;
  }

  private interactSfx({ id, audio }: ProjectEntry): SfxId {
    if (isSfxId(audio.interactSfxId)) return audio.interactSfxId;
    console.warn(`[cell-break] projects.json: "${audio.interactSfxId}" (${id}) non è uno slot di audioManifest.ts`);
    return 'part_tap';
  }

  private liveTheme(project: ProjectEntry): LiveTheme {
    return { ...project.theme, ...this.themeOverride, inkHex: project.theme.inkHex };
  }

  private applyTheme(): void {
    if (!this.activeProject) return;
    const theme = this.liveTheme(this.activeProject);
    this.materials.setTheme(theme, this.stats.hdr);
    this.hub?.applyTheme();
    this.sketch?.applyTheme();
    this.live.setTheme(theme);
    this.particles?.setColors(this.materials);
  }

  /** Palette campionata con il contagocce; null torna ai colori del progetto. */
  setThemeOverride(theme: ThemeOverride | null): void {
    this.themeOverride = theme;
    this.applyTheme();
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
    this.updateFraming();
    // Una sola raffica per apertura, anche se il grilletto analogico ci arriva a piccoli passi.
    if (target > 0.5 && !this.hasExplodeBurst && this.ready && !this.paused) this.burst(this.tmp.set(0, 0, 0.6), 0.6);
    this.hasExplodeBurst = target > (this.hasExplodeBurst ? 0 : 0.5);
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
    this.requestSize();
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
      this.frameBreak?.stop();
      this.hooks.onCallouts([], 0, this.calloutBounds);
      this.stats.fps = 0;
      this.stats.gpuMs = null;
      for (const { done } of this.watchers.splice(0)) done();
    } else if (this.ready) {
      // Mentre il palco era fermo il pannello può essersi aperto o chiuso.
      if (!this.wantsWorld) this.leaveWorld(true);
      else if (this.worlds?.world) this.hooks.onWorld(true);
      else this.enterWhenReady();
      if (!this.wantsWorld) this.catchUp();
      this.start();
    }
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
    this.requestSize();
  }

  /** Cambiare misura svuota il canvas: a motore acceso si aspetta l'inizio del fotogramma che lo ridisegna. */
  private requestSize(): void {
    if (this.ready) this.sizeDirty = true;
    else this.applySize();
  }

  private applySize(): void {
    this.sizeDirty = this.ratioDirty = this.isRatioSettled = false;
    this.beforeDrop = null;
    this.slowFrames = 0;
    const dpr = window.devicePixelRatio || 1;
    const cap = this.quality === 'performance' ? 1 : this.quality === 'sharp' ? 2 : Math.min(2, dpr);
    this.pixelRatio = this.quality === 'sharp' ? Math.min(2, Math.max(1.5, dpr)) : Math.min(cap, dpr);
    this.stats.pixelRatio = this.pixelRatio;
    this.camera.aspect = this.width / this.height;
    this.rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    if (this.renderer.initialized) {
      this.renderer.setPixelRatio(this.drawRatio);
      this.renderer.setSize(this.width, this.height, false);
    }
    this.applyLineWeights();
    this.hub?.resize(this.width, this.height);
    this.layoutTitle();
    this.updateFraming(!this.ready);
  }

  private setRatio(ratio: number): void {
    this.pixelRatio = ratio;
    this.stats.pixelRatio = ratio;
    this.ratioDirty = true;
  }

  private get drawRatio(): number {
    return Math.max(0.16, this.pixelRatio * this.stageScale);
  }

  private applyRatio(): void {
    this.ratioDirty = false;
    this.renderer.setPixelRatio(this.drawRatio);
    this.applyLineWeights();
  }

  /** I tratti sono in pixel reali: crescono con la densità e con l'altezza dello schermo. */
  private applyLineWeights(): void {
    const u = this.materials.uniforms;
    const scale = this.drawRatio * clamp(this.height / 1000, 0.72, 1.5);
    u.outlineThickness.value = Math.max(1.5, 1.7 * scale);
    u.silhouette.value = 3.4 * scale;
    u.keylineWidth.value = 7.4 * scale;
    u.dotSpacing.value = Math.max(5.5, 8 * scale);
    u.cutDots.value = 21 * scale;
  }

  /** Il titolo 3D sta dove la pagina ha il suo `h1`: si rilegge quando cambia la finestra o il progetto. */
  layoutTitle(): void {
    this.gap = this.hooks.hubGap();
    const box = this.hooks.titleBox();
    if (box && this.hub) this.hub.layoutTitle(box, { width: this.width, height: this.height }, this.framing(HUB_VIEW, null, 0));
  }

  private updateFraming(snap = false): void {
    const isInWorld = this.worlds?.world != null;
    const { x, y, distance } = this.framing(this.view, isInWorld ? this.hooks.freeArea() : null);
    const { shiftX, shiftY, distance: zoom } = this.feel;
    shiftX.target = x;
    shiftY.target = y;
    zoom.target = distance;
    if (snap || this.reducedMotion) {
      shiftX.snap(x);
      shiftY.snap(y);
      zoom.snap(distance);
    }
  }

  /** Quanto arretrare e di quanto spostarsi perché l'oggetto stia tutto nello spazio libero. */
  private framing(view: WorldView, area: FreeArea | null, open = this.feel.explode.target): Framing {
    const aspect = this.width / this.height;
    const tan = REST_TAN;
    // In verticale l'oggetto deve stare nella larghezza, in orizzontale nell'altezza.
    const rest = Math.max(REST_DISTANCE, FRAME_HALF_W / (tan * aspect));
    const girth = this.active?.girth ?? this.sketch?.girth;
    if (area) {
      const freeW = clamp(area.right - area.left, 0.15, 1);
      const freeH = clamp(area.bottom - area.top, 0.15, 1);
      // Aperto l'oggetto è più largo e la camera arretra (`pullBack`): contano entrambi per centrarlo nello spazio libero.
      const pull = 1 + open * (this.width < this.height ? EXPLODED_ZOOM.portrait : EXPLODED_ZOOM.landscape);
      const halfW = FRAME_HALF_W + (EXPLODED_HALF_W * 1.1 - FRAME_HALF_W) * open;
      const halfH = FRAME_HALF_H + (EXPLODED_HALF_H - FRAME_HALF_H) * open;
      const distance = Math.max(REST_DISTANCE, halfW / (tan * aspect * freeW * pull), halfH / (tan * freeH * pull)) * (view.distance ?? 1);
      return {
        x: (1 - area.left - area.right) * distance * pull * tan * aspect,
        y: (area.top + area.bottom - 1) * distance * pull * tan,
        distance,
      };
    }
    const portrait = aspect < 0.95;
    const { rem } = this;
    const between = Math.max(0.3, 1 - ((PHONE_HUD.top + PHONE_HUD.bottom) * rem) / this.height);
    const base = portrait && girth ? Math.max(rest, girth.half / (tan * aspect), FRAME_HALF_H / (tan * between)) : rest;
    // Chiuso, l'oggetto sta un po' più in alto del centro, quanto basta per non finire sotto il menu; aperto scende e lascia sopra il posto alle schede.
    const clearing = (foot: number): number => FRAME_HALF_H / (base * tan) + (2 * foot * rem) / this.height - 1;
    const lift = portrait ? Math.max(0.1, clearing(PHONE_HUD.bottom)) : this.height <= LOW_HUD.height ? Math.max(0, clearing(LOW_HUD.bottom)) : 0;
    const y = -base * tan * lift * (1 - open);
    // Aperto, l'oggetto deve stare in mezzo alle schede: dove lo spazio è poco la camera arretra ancora.
    const upright = aspect < 1;
    const free = 1 - (2 * calloutMargin(this.width, this.height, rem)) / (upright ? this.height : this.width);
    const need = upright ? EXPLODED_HALF_H / (1 + EXPLODED_ZOOM.portrait) : EXPLODED_HALF_W / aspect / (1 + EXPLODED_ZOOM.landscape);
    const fit = Math.max(1, need / (tan * base * Math.max(0.25, free)));
    if (portrait || !girth) return { x: (girth?.center ?? 0) * (1 - open), y, distance: base * (1 + (fit - 1) * open) };
    const { x, stepBack } = this.elbow(girth, base, tan * aspect);
    return { x: x * (1 - open), y, distance: base * (stepBack + (fit - stepBack) * open) };
  }

  /** Sugli schermi larghi i testi stanno ai lati: se la base dell'oggetto ci finirebbe sotto, la camera si sposta quanto basta. */
  private elbow({ feet }: Girth, base: number, reach: number): { x: number; stepBack: number } {
    const { gap, width, height, rem } = this;
    if (!gap) return { x: 0, stepBack: 1 };
    const below = (top: number): Girth['feet'][number] => feet[bandOf(1 - (2 * top) / height)]!;
    const near = REST_DISTANCE / base;
    const side = (px: number): number => ((2 * px) / width - 1) * reach;
    const [from, to] = [gap.menu ? side(gap.menu.edge + ELBOW_ROOM * rem) : -reach, side(gap.brief.edge - ELBOW_ROOM * rem)];
    const [left, right] = [gap.menu ? below(gap.menu.top).left * near : 0, below(gap.brief.top).right * near];
    const stepBack = clamp((right - left) / Math.max(to - from, 0.01), 1, STEP_BACK);
    const over = right / stepBack - to;
    const under = from - left / stepBack;
    // Se non ci sta comunque, si divide il fastidio a metà.
    const shift = over > 0 && under > 0 ? (over - under) / 2 : over > 0 ? over : under > 0 ? -under : 0;
    return { x: shift * base * stepBack, stepBack };
  }

  // ------------------------------------------------------------------ puntatore

  pointerDown(x: number, y: number): PointerTarget {
    this.setPointer(x, y);
    const hit = this.pick();
    if (!hit) {
      const hand = this.worlds?.world?.hand;
      if (!hand?.down(this.raycaster)) return 'empty';
      this.hand = hand;
      return 'control';
    }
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
    this.isHovering = true;
    if (this.hand) {
      this.raycaster.setFromCamera(this.pointer, this.camera);
      this.hand.move?.(this.raycaster, dx / this.height, -dy / this.height);
    } else if (this.captured) {
      if (this.captured.control.kind === 'drag-y') {
        const worldPerPixel = (2 * this.reach * REST_TAN) / this.height;
        this.active?.rig.onControlDrag?.(this.captured.control.id, (this.captured.lastY - y) * worldPerPixel);
      }
      this.captured.lastY = y;
    } else if (this.feel.isDragging) this.feel.drag(dx, dy);
    else this.hoverPending = true;
  }

  /** `moved` distingue un click da un trascinamento. */
  pointerUp(vx: number, vy: number, moved: boolean): void {
    if (this.hand) {
      this.dropHand(!moved);
      this.hoverPending = this.isHovering;
      return;
    }
    if (this.captured) {
      const { control } = this.captured;
      if (control.kind === 'hold') this.active?.rig.onControl(control.id, 'up');
      this.captured = null;
      // Il comando può essersi spostato via dal puntatore: la sua etichetta va ricontrollata.
      this.hoverPending = this.isHovering;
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

  /** Il puntatore ovunque sulla pagina, anche sopra i comandi: muove la camera e il pennello. */
  gaze(x: number, y: number): void {
    if (this.reducedMotion) return;
    this.hub?.point(x / this.width, y / this.height);
    this.director.point((x / this.width) * 2 - 1, 1 - (y / this.height) * 2);
  }

  gazeAway(): void {
    this.hub?.unpoint();
    this.director.point(0, 0);
  }

  /** Un tocco dove l'oggetto non c'è. */
  tap(x: number, y: number): void {
    this.setPointer(x, y);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const world = this.worlds?.world;
    if (world) world.onTap?.(this.raycaster);
    else this.hub?.tap(this.raycaster, x / this.width, y / this.height);
  }

  pointerLeave(): void {
    this.hoverPending = this.isHovering = false;
    this.hoveredProp = undefined;
    this.hoverKey = '-';
    this.setHover(null);
  }

  private releasePointer(): void {
    if (this.captured?.control.kind === 'hold') this.active?.rig.onControl(this.captured.control.id, 'up');
    this.captured = null;
    this.dropHand(false);
    this.feel.endDrag();
  }

  private dropHand(isTap: boolean): void {
    const { hand } = this;
    if (!hand) return;
    this.hand = null;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    hand.up?.(this.raycaster, isTap);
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
    if (!this.worlds?.world) this.hub?.onEvent(event);
    this.hooks.onArtifactEvent(event);
  }

  /** Vale anche per un oggetto fuori scena: quando ci si torna, i bottoni dicono già la cosa giusta. */
  private updateControl(rig: ArtifactRig, { id, label, isOn }: Extract<ArtifactEvent, { type: 'control' }>): void {
    const control = rig.controls.find((c) => c.id === id);
    if (!control || (control.label === (label ?? control.label) && control.isOn === (isOn ?? control.isOn))) return;
    rig.controls = rig.controls.map((c) => (c === control ? { ...c, label: label ?? c.label, isOn: isOn ?? c.isOn } : c));
    if (this.active?.rig !== rig) return;
    // L'etichetta sotto il puntatore è quella vecchia: si rilegge al prossimo fotogramma.
    this.hoverKey = '';
    this.hoverPending = this.isHovering;
    this.hooks.onControls?.(rig.controls);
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
    if (this.reducedMotion) return;
    const world = this.worlds?.world;
    if (world) world.onImpact?.(origin, strength);
    else {
      this.particles?.burst(origin, strength);
      this.hub?.shock(origin, strength);
    }
  }

  // ------------------------------------------------------------------ loop

  private readonly frame = (now: number): void => {
    if (this.disposed || this.paused) return;
    this.raf = requestAnimationFrame(this.frame);
    if (this.inFlight >= (this.stats.frameMs > SLOW_MS ? MAX_IN_FLIGHT.slow : MAX_IN_FLIGHT.fast)) return;
    if (this.isCovered) {
      this.lastTime = now;
      return;
    }
    const started = performance.now();
    const rawDt = clamp((now - this.lastTime) / 1000, 0, 0.1);
    this.lastTime = now;
    if (this.sizeDirty) this.applySize();
    else if (this.ratioDirty) this.applyRatio();
    this.step(rawDt);
    this.draw();
    if (this.watchers.length > 0) this.notifyDrawn();
    this.trackQueue();
    this.measure(rawDt, performance.now() - started);
  };

  /** Davanti c'è l'immagine ferma di un mondo in preparazione: la GPU serve tutta a lui. */
  private get isCovered(): boolean {
    return this.isBridging || (this.wantsWorld && !this.worlds?.world);
  }

  /** Su una GPU lenta i fotogrammi si accumulerebbero in coda, e un mondo aperto adesso si vedrebbe molti secondi dopo. */
  private trackQueue(): void {
    const queue = (this.renderer.backend as { device?: GPUDevice }).device?.queue;
    if (!queue) return;
    this.inFlight++;
    const done = (): void => {
      this.inFlight--;
    };
    void queue.onSubmittedWorkDone().then(done, done);
  }

  private step(realDt: number): void {
    const { feel } = this;
    this.time += realDt;
    const tick = Math.floor(this.time / TICK);
    const onTwos = tick !== this.tick12;
    this.tick12 = tick;

    this.audio = this.readAudio?.() ?? SILENCE;
    if (onTwos) {
      const bass = this.reducedMotion ? 0 : this.audio.bass;
      this.bassHold = Math.floor(bass * 4) / 4;
      this.materials.uniforms.audioBass.value = bass;
    }

    feel.steer(this.steerInput.x, this.steerInput.y, realDt);
    const { dt, frozen } = feel.update(realDt);
    this.worlds?.step(realDt);
    this.frameBreak?.step(realDt, frozen);
    this.sketch?.step(dt, onTwos, this.pivot.position.y);

    const slot = this.active;
    const explode = feel.explode.value;
    const frame: ArtifactFrame = {
      dt,
      time: this.time,
      tick12: this.tick12,
      onTwos,
      audio: this.audio,
      explode,
      reducedMotion: this.reducedMotion,
    };
    if (slot) {
      const squash = feel.squash.value;
      // Micro-scala a scatti sui bassi: quattro gradini, dodici volte al secondo.
      const beat = 1 + this.bassHold * 0.022;
      const scale = feel.entrance.value * beat;
      slot.holder.scale.set((1 - squash) * scale, (1 + squash) * scale, (1 - squash) * scale);

      const { parts } = slot.rig;
      parts.forEach((part, i) => {
        const p = staggeredExplode(explode, i, parts.length);
        part.object.position.copy(part.base).addScaledVector(part.explodedOffset, p);
        part.object.rotation.set(part.explodedRotation.x * p, part.explodedRotation.y * p, part.explodedRotation.z * p);
      });

      slot.rig.update(frame);
    }

    const world = this.worlds?.world;
    if (world) {
      // Prima la camera, poi il mondo: ciò che si allinea a lei legge la posa di questo fotogramma.
      this.director.update(world, { ...HUB_VIEW, ...world.view }, realDt, explode);
      this.pose(this.view);
      this.pivot.updateMatrixWorld();
      const aside = { x: feel.shiftX.value / feel.distance.value, y: feel.shiftY.value / feel.distance.value };
      this.worlds!.update({ ...frame, enter: this.worlds!.enter, pointer: this.pointer, gaze: this.director.gaze, shot: this.director.weight, progress: this.director.progress, cue: this.cue, aside });
    } else {
      this.hub?.update(frame, realDt);
      this.pose(this.view);
      this.hub?.prepareDraw(realDt, onTwos);
    }
    this.particles?.update(dt, this.time);
    this.updateHover();
    this.emitCallouts();
  }

  /** Mette oggetto e camera nella posa richiesta, con le molle dove sono adesso. */
  private pose(view: WorldView): void {
    const { feel, camera } = this;
    const { isGrounded = false } = view;
    const isHub = view === HUB_VIEW;
    const { yaw, pitch, elevation, orbit, roll, distance, fov, ...look } = isHub ? HUB_POSE : this.director.pose;
    const floats = !this.reducedMotion && !isGrounded;
    this.pivot.rotation.set(pitch + feel.pitch.value * (isGrounded ? 0.35 : 1), yaw + feel.yaw.value + (floats ? Math.sin(this.time * 0.7) * 0.07 : 0), 0);
    this.pivot.position.y = floats ? Math.sin(this.time * 1.1) * 0.05 : 0;
    // Esplodendo i pezzi occupano più spazio: la camera arretra quanto basta.
    const pullBack = 1 + Math.max(0, feel.explode.value) * (this.width < this.height ? EXPLODED_ZOOM.portrait : EXPLODED_ZOOM.landscape);
    // `feel.distance` è già la distanza a riposo: conta solo quanto l'inquadratura se ne scosta.
    const zoom = distance / (view.distance ?? 1);
    this.reach = feel.distance.value * pullBack * zoom;
    // Il campo visivo cambia la prospettiva e non la grandezza: la camera compensa spostandosi.
    const lens = REST_TAN / Math.tan((fov * Math.PI) / 360);
    camera.rotation.set(-elevation, orbit, roll, 'YXZ');
    // Lo spostamento segue gli assi della camera, così vale anche quando guarda dall'alto.
    camera.position.set(feel.shiftX.value * zoom, feel.shiftY.value * zoom, this.reach * lens).applyEuler(camera.rotation);
    camera.position.add(this.tmp.set(look.x, look.y, look.z));
    this.materials.uniforms.back.value = Math.max(0, camera.position.z - REST_DISTANCE);
    if (isHub && this.hub) {
      // Chi guarda si sporge: la camera scivola di lato e gira un po' indietro, così l'oggetto resta al suo posto e il set no.
      const x = this.hub.gazeX.value * PARALLAX.x;
      const y = this.hub.gazeY.value * PARALLAX.y;
      const z = camera.position.z;
      camera.position.x += x;
      camera.position.y += y;
      camera.rotation.set(-Math.atan2(y, z) * PARALLAX.hold, Math.atan2(x, z) * PARALLAX.hold, 0, 'YXZ');
    }
    camera.fov = feel.fov.value + fov - HUB_POSE.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const u = this.materials.uniforms;
    u.cameraNear.value = camera.near;
    u.cameraFar.value = camera.far;
    u.tanHalfFov.value = Math.tan((camera.fov * Math.PI) / 360);
  }

  /** Va dopo camera e pezzi: con le posizioni del fotogramma prima si accenderebbe la cosa sbagliata. */
  private updateHover(): void {
    const { explode, distance, isDragging } = this.feel;
    const isMoving = Math.abs(explode.value - explode.target) > 0.02 || Math.abs(distance.value - distance.target) > 0.05;
    if (isMoving !== this.wasMoving && this.isHovering) {
      if (isMoving) this.setHover(null);
      else this.hoverPending = true;
    }
    this.wasMoving = isMoving;
    if (!this.hoverPending || isDragging) return;
    this.hoverPending = false;
    this.pivot.updateMatrixWorld();
    const hit = this.pick();
    this.setHover(hit);
    // Anche i pezzi del set hanno un nome e si possono toccare.
    const prop = hit ? null : this.propUnder();
    // Nei mondi la stessa cosa può cambiare nome mentre la si guarda.
    const key = prop ? `${prop.id}/${prop.label}` : undefined;
    if (key === this.hoveredProp) return;
    this.hoveredProp = key;
    if (prop) this.hooks.onHover({ partId: prop.id, control: { id: prop.id, partId: prop.id, label: prop.label, kind: prop.kind ?? 'press' } });
    else if (!hit) this.hooks.onHover(null);
  }

  private propUnder(): WorldTarget | null {
    const world = this.worlds?.world;
    if (world) return world.hand?.over(this.raycaster) ?? null;
    const prop = this.hub?.pick(this.raycaster);
    return prop ? { id: prop.name, label: prop.label } : null;
  }

  private emitCallouts(): void {
    const progress = this.feel.explode.value;
    const visible = progress > 0.04 && this.active !== null;
    if (!visible) {
      if (this.lastExplodeEmit) this.hooks.onCallouts([], 0, this.calloutBounds);
      this.lastExplodeEmit = false;
      return;
    }
    this.lastExplodeEmit = true;
    const { rig, meshes } = this.active!;
    this.callouts.length = 0;
    this.pivot.updateMatrixWorld();
    for (const part of rig.parts) {
      part.object.localToWorld(this.tmp.copy(part.anchor)).project(this.camera);
      this.callouts.push({
        partId: part.id,
        x: (this.tmp.x * 0.5 + 0.5) * this.width,
        y: (-this.tmp.y * 0.5 + 0.5) * this.height,
      });
    }
    this.measureExtent(meshes);
    this.hooks.onCallouts(this.callouts, progress, this.calloutBounds);
  }

  /** Proietta gli 8 vertici del box di ogni solido: segue anche strati, pistoni e bracci che si muovono da soli. */
  private measureExtent(meshes: readonly THREE.Mesh[]): void {
    const extent = this.tmpExtent.makeEmpty();
    this.viewProjection.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    for (const mesh of meshes) {
      this.tmpMatrix.multiplyMatrices(this.viewProjection, mesh.matrixWorld);
      extent.union(this.tmpBox.copy(mesh.geometry.boundingBox!).applyMatrix4(this.tmpMatrix));
    }
    const { min, max } = extent;
    this.calloutBounds.minX = (min.x * 0.5 + 0.5) * this.width;
    this.calloutBounds.maxX = (max.x * 0.5 + 0.5) * this.width;
    this.calloutBounds.minY = (-max.y * 0.5 + 0.5) * this.height;
    this.calloutBounds.maxY = (-min.y * 0.5 + 0.5) * this.height;
  }

  private readonly drawBase = (): void => {
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  };

  private readonly drawScene = (): void => {
    if (this.worlds?.world) {
      this.worlds.render();
      return;
    }
    this.drawBase();
    if (this.composer) this.sketch?.render(this.camera);
    this.frameBreak?.render();
  };

  private draw(): void {
    const timing = this.gpuTimer !== null && !this.gpuBusy && this.tick12 % 4 === 0;
    if (timing) this.gpuTimer!.begin();
    try {
      this.drawScene();
    } catch (error) {
      if (this.worlds?.world || this.composer === null) throw error;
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
    if (this.quality !== 'auto' || this.isRatioSettled) return;
    // Risoluzione adattiva: scende solo sugli schermi densi, mai sotto 1 pixel per pixel CSS.
    this.slowFrames = dt > 1 / 50 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames <= 90) return;
    this.slowFrames = 0;
    if (this.pixelRatio > 1) {
      this.beforeDrop ??= { ratio: this.pixelRatio, frameMs: s.frameMs };
      this.setRatio(Math.max(1, this.pixelRatio - 0.25));
    } else {
      // Nemmeno a 1x va più svelto: il freno è altrove (risparmio energetico, monitor a 30 Hz). Tanto vale tenere la nitidezza.
      if (this.beforeDrop && s.frameMs > this.beforeDrop.frameMs * 0.9) this.setRatio(this.beforeDrop.ratio);
      this.isRatioSettled = true;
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
    this.worlds?.dispose();
    this.hub?.dispose();
    this.frameBreak?.dispose();
    this.sketch?.dispose();
    this.composer?.dispose();
    this.particles?.dispose();
    this.live.dispose();
    this.materials.dispose();
    if (this.renderer.initialized) this.renderer.dispose();
  }
}
