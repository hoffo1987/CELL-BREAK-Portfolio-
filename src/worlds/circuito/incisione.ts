import {
  abs,
  atan,
  clamp,
  cos,
  exp,
  float,
  fwidth,
  length,
  log,
  max,
  mix,
  normalLocal,
  positionLocal,
  sin,
  smoothstep,
  step,
  transformNormalToView,
  vec2,
  vec3,
} from 'three/tsl';
import { U } from '../../engine/artifacts/createCircuito';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { STRIPS } from './forme';

/**
 * Il metallo sotto allo smalto, lavorato come il quadrante di un orologio: raggi incisi a vortice, due per ogni striscia.
 * La superficie resta liscia. È il fondo che cambia luce quando il marchio gira, e da vicino la piastra non è più una tinta piatta.
 */

const F = (n: unknown): FloatNode => n as FloatNode;

const RAYS = STRIPS * 2;
/** Quanto piegano le facce di un solco, come tangente dell'angolo. */
const SLOPE = 0.24;
/** Il connettore sul retro: dov'è, e la quota oltre la quale c'è solo lui. */
const PLUG = [8, -10] as const;
const PLUG_TOP = -6.95 * U;
/** Un dente ogni 0,72 punti del marchio, in radianti per punto. */
const TEETH = (Math.PI * 2) / 0.72;

/** `isPlate` e `isCopper` valgono 1 sulle due materie incise. */
export function createEngraving(isPlate: FloatNode, isCopper: FloatNode) {
  const at = positionLocal;
  const p = at.xy.div(U) as unknown as Vec2Node;
  const pixel = length(fwidth(p));
  /** Un solco stretto quanto due pixel farebbe un disegno falso: prima di arrivarci si spegne. */
  const legible = (radiansPerUnit: FloatNode): FloatNode => F(smoothstep(2.2, 0.9, pixel.mul(radiansPerUnit)));

  // I raggi scivolano di lato allontanandosi dal centro, e un'onda li fa oscillare: è lei a disegnare gli anelli di luce.
  const r = max(length(p), 1);
  const lean = cos(r.mul(0.6)).mul(0.3).add(0.35);
  const steep = lean.mul(lean).add(1).sqrt();
  const ray = atan(p.y, p.x).add(log(r).mul(0.35)).add(sin(r.mul(0.6)).mul(0.5).div(r)).mul(RAYS);
  const out = p.div(r);
  const across = vec2(out.y.negate(), out.x).add(out.mul(lean)).div(steep);
  const flat = smoothstep(0.6, 0.95, abs(normalLocal.z));
  const cut = flat.mul(legible(F(float(RAYS).div(r).mul(steep)))).mul(isPlate);

  // Il connettore: una fessura da cui escono le strisce, e due file di denti che le serrano.
  const q = p.sub(vec2(...PLUG));
  const [beside, above] = [abs(q.x), abs(q.y)];
  const isPlug = step(at.z, PLUG_TOP).mul(isCopper);
  const within = smoothstep(7.5, 7.2, beside);
  const slot = smoothstep(0.95, 0.65, above).mul(within);
  const jaws = smoothstep(0.95, 1.25, above).mul(smoothstep(3.7, 3.4, above)).mul(within).mul(legible(float(TEETH) as unknown as FloatNode));
  const rim = exp(above.sub(4.4).div(0.22).pow2().negate()).max(exp(beside.sub(7.75).div(0.18).pow2().negate())).mul(0.6);

  const tilt = across
    .mul(clamp(sin(ray).mul(2.4), -1, 1).mul(cut))
    .add(vec2(clamp(sin(q.x.mul(TEETH)).mul(2), -1, 1).mul(jaws).mul(isPlug).mul(1.6), 0))
    .mul(SLOPE);
  return {
    normal: transformNormalToView(normalLocal.add(vec3(tilt, 0)).normalize()) as unknown as Vec3Node,
    /** In fondo ai solchi lo smalto è più spesso, e nel connettore arriva meno luce. */
    depth: F(
      mix(1, cos(ray).mul(0.16).add(0.84), cut).mul(
        mix(1, mix(1, cos(q.x.mul(TEETH)).mul(0.3).add(0.7), jaws).mul(max(slot, rim).oneMinus().mul(0.94).add(0.06)), isPlug),
      ),
    ),
    /**
     * Sul retro la corrente arriva col cavo: accende la fessura e dal connettore si allarga nelle piste.
     * `beat` sono i secondi del giro; `charge` va da 0, di giorno, a 1: più luce, e più scia dietro all'impulso.
     */
    traces(beat: FloatNode, charge: FloatNode): FloatNode {
      const lag = beat.mul(26).sub(length(q));
      const trail = step(0, lag).mul(exp(max(lag, 0).mul(-0.16))).mul(charge.mul(0.45).add(0.1));
      const run = exp(lag.mul(lag).mul(-0.5)).add(trail).mul(step(at.z, -5 * U)).mul(isCopper);
      const spill = max(slot, exp(max(above.sub(0.9), 0).mul(-0.9)).mul(within).mul(0.22)).mul(0.5);
      return F(mix(run, spill, isPlug).mul(mix(0.9, 2.2, charge)));
    },
  };
}
