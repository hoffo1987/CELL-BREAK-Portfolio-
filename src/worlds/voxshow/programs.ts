import * as THREE from 'three/webgpu';
import {
  abs, atan, clamp, exp, float, Fn, fract, fwidth, length, max, min, mix, mx_noise_float, sin, smoothstep, step, texture, uniform,
  vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { ATLAS, CUTS } from './cutouts';
import { ASPECT, linear } from './film';
import { AMBER, BLUE, CREAM, GAP, LEADER, RED, TRACKS } from './prints';

/** Ciò che passa sul telo oltre al film. Ogni programma è una funzione da un punto dello schermo (0-1) a un colore. */
export type Picture = (at: Vec2Node) => Vec3Node;
type Rect = readonly [x: number, y: number, w: number, h: number];

type Measure = FloatNode | number;

/** Un riquadro di un foglio stampato, posato sul telo: `left`, `bottom` e `width` in frazioni dello schermo. Trasparente fuori. */
function placed(map: THREE.Texture, [x, y, w, h]: Rect, at: Vec2Node, left: Measure, bottom: Measure, width: number, shift: Measure = 0): Vec4Node {
  const { width: W, height: H } = map.image as HTMLCanvasElement;
  const height = (width * h * ASPECT) / w;
  const q = vec2(at.x.sub(left).div(width), at.y.sub(bottom).div(height));
  const inside = step(0, q.x).mul(step(q.x, 1)).mul(step(0, q.y)).mul(step(q.y, 1));
  const uv = vec2(q.x.mul(w).add(x).add(shift).div(W), float(1).sub(q.y.oneMinus().mul(h / H)).sub(y / H));
  return texture(map, uv).mul(inside) as unknown as Vec4Node;
}
const over = (under: Vec3Node, ink: Vec4Node, amount: FloatNode | number = 1): Vec3Node => mix(under, ink.rgb, ink.a.mul(amount)) as unknown as Vec3Node;
/** Il fondo bruno di tutte le schermate del gioco. */
const ground = (at: Vec2Node): Vec3Node => mix(linear('#4A2C16'), linear('#1E120B'), smoothstep(0, 0.72, length(at.sub(0.5).mul(vec2(1.2, 1))))) as unknown as Vec3Node;
/** Una lampadina del gioco: anello d'ottone, ambra quando è accesa. */
const bulb = (color: Vec3Node, p: Vec2Node, radius: number, lit: FloatNode): Vec3Node => {
  const r = length(p);
  const glass = smoothstep(radius, radius * 0.86, r);
  const shine = smoothstep(radius * 0.9, 0, length(p.add(vec2(radius * 0.25, -radius * 0.3))));
  const inner = mix(linear('#2A1C10'), mix(linear(AMBER), linear('#FFE9BC'), shine), lit).add(shine.mul(0.05));
  const ring = smoothstep(radius * 1.32, radius * 1.24, r);
  return mix(mix(color, linear('#8C7A5A'), ring), inner, glass).add(linear('#FF9A38').mul(exp(r.div(radius).negate().mul(1.1))).mul(lit).mul(0.5)) as unknown as Vec3Node;
};

// ------------------------------------------------------------------ conto alla rovescia

/** `rec` 0-1: mentre si registra la targa prende il posto della scritta piccola. */
export function leader(map: THREE.Texture, rec: FloatNode): { picture: Picture; count: THREE.UniformNode<'float', number> } {
  /** Da 3 a 0: la parte intera sceglie il numero, il resto muove la lancetta. */
  const count = uniform(3);
  const RING = 0.265;
  const picture = Fn(([at]: [Vec2Node]) => {
    const q = vec2(at.x.sub(0.5).mul(ASPECT), at.y.sub(0.44));
    const r = length(q);
    const left = clamp(count, 0, 2.9999);
    const turn = fract(left).oneMinus();
    const angle = fract(atan(q.x, q.y).div(Math.PI * 2).add(1));
    const color = ground(at).toVar();
    // Mirino da parte a parte e i due cerchi.
    const hair = max(smoothstep(0.0016, 0.0005, abs(q.x)), smoothstep(0.0016, 0.0005, abs(q.y)));
    color.addAssign(linear(CREAM).mul(hair).mul(0.22));
    const swept = step(angle, turn).mul(smoothstep(RING, RING - 0.002, r));
    color.assign(mix(color, linear('#8B7E6C'), swept.mul(0.42)));
    const hand = angle.sub(turn).mul(Math.PI * 2).mul(r);
    color.addAssign(linear('#FFF3DC').mul(smoothstep(0.0032, 0.0008, abs(hand))).mul(step(r, RING)));
    // La scia che la lancetta si lascia dietro.
    color.addAssign(linear('#E9C48A').mul(smoothstep(-0.09, 0, angle.sub(turn))).mul(step(angle, turn)).mul(step(r, RING)).mul(0.2));
    color.addAssign(linear(CREAM).mul(smoothstep(0.0036, 0.0016, abs(r.sub(RING)))));
    color.addAssign(linear(CREAM).mul(smoothstep(0.0022, 0.0006, abs(r.sub(RING - 0.05)))).mul(0.5));
    const cell = float(2).sub(left.floor());
    const [x, y, w, h] = LEADER.digits;
    color.assign(over(color as unknown as Vec3Node, placed(map, [x, y, w / 3, h], at, 0.5 - 0.115, 0.44 - 0.2, 0.23, cell.mul(w / 3) as unknown as FloatNode)));
    color.assign(over(color as unknown as Vec3Node, placed(map, LEADER.title, at, 0.27, 0.765, 0.46), rec.mul(step(0.883, at.y)).oneMinus() as unknown as FloatNode));
    // Pellicola ai due lati.
    const side = min(at.x, at.x.oneMinus());
    const hole = smoothstep(0.0085, 0.0075, abs(side.sub(0.018))).mul(smoothstep(0.3, 0.27, abs(fract(at.y.mul(21)).sub(0.5))));
    color.assign(mix(color, linear('#2E1C10'), step(side, 0.0385).mul(0.8)));
    color.assign(mix(color, linear('#050302'), hole));
    color.addAssign(linear(CREAM).mul(smoothstep(0.0009, 0.0003, abs(side.sub(0.0385)))).mul(0.14));
    for (const i of [0, 1, 2]) {
      const from = q.sub(vec2((i - 1) * 0.052, -0.385)) as unknown as Vec2Node;
      color.assign(bulb(color as unknown as Vec3Node, from, 0.0145, step(count, 3 - i) as unknown as FloatNode));
    }
    return color;
  });
  return { picture: picture as unknown as Picture, count };
}

// ------------------------------------------------------------------ aderenza: l'originale sopra, la tua voce sotto

const SAMPLES = 512;
/** Dove comincia e quanto è lunga la battuta, in frazioni dello schermo. */
const VOICE = { x: 131 / 1024, w: 0.7, base: 0.5, height: 0.3 };

/** R, B = quanto sono forti le due voci lungo la battuta; G, A = quanto sono acute. */
function voices(): THREE.DataTexture {
  const syllables = (centres: readonly number[], heights: readonly number[], at: number): number => {
    let level = 0;
    centres.forEach((c, i) => {
      const d = Math.abs(at - c) / 0.062;
      level = Math.max(level, heights[i]! * Math.exp(-(d ** 3.2)));
    });
    return level * Math.min(1, at * 40) * Math.min(1, (1 - at) * 30);
  };
  const data = new Uint16Array(SAMPLES * 4);
  for (let i = 0; i < SAMPLES; i++) {
    const t = i / (SAMPLES - 1);
    const theirs = syllables([0.07, 0.2, 0.315, 0.47, 0.6, 0.75, 0.9], [0.78, 1, 0.62, 0.94, 0.72, 1, 0.55], t);
    const yours = syllables([0.05, 0.16, 0.36, 0.53, 0.68, 0.81, 0.93], [0.6, 0.8, 0.95, 0.6, 1, 0.66, 0.85], t);
    const high = 0.42 + 0.3 * Math.sin(t * 5.4 + 0.5) + 0.13 * Math.sin(t * 13);
    const flat = 0.34 + 0.1 * Math.sin(t * 9 + 2);
    [theirs, high, yours, flat].forEach((v, k) => (data[i * 4 + k] = THREE.DataUtils.toHalfFloat(v)));
  }
  const map = new THREE.DataTexture(data, SAMPLES, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function meter(map: THREE.Texture) {
  const curve = voices();
  /** Quanto la tua voce è già a posto in ognuna delle quattro misure. */
  const fit = uniform(new THREE.Vector4());
  /** Spostamento della tua traccia, in frazioni della battuta: lo decide anche la mano. */
  const slip = uniform(0);
  const score = uniform(0);
  const head = uniform(0);
  /** 1 = la scala da 0 a 100 c'è. Nel 3D è stata tolta: la scheda la può togliere anche qui. */
  const scale = uniform(1);
  const [ritmo, durata, melodia, impronta] = [fit.x, fit.y, fit.z, fit.w];
  const picture = Fn(([at]: [Vec2Node]) => {
    const color = ground(at).toVar();
    const lane = smoothstep(0.332, 0.33, abs(at.y.sub(VOICE.base))).mul(step(0.03, at.x)).mul(step(at.x, 0.872));
    color.assign(mix(color, linear('#070504'), lane.mul(0.75)));
    const u = at.x.sub(VOICE.x).div(VOICE.w);
    const theirs = texture(curve, vec2(clamp(u, 0, 1), 0.5));
    const v = u.sub(slip).div(mix(0.8, 1, durata));
    const mine = texture(curve, vec2(clamp(v, 0, 1), 0.5));
    const up = at.y.sub(VOICE.base);
    const soft = max(fwidth(at.y), 0.0006).mul(1.4);
    const within = (x: FloatNode): FloatNode => step(0, x).mul(step(x, 1)) as unknown as FloatNode;
    const envelope = theirs.r.mul(VOICE.height).mul(within(u as unknown as FloatNode));
    const own = mix(mine.b, mine.r, ritmo).mul(VOICE.height).mul(within(v as unknown as FloatNode));
    const passed = smoothstep(0, 0.002, head.sub(at.x));

    // L'originale: carta piena, con la sua impronta incisa.
    const grooves = (x: FloatNode, pace: FloatNode | number): FloatNode => smoothstep(0.28, 0.5, abs(fract(x.mul(pace)).sub(0.5))) as unknown as FloatNode;
    const top = smoothstep(0, soft, up).mul(smoothstep(0, soft, envelope.sub(up)));
    const cream = linear(CREAM).mul(grooves(u as unknown as FloatNode, 92).mul(0.22).add(0.78)).mul(passed.mul(0.38).add(0.62));
    color.assign(mix(color, cream, top));
    // La tua, sotto e a specchio.
    const down = up.negate();
    const bottom = smoothstep(0, soft, down).mul(smoothstep(0, soft, own.sub(down)));
    const print = mix(grooves(v.add(sin(v.mul(60)).mul(0.012)) as unknown as FloatNode, 41), grooves(v as unknown as FloatNode, 92), impronta);
    const blue = linear(BLUE).mul(print.mul(0.3).add(0.72)).mul(passed.mul(0.38).add(0.62));
    color.assign(mix(color, blue, bottom));
    // Il contorno da raggiungere, tratteggiato.
    const outline = smoothstep(soft.mul(1.7), soft.mul(0.6), abs(down.sub(envelope))).mul(step(0.45, fract(at.x.mul(90)))).mul(step(0.004, envelope));
    color.assign(mix(color, linear(CREAM), outline.mul(0.85)));
    // L'altezza della voce: un filo inciso dentro ognuna.
    const thread = (mask: FloatNode, target: FloatNode, tint: Vec3Node): void => {
      color.assign(mix(color, tint, mask.mul(smoothstep(soft.mul(2.2), soft.mul(0.9), abs(target)))));
    };
    thread(top as unknown as FloatNode, up.sub(theirs.g.mul(envelope)) as unknown as FloatNode, linear('#A4371F'));
    thread(bottom as unknown as FloatNode, down.sub(mix(mine.a, mine.g, melodia).mul(own)) as unknown as FloatNode, linear('#F4FBFF'));
    color.addAssign(linear(CREAM).mul(smoothstep(0.0016, 0.0006, abs(up))).mul(lane).mul(0.35));
    // Attacco e testina.
    const flag = smoothstep(0.0013, 0.0008, abs(at.x.sub(VOICE.x))).mul(step(abs(up), 0.33));
    color.assign(mix(color, linear(AMBER), flag));
    const play = smoothstep(0.0013, 0.0008, abs(at.x.sub(head))).mul(step(abs(up), 0.33));
    const tooth = step(abs(at.x.sub(head)), max(up.sub(0.318), 0).mul(0.5)).mul(step(up, 0.34));
    color.assign(mix(color, linear('#FF5140'), max(play, tooth)));

    // La scala: tacche, colonna che sale, indice. Quando la si toglie prima si svuota, poi sparisce.
    const drawn = smoothstep(0, 0.55, scale);
    const h = at.y.sub(0.2).div(0.62);
    const mark = abs(fract(h.mul(10).add(0.5)).sub(0.5)).div(10);
    const isLong = step(abs(fract(h.mul(2).add(0.5)).sub(0.5)), 0.03);
    const tick = smoothstep(0.0028, 0.0014, mark).mul(step(0.93, at.x)).mul(step(at.x, mix(0.94, 0.947, isLong))).mul(step(-0.004, h)).mul(step(h, 1.004));
    color.assign(mix(color, linear(CREAM), tick.mul(0.8).mul(drawn)));
    const tube = step(abs(at.x.sub(0.92)), 0.0045).mul(step(0, h)).mul(step(h, 1));
    color.assign(mix(color, linear('#050302'), tube.mul(0.8).mul(drawn)));
    const reached = score.mul(scale);
    color.assign(mix(color, mix(linear('#C2542B'), linear('#FFC562'), h), tube.mul(step(h, reached)).mul(drawn)));
    const needle = step(abs(h.sub(reached)), float(0.914).sub(at.x).mul(1.1)).mul(step(0.893, at.x)).mul(step(at.x, 0.914));
    color.assign(mix(color, linear('#FFF3DC'), needle.mul(drawn)));

    const [x, y, w, k] = [0, 0, 1024, 576];
    const cell = at.x.sub(70 / 1024).div(205 / 1024).floor();
    const isLabel = step(at.y, 0.12);
    const lit = mix(mix(ritmo, durata, step(0.5, cell)), mix(melodia, impronta, step(2.5, cell)), step(1.5, cell));
    const shown = mix(1, clamp(lit, 0, 1).mul(0.62).add(0.38), isLabel).mul(mix(1, drawn, step(0.9, at.x)));
    color.assign(over(color as unknown as Vec3Node, placed(map, [x, y, w, k], at, 0, 0, 1), shown as unknown as FloatNode));
    [ritmo, durata, melodia, impronta].forEach((value, i) => {
      const p = vec2(at.x.sub((72 + i * 205) / 1024).mul(ASPECT), at.y.sub(0.089));
      color.assign(bulb(color as unknown as Vec3Node, p as unknown as Vec2Node, 0.0135, smoothstep(0.7, 0.95, value) as unknown as FloatNode));
    });
    return color;
  });
  return { picture: picture as unknown as Picture, fit, slip, score, head, scale, dispose: () => curve.dispose() };
}

// ------------------------------------------------------------------ sala montaggio

/** Quanto è alta la linea del tempo, in frazioni dello schermo, e quanti dei suoi pixel stanno nella larghezza del telo. */
export const LANES = { height: 0.53, span: 1600 };
/** Le due voci e il fondo: centro di ogni traccia e mezza altezza, in pixel dall'alto. */
const VOICE_LANES = { homes: [205, 275, 345], half: 31 } as const;
/** Dove stanno, dall'alto in basso, le tracce che la scheda nomina. */
export const ROWS: Readonly<Record<string, readonly [from: number, to: number]>> = { taglio: [40, 170], voci: [170, 380], trascrizione: [380, 470] };
export const PLAYHEAD = 0.36;
/** Lunghezza del giro, in pixel del foglio. */
export const LOOP = 2048;
/** Il riquadro dove il film si rivede mentre lo si monta: centro e larghezza, in frazioni dello schermo. */
export const PREVIEW = { x: 0.5, y: 0.765, w: 0.41 };

export function tracks(map: THREE.Texture) {
  const scroll = uniform(0);
  /** 0 = il cartellino è ancora in mano al cursore, 1 = è al suo posto. */
  const carry = uniform(0);
  /** Livello delle due voci sotto la testina. */
  const levels = uniform(new THREE.Vector2());
  /** 0 = le voci sono ancora una traccia sola, 1 = ognuna sulla sua. */
  const split = uniform(1);
  /** x = dove si è tagliata la scena, in pixel sul giro; y = quanto si sono scostati i due pezzi; z = il lampo della lama. */
  const cut = uniform(new THREE.Vector3());
  /** x, y = la fascia da tenere accesa; z = quanto si abbassano le altre. */
  const band = uniform(new THREE.Vector3());
  const picture = Fn(([at]: [Vec2Node]) => {
    const color = ground(at).toVar();
    const px = at.x.mul(LANES.span).add(scroll);
    const loop = fract(px.div(LOOP)).mul(LOOP);
    const row = at.y.div(LANES.height);
    const inLanes = step(row, 1);
    const line = row.oneMinus().mul(470);
    const strip = (x: FloatNode, y: FloatNode): Vec3Node => {
      const turn = fract(x.div(LOOP)).mul(LOOP);
      const isSecond = step(1024, turn);
      return texture(map, vec2(clamp(turn.sub(isSecond.mul(1024)), 0.5, 1023.5).div(1024), float(1).sub(y.add(isSecond.mul(470)).div(1024)))).rgb as unknown as Vec3Node;
    };
    // Dove si taglia la scena si apre: i due pezzi si scostano, e lontano da lì sono già tornati al loro posto.
    const gone = fract(loop.sub(cut.x).div(LOOP).add(0.5)).sub(0.5).mul(LOOP);
    const isScene = step(44, line).mul(step(line, 166));
    const moved = gone.sign().mul(cut.y).mul(abs(gone).div(1024).oneMinus()).mul(isScene);
    const sheet = strip(px.sub(moved) as unknown as FloatNode, line as unknown as FloatNode).toVar();
    sheet.assign(mix(sheet, linear('#070504'), step(abs(gone), cut.y).mul(isScene)));
    sheet.addAssign(vec3(1, 0.86, 0.6).mul(exp(abs(gone).mul(-0.09))).mul(cut.z).mul(step(line, 170)));
    // Le voci partono mescolate su una traccia sola, poi ognuna trova la sua.
    const apart = linear('#14100C').toVar();
    for (const home of VOICE_LANES.homes) {
      const local = line.sub(mix(VOICE_LANES.homes[1], home, split));
      apart.assign(max(apart, strip(px as unknown as FloatNode, local.add(home) as unknown as FloatNode).mul(step(abs(local), VOICE_LANES.half))));
    }
    sheet.assign(mix(sheet, apart, step(172, line).mul(step(line, 378))));
    const isLit = step(band.x, line).mul(step(line, band.y));
    const under = exp(abs(at.x.sub(PLAYHEAD)).negate().mul(46));
    color.assign(mix(color, sheet.mul(under.mul(0.7).add(0.92)).mul(mix(1, mix(0.24, 1.16, isLit), band.z)), inLanes));

    // Il cartellino portato dal cursore, e il cursore.
    const away = carry.oneMinus();
    const chipAt = vec2(float(GAP.x).add(away.mul(190)), float(GAP.y - 3).sub(away.mul(236)).sub(sin(carry.mul(Math.PI)).mul(34)));
    const local = vec2(loop.sub(chipAt.x), line.sub(chipAt.y));
    const region = ([x, y, w, h]: Rect, p: Vec2Node): Vec4Node => {
      const inside = step(0, p.x).mul(step(p.x, w)).mul(step(0, p.y)).mul(step(p.y, h));
      return texture(map, vec2(p.x.add(x).div(1024), float(1).sub(p.y.add(y).div(1024)))).mul(inside) as unknown as Vec4Node;
    };
    const cast = region(TRACKS.chip, local.sub(vec2(8, 12)) as unknown as Vec2Node);
    color.assign(mix(color, vec3(0), cast.a.mul(away).mul(0.5)));
    color.assign(over(color as unknown as Vec3Node, region(TRACKS.chip, local as unknown as Vec2Node)));
    const arrow = local.sub(vec2(214, 36).add(vec2(26, 40).mul(smoothstep(0.96, 1, carry)))) as unknown as Vec2Node;
    color.assign(over(color as unknown as Vec3Node, region(TRACKS.claude, arrow)));

    // Testina.
    const dx = abs(at.x.sub(PLAYHEAD));
    const tooth = step(dx, max(row.sub(0.94), 0).mul(0.16));
    const play = max(smoothstep(0.0013, 0.0008, dx), tooth).mul(inLanes);
    color.assign(mix(color, linear('#FF5140'), play));
    color.addAssign(linear('#FF5140').mul(exp(dx.negate().mul(190))).mul(inLanes).mul(0.16));
    // Cornice del riquadro e, di fianco, i livelli delle due voci.
    const box = vec2(abs(at.x.sub(PREVIEW.x)).sub(PREVIEW.w / 2), abs(at.y.sub(PREVIEW.y)).sub(PREVIEW.w / 2)).mul(vec2(ASPECT, 1));
    const frame = max(box.x, box.y);
    color.assign(mix(color, linear('#6C5E4A'), smoothstep(0.0085, 0.007, abs(frame.sub(0.008)))));
    for (const [i, x] of [0.742, 0.762].entries()) {
      const column = step(abs(at.x.sub(x)), 0.0065);
      const h = at.y.sub(0.57).div(0.39);
      const led = column.mul(step(0, h)).mul(step(h, 1)).mul(step(0.22, fract(h.mul(16))));
      const level = i === 0 ? levels.x : levels.y;
      const tint = mix(mix(linear('#7FA08C'), linear(AMBER), smoothstep(0.55, 0.75, h)), linear(RED), smoothstep(0.85, 0.9, h));
      color.assign(mix(color, mix(linear('#1D1712'), tint, step(h, level)), led));
    }
    return color;
  });
  return { picture: picture as unknown as Picture, scroll, carry, levels, split, cut, band };
}

// ------------------------------------------------------------------ le tinte del menu: lo schermo come lampada

/** I quattro colori della scena di prova del gioco, in giro continuo. */
const BANDS = ['#1D3A49', '#C9813C', '#7C3422', '#C9BD9E'].map((hex) => new THREE.Color(hex));
const TILT = { x: 0.62, y: -0.2 };

export function bands() {
  const phase = uniform(0);
  const picture = Fn(([at]: [Vec2Node]) => {
    const warp = mx_noise_float(vec2(at.x.mul(1.4), at.y.mul(1.1).add(phase.mul(3)))).mul(0.035);
    const u = fract(at.x.mul(TILT.x).add(at.y.mul(TILT.y)).add(warp).sub(phase).add(4)).mul(4);
    const color = vec3(0).toVar();
    BANDS.forEach((c, i) => {
      const d = min(abs(u.sub(i + 0.5)), abs(u.sub(i + 0.5 - 4)));
      const e = min(d, abs(u.sub(i + 0.5 + 4)));
      color.addAssign(vec3(c.r, c.g, c.b).mul(smoothstep(1, 0, e)));
    });
    return color;
  });
  /** Il colore medio in una fetta verticale del telo: è quello che la sala riceve da lì. */
  const average = (x: number, out: THREE.Color): void => {
    out.setRGB(0, 0, 0);
    const u = ((((x * TILT.x + 0.5 * TILT.y - phase.value) % 1) + 1) % 1) * 4;
    for (let i = 0; i < 4; i++) {
      const d = Math.min(Math.abs(u - i - 0.5), Math.abs(u - i + 3.5), Math.abs(u - i - 4.5));
      const t = Math.max(0, 1 - d);
      const w = t * t * (3 - 2 * t);
      const c = BANDS[i]!;
      out.r += c.r * w;
      out.g += c.g * w;
      out.b += c.b * w;
    }
  };
  return { picture: picture as unknown as Picture, phase, average };
}

// ------------------------------------------------------------------ titoli di coda, a notte fatta

export function credits(map: THREE.Texture, atlas: THREE.Texture, time: FloatNode) {
  /** Quanto sono saliti i titoli, in altezze di schermo. */
  const scroll = uniform(0);
  const picture = Fn(([at]: [Vec2Node]) => {
    const p = vec2(at.x.sub(0.5).mul(ASPECT), at.y);
    const SEA = 0.17;
    const sky = mix(linear('#2A3E42'), linear('#08131A'), smoothstep(SEA, 0.8, p.y)).toVar();
    sky.addAssign(linear('#B2643A').mul(exp(abs(p.y.sub(SEA)).negate().mul(15))).mul(0.32));
    const cell = p.mul(46).floor();
    const seed = fract(sin(cell.x.mul(127.1).add(cell.y.mul(311.7))).mul(43758.5453));
    const star = smoothstep(0.09, 0.02, length(fract(p.mul(46)).sub(0.5).sub(vec2(seed.sub(0.5), fract(seed.mul(17)).sub(0.5)).mul(0.6))));
    const twinkle = sin(time.mul(seed.mul(2).add(0.6)).add(seed.mul(40))).mul(0.3).add(0.6);
    sky.addAssign(linear('#CFE0E4').mul(star).mul(step(0.93, seed)).mul(smoothstep(0.3, 0.75, p.y)).mul(twinkle));
    // Il faro continua a girare, lontano; la nave è un filo di finestre accese.
    const lamp = p.sub(vec2(-0.66, SEA + 0.085));
    const turn = sin(time.mul(0.5));
    const wedge = smoothstep(0.05, 0, abs(atan(lamp.y, abs(lamp.x)))).mul(step(0, lamp.x.mul(turn))).mul(abs(turn));
    sky.addAssign(linear('#FFE2B4').mul(wedge.mul(smoothstep(1.4, 0, abs(lamp.x))).mul(0.2).add(smoothstep(0.03, 0, length(lamp)).mul(0.9))));
    const wave = mx_noise_float(vec3(p.x.mul(5), float(0.32).div(max(float(SEA).sub(p.y), 0).add(0.03)), time.mul(0.25)));
    const isSea = step(p.y, SEA);
    const y = mix(p.y, float(SEA * 2).sub(p.y).add(wave.mul(0.006)), isSea);
    const x = p.x.add(wave.mul(0.02).mul(isSea));
    const ship = ([X, Y, W, H]: Rect, left: number, bottom: number, width: number): Vec3Node => {
      const q = vec2(x.sub(left).div(width), y.sub(bottom).div((width * H) / W));
      const inside = step(0, q.x).mul(step(q.x, 1)).mul(step(0, q.y)).mul(step(q.y, 1));
      return texture(atlas, vec2(q.x.mul(W).add(X).div(ATLAS), float(1).sub(q.y.oneMinus().mul(H).add(Y).div(ATLAS)))).rgb.mul(inside) as unknown as Vec3Node;
    };
    const color = mix(sky, linear('#0A181E').add(linear('#8E5A3A').mul(smoothstep(0.1, 0.6, wave)).mul(0.16)), isSea).toVar();
    const ferry = ship(CUTS.ferry, 0.34, SEA - 0.0135, 0.4);
    const tower = ship(CUTS.tower, -0.66 - (0.074 * 104) / 200, SEA - 0.003, 0.074);
    const dim = isSea.mul(0.55).oneMinus();
    color.assign(mix(color, linear('#0B1318'), max(ferry.r, tower.r).mul(dim)));
    color.addAssign(linear('#FFC178').mul(ferry.g).mul(dim).mul(0.95));
    // I titoli escono dalla foschia sopra la nave e salgono.
    const down = at.y.oneMinus().mul(576).add(scroll.mul(576).sub(576));
    const inside = step(0, down).mul(step(down, 1024));
    const ink = texture(map, vec2(at.x, float(1).sub(clamp(down, 0, 1024).div(1024)))).mul(inside);
    const fade = smoothstep(0.3, 0.4, at.y).mul(smoothstep(0.99, 0.88, at.y));
    color.assign(mix(color, color.mul(0.35), ink.a.mul(fade)));
    color.assign(over(color as unknown as Vec3Node, ink as unknown as Vec4Node, fade as unknown as FloatNode));
    return color;
  });
  return { picture: picture as unknown as Picture, scroll };
}

// ------------------------------------------------------------------ le schermate vere, su un pezzo di pellicola

export function stills(maps: readonly THREE.Texture[]) {
  /** Quale fotogramma sta nella finestrella; tra uno e l'altro la pellicola scorre. */
  const frame = uniform(0);
  const picture = Fn(([at]: [Vec2Node]) => {
    const y = at.y.sub(frame);
    const color = vec3(0).toVar();
    maps.forEach((map, i) => {
      // Ogni fotogramma ha la sua coordinata: con una sola che riparte da zero, sull'ultima riga la scheda leggerebbe la copia più piccola
      // della foto e resterebbe un filo chiaro.
      const inner = y.add(i);
      const uv = vec2(at.x, inner.sub(0.5).mul(1.03).add(0.5));
      color.addAssign(texture(map, clamp(uv, 0.001, 0.999)).rgb.mul(step(0, inner)).mul(step(inner, 1)));
    });
    // La riga nera tra due fotogrammi: si vede solo mentre la pellicola scorre.
    const part = fract(frame);
    const rolling = step(0.001, part.mul(part.oneMinus()));
    const seam = abs(fract(y.add(0.5)).sub(0.5));
    return color.mul(mix(float(1), smoothstep(0.012, 0.016, seam), rolling));
  });
  return { picture: picture as unknown as Picture, frame };
}

// ------------------------------------------------------------------ segnali: barra, cerchio, riquadro di registrazione, sottotitoli

export function signals(map: THREE.Texture) {
  /** Posizione della barra, 0-1: fuori da lì non si vede. */
  const bar = uniform(-1);
  /** 1 = cerchio appena acceso, 0 = spento. */
  const punch = uniform(0);
  const rec = uniform(0);
  /** Quale battuta si legge in sovrimpressione, e quanto. */
  const line = uniform(0);
  const caption = uniform(0);
  const node = Fn(([at]: [Vec2Node]) => {
    const q = vec2(at.x.sub(0.5).mul(ASPECT), at.y.sub(0.5));
    // La barra azzurra del gioco: cuore bianco, alone largo.
    const dx = abs(at.x.sub(bar));
    const core = smoothstep(0.0075, 0.0045, dx);
    const halo = exp(dx.negate().mul(42)).mul(step(-0.2, bar));
    const color = mix(linear(BLUE), vec3(1, 1.15, 1.3), smoothstep(0.0055, 0.0015, dx)).mul(1.5).mul(max(core, halo.mul(0.55))).toVar();
    const alpha = max(core, halo.mul(0.6)).toVar();
    const disc = smoothstep(0.005, -0.005, length(q).sub(mix(0.05, 0.3, punch))).mul(step(0.001, punch));
    color.assign(mix(color, vec3(1.9, 1.8, 1.6), disc));
    alpha.assign(max(alpha, disc));
    // In registrazione: riquadro rosso e targa.
    const side = min(min(at.x, at.x.oneMinus()).mul(ASPECT), min(at.y, at.y.oneMinus()));
    const frame = smoothstep(0.003, 0.002, abs(side.sub(0.026))).mul(rec);
    color.assign(mix(color, linear(RED).mul(1.6), frame));
    alpha.assign(max(alpha, frame));
    const plate = placed(map, LEADER.rec, at, 0.445, 0.893, 0.11);
    color.assign(mix(color, plate.rgb.mul(1.3), plate.a.mul(rec)));
    alpha.assign(max(alpha, plate.a.mul(rec)));
    const [x, y, w, h] = LEADER.lines;
    const text = placed(map, [x, y, w, h / 3], at, 0.14, 0.05, 0.72, 0);
    const second = placed(map, [x, y + h / 3, w, h / 3], at, 0.14, 0.05, 0.72, 0);
    const third = placed(map, [x, y + (h * 2) / 3, w, h / 3], at, 0.14, 0.05, 0.72, 0);
    const shown = mix(mix(text, second, step(0.5, line)), third, step(1.5, line));
    color.assign(mix(color, shown.rgb.mul(1.15), shown.a.mul(caption)));
    alpha.assign(max(alpha, shown.a.mul(caption)));
    return vec4(color, alpha);
  });
  return { node: node as unknown as (at: Vec2Node) => Vec4Node, bar, punch, rec, line, caption };
}
