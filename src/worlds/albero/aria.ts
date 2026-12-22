import * as THREE from 'three/webgpu';
import { dot, exp, float, Fn, fog, length, max, mix, mx_fractal_noise_float, normalize, normalWorldGeometry, positionWorld, pow, smoothstep, sqrt, uniform, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { FOOT, FRONT_SPEED, FRONT_START, SCALE, WIND } from './ripresa';

/** Cielo, foschia, sole e vento: tutto ciò che ogni superficie della scena deve sapere. Colori e formule sono quelli dell'originale. */

export const linear = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Raggio apparente del disco: 0,6 gradi nell'originale, qui un filo di più perché l'obiettivo è più largo. */
const SUN_RADIUS = (0.95 * Math.PI) / 180;

/** Ogni colore va dall'ora d'oro (sole a 5,4 gradi) al crepuscolo (2,6 gradi). */
const KEYS = {
  horizonWarm: [[1.9, 0.46, 0.05], [1.7, 0.29, 0.03]],
  lowWarm: [[0.85, 0.17, 0.07], [0.68, 0.1, 0.05]],
  midWarm: [[0.27, 0.07, 0.085], [0.19, 0.04, 0.07]],
  horizonCool: [[0.11, 0.075, 0.12], [0.08, 0.05, 0.1]],
  lowCool: [[0.07, 0.05, 0.095], [0.05, 0.034, 0.078]],
  midCool: [[0.04, 0.035, 0.066], [0.028, 0.025, 0.052]],
  indigo: [[0.026, 0.027, 0.05], [0.019, 0.02, 0.04]],
  zenith: [[0.012, 0.013, 0.019], [0.009, 0.01, 0.015]],
  hazeWarm: [[0.93, 0.34, 0.115], [0.78, 0.2, 0.07]],
  hazeCool: [[0.084, 0.074, 0.108], [0.062, 0.053, 0.088]],
  hazeGlow: [[1.2, 0.3, 0.02], [1.1, 0.2, 0.015]],
  cloudWarm: [[0.8, 0.24, 0.1], [0.7, 0.13, 0.075]],
  cloudCool: [[0.05, 0.045, 0.075], [0.034, 0.03, 0.058]],
  sun: [[1, 0.62, 0.24], [1, 0.42, 0.12]],
  disc: [[72, 60, 36], [50, 28, 9]],
  ambient: [[0.095, 0.115, 0.31], [0.07, 0.085, 0.23]],
} as const;
type KeyName = keyof typeof KEYS;
const NAMES = Object.keys(KEYS) as KeyName[];

export interface Aria {
  color: Record<KeyName, Vec3Node>;
  /** Il colore della luce del sole adesso, per le luci di Three. */
  sunColor: THREE.Color;
  time: { value: number };
  /** Secondi dalla partenza della raffica. */
  age: { value: number };
  /** Porta un punto del mondo sul set: il set ruota con l'oggetto e si inclina con l'inquadratura. */
  toSet: { value: THREE.Matrix4 };
  /** Direzione del sole vista dalla camera, sul set. */
  sunDir: { value: THREE.Vector3 };
  /** Posizione della camera sul set. */
  eye: { value: THREE.Vector3 };
  timeNode: FloatNode;
  sunNode: Vec3Node;
  eyeNode: Vec3Node;
  /** Punto della superficie, sul set. */
  place: Vec3Node;
  sky: THREE.Node;
  /** Foschia della scena, per tutti i materiali. Comincia dietro l'albero, che resta una sagoma piena da ogni distanza. */
  fog: THREE.Node;
  /** La stessa foschia su un colore, quando la distanza vera non è quella della geometria. */
  haze(color: Vec3Node, metres: FloatNode): Vec3Node;
  /** 0-1: forza della raffica in un punto del prato, con il rimbalzo dopo il passaggio. */
  gustAt(at: Vec2Node): { force: FloatNode; recoil: FloatNode };
  setDusk(k: number): void;
}

export function buildAir(): Aria {
  const values = Object.fromEntries(NAMES.map((name) => [name, uniform(new THREE.Vector3())])) as unknown as Record<KeyName, { value: THREE.Vector3 } & Vec3Node>;
  const time = uniform(0);
  const age = uniform(99);
  const toSet = uniform(new THREE.Matrix4());
  const sunDir = uniform(new THREE.Vector3(0, 0.1, -1));
  const eye = uniform(new THREE.Vector3(0, -0.9, 7));
  const sunColor = new THREE.Color();

  const setDusk = (k: number): void => {
    for (const name of NAMES) {
      const [gold, dusk] = KEYS[name];
      values[name].value.set(gold[0] + (dusk[0] - gold[0]) * k, gold[1] + (dusk[1] - gold[1]) * k, gold[2] + (dusk[2] - gold[2]) * k);
    }
    const { x, y, z } = values.sun.value;
    sunColor.setRGB(x, y, z);
  };
  setDusk(0);

  const v = values as Record<KeyName, Vec3Node>;
  const sun = sunDir as unknown as Vec3Node;

  /** Oro solo nel cono attorno al sole, viola pulito altrove. */
  const hazeColor = Fn(([dir]: [Vec3Node]) => {
    const mu = max(dot(dir, sun), 0);
    return mix(v.hazeCool, v.hazeWarm, pow(mu, 12)).add(v.hazeGlow.mul(pow(mu, 48)));
  });

  const sky = Fn(() => {
    const dir = normalize((toSet as unknown as THREE.Node<'mat4'>).mul(vec4(normalWorldGeometry, 0)).xyz).toVar();
    const up = max(dir.y, 0);
    const flat = normalize(dir.xz.add(vec2(1e-4, 0)));
    const toward = normalize(sun.xz);
    // Lobo caldo in azimut, largo una ventina di gradi: dentro ambra, fuori ombra della terra.
    const warm = exp(dot(flat, toward).oneMinus().mul(-2 / (0.42 * 0.42))).toVar();
    const y = up.div(warm.mul(0.55).add(1));
    const pal = mix(mix(v.horizonCool, v.horizonWarm, warm), mix(v.lowCool, v.lowWarm, warm), smoothstep(0, 0.055, y)).toVar();
    pal.assign(mix(pal, mix(v.midCool, v.midWarm, warm.mul(0.75).add(0.25)), smoothstep(0.035, 0.125, y)));
    pal.assign(mix(pal, v.indigo, smoothstep(0.1, 0.3, y)));
    pal.assign(mix(pal, v.zenith, smoothstep(0.28, 0.66, y)));
    const col = mix((hazeColor as unknown as (d: Vec3Node) => Vec3Node)(dir as unknown as Vec3Node), pal, smoothstep(-0.012, 0.05, dir.y)).toVar();

    // Cirri sottili, tirati dal vento e accesi da sotto vicino al sole.
    const plane = dir.xz.div(up.add(0.16)).add(vec2(time.mul(0.0035), time.mul(-0.0045)));
    const q = vec2(plane.x.mul(0.913).sub(plane.y.mul(0.408)), plane.x.mul(0.408).add(plane.y.mul(0.913)));
    const streak = mx_fractal_noise_float(vec3(q.x.mul(0.33), q.y.mul(2.3), time.mul(0.004)), 4, 2.1, 0.55);
    const cover = mx_fractal_noise_float(vec3(plane.mul(0.42).add(vec2(3.7, 9.1)), 0), 2, 2, 0.5);
    const mu = max(dot(dir, sun), 0).toVar();
    const density = smoothstep(0.2, 0.78, streak.mul(0.62).add(cover.mul(0.55)).add(0.14))
      .mul(smoothstep(0.012, 0.09, dir.y))
      .mul(smoothstep(0.5, 0.95, dir.y).oneMinus())
      .mul(0.62)
      .toVar();
    const under = pow(mu, 5).mul(smoothstep(0.04, 0.42, up).oneMinus());
    const cloud = mix(v.cloudCool, v.cloudWarm, under).mul(under.mul(1.4).add(0.8)).add(v.sun.mul(pow(mu, 42)).mul(density.oneMinus()).mul(3));
    col.assign(mix(col, cloud, density));

    // Il disco: cuore quasi bianco, bordo più rosso verso il crepuscolo, un alone stretto.
    const angle = sqrt(max(mu.oneMinus().mul(2), 0));
    const rr = angle.div(SUN_RADIUS);
    const limb = exp(rr.mul(rr).mul(-0.9));
    const disc = smoothstep(0.9, 1, rr).oneMinus();
    const aureole = exp(angle.mul(-34)).mul(2.6).add(exp(angle.mul(-9)).mul(0.42));
    col.addAssign(v.disc.mul(disc.mul(limb)).add(v.sun.mul(vec3(1, 0.8, 0.5)).mul(aureole)).mul(density.mul(0.6).oneMinus()));
    return vec4(col, 1);
  });

  const place = (toSet as unknown as THREE.Node<'mat4'>).mul(vec4(positionWorld, 1)).xyz as unknown as Vec3Node;

  const ray = place.sub(eye as unknown as Vec3Node);
  const veil = (hazeColor as unknown as (d: Vec3Node) => Vec3Node)(normalize(ray) as unknown as Vec3Node).mul(0.62);
  // Verso il sole il pulviscolo si accende: lì la foschia si vede prima, e le colline affondano nell'oro.
  const toward = pow(max(dot(normalize(ray), sun), 0), 14);
  const thickness = (metres: FloatNode): FloatNode => exp(metres.div(mix(-760, -190, toward))).oneMinus().mul(0.96) as unknown as FloatNode;

  return {
    color: v,
    sunColor,
    time,
    age,
    toSet,
    sunDir,
    eye,
    timeNode: time as unknown as FloatNode,
    sunNode: sun,
    eyeNode: eye as unknown as Vec3Node,
    place,
    sky: sky(),
    fog: fog(veil, thickness(max(length(ray).sub(length((eye as unknown as Vec3Node).sub(vec3(FOOT.x, FOOT.y, FOOT.z)))), 0).div(SCALE) as unknown as FloatNode)) as unknown as THREE.Node,
    haze: (color, metres) => mix(color, veil, thickness(metres)) as unknown as Vec3Node,
    gustAt(at) {
      const delay = max(dot(at, vec2(WIND.x, WIND.y)).sub(FRONT_START).div(FRONT_SPEED), 0);
      const since = max(age.sub(delay), 0);
      const force = smoothstep(0, 0.35, since).mul(exp(max(since.sub(1.1), 0).mul(-1.15)));
      // Passata la raffica l'erba torna indietro oltre il punto di riposo, e si ferma in un paio di oscillazioni.
      const back = max(since.sub(1.9), 0);
      const recoil = back.mul(4.6).sin().mul(exp(back.mul(-1.05))).mul(0.42).mul(smoothstep(0, 0.3, back));
      return { force: force as unknown as FloatNode, recoil: recoil as unknown as FloatNode };
    },
    setDusk,
  };
}

/** Quanto una superficie sottile controluce lascia passare il sole verso la camera. */
export function glowThrough(air: Aria, tightness: number): FloatNode {
  const ray = normalize(air.place.sub(air.eyeNode));
  return pow(max(dot(ray, air.sunNode), 0), float(tightness)) as unknown as FloatNode;
}

