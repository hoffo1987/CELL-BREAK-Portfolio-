import * as THREE from 'three/webgpu';
import {
  atan, dot, exp, float, floor, Fn, fog, fract, length, max, mix, normalize, normalWorldGeometry, positionWorld, pow, sin, smoothstep, sqrt, step,
  uniform, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { FOOT, FRONT_SPEED, FRONT_START, SCALE, WIND } from './ripresa';
import type { Trame } from './trame';

/** Cielo, foschia, sole e vento: tutto ciò che ogni superficie della scena deve sapere. Colori e formule sono quelli dell'originale. */

export const linear = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Raggio apparente del disco: 0,6 gradi nell'originale, qui un filo di più perché l'obiettivo è più largo. */
export const SUN_RADIUS = (0.95 * Math.PI) / 180;

type Rgb = readonly [r: number, g: number, b: number];
/** Le quattro ore in cui si gira: oro (sole a 5,4 gradi), il sole nella forca, crepuscolo, ultima luce. Tra l'una e l'altra si sfuma. */
const KEYS = {
  horizonWarm: [[1.9, 0.46, 0.05], [1.7, 0.29, 0.03], [0.98, 0.19, 0.045], [0.96, 0.2, 0.045]],
  lowWarm: [[0.85, 0.17, 0.07], [0.68, 0.1, 0.05], [0.4, 0.075, 0.06], [0.33, 0.062, 0.056]],
  midWarm: [[0.27, 0.07, 0.085], [0.19, 0.04, 0.07], [0.105, 0.032, 0.075], [0.062, 0.024, 0.062]],
  horizonCool: [[0.11, 0.075, 0.12], [0.08, 0.05, 0.1], [0.065, 0.045, 0.095], [0.032, 0.027, 0.062]],
  lowCool: [[0.07, 0.05, 0.095], [0.05, 0.034, 0.078], [0.043, 0.034, 0.078], [0.022, 0.021, 0.05]],
  midCool: [[0.04, 0.035, 0.066], [0.028, 0.025, 0.052], [0.025, 0.024, 0.056], [0.013, 0.014, 0.036]],
  indigo: [[0.026, 0.027, 0.05], [0.019, 0.02, 0.04], [0.015, 0.017, 0.041], [0.0075, 0.009, 0.025]],
  zenith: [[0.012, 0.013, 0.019], [0.009, 0.01, 0.015], [0.0068, 0.0085, 0.019], [0.0033, 0.0043, 0.012]],
  hazeWarm: [[0.93, 0.34, 0.115], [0.78, 0.2, 0.07], [0.36, 0.09, 0.052], [0.17, 0.04, 0.036]],
  hazeCool: [[0.084, 0.074, 0.108], [0.062, 0.053, 0.088], [0.045, 0.038, 0.078], [0.021, 0.02, 0.046]],
  hazeGlow: [[1.2, 0.3, 0.02], [1.1, 0.2, 0.015], [0.3, 0.05, 0.01], [0.1, 0.015, 0.006]],
  cloudWarm: [[0.8, 0.24, 0.1], [0.7, 0.13, 0.075], [0.44, 0.072, 0.066], [0.15, 0.027, 0.036]],
  cloudCool: [[0.05, 0.045, 0.075], [0.034, 0.03, 0.058], [0.022, 0.02, 0.043], [0.009, 0.0095, 0.022]],
  sun: [[1, 0.62, 0.24], [1, 0.42, 0.12], [0.42, 0.12, 0.05], [0.055, 0.012, 0.008]],
  disc: [[72, 60, 36], [50, 28, 9], [0, 0, 0], [0, 0, 0]],
  ambient: [[0.095, 0.115, 0.31], [0.07, 0.085, 0.23], [0.062, 0.072, 0.2], [0.01, 0.012, 0.038]],
} as const satisfies Record<string, readonly [Rgb, Rgb, Rgb, Rgb]>;
type KeyName = keyof typeof KEYS;
const NAMES = Object.keys(KEYS) as KeyName[];

export interface Gust {
  /** Secondi da quando il fronte è passato di qui: zero finché non arriva. */
  since: FloatNode;
  /** 0-1: quanto spinge. */
  force: FloatNode;
  /** Il rimbalzo dopo il passaggio. */
  recoil: FloatNode;
  /** 0-1: il filo del fronte, dove l'erba si sta coricando adesso. */
  edge: FloatNode;
}

export interface Aria {
  color: Record<KeyName, Vec3Node>;
  /** Il colore della luce del sole adesso, per le luci di Three. */
  sunColor: THREE.Color;
  time: { value: number };
  /** Secondi dalla partenza della raffica. */
  age: { value: number };
  /** 0-1: quanto tira il vento del cursore, che non passa come la raffica. */
  breeze: { value: number };
  /** Di quanti secondi il fronte anticipa chi sta controvento rispetto al punto di partenza: zero o meno. */
  upstream: { value: number };
  /** Porta un punto del mondo sul set: il set ruota con l'oggetto e a riposo si inclina con l'inquadratura. */
  toSet: { value: THREE.Matrix4 };
  /** Direzione del sole sul set. */
  sunDir: { value: THREE.Vector3 };
  /** Posizione della camera sul set. */
  eye: { value: THREE.Vector3 };
  /** 0-1: quante stelle si vedono. */
  stars: { value: number };
  /** 0-1: quanta luce passa da foglie ed erba anche fuori dal controluce. Guardando dall'alto o da sotto la chioma serve quasi tutta. */
  scatter: { value: number };
  /** Il pannello riflettente fuori campo: direzione sul set e forza. */
  bounce: { value: THREE.Vector4 };
  bounceNode: Vec4Node;
  /** La lanterna del campo base: posto sul set e forza. */
  lamp: { value: THREE.Vector4 };
  lampNode: Vec4Node;
  trame: Trame;
  /** Di quanto la mano ha piegato l'erba in un punto del set. */
  touch(at: Vec2Node): Vec2Node;
  timeNode: FloatNode;
  sunNode: Vec3Node;
  eyeNode: Vec3Node;
  /** Punto della superficie, sul set. */
  place: Vec3Node;
  sky: THREE.Node;
  /** Il cielo in una direzione del set, senza sole né nuvole: per i riflessi e la luce che arriva dall'alto. */
  dome(dir: Vec3Node): Vec3Node;
  /** Foschia della scena, per tutti i materiali. Comincia dietro l'albero, che resta una sagoma piena da ogni distanza. */
  fog: THREE.Node;
  /** La stessa foschia su un colore, quando la distanza vera non è quella della geometria. */
  haze(color: Vec3Node, metres: FloatNode): Vec3Node;
  /** La raffica in un punto del prato. */
  gustAt(at: Vec2Node): Gust;
  /** L'ora in cui si gira, 0-3: vedi `KEYS`. */
  setHour(hour: number): void;
}

export function buildAir(trame: Trame, touch: Aria['touch']): Aria {
  const values = Object.fromEntries(NAMES.map((name) => [name, uniform(new THREE.Vector3())])) as unknown as Record<KeyName, { value: THREE.Vector3 } & Vec3Node>;
  const time = uniform(0);
  const age = uniform(99);
  const upstream = uniform(0);
  const breeze = uniform(0);
  const toSet = uniform(new THREE.Matrix4());
  const sunDir = uniform(new THREE.Vector3(0, 0.1, -1));
  const eye = uniform(new THREE.Vector3(0, -0.9, 7));
  const stars = uniform(0);
  const scatter = uniform(0);
  const bounce = uniform(new THREE.Vector4(0, 0, 1, 0));
  const lamp = uniform(new THREE.Vector4(0, 0, 0, 0));
  const sunColor = new THREE.Color();

  const setHour = (hour: number): void => {
    const from = Math.min(2, Math.max(0, Math.floor(hour)));
    const k = hour - from;
    for (const name of NAMES) {
      const a = KEYS[name][from]!;
      const b = KEYS[name][from + 1]!;
      values[name].value.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
    }
    const { x, y, z } = values.sun.value;
    sunColor.setRGB(x, y, z);
  };
  setHour(0);

  const v = values as Record<KeyName, Vec3Node>;
  const sun = sunDir as unknown as Vec3Node;

  /** Oro solo nel cono attorno al sole, viola pulito altrove. */
  const hazeColor = Fn(([dir]: [Vec3Node]) => {
    const mu = max(dot(dir, sun), 0);
    return mix(v.hazeCool, v.hazeWarm, pow(mu, 12)).add(v.hazeGlow.mul(pow(mu, 48)));
  }) as unknown as (dir: Vec3Node) => Vec3Node;

  /** Lobo caldo in azimut, largo una ventina di gradi: dentro ambra, fuori ombra della terra. */
  const warmth = (dir: Vec3Node): FloatNode => {
    const flat = normalize(dir.xz.add(vec2(1e-4, 0)));
    return exp(dot(flat, normalize(sun.xz)).oneMinus().mul(-2 / (0.42 * 0.42))) as unknown as FloatNode;
  };

  const gradient = Fn(([dir]: [Vec3Node]) => {
    const warm = warmth(dir).toVar();
    const y = max(dir.y, 0).div(warm.mul(0.55).add(1)).toVar();
    const pal = mix(mix(v.horizonCool, v.horizonWarm, warm), mix(v.lowCool, v.lowWarm, warm), smoothstep(0, 0.055, y)).toVar();
    pal.assign(mix(pal, mix(v.midCool, v.midWarm, warm.mul(0.75).add(0.25)), smoothstep(0.035, 0.125, y)));
    pal.assign(mix(pal, v.indigo, smoothstep(0.1, 0.3, y)));
    pal.assign(mix(pal, v.zenith, smoothstep(0.28, 0.66, y)));
    return pal;
  }) as unknown as (dir: Vec3Node) => Vec3Node;

  const sky = Fn(() => {
    const dir = normalize((toSet as unknown as THREE.Node<'mat4'>).mul(vec4(normalWorldGeometry, 0)).xyz).toVar() as unknown as Vec3Node;
    const up = max(dir.y, 0).toVar();
    const warm = warmth(dir).toVar();
    const col = mix(hazeColor(dir), gradient(dir), smoothstep(-0.012, 0.05, dir.y)).toVar();
    const mu = max(dot(dir, sun), 0).toVar();

    // Cirri sottili, tirati dal vento e accesi da sotto vicino al sole.
    const plane = dir.xz.div(up.add(0.16)).add(vec2(time.mul(0.0035), time.mul(-0.0045))).toVar();
    const q = vec2(plane.x.mul(0.913).sub(plane.y.mul(0.408)), plane.x.mul(0.408).add(plane.y.mul(0.913)));
    const cover = trame.at(plane.mul(0.075).add(vec2(0.31, 0.12)) as unknown as Vec2Node).g.toVar();
    // Fili lunghi, rotti da un disegno tondo: da soli verso il sole parevano capelli pettinati.
    const streak = trame.at(q.mul(vec2(0.06, 0.4)) as unknown as Vec2Node).r.mul(0.6)
      .add(trame.at(q.mul(vec2(0.17, 0.85)) as unknown as Vec2Node).a.mul(0.2))
      .add(trame.at(plane.mul(0.36) as unknown as Vec2Node).b.mul(0.2));
    const density = smoothstep(0.5, 0.92, streak.mul(0.72).add(cover.mul(0.52)))
      .mul(smoothstep(0.012, 0.09, dir.y))
      .mul(smoothstep(0.6, 0.98, dir.y).oneMinus())
      .mul(0.7)
      .toVar();
    const under = pow(mu, 5).mul(smoothstep(0.04, 0.42, up).oneMinus()).toVar();
    const cloud = mix(v.cloudCool, v.cloudWarm, under).mul(under.mul(1.4).add(0.8)).add(v.sun.mul(pow(mu, 42)).mul(density.oneMinus()).mul(3));
    col.assign(mix(col, cloud, density));

    // Una quota più sotto, un gregge di altocumuli: la pancia prende la luce dal lato del sole, il dorso resta viola.
    const flock = dir.xz.div(up.add(0.085)).add(vec2(time.mul(0.006), time.mul(-0.008))).toVar();
    const lump = trame.at(flock.mul(vec2(0.115, 0.17)) as unknown as Vec2Node).toVar();
    const crumbs = trame.at(flock.mul(vec2(0.41, 0.63)) as unknown as Vec2Node).toVar();
    const body = lump.b.mul(0.5).add(crumbs.b.mul(0.2)).add(crumbs.r.mul(0.16)).add(cover.mul(0.62)).toVar();
    const herd = smoothstep(0.72, 0.98, body)
      .mul(smoothstep(0.07, 0.17, dir.y))
      .mul(smoothstep(0.5, 0.86, dir.y).oneMinus())
      .toVar();
    // Il bordo verso il sole si accende, il cuore più spesso resta in ombra.
    const sunny = trame.at(flock.sub(normalize(sun.xz).mul(-0.22)).mul(vec2(0.115, 0.17)) as unknown as Vec2Node).b;
    const lit = lump.b.sub(sunny).mul(2.1).add(0.5).clamp(0, 1).mul(herd.mul(-0.45).add(1)).toVar();
    const blush = warm.mul(0.6).add(pow(mu, 3).mul(0.6)).clamp(0, 1).toVar();
    const belly = mix(v.cloudCool.mul(1.15), mix(v.midWarm.mul(1.25), v.cloudWarm.mul(1.3), blush), blush.mul(0.75).add(0.25).mul(lit)).mul(lit.mul(0.75).add(0.62));
    col.assign(mix(col, belly.add(v.sun.mul(pow(mu, 26)).mul(herd.oneMinus()).mul(1.3)), herd.mul(0.86)));

    // Sull'orizzonte le barre di nubi lontane: quasi orizzontali, scure, con il filo acceso sopra.
    const azimuth = atan(dir.x, dir.z.negate()).div(Math.PI * 2).toVar();
    const bars = (y: FloatNode): FloatNode => {
      const far = trame.at(vec2(azimuth.mul(2).add(time.mul(0.0003)), y.mul(2.6)) as unknown as Vec2Node);
      return far.g.mul(0.72).add(trame.at(vec2(azimuth.mul(7), y.mul(7.5)) as unknown as Vec2Node).r.mul(0.28)) as unknown as FloatNode;
    };
    const bar = bars(dir.y as unknown as FloatNode).toVar();
    const bank = smoothstep(0.52, 0.7, bar)
      .mul(smoothstep(0.004, 0.025, dir.y))
      .mul(smoothstep(0.07, 0.17, dir.y).oneMinus())
      .toVar();
    const crest = smoothstep(0.0, 0.05, bar.sub(bars(dir.y.add(0.007) as unknown as FloatNode)));
    const glow = mix(v.cloudWarm, v.horizonWarm, warm).mul(crest).mul(warm.mul(0.9).add(0.12));
    const barColor = mix(v.cloudCool.mul(1.2), v.lowWarm.mul(0.5).add(v.cloudCool), warm).add(glow);
    col.assign(mix(col, barColor, bank.mul(0.74)));

    // Il disco: cuore quasi bianco, bordo più rosso verso il crepuscolo, un alone stretto.
    const angle = sqrt(max(mu.oneMinus().mul(2), 0));
    const rr = angle.div(SUN_RADIUS);
    const limb = exp(rr.mul(rr).mul(-0.9));
    const disc = smoothstep(0.9, 1, rr).oneMinus();
    const aureole = exp(angle.mul(-34)).mul(2.6).add(exp(angle.mul(-9)).mul(0.42));
    const veiled = density.mul(0.6).add(bank.mul(0.7)).min(1).oneMinus();
    col.addAssign(v.disc.mul(disc.mul(limb)).add(v.sun.mul(vec3(1, 0.8, 0.5)).mul(aureole)).mul(veiled));

    // Le prime stelle, quando il sole è sotto da un pezzo: una griglia sulla volta, un punto per casella.
    const dome = dir.xz.div(up.add(1)).mul(46).toVar();
    const cell = floor(dome);
    const luck = fract(sin(dot(cell, vec2(12.9898, 78.233))).mul(43758.547)).toVar();
    const spot = vec2(fract(luck.mul(57.31)), fract(luck.mul(91.17))).mul(0.6).add(0.2);
    const twinkle = sin(time.mul(luck.mul(2).add(1.2)).add(luck.mul(80))).mul(0.22).add(0.78);
    const point = smoothstep(0, 0.075, length(fract(dome).sub(spot))).oneMinus();
    const bright = fract(luck.mul(311.7)).pow(6).mul(1.9).add(0.1);
    const starry = point.mul(step(0.62, luck)).mul(bright).mul(twinkle).mul(smoothstep(0.1, 0.42, dir.y)).mul(herd.add(density).min(1).oneMinus());
    col.addAssign(vec3(0.78, 0.86, 1).mul(starry).mul(stars as unknown as FloatNode).mul(0.55));
    return vec4(col, 1);
  });

  const place = (toSet as unknown as THREE.Node<'mat4'>).mul(vec4(positionWorld, 1)).xyz as unknown as Vec3Node;

  const ray = place.sub(eye as unknown as Vec3Node);
  const veil = hazeColor(normalize(ray) as unknown as Vec3Node).mul(0.62);
  // Verso il sole il pulviscolo si accende: lì la foschia si vede prima, e le colline affondano nell'oro.
  const toward = pow(max(dot(normalize(ray), sun), 0), 14);
  // La foschia comincia dopo l'albero: fin lì l'aria è pulita.
  const beyond = max(length(ray).sub(length((eye as unknown as Vec3Node).sub(vec3(FOOT.x, FOOT.y, FOOT.z)))), 0);
  const thickness = (metres: FloatNode): FloatNode => exp(metres.div(mix(-760, -190, toward))).oneMinus().mul(0.96) as unknown as FloatNode;

  return {
    color: v,
    sunColor,
    time,
    age,
    breeze,
    upstream,
    toSet,
    sunDir,
    eye,
    stars,
    scatter,
    bounce,
    bounceNode: bounce as unknown as Vec4Node,
    lamp,
    lampNode: lamp as unknown as Vec4Node,
    trame,
    touch,
    timeNode: time as unknown as FloatNode,
    sunNode: sun,
    eyeNode: eye as unknown as Vec3Node,
    place,
    sky: sky(),
    dome: gradient,
    fog: fog(veil, thickness(beyond.div(SCALE) as unknown as FloatNode)) as unknown as THREE.Node,
    haze: (color, metres) => mix(color, veil, thickness(metres)) as unknown as Vec3Node,
    gustAt(at) {
      const delay = max(dot(at, vec2(WIND.x, WIND.y)).sub(FRONT_START).div(FRONT_SPEED), upstream);
      const since = max(age.sub(delay), 0);
      const front = smoothstep(0, 0.35, since).mul(exp(max(since.sub(1.1), 0).mul(-1.15)));
      // Il vento che non passa tira a onde larghe, che corrono sul prato dalla stessa parte.
      const waves = sin(time.mul(2.4).sub(dot(at, vec2(WIND.x, WIND.y)).mul(2.7)).add(sin(dot(at, vec2(-WIND.y, WIND.x)).mul(1.9).add(time.mul(0.7))).mul(0.9)));
      const force = front.add((breeze as unknown as FloatNode).mul(waves.mul(0.38).add(0.52)));
      // Passata la raffica l'erba torna indietro oltre il punto di riposo, e si ferma in un paio di oscillazioni.
      const back = max(since.sub(1.9), 0);
      const recoil = back.mul(4.6).sin().mul(exp(back.mul(-1.05))).mul(0.42).mul(smoothstep(0, 0.3, back));
      const edge = smoothstep(0, 0.1, since).mul(smoothstep(0.16, 0.5, since).oneMinus());
      return { since, force, recoil, edge } as unknown as Gust;
    },
    setHour,
  };
}

/** Quanto una superficie sottile lascia passare il sole verso la camera: tutto in controluce, il resto secondo l'inquadratura. */
export function glowThrough(air: Aria, tightness: number): FloatNode {
  const ray = normalize(air.place.sub(air.eyeNode));
  return max(pow(max(dot(ray, air.sunNode), 0), float(tightness)), air.scatter as unknown as FloatNode) as unknown as FloatNode;
}

/** La lanterna: una luce sola, piccola e calda. Non fa ombra, ma cade in fretta con la distanza. */
export function lampLight(air: Aria, normal: Vec3Node): Vec3Node {
  const to = air.lampNode.xyz.sub(air.place).toVar();
  const wrap = dot(normal, normalize(to)).mul(0.75).add(0.25).max(0);
  return vec3(1, 0.4, 0.1).mul(wrap).mul(air.lampNode.w).div(dot(to, to).mul(6).add(0.07)) as unknown as Vec3Node;
}
