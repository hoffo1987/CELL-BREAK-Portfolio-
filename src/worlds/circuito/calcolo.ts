import { abs, add, atan, cos, exp, float, floor, fract, max, min, mix, pow, select, sin, smoothstep, sqrt } from 'three/tsl';
import type { FloatNode } from '../../engine/worlds/types';

/**
 * Le operazioni con cui sono scritte le forme della carta (`forme.ts`), in due versioni: con i nodi per la scheda video e con i numeri per la mano.
 * Così la formula è una sola, e la striscia che si tocca è proprio quella che si vede.
 */
export interface Calc<N> {
  add(a: N | number, b: N | number, c?: N | number, d?: N | number): N;
  sub(a: N | number, b: N | number): N;
  mul(a: N | number, b: N | number, c?: N | number): N;
  div(a: N | number, b: N | number): N;
  min(a: N | number, b: N | number): N;
  max(a: N | number, b: N | number): N;
  mix(a: N | number, b: N | number, t: N): N;
  pow(a: N, b: number): N;
  sin(a: N): N;
  cos(a: N): N;
  atan(a: N): N;
  abs(a: N): N;
  sqrt(a: N): N;
  exp(a: N): N;
  floor(a: N): N;
  fract(a: N): N;
  /** Da 0 a 1 mentre `x` va da `a` a `b`, con partenza e arrivo morbidi. */
  ease(a: number, b: number, x: N): N;
  /** `x < edge ? yes : no`. */
  less(x: N, edge: N | number, yes: N | number, no: N | number): N;
  /** Sulla scheda video il valore si calcola una volta sola. */
  once(a: N): N;
}

type Loose = (...nodes: (FloatNode | number)[]) => FloatNode;
const F = (n: unknown): FloatNode => n as FloatNode;
const N = (n: FloatNode | number): FloatNode => F(float(n as number));

export const withNodes: Calc<FloatNode> = {
  add: (a, b, c, d) => (add as Loose)(...[a, b, c, d].filter((n) => n !== undefined)),
  sub: (a, b) => F(N(a).sub(b)),
  mul: (a, b, c) => F(c === undefined ? N(a).mul(b) : N(a).mul(b).mul(c)),
  div: (a, b) => F(N(a).div(b)),
  min: min as unknown as Loose,
  max: max as unknown as Loose,
  mix: (a, b, t) => F(mix(N(a), N(b), t)),
  pow: (a, b) => F(pow(a, b)),
  sin: (a) => F(sin(a)),
  cos: (a) => F(cos(a)),
  atan: (a) => F(atan(a)),
  abs: (a) => F(abs(a)),
  sqrt: (a) => F(sqrt(a)),
  exp: (a) => F(exp(a)),
  floor: (a) => F(floor(a)),
  fract: (a) => F(fract(a)),
  ease: (a, b, x) => F(smoothstep(a, b, x)),
  less: (x, edge, yes, no) => F(select(x.lessThan(edge), N(yes), N(no))),
  once: (a) => F(a.toVar()),
};

export const withNumbers: Calc<number> = {
  add: (a, b, c = 0, d = 0) => a + b + c + d,
  sub: (a, b) => a - b,
  mul: (a, b, c = 1) => a * b * c,
  div: (a, b) => a / b,
  min: (a, b) => (a < b ? a : b),
  max: (a, b) => (a > b ? a : b),
  mix: (a, b, t) => a + (b - a) * t,
  pow: Math.pow,
  sin: Math.sin,
  cos: Math.cos,
  atan: Math.atan,
  abs: Math.abs,
  sqrt: Math.sqrt,
  exp: Math.exp,
  floor: Math.floor,
  fract: (a) => a - Math.floor(a),
  ease(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  },
  less: (x, edge, yes, no) => (x < edge ? yes : no),
  once: (a) => a,
};
