import * as THREE from 'three/webgpu';
import { abs, dot, float, floor, fract, length, max, min, mix, normalWorld, positionWorld, select, smoothstep, step, uniform, uniformArray, vec3 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { v3 } from './pixel';
import { ARCH, BRIDGE, CANDLE, FLAMES, FLOOR, RAIL, REAR } from './ponte';

/**
 * Tutta la luce del mondo, in un posto solo: la luna, il tramonto radente che entra da nord fra i balaustri e sotto le arcate,
 * le lanterne, l'anello che parte dalla campana. Ogni voce è un numero 0-1: il colore lo sceglie la rampa.
 */

/** Verso il sole già basso, un po' a ponente: le ombre dei balaustri attraversano le assi di sbieco. */
const SUNSET = new THREE.Vector3(-0.32, 0.26, -1);
/** Di quanto si sale e ci si sposta andando verso il sole di un metro. */
const CLIMB = 0.26;
const SLIP = -0.32;
/** La luna che sorge alle spalle: da dove ci si volta sta esattamente dietro l'ultima campana. */
export const MOONRISE = new THREE.Vector3(1, 0.15, 0.055).normalize();
/** La sua luce arriva un po' più dall'alto di dove la si vede: se no le assi resterebbero nere. */
const MOONRISE_LIGHT = new THREE.Vector3(1, 0.32, 0.1).normalize();
const MOON_HIGH = new THREE.Vector3(-0.42, 0.72, 0.55).normalize();

export class Light {
  /** 0 = notte fonda, 0.5 = l'ultimo tramonto, 1 = il cielo della schermata del titolo. */
  readonly day = uniform(0.5);
  /** xyz = la fiamma, w = quanto è accesa. */
  readonly flames = FLAMES.map((at) => new THREE.Vector4(...at, 0));
  readonly lantern = uniform(new THREE.Vector3(-1.45, -1.25, 0.4));
  readonly lanternLight = uniform(1);
  /** Il lampo d'oro del rintocco. */
  readonly flash = uniform(0);
  readonly moonFrom = uniform(MOON_HIGH.clone());
  /** 0 = la luna alta di sempre, 1 = quella che sorge a levante. */
  readonly moonrise = uniform(0);
  /** Raggio dell'anello di luce e quanto se ne vede ancora. */
  readonly wave = uniform(0);
  readonly waveLight = uniform(0);

  private readonly lit = uniformArray(this.flames, 'vec4');

  setMoonrise(value: number): void {
    this.moonrise.value = value;
    this.moonFrom.value.lerpVectors(MOON_HIGH, MOONRISE_LIGHT, value).normalize();
  }

  /** Quanto è accesa una fiamma, dal suo numero. */
  flame(index: FloatNode): FloatNode {
    return (this.lit.element(floor(index.add(0.5)).toInt()) as unknown as THREE.Node<'vec4'>).w as unknown as FloatNode;
  }

  moon(normal = normalWorld as unknown as Vec3Node): FloatNode {
    return max(dot(normal, this.moonFrom), 0) as unknown as FloatNode;
  }

  sky(normal = normalWorld as unknown as Vec3Node): FloatNode {
    return normal.y.mul(0.5).add(0.5) as unknown as FloatNode;
  }

  /** Quanto sole è rimasto: di notte niente, all'ultimo tramonto un filo, all'alba tutto. */
  get sun(): FloatNode {
    return smoothstep(0.18, 1, this.day) as unknown as FloatNode;
  }

  /** Il tramonto sulle superfici. In piano è radente: conta poco l'angolo e molto dove passa. */
  dusk(normal = normalWorld as unknown as Vec3Node): FloatNode {
    const P = positionWorld;
    const facing = max(dot(normal, v3(...SUNSET.clone().normalize().toArray())), max(normal.y, 0).mul(0.6));
    const isUnder = step(P.y, FLOOR + ARCH.top - 0.02);
    const isDeck = step(FLOOR - 0.12, P.y).mul(step(P.y, FLOOR + 1.4));
    const isBridge = step(P.z, BRIDGE.z + BRIDGE.side + 0.6);
    const reach = mix(mix(float(1), mix(throughRail(REAR), throughRail(BRIDGE.z + RAIL - 0.25), isBridge), isDeck), this.beams(), isUnder);
    return facing.mul(reach).mul(this.sun) as unknown as FloatNode;
  }

  /** 1 dove il sole passa sotto il ponte, da un'arcata all'altra: è ciò che disegna i raggi sul mare. */
  beams(): FloatNode {
    return throughArches(BRIDGE.z - BRIDGE.side).mul(throughArches(BRIDGE.z + BRIDGE.side)) as unknown as FloatNode;
  }

  warm(normal = normalWorld as unknown as Vec3Node, wrap = 0.2): FloatNode {
    const terms = this.flames.map((_, i) => {
      const flame = this.lit.element(i) as unknown as THREE.Node<'vec4'>;
      return glowFrom(flame.xyz as unknown as Vec3Node, flame.w as unknown as FloatNode, normal, i === CANDLE ? 2.4 : 0.17, wrap);
    });
    terms.push(glowFrom(this.lantern as unknown as Vec3Node, this.lanternLight.mul(0.75) as unknown as FloatNode, normal, 0.9, wrap));
    terms.push(glowFrom(v3(0, 0.1, 0.9), this.flash as unknown as FloatNode, normal, 0.2, wrap));
    return terms.reduce((a, b) => a.add(b) as unknown as FloatNode);
  }

  /** L'onda del rintocco: un anello che si allarga sul mondo. */
  ring(at: Vec2Node, width: number): FloatNode {
    return smoothstep(width, 0, abs(length(at).sub(this.wave))).mul(this.waveLight) as unknown as FloatNode;
  }
}

/** Una fiamma: si spegne in fretta con la distanza e gira un poco attorno alle superfici. */
function glowFrom(at: Vec3Node, power: FloatNode, normal: Vec3Node, falloff: number, wrap: number): FloatNode {
  const to = at.sub(positionWorld);
  const square = dot(to, to);
  const facing = max(dot(normal, to).div(square.sqrt()), 0).mul(1 - wrap).add(wrap);
  return facing.mul(power).div(square.mul(falloff).add(1)) as unknown as FloatNode;
}

/** Fra i balaustri: 1 dove il sole arriva, 0 nell'ombra di una cimasa o di una colonnina. */
function throughRail(rail: number): FloatNode {
  const P = positionWorld;
  const run = max(P.z.sub(rail), 0);
  const height = P.y.sub(FLOOR).add(run.mul(CLIMB));
  const across = abs(fract(P.x.add(run.mul(SLIP)).mul(2)).sub(0.5)).mul(0.5);
  const column = step(select(height.lessThan(0.55), float(0.15), float(0.085)), across);
  const course = step(0.2, height).mul(max(step(height, 1.0), step(1.25, height)));
  return max(course.mul(column), step(1.25, height)) as unknown as FloatNode;
}

/** Attraverso un muro di arcate: dove manca il ponte si passa, sotto la torre e la piazzola no. */
function throughArches(wall: number): FloatNode {
  const P = positionWorld;
  const run = max(P.z.sub(wall), 0);
  const height = P.y.sub(FLOOR).add(run.mul(CLIMB));
  const along = P.x.sub(BRIDGE.x).add(run.mul(SLIP));
  const off = abs(fract(along.div(6).add(0.5)).sub(0.5)).mul(6);
  const bend = length(vec3(off.div(ARCH.half), max(height.sub(ARCH.spring), 0).div(ARCH.crown - ARCH.spring), 0));
  const isOpen = step(bend, 1).mul(step(off, ARCH.half)).mul(step(2.9, abs(along))).mul(step(along, 23.4));
  const isPast = max(max(step(along, -23.9), step(29.6, along)), max(step(1.3, height), step(P.z, wall)));
  return min(isOpen.add(isPast), 1) as unknown as FloatNode;
}
