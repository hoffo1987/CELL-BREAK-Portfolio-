import * as THREE from 'three/webgpu';
import { abs, atan, clamp, cos, exp, float, Fn, fract, length, max, mix, mx_noise_float, pow, sin, smoothstep, step, texture, uniform, vec2, vec3 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { ATLAS, type CutName, CUTS } from './cutouts';

/**
 * Il traghetto: il film che gira nella sala. Un porto di sera nella nebbia, disegnato a ogni fotogramma sulle sagome di `cutouts.ts`.
 * Coordinate: y da 0 a 1 dal basso, x con la stessa scala e lo zero al centro.
 */
export const ASPECT = 16 / 9;
const HORIZON = 0.36;
/** Altezza a cui i pali del molo entrano in acqua. */
const TIDE = 0.15;
const LAMP = [0.5, 0.68] as const;
/** Larghezza di ogni ritaglio sul telo. */
const SIZE = { ferry: 0.92, pier: 1, tower: 0.245, gulls: 0.11, marta: 1.88 } as const;

export const linear = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Le inquadrature del film: la rada, poi una per ogni battuta del copione. */
export type FilmCut = 'largo' | 'marta' | 'leo' | 'luce';

export class Film {
  readonly time = uniform(0);
  /** Che cosa guarda la cinepresa del film, e quanto da vicino. */
  private readonly look = uniform(new THREE.Vector2(0, 0.5));
  private readonly zoom = uniform(1);
  private readonly closeup = uniform(0);
  /** Dove sta il traghetto, da sinistra a destra. */
  private readonly boat = uniform(-0.5);
  private cut: FilmCut = 'largo';
  /** Secondi dall'inizio dell'inquadratura. */
  private since = 0;

  constructor(private readonly atlas: THREE.Texture) {}

  get current(): FilmCut {
    return this.cut;
  }

  show(cut: FilmCut): void {
    this.cut = cut;
    this.since = 0;
  }

  update(dt: number, seconds: number): void {
    this.since += dt;
    this.time.value = seconds;
    // Il giro ricomincia mentre la nave è fuori quadro. Girando la bobina all'indietro i secondi vanno sotto zero.
    const lap = (((seconds * 0.0044 + 0.3) % 1) + 1) % 1;
    // Marta è a bordo: nella sua inquadratura la nave non si vede.
    this.boat.value = this.cut === 'marta' ? -4 : -1.4 + lap * 2.9;
    // Ogni inquadratura ha un movimento suo, lentissimo: a camera ferma sembrerebbe un fermo immagine.
    const push = Math.min(1, this.since / 6);
    const { look } = this;
    this.closeup.value = this.cut === 'marta' ? 1 : 0;
    if (this.cut === 'leo') {
      look.value.set(0.33 - push * 0.03, 0.375);
      this.zoom.value = 2.5 + push * 0.22;
    } else if (this.cut === 'marta') {
      look.value.set(0.3 + push * 0.05, 0.5);
      this.zoom.value = 1.5;
    } else if (this.cut === 'luce') {
      look.value.set(0.12, 0.5);
      this.zoom.value = 1.16 - push * 0.14;
    } else {
      look.value.set(0, 0.5);
      this.zoom.value = 1;
    }
  }

  /** Quanta luce manda il faro verso la sala, 0-1. */
  get sweep(): number {
    return Math.abs(Math.cos(this.time.value * 0.55)) ** 3;
  }

  /** Il colore del film in un punto del telo, coordinate 0-1. */
  picture(): (at: Vec2Node) => Vec3Node {
    const { time, look, zoom, closeup, boat } = this;

    /** Un ritaglio posato col suo angolo in basso a sinistra: pieno, acceso, chiaro. Fuori dal suo riquadro è vuoto. */
    const cut = (p: Vec2Node, name: CutName, left: FloatNode, bottom: FloatNode, part = [0, 0, 1] as readonly [number, number, number]): Vec3Node => {
      const [x, y, w, h] = CUTS[name];
      const [px, , pw] = part;
      const width = SIZE[name] * pw;
      const at = vec2(p.x.sub(left).div(width), p.y.sub(bottom).div((SIZE[name] * h) / w));
      const inside = step(0.002, at.x).mul(step(at.x, 0.998)).mul(step(0.002, at.y)).mul(step(at.y, 0.998));
      const uv = vec2(at.x.mul(w * pw).add(x + px * w), at.y.oneMinus().mul(h).add(y)).div(ATLAS);
      return texture(this.atlas, vec2(uv.x, uv.y.oneMinus())).rgb.mul(inside) as unknown as Vec3Node;
    };

    const picture = Fn(([at]: [Vec2Node]) => {
      const p = vec2(at.x.sub(0.5).mul(ASPECT), at.y.sub(0.5)).div(zoom).add(look).toVar();
      const drift = mx_noise_float(vec3(p.x.mul(1.3).add(time.mul(0.03)), p.y.mul(4), time.mul(0.05))).mul(0.5).add(0.5);
      const banks = mx_noise_float(vec3(p.x.mul(0.8).sub(time.mul(0.018)), p.y.mul(9), time.mul(0.03).add(7))).mul(0.5).add(0.5);

      // Cielo: tramonto basso, nuvole in strisce che prendono luce da sotto.
      const height = smoothstep(HORIZON - 0.02, 1.02, p.y.add(drift.mul(0.1)));
      const sky = mix(linear('#E09A52'), linear('#1F4A59'), height).toVar();
      const sunAt = vec2(p.x.add(0.42), p.y.sub(HORIZON + 0.045));
      const sun = smoothstep(0.62, 0, length(sunAt.mul(vec2(1, 1.5))));
      sky.assign(mix(sky, linear('#FFD49A'), sun.mul(0.7)));
      const streaks = smoothstep(0.56, 0.82, banks).mul(smoothstep(HORIZON, 0.62, p.y)).mul(smoothstep(1.05, 0.7, p.y));
      sky.assign(mix(sky, mix(linear('#F3A867'), linear('#5E5560'), height), streaks.mul(0.5)));
      sky.addAssign(linear('#FFE9C4').mul(smoothstep(0.052, 0.046, length(sunAt)).mul(0.55)));
      // Colline dall'altra parte del golfo, quasi mangiate dalla nebbia.
      const ridge = mx_noise_float(vec2(p.x.mul(2.1).add(3), 0.5)).mul(0.035).add(mx_noise_float(vec2(p.x.mul(9), 4)).mul(0.006)).add(HORIZON + 0.026);
      sky.assign(mix(sky, linear('#9A7A5E'), smoothstep(0.004, -0.004, p.y.sub(ridge)).mul(0.5)));

      // Fascio del faro.
      const toLamp = p.sub(vec2(...LAMP));
      const reach = cos(time.mul(0.55));
      const wedge = smoothstep(0.075, 0, abs(atan(toLamp.y, toLamp.x.mul(reach.sign())))).mul(pow(abs(reach), 3));
      sky.addAssign(linear('#FFE2B4').mul(wedge).mul(smoothstep(1.9, 0.05, abs(toLamp.x))).mul(drift.mul(0.3).add(0.42)));
      const color = sky.toVar();

      type Cutout = 'ferry' | 'pier' | 'tower' | 'gulls';
      /** Vernicia un ritaglio: la nebbia lo schiarisce, il sole gli orla i bordi, le finestre si accendono. */
      const lay = (name: Cutout, left: FloatNode, bottom: FloatNode, fog: number, glow: FloatNode, part?: readonly [number, number, number]): void => {
        const cover = cut(p as unknown as Vec2Node, name, left, bottom, part);
        const edge = cut(p.add(vec2(-0.0028, 0.0022).div(zoom.sqrt())) as unknown as Vec2Node, name, left, bottom, part);
        const paint = mix(linear('#101C22'), linear('#A9927A'), cover.b.div(max(cover.r, 0.001)).mul(0.8));
        const body = mix(paint, linear('#C99E70'), float(fog).mul(drift.mul(0.5).add(0.75)));
        color.assign(mix(color, body, cover.r));
        color.addAssign(linear('#FFB871').mul(cover.r.mul(edge.r.oneMinus())).mul(0.42 * (1 - fog)));
        color.addAssign(linear('#FFC98A').mul(cover.g).mul(glow));
      };
      const ferryLeft = boat.sub(SIZE.ferry / 2) as unknown as FloatNode;
      const swell = sin(time.mul(0.7)).mul(0.003);
      const ferryBottom = swell.add(HORIZON - 0.004 - (SIZE.ferry * 36) / 1024) as unknown as FloatNode;
      const towerLeft = float(LAMP[0] - (SIZE.tower * 104) / 200) as unknown as FloatNode;
      const towerBottom = float(HORIZON - 0.012) as unknown as FloatNode;
      const pierLeft = float(0.13) as unknown as FloatNode;
      const pierBottom = float(TIDE) as unknown as FloatNode;

      lay('tower', towerLeft, towerBottom, 0.34, float(0.9) as unknown as FloatNode);
      color.addAssign(linear('#FFE2B4').mul(smoothstep(0.13, 0, length(toLamp)).pow(2)).mul(1.1));
      lay('ferry', ferryLeft, ferryBottom, 0.17, float(1.15) as unknown as FloatNode);

      // Mare: la luce si rompe in righe, più larghe verso chi guarda. Ciò che sta sull'acqua ci si specchia tremando.
      const depth = float(HORIZON).sub(p.y);
      const near = float(1).div(max(depth, 0).add(0.05));
      const wave = mx_noise_float(vec3(p.x.mul(near).mul(0.62), near.mul(3.1).add(time.mul(0.42)), time.mul(0.2))).toVar();
      const chop = mx_noise_float(vec3(p.x.mul(near).mul(2.3), near.mul(9).add(time.mul(0.9)), time.mul(0.4).add(9)));
      const tremble = wave.mul(0.72).add(chop.mul(0.28)).toVar();
      const mirror = vec2(p.x.add(tremble.mul(max(depth, 0)).mul(0.2)), float(HORIZON).add(max(depth, 0).mul(1.04)).add(tremble.mul(0.01)));
      const sea = mix(linear('#5B7470'), linear('#0F2831'), smoothstep(0, 0.3, depth)).toVar();
      const path = exp(abs(p.x.add(0.42)).negate().mul(near.mul(0.36).add(1.6)));
      sea.addAssign(linear('#F6AE66').mul(smoothstep(0.02, 0.5, tremble)).mul(path.mul(0.95).add(0.06)));
      sea.addAssign(linear('#8FB7B4').mul(smoothstep(0.24, 0.6, tremble)).mul(0.16));
      const ghost = cut(mirror as unknown as Vec2Node, 'ferry', ferryLeft, ferryBottom);
      sea.assign(mix(sea, linear('#13262C'), ghost.r.mul(smoothstep(0.34, 0, depth)).mul(0.62)));
      sea.addAssign(linear('#FFB871').mul(ghost.g).mul(smoothstep(0.27, 0.01, depth)).mul(smoothstep(-0.35, 0.35, chop)).mul(0.8));
      const glow = exp(abs(p.x.sub(LAMP[0]).add(tremble.mul(depth).mul(0.5))).negate().mul(26)).mul(smoothstep(0.32, 0.02, depth));
      sea.addAssign(linear('#FFE2B4').mul(glow).mul(smoothstep(-0.1, 0.3, tremble)).mul(abs(reach).mul(0.5).add(0.45)));
      color.assign(mix(color, sea, step(0, depth)));

      // Banchi di nebbia sull'orizzonte, davanti alla nave.
      const haze = smoothstep(0.17, 0, abs(p.y.sub(HORIZON + 0.015))).mul(drift.mul(0.6).add(banks.mul(0.4)));
      color.assign(mix(color, linear('#CDB08A'), haze.mul(0.46)));

      // Il molo, in primo piano: pali riflessi e lanterna di Leo.
      const below = cut(vec2(p.x.add(tremble.mul(0.012)), float(TIDE * 2).sub(p.y)) as unknown as Vec2Node, 'pier', pierLeft, pierBottom);
      color.assign(mix(color, linear('#0A181D'), below.r.mul(step(p.y, TIDE)).mul(0.6)));
      color.addAssign(linear('#FFB765').mul(below.g).mul(step(p.y, TIDE)).mul(0.8));
      const flame = sin(time.mul(7.3)).mul(0.08).add(sin(time.mul(3.1)).mul(0.07)).add(1);
      lay('pier', pierLeft, pierBottom, 0.05, flame.mul(1.2) as unknown as FloatNode);
      const lantern = length(p.sub(vec2(0.13 + 92 / 1024, TIDE + (320 - 80) / 1024)));
      color.addAssign(linear('#FF9B45').mul(smoothstep(0.2, 0, lantern).pow(2.4)).mul(flame).mul(0.85));

      // Gabbiani: planano, e ogni tanto battono le ali.
      for (const [phase, y, speed] of [[0, 0.79, 0.021], [0.37, 0.72, 0.027], [0.71, 0.86, 0.017]] as const) {
        const travel = fract(time.mul(speed).add(phase));
        const flap = step(0.62, fract(time.mul(1.7).add(phase * 9))).mul(step(0.5, fract(time.mul(0.13).add(phase))));
        const left = travel.mul(-2.3).add(1.05) as unknown as FloatNode;
        const bottom = sin(time.mul(0.6).add(phase * 20)).mul(0.012).add(y) as unknown as FloatNode;
        const bird = mix(cut(p as unknown as Vec2Node, 'gulls', left, bottom, [0, 0, 0.5]), cut(p as unknown as Vec2Node, 'gulls', left, bottom, [0.5, 0, 0.5]), flap);
        color.assign(mix(color, linear('#46585C'), bird.r.mul(0.75)));
      }

      // Marta, di spalle alle finestre accese: sta sulla nave, quindi dondola con lei e il mare no.
      const sway = vec2(sin(time.mul(0.5)).mul(0.006), sin(time.mul(0.7)).mul(0.012).sub(0.014));
      const q = vec2(at.x.sub(0.5).mul(ASPECT), at.y).sub(sway) as unknown as Vec2Node;
      const martaLeft = float(-SIZE.marta / 2 - 0.05) as unknown as FloatNode;
      const girl = cut(q, 'marta', martaLeft, float(0) as unknown as FloatNode);
      const rim = cut(q.add(vec2(0.007, 0.006)) as unknown as Vec2Node, 'marta', martaLeft, float(0) as unknown as FloatNode);
      const skin = mix(linear('#0B1518'), linear('#8E7F70'), girl.b.div(max(girl.r, 0.001)).mul(0.7));
      const lit = skin.add(linear('#FFB871').mul(rim.r.oneMinus()).mul(0.9)).add(linear('#FF8E4A').mul(girl.g));
      color.assign(mix(color, lit, girl.r.mul(closeup)));
      return color;
    });
    return picture as unknown as (at: Vec2Node) => Vec3Node;
  }
}

/** Ciò che la pellicola aggiunge a ogni immagine: grana, graffi, bordi bruciati, la luce che trema appena. `tick` cambia 12 volte al secondo. */
export function projected(color: Vec3Node, at: Vec2Node, tick: FloatNode, strength = 1): Vec3Node {
  const cell = at.mul(vec2(620, 349)).floor();
  const grain = fract(sin(cell.x.mul(12.9898).add(cell.y.mul(78.233)).add(tick.mul(3.71))).mul(43758.5453)).sub(0.5);
  const lane = fract(sin(tick.mul(91.7)).mul(437.5));
  const scratch = smoothstep(0.0014, 0.0003, abs(at.x.sub(lane))).mul(step(0.78, fract(tick.mul(0.37))));
  const q = at.sub(0.5);
  const corner = smoothstep(0.86, 0.32, length(q.mul(vec2(1.06, 1.12))));
  const edge = clamp(at.x.mul(at.x.oneMinus()).mul(at.y).mul(at.y.oneMinus()).mul(1600), 0, 1);
  return color
    .mul(grain.mul(0.16 * strength).add(1))
    // Su una diapositiva un graffio sembrerebbe un errore: si vedono solo sulla pellicola vera.
    .add(scratch.mul(0.09 * Math.max(0, strength * 2 - 1)))
    .mul(corner.mul(0.42).add(0.58))
    .mul(edge) as unknown as Vec3Node;
}
