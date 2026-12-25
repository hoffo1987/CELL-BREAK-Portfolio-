import * as THREE from 'three/webgpu';
import { float, Fn, length, max, smoothstep, texture, uniform, uv, vec2, vec4 } from 'three/tsl';

/**
 * La pennellata del puntatore: due immagini piccole che si leggono a vicenda. Ogni fotogramma quella nuova tiene ciò che
 * c'era, un po' più asciutto e un po' più in basso, e ci passa sopra il pennello lungo il tratto appena percorso.
 */

const HEIGHT = 200;
/** Quanto colore si asciuga al secondo. */
const DRYING = 0.34;
/** Raggio del pennello, in altezze di schermo. */
const RADIUS = 0.085;

export class PaintTrail {
  private readonly targets: [THREE.RenderTarget, THREE.RenderTarget];
  private readonly previous;
  private readonly from = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly to = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly aspect = uniform(1.78);
  private readonly dry = uniform(0);
  private readonly load = uniform(0);
  private readonly quad: THREE.QuadMesh;
  private readonly material = new THREE.NodeMaterial();
  private readonly at = new THREE.Vector2(-1, -1);
  private readonly next = new THREE.Vector2(-1, -1);
  private hasStarted = false;
  /** Secondi da quando il pennello ha toccato il foglio: dopo un po' è tutto asciutto e non si disegna più nulla. */
  private idle = 0;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    grain: THREE.Texture,
  ) {
    const target = (): THREE.RenderTarget => new THREE.RenderTarget(HEIGHT * 2, HEIGHT, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false });
    this.targets = [target(), target()];
    this.previous = texture(this.targets[0].texture);
    this.material.name = 'pennellata';
    this.material.fragmentNode = Fn(() => {
      const here = uv();
      const grit = texture(grain, here.mul(vec2(this.aspect, 1)).mul(1.7));
      // Il colore cola: poco, e solo lungo le setole più cariche.
      const drip = smoothstep(0.62, 0.9, grit.r).mul(0.0022);
      const kept = max(this.previous.sample(here).r, this.previous.sample(here.sub(vec2(0, drip))).r.mul(0.994)).sub(this.dry);
      const square = vec2(this.aspect, 1);
      const p = here.mul(square);
      const a = this.from.mul(square);
      const ab = this.to.mul(square).sub(a);
      const t = p.sub(a).dot(ab).div(max(ab.dot(ab), 1e-6)).clamp(0, 1);
      const reach = length(p.sub(a.add(ab.mul(t))));
      const wet = float(1).sub(smoothstep(RADIUS * 0.35, RADIUS, reach.add(grit.g.sub(0.5).mul(0.03)))).mul(this.load);
      return vec4(max(kept, wet).clamp(0, 1), 0, 0, 1);
    })();
    this.quad = new THREE.QuadMesh(this.material);
  }

  get texture(): THREE.Texture {
    return this.targets[0].texture;
  }

  resize(width: number, height: number): void {
    this.aspect.value = width / height;
    const w = Math.max(2, Math.round((HEIGHT * width) / height));
    for (const target of this.targets) target.setSize(w, HEIGHT);
    this.idle = 0;
  }

  /** Puntatore in frazioni di schermo, y verso il basso. */
  move(x: number, y: number): void {
    // Le coordinate del foglio di QuadMesh vanno già verso il basso, come quelle dello schermo.
    this.next.set(x, y);
    if (!this.hasStarted) this.at.copy(this.next);
    this.hasStarted = true;
  }

  /** Il puntatore è uscito: la prossima pennellata parte da dove rientra. */
  lift(): void {
    this.hasStarted = false;
  }

  /** Restituisce vero se la texture è cambiata: chi la usa deve rileggerla da `texture`. */
  update(dt: number): boolean {
    const moved = this.hasStarted ? this.at.distanceTo(this.next) : 0;
    this.idle = moved > 0.0005 ? 0 : this.idle + dt;
    if (this.idle > 1.2 / DRYING) return false;
    this.from.value.copy(this.at);
    this.to.value.copy(this.next);
    this.at.copy(this.next);
    this.dry.value = dt * DRYING;
    // Fermo, il pennello non carica; veloce, carica tutto.
    this.load.value = Math.min(1, moved * 60);
    this.previous.value = this.targets[0].texture;
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.targets[1]);
    this.quad.render(this.renderer);
    this.renderer.setRenderTarget(before);
    this.targets.reverse();
    return true;
  }

  dispose(): void {
    for (const target of this.targets) target.dispose();
    this.material.dispose();
  }
}
