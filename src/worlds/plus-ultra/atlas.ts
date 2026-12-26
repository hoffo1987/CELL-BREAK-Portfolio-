import { passTexture } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { FloatNode, Vec2Node, Vec4Node } from '../../engine/worlds/types';
import { PANELS, type View } from './page';

/**
 * Il foglio di provini: ciò che si vede nelle vignette piccole, ripreso da altre camere in riquadri di una sola immagine.
 * Si rifà solo quando la tavola si stampa davvero, e al massimo dodici volte al secondo.
 */
const SIZE = 1536;

export class Atlas extends THREE.Node<'vec4'> {
  /** Quale riquadro spetta a ogni vignetta: angolo e misura, 0-1. */
  readonly cells = Array.from({ length: PANELS }, () => new THREE.Vector4(0, 0, 1, 1));
  isStale = true;
  /** Quanto allargano tutte le camere: su una tavola più stretta ogni vignetta deve contenere lo stesso soggetto. */
  widen = 1;
  private views: readonly (View | undefined)[] = [];
  private readonly target = new THREE.RenderTarget(SIZE, SIZE, { type: THREE.UnsignedByteType, samples: 4 });
  private readonly picture: THREE.TextureNode;
  private readonly lens = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
  private readonly point = new THREE.Vector3();
  private readonly star: THREE.Object3D;
  private state: THREE.RendererUtils.RendererState | undefined;

  /** I gruppi a cui una camera si può agganciare. */
  readonly anchors: Partial<Record<View['of'], THREE.Object3D>> = {};
  private readonly arm = new THREE.Vector3();
  private readonly pointer = new THREE.Vector2();

  constructor(
    rig: ArtifactRig,
    private readonly stage: THREE.Group,
    /** Centro e misura di ciò che ogni vignetta inquadra, in unità di pagina: decide la forma della ripresa. */
    private readonly boxes: readonly THREE.Vector4[],
  ) {
    super('vec4');
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
    this.target.texture.name = 'output';
    this.target.scissorTest = true;
    this.star = rig.root.getObjectByName('stella')!;
    this.anchors.fiala = rig.root;
    this.picture = passTexture(this as never, this.target.texture) as unknown as THREE.TextureNode;
  }

  /** `at` in coordinate dell'atlante. */
  read(at: Vec2Node): Vec4Node {
    return this.picture.sample(at).level(0 as unknown as FloatNode) as unknown as Vec4Node;
  }

  arrange(views: readonly (View | undefined)[]): void {
    this.views = views;
    this.isStale = true;
    const taken = views.filter(Boolean).length;
    const side = Math.max(1, Math.ceil(Math.sqrt(taken)));
    let next = 0;
    views.forEach((view, i) => {
      if (!view) return;
      this.cells[i]!.set((next % side) / side, Math.floor(next / side) / side, 1 / side, 1 / side);
      next += 1;
    });
  }

  private aim({ aim, from, fov, of, sees = 1 }: View, i: number): void {
    const { lens, point, arm } = this;
    const box = this.boxes[i]!;
    lens.fov = Math.atan(Math.tan(fov * THREE.MathUtils.DEG2RAD * 0.5) * this.widen) * 2 * THREE.MathUtils.RAD2DEG;
    lens.aspect = box.z / Math.max(1e-4, box.w);
    lens.layers.mask = sees;
    lens.updateProjectionMatrix();
    point.set(aim[0], aim[1], aim[2]);
    arm.set(from[0], from[1], from[2]);
    const anchor = this.anchors[of];
    if (anchor) {
      anchor.localToWorld(point);
      // La fiala è storta e si gira con la mano: la sua camera resta dritta.
      if (of !== 'fiala') arm.applyQuaternion(anchor.quaternion);
    }
    lens.position.copy(point).add(arm);
    lens.lookAt(point);
    lens.updateMatrixWorld();
  }

  /** Il raggio che, dentro alla vignetta `i`, passa per un punto della pagina. */
  through(i: number, x: number, y: number, into: THREE.Raycaster): void {
    const view = this.views[i];
    const box = this.boxes[i]!;
    if (!view) return;
    this.aim(view, i);
    into.layers.mask = this.lens.layers.mask;
    into.setFromCamera(this.pointer.set(((x - box.x) / box.z) * 2, ((box.y - y) / box.w) * 2), this.lens);
  }

  /** Dove cade sulla pagina un punto del mondo visto dalla vignetta `i`: riscrive il punto con le sue x e y di pagina. */
  project(i: number, point: THREE.Vector3): void {
    const view = this.views[i];
    const box = this.boxes[i]!;
    if (!view) return;
    this.aim(view, i);
    point.project(this.lens);
    point.set(box.x + (point.x * box.z) / 2, box.y - (point.y * box.w) / 2, 0);
  }

  override updateBefore({ renderer }: THREE.NodeFrame): undefined {
    const scene = this.stage.parent as THREE.Scene | null;
    if (!renderer || !scene || !this.isStale) return;
    this.isStale = false;
    this.state = THREE.RendererUtils.resetRendererState(renderer, this.state as THREE.RendererUtils.RendererState);
    const { target, lens, star } = this;
    // Nelle inquadrature strette la stella sarebbe solo una macchia nera.
    const hadStar = star.visible;
    star.visible = false;
    // WebGPU pulisce tutto il foglio in una volta, WebGL2 solo il riquadro in cui si disegna.
    const clearsByCell = 'isWebGLBackend' in renderer.backend;
    renderer.setRenderTarget(target);
    let isFirst = true;
    this.views.forEach((view, i) => {
      if (!view) return;
      const { x, y, z, w } = this.cells[i]!;
      this.aim(view, i);
      target.viewport.set(x * SIZE, y * SIZE, z * SIZE, w * SIZE);
      target.scissor.copy(target.viewport);
      renderer.autoClear = isFirst || clearsByCell;
      isFirst = false;
      renderer.render(scene, lens);
    });
    star.visible = hadStar;
    THREE.RendererUtils.restoreRendererState(renderer, this.state);
  }

  override setup(): THREE.Node {
    return this.picture as unknown as THREE.Node;
  }

  override dispose(): void {
    super.dispose();
    this.target.dispose();
  }
}
