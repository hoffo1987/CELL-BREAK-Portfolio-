import * as THREE from 'three/webgpu';
import { clamp, dot, float, Fn, length, max, min, mix, normalize, smoothstep, step, texture, uniform, uv, vec2, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec4Node } from '../../engine/worlds/types';

/**
 * Il prato sotto la mano. Un quadrato di campo visto dall'alto: ogni punto sa di quanto è piegato e con che velocità.
 * L'erba dritta è una molla, quella schiacciata a terra non spinge quasi più: resta giù un momento, poi si rialza dal bordo verso il centro, a onda.
 */

const SIZE = 256;
/** Passata la mano, il prato torna fermo da solo: dopo tanti secondi si smette di fare i conti. */
const SETTLE = 9;

export interface Region {
  center: readonly [x: number, z: number];
  /** Lato del quadrato, in unità della scena. */
  size: number;
  /** Larghezza della scia. */
  radius: number;
  /** Quanti secondi l'erba resta giù. */
  memory: number;
}

export class Carezza {
  private readonly sheets = [sheet('a'), sheet('b')] as const;
  private readonly material = new THREE.NodeMaterial();
  private readonly quad = new THREE.QuadMesh(this.material);
  private readonly input: THREE.TextureNode;
  private readonly output: THREE.TextureNode;
  private readonly center = uniform(new THREE.Vector2());
  private readonly size = uniform(1);
  private readonly from = uniform(new THREE.Vector2());
  private readonly to = uniform(new THREE.Vector2());
  private readonly aim = uniform(new THREE.Vector2());
  private readonly radius = uniform(0.03);
  /** 1 mentre la mano passa. `wipe` azzera il campo. */
  private readonly press = uniform(0);
  private readonly wipe = uniform(1);
  private readonly dt = uniform(0);
  private readonly fade = uniform(0.5);
  private readonly spring = uniform(new THREE.Vector3(72, 5, 1100));
  private readonly last = new THREE.Vector2();
  private region: Region | null = null;
  private isTouching = false;
  private awake = 0;
  private state: THREE.RendererUtils.RendererState | undefined;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    isCalm: boolean,
  ) {
    // Con il movimento ridotto l'erba si rialza e basta, senza oscillare e senza onda.
    if (isCalm) this.spring.value.set(60, 17, 0);
    this.input = texture(this.sheets[0].texture) as unknown as THREE.TextureNode;
    this.output = texture(this.sheets[0].texture) as unknown as THREE.TextureNode;
    this.material.fragmentNode = this.rule();
    this.material.name = 'albero / carezza';
    this.pass();
    this.pass();
    this.wipe.value = 0;
  }

  private rule(): Vec4Node {
    const num = (value: { value: number }): FloatNode => value as unknown as FloatNode;
    const pair = (value: { value: THREE.Vector2 }): Vec2Node => value as unknown as Vec2Node;
    return Fn(() => {
      const here = uv().toVar() as unknown as Vec2Node;
      const read = (dx: number, dy: number): Vec4Node => this.input.sample(here.add(vec2(dx / SIZE, dy / SIZE))) as unknown as Vec4Node;
      const now = read(0, 0).toVar();
      const lean = now.xy.toVar();
      const speed = now.zw.toVar();
      const around = read(1, 0).xy.add(read(-1, 0).xy).add(read(0, 1).xy).add(read(0, -1).xy).mul(0.25).sub(lean);
      const spring = this.spring as unknown as THREE.Node<'vec3'>;
      // Stesa oltre metà non sente né la molla né le vicine: cede piano per conto suo, il bordo prima del centro, finché la molla la riprende.
      const held = smoothstep(0.45, 0.62, length(lean)).toVar();
      const pull = lean.mul(spring.x.mul(held.oneMinus())).add(speed.mul(mix(spring.y, float(26), held)));
      speed.addAssign(around.mul(spring.z).mul(held.oneMinus()).sub(pull).mul(num(this.dt)));
      lean.addAssign(speed.mul(num(this.dt)));
      lean.mulAssign(held.mul(num(this.dt)).mul(num(this.fade)).oneMinus());
      const long = length(lean);
      lean.mulAssign(min1(long));

      // La mano: un tratto dal punto di prima a quello di adesso, che pettina in avanti e apre ai lati.
      const line = pair(this.to).sub(pair(this.from)).toVar();
      const along = clamp(dot(here.sub(pair(this.from)), line).div(max(dot(line, line), 1e-8)), 0, 1);
      const away = here.sub(pair(this.from).add(line.mul(along))).toVar();
      const reach = length(away).div(num(this.radius)).toVar();
      const touch = smoothstep(0.35, 1, reach).oneMinus().mul(num(this.press)).toVar();
      const open = away.div(max(length(away), 1e-5)).mul(smoothstep(0, 0.8, reach));
      const aim = normalize(pair(this.aim).mul(reach.mul(-0.5).add(1)).add(open.mul(0.85)).add(vec2(1e-4, 0)));
      lean.assign(mix(lean, aim, touch.mul(0.75)) as unknown as Vec2Node);
      speed.mulAssign(touch.oneMinus());

      const rim = min(min(here.x, here.y), min(here.x.oneMinus(), here.y.oneMinus()));
      const keep = smoothstep(0, 0.05, rim).mul(num(this.wipe).oneMinus());
      return vec4(lean, speed).mul(keep);
    })() as unknown as Vec4Node;
  }

  /** Di quanto è piegata l'erba in un punto del set: lunga 1 = stesa a terra. Si può leggere anche nel programma dei vertici. */
  at(where: Vec2Node): Vec2Node {
    const spot = where.sub(this.center as unknown as Vec2Node).div(this.size as unknown as FloatNode).add(0.5).toVar();
    const inside = step(0, spot.x).mul(step(spot.x, 1)).mul(step(0, spot.y)).mul(step(spot.y, 1)) as unknown as FloatNode;
    return this.output.sample(spot as unknown as Vec2Node).level(float(0)).xy.mul(inside) as unknown as Vec2Node;
  }

  /** Sposta il quadrato dove serve adesso. Cambiando posto il prato riparte dritto. */
  place(region: Region): void {
    if (region === this.region) return;
    this.region = region;
    this.center.value.fromArray(region.center);
    this.size.value = region.size;
    this.radius.value = region.radius / region.size;
    this.fade.value = 0.6 / region.memory;
    this.isTouching = false;
    this.wipe.value = 1;
    this.awake = SETTLE;
  }

  /** La mano è qui, in coordinate del set. Restituisce di quanto si è mossa. */
  stroke(x: number, z: number): number {
    const { region, last } = this;
    if (!region) return 0;
    const u = (x - region.center[0]) / region.size + 0.5;
    const v = (z - region.center[1]) / region.size + 0.5;
    const moved = this.isTouching ? Math.hypot(u - last.x, v - last.y) : 0;
    this.from.value.copy(this.isTouching ? last : last.set(u, v));
    this.to.value.set(u, v);
    // Ferma, la mano non pettina: chi passa piega, chi sta non schiaccia.
    this.press.value = moved > 4e-4 ? 1 : 0;
    if (moved > 4e-4) {
      this.aim.value.set(u - last.x, v - last.y).normalize();
      this.awake = SETTLE + region.memory;
    }
    last.set(u, v);
    this.isTouching = true;
    return moved * region.size;
  }

  /** La mano se n'è andata. */
  lift(): void {
    this.isTouching = false;
    this.press.value = 0;
  }

  step(dt: number): void {
    if (this.awake <= 0 || dt <= 0) return;
    this.awake -= dt;
    // Due mezzi passi: si finisce sempre sullo stesso foglio, e la molla resta stabile.
    this.dt.value = Math.min(dt, 1 / 24) / 2;
    this.pass();
    this.pass();
    this.wipe.value = 0;
  }

  private flip = 0;
  private pass(): void {
    const { renderer, sheets } = this;
    this.state = THREE.RendererUtils.resetRendererState(renderer, this.state as THREE.RendererUtils.RendererState);
    this.input.value = sheets[this.flip === 0 ? 0 : 1].texture;
    renderer.setRenderTarget(sheets[this.flip === 0 ? 1 : 0]);
    this.quad.render(renderer);
    this.flip = 1 - this.flip;
    THREE.RendererUtils.restoreRendererState(renderer, this.state);
  }

  dispose(): void {
    for (const target of this.sheets) target.dispose();
    this.material.dispose();
  }
}

const min1 = (long: FloatNode): FloatNode => float(1).div(max(long, 1)) as unknown as FloatNode;

function sheet(name: string): THREE.RenderTarget {
  const target = new THREE.RenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType, depthBuffer: false });
  target.texture.name = `albero / carezza ${name}`;
  return target;
}
