import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import {
  clamp, cos, dot, exp, float, floor, Fn, fract, length, log2, luminance, mat3, max, min, mix, pow, rtt, screenCoordinate, screenSize, select, sin,
  smoothstep, step, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers, WorldWipe } from '../../engine/worlds/types';
import { NEAR } from './carrello';
import type { Keep } from './posa';
import { SCALE } from './ripresa';

/** L'ottica della ripresa: fuoco, alone rosso, raggi, striscia orizzontale, sviluppo, grana a 24 fotogrammi, bordi scuri. */

/** Cerchio di confusione massimo, in altezze di schermo e in larghezze di fotogramma: dove il fotogramma è piccolo si scioglierebbe tutto. */
const MAX_BLUR = 0.027;
const MAX_SPREAD = 0.033;
const TAPS = 32;
/** I passi dal punto verso il sole, quando si cercano i raggi. */
const STEPS = 24;
const GOLDEN = 2.39996;
/** Larghezza del fotogramma, in millimetri: con questa a riposo l'obiettivo è un 40, come nell'originale. */
const GATE = 36;
/** Quanto si allarga lo sfocato oltre quello vero: su uno schermo piccolo uno sfondo sciolto a grandezza naturale sembra solo mosso. */
const MELT = 1.9;
/** Con questi il motore ricava la distanza dal buffer di profondità. */
const ENGINE = { near: 0.1, far: 120 };

/** La focale che corrisponde a un campo: `half` è la tangente di mezza larghezza del fotogramma. */
export const focalOf = (half: number): number => GATE / (2 * half);

/** Raggio dello sfocato di chi sta all'infinito, in larghezze di fotogramma. `focus` in unità della scena, `focal` in millimetri. */
export function blurOf(focal: number, stop: number, focus: number): number {
  const far = (focus / SCALE) * 1000;
  return (((focal / stop) * focal) / Math.max(1, far - focal) / GATE / 2) * MELT;
}

export interface Lens {
  /** A che distanza è nitido, in unità della scena. */
  focus: { value: number };
  /** Raggio dello sfocato di chi sta all'infinito, in altezze di schermo: lo decidono focale, diaframma e fuoco. */
  open: { value: number };
  /** Fin dove si cercano i punti da spargere. */
  limit: { value: number };
  /** Distanze dei due soggetti: la luce dell'obiettivo resta quasi tutta dietro al primo. */
  near: { value: number };
  far: { value: number };
  /** Dove cade il sole sullo schermo, 0-1. */
  sunAt: { value: THREE.Vector2 };
  /** Raggio del disco, in altezze di schermo. */
  sunSize: { value: number };
  /** 0-1: quanto disco si vede. Allarga alone e raggi. */
  flare: { value: number };
  /** Quanto si vedono i raggi che escono dal sole tra i rami: 0 niente, 1 come nella ripresa, 2 lame lunghe quanto il fotogramma. */
  beams: { value: number };
  /** 0-1: ottica anamorfica. Sfocato ovale, striscia lunga, riflessi tra le lenti. */
  squeeze: { value: number };
  /** Il centro del fotogramma, 0-1: la scheda ne copre un pezzo. */
  axis: { value: THREE.Vector2 };
  /** Avanza a 24 al secondo: cambia la grana. */
  tick: { value: number };
  /** Quanto si espone: sotto la chioma, o dopo il tramonto, si apre. 1 = l'esposizione della ripresa. */
  gain: { value: number };
  /** Quanto è forte ogni difetto rispetto alla ripresa: alone, strisce, grana, bordi scuri. 0 = com'è, 1 = esagerato. */
  excess: { value: THREE.Vector4 };
}

export function buildLens(sunAt: THREE.Vector2, axis: THREE.Vector2): Lens {
  return {
    focus: uniform(6),
    open: uniform(0),
    limit: uniform(MAX_BLUR),
    near: uniform(0.4),
    far: uniform(6),
    sunAt: uniform(sunAt),
    sunSize: uniform(0.05),
    flare: uniform(0),
    beams: uniform(1),
    squeeze: uniform(0),
    axis: uniform(axis),
    tick: uniform(0),
    gain: uniform(1),
    excess: uniform(new THREE.Vector4()),
  };
}

/**
 * Apre il diaframma. `spread`: raggio dello sfocato all'infinito, in larghezze di fotogramma. `wide`: la larghezza del fotogramma, in altezze
 * di schermo. Chi sta davanti al fuoco si scioglie anche di più.
 */
export function openTo(lens: Lens, spread: number, wide: number): void {
  const radius = spread * wide;
  lens.open.value = radius;
  lens.limit.value = Math.min(MAX_BLUR, MAX_SPREAD * wide, Math.max(0.004, radius * 1.4));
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

/** Sviluppo: ombre che scivolano verso il viola, alte luci d'oro, poi la curva di stampa. */
const develops = (light: Vec3Node, lens: Lens): Vec3Node => {
  const c = light.mul(num(lens.gain).mul(0.9)).toVar();
  const l = luminance(c);
  c.mulAssign(mix(vec3(0.88, 0.95, 1.16), vec3(1), smoothstep(0.015, 0.45, l)));
  c.addAssign(vec3(0.0103, 0.0080, 0.0242).div(l.mul(45).add(1)));
  return print(c as unknown as Vec3Node);
};

/** Riceve l'immagine sviluppata, coi valori dello schermo, per chi la vuole misurare. */
type Measure = (image: (at: Vec2Node) => Vec3Node) => void;

export function develop({ uv: at, color: raw, depth }: WorldBuffers, lens: Lens, keep: Keep, measure: Measure): Vec3Node {
  // Un punto senza valore diventerebbe una macchia nera grande quanto lo sfocato: qui vale zero.
  const color = (where: Vec2Node): Vec3Node => {
    const c = raw(where).rgb.toVar();
    return select(c.r.add(c.g).add(c.b).greaterThanEqual(0), min(c, vec3(400)), vec3(0)) as unknown as Vec3Node;
  };
  // Il motore ricava la distanza col suo piano di taglio; qui l'obiettivo ne ha uno più vicino, e il conto si corregge.
  const { near, far } = ENGINE;
  const metres = (where: Vec2Node): FloatNode =>
    float(1).div(float((near * (far - NEAR)) / (NEAR * (far - near))).div(depth(where)).sub((near - NEAR) / ((far - near) * NEAR)).max(1 / far)) as unknown as FloatNode;
  /** Con segno, in frazioni del limite: negativo davanti al fuoco, positivo dietro. */
  const blurAt = (where: Vec2Node): FloatNode =>
    clamp(num(lens.focus).div(metres(where)).oneMinus().mul(num(lens.open)).div(num(lens.limit)), -1, 1) as unknown as FloatNode;

  // Metà risoluzione: colore e sfocatura insieme. Il disco del sole si taglia, sennò una sola lettura fa un buco bianco.
  const gather = Fn(() => {
    const here = uv() as unknown as Vec2Node;
    const own = blurAt(here).toVar();
    const sum = vec4(tame(color(here), 14), 1).toVar();
    // Le letture dello sfocato sono rade: un filo sottile ci passerebbe in mezzo e verrebbe una fila di puntini. Chi è sfocato si allarga già qui.
    const spread = vec2(screenSize.y.div(screenSize.x), 1).mul(num(lens.limit)).mul(own.abs()).mul(0.17).toVar();
    for (const [x, y] of [[0.4, 1], [1, -0.4], [-0.4, -1], [-1, 0.4]] as const) {
      const spot = here.add(spread.mul(vec2(x, y))) as unknown as Vec2Node;
      sum.addAssign(vec4(tame(color(spot), 14), 1).mul(smoothstep(0.1, 0.3, min(blurAt(spot).abs(), own.abs()))));
    }
    return vec4(sum.rgb.div(sum.a), own);
  });
  const half = rtt(gather(), null, null, { resolutionScale: 0.5 });
  const readHalf = (where: Vec2Node): Vec4Node => (half as unknown as THREE.TextureNode).sample(where) as unknown as Vec4Node;

  /** Quanto una cosa sta davanti al fuoco abbastanza da velare ciò che ha dietro. */
  const isNear = (blur: FloatNode): FloatNode => smoothstep(0.05, 0.16, blur.negate()) as unknown as FloatNode;

  const defocus = Fn(() => {
    const here = uv();
    const centre = readHalf(here as unknown as Vec2Node).toVar();
    const own = centre.a.abs().toVar();
    const ownNear = isNear(centre.a).toVar();
    // Con l'ottica anamorfica i dischi diventano ovali in piedi.
    const aspect = vec2(screenSize.y.div(screenSize.x).mul(num(lens.squeeze).mul(-0.42).add(1)), num(lens.squeeze).mul(0.22).add(1)).mul(num(lens.limit)).toVar();
    // Due strati. Chi sta davanti al fuoco non copre, vela: tanto quanto del suo cerchio cade qui. Con uno strato solo una foglia vicina sarebbe un ovale di carta.
    const rear = vec4(centre.rgb, 1).mul(ownNear.oneMinus()).toVar();
    const front = vec4(centre.rgb, 1).mul(ownNear).toVar();
    const share = (blur: FloatNode): FloatNode => float(1).div(blur.mul(blur).max(1 / TAPS)) as unknown as FloatNode;
    const veil = ownNear.mul(share(centre.a)).toVar();
    // Un giro diverso per punto, ma piccolo: rompe il disegno delle letture senza sporcare i bordi.
    const spin = noise(screenCoordinate.xy as unknown as Vec2Node).mul(0.7).toVar();
    for (let i = 0; i < TAPS; i++) {
      const r = Math.sqrt((i + 0.5) / TAPS);
      const angle = spin.add(i * GOLDEN);
      const tap = readHalf(here.add(vec2(cos(angle), sin(angle)).mul(aspect).mul(r)) as unknown as Vec2Node).toVar();
      const near = isNear(tap.a).toVar();
      // Un punto sfocato si allarga fino a qui solo se il suo cerchio ci arriva; ciò che sta dietro non sporca chi è a fuoco.
      const ahead = near.mul(smoothstep(r - 0.12, r + 0.06, tap.a.abs())).toVar();
      const reach = mix(tap.a.abs().min(own), tap.a.abs(), step(tap.a, centre.a.add(0.02)));
      // Dietro a un velo vale tutto quello che si trova attorno.
      const behind = near.oneMinus().mul(mix(smoothstep(r - 0.12, r + 0.06, reach), 0.3, ownNear)).toVar();
      front.addAssign(vec4(tap.rgb, 1).mul(ahead));
      rear.addAssign(vec4(tap.rgb, 1).mul(behind));
      veil.addAssign(ahead.mul(share(tap.a)));
    }
    const amount = mix(1, veil.div(TAPS + 1).min(1), smoothstep(0.02, 0.3, rear.a)).toVar();
    // Accanto al colore, quanto di qui è velato. Sul bordo di chi sta davanti la distanza è una media, e cadrebbe a fuoco per caso:
    // a dire che è sfocato pensano i vicini.
    const veiled = max(amount.mul(ownNear.oneMinus()), smoothstep(0.3, 0.6, centre.a.negate()));
    return vec4(mix(rear.rgb.div(rear.a.max(1e-3)), front.rgb.div(front.a.max(1e-3)), amount), veiled);
  });
  const soft = rtt(defocus(), null, null, { resolutionScale: 0.5 }) as unknown as THREE.TextureNode;

  // Un quarto di risoluzione: raggi che escono dal sole tra i rami (rgb) e la striscia orizzontale dell'anamorfico (a).
  const beams = Fn(() => {
    const here = uv();
    // Più si alzano i raggi, più vicino al disco si va a cercare: così le lame si allungano.
    const push = num(lens.beams).sub(1).clamp(0, 1).toVar();
    const stride = (lens.sunAt as unknown as Vec2Node).sub(here).mul(mix(0.86, 0.985, push).div(STEPS)).toVar();
    const rays = vec3(0).toVar();
    // Passi uguali per tutti farebbero una fila di soli: su quattro punti vicini ognuno parte un quarto di passo più avanti.
    const cell = floor(screenCoordinate.xy);
    const start = fract(cell.x.add(cell.y.mul(2)).div(4)).toVar();
    // Quanto è sfocato il cielo: con questo si riconosce, e la lettura è già morbida. Dal buffer di profondità verrebbero quadretti.
    const infinity = num(lens.focus).div(ENGINE.far).oneMinus().mul(num(lens.open)).div(num(lens.limit)).clamp(1e-4, 1).toVar();
    for (let i = 0; i < STEPS; i++) {
      const p = here.add(stride.mul(start.add(i))).toVar() as unknown as Vec2Node;
      const inside = step(0, p.x).mul(step(p.x, 1)).mul(step(0, p.y)).mul(step(p.y, 1));
      const c = soft.sample(p).rgb;
      // Solo il cielo manda raggi: il sole ripreso dal monitor no.
      const isSky = smoothstep(0.5, 0.92, readHalf(p).a.div(infinity));
      const bright = smoothstep(mix(1.6, 0.9, push), mix(3.6, 2.8, push), luminance(c));
      rays.addAssign(tame(c as unknown as Vec3Node, 4).mul(bright).mul(inside).mul(isSky).mul(mix(0.92 ** ((i * 18) / STEPS), 1, push)));
    }
    // La striscia: quanto disco si vede a questa altezza, tirato di lato. Una stretta sempre, una lunga con l'ottica anamorfica.
    const sun = lens.sunAt as unknown as Vec2Node;
    const wide = num(lens.sunSize).mul(screenSize.y.div(screenSize.x)).toVar();
    const seen = float(0).toVar();
    for (let i = -3; i <= 3; i++) {
      const p = vec2(sun.x.add(wide.mul(i / 3.2)), mix(here.y, sun.y, num(lens.squeeze).mul(0.55)));
      seen.addAssign(smoothstep(3, 10, luminance(soft.sample(p as unknown as Vec2Node).rgb)));
    }
    const away = here.x.sub(sun.x).abs().div(wide.max(1e-4)).toVar();
    const thin = here.y.sub(sun.y).div(num(lens.sunSize).max(1e-4)).toVar();
    // Con l'anamorfico, sopra l'alone largo corre una lama sottile da un bordo all'altro.
    const blade = exp(away.mul(-0.045)).mul(exp(thin.mul(thin).mul(-46))).mul(1.7);
    const long = exp(away.mul(-0.11)).mul(exp(thin.mul(thin).mul(-5))).add(blade).mul(num(lens.squeeze)).mul(1.5);
    const streak = seen.div(7).mul(exp(away.mul(-0.42)).mul(0.5).add(long));
    // I riflessi tra le lenti: il sole ribaltato attorno al centro, più piccolo e più freddo a ogni rimbalzo.
    const axis = lens.axis as unknown as Vec2Node;
    const ghosts = vec3(0).toVar();
    for (const [k, r, g, b] of [[-0.42, 0.5, 0.26, 0.08], [-0.86, 0.12, 0.2, 0.3], [0.46, 0.42, 0.16, 0.1]] as const) {
      const p = axis.add(here.sub(axis).div(k));
      const inside = smoothstep(0, 0.08, p.x).mul(smoothstep(0.92, 1, p.x).oneMinus()).mul(smoothstep(0, 0.08, p.y)).mul(smoothstep(0.92, 1, p.y).oneMinus());
      const c = smoothstep(3, 9, luminance(soft.sample(p as unknown as Vec2Node).rgb));
      ghosts.addAssign(vec3(r, g, b).mul(c).mul(inside).mul(num(lens.squeeze)).mul(0.12));
    }
    return vec4(rays.div(STEPS).mul(num(lens.beams).min(1).add(push.mul(1.4))).add(ghosts), streak);
  });
  const glare = rtt(beams(), null, null, { resolutionScale: 0.25 }) as unknown as THREE.TextureNode;

  const halo = bloom(soft, 0.5, 0.72, 0.85) as unknown as THREE.TextureNode;
  for (const pass of [half, soft, glare, halo]) keep(pass);
  measure((where) => pow(develops(texture(soft.value, where).rgb as unknown as Vec3Node, lens), vec3(0.4545)) as unknown as Vec3Node);

  const excess = lens.excess as unknown as Vec4Node;
  return Fn(() => {
    // Quattro letture a cavallo dei punti: la metà risoluzione non si vede.
    const nudge = vec2(1).div(screenSize);
    const four = [[-1, -0.4], [0.4, -1], [1, 0.4], [-0.4, 1]].map(([x, y]) => soft.sample(at.add(nudge.mul(vec2(x!, y!)))) as unknown as Vec4Node);
    const blurred = four.reduce((a, b) => a.add(b) as unknown as Vec4Node).div(4).toVar();
    // Se un punto è a fuoco si decide a piena risoluzione, e chi confina con un filo nitido resta nitido: sennò reste e steli si spezzano in puntini.
    const spots = [[0, 0], [-0.8, -0.8], [0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]].map(([x, y]) => {
      const spot = at.add(nudge.mul(vec2(x!, y!))) as unknown as Vec2Node;
      return { color: color(spot), blur: blurAt(spot).abs().toVar() as unknown as FloatNode };
    });
    const low = spots.map(({ blur }) => blur).reduce((a, b) => min(a, b) as unknown as FloatNode).toVar();
    const high = spots.map(({ blur }) => blur).reduce((a, b) => max(a, b) as unknown as FloatNode).toVar();
    const isSoft = smoothstep(0.05, 0.2, max(low, blurred.a)).toVar();
    // Sul bordo fra un filo nitido e lo sfondo, dietro al filo va lo sfondo sfocato: quello nitido lascerebbe un tratteggio scuro.
    const front = vec4(0).toVar();
    const rear = vec4(blurred.rgb, 1).mul(0.01).toVar();
    for (const spot of spots) {
      const here = vec4(tame(spot.color, 14), 1);
      const isFront = step(spot.blur, low.add(high).mul(0.5)).toVar();
      front.addAssign(here.mul(isFront));
      rear.addAssign(here.mul(isFront.oneMinus()));
    }
    const back = rear.rgb.div(rear.a).toVar();
    const gap = front.rgb.div(front.a).sub(back).toVar();
    const covered = dot(tame(spots[0]!.color, 14).sub(back), gap).div(dot(gap, gap).add(1e-4)).clamp(0, 1);
    // Un filo di luce più sottile di un pixel verrebbe a gradini: dove il contrasto è forte si fa la media dei cinque punti, coi bianchi compressi.
    const calm = spots.map(({ color: c }) => c.div(max(c.r, max(c.g, c.b)).add(1)).toVar() as unknown as Vec3Node);
    const mean = calm.slice(1).reduce((a, b) => a.add(b) as unknown as Vec3Node).mul(0.15).add(calm[0]!.mul(0.4)).toVar();
    const jump = calm.slice(1).map((c) => length(c.sub(calm[0]!)) as unknown as FloatNode).reduce((a, b) => max(a, b) as unknown as FloatNode);
    const even = mean.div(max(mean.r, max(mean.g, mean.b)).oneMinus().max(0.002));
    const fine = mix(spots[0]!.color, even, smoothstep(0.18, 0.5, jump));
    const crisp = mix(fine, mix(blurred.rgb, back.add(gap), covered), smoothstep(0.08, 0.25, high.sub(low)));
    const c = mix(crisp, blurred.rgb, isSoft).toVar();
    // La luce dell'obiettivo nasce dal sole: resta quasi tutta dietro ai soggetti a fuoco. Dove è sfocato vale una media,
    // sennò i bordi nitidi delle foglie tornerebbero a vedersi nella luce.
    const behind = mix(smoothstep(num(lens.near), num(lens.far).mul(2.2), metres(at)).mul(0.62).add(0.38), 0.75, isSoft);
    const streak = glare.sample(at).a;
    // Quattro letture in fila sono i quattro quarti di passo: sommate, i raggi tornano lisci.
    const across = [-6, -2, 2, 6].map((x) => glare.sample(at.add(nudge.mul(vec2(x, 0)))).rgb as unknown as Vec3Node);
    const rays = across.reduce((a, b) => a.add(b) as unknown as Vec3Node).div(4);
    const glow = halo.rgb;
    const hot = luminance(glow as unknown as Vec3Node).mul(0.62).mul(num(lens.flare).mul(0.5).add(1));
    // L'alone della pellicola: rosso, e arancio dove è più denso.
    c.addAssign(mix(vec3(1, 0.044, 0.014), vec3(1, 0.34, 0.05), hot.div(hot.add(0.5))).mul(hot).mul(excess.x.mul(1.6).add(0.5)));
    c.addAssign(glow.mul(behind).mul(0.75));
    c.addAssign(rays.mul(behind).mul(0.5));
    c.addAssign(mix(vec3(1, 0.62, 0.32), vec3(0.72, 0.6, 1), num(lens.squeeze)).mul(streak).mul(behind).mul(num(lens.squeeze).mul(0.3).add(0.16).add(excess.y.mul(0.9))));

    const image = develops(c as unknown as Vec3Node, lens).toVar();

    // Grana: cambia 24 volte al secondo, più forte nei mezzi toni.
    const cell = floor(screenCoordinate.xy.div(1.2)).add(num(lens.tick).mul(17));
    const speck = (shift: number): FloatNode => noise(cell.add(shift) as unknown as Vec2Node).sub(0.5) as unknown as FloatNode;
    const tone = pow(luminance(image), 0.45);
    const response = tone.mul(tone.oneMinus()).mul(2.2).add(0.35);
    const grain = vec3(speck(0)).add(vec3(speck(31), speck(77), speck(133)).mul(0.4)).mul(excess.z.mul(0.15).add(0.042)).mul(response);
    image.assign(pow(max(pow(image, vec3(0.4545)).add(grain), vec3(0)), vec3(2.2)));

    const q = squareUv(at).sub(squareUv(lens.axis as unknown as Vec2Node));
    const fall = float(1).div(dot(q, q).mul(excess.w.mul(4.5).add(1.15)).add(1));
    return image.mul(mix(1, fall.mul(fall), excess.w.mul(0.4).add(0.6)));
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
