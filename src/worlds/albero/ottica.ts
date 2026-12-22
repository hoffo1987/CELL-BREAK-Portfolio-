import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type * as THREE from 'three/webgpu';
import { clamp, cos, dot, exp, float, floor, Fn, fract, length, log2, luminance, mat3, max, min, mix, pow, rtt, screenCoordinate, screenSize, select, sin, smoothstep, step, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers, WorldWipe } from '../../engine/worlds/types';

/** L'ottica della ripresa: fuoco, alone rosso, raggi, striscia orizzontale, sviluppo, grana a 24 fotogrammi, bordi scuri. */

/** Cerchio di confusione massimo, in altezze del fotogramma. */
const MAX_BLUR = 0.026;
const TAPS = 32;
const GOLDEN = 2.39996;

export interface Lens {
  /** 0 = spiga, 1 = ulivo. */
  focus: { value: number };
  /** Distanze dalla camera dei due soggetti. */
  near: { value: number };
  far: { value: number };
  /** Dove cade il sole sullo schermo, 0-1. */
  sunAt: { value: THREE.Vector2 };
  /** 0-1: quanto disco si vede. Allarga alone e raggi. */
  flare: { value: number };
  /** Avanza a 24 al secondo: cambia la grana. */
  tick: { value: number };
}

export function buildLens(sunAt: THREE.Vector2): Lens {
  return { focus: uniform(0), near: uniform(6), far: uniform(8), sunAt: uniform(sunAt), flare: uniform(0), tick: uniform(0) };
}

const num = (value: { value: number }): FloatNode => value as unknown as FloatNode;

/** Toglie il troppo bianco senza cambiare tinta: il sole sfocato resta d'oro. */
const tame = (c: Vec3Node, limit: number): Vec3Node => c.mul(min(float(limit).div(max(max(c.r, c.g), max(c.b, 1e-4))), 1)) as unknown as Vec3Node;

const noise = (at: Vec2Node): FloatNode => {
  const p = fract(vec3(at.xyx).mul(0.1031));
  const q = p.add(dot(p, p.yzx.add(33.33)));
  return fract(q.x.add(q.y).mul(q.z)) as unknown as FloatNode;
};

/** La curva AgX nella versione più contrastata dell'originale: contrasto e saturazione stanno dentro la curva, non dopo. */
const print = Fn(([light]: [Vec3Node]) => {
  const wide = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.088), vec3(0.0433, 0.0113, 0.8956));
  const narrow = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  const inset = mat3(vec3(0.856627, 0.137319, 0.111898), vec3(0.095121, 0.761242, 0.076799), vec3(0.048252, 0.101439, 0.811302));
  const outset = mat3(vec3(1.127101, -0.14133, -0.14133), vec3(-0.110607, 1.157824, -0.110607), vec3(-0.016494, -0.016494, 1.251936));
  const x = clamp(log2(max(inset.mul(wide.mul(light)), 1e-10)).add(12.47393).div(16.5), 0, 1).toVar();
  const x2 = x.mul(x).toVar();
  const x4 = x2.mul(x2).toVar();
  const curve = x4.mul(x2).mul(15.5).sub(x4.mul(x).mul(40.14)).add(x4.mul(31.96)).sub(x2.mul(x).mul(6.868)).add(x2.mul(0.4298)).add(x.mul(0.1191)).sub(0.00232);
  const punch = pow(max(curve, vec3(0)), vec3(1.35)).toVar();
  punch.assign(mix(vec3(dot(punch, vec3(0.2627, 0.678, 0.0593))), punch, 1.4));
  return clamp(narrow.mul(pow(max(outset.mul(punch), vec3(0)), vec3(2.2))), 0, 1);
}) as unknown as (light: Vec3Node) => Vec3Node;

/** `keep` prende in consegna le immagini intermedie: vanno liberate con il mondo. */
export function develop({ uv: at, color: raw, depth }: WorldBuffers, lens: Lens, keep: (thing: { dispose(): void }) => void): Vec3Node {
  // Un punto senza valore diventerebbe una macchia nera grande quanto lo sfocato: qui vale zero.
  const color = (where: Vec2Node): Vec3Node => {
    const c = raw(where).rgb.toVar();
    return select(c.r.add(c.g).add(c.b).greaterThanEqual(0), min(c, vec3(400)), vec3(0)) as unknown as Vec3Node;
  };
  /**
   * Nella ripresa la spiga sta a 0,85 metri e l'albero a 14. Qui sono vicini, quindi la distanza passa da questa curva:
   * 0 = spiga, 1 = tutta la chioma, poco oltre 1 = l'orizzonte.
   */
  const plane = (metres: FloatNode): FloatNode => {
    const t = metres.sub(num(lens.near)).div(num(lens.far).sub(num(lens.near)));
    const front = min(t, 0).mul(0.75).max(-0.75);
    return front.add(smoothstep(0.1, 0.52, t)).add(exp(max(t.sub(1.5), 0).mul(-0.12)).oneMinus().mul(0.26)) as unknown as FloatNode;
  };
  /** Con segno: negativo davanti al fuoco, positivo dietro. */
  const blurAt = (where: Vec2Node): FloatNode => clamp(plane(depth(where)).sub(num(lens.focus)), -0.8, 1) as unknown as FloatNode;

  // Metà risoluzione: colore e sfocatura insieme. Il disco del sole si taglia, sennò una sola lettura fa un buco bianco.
  const half = rtt(vec4(tame(color(uv() as unknown as Vec2Node), 14), blurAt(uv() as unknown as Vec2Node)), null, null, { resolutionScale: 0.5 });
  const readHalf = (where: Vec2Node): Vec4Node => (half as unknown as THREE.TextureNode).sample(where) as unknown as Vec4Node;

  const defocus = Fn(() => {
    const here = uv();
    const centre = readHalf(here as unknown as Vec2Node).toVar();
    const own = centre.a.abs().toVar();
    // In verticale il fotogramma occupa solo la larghezza: lo sfocato si misura su quella.
    const aspect = vec2(screenSize.y.div(screenSize.x), 1).mul(screenSize.x.div(screenSize.y).mul(0.62).min(1)).toVar();
    const sum = centre.rgb.toVar();
    const weight = float(1).toVar();
    const cover = float(0).toVar();
    // Un giro diverso per punto, ma piccolo: rompe il disegno delle letture senza sporcare i bordi.
    const spin = noise(screenCoordinate.xy as unknown as Vec2Node).mul(0.7).toVar();
    for (let i = 0; i < TAPS; i++) {
      const r = Math.sqrt((i + 0.5) / TAPS);
      const angle = spin.add(i * GOLDEN);
      const tap = readHalf(here.add(vec2(cos(angle), sin(angle)).mul(aspect).mul(r * MAX_BLUR)) as unknown as Vec2Node).toVar();
      // Un punto sfocato si allarga fino a qui solo se il suo cerchio ci arriva; ciò che sta dietro non sporca chi è a fuoco.
      const reach = mix(tap.a.abs().min(own), tap.a.abs(), step(tap.a, centre.a.add(0.02)));
      const w = smoothstep(r - 0.12, r + 0.06, reach).toVar();
      sum.addAssign(tap.rgb.mul(w));
      weight.addAssign(w);
      cover.addAssign(w.mul(step(tap.a, centre.a.sub(0.1))));
    }
    return vec4(sum.div(weight), max(own, cover.div(TAPS * 0.4)).min(1));
  });
  const soft = rtt(defocus(), null, null, { resolutionScale: 0.5 }) as unknown as THREE.TextureNode;

  // Un quarto di risoluzione: raggi che escono dal sole tra i rami (rgb) e la striscia orizzontale dell'anamorfico (a).
  const beams = Fn(() => {
    const here = uv();
    const step2 = (lens.sunAt as unknown as Vec2Node).sub(here).mul(0.86 / 18);
    const rays = vec3(0).toVar();
    for (let i = 0; i < 18; i++) {
      const p = here.add(step2.mul(i + 0.5));
      const inside = step(0, p.x).mul(step(p.x, 1)).mul(step(0, p.y)).mul(step(p.y, 1));
      const c = soft.sample(p).rgb;
      rays.addAssign(tame(c as unknown as Vec3Node, 4).mul(smoothstep(1.6, 3.6, luminance(c))).mul(inside).mul(0.94 ** i));
    }
    const streak = float(0).toVar();
    for (let i = -7; i <= 7; i++) {
      const p = here.add(vec2(i * 0.021, 0));
      streak.addAssign(max(luminance(color(p as unknown as Vec2Node).min(30)).sub(4), 0).mul(Math.exp(-Math.abs(i) * 0.42)));
    }
    return vec4(rays.div(18), streak.div(15));
  });
  const glare = rtt(beams(), null, null, { resolutionScale: 0.25 }) as unknown as THREE.TextureNode;

  const halo = bloom(soft, 0.5, 0.72, 0.85) as unknown as THREE.TextureNode;
  for (const pass of [half, soft, glare, halo]) keep(pass);

  return Fn(() => {
    const sharp = color(at);
    // Quattro letture a cavallo dei punti: la metà risoluzione non si vede.
    const nudge = vec2(1).div(screenSize);
    const blurred = [[-1, -0.4], [0.4, -1], [1, 0.4], [-0.4, 1]].map(([x, y]) => soft.sample(at.add(nudge.mul(vec2(x!, y!)))) as unknown as Vec4Node).reduce((a, b) => a.add(b) as unknown as Vec4Node).div(4).toVar();
    const isSoft = smoothstep(0.05, 0.2, blurred.a);
    const c = mix(sharp, blurred.rgb, isSoft).toVar();
    // La luce dell'obiettivo nasce dal sole: resta quasi tutta dietro ai soggetti a fuoco. Dove è sfocato vale una media,
    // sennò i bordi nitidi delle foglie tornerebbero a vedersi nella luce.
    const behind = mix(smoothstep(num(lens.near), num(lens.far).mul(2.2), depth(at)).mul(0.62).add(0.38), 0.75, isSoft);
    const light = glare.sample(at);
    const glow = halo.rgb;
    const hot = luminance(glow as unknown as Vec3Node).mul(0.62).mul(num(lens.flare).mul(0.5).add(1));
    // L'alone della pellicola: rosso, e arancio dove è più denso.
    c.addAssign(mix(vec3(1, 0.044, 0.014), vec3(1, 0.34, 0.05), hot.div(hot.add(0.5))).mul(hot).mul(0.5));
    c.addAssign(glow.mul(behind).mul(0.75));
    c.addAssign(light.rgb.mul(behind).mul(0.5));
    c.addAssign(vec3(1, 0.62, 0.32).mul(light.a).mul(behind).mul(0.16));

    // Sviluppo: ombre che scivolano verso il viola, alte luci d'oro, poi la curva di stampa.
    c.mulAssign(0.9);
    const l = luminance(c);
    c.mulAssign(mix(vec3(0.88, 0.95, 1.16), vec3(1), smoothstep(0.015, 0.45, l)));
    c.addAssign(vec3(0.0103, 0.0080, 0.0242).div(l.mul(45).add(1)));
    const image = print(c as unknown as Vec3Node).toVar();

    // Grana: cambia 24 volte al secondo, più forte nei mezzi toni.
    const cell = floor(screenCoordinate.xy.div(1.2)).add(num(lens.tick).mul(17));
    const speck = (shift: number): FloatNode => noise(cell.add(shift) as unknown as Vec2Node).sub(0.5) as unknown as FloatNode;
    const tone = pow(luminance(image), 0.45);
    const response = tone.mul(tone.oneMinus()).mul(2.2).add(0.35);
    const grain = vec3(speck(0)).add(vec3(speck(31), speck(77), speck(133)).mul(0.4)).mul(0.042).mul(response);
    image.assign(pow(max(pow(image, vec3(0.4545)).add(grain), vec3(0)), vec3(2.2)));

    const q = squareUv(at);
    const fall = float(1).div(dot(q, q).mul(1.15).add(1));
    return image.mul(mix(1, fall.mul(fall), 0.6));
  })() as unknown as Vec3Node;
}

/** Il diaframma: le lamelle si chiudono sulla base e si riaprono sulla ripresa, attorno al sole. */
export function diaphragm(at: Vec2Node, progress: FloatNode, lens: Lens): WorldWipe {
  const BLADES = 9;
  const q = squareUv(at).sub(squareUv(lens.sunAt as unknown as Vec2Node));
  const closing = progress.div(0.46).min(1);
  const opening = progress.sub(0.46).div(0.54).max(0);
  const isOpen = step(0.46, progress);
  // Apertura in altezze di schermo: abbastanza da scoprire anche l'angolo più lontano dal sole.
  const reach = screenSize.x.div(screenSize.y).mul(0.62).add(0.55);
  const radius = mix(closing.oneMinus().pow(1.4), opening.pow(1.7), isOpen).mul(reach);
  const turn = radius.mul(0.55).add(0.2);
  const angle = q.y.atan(q.x).add(turn);
  const wedge = (Math.PI * 2) / BLADES;
  const local = fract(angle.div(wedge)).sub(0.5).mul(wedge);
  const edge = length(q).mul(cos(local)).div(Math.cos(wedge / 2)).sub(radius);
  const blade = smoothstep(0, 0.0025, edge);
  // Metallo brunito, con il filo chiaro sul bordo di ogni lamella.
  const seam = smoothstep(0, 0.012, local.add(wedge / 2).mul(length(q))).oneMinus();
  const shade = mix(0.012, 0.03, fract(angle.div(wedge))).add(seam.mul(0.05)).add(smoothstep(0, 0.02, edge).oneMinus().mul(0.06));
  const alpha = blade.mul(step(0.0005, progress)).mul(step(progress, 0.9995));
  return { mask: isOpen as unknown as FloatNode, front: vec4(vec3(1, 0.86, 0.7).mul(shade).mul(alpha), alpha) as unknown as Vec4Node };
}
