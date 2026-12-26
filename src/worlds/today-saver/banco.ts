import * as THREE from 'three/webgpu';
import {
  abs, clamp, exp, float, floor, fract, fwidth, hash, int, length, max, mix, positionLocal, screenCoordinate, sin, smoothstep, step,
  uniform, uniformArray, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { box } from '../../engine/artifacts/kit';
import { AMBER, col, gel, ink, type Lume, MINT, PETROL, slab } from './luce';
import { Pezzo } from './officina';
import type { Scritte } from './scritte';

/**
 * Il banco: una lastra di vetro col bordo menta, il righello inciso, e sotto diciotto tubi che si accendono uno per uno.
 * Un'unità sono dieci centimetri.
 */

export const GLASS = { x0: -12.5, x1: 12.5, z0: -9, z1: 6.4, thick: 0.17 } as const;
const W = GLASS.x1 - GLASS.x0;
const D = GLASS.z1 - GLASS.z0;
const MID = { x: (GLASS.x0 + GLASS.x1) / 2, z: (GLASS.z0 + GLASS.z1) / 2 };
const ROWS = 9;
const PITCH = D / ROWS;
/** La scanalatura nel bordo davanti: ci passa la luce dell'avanzamento. */
export const SLOT = { x: 0.2, w: 1.9, h: 0.062 } as const;
/** Il tubo che fa le bizze: fila e metà (0 = sinistra). */
const FAULTY = { row: 2, side: 0 } as const;
/** Quanta luce resta dal tubo spento: quella dei vicini. */
const DIM = 0.42;

export type Edge = Record<'fill' | 'tail' | 'on' | 'halted', THREE.UniformNode<'float', number>>;

interface Banco {
  group: THREE.Group;
  /** Da mostrare anche dentro il lentino. */
  flat: readonly THREE.Object3D[];
  /** Quanto la luce sotto il vassoio è piena: 1 con i fogli a registro. */
  register: THREE.UniformNode<'float', number>;
  /** La luce nel bordo davanti: dove è arrivata, da dove comincia, quanto si vede e se è stata fermata. */
  edge: Edge;
  /** Accende i tubi uno dopo l'altro, come entrando in laboratorio. */
  strike(): void;
  /** Vero se in quel punto del vetro c'è il tubo che non parte. */
  isFaulty(x: number, z: number): boolean;
  /** Colpetto sul vetro: il tubo spento parte. */
  tapTube(): void;
  update(dt: number, isCalm: boolean): void;
  reset(): void;
  dispose(): void;
}

export function createBanco(lume: Lume, metal: THREE.Material, words: Scritte): Banco {
  const group = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };

  // ---------------------------------------------------------------- tubi
  /** Per ogni fila: luce a sinistra, luce a destra, e quanto sono caldi. Due tubi non hanno mai lo stesso bianco. */
  const lamps = Array.from({ length: ROWS }, (_, i) => new THREE.Vector4(1, 1, (i * 0.37) % 1, (i * 0.61 + 0.3) % 1));
  const rows = uniformArray(lamps, 'vec4');
  /** Il catodo del tubo che non parte resta rosso. */
  const ember = uniform(1);
  const register = uniform(0);

  const at = vec2(positionLocal.x, positionLocal.z) as unknown as Vec2Node;
  const row = at.y.sub(GLASS.z0).div(PITCH).toVar();
  const cell = floor(row).toVar();
  let sum = vec4(0) as unknown as Vec4Node;
  let weight = float(0) as unknown as FloatNode;
  for (const k of [-1, 0, 1]) {
    const w = exp(row.sub(cell).sub(0.5 + k).mul(1.7).pow(2).negate()).toVar();
    sum = sum.add((rows.element(int(clamp(cell.add(k), 0, ROWS - 1))) as unknown as Vec4Node).mul(w)) as unknown as Vec4Node;
    weight = weight.add(w) as unknown as FloatNode;
  }
  const lamp = sum.div(weight).toVar();
  const side = smoothstep(-1.4, 1.4, at.x);
  const power = mix(lamp.x, lamp.y, side);
  const warm = mix(lamp.z, lamp.w, side);
  // Attraverso l'opalino la fila dei tubi si indovina appena.
  const bands = exp(row.sub(cell).sub(0.5).mul(3).pow(2).negate()).mul(0.022).add(0.978);
  const white = mix(col('#F7FBFF'), col('#FFFBF1'), warm).mul(1.045).min(1);
  const far = smoothstep(2.5, 13, length(at.add(vec2(0, 1))));
  const opal = mix(white, col('#D2E2E8'), far).mul(bands).mul(mix(1, 1.03, register.mul(smoothstep(4, 0, length(at)))));
  // I due capi del tubo spento.
  const z = GLASS.z0 + (FAULTY.row + 0.5) * PITCH;
  const spot = (x: number): FloatNode => exp(at.sub(vec2(x, z)).mul(vec2(1.4, 3.2)).length().pow(2).negate()) as unknown as FloatNode;
  const cathode = spot(GLASS.x0 + 1.4).add(spot(-0.7));
  // Un tubo spento non fa grigio, fa petrolio: il bianco cala come sotto una pellicola.
  let table = opal.mul(ink(power.oneMinus().mul(0.55) as unknown as FloatNode)).mul(lume.dusk).add(col(AMBER).mul(cathode).mul(ember).mul(0.34)) as unknown as Vec3Node;

  // ---------------------------------------------------------------- incisioni
  // Quadrettatura e crocini, come sui tavoli da montaggio. A luce accesa sono scuri; al buio la luce del bordo li fa brillare.
  const lattice = (size: number, half: number): FloatNode =>
    max(lume.comb(at.x as unknown as FloatNode, size, half), lume.comb(at.y as unknown as FloatNode, size, half)) as unknown as FloatNode;
  const cross = fract(at.div(4)).sub(0.5).mul(4) as unknown as Vec2Node;
  const etched = max(max(lattice(0.4, 0.0022).mul(0.1), lattice(2, 0.004).mul(0.15)), lume.cross(cross, 0.15, 0.007).mul(0.6).mul(step(3.4, length(at))));
  const engraved = etched.toVar();
  table = mix(table, col(PETROL), engraved.mul(lume.level)).add(col(MINT).mul(engraved).mul(lume.dark).mul(0.22)) as unknown as Vec3Node;

  const topMaterial = keep(new THREE.MeshBasicNodeMaterial());
  // Un filo di grana: su un bianco così ampio la sfumatura farebbe le strisce.
  topMaterial.colorNode = vec4(table.add(hash(screenCoordinate.x.add(screenCoordinate.y.mul(4096))).sub(0.5).mul(0.006)), 1);
  const plane = keep(new THREE.PlaneGeometry(W, D));
  plane.rotateX(-Math.PI / 2).translate(MID.x, 0, MID.z);
  const top = new THREE.Mesh(plane, topMaterial);
  top.name = 'vetro';
  group.add(top);

  // ---------------------------------------------------------------- righello
  const RULE = 0.42;
  const ruler = keep(gel(new THREE.MeshBasicNodeMaterial()));
  const along = uv().x.mul(W * 10).toVar();
  const depth = uv().y.oneMinus().mul(RULE).toVar();
  const tick = (each: number, reach: number, half: number): FloatNode =>
    lume.comb(along.div(10) as unknown as FloatNode, each / 10, half).mul(lume.inside(depth.sub(reach) as unknown as FloatNode)) as unknown as FloatNode;
  const cm = floor(along).toVar();
  const label = words.number(cm as unknown as FloatNode, vec2(along.sub(cm).div(10).sub(0.012), depth.sub(0.19)) as unknown as Vec2Node, 0.05);
  // Di taglio e da lontano le cifre sarebbero solo rumore.
  const tens = step(fract(cm.div(10)), 0.05).mul(0.35).add(0.65).mul(smoothstep(0.14, 0.34, fwidth(along)).oneMinus());
  const marks = max(max(tick(0.1, 0.09, 0.0011), tick(0.5, 0.13, 0.0013)), max(tick(1, 0.18, 0.0016), label.mul(tens)));
  ruler.colorNode = vec4(ink(marks.mul(0.85) as unknown as FloatNode).mul(lume.rim(marks as unknown as FloatNode, MINT, 14)), 1);
  const strip = keep(new THREE.PlaneGeometry(W, RULE));
  strip.rotateX(-Math.PI / 2);
  const front = new THREE.Mesh(strip, ruler);
  front.position.set(MID.x, 0.002, GLASS.z1 - RULE / 2 - 0.03);
  // Dall'altra parte del banco si legge da là: i numeri sono girati.
  const back = new THREE.Mesh(strip, ruler);
  back.position.set(MID.x, 0.002, GLASS.z0 + RULE / 2 + 0.03);
  back.rotation.y = Math.PI;
  front.renderOrder = back.renderOrder = 1;
  group.add(front, back);

  // ---------------------------------------------------------------- bordo del vetro
  const fill = uniform(0);
  const tail = uniform(0);
  const on = uniform(0);
  const halted = uniform(0);
  const edgeMaterial = keep(new THREE.MeshBasicNodeMaterial());
  const rise = positionLocal.y.div(GLASS.thick).add(1);
  /** Il vetro di taglio è verde: più scuro in mezzo, chiaro sui due spigoli lucidati. */
  const arris = max(smoothstep(0.86, 0.97, rise), smoothstep(0.14, 0.03, rise));
  // Dentro il vetro la luce rimbalza in righe lunghe, mai uguali.
  const flow = sin(positionLocal.x.mul(1.7).add(rise.mul(2))).mul(0.5).add(sin(positionLocal.x.mul(4.3).sub(rise.mul(5))).mul(0.3)).mul(0.1).add(1);
  const glass = mix(mix(col('#3F9486'), col('#9FE3CF'), abs(rise.sub(0.5)).mul(1.5)).mul(flow), col('#F2FFFB'), arris.mul(0.8));
  const isFront = step(GLASS.z1 - 0.001, positionLocal.z);
  const s = vec2(positionLocal.x.sub(SLOT.x), positionLocal.y.add(GLASS.thick / 2)).toVar() as unknown as Vec2Node;
  const groove = slab(s, SLOT.w, SLOT.h, SLOT.h / 2).toVar();
  const slot = lume.inside(groove).mul(isFront);
  const behind = fill.mul(SLOT.w).sub(s.x.add(SLOT.w / 2)).toVar();
  const ahead = s.x.add(SLOT.w / 2).sub(tail.mul(SLOT.w)).toVar();
  const lit = lume.inside(behind.negate() as unknown as FloatNode).mul(lume.inside(ahead.negate() as unknown as FloatNode)).mul(step(0.001, fill));
  const flame = mix(col(MINT), col(AMBER), halted).toVar();
  const spark = exp(max(behind, 0).mul(-7)).mul(halted.oneMinus()).mul(step(fill, 0.999));
  const inSlot = mix(col('#06202C'), mix(flame.mul(1.35), vec3(1.5), spark.mul(0.8).add(0.12)), lit);
  /** Fuori dalla scanalatura il vetro attorno si accende, fin dove la luce è arrivata. */
  const near = exp(max(groove, 0).mul(-16)).mul(smoothstep(-0.25, 0.1, behind)).mul(smoothstep(-0.25, 0.1, ahead)).mul(step(0.001, fill));
  const dimmed = glass.mul(lume.level.mul(0.75).add(0.25));
  const working = mix(dimmed.add(flame.mul(near).mul(0.75)), inSlot, slot).add(vec3(0.5).mul(lume.line(groove, 0.004)).mul(isFront));
  edgeMaterial.colorNode = vec4(mix(dimmed, working, on.mul(isFront)), 1);
  const rim = new Pezzo();
  const T = GLASS.thick;
  rim.add(new THREE.PlaneGeometry(W, T), MINT, [MID.x, -T / 2, GLASS.z1]);
  rim.add(new THREE.PlaneGeometry(W, T), MINT, [MID.x, -T / 2, GLASS.z0], [0, Math.PI, 0]);
  rim.add(new THREE.PlaneGeometry(D, T), MINT, [GLASS.x0, -T / 2, MID.z], [0, -Math.PI / 2, 0]);
  rim.add(new THREE.PlaneGeometry(D, T), MINT, [GLASS.x1, -T / 2, MID.z], [0, Math.PI / 2, 0]);
  const rimMesh = new THREE.Mesh(keep(rim.build()), edgeMaterial);
  group.add(rimMesh);

  // ---------------------------------------------------------------- cassa
  const body = new Pezzo();
  body.add(box(W - 0.06, 1.5, D - 0.06, 0.04), '#2C5568', [MID.x, -T - 0.75, MID.z]);
  body.add(box(W - 0.02, 0.09, D - 0.02, 0.03), '#4C7688', [MID.x, -T - 0.05, MID.z]);
  // Le viti lasciano libero il tratto della scala.
  for (const x of [-11.6, -8.4, -5.2, -2, 2.2, 5.4, 8.6, 11.6]) {
    body.add(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 20), '#9FBCC8', [x, -T - 0.24, GLASS.z1 - 0.02], [Math.PI / 2, 0, 0]);
  }
  const cassa = new THREE.Mesh(keep(body.build()), metal);
  group.add(cassa);

  // ---------------------------------------------------------------- accensione
  const faulty = lamps[FAULTY.row]!;
  /** Secondi dall'accensione del banco, e dal colpetto sul vetro: 99 = finito. */
  let since = 99;
  let tapped = 99;
  let isOut = true;
  const settle = (): void => {
    for (const each of lamps) each.x = each.y = 1;
    if (isOut) faulty.x = DIM;
    ember.value = isOut ? 1 : 0;
  };
  settle();
  /** Un tubo parte in due colpi, il primo a metà luce: mai più di tre cambi al secondo. */
  const start = (t: number): number => (t <= 0 ? 0 : t < 0.36 ? 0.55 * Math.min(1, t / 0.1) * Math.max(0.35, 1 - t * 1.6) : Math.min(1, 0.35 + (t - 0.36) * 3.4));

  return {
    group,
    flat: [top, front, back],
    register,
    edge: { fill, tail, on, halted },
    strike() {
      since = 0;
    },
    isFaulty: (x, z) => isOut && x < -0.4 && Math.abs(z - (GLASS.z0 + (FAULTY.row + 0.5) * PITCH)) < PITCH * 0.7,
    tapTube() {
      if (!isOut) return;
      isOut = false;
      tapped = 0;
    },
    update(dt, isCalm) {
      if (since > 90 && tapped > 90) return;
      since += dt;
      tapped += dt;
      if (isCalm) since = tapped = 99;
      settle();
      if (since < 1.5) {
        // Si accendono da sinistra a destra e dal fondo verso chi guarda.
        lamps.forEach((each, i) => {
          each.x = Math.min(each.x, Math.min(1, Math.max(0, since - i * 0.05) * 3.2));
          each.y = Math.min(each.y, Math.min(1, Math.max(0, since - 0.16 - i * 0.05) * 3.2));
        });
      } else since = 99;
      if (tapped < 1) {
        faulty.x = DIM + (1 - DIM) * start(tapped);
        ember.value = 1 - Math.min(1, tapped * 1.4);
      } else tapped = 99;
    },
    reset() {
      isOut = true;
      since = tapped = 99;
      fill.value = tail.value = on.value = register.value = 0;
      settle();
    },
    dispose() {
      for (const thing of trash) thing.dispose();
    },
  };
}
