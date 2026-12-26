import * as THREE from 'three/webgpu';
import {
  abs, acos, atan, clamp, dot, float, floor, fog, fract, hash, length, max, mix, normalize, positionWorld, pow, screenUV, sin, smoothstep, step, uniform, vec2,
  vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { SEA } from './cumulus';
import { SEASON_TINT, SKIES } from './colors';

/**
 * Il cielo delle quattro ore. Si calcola dalla direzione dello sguardo e non dallo schermo, quindi regge anche guardando in su
 * o con l'orizzonte storto. Sole e luna sono quadrati, le stelle anche.
 */

/** Da dove arriva la luce a ogni ora, in coordinate dell'isola: di lato all'alba e al tramonto, dall'alto di giorno. */
const LIGHT_FROM: readonly (readonly [number, number, number])[] = [
  [2.6, 1.25, 1.5],
  [-1.5, 3, 2],
  [-2.8, 1.05, 1.1],
  [-1.7, 2.7, 1.3],
];
const BLOOM = [0.24, 0.05, 0.36, 0.5] as const;
/** Luce sulle cose che volano, che non passano dalle luci vere. */
const AIR = [0.95, 1, 0.85, 0.34] as const;
/** Quanto si vedono i raggi: di giorno il cielo è chiaro dappertutto, e pieni coprirebbero le cose di bianco. */
const RAYS = [0.85, 0.32, 1, 1] as const;

/** Che luce vuole il posto in cui sta la camera. */
interface StageLight {
  /** Verso l'astro (per esempio il sole dentro al torii), e quanto conta. */
  light: THREE.Vector3;
  weight: number;
  /** Di quanto la luce sta più in alto dell'astro che si vede: un sole sull'orizzonte non toccherebbe il prato. */
  lift: number;
  /** Quanta luce rimandano le nuvole, e quanto è più forte la luna dove non ci sono lanterne. */
  fill: number;
  moon: number;
}

export function createSky(time: FloatNode) {
  const u = {
    top: uniform(new THREE.Color()),
    horizon: uniform(new THREE.Color()),
    fog: uniform(new THREE.Color()),
    sun: uniform(new THREE.Color()),
    cloud: uniform(new THREE.Color()),
    above: uniform(new THREE.Color()),
    cloudGlow: uniform(0),
    exposure: uniform(1.1),
    stars: uniform(0),
    winter: uniform(0),
    air: uniform(1),
    bloom: uniform(0),
    rays: uniform(0),
    /** Potenza della luce diretta. */
    power: uniform(3),
    /** Verso la luce che tocca le cose, in coordinate dell'isola. */
    key: uniform(new THREE.Vector3(0, 1, 0)),
    /** Verso il sole o la luna, in coordinate mondo, con i due lati del suo quadrato. */
    star: uniform(new THREE.Vector3(0, 1, 0)),
    starX: uniform(new THREE.Vector3(1, 0, 0)),
    starY: uniform(new THREE.Vector3(0, 0, 1)),
    /** Quanto è grande (0 = non c'è) e se è la luna. */
    disc: uniform(0),
    moon: uniform(0),
    /** Di quanto l'orizzonte sta sotto a quello vero. */
    dip: uniform(0),
    /** Gli assi della camera, allungati fino al bordo dello schermo. */
    ahead: uniform(new THREE.Vector3(0, 0, -1)),
    right: uniform(new THREE.Vector3(1, 0, 0)),
    up: uniform(new THREE.Vector3(0, 1, 0)),
  };

  const ray = normalize(u.ahead.add(u.right.mul(screenUV.x.mul(2).sub(1))).add(u.up.mul(float(1).sub(screenUV.y.mul(2))))) as unknown as Vec3Node;
  /** Il colore dell'aria in una direzione: lo usano lo sfondo, la foschia e i riflessi. */
  const airAt = (to: Vec3Node): Vec3Node => {
    // Dall'alto il mare di nuvole finisce sotto la linea dell'orizzonte vero: il cielo comincia da lì.
    const above = to.y.add(u.dip);
    const high = clamp(above.div(float(0.52).sub(u.dip.mul(1.25))), 0, 1);
    const dome = mix(u.horizon, u.top, high.mul(float(2).sub(high)));
    const hazy = mix(dome, u.fog, smoothstep(0.07, -0.05, above));
    const near = max(dot(to, u.star), 0);
    return hazy.add(u.sun.mul(pow(near, 7).mul(0.13).add(pow(near, 60).mul(0.2)))) as unknown as Vec3Node;
  };

  // ---- stelle quadrate, in file che si accorciano verso l'alto
  const height = acos(clamp(ray.y, -1, 1));
  const row = floor(height.mul(46));
  const across = max(floor(sin(row.add(0.5).div(46)).mul(289)), 1);
  const turn = atan(ray.x, ray.z).div(Math.PI * 2).add(0.5).mul(across);
  const spark = hash(floor(turn).add(row.mul(977)).add(4000));
  const speck = max(abs(fract(turn).sub(0.5)), abs(fract(height.mul(46)).sub(0.5)));
  const twinkle = sin(time.mul(1.3).add(spark.mul(900))).mul(0.25).add(0.75);
  const stars = step(0.955, spark).mul(step(speck, spark.sub(0.955).mul(3.4).add(0.07))).mul(twinkle).mul(smoothstep(0.02, 0.24, ray.y.add(u.dip))).mul(u.stars);

  // ---- il sole e la luna: un quadrato di dieci cubi con gli angoli smussati
  const face = vec2(dot(ray, u.starX), dot(ray, u.starY)).div(max(dot(ray, u.star), 0.0001)).div(max(u.disc, 0.0001)) as unknown as Vec2Node;
  const pixel = floor(face.mul(5)).add(0.5);
  const isDisc = step(max(abs(pixel.x), abs(pixel.y)), 5).mul(step(abs(pixel.x).add(abs(pixel.y)), 8.6)).mul(step(0.2, dot(ray, u.star))).mul(step(0.0001, u.disc));
  const crater = step(0.76, hash(pixel.x.add(5).add(pixel.y.add(5).mul(13)).add(77)));
  const sunFace = mix(vec3(1, 0.9, 0.62), vec3(1, 0.97, 0.86), step(length(pixel), 3.4)).mul(u.sun).mul(2.6);
  const moonFace = mix(vec3(0.82, 0.87, 1), vec3(0.56, 0.62, 0.82), crater).mul(1.25);

  const background = vec4(mix(airAt(ray).add(stars.mul(0.85)), mix(sunFace, moonFace, u.moon), isDisc), 1);

  /** Le cose lontane si perdono nell'aria: la distanza si conta dall'isola, così vale anche in verticale. */
  const mist = fog(airAt(ray), smoothstep(SEA.radius * 0.36, SEA.radius * 0.96, length(positionWorld.xz)) as unknown as FloatNode);

  // ---------------------------------------------------------------- luci vere
  const sun = new THREE.DirectionalLight('#ffffff', 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.011;
  sun.shadow.radius = 2;
  // L'isola gira insieme alla luce: l'ombra si ridisegna solo quando qualcosa si muove davvero.
  sun.shadow.autoUpdate = false;
  const dome = new THREE.HemisphereLight('#ffffff', '#ffffff', 1.2);

  // ---------------------------------------------------------------- dove si sta andando
  const goal = {
    top: new THREE.Color(),
    horizon: new THREE.Color(),
    fog: new THREE.Color(),
    sun: new THREE.Color(),
    cloud: new THREE.Color(),
    above: new THREE.Color(),
    below: new THREE.Color(),
    light: new THREE.Vector3(),
  };
  const keys = ['top', 'horizon', 'fog', 'sun', 'cloud', 'above'] as const;
  const tint = new THREE.Color();
  const light = new THREE.Vector3(...LIGHT_FROM[1]!);
  /** Verso l'astro che si vede, sempre in coordinate dell'isola. */
  const star = new THREE.Vector3(0, 1, 0);
  let hour = 1;
  const towards = (node: { value: number }, value: number, k: number): void => {
    node.value += (value - node.value) * k;
  };

  return {
    u,
    ray,
    airAt,
    background: background as unknown as Vec4Node,
    mist,
    sun,
    dome,
    star,

    /** Sceglie ora e stagione: `approach` ci porta. */
    aim(nextHour: number, season: number): void {
      hour = nextHour;
      const target = SKIES[hour]!;
      for (const key of keys) goal[key].set(target[key]);
      goal.below.set(target.below);
      // Di notte una tinta chiara schiarirebbe il cielo: pesa solo per quanto è chiaro.
      tint.set(SEASON_TINT[season]!.tint).multiplyScalar(hour === 3 ? 0.12 : 1);
      goal.horizon.lerp(tint, SEASON_TINT[season]!.amount);
      goal.fog.lerp(tint, SEASON_TINT[season]!.amount * 1.2);
      goal.light.set(...LIGHT_FROM[hour]!).normalize();
    },

    /** Porta luci e colori verso l'ora scelta e verso quello che chiede l'inquadratura; `k` = 1 ci arriva subito. */
    approach(k: number, stage: StageLight, season: number): void {
      const target = SKIES[hour]!;
      for (const key of keys) u[key].value.lerp(goal[key], k);
      towards(u.cloudGlow, target.cloudGlow, k);
      towards(u.exposure, target.exposure, k);
      towards(u.stars, target.stars, k);
      towards(u.winter, season === 3 ? 1 : 0, k);
      towards(u.air, AIR[hour]!, k);
      towards(u.bloom, BLOOM[hour]!, k);
      towards(u.rays, RAYS[hour]!, k);
      towards(u.power, target.sunPower * (hour === 3 ? stage.moon : 1), k);
      // Il sole tramonta prima che sorga la luna: a metà strada il disco è chiuso.
      u.moon.value = hour === 3 ? Math.min(1, u.moon.value + (k === 1 ? 1 : 0.02)) : Math.max(0, u.moon.value - (k === 1 ? 1 : 0.02));
      sun.color.lerp(goal.sun, k);
      sun.intensity = u.power.value;
      light.lerp(goal.light, k).normalize();
      star.copy(light).lerp(stage.light, stage.weight).normalize();
      u.key.value.copy(star).setY(star.y + stage.lift).normalize();
      sun.position.copy(u.key.value).multiplyScalar(6);
      dome.color.lerp(goal.above, k);
      dome.groundColor.lerp(goal.below, k);
      dome.intensity += (target.fill * stage.fill - dome.intensity) * k;
    },

    /** Gli assi della camera e il quadrato dell'astro, per lo sfondo. `turn` è di quanto è girata l'isola. */
    look(camera: THREE.PerspectiveCamera, turn: number, size: number): void {
      const tan = Math.tan((camera.fov * Math.PI) / 360);
      const right = u.right.value;
      const up = u.up.value;
      const ahead = u.ahead.value;
      camera.matrixWorld.extractBasis(right, up, ahead);
      right.multiplyScalar(tan * camera.aspect);
      up.multiplyScalar(tan);
      ahead.negate();
      const { x, y, z } = camera.position;
      // Verso dove si guarda, il mare arriva fin qui.
      const reach = SEA.radius * 0.86 - (x * ahead.x + z * ahead.z) / Math.max(0.2, Math.hypot(ahead.x, ahead.z));
      u.dip.value = Math.sin(Math.atan2(Math.max(0, y - SEA.y), Math.max(4, reach)));
      u.star.value.copy(star).applyAxisAngle(THREE.Object3D.DEFAULT_UP, turn);
      u.starX.value.set(u.star.value.z, 0, -u.star.value.x).normalize();
      u.starY.value.crossVectors(u.star.value, u.starX.value);
      // Mentre il sole cede il posto alla luna il disco si stringe e si riapre.
      u.disc.value = size * Math.abs(1 - 2 * u.moon.value);
    },
  };
}

export type Sky = ReturnType<typeof createSky>;
