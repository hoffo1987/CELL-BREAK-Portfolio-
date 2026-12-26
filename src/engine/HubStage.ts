import * as THREE from 'three/webgpu';
import type { PortfolioMode, ProjectEntry } from '../types/project';
import type { ArtifactEvent, ArtifactFrame, ArtifactRig } from './artifacts/types';
import type { CelComposer } from './celComposer';
import type { CelMaterials } from './celPipeline';
import { slotIndex } from './palette';
import { PaintTrail } from './paintTrail';
import { clamp, Spring } from './physics';
import type { HubGap, Screen } from './rest';
import { loadSet } from './sets';
import { type SetHit, SetKit } from './sets/kit';
import type { HubSet } from './sets/types';
import { TitleRig } from './title/TitleRig';
import type { GlyphFile } from './title/letters';
import type { TitlePlace } from './title/shadow';

/**
 * Il regista della base: tiene in scena il set del progetto, l'ombra dell'oggetto, il taglio tra dipinto e disegnato
 * e la pennellata del puntatore. Il motore gli dice solo quale progetto mostrare e quanto tempo è passato.
 */

/**
 * Set tenuti pronti: tutti, o sul telefono quanti ne ha il lato più lungo. Con un posto in meno, girando in tondo il prossimo è sempre
 * quello appena buttato. Uno pesa tra i 4 e i 5 MB, ricostruirlo ferma la pagina per decine di millisecondi.
 */
const KEEP = { phone: 9, desk: 14 };
const SHADOW_SIZE = 512;
/** Metà lato della fetta di mondo vista dalla luce: ci sta l'oggetto anche smontato. */
const SHADOW_REACH = 3.4;
/** Disegni al secondo del tratto a mano. */
const REDRAWS = 5;
/** Secondi in cui il set resta tutto scoperto quando si arriva. */
const REVEAL = 0.95;

const CUT_SPRING = { stiffness: 70, damping: 15 } as const;
const GAZE_SPRING = { stiffness: 38, damping: 12 } as const;

/** Il taglio per lato: bordi in frazione di larghezza a metà schermo, larghezza del retino in altezze di schermo. */
const CUTS: Record<PortfolioMode | 'portrait', readonly [left: number, right: number, dots: number]> = {
  main: [0.262, 0.7, 0.3],
  bsides: [0.23, 0.68, 0.38],
  portrait: [0.02, 0.86, 0.12],
};

interface Slot {
  project: ProjectEntry;
  kit: SetKit;
  set: HubSet;
}

export interface HubStageOptions {
  renderer: THREE.WebGPURenderer;
  materials: CelMaterials;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Gli oggetti: servono per la loro ombra. */
  bodies: THREE.Object3D;
  /** I contorni delle lettere del titolo. */
  glyphs: GlyphFile;
  emit(event: ArtifactEvent): void;
  isWebGPU: boolean;
  reducedMotion: boolean;
}

export class HubStage {
  readonly root = new THREE.Group();
  /** Dove guarda chi guarda: -1..1, ammorbidito. Sposta la camera di poco e dà profondità al set. */
  readonly gazeX = new Spring(GAZE_SPRING);
  readonly gazeY = new Spring(GAZE_SPRING);
  private readonly slots = new Map<string, Slot>();
  private readonly building = new Map<string, Promise<Slot | null>>();
  private readonly trail: PaintTrail;
  private readonly title: TitleRig;
  private readonly shadow = new THREE.RenderTarget(SHADOW_SIZE, SHADOW_SIZE, { depthBuffer: false });
  private readonly light = new THREE.OrthographicCamera(-SHADOW_REACH, SHADOW_REACH, SHADOW_REACH, -SHADOW_REACH, 0.1, 40);
  private readonly open = new Spring(CUT_SPRING);
  private readonly left = new Spring(CUT_SPRING, -0.4);
  private readonly right = new Spring(CUT_SPRING, 0.35);
  private readonly pointer = new THREE.Vector3();
  private readonly gaze = { x: 0, y: 0 };
  private readonly pointerGoal = new THREE.Vector3();
  private readonly onTitlePlane = new THREE.Vector2();
  private readonly raycaster = new THREE.Raycaster();
  private presence = 0;
  private pointerIdle = 99;
  private active: Slot | null = null;
  private wanted: ProjectEntry | null = null;
  /** Titolo e taglio sono già di chi arriva, ma il suo oggetto non c'è ancora. */
  private isAnnounced = false;
  private mode: PortfolioMode = 'main';
  private since = 0;
  private aspect = 1;
  private hasShadow = false;
  private isIndexed = false;
  private hasText = false;
  private disposed = false;
  private readonly keep = Math.min(screen.width, screen.height) < 700 ? KEEP.phone : KEEP.desk;

  constructor(
    private readonly options: HubStageOptions,
    private readonly composer: CelComposer | null,
  ) {
    const { renderer, materials, glyphs, reducedMotion } = options;
    this.root.name = 'base:set';
    this.title = new TitleRig(glyphs, materials, reducedMotion);
    // Senza passata finale il titolo resta quello in HTML.
    if (composer) this.root.add(this.title.root);
    options.scene.add(this.root);
    this.trail = new PaintTrail(renderer, materials.grain);
    this.composer?.setTrail(this.trail.texture);
    materials.shadowTexture.value = this.shadow.texture;
    this.aimLight();
  }

  /** La luce guarda l'oggetto da dove arriva la luce principale del cel shading. */
  private aimLight(): void {
    const { light } = this;
    light.position.copy(this.options.materials.uniforms.keyLightDir.value).multiplyScalar(12);
    light.lookAt(0, 0, 0);
    light.updateMatrixWorld();
    light.updateProjectionMatrix();
    // Da mondo a coordinate 0-1 della maschera, y verso il basso; z = quanto si è dietro il piano dell'oggetto, visto dalla luce.
    const toMask = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, -0.5, 0, 0.5, 0, 0, -1, -12.6, 0, 0, 0, 1);
    const flat = new THREE.Matrix4().makeScale(1 / SHADOW_REACH, 1 / SHADOW_REACH, 1);
    this.options.materials.uniforms.shadowMatrix.value.copy(toMask).multiply(flat).multiply(light.matrixWorldInverse);
  }

  has(project: ProjectEntry): boolean {
    return this.slots.has(project.id);
  }

  /** Scarica e costruisce il set, e ne compila gli shader mentre in scena c'è altro. */
  prepare(project: ProjectEntry, rig: ArtifactRig): Promise<Slot | null> {
    const running = this.building.get(project.id);
    if (running) return running;
    const known = this.slots.get(project.id);
    if (known) {
      this.slots.delete(project.id);
      this.slots.set(project.id, known);
      return Promise.resolve(known);
    }
    const job = this.build(project, rig)
      .catch((error: unknown) => {
        console.warn(`[cell-break] set "${project.id}" non disponibile, resta la fascia a tinta piatta`, error);
        return null;
      })
      .then((slot) => {
        if (!slot && this.wanted?.id === project.id) this.options.materials.uniforms.blank.value = 0;
        return slot;
      })
      .finally(() => {
        this.building.delete(project.id);
        this.evict();
      });
    this.building.set(project.id, job);
    return job;
  }

  private async build(project: ProjectEntry, rig: ArtifactRig): Promise<Slot | null> {
    const factory = await loadSet(project.artifact);
    if (!factory || this.disposed) return null;
    const { materials, emit, isWebGPU, reducedMotion } = this.options;
    const kit = new SetKit(materials, reducedMotion);
    const set = factory({ kit, project, rig, materials, emit, isWebGPU, reducedMotion });
    kit.finish();
    kit.root.name = `set:${project.id}`;
    kit.root.visible = false;
    const slot: Slot = { project, kit, set };
    this.root.add(kit.root);
    await this.composer?.compile(kit.root).catch((error: unknown) => console.warn(`[cell-break] shader di "${project.id}" non compilati in anticipo`, error));
    if (this.disposed) {
      this.drop(slot);
      return null;
    }
    this.slots.set(project.id, slot);
    // È arrivato dopo il suo progetto: si monta davanti a chi guarda.
    if (this.wanted?.id === project.id && !this.active && !this.isAnnounced) this.mount(slot, reducedMotion);
    return slot;
  }

  private evict(): void {
    for (const [id, slot] of this.slots) {
      if (this.slots.size <= this.keep) return;
      if (slot === this.active || id === this.wanted?.id) continue;
      this.slots.delete(id);
      this.drop(slot);
    }
  }

  private drop({ kit, set }: Slot): void {
    set.dispose?.();
    kit.dispose();
  }

  // ------------------------------------------------------------------ cambio di progetto

  /** Il progetto scelto si sta ancora scaricando: titolo e taglio sono già i suoi, la fascia è un foglio bianco. */
  announce(project: ProjectEntry, direction: number, instant: boolean, place: TitlePlace | null): void {
    this.change(project, direction, instant, place);
    this.isAnnounced = true;
  }

  /** Il progetto in scena è questo. Se il suo set non è pronto, la fascia resta un foglio bianco finché arriva. */
  show(project: ProjectEntry, direction: number, instant: boolean, place: TitlePlace | null): void {
    if (!this.isAnnounced || this.wanted?.id !== project.id) this.change(project, direction, instant, place);
    this.isAnnounced = false;
    const slot = this.slots.get(project.id);
    if (slot) this.mount(slot, instant);
  }

  private change(project: ProjectEntry, direction: number, instant: boolean, place: TitlePlace | null): void {
    this.wanted = project;
    this.mode = project.mode;
    this.title.set(project, place);
    if (!instant) this.title.slam(direction, 0.06);
    if (this.active) {
      this.active.set.onLeave?.();
      this.active.kit.root.visible = false;
      this.active = null;
    }
    this.frameCut(instant);
    this.options.materials.uniforms.hasSet.value = 0;
    this.options.materials.uniforms.blank.value = 1;
  }

  private mount(slot: Slot, instant: boolean): void {
    this.active = slot;
    slot.kit.root.visible = true;
    slot.kit.enter(instant || this.options.reducedMotion);
    slot.set.onEnter?.();
    this.since = 0;
    this.options.materials.uniforms.hasSet.value = 1;
    this.applyTheme();
    if (!instant && !this.options.reducedMotion) {
      this.open.snap(1);
      this.open.velocity = 0;
    }
  }

  /** Con la tavola indice aperta il palco è una vignetta: tutto dipinto, senza il taglio e senza titolo, che lì è scritto sulla carta. */
  setIndexed(isIndexed: boolean): void {
    if (this.isIndexed === isIndexed) return;
    this.isIndexed = isIndexed;
    this.title.fold(isIndexed);
    // Si torna: il set resta scoperto un attimo, poi il taglio si richiude.
    if (!isIndexed) this.since = Math.max(0, REVEAL - 0.3);
  }

  /** Dopo un cambio di colori: titolo, aria e luce del set si rileggono dalla palette. */
  applyTheme(): void {
    this.title.setTheme();
    const set = this.active?.set;
    if (!set) return;
    const u = this.options.materials.uniforms;
    const color = (slot: Parameters<typeof slotIndex>[0], tone: number, into: THREE.Vector3): void => {
      into.copy(u.bands.lit[slotIndex(slot)]!);
      if (tone > 0) into.lerp(new THREE.Vector3(1, 1, 1), tone * 0.82);
      else if (tone < 0) into.lerp(into.clone().multiplyScalar(0.1).addScaledVector(u.ink.value, 0.5), -tone);
    };
    color(set.air.slot, set.air.tone ?? 0, u.air.value);
    u.airRange.value.set(set.air.from, set.air.to, set.air.max);
    u.shadowPower.value = set.shadow ?? 1;
    u.wind.value.x = this.options.reducedMotion ? 0 : (set.wind ?? 1);
    if (set.lamp) {
      u.lamp.value.set(set.lamp.at[0], set.lamp.at[1], set.lamp.at[2], set.lamp.radius);
      color(set.lamp.slot, set.lamp.tone ?? 0, u.lampColor.value);
    } else u.lamp.value.set(0, 0, 0, 0.001);
  }

  // ------------------------------------------------------------------ misure

  resize(width: number, height: number): void {
    this.aspect = width / height;
    this.trail.resize(width, height);
    this.frameCut(true);
  }

  /** Dove stanno menu e presentazione: lì il disegno a gesso si cancella, e il testo ha il suo posto. */
  keepClear(gap: HubGap | null, { width, height }: Screen): void {
    this.hasText = gap !== null;
    if (!gap) return;
    const { menu, brief } = gap;
    this.options.materials.uniforms.wiped.value.set(menu ? menu.edge / width : -1, menu ? menu.top / height : 2, brief.edge / width, brief.top / height);
  }

  /** Rimette il titolo 3D dove la pagina ha il suo `h1`, visto dalla camera a riposo. */
  layoutTitle(place: TitlePlace | null): void {
    if (this.wanted) this.title.set(this.wanted, place);
  }

  private frameCut(instant: boolean): void {
    const [left, right, dots] = CUTS[this.aspect < 0.95 ? 'portrait' : this.mode];
    const u = this.options.materials.uniforms;
    this.left.target = (left - 0.5) * this.aspect;
    this.right.target = (right - 0.5) * this.aspect;
    u.cut.value.z = dots;
    if (instant || this.options.reducedMotion) {
      this.left.snap(this.left.target);
      this.right.snap(this.right.target);
    }
  }

  // ------------------------------------------------------------------ puntatore

  /** Frazioni di schermo, y verso il basso. */
  point(x: number, y: number): void {
    this.gazeX.target = clamp(x * 2 - 1, -1, 1);
    this.gazeY.target = clamp(1 - y * 2, -1, 1);
    this.pointerIdle = 0;
    if (!this.options.reducedMotion) this.trail.move(x, y);
    const { camera } = this.options;
    this.raycaster.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), camera);
    const { origin, direction } = this.raycaster.ray;
    if (Math.abs(direction.z) < 1e-4) return;
    this.pointerGoal.copy(origin).addScaledVector(direction, -origin.z / direction.z);
    const t = (this.title.root.position.z - origin.z) / direction.z;
    this.onTitlePlane.set(origin.x + direction.x * t, origin.y + direction.y * t);
  }

  unpoint(): void {
    this.gazeX.target = 0;
    this.gazeY.target = 0;
    this.pointerIdle = 99;
    this.trail.lift();
  }

  /** Cosa c'è sotto il puntatore quando non è l'oggetto: un pezzo del set, o niente. Le lettere del titolo coprono ciò che hanno dietro. */
  pick(raycaster: THREE.Raycaster): SetHit | null {
    const hit = this.active?.kit.pick(raycaster) ?? null;
    if (!hit) return null;
    const title = this.onTitle(raycaster);
    return title && title.distance < hit.distance ? null : hit;
  }

  private onTitle({ ray }: THREE.Raycaster): { x: number; y: number; seat: number; distance: number } | null {
    if (!this.composer || Math.abs(ray.direction.z) < 1e-4) return null;
    const distance = (this.title.root.position.z - ray.origin.z) / ray.direction.z;
    const [x, y] = [ray.origin.x + ray.direction.x * distance, ray.origin.y + ray.direction.y * distance];
    const seat = this.title.at(x, y);
    return seat === null ? null : { x, y, seat, distance };
  }

  /** Un tocco fuori dall'oggetto: un pezzo del set risponde, una lettera salta, il vuoto si macchia di colore. */
  tap(raycaster: THREE.Raycaster, x: number, y: number): void {
    const { emit, reducedMotion } = this.options;
    if (!reducedMotion) this.trail.splat(x, y);
    const hit = this.pick(raycaster);
    if (hit && this.active) {
      this.active.kit.nudge(hit.name);
      emit({ type: 'sfx', id: 'part_tap', gain: 0.4 });
      this.active.set.onTap?.(hit.name, hit.point);
      return;
    }
    const letter = this.onTitle(raycaster);
    if (!letter) return;
    this.title.poke(letter.x, letter.y);
    // Ogni lettera ha la sua altezza, come i legnetti di uno xilofono.
    emit({ type: 'sfx', id: 'wood_block', gain: 0.45, rate: 0.72 + letter.seat * 0.9 });
  }

  // ------------------------------------------------------------------ eventi

  onEvent(event: ArtifactEvent): void {
    this.active?.set.onEvent?.(event);
  }

  shock(origin: THREE.Vector3, strength: number): void {
    this.title.shock(origin.x, origin.y, strength);
    if (!this.active) return;
    this.active.kit.shock(origin, strength);
    this.active.set.onImpact?.(origin, strength);
  }

  // ------------------------------------------------------------------ fotogramma

  update(frame: ArtifactFrame, realDt: number): void {
    const { materials, reducedMotion } = this.options;
    const u = materials.uniforms;
    this.since += frame.dt;
    this.gaze.x = this.gazeX.step(realDt);
    this.gaze.y = this.gazeY.step(realDt);
    this.left.step(realDt);
    this.right.step(realDt);
    const isOpen = this.isIndexed || (!reducedMotion && this.since < REVEAL && this.active !== null);
    // Con meno movimento la fascia non si spalanca a ogni arrivo, e con la tavola indice cambia di netto.
    if (reducedMotion) this.open.snap(isOpen ? 1 : 0);
    else {
      this.open.target = isOpen ? 1 : 0;
      this.open.step(realDt);
    }
    const open = clamp(this.open.value, 0, 1);
    // Smontando l'oggetto la fascia si allarga: servono spazio e luce per i pezzi.
    const apart = clamp(frame.explode, 0, 1) * 0.12 * this.aspect;
    u.cut.value.x = this.left.value - open * this.aspect - apart;
    u.cut.value.y = this.right.value + open * this.aspect + apart;
    if (!reducedMotion) u.drawing.value = Math.floor(frame.time * REDRAWS) % 97;
    if (frame.onTwos) u.wind.value.y = frame.time;

    this.pointerIdle += realDt;
    this.presence += ((this.pointerIdle < 4 ? 1 : 0) - this.presence) * Math.min(1, realDt * 4);
    this.pointer.lerp(this.pointerGoal, 1 - Math.exp(-realDt * 9));

    // Smontando i testi se ne vanno e il gesso torna; al suo posto compaiono le targhe, che hanno il loro fondo.
    u.wipe.value = this.hasText && !this.isIndexed ? 1 - clamp(frame.explode, 0, 1) : 0;
    this.title.setBack(frame.explode > 0.35);
    this.title.update(frame.dt, this.presence > 0.3 ? this.onTitlePlane : null, frame.audio);

    const { active } = this;
    if (active) {
      active.kit.time.value = frame.tick12 / 12;
      active.kit.update(frame.dt, clamp(frame.explode, 0, 1));
      active.set.update?.({ ...frame, since: this.since, pointer: this.pointer, gaze: this.gaze, presence: this.presence });
      if (active.set.lamp) u.lamp.value.set(...active.set.lamp.at, active.set.lamp.radius);
    }
  }

  /** I disegni di servizio, prima della scena: ombra dell'oggetto (12 al secondo) e pennellata. */
  prepareDraw(realDt: number, onTwos: boolean): void {
    if (!this.composer) return;
    if (this.trail.update(realDt)) this.composer.setTrail(this.trail.texture);
    if (this.active && (onTwos || !this.hasShadow)) this.drawShadow();
  }

  private drawShadow(): void {
    const { renderer, bodies } = this.options;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.shadow);
    renderer.render(bodies as unknown as THREE.Scene, this.light);
    renderer.setRenderTarget(before);
    this.hasShadow = true;
  }

  dispose(): void {
    this.disposed = true;
    for (const slot of this.slots.values()) this.drop(slot);
    this.slots.clear();
    this.title.dispose();
    this.trail.dispose();
    this.shadow.dispose();
    this.root.removeFromParent();
  }
}
