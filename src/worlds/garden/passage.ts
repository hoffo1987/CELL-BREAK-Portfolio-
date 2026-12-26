import { abs, clamp, dot, float, floor, hash, max, mod, select, smoothstep, step, vec2, vec3, vec4 } from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldWipe } from '../../engine/worlds/types';

/** Cubi per altezza di schermo. */
const CELLS = 7.5;

/** Cubi visti di tre quarti che crescono dal basso, coprono la base e si ritirano scoprendo il giardino. */
export function cubeWipe(at: Vec2Node, progress: FloatNode): WorldWipe {
  const q = squareUv(at).mul(CELLS);
  const period = vec2(1, 1.7320508);
  const a = mod(q, period).sub(period.mul(0.5));
  const b = mod(q.sub(period.mul(0.5)), period).sub(period.mul(0.5));
  const inCell = select(dot(a, a).lessThan(dot(b, b)), a, b);
  const id = q.sub(inCell);
  const chance = hash(floor(id.x.mul(2).add(0.5)).mul(12.7).add(floor(id.y.mul(2).add(0.5)).mul(91.3)).add(5000));
  const up = clamp(float(0.5).sub(id.y.div(CELLS)), 0, 1);
  const k = clamp(progress.mul(1.95).sub(up.mul(0.65)).sub(chance.mul(0.3)), 0, 1);
  const grown = smoothstep(0, 0.42, k).mul(smoothstep(1, 0.58, k)).mul(1.04);
  const side = max(abs(inCell.x), abs(inCell.x).mul(0.5).add(abs(inCell.y).mul(0.8660254)));
  const covers = step(side, grown.mul(0.5)).mul(step(0.0001, grown));
  const isTop = step(inCell.y, abs(inCell.x).mul(-0.57735));
  const face = select(isTop.greaterThan(0.5), float(1), select(inCell.x.lessThan(0), float(0.74), float(0.5)));
  const white = vec3(0.93, 0.95, 1) as unknown as Vec3Node;
  const pink = vec3(0.95, 0.36, 0.5) as unknown as Vec3Node;
  const teal = vec3(0.04, 0.37, 0.3) as unknown as Vec3Node;
  const painted = select(chance.greaterThan(0.93), teal, select(chance.greaterThan(0.8), pink, white)).mul(face);
  return { mask: step(0.5, k) as unknown as FloatNode, front: vec4(painted.mul(covers), covers) as unknown as Vec4Node };
}
