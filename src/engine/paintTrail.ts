import * as THREE from 'three/webgpu';
import { float, Fn, length, max, smoothstep, step, texture, uniform, uv, vec2, vec4 } from 'three/tsl';

/**
 * La pennellata del puntatore: due immagini piccole che si leggono a vicenda. Ogni fotogramma quella nuova tiene ciò che
 * c'era, un po' più asciutto e un po' più in basso, e ci passa sopra il pennello lungo il tratto appena percorso.
 */

const HEIGHT = 200;
/** Quanto colore si asciuga al secondo. */
const DRYING = 0.34;
/** Raggio del pennello, in altezze di schermo. */
const RADIUS = 0.085;
/** Se il palco non dipinge da tanti millisecondi, il puntatore è andato altrove: dentro un mondo, o col 3D spento. */
const AWAY_MS = 1000;

export class PaintTrail {
  private readonly targets: [THREE.RenderTarget, THREE.RenderTarget];
  private readonly previous;
  private readonly from = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly to = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly aspect = uniform(1.78);
  private readonly dry = uniform(0);
  private readonly load = uniform(0);
  /** Schizzo: centro, raggio e seme. Raggio 0 = nessuno. */
  private readonly drop = uniform(new THREE.Vector4(0, 0, 0, 0));
  private readonly drops: THREE.Vector4[] = [];
  private readonly quad: THREE.QuadMesh;
  private readonly material = new THREE.NodeMaterial();
  private readonly at = new THREE.Vector2(-1, -1);
  private readonly next = new THREE.Vector2(-1, -1);
  private hasStarted = false;
  /** Secondi da quando il pennello ha toccato il foglio: dopo un po' è tutto asciutto e non si disegna più nulla. */
  private idle = 0;
  private paintedAt = 0;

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
      // Lo schizzo: un bordo a raggi, deciso dalla grana lungo il giro, e le gocce più lontane.
      const away = p.sub(this.drop.xy.mul(square));
      const far = length(away);
      const ray = away.div(max(far, 1e-4)).mul(0.11).add(this.drop.w);
      const spike = texture(grain, ray).r;
      const rim = this.drop.z.mul(spike.pow(2).mul(1.9).add(0.3));
      const spots = smoothstep(0.7, 0.76, texture(grain, away.mul(2.6).add(this.drop.w)).r).mul(step(far, this.drop.z.mul(1.7)));
      const splash = max(float(1).sub(smoothstep(rim.mul(0.8), rim.add(1e-4), far)), spots).mul(step(1e-5, this.drop.z));
      return vec4(max(max(kept, wet), splash).clamp(0, 1), 0, 0, 1);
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

  /** Un colpo di pennello in un punto: stesse coordinate di `move`. */
  splat(x: number, y: number, radius = 0.17): void {
    if (this.drops.length < 6) this.drops.push(new THREE.Vector4(x, y, radius, Math.random()));
  }

  /** Restituisce vero se la texture è cambiata: chi la usa deve rileggerla da `texture`. */
  update(dt: number): boolean {
    const now = performance.now();
    // Al ritorno si riparte da dove si è, senza una striscia dritta da dove si era.
    if (now - this.paintedAt > AWAY_MS) this.at.copy(this.next);
    this.paintedAt = now;
    const moved = this.hasStarted ? this.at.distanceTo(this.next) : 0;
    const drop = this.drops.shift();
    if (drop) this.drop.value.copy(drop);
    else this.drop.value.z = 0;
    this.idle = moved > 0.0005 || drop ? 0 : this.idle + dt;
    if (this.idle > 1.2 / DRYING) return false;
    this.from.value.copy(this.at);
    this.to.value.copy(this.next);
    this.at.copy(this.next);
    this.dry.value = dt * DRYING;
    // Fermo, il pennello non carica; veloce, carica tutto. Conta la velocità della mano, in schermi al secondo: la stessa a 60 e a 240 Hz.
    this.load.value = Math.min(1, moved / Math.max(dt, 1e-3));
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
