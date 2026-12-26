import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import {
  abs, acesFilmicToneMapping, clamp, cos, dot, float, Fn, fract, If, length, Loop, max, min, mix, screenCoordinate,
  sin, smoothstep, sqrt, step, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, WorldBuffers } from '../../engine/worlds/types';

/**
 * L'obiettivo: bagliore, tono, e due cose che si accendono solo dove servono, la messa a fuoco nei primi piani e i raggi
 * che passano dal torii. Stanno nella passata finale, così non ne costano un'altra.
 */

const BLADES = 24;
/** Prima, qualche assaggio largo dice quanto è grande la macchia più grande lì attorno. */
const SCOUTS = 6;
/** Raggio massimo della sfocatura, in altezze di schermo. */
const WIDEST = 0.017;
const RAYS = 14;
const GOLDEN = 2.399963;
/** Di quanto dev'essere più vicino un punto per stare davanti a un altro: sotto, sono la stessa superficie. */
const NEARER = 1.04;

export function createLens(exposure: FloatNode, bloomPower: FloatNode, sun: Vec3Node, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const u = {
    /** Distanza a fuoco in unità, e quanto si apre il diaframma: 0 = tutto nitido. */
    focus: uniform(8),
    aperture: uniform(0),
    /** Posto dell'astro sullo schermo, 0-1, e forza dei raggi. */
    star: uniform(new THREE.Vector2(0.5, 0.5)),
    rays: uniform(0),
    aspect: uniform(1.78),
  };

  const compose = ({ source, uv, color, depth }: WorldBuffers): Vec3Node => {
    /** Quanto è sfocato un punto a quella distanza, in altezze di schermo. */
    const blurOf = (away: FloatNode): FloatNode => {
      const off = abs(float(1).div(u.focus).sub(float(1).div(max(away, 0.05))));
      return clamp(off.mul(u.focus).mul(u.aperture), 0, 1).mul(WIDEST) as unknown as FloatNode;
    };

    const focused = Fn(() => {
      const sum = vec3(color(uv).rgb).toVar();
      If(u.aperture.greaterThan(0.002), () => {
        const away = depth(uv).toVar();
        const own = blurOf(away as unknown as FloatNode).toVar();
        const weight = float(1).toVar();
        const veil = vec4(0).toVar();
        // Ogni pixel comincia da un angolo suo: con lo stesso per tutti, degli spigoli netti si vedrebbero tante copie.
        const first = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189)).mul(Math.PI * 2).toVar();
        const spot = (angle: FloatNode, radius: FloatNode): Vec2Node =>
          uv.add(vec2(cos(angle), sin(angle)).mul(radius).div(vec2(u.aspect, 1))) as unknown as Vec2Node;
        // Ciò che sta davanti può colare fin qui; ciò che sta dietro no. Il cerchio è grande quanto serve, così gli assaggi non si sprecano.
        const widest = own.toVar();
        Loop(SCOUTS, ({ i }) => {
          const there = depth(spot(float(i).mul((Math.PI * 2) / SCOUTS).add(first) as unknown as FloatNode, float(WIDEST * 0.6) as unknown as FloatNode)).toVar();
          widest.assign(max(widest, blurOf(there as unknown as FloatNode).mul(step(there, away))));
        });
        Loop(BLADES, ({ i }) => {
          // Una spirale ad angolo aureo riempie il cerchio senza disegnare righe.
          const n = float(i).add(0.5);
          const radius = sqrt(n.div(BLADES)).mul(widest).toVar();
          const at = spot(n.mul(GOLDEN).add(first) as unknown as FloatNode, radius as unknown as FloatNode);
          const there = depth(at).toVar();
          const blur = blurOf(there as unknown as FloatNode).toVar();
          const front = step(there.mul(NEARER), away).toVar();
          // Lo sfondo non deve colare sopra a ciò che è a fuoco davanti.
          const share = smoothstep(radius.mul(0.72), radius, mix(min(blur, own), blur, front).add(0.0001)).toVar();
          const taste = vec4(color(at).rgb, 1).mul(share).toVar();
          veil.addAssign(taste.mul(front));
          sum.addAssign(taste.rgb.mul(front.oneMinus()));
          weight.addAssign(share.mul(front.oneMinus()));
        });
        sum.divAssign(weight);
        // Ciò che sta davanti copre per quanti assaggi l'hanno preso: metà lungo il suo bordo, quasi niente un petalo lontano dal suo centro.
        sum.assign(mix(sum, veil.rgb.div(max(veil.a, 0.001)), clamp(veil.a.mul(2 / BLADES), 0, 1)));
      });
      If(u.rays.greaterThan(0.002), () => {
        // Dal punto verso l'astro: dove il cielo è chiaro la luce si accumula, dove c'è una cosa si interrompe.
        const way = u.star.sub(uv).div(RAYS).mul(0.94);
        const light = float(0).toVar();
        Loop(RAYS, ({ i }) => {
          const n = float(i).add(1);
          const at = uv.add(way.mul(n)) as unknown as Vec2Node;
          const bright = color(at).rgb.toVar();
          const open = step(30, depth(at));
          light.addAssign(open.mul(smoothstep(0.35, 1.5, max(bright.r, bright.b))).mul(float(1).sub(n.div(RAYS + 6))));
        });
        const spread = length(uv.sub(u.star).mul(vec2(u.aspect, 1)));
        sum.addAssign(sun.mul(light.div(RAYS)).mul(u.rays).mul(smoothstep(1.2, 0.1, spread)));
      });
      return sum;
    });
    const glow = keep(bloom(source, bloomPower as unknown as number, 0.6, 0.85)) as unknown as THREE.TextureNode;
    return acesFilmicToneMapping((focused() as unknown as Vec3Node).add(glow.rgb), exposure) as unknown as Vec3Node;
  };

  return { u, compose };
}

export type Lens = ReturnType<typeof createLens>;
