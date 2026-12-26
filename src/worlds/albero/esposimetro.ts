import * as THREE from 'three/webgpu';
import { Fn, uniform, uv, vec4 } from 'three/tsl';
import type { Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { misure } from './misure';

/** L'esposimetro: ogni tanto rilegge in piccolo l'immagine già sviluppata e ne fa l'istogramma che si vede nella scheda. */

const WIDTH = 64;
const HEIGHT = 36;
/** Secondi tra una misura e l'altra. */
const EVERY = 0.4;

export class Esposimetro {
  /** Il pezzo di fotogramma che la scheda lascia libero: angolo e misure, 0-1. */
  readonly window = uniform(new THREE.Vector4(0, 0, 1, 1));
  private readonly target = new THREE.RenderTarget(WIDTH, HEIGHT, { depthBuffer: false });
  private readonly material = new THREE.NodeMaterial();
  private readonly quad = new THREE.QuadMesh(this.material);
  private state: THREE.RendererUtils.RendererState | undefined;
  private wait = 0;
  private isBusy = false;
  private isGone = false;

  constructor(private readonly renderer: THREE.WebGPURenderer) {
    this.target.texture.name = 'albero / esposimetro';
  }

  /** `image`: l'immagine sviluppata in un punto del fotogramma. */
  watch(image: (at: Vec2Node) => Vec3Node): void {
    const { window } = this;
    const area = window as unknown as THREE.Node<'vec4'>;
    this.material.fragmentNode = Fn(() => vec4(image(area.xy.add(uv().mul(area.zw)) as unknown as Vec2Node), 1))();
    this.material.needsUpdate = true;
  }

  /** Misura solo se qualcuno guarda. */
  update(dt: number): void {
    this.wait -= dt;
    if (this.wait > 0 || this.isBusy || !misure.isWatched) return;
    this.wait = EVERY;
    this.isBusy = true;
    const { renderer, target } = this;
    this.state = THREE.RendererUtils.resetRendererState(renderer, this.state as THREE.RendererUtils.RendererState);
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
    THREE.RendererUtils.restoreRendererState(renderer, this.state);
    void renderer
      .readRenderTargetPixelsAsync(target, 0, 0, WIDTH, HEIGHT)
      .then((pixels) => {
        if (!this.isGone) misure.count(pixels as Uint8Array);
      })
      // Se la scheda video si perde non c'è niente da misurare.
      .catch(() => undefined)
      .finally(() => (this.isBusy = false));
  }

  dispose(): void {
    this.isGone = true;
    this.target.dispose();
    this.material.dispose();
  }
}
