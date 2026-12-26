import * as THREE from 'three/webgpu';
import { abs, cos, float, fract, fwidth, length, max, min, mix, positionView, pow, smoothstep, step, uniform, vec2, vec3 } from 'three/tsl';
import { hexToLinear } from '../../engine/palette';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';

/**
 * La luce del tavolo: viene tutta da sotto. Una pellicola non ha un colore suo, ha una parte di luce che lascia passare:
 * per questo ogni materia trasparente moltiplica ciò che ha sotto, e dove due pellicole si sovrappongono nasce una tinta nuova.
 */

export const PAGE = '#F2F7F8';
export const PETROL = '#173D52';
export const MINT = '#79E5C1';
/** L'arancio del tema: il nastro da montaggio, e tutto ciò che va fermato o tolto. */
export const AMBER = '#FE895A';
/** Il vetro a tubi spenti. */
export const NIGHT = '#0C2331';

/** Le pellicole, per quanta luce passa. */
export const FILM = { mint: '#8FE6C9', blue: '#A9C8D4', amber: '#FFBE9A', clear: '#EAF3F4', deep: '#3F6F84' } as const;

/** Il piano del vetro, in unità mondo: ci poggia il vassoio. */
export const TABLE = -1.6;
/** Il banco è girato come il vassoio: poco, così la freccia si vede quasi di fronte, com'è nell'icona. */
export const YAW = -0.2;
const COS = Math.cos(YAW);
const SIN = Math.sin(YAW);
/** Dalle misure del banco (x a destra, z verso chi guarda, y dal vetro in su) al mondo. */
export const onBench = (x: number, y: number, z: number): readonly [number, number, number] => [x * COS + z * SIN, TABLE + y, z * COS - x * SIN];

export const col = (hex: string): Vec3Node => vec3(...hexToLinear(hex)) as unknown as Vec3Node;
/** L'inchiostro su pellicola è una densità: moltiplicata, così i mezzi toni restano petrolio invece di ingrigire. */
export const ink = (amount: FloatNode | number, hex = PETROL): Vec3Node => pow(col(hex), vec3(amount as FloatNode)) as unknown as Vec3Node;

/** Il colore uscente moltiplica ciò che c'è già, come una gelatina sul tavolo. */
export function gel<T extends THREE.NodeMaterial>(material: T): T {
  material.transparent = true;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.ZeroFactor;
  material.blendDst = THREE.SrcColorFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  return material;
}

/** Luce che si aggiunge: il filo nel vetro, gli aloni. */
export function light<T extends THREE.NodeMaterial>(material: T): T {
  material.transparent = true;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  return material;
}

/** Opalino: il colore si aggiunge e l'alfa dice quanta luce di dietro passa. Serve a ciò che si deve leggere anche davanti al petrolio. */
export function opal<T extends THREE.NodeMaterial>(material: T): T {
  light(material);
  material.blendDst = THREE.SrcAlphaFactor;
  return material;
}

/** Rettangolo con gli angoli tondi: distanza dal bordo, negativa dentro. */
export function slab(p: Vec2Node, w: FloatNode | number, h: FloatNode | number, radius = 0): FloatNode {
  const q = abs(p).sub(vec2(float(w as number).mul(0.5), float(h as number).mul(0.5))).add(radius);
  return length(max(q, 0)).add(min(max(q.x, q.y), 0)).sub(radius) as unknown as FloatNode;
}
/** Distanza da un segmento. */
export function segment(p: Vec2Node, a: readonly [number, number], b: readonly [number, number]): FloatNode {
  const d = vec2(b[0] - a[0], b[1] - a[1]);
  const q = p.sub(vec2(...a));
  const t = q.dot(d).div((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2).clamp(0, 1);
  return length(q.sub(d.mul(t))) as unknown as FloatNode;
}
const turned = (p: Vec2Node, angle: number): Vec2Node =>
  vec2(p.x.mul(Math.cos(angle)).add(p.y.mul(Math.sin(angle))), p.y.mul(Math.cos(angle)).sub(p.x.mul(Math.sin(angle)))) as unknown as Vec2Node;

export class Lume {
  /** Quanta luce arriva da sotto: 1 = tutti i tubi accesi. */
  readonly level = uniform(1);
  /** Distanza dalla camera di ciò che è nitido, e apertura del diaframma in unità della scena: 0 = nitido tutto. */
  readonly focus = uniform(8);
  readonly aperture = uniform(0);
  /** 0-1: quanto sbiadiscono le pellicole sparse sul banco, quando si guarda la pressa di fianco o smontata. */
  readonly veil = uniform(0);
  /**
   * Il cerchio di confusione di questo punto, come in un obiettivo vero. Ogni pellicola se lo calcola da sola e sfuma i propri segni:
   * nella pila ciascun foglio ha la sua sfocatura, cosa che una passata finale con una profondità sola non saprebbe fare.
   */
  readonly blur = abs(positionView.z.negate().sub(this.focus)).div(this.focus).mul(this.aperture) as unknown as FloatNode;

  /** 1 dentro la forma, 0 fuori. `grain`: quanto è grande un pixel, da dire quando la distanza fa dei salti e il conto sbaglierebbe. */
  inside(d: FloatNode, grain = fwidth(d) as unknown as FloatNode): FloatNode {
    const w = max(grain.mul(0.75), this.blur);
    return smoothstep(w.negate(), w, d).oneMinus() as unknown as FloatNode;
  }

  /** Una riga larga due volte `half`: più sottile di un pixel, o fuori fuoco, si allarga e sbiadisce invece di spezzarsi. */
  line(d: FloatNode, half: number): FloatNode {
    const w = max(fwidth(d).mul(0.75), this.blur);
    const r = max(float(half), w);
    return smoothstep(r.sub(w), r.add(w), abs(d)).oneMinus().mul(float(half).div(r)) as unknown as FloatNode;
  }

  /** Righe parallele ogni `gap`. */
  comb(at: FloatNode, gap: number, half: number): FloatNode {
    return this.line(fract(at.div(gap).sub(0.5)).sub(0.5).mul(gap) as unknown as FloatNode, half);
  }

  /** Crocino di registro: cerchio e due bracci. */
  cross(p: Vec2Node, radius: number, half: number): FloatNode {
    const reach = step(max(abs(p.x), abs(p.y)), radius * 1.75);
    const arms = max(this.line(p.x as unknown as FloatNode, half), this.line(p.y as unknown as FloatNode, half)).mul(reach);
    return max(arms, this.line(length(p).sub(radius) as unknown as FloatNode, half)) as unknown as FloatNode;
  }

  /**
   * Retino: `tone` 0-1 diventa punti più o meno grandi su una griglia girata. Sono punti tondi nei chiari, scacchi a metà e buchi tondi negli scuri,
   * come quelli veri. Quando sono troppo piccoli per vederli resta il grigio che volevano dire.
   */
  halftone(p: Vec2Node, pitch: number, angle: number, tone: FloatNode): FloatNode {
    const q = turned(p, angle).div(pitch).toVar();
    const spot = cos(q.x.mul(Math.PI * 2)).add(cos(q.y.mul(Math.PI * 2))).mul(0.25).add(0.5);
    const w = max(length(fwidth(q)).mul(0.5), this.blur.div(pitch)).toVar();
    const rise = max(w.mul(1.5), 0.012);
    const dots = smoothstep(rise.negate(), rise, spot.sub(tone.oneMinus()));
    return mix(dots, tone, smoothstep(0.3, 0.75, w)).mul(step(0.012, tone)) as unknown as FloatNode;
  }

  /** Al buio la luce resta prigioniera delle lastre ed esce solo dai bordi: lì moltiplica per più di uno ciò che sta sotto. */
  rim(mask: FloatNode, hex = MINT, gain = 26): Vec3Node {
    return mix(vec3(1), col(hex).mul(gain), mask.mul(this.dark)) as unknown as Vec3Node;
  }

  /** Quanto è buio, 0-1. */
  readonly dark = this.level.oneMinus().clamp(0, 1).pow(2) as unknown as FloatNode;
  /** Abbassandosi la luce non ingrigisce: ciò che era bianco scende verso il petrolio. Va moltiplicata ai bianchi. */
  readonly dusk = ink(this.level.oneMinus().clamp(0, 1).mul(1.3) as unknown as FloatNode);
}

/** Quanto foglio sta in un pixel. */
export const grainOf = (p: Vec2Node): FloatNode => max(fwidth(p.x), fwidth(p.y)) as unknown as FloatNode;

/** Punto a caso dentro 0-1, sempre lo stesso per lo stesso numero: serve sul processore. */
export function chance(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
