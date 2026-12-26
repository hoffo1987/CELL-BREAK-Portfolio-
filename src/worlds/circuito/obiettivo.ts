import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type * as THREE from 'three/webgpu';
import { abs, clamp, convertToTexture, exp, float, floor, fract, length, max, mix, screenSize, sin, smoothstep, step, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers, WorldWipe } from '../../engine/worlds/types';
import { hex } from './luce';

/** L'obiettivo: fuoco, bagliore, angoli scuri e la curva del sito. */
export function createLens() {
  /** Distanza a fuoco, in unità mondo, e quanto sfoca il resto. */
  const focus = uniform(7.1);
  const aperture = uniform(1);
  const glow = uniform(0.05);
  const dark = uniform(0);
  const trash: { dispose(): void }[] = [];
  const keep = <T>(thing: T): T => (trash.push(thing as { dispose(): void }), thing);

  const compose = ({ source, uv, color, depth }: WorldBuffers): Vec3Node => {
    // Ogni campione conta solo se anche lui è sfocato almeno quanto è lontano: i bordi nitidi non sbavano.
    const RADIUS = 7;
    const TAPS = 16;
    // Le soglie sono in proporzione alla distanza: da vicino il fuoco è corto, come in un obiettivo vero.
    const blurAt = (d: FloatNode): FloatNode => {
      const off = d.div(focus).sub(1);
      return smoothstep(0.2, 0.7, off).add(smoothstep(0.127, 0.394, off.negate())).clamp(0, 1) as unknown as FloatNode;
    };
    const layer = keep(convertToTexture(vec4(color(uv).rgb, blurAt(depth(uv))))) as unknown as THREE.TextureNode;
    const here = layer.sample(uv).toVar();
    const pixels = here.a.mul(aperture).mul(RADIUS).mul(screenSize.y.div(900)).toVar();
    let sum = here.rgb as unknown as Vec3Node;
    let weight = float(1) as unknown as FloatNode;
    for (let i = 0; i < TAPS; i++) {
      const far = Math.sqrt((i + 0.5) / TAPS);
      const turn = i * 2.39996;
      const tap = layer.sample(uv.add(vec2(Math.cos(turn) * far, Math.sin(turn) * far).mul(pixels).div(screenSize)));
      const w = smoothstep(0, far, tap.a.div(max(here.a, 0.001)));
      sum = sum.add(tap.rgb.mul(w)) as unknown as Vec3Node;
      weight = weight.add(w) as unknown as FloatNode;
    }
    const focused = sum.div(weight);
    const halo = keep(bloom(source, 1, 0.62, 1)) as unknown as THREE.TextureNode;
    const vignette = smoothstep(0.35, 1.35, length(squareUv(uv))).mul(mix(0.16, 0.55, dark)).oneMinus();
    const c = focused.add(halo.rgb.mul(glow)).mul(vignette).mul(mix(1, 1.1, dark)).toVar();
    // La curva del sito: lineare fino a 0,62, poi una spalla morbida che tiene la tinta.
    const peak = max(c.r, max(c.g, c.b)).toVar();
    const S = 0.62;
    const rolled = mix(peak, float(1).sub(exp(peak.sub(S).div(1 - S).negate())).mul(1 - S).add(S), step(S, peak));
    return mix(c.mul(rolled.div(max(peak, 0.00001))), vec3(rolled), smoothstep(1, 9, peak).mul(0.55)) as unknown as Vec3Node;
  };

  return { compose, uniforms: { focus, aperture, glow, dark }, dispose: () => trash.forEach((thing) => thing.dispose()) };
}

/** Una veneziana di carta: ogni striscia si srotola dall'alto, poi si gira di taglio e resta solo il rame. */
export function paperBlind(uv: Vec2Node, progress: FloatNode): WorldWipe {
  const q = squareUv(uv);
  const PITCH = 0.115;
  const column = floor(q.x.div(PITCH));
  const local = fract(q.x.div(PITCH));
  const delay = clamp(abs(q.x.add(0.35)).mul(0.62).add(sin(column.mul(12.9)).mul(0.06)), 0, 0.5);
  const t = progress.mul(1.5).sub(delay);
  const fall = smoothstep(0, 0.5, t);
  const turn = smoothstep(0.5, 1, t);
  const half = turn.oneMinus().mul(0.5);
  const off = abs(local.sub(0.5));
  const covered = step(uv.y, fall.mul(1.02)).mul(step(off, half)).mul(step(turn, 0.99));
  const aa = float(1.5).div(screenSize.y.mul(PITCH));
  const copper = max(smoothstep(half.sub(0.035), half.sub(0.035).add(aa), off), smoothstep(0.012, 0, fall.mul(1.02).sub(uv.y)));
  const shade = mix(1, 0.72, turn).mul(local.mul(0.1).add(0.93));
  const face = mix(hex('#F6F3E9').mul(shade), hex('#C77A3E'), copper);
  return { mask: step(0.5, t) as unknown as FloatNode, front: vec4(face.mul(covered), covered) as unknown as Vec4Node };
}
