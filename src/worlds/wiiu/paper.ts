import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  dot,
  floor,
  fract,
  fwidth,
  length,
  max,
  mix,
  normalLocal,
  normalWorldGeometry,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  step,
  texture,
  transformNormalToView,
  uv,
  varying,
  vec2,
  vec3,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';

/** La carta: fibra, taglio bianco, rovescio grezzo, ombre morbide. Tutto ciò che sta nel teatro usa questo materiale. */

/** Da dove entra la luce: una finestra alta, a sinistra di chi guarda. */
export const WINDOW_LIGHT = new THREE.Vector3(-0.5, 0.66, 0.72).normalize();

const GRAIN = 512;

/** Numeri uguali a ogni visita. */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Una tessera di carta da disegno: R = tono, GB = pendenza della superficie, A = pagliuzze del cartone. Si ripete senza giunte. */
export function paperGrain(): THREE.DataTexture {
  const next = random(145);
  const height = new Float32Array(GRAIN * GRAIN);
  const chaff = new Float32Array(GRAIN * GRAIN);
  for (const [cells, gain] of [[6, 0.5], [32, 0.22], [128, 0.3], [256, 0.34]] as const) {
    const lattice = Float32Array.from({ length: cells * cells }, next);
    const smooth = (t: number): number => t * t * (3 - 2 * t);
    for (let y = 0; y < GRAIN; y++) {
      const v = (y / GRAIN) * cells;
      const y0 = Math.floor(v);
      const fy = smooth(v - y0);
      for (let x = 0; x < GRAIN; x++) {
        const u = (x / GRAIN) * cells;
        const x0 = Math.floor(u);
        const fx = smooth(u - x0);
        const at = (i: number, j: number): number => lattice[((j % cells) * cells) + (i % cells)]!;
        const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
        const low = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
        height[y * GRAIN + x]! += (top * (1 - fy) + low * fy - 0.5) * gain;
      }
    }
  }
  // Le fibre: tratti corti e storti, alcuni in rilievo e altri schiacciati. Una su sei è una pagliuzza che si vede anche nel colore.
  for (let i = 0; i < 1500; i++) {
    let x = next() * GRAIN;
    let y = next() * GRAIN;
    let a = next() * Math.PI * 2;
    const depth = (next() - 0.42) * 0.42;
    const isChaff = i % 6 === 0;
    for (let k = 14 + next() * 44; k > 0; k--) {
      const at = (Math.floor(y) & (GRAIN - 1)) * GRAIN + (Math.floor(x) & (GRAIN - 1));
      height[at]! += depth;
      if (isChaff) chaff[at] = depth > 0 ? 1 : -1;
      a += (next() - 0.5) * 0.34;
      x += Math.cos(a) + GRAIN;
      y += Math.sin(a) + GRAIN;
    }
  }
  const data = new Uint8Array(GRAIN * GRAIN * 4);
  const read = (x: number, y: number): number => height[(y & (GRAIN - 1)) * GRAIN + (x & (GRAIN - 1))]!;
  for (let y = 0; y < GRAIN; y++) {
    for (let x = 0; x < GRAIN; x++) {
      const i = (y * GRAIN + x) * 4;
      data[i] = THREE.MathUtils.clamp(128 + read(x, y) * 150, 0, 255);
      data[i + 1] = THREE.MathUtils.clamp(128 + (read(x - 1, y) - read(x + 1, y)) * 150, 0, 255);
      data[i + 2] = THREE.MathUtils.clamp(128 + (read(x, y - 1) - read(x, y + 1)) * 150, 0, 255);
      data[i + 3] = 128 + chaff[y * GRAIN + x]! * 120;
    }
  }
  const map = new THREE.DataTexture(data, GRAIN, GRAIN);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

export interface Fibre {
  /** Moltiplica il colore: attorno a 1. */
  tone: FloatNode;
  /** Normale in spazio camera, con la grana. */
  normal: Vec3Node;
  /** 1 sul taglio del foglio, 0 sulla faccia. Vale per le sagome estruse lungo Z. */
  edge: FloatNode;
}

/**
 * La fibra per l'oggetto, che non ha coordinate di foglio: si prendono dalla posizione. Due grandezze: da lontano la
 * chiazza, da vicino il pelo. `shape` è la normale prima della grana, per chi è piegato o bombato.
 */
export function fibre(grain: THREE.Texture, seed: FloatNode, relief: number, shape: Vec3Node): Fibre {
  const shift = vec2(fract(seed.mul(0.3719)), fract(seed.mul(0.7313)));
  const wide = texture(grain, positionLocal.xy.mul(0.8).add(shift));
  const near = texture(grain, positionLocal.xy.mul(3.3).add(shift.yx));
  const face = abs(normalLocal.z);
  const slope = wide.gb.sub(0.5).add(near.gb.sub(0.5).mul(0.7));
  return {
    tone: wide.r.sub(0.5).mul(0.26).add(near.r.sub(0.5).mul(0.16)).add(1) as unknown as FloatNode,
    normal: transformNormalToView(shape.add(vec3(slope.mul(relief).mul(face), 0))) as unknown as Vec3Node,
    edge: smoothstep(0.75, 0.4, face) as unknown as FloatNode,
  };
}

/** Venature lunghe lungo la prima coordinata. */
const veins = (grain: THREE.Texture, along: FloatNode, across: FloatNode, seed: FloatNode): FloatNode => {
  const vein = texture(grain, vec2(along.mul(0.045).add(seed.mul(0.21)), across.mul(1.6))).r;
  const ring = sin(across.mul(34).add(vein.mul(16)).add(along.mul(0.9))).mul(0.5).add(0.5);
  return ring.mul(0.2).add(vein.sub(0.5).mul(0.55)).add(0.88) as unknown as FloatNode;
};

/** Legno di faggio per l'oggetto: venature lungo X. */
export function woodTone(grain: THREE.Texture, seed: FloatNode): FloatNode {
  const p = positionLocal;
  return veins(grain, p.x as unknown as FloatNode, p.y.add(p.z.mul(0.7)).add(seed.mul(0.37)) as unknown as FloatNode, seed);
}

// ------------------------------------------------------------------ il materiale unico

/**
 * Di che cosa è fatta una faccia. Lo decide chi ritaglia e viaggia nei vertici: così legno, spago, cartone e stampa
 * stanno nella stessa mesh e si disegnano in un colpo solo.
 */
export const STUFF = { print: 0, cut: 1, raw: 2, wood: 3, label: 4, thread: 5, tissue: 6, water: 7 } as const;

/** Righe d'acqua per unità, e mezza larghezza del tratto. */
const RULES = 6.4;
const STROKE = 0.0062;

/**
 * Il mare è carta stampata, come nei teatrini di una volta: righe chiare che ondeggiano e si interrompono dove il torchio
 * non ha preso. 0-1. Da lontano svaniscono prima di diventare un tremolio.
 */
export function waterLines(at: Vec2Node, seed: FloatNode): FloatNode {
  const swell = at.y.add(sin(at.x.mul(4.7)).mul(0.036)).add(sin(at.x.mul(1.9).add(seed)).mul(0.03)).mul(RULES);
  const pixel = fwidth(swell).div(RULES);
  const inked = smoothstep(-0.2, 0.6, sin(at.x.mul(2.3).add(floor(swell).mul(2.4)).add(seed)));
  const away = abs(fract(swell).sub(0.5)).div(RULES);
  return smoothstep(pixel.add(STROKE), 0, away.add(inked.oneMinus().mul(STROKE))).mul(inked).mul(smoothstep(0.034, 0.008, pixel)) as unknown as FloatNode;
}

/**
 * Il taglio visto da vicino. Il cartone grosso è quello delle scatole: due fogli tesi e uno ondulato in mezzo. Quello sottile
 * e il compensato (`half` negativo) sono strati pressati. Dove non ci stanno nei pixel resta la tinta media.
 */
function cutEdge(at: Vec2Node, half: FloatNode): Vec3Node {
  const thick = max(abs(half), 0.001);
  const isBoard = step(0.0235, half);
  const lined = abs(at.y);
  const flute = sin(at.x.mul(126)).mul(thick.sub(0.009));
  const paper = max(smoothstep(0.0075, 0.003, abs(at.y.sub(flute))), smoothstep(thick.sub(0.01), thick.sub(0.006), lined));
  const isClear = smoothstep(0.6, 0.22, fwidth(at.y).div(thick)).mul(smoothstep(0.018, 0.008, fwidth(at.x)));
  const box = mix(vec3(0.42, 0.32, 0.23), vec3(1), paper);
  const plies = vec3(sin(at.y.div(thick).mul(9.42)).mul(0.13).add(0.9));
  return mix(vec3(0.92), mix(plies, box, isBoard), isClear) as unknown as Vec3Node;
}

/**
 * `aInk` = colore in cima e materia (parte intera) con il seme (parte decimale); `aUnder` = colore al piede e punto della sfumatura.
 * Sul rovescio `aUnder` è la luce che passa attraverso il foglio, sul taglio porta il mezzo spessore. `behind` 0-1 è la lampada
 * dietro alla carta velina.
 */
export function cardMaterial(grain: THREE.Texture, labels: THREE.Texture, behind: FloatNode): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  const ink = varying(attribute<'vec4'>('aInk', 'vec4')) as unknown as THREE.Node<'vec4'>;
  const under = varying(attribute<'vec4'>('aUnder', 'vec4')) as unknown as THREE.Node<'vec4'>;
  const stuff = floor(ink.w);
  const seed = fract(ink.w).mul(97);
  const is = (kind: number): FloatNode => step(abs(stuff.sub(kind)), 0.5) as unknown as FloatNode;
  const at = uv();
  const shift = vec2(fract(seed.mul(0.3719)), fract(seed.mul(0.7313)));
  const wide = texture(grain, at.mul(0.8).add(shift));
  const near = texture(grain, at.mul(3.3).add(shift.yx));
  const tone = wide.r.sub(0.5).mul(0.26).add(near.r.sub(0.5).mul(0.16)).add(1);

  const print = mix(under.rgb, ink.rgb, smoothstep(0, 1, under.w)).mul(tone);
  const cut = ink.rgb.mul(cutEdge(at as unknown as Vec2Node, under.w as unknown as FloatNode)).mul(near.r.sub(0.5).mul(0.3).add(1));
  const water = mix(print, vec3(0.8, 0.93, 0.96), waterLines(at as unknown as Vec2Node, seed as unknown as FloatNode).mul(0.3));
  // Sul rovescio resta la matita di chi ha tagliato: la riga di base e le tacche del righello.
  const rule = smoothstep(0.012, 0.005, abs(at.y));
  const notch = smoothstep(0.01, 0.004, abs(fract(at.x.mul(4)).sub(0.5)).div(4)).mul(step(abs(at.y.sub(0.04)), 0.045));
  const pencil = max(rule, notch).mul(near.r.mul(0.9).add(0.15)).mul(0.6);
  const raw = ink.rgb.mul(tone).mul(wide.a.sub(0.5).mul(0.34).add(1)).mul(pencil.oneMinus());
  const wood = ink.rgb.mul(veins(grain, at.x as unknown as FloatNode, at.y.add(seed.mul(0.37)) as unknown as FloatNode, seed as unknown as FloatNode));
  const thread = ink.rgb.mul(sin(at.x.mul(150).add(at.y.mul(40))).mul(0.12).add(0.94));
  const label = texture(labels, at).rgb.mul(tone);
  let color = mix(print, cut, is(STUFF.cut));
  color = mix(color, raw, is(STUFF.raw));
  color = mix(color, wood, is(STUFF.wood));
  color = mix(color, label, is(STUFF.label));
  color = mix(color, thread, is(STUFF.thread));
  color = mix(color, water, is(STUFF.water));

  // La velina lascia vedere la lampada: forte al centro, spenta verso i bordi, con le fibre che si contano.
  const lamp = is(STUFF.tissue).mul(behind).mul(smoothstep(6.4, 0.3, length(at.add(vec2(0, 0.35))))).mul(near.a.sub(0.5).mul(0.5).add(1));
  material.emissiveNode = print.mul(vec3(1, 0.72, 0.36)).mul(lamp) as unknown as Vec3Node;

  // Controluce: un foglio sottile dà le spalle alla finestra e un po' di luce lo attraversa, con le ombre di ciò che sta davanti.
  const isThin = is(STUFF.raw).add(is(STUFF.print)).add(is(STUFF.label)).add(is(STUFF.water));
  const sun = vec3(WINDOW_LIGHT.x, WINDOW_LIGHT.y, WINDOW_LIGHT.z);
  const through = step(dot(normalWorldGeometry, sun), 0).mul(isThin);
  material.colorNode = mix(color, color.mul(mix(vec3(1), under.rgb.mul(0.2).add(0.88), is(STUFF.raw))), through);
  const slope = wide.gb.sub(0.5).add(near.gb.sub(0.5).mul(0.7)).mul(0.5).mul(isThin);
  const normal = transformNormalToView(normalLocal.add(vec3(slope, 0))) as unknown as Vec3Node;
  // La normale girata e corta: Lambert la legge come luce che arriva dall'altra parte, più debole.
  material.normalNode = mix(normal, normal.negate().mul(0.42), through) as unknown as Vec3Node;
  material.receivedShadowPositionNode = positionWorld.add(sun.mul(through.mul(0.2))) as unknown as Vec3Node;
  return material;
}

/** Ciò che si specchia nella lamina e nell'acetato: una stanza chiara con una finestra a sinistra e il tavolo sotto. */
export function studioReflections(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const wall = ctx.createLinearGradient(0, 0, 0, 256);
  wall.addColorStop(0, '#F4EFE2');
  wall.addColorStop(0.42, '#A9BAC2');
  wall.addColorStop(0.52, '#6B7E88');
  wall.addColorStop(0.6, '#7A5A3C');
  wall.addColorStop(1, '#3A2A1C');
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, 512, 256);
  ctx.filter = 'blur(5px)';
  ctx.fillStyle = '#FFFFFF';
  for (const [x, y, w, h] of [[60, 34, 46, 62], [112, 34, 46, 62], [250, 18, 90, 26]] as const) ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#1D2A33';
  for (const x of [20, 196, 470]) ctx.fillRect(x, 40, 18, 90);
  // Alle spalle di chi guarda: strisce di finestra in diagonale, che scorrono sull'anello quando si muove.
  ctx.translate(384, 128);
  ctx.rotate(0.5);
  for (const [x, w, color] of [[-74, 22, '#2B3A44'], [-46, 34, '#FFFFFF'], [-6, 8, '#FFFFFF'], [10, 26, '#33424C'], [42, 24, '#FFFFFF']] as const) {
    ctx.fillStyle = color;
    ctx.fillRect(x, -70, w, 140);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}
