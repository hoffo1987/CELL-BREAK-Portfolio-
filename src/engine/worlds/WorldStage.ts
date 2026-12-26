import * as THREE from 'three/webgpu';
import {
  colorSpaceToWorking,
  float,
  mix,
  mrt,
  normalView,
  output,
  packNormalToRGB,
  pass,
  perspectiveDepthToViewZ,
  screenSize,
  screenUV,
  texture,
  uniform,
  vec2,
  vec4,
} from 'three/tsl';
import type { ProjectEntry } from '../../types/project';
import type { ArtifactEvent, ArtifactRig } from '../artifacts/types';
import { slashWipe } from './shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldBuffers, WorldFactory, WorldFrame, WorldSurface } from './types';

/** Mondi tenuti pronti in memoria: quello aperto, i due vicini e uno di scorta. */
const KEEP = 4;
const DEFAULT_WIPE = 0.55;
/** La base lavora con 40 unità di profondità; un paesaggio ne vuole di più. */
const WORLD_FAR = 120;
/** Alla base: ci stanno il fondale del set e la camera arretrata del telefono. */
export const HUB_FAR = 90;

/** Un oggetto in scena, con i suoi materiali di partenza. */
export interface WorldBody {
  rig: ArtifactRig;
  holder: THREE.Object3D;
  meshes: readonly THREE.Mesh[];
  hulls: readonly THREE.Mesh[];
}

interface Slot {
  project: ProjectEntry;
  world: World;
  /**
   * Ogni mondo ha una scena sua, con luci, nebbia e riflessi sempre al loro posto. Gli shader si compilano a fette
   * mentre la base continua a disegnare: su una scena in comune ogni fetta troverebbe le luci della base.
   */
  scene: SceneWithNode;
  body: WorldBody;
  /** Materiale cel e materiale del mondo, per ogni mesh dell'oggetto. */
  skins: { mesh: THREE.Mesh; cel: THREE.Material | THREE.Material[]; world: THREE.Material }[];
  surfaces: THREE.Material[];
  pipeline: THREE.RenderPipeline;
  /** L'immagine di partenza che la maschera consuma. */
  frozen: THREE.TextureNode;
  scenePass: ReturnType<typeof pass>;
  /** Shader compilati e un fotogramma già provato: prima di allora non ci si entra. */
  isReady: boolean;
}

export interface WorldStageOptions {
  renderer: THREE.WebGPURenderer;
  /** La scena della base: gli oggetti tornano qui quando si esce da un mondo. */
  hub: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  isWebGPU: boolean;
  reducedMotion: boolean;
  signal(name: `--${string}`, value: number): void;
  emit(event: ArtifactEvent): void;
  /** Il progetto richiesto adesso: il suo mondo non si butta, anche se è il più vecchio. */
  current(): ProjectEntry | null;
  /** Contiene gli oggetti di tutti i progetti, uno solo visibile alla volta. */
  bodies: THREE.Object3D;
}

/**
 * Tiene i mondi e il passaggio tra loro. Il trucco è uno solo: si congela l'immagine di partenza in una
 * texture e la maschera del mondo la consuma mentre dietro la scena nuova è già viva.
 */
export class WorldStage {
  private readonly slots = new Map<string, Slot>();
  private readonly building = new Map<string, Promise<Slot | null>>();
  /** Due immagini congelate, a turno: passando da un mondo all'altro si disegna in una mentre si legge l'altra. */
  private readonly snapshots = [frozenTarget(), frozenTarget()] as const;
  /** Ciò che si legge al loro posto fuori dai passaggi: un pixel. */
  private readonly blank = frozenTarget();
  /** Dove si prova un mondo appena costruito, senza toccare un passaggio in corso. */
  private readonly rehearsal = frozenTarget();
  private readonly progress = uniform(1);
  private readonly near = uniform(0.1);
  private readonly far = uniform(WORLD_FAR);
  private active: Slot | null = null;
  /** 1 = si entra, -1 = si torna alla base. */
  private direction: 1 | -1 = 1;
  private linear = 1;
  /** Il primo fotogramma di un passaggio paga congelamento e shader: la sua durata non conta. */
  private isFirstStep = false;
  private onLeft: (() => void) | null = null;
  private disposed = false;

  constructor(private readonly options: WorldStageOptions) {}

  get world(): World | null {
    return this.active?.world ?? null;
  }

  get isMoving(): boolean {
    return this.active !== null && (this.direction === 1 ? this.linear < 1 : this.linear > 0);
  }

  /** Si sta tornando alla base: a schermo c'è già la sua foto, e la maschera la scopre. */
  get isLeaving(): boolean {
    return this.active !== null && this.direction === -1;
  }

  get enter(): number {
    return this.active ? this.progress.value : 0;
  }

  has(project: ProjectEntry): boolean {
    return this.slots.get(project.id)?.isReady === true;
  }

  /** Costruisce il mondo e ne compila gli shader mentre la base è ancora a schermo. */
  prepare(project: ProjectEntry, body: WorldBody, load: () => Promise<WorldFactory | null>): Promise<Slot | null> {
    const running = this.building.get(project.id);
    if (running) return running;
    const known = this.slots.get(project.id);
    if (known) {
      // Rimesso in coda: è il più recente.
      this.slots.delete(project.id);
      this.slots.set(project.id, known);
      return Promise.resolve(known);
    }
    const job = this.build(project, body, load)
      .catch((error: unknown) => {
        console.warn(`[cell-break] mondo "${project.id}" non disponibile, la scheda si apre sulla base`, error);
        return null;
      })
      .finally(() => {
        this.building.delete(project.id);
        this.evict();
      });
    this.building.set(project.id, job);
    return job;
  }

  private async build(project: ProjectEntry, body: WorldBody, load: () => Promise<WorldFactory | null>): Promise<Slot | null> {
    const factory = await load();
    if (!factory || this.disposed) return null;
    const { renderer, camera, isWebGPU, reducedMotion, signal } = this.options;
    const emit = (event: ArtifactEvent): void => {
      // Un mondo che non si vede sta zitto.
      if (this.active?.world === world) this.options.emit(event);
    };
    const world = factory({ project, rig: body.rig, renderer, camera, isWebGPU, reducedMotion, signal, emit });
    const scene = sceneOf(world);
    const surfaces: THREE.Material[] = [];
    const skins = body.meshes.map((mesh) => {
      const surface = mesh.userData.surface as WorldSurface | undefined;
      if (!surface) return { mesh, cel: mesh.material, world: world.solid };
      const material = world.surface?.(surface) ?? plainSurface(surface);
      surfaces.push(material);
      return { mesh, cel: mesh.material, world: material };
    });
    const slot: Slot = { project, world, scene, body, skins, surfaces, ...this.compose(world, scene), isReady: false };
    this.slots.set(project.id, slot);

    // Gli shader si compilano con la scena com'è dentro il mondo; la lista degli oggetti si legge subito, poi si rimette tutto a posto.
    let compiled: Promise<unknown> = Promise.resolve();
    this.asIfInside(slot, () => {
      compiled = slot.scenePass.compileAsync(renderer);
    });
    await compiled.catch(() => undefined);
    if (this.disposed) return null;
    // Un fotogramma vero fuori schermo: ombre e passata finale sono pronte prima del passaggio, che così non inciampa.
    if (this.active !== slot) this.asIfInside(slot, () => this.drawInto(this.rehearsal, () => slot.pipeline.render()));
    this.rehearsal.setSize(1, 1);
    slot.isReady = true;
    return slot;
  }

  /** Fa vedere al renderer la scena del mondo per il tempo di `work`, poi rimette quella di prima. */
  private asIfInside(slot: Slot, work: () => void): void {
    const { bodies, camera } = this.options;
    const current = this.active;
    const far = camera.far;
    const wasVisible = bodies.children.map((child) => child.visible);
    if (current) this.hide(current);
    for (const child of bodies.children) child.visible = child === slot.body.holder;
    this.show(slot);
    try {
      work();
    } finally {
      this.hide(slot);
      bodies.children.forEach((child, i) => {
        child.visible = wasVisible[i] ?? false;
      });
      if (current) this.show(current);
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  }

  /** Butta i mondi più vecchi, mai quello aperto, quello del progetto in scena o uno ancora in costruzione. */
  private evict(): void {
    const current = this.options.current()?.id;
    for (const [id, slot] of this.slots) {
      if (this.slots.size <= KEEP) return;
      if (slot === this.active || id === current || this.building.has(id)) continue;
      this.slots.delete(id);
      this.disposeSlot(slot);
    }
  }

  private compose(world: World, scene: THREE.Scene): Pick<Slot, 'pipeline' | 'frozen' | 'scenePass'> {
    const { renderer, camera } = this.options;
    const scenePass = pass(scene, camera);
    let live: Vec3Node;
    if (world.compose) {
      scenePass.setMRT(mrt({ output, normal: vec4(packNormalToRGB(normalView), 1), partId: vec4(0, 0, 0, 1) }));
      const color = scenePass.getTextureNode('output');
      const normal = scenePass.getTextureNode('normal');
      const partId = scenePass.getTextureNode('partId');
      const depth = scenePass.getTextureNode('depth');
      scenePass.getTexture('normal').type = THREE.UnsignedByteType;
      scenePass.getTexture('partId').type = THREE.UnsignedByteType;
      const buffers: WorldBuffers = {
        source: color,
        uv: screenUV as unknown as Vec2Node,
        texel: vec2(1).div(screenSize) as unknown as Vec2Node,
        color: (at) => color.sample(at) as unknown as Vec4Node,
        normal: (at) => normal.sample(at).rgb.mul(2).sub(1) as unknown as Vec3Node,
        partId: (at) => partId.sample(at).rgb as unknown as Vec3Node,
        depth: (at) => perspectiveDepthToViewZ(depth.sample(at).r, this.near, this.far).negate() as unknown as FloatNode,
      };
      live = world.compose(buffers);
    } else live = scenePass.getTextureNode('output').sample(screenUV).rgb as unknown as Vec3Node;

    const at = screenUV as unknown as Vec2Node;
    const { mask, front } = (world.wipe ?? slashWipe)(at, this.progress as unknown as FloatNode);
    const frozen = texture(this.blank.texture, screenUV);
    const before = vec4(colorSpaceToWorking(vec4(frozen.rgb, 1), renderer.outputColorSpace).rgb, frozen.a);
    let final = mix(before, vec4(live, 1), mask.clamp(0, 1)) as unknown as Vec4Node;
    if (front) final = front.add(final.mul(float(1).sub(front.a))) as unknown as Vec4Node;
    return { scenePass, frozen: frozen as unknown as THREE.TextureNode, pipeline: new THREE.RenderPipeline(renderer, final) };
  }

  // ------------------------------------------------------------------ passaggi

  /** Mette in scena il mondo già pronto. `drawCurrent` disegna un'ultima volta ciò che c'è adesso. */
  open(project: ProjectEntry, drawCurrent: () => void, isInstant: boolean): boolean {
    const slot = this.slots.get(project.id);
    if (!slot?.isReady) return false;
    if (!isInstant) this.freeze(slot, drawCurrent);
    if (this.active) {
      this.active.world.onLeave?.();
      this.hide(this.active);
    }
    this.onLeft = null;
    this.active = slot;
    this.direction = 1;
    this.linear = isInstant ? 1 : 0;
    this.isFirstStep = true;
    this.progress.value = this.linear;
    this.show(slot);
    slot.world.onEnter?.();
    return true;
  }

  /** Torna alla base. `drawBase` la disegna una volta, `onLeft` parte quando il mondo non si vede più. */
  close(drawBase: () => void, onLeft: () => void, isInstant: boolean): void {
    const slot = this.active;
    if (!slot) return;
    this.onLeft = onLeft;
    this.direction = -1;
    this.isFirstStep = true;
    if (isInstant) {
      this.finishClose();
      return;
    }
    this.hide(slot);
    this.freeze(slot, drawBase);
    this.show(slot);
  }

  private finishClose(): void {
    const slot = this.active;
    if (!slot) return;
    slot.world.onLeave?.();
    this.hide(slot);
    this.active = null;
    this.linear = 1;
    this.onLeft?.();
    this.onLeft = null;
  }

  /** Congela ciò che `draw` disegna, come immagine di partenza per `slot`. */
  private freeze(slot: Slot, draw: () => void): void {
    const inUse = this.active?.frozen.value;
    const target = this.snapshots[0].texture === inUse ? this.snapshots[1] : this.snapshots[0];
    this.drawInto(target, draw);
    slot.frozen.value = target.texture;
  }

  /** A passaggio finito nessuno guarda più le immagini congelate, che a schermo grande pesano decine di MB l'una: si lasciano andare. */
  private thaw(): void {
    for (const slot of this.slots.values()) slot.frozen.value = this.blank.texture;
    for (const target of this.snapshots) target.setSize(1, 1);
  }

  private drawInto(into: THREE.RenderTarget, draw: () => void): void {
    const { renderer } = this.options;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    into.setSize(Math.max(1, size.x), Math.max(1, size.y));
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(into);
    try {
      draw();
    } finally {
      renderer.setRenderTarget(target);
    }
  }

  private show({ scene, skins, body }: Slot): void {
    const { bodies, camera } = this.options;
    for (const skin of skins) {
      skin.mesh.material = skin.world;
      if (skin.mesh.userData.only) skin.mesh.visible = skin.mesh.userData.only === 'world';
    }
    for (const hull of body.hulls) hull.visible = false;
    scene.add(bodies);
    camera.far = WORLD_FAR;
    camera.updateProjectionMatrix();
  }

  private hide({ world, skins, body }: Slot): void {
    const { hub, bodies, camera } = this.options;
    world.release?.();
    for (const skin of skins) {
      skin.mesh.material = skin.cel;
      if (skin.mesh.userData.only) skin.mesh.visible = skin.mesh.userData.only === 'hub';
    }
    for (const hull of body.hulls) hull.visible = true;
    hub.add(bodies);
    camera.far = HUB_FAR;
    camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ fotogramma

  /** Avanza la maschera con il tempo reale: l'hitstop non la ferma. */
  step(realDt: number): void {
    if (!this.isMoving) return;
    const seconds = this.active!.world.wipeSeconds ?? DEFAULT_WIPE;
    this.linear = Math.min(1, Math.max(0, this.linear + (this.direction * (this.isFirstStep ? 0 : realDt)) / seconds));
    this.isFirstStep = false;
    const t = this.linear;
    this.progress.value = t * t * (3 - 2 * t);
    if (this.direction === -1 && t === 0) this.finishClose();
    if (!this.isMoving) this.thaw();
  }

  update(frame: WorldFrame): void {
    this.active?.world.update(frame);
  }

  render(): void {
    this.active?.pipeline.render();
  }

  dispose(): void {
    this.disposed = true;
    for (const slot of this.slots.values()) this.disposeSlot(slot);
    this.slots.clear();
    this.active = null;
    for (const target of [...this.snapshots, this.blank, this.rehearsal]) target.dispose();
  }

  private disposeSlot({ world, surfaces, pipeline, scenePass }: Slot): void {
    world.environment.removeFromParent();
    world.dispose();
    // Il renderer si tiene ogni mesh disegnata finché non è lei a dire che ha finito.
    world.environment.traverse((object) => object.dispose());
    for (const material of surfaces) material.dispose();
    // Lo sfondo lo disegna su una sfera sua, e la butta solo quando lo dice il nodo dello sfondo.
    if (!(world.background instanceof THREE.Color)) world.background.dispose();
    pipeline.dispose();
    scenePass.dispose();
    // Di ogni risorsa si segna chi l'ha chiesta: quelle in comune terrebbero in vita la scena di un mondo che non c'è più.
    for (const resource of this.options.renderer.info.resources) resource.creator = null;
  }
}

type SceneWithNode = THREE.Scene & { backgroundNode: THREE.Node | null; fogNode: THREE.Node | null };

function sceneOf(world: World): SceneWithNode {
  const scene = new THREE.Scene() as SceneWithNode;
  if (world.background instanceof THREE.Color) scene.background = world.background;
  else scene.backgroundNode = world.background;
  scene.fogNode = world.fog ?? null;
  scene.environment = world.reflections?.map ?? null;
  scene.environmentIntensity = world.reflections?.intensity ?? 1;
  scene.add(world.environment);
  return scene;
}

const frozenTarget = (): THREE.RenderTarget => new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });

function plainSurface({ map, boost }: WorldSurface): THREE.NodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = vec4(texture(map).rgb.mul(boost), 1);
  return material;
}
