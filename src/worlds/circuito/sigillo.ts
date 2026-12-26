import * as THREE from 'three/webgpu';
import { abs, clamp, dot, length, max, min, mix, positionWorld, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { NODE_ANGLE, U } from '../../engine/artifacts/createCircuito';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { SUN_SIDE } from './forme';
import { K, KEY, type Light } from './luce';
import { impulseAt } from './marchio';

/**
 * Il segno del circuito dentro la carta, grande quanto il marchio: dove la filigrana è sottile la luce passa.
 * Sta proprio nell'ombra della piastra, così in controluce si vede il marchio come in una radiografia.
 */

/** Quanto la carta in controluce è lontana dal marchio, in unità mondo e lungo l'azimut della luce: `VEIL` in `forme.ts`. */
const VEIL_FAR = 4.73 * K;
const AWAY = new THREE.Vector3(Math.sin(SUN_SIDE), 0, Math.cos(SUN_SIDE));

const F = (n: unknown): FloatNode => n as FloatNode;

/** `beat`: a che punto è l'impulso, lo stesso del marchio. */
export function createSeal(light: Light, beat: FloatNode) {
  /** Centro del segno sulla carta, e quanto è grande il marchio che lo proietta. */
  const at = uniform(new THREE.Vector3());
  const size = uniform(1);
  /** Quanto si vede, 0-1. */
  const amount = uniform(0);

  // Chi guarda sta dietro alla carta: la sua destra va verso −x.
  const hit = positionWorld.sub(at);
  const q = vec2(dot(hit, vec3(-AWAY.z, 0, AWAY.x)), hit.y).div(size.mul(U)) as unknown as Vec2Node;
  const disc = (x: number, y: number, r: number): FloatNode => F(length(q.sub(vec2(x, y))).sub(r));
  const square = (half: number, round: number): FloatNode => {
    const d = abs(q).sub(half - round);
    return F(length(max(d, 0)).add(min(max(d.x, d.y), 0)).sub(round));
  };
  // La C si apre tra i due nodi, lungo i raggi che li toccano.
  const arc = max(abs(length(q).sub(15)).sub(2.55), q.x.mul(Math.sin(NODE_ANGLE)).sub(abs(q.y).mul(Math.cos(NODE_ANGLE))));
  const bar = length(q.sub(vec2(clamp(q.x, -1, 15), 0))).sub(1.55);
  const white = min(min(arc, disc(11.5, 9.6, 4.2)), min(bar, disc(-1, 0, 3.2)));
  // I bordi di una filigrana sono morbidi: la carta non è tagliata, è solo più sottile.
  const soft = (d: FloatNode): FloatNode => F(smoothstep(0.55, -0.55, d));
  const amber = soft(disc(11.5, -9.6, 4.3)).toVar();
  const letter = soft(F(white)).mul(amber.oneMinus());
  const fillet = smoothstep(0.75, 0.2, abs(square(27.8, 13.2))).mul(0.5);
  const impulse = impulseAt(F(q.x.mul(U)), F(q.y.mul(U)), beat);
  const lit = mix(vec3(1.3, 1.2, 1), light.mint.mul(0.75), light.night)
    .mul(letter.mul(impulse.mul(mix(0.35, 1.5, light.night)).add(0.72)).add(fillet))
    .add(light.amber.mul(amber).mul(mix(1.25, 1.7, light.night)))
    .mul(amount) as unknown as Vec3Node;
  /** Sotto al segno le frasi si fanno da parte. */
  const inside = F(smoothstep(4, -2, square(33, 17)).mul(amount));

  return {
    lit,
    inside,
    amount,
    /** Il segno sta dove cade l'ombra del marchio, che è in `mark`. */
    follow(mark: THREE.Vector3, scale: number): void {
      const far = (mark.dot(AWAY) + VEIL_FAR) / KEY.dot(AWAY);
      at.value.copy(mark).addScaledVector(KEY, -far);
      size.value = scale;
    },
  };
}

export type Seal = ReturnType<typeof createSeal>;
