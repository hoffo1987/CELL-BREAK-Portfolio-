import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import { abs, dot, floor, length, max, min, mix, normalize, smoothstep, step, uniform, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World } from '../../engine/worlds/types';
import { bayer, hex, HOT, RAMPS } from './pixel';

/** Righe dell'immagine piccola: quelle di uno schermo di allora. In piedi di più, perché metà la copre la scheda. */
const LINES = 270;
const LINES_UPRIGHT = 400;
const INK = '#0A0A10';

/** La passata finale: pixel grandi e fermi, contorno di un pixel attorno agli sprite, alone solo sulle fiamme. */
export class Screen {
  /** Quanti pixel piccoli ci stanno nello schermo. */
  readonly cells = uniform(new THREE.Vector2(480, LINES));
  /** Entrando i pixel sono quattro volte più grossi, poi si affinano. */
  readonly coarse = uniform(1);
  /** L'onda d'aria: centro (0-1), raggio in altezze di schermo, quanta ne resta. */
  private readonly ripple = uniform(new THREE.Vector4(0.5, 0.5, 9, 0));
  private readonly centre = new THREE.Vector3();
  /** Altezza della scena in pixel della pagina. La dice il renderer: chiesta alla finestra, il browser rifarebbe i conti di tutta la pagina. */
  height = 0;
  /** Lato di un pixel piccolo, in pixel veri. */
  private side = 0;
  private readonly buffer = new THREE.Vector2();
  private shrink: (scale: number) => void = () => {};

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly keep: <T extends { dispose(): void }>(thing: T) => T,
  ) {}

  /** Righe dell'immagine piccola adesso. */
  get rows(): number {
    return this.cells.value.y;
  }

  fit(): void {
    const { buffer } = this;
    this.renderer.getDrawingBufferSize(buffer);
    this.height = buffer.y / this.renderer.getPixelRatio();
    const next = Math.max(2, Math.round(Math.min(buffer.y / (buffer.x < buffer.y ? LINES_UPRIGHT : LINES), buffer.x / 200)));
    this.cells.value.set(buffer.x / next, buffer.y / next);
    if (next === this.side) return;
    this.side = next;
    this.shrink(1 / next + 1e-7);
  }

  /** Da un punto del mondo parte un cerchio: dove passa i pixel si scostano, come l'aria sopra il fuoco. */
  blow(at: THREE.Vector3, power: number, camera: THREE.Camera): void {
    const { centre, ripple } = this;
    centre.copy(at).project(camera);
    if (centre.z > 1 || Math.abs(centre.x) > 1.6 || Math.abs(centre.y) > 1.6) return;
    ripple.value.set(centre.x * 0.5 + 0.5, 0.5 - centre.y * 0.5, 0.03, power);
  }

  step(dt: number): void {
    const { value } = this.ripple;
    if (value.w <= 0) return;
    value.z += dt * (1.5 + value.z * 0.6);
    value.w = Math.max(0, value.w - dt * 0.85);
  }

  readonly compose: NonNullable<World['compose']> = ({ source, uv: at, color: colorAt, partId, depth }) => {
    // Il motore non ha un'impostazione per la risoluzione della scena: si passa dal nodo che la disegna.
    const { passNode } = source as unknown as { passNode: { setResolutionScale(scale: number): void; options: { samples?: number } } };
    passNode.options.samples = 0;
    this.shrink = (scale) => passNode.setResolutionScale(scale);
    this.side = 0;
    this.fit();

    const { cells, coarse, ripple } = this;
    const grid = floor(cells);
    const straight = floor(floor(at.mul(cells)).div(coarse)).mul(coarse).add(floor(coarse.mul(0.5))).add(0.5);
    // L'onda sposta di pixel interi: resta un disegno, non una lente.
    const reach = straight.sub(ripple.xy.mul(cells)).div(cells.y);
    const front = length(reach).sub(ripple.z);
    const crest = smoothstep(0.075, 0, abs(front)).mul(min(ripple.w.mul(1.6), 1));
    const cell = straight.sub(floor(normalize(reach.add(0.00001)).mul(crest).mul(4).add(0.5)));
    const here = min(max(cell, vec2(0.5)), grid.sub(0.5)).div(grid) as unknown as Vec2Node;
    const raw = colorAt(here).rgb;
    const isSource = step(1.02, max(raw.r, max(raw.g, raw.b)));
    const flat = raw.mul(mix(1, 1 / HOT, isSource));

    // Il contorno sta sul pixel che resta dietro, come negli sprite del gioco.
    const mine = partId(here);
    const myDepth = depth(here);
    const order = (id: Vec3Node): FloatNode => dot(id, vec3(1, 2.3, 5.1)) as unknown as FloatNode;
    const lines = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dy]) => {
      const next = here.add(vec2(dx, dy).mul(coarse).div(grid)) as unknown as Vec2Node;
      const other = partId(next);
      const isOther = step(0.02, dot(abs(other.sub(mine)), vec3(1))).mul(step(0.02, dot(other, vec3(1))));
      const gap = myDepth.sub(depth(next));
      const isBehind = step(0.06, gap);
      const isLevel = step(abs(gap), 0.06).mul(step(order(mine), order(other)));
      return isOther.mul(max(isBehind, isLevel)) as unknown as FloatNode;
    });
    const line = max(max(lines[0]!, lines[1]!), max(lines[2]!, lines[3]!)).mul(isSource.oneMinus());
    // Il filo dell'onda è un anello di pixel chiari spesso due, con dietro una scia a retino che si dirada mentre si allarga.
    const behind = front.mul(cells.y);
    const trail = smoothstep(-9, 0, behind).mul(step(behind, 1)).mul(ripple.w).mul(0.8);
    const edge = step(abs(behind), 1).mul(ripple.w.mul(1.7));
    const spray = step(bayer(floor(straight) as unknown as Vec2Node), max(trail, edge)).mul(step(0.004, ripple.w));
    const drawn = mix(mix(flat, hex(INK), line), mix(hex('#DCB94E'), hex('#F7F4EA'), step(abs(behind), 1)), spray);

    // L'alone è l'unica cosa liscia: nel gioco sta solo sulle fonti calde.
    const halo = this.keep(bloom(vec4(flat.mul(isSource).mul(1.4), 1) as unknown as THREE.Node<'vec4'>, 0.85, 0.62, 0.02));
    halo.setResolutionScale(0.5);
    return drawn.add((halo as unknown as Vec4Node).rgb.mul(vec3(1, 0.74, 0.42))) as unknown as Vec3Node;
  };

  /** Dissolvenza a retino ordinato: i blocchi scendono al corallo, poi alla notte, poi si aprono sul mondo. */
  readonly wipe: NonNullable<World['wipe']> = (at, progress) => {
    const { cells } = this;
    const block = floor(at.mul(cells).div(5));
    const centre = block.add(0.5).mul(5).div(cells).sub(vec2(0.62, 0.45));
    const order = bayer(block as unknown as Vec2Node).mul(0.4).add(length(centre.mul(vec2(1.2, 0.9))).clamp(0, 1).mul(0.58)).add(0.01);
    const front = progress.mul(1.34);
    const mask = step(order.add(0.33), front);
    const covered = step(order, front).mul(mask.oneMinus());
    const tint = mix(hex(RAMPS.cielo[0]), hex('#E8606A'), step(front, order.add(0.1)));
    return { mask: mask as unknown as FloatNode, front: vec4(tint.mul(covered), covered) as unknown as Vec4Node };
  };
}
