import * as THREE from 'three/webgpu';
import { abs, dot, float, floor, Fn, length, max, min, mix, passTexture, screenCoordinate, screenSize, screenUV, sign, smoothstep, step, texture, uniform, vec2, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers } from '../../engine/worlds/types';

/**
 * Lo stesso principio di `Upscaler`, ma su tutto lo schermo e sulla scheda grafica.
 * Dell'immagine si legge un solo punto per quadretto, spostato a ogni fase. Dove non si muove niente i campioni si sommano
 * e i quadretti si rifiniscono; dove qualcosa si muove la storia si segue con i vettori e, se corre, si butta.
 * Ciò che cambia disegno senza spostarsi non ha vettori: finito il primo giro di fasi si legge com'è, pixel per pixel.
 */

/** Pixel per fotogramma che riempiono la scala dei vettori. */
const RANGE = 48;
/** Quanto si crede alla storia: dove il disegno cambia senza spostarsi, meno. */
const FAITH = { still: 1, changing: 0.75 };

/**
 * Vettori in otto bit, con più precisione vicino allo zero. Il blu dice che lì c'è un oggetto e moltiplica gli altri due:
 * sui bordi, dove l'antialias sfuma oggetto e vuoto, la divisione restituisce ancora il vettore giusto.
 */
export const packMotion = (ndc: Vec2Node, isChanging = false): Vec4Node => {
  const pixels = ndc.mul(0.5).mul(screenSize).div(RANGE).clamp(-1, 1);
  const faith = isChanging ? FAITH.changing : FAITH.still;
  return vec4(sign(pixels).mul(abs(pixels).sqrt()).mul(0.5).add(0.5).mul(faith), faith, 1) as unknown as Vec4Node;
};

/** In pixel, y verso il basso. Dove non c'è niente è zero. */
export const readMotion = (packed: Vec3Node): Vec2Node => {
  const s = packed.xy.div(max(packed.z, 0.01)).sub(0.5).mul(2);
  return s.mul(abs(s)).mul(vec2(RANGE, -RANGE)).mul(step(0.35, packed.z)) as unknown as Vec2Node;
};

/** 1 dove il disegno cambia senza spostarsi: lo dice la fiducia scritta da `packMotion`. */
const changes = (faith: FloatNode): FloatNode => step(0.5, faith).mul(step(faith, 0.9)) as unknown as FloatNode;

/** Il pixel esatto sotto `at`: sfumando tra oggetto e vuoto uscirebbero vettori che non esistono. */
export const texelAt = (at: Vec2Node): Vec2Node => floor(at).add(0.5).div(screenSize) as unknown as Vec2Node;

export class ScreenUpscaler extends THREE.Node<'vec4'> {
  /** Lato di un quadretto, in pixel dello schermo. */
  readonly block = uniform(4.5);
  /** Pixel dello schermo per ogni pixel dell'immagine finale. */
  readonly unit = uniform(1);
  readonly jitter = uniform(new THREE.Vector2(0.5, 0.5));
  /** 1 nel fotogramma in cui arriva un campione nuovo. */
  readonly gain = uniform(1);
  /** Quanta storia si tiene: 0 = si riparte da capo. */
  readonly keep = uniform(0);
  /** Peso massimo della storia. */
  readonly limit = uniform(4);
  /** 1 quando il giro di fasi è completo. */
  readonly whole = uniform(0);

  private readonly material = new THREE.NodeMaterial();
  private readonly quad = new THREE.QuadMesh(this.material);
  private history = target('storia');
  private result = target('ricomposta');
  private readonly historyNode = texture(this.history.texture);
  private readonly outputNode = passTexture(this as never, this.result.texture);
  private readonly size = new THREE.Vector2();
  private state: THREE.RendererUtils.RendererState | undefined;

  constructor(private readonly buffers: WorldBuffers) {
    super('vec4');
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
  }

  /** Centro del campione che vale per il pixel `at`, in pixel. */
  private sampleAt(at: Vec2Node): Vec2Node {
    const cell = floor(at.div(this.block).sub(this.jitter).add(0.5));
    return min(max(cell.add(this.jitter).mul(this.block), vec2(0.5)), screenSize.sub(0.5)) as unknown as Vec2Node;
  }

  override updateBefore({ renderer }: THREE.NodeFrame): undefined {
    if (!renderer) return;
    renderer.getDrawingBufferSize(this.size);
    const isNew = this.result.width !== this.size.x || this.result.height !== this.size.y;
    if (isNew) for (const t of [this.history, this.result]) t.setSize(this.size.x, this.size.y);
    [this.history, this.result] = [this.result, this.history];
    this.historyNode.value = this.history.texture;
    this.outputNode.value = this.result.texture;
    const kept = this.keep.value;
    if (isNew) this.keep.value = 0;
    this.state = THREE.RendererUtils.resetRendererState(renderer, this.state as THREE.RendererUtils.RendererState);
    renderer.setRenderTarget(this.result);
    this.quad.render(renderer);
    THREE.RendererUtils.restoreRendererState(renderer, this.state);
    this.keep.value = kept;
  }

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    const { buffers, historyNode, unit, gain, keep, limit, whole } = this;
    this.material.fragmentNode = Fn(() => {
      const here = screenCoordinate.xy as unknown as Vec2Node;
      const own = buffers.partId(texelAt(here)).toVar();
      const isLive = changes(own.z).mul(whole).mul(step(length(readMotion(own)).div(unit), 0.5)).toVar();
      const at = mix(this.sampleAt(here), here, isLive).toVar() as unknown as Vec2Node;
      const uv = at.div(screenSize) as unknown as Vec2Node;
      const color = buffers.color(uv).rgb.toVar();
      const data = buffers.partId(texelAt(at)).toVar();
      const motion = readMotion(data as unknown as Vec3Node).toVar();
      const speed = dot(motion, motion).sqrt();
      const past = historyNode.sample(screenUV.sub(motion.div(screenSize))).toVar();
      const d = at.sub(here).div(unit);
      const near = float(1).div(dot(d, d).add(1)).pow(3);
      // Chi si muove vuole un campione a ogni fotogramma, chi sta fermo solo quando cambia fase.
      const isMoving = smoothstep(0.25, 1.2, speed);
      const weight = near.mul(max(gain, isMoving)).add(1e-4);
      const isChanging = changes(data.z).mul(gain);
      // Dove l'oggetto se n'è andato non resta niente da ricomporre: un quadretto vuoto con soli vuoti attorno perde subito la storia.
      const side = this.block;
      const reach = [vec2(side, 0), vec2(side.negate(), 0), vec2(0, side), vec2(0, side.negate())];
      const around = reach.reduce((most, step) => max(most, buffers.partId(texelAt(at.add(step) as unknown as Vec2Node)).z) as unknown as typeof most, data.z);
      const isLeft = step(around, 0.35);
      const trust = past.a.mul(keep).mul(mix(1, isLive.oneMinus().mul(0.72), isChanging)).mul(mix(1, 0.3, isLeft)).div(speed.mul(speed).mul(0.7).add(1));
      const total = min(limit, trust.add(weight));
      return vec4(mix(past.rgb, color, weight.div(total)), total);
    })();
    this.material.name = 'fsr4 / ricomposizione';
    // La scena va disegnata prima di questa passata: dichiararla come figlia fissa l'ordine.
    (builder as unknown as { getNodeProperties(node: THREE.Node): Record<string, THREE.Node> }).getNodeProperties(this).textureNode = buffers.source;
    return this.outputNode as unknown as THREE.Node;
  }

  override dispose(): void {
    super.dispose();
    this.history.dispose();
    this.result.dispose();
    this.material.dispose();
  }
}

function target(name: string): THREE.RenderTarget {
  const t = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  t.texture.name = `fsr4 / ${name}`;
  return t;
}
