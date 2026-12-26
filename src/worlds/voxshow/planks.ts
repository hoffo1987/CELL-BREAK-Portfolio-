import {
  abs, cameraPosition, float, Fn, fract, fwidth, hash, log2, max, min, mix, mx_noise_float, normalize, normalWorld, positionWorld, reflect, smoothstep, step,
  texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { linear } from './film';
import { at, HALL_FLOOR, SCREEN, UNIT } from './hall';

/**
 * I pavimenti di legno, che rispecchiano il telo: il palco basso sotto lo schermo e la pedana del leggio.
 * Il telo si ridipinge in piccolo, e solo se un pavimento è in vista. Lo specchio serve sfocato, quindi bastano pochi punti: di ogni pezzetto
 * di asse si calcola in che punto dello schermo va a finire lo sguardo.
 */
const SMALL = { w: 192, h: 108 };
/** Larghezza delle assi, in unità della scena, e mezza fuga tra una e l'altra, in assi. */
const BOARD = 0.62;
const GAP = 0.022;
/** Nastro da palco attorno ai due piedi: dice dove rimetterli, e si scopre quando la postazione si smonta. Centro, e di quanto è storto. */
const SPOTS = [{ x: -1.03, z: -0.39, turn: 0.06 }, { x: 1.62, z: -0.74, turn: -0.09 }] as const;
const TAPE = { half: 0.66, leg: 0.2, width: 0.046 };
/** Il palco basso tra il telo e la prima fila, in metri. */
const APRON = { from: 22.9, to: 29.3, z: -7.88, thick: 0.3 };

export class Planks {
  /** Si sposta con la sala. */
  readonly apron: THREE.Mesh;
  /** La pedana del leggio, col suo filo di luce. È alta come un palco: in verticale la camera arretra oltre il bordo e ne vede il frontale. */
  readonly stage = new THREE.Group();
  private readonly small = new THREE.RenderTarget(SMALL.w, SMALL.h, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  private readonly eye = new THREE.OrthographicCamera(-SCREEN.w / 2, SCREEN.w / 2, SCREEN.h / 2, -SCREEN.h / 2, 0.5, 4);
  /** Dove passa l'asse della sala. */
  private readonly axis = uniform(0);
  /** Come stava il motore a metà del suo disegno: si rimette tutto com'era. */
  private readonly state = {} as Parameters<typeof THREE.RendererUtils.resetRendererState>[1];
  /** Falso finché in questo fotogramma nessun pavimento ha chiesto lo specchio. */
  private isFresh = false;
  private readonly trash: { dispose(): void }[] = [];

  /** `rec` 0-1: si sta registrando. */
  constructor(private readonly renderer: THREE.WebGPURenderer, private readonly telo: THREE.Object3D, rec: FloatNode) {
    this.trash.push(this.small);
    this.eye.position.set(0, SCREEN.y, SCREEN.z + 2);
    const make = (size: readonly [number, number, number], paint: THREE.Material): THREE.Mesh => {
      const geometry = new THREE.BoxGeometry(...size);
      this.trash.push(geometry, paint);
      return new THREE.Mesh(geometry, paint);
    };

    const [x, y, z] = at((APRON.from + APRON.to) / 2, 0, APRON.z - APRON.thick / 2);
    const [, , front] = at(APRON.to, 0, 0);
    /** Il profilo d'ottone sul bordo verso la platea. */
    const nosing = step(front - 0.055, positionWorld.z).mul(step(0.5, normalWorld.y));
    const { tone, seam, grain } = this.boards();
    const lacquer = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.92 });
    lacquer.colorNode = vec4(mix(linear('#1C110A').mul(tone.mul(0.5).add(0.7)).mul(seam.mul(0.8).add(0.2)), linear('#A8702E'), nosing), 1);
    lacquer.emissiveNode = this.sheen(0.045).mul(nosing.mul(0.5).oneMinus()) as unknown as Vec3Node;
    this.apron = make([21 * UNIT, APRON.thick * UNIT, (APRON.to - APRON.from) * UNIT], lacquer);
    this.apron.position.set(x, y, z);
    this.apron.onBeforeRender = () => this.reflect();

    const waxed = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
    const tape = this.tape();
    const wood = linear('#2E1B10').mul(tone.mul(0.45).add(0.65)).mul(grain).mul(seam.mul(0.75).add(0.25));
    waxed.colorNode = vec4(mix(wood, linear('#B98A35').mul(grain), tape), 1);
    waxed.roughnessNode = mix(mix(0.62, 0.78, grain.mul(0.5)), 0.95, tape) as unknown as FloatNode;
    waxed.emissiveNode = this.sheen(0.07).mul(tape.mul(0.8).oneMinus()) as unknown as Vec3Node;
    const floor = make([23, 8, 14], waxed);
    floor.position.set(0, HALL_FLOOR - 4, 4.4);
    floor.receiveShadow = true;
    floor.onBeforeRender = () => this.reflect();
    // Filo di luce sul bordo, come sui palchi: si spegne quasi del tutto quando si registra.
    const gold = new THREE.MeshBasicNodeMaterial();
    gold.colorNode = vec4(linear('#F0A43A').mul(mix(0.85, 0.12, rec)), 1);
    const edge = make([23, 0.03, 0.03], gold);
    edge.position.set(0, HALL_FLOOR - 0.05, -2.62);
    this.stage.add(floor, edge);

    // Ogni programma del telo ha qui un secondo shader: si prepara adesso, non la prima volta che lo si vede.
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.small);
    void renderer.compileAsync(telo, this.eye).catch(() => undefined);
    renderer.setRenderTarget(before);
  }

  /** Assi posate verso il telo: `tone` cambia da una all'altra, `seam` è 0 nelle fughe, `grain` sono le venature. */
  private boards(): { tone: FloatNode; seam: FloatNode; grain: FloatNode } {
    const lane = positionWorld.x.div(BOARD);
    const tone = hash(lane.floor().add(400));
    const fibre = vec3(positionWorld.x.mul(9), 0, positionWorld.z.mul(0.7).add(tone.mul(40)));
    // Da lontano una fuga è più stretta di un pixel: lo riempie e sbiadisce in proporzione, se no si spezza in puntini.
    const pixel = max(fwidth(lane), 0.0001);
    const gap = smoothstep(0, max(pixel, GAP), min(fract(lane), fract(lane).oneMinus())).oneMinus();
    return {
      tone: tone as unknown as FloatNode,
      seam: gap.mul(min(float(GAP).div(pixel), 1)).oneMinus() as unknown as FloatNode,
      grain: mx_noise_float(fibre).mul(0.28).add(0.9) as unknown as FloatNode,
    };
  }

  /** Quattro angoli di nastro per piede, strappati a mano: nessuno è lungo come l'altro. */
  private tape(): FloatNode {
    let laid: FloatNode = float(0);
    SPOTS.forEach(({ x, z, turn }, i) => {
      const from = positionWorld.xz.sub(vec2(x, z));
      const side = vec2(from.x.mul(Math.cos(turn)).sub(from.y.mul(Math.sin(turn))), from.x.mul(Math.sin(turn)).add(from.y.mul(Math.cos(turn))));
      const corner = step(0, side.x).add(step(0, side.y).mul(2)).add(i * 4 + 1);
      const p = abs(side);
      const rim = max(p.x, p.y);
      const soft = fwidth(rim).add(0.002);
      const strip = smoothstep(soft.negate(), soft, rim.sub(TAPE.half - TAPE.width)).mul(smoothstep(soft.negate(), soft, float(TAPE.half).sub(rim)));
      const torn = hash(corner).mul(0.5).add(0.72).mul(TAPE.leg).add(mx_noise_float(positionWorld.mul(38)).mul(0.008));
      laid = max(laid, strip.mul(smoothstep(soft.negate(), soft, min(p.x, p.y).sub(float(TAPE.half).sub(torn))))) as unknown as FloatNode;
    });
    return laid;
  }

  /** La luce del telo rispecchiata in questo punto del pavimento. `blur`: quanto si allarga per ogni unità di strada. */
  private sheen(blur: number): Vec3Node {
    const { tone, seam } = this.boards();
    const mirrored = Fn(() => {
      const ripple = mx_noise_float(vec3(positionWorld.x.mul(1.7), 3.1, positionWorld.z.mul(0.55)));
      /** Dove la vernice è consumata. */
      const wear = mx_noise_float(vec3(positionWorld.x.mul(0.42), 0, positionWorld.z.mul(0.3))).mul(0.5).add(0.5).clamp(0, 1).toVar();
      // Nessuna asse è posata perfettamente in piano: l'immagine si spezza da una all'altra.
      const normal = normalize(vec3(tone.sub(0.5).mul(0.024).add(ripple.mul(0.008)), 1, fract(tone.mul(7.3)).sub(0.5).mul(0.02)));
      const sight = normalize(positionWorld.sub(cameraPosition)).toVar();
      const ray = reflect(sight, normal).toVar();
      const run = float(SCREEN.z).sub(positionWorld.z).div(min(ray.z, -0.03)).toVar();
      const hit = positionWorld.xy.add(ray.xy.mul(run)).sub(vec2(this.axis, SCREEN.y)).div(vec2(SCREEN.w, SCREEN.h)).add(0.5).toVar();
      const wide = run.mul(mix(blur, blur * 1.8, wear)).add(0.03).toVar();
      const soft = vec2(wide.div(SCREEN.w), wide.div(SCREEN.h)).toVar();
      const inside = smoothstep(soft.negate(), soft, hit).mul(smoothstep(soft.negate(), soft, hit.oneMinus()));
      const level = log2(max(wide.mul((SMALL.w / SCREEN.w) * 1.1), 1));
      const sum = vec3(0).toVar();
      // Su un pavimento la macchia di luce si allunga sempre verso chi guarda.
      for (const [step, weight] of [[-1.1, 0.27], [0, 0.46], [1.1, 0.27]] as const) {
        const spot = vec2(hit.x, hit.y.add(soft.y.mul(step)).oneMinus()) as unknown as Vec2Node;
        sum.addAssign(texture(this.small.texture, spot, level as unknown as FloatNode).rgb.mul(weight));
      }
      const fresnel = sight.y.add(1).pow(3).mul(0.62).add(0.14);
      return sum.mul(inside.x).mul(inside.y).mul(fresnel).mul(seam.mul(0.7).add(0.3)).mul(wear.mul(-0.3).add(1)).mul(step(0.5, normalWorld.y));
    });
    return mirrored() as unknown as Vec3Node;
  }

  /** Dipinge il telo in piccolo, la prima volta che serve in questo fotogramma. */
  private reflect(): void {
    if (this.isFresh) return;
    this.isFresh = true;
    const { renderer, state } = this;
    THREE.RendererUtils.resetRendererState(renderer, state);
    renderer.setRenderTarget(this.small);
    renderer.render(this.telo, this.eye);
    THREE.RendererUtils.restoreRendererState(renderer, state);
  }

  /** `axis`: dove passa l'asse della sala. */
  update(axis: number): void {
    this.axis.value = this.eye.position.x = axis;
    this.isFresh = false;
  }

  dispose(): void {
    for (const thing of this.trash) thing.dispose();
  }
}
