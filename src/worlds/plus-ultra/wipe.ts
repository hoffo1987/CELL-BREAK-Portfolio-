import type * as THREE from 'three/webgpu';
import { abs, clamp, float, fract, hash, length, max, mix, screenSize, smoothstep, step, vec2, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, WorldWipe } from '../../engine/worlds/types';
import { SLANT } from './powers';
import { linear } from './tones';

/**
 * Il passaggio è la striscia che nella mod annuncia la diagnosi: una fascia nera e cremisi a -6 gradi con la
 * radiografia di un dito e un'articolazione accesa. Entra da sinistra, sta un attimo, poi si apre sulla pagina.
 */
export const diagnosis = (uv: Vec2Node, progress: FloatNode): WorldWipe => {
  const q = vec2(uv.x.sub(0.5).mul(screenSize.x).div(screenSize.y), uv.y.sub(0.5));
  const c = Math.cos(0.1047);
  const s = Math.sin(0.1047);
  // Assi della fascia: `x` la percorre, `y` la attraversa.
  const x = q.x.mul(c).sub(q.y.mul(s));
  const y = q.y.mul(c).add(q.x.mul(s));
  const wide = screenSize.x.div(screenSize.y);
  const enter = smoothstep(0, 0.3, progress);
  const open = smoothstep(0.58, 1, progress);
  const gap = open.mul(open).mul(1.35);
  const px = float(1.2).div(screenSize.y);
  const reached = step(x, mix(wide.mul(-0.75), wide.mul(0.85), enter)).mul(step(0.0001, progress));
  const side = abs(y);
  const mask = step(side, gap).mul(step(0.0001, open));
  // Le due metà della fascia si allontanano insieme al varco.
  const half = float(0.18);
  const inside = side.sub(gap);
  const band = step(0, inside).mul(step(inside, half)).mul(reached);
  const under = step(0, inside).mul(step(abs(y.sub(0.014)).sub(gap), half.add(0.012))).mul(reached);
  const edge = smoothstep(px.mul(4), px.mul(3), abs(inside.sub(half.sub(0.012)))).mul(band);
  const row = y.mul(70);
  const roll = hash(row.floor().add(200));
  const dash = step(0.62, roll).mul(step(abs(fract(row).sub(0.5)), 0.1)).mul(step(0.45, fract(x.mul(0.7).add(roll.mul(9)).sub(progress.mul(3)))));
  // Lastra: metatarso, due falangi, un'articolazione sola accesa.
  const bone = (from: number, to: number, thick: number): FloatNode => {
    const t = clamp(x.sub(from).div(to - from), 0, 1);
    const flare = abs(t.sub(0.5)).mul(2).pow(3).mul(thick * 0.55);
    return smoothstep(px, px.negate(), length(vec2(x.sub(mix(from, to, t)), y)).sub(flare.add(thick))) as unknown as FloatNode;
  };
  const bones = max(max(bone(-0.3, -0.03, 0.026), bone(0.045, 0.16, 0.021)), bone(0.21, 0.27, 0.018));
  const film = step(abs(x.add(y.mul(SLANT))), 0.42).mul(step(side, 0.13));
  const grid = max(step(fract(x.mul(22)), 0.04), step(fract(y.mul(22)), 0.04));
  const joint = smoothstep(0.062, 0.03, length(vec2(x.sub(0.008), y)));
  const plate = film.mul(smoothstep(0.16, 0.3, progress)).mul(smoothstep(0.66, 0.58, progress));
  const night = linear('#0B0C10');
  const crimson = linear('#C8102E');
  const xray = mix(mix(linear('#131A22'), linear('#2A3846'), grid), linear('#DCE9F2'), bones.mul(0.92));
  let tint = mix(night, linear('#5A1220'), dash) as unknown as Vec3Node;
  tint = mix(tint, xray, plate) as unknown as Vec3Node;
  tint = mix(tint, linear('#FFD400'), joint.mul(plate)) as unknown as Vec3Node;
  tint = mix(tint, crimson, edge) as unknown as Vec3Node;
  const alpha = max(band, under);
  return { mask: mask as unknown as FloatNode, front: vec4(mix(crimson, tint, band).mul(alpha), alpha) as unknown as THREE.Node<'vec4'> };
};
