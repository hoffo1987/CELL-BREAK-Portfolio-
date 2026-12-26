import * as THREE from 'three/webgpu';
import {
  cameraProjectionMatrix, distance, float, fract, hash, instanceIndex, length, max, mix, screenSize, sin, smoothstep, step, uv, varying, vec2, vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, glowThrough } from './aria';
import type { Keep } from './posa';
import { WIND } from './ripresa';

/** Ciò che sta nella luce: pulviscolo, semi, e due nuvolette di moscerini che ballano sopra l'erba. */

const MOTES = 160;
const GNATS = 72;
/** Dove ballano, sul set: davanti all'ulivo, tra la macchina da presa e il sole. */
const SWARMS = [[-0.3, -0.84, 1.1], [1.05, -0.74, 0.7]] as const;

/** `swell`: 0 = pulviscolo, 1 = le particelle grandi come stelle della versione bocciata. */
export function motes(air: Aria, swell: { value: number }, keep: Keep): THREE.Sprite {
  const material = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(3.17).add(n * 53.3)) as unknown as FloatNode;
  const home = vec2(seed(1).sub(0.5).mul(11), seed(2).mul(9).sub(4));
  const { force } = air.gustAt(home as unknown as Vec2Node);
  const drift = air.timeNode.mul(seed(3).mul(0.05).add(0.03)).add(force.mul(0.35));
  const wander = sin(air.timeNode.mul(seed(4).mul(0.6).add(0.3)).add(seed(5).mul(6.28)));
  const floating = vec3(
    fract(home.x.div(11).add(0.5).add(drift.mul(WIND.x * 0.4))).sub(0.5).mul(11),
    seed(6).pow(1.6).mul(3.1).sub(1.15).add(wander.mul(0.08)),
    fract(home.y.add(4).div(9).add(drift.mul(WIND.y * 0.4))).mul(9).sub(4),
  );
  // I moscerini: ognuno fa il suo otto, veloce, senza mai uscire dalla nuvoletta. La raffica li sposta tutti insieme.
  const isGnat = step(MOTES - 0.5, float(instanceIndex));
  const beat = air.timeNode.mul(seed(9).mul(1.6).add(1.5)).add(seed(10).mul(60));
  const dance = vec3(
    sin(beat).mul(0.13).add(sin(beat.mul(2.7).add(1)).mul(0.05)),
    sin(beat.mul(1.6).add(seed(11).mul(6))).mul(0.15).add(sin(beat.mul(3.9)).mul(0.03)),
    sin(beat.mul(1.3).add(2)).mul(0.12),
  ).mul(seed(12).mul(0.9).add(0.35));
  const swarm = mix(vec3(...SWARMS[0]), vec3(...SWARMS[1]), step(0.5, seed(13)));
  const blown = air.gustAt(swarm.xz as unknown as Vec2Node).force.mul(0.24);
  const spot = varying(mix(floating, swarm.add(dance).add(vec3(WIND.x, 0.1, WIND.y).mul(blown)), isGnat)) as unknown as Vec3Node;
  material.positionNode = spot;
  const isSeed = smoothstep(0.9, 0.92, seed(7));
  const wide = mix(mix(seed(8).mul(0.006).add(0.005), 0.016, isSeed), seed(8).mul(0.002).add(0.0036), isGnat).mul((swell as unknown as FloatNode).mul(7).add(1));
  // Più piccolo di due punti dello schermo sarebbe un pixel bianco e basta: da lontano si disegna largo sei e più fioco, con la stessa luce in tutto.
  const zoom = (cameraProjectionMatrix as unknown as { element(column: number): Vec4Node }).element(1).y;
  const least = distance(spot, air.eyeNode).mul(12).div(zoom.mul(screenSize.y));
  const drawn = max(wide, least);
  material.scaleNode = drawn as unknown as FloatNode;
  const spread = varying(wide.div(drawn).pow(2)) as unknown as FloatNode;
  const soft = smoothstep(0.05, 0.5, length(uv().sub(0.5))).oneMinus();
  // Davanti all'obiettivo un granello diventerebbe un disco grande come una moneta: lì si spegne.
  const near = smoothstep(mix(0.35, 0.9, isGnat), mix(1.3, 2.4, isGnat), distance(spot, air.eyeNode));
  // I moscerini si accendono solo quando l'ala prende il sole: a ogni istante se ne vede uno su tre.
  const wing = mix(1, smoothstep(0.35, 1, sin(beat.mul(4.1).add(seed(14).mul(6.3)))).mul(0.55), isGnat);
  const light = glowThrough(air, 7).mul(2.4).add(0.05).mul(wander.mul(0.35).add(0.65)).mul(spread).mul(varying(wing));
  // Quelle bocciate erano chiare comunque, anche senza sole dietro.
  const pale = vec3(0.6, 0.7, 1).mul(swell as unknown as FloatNode).mul(isGnat.oneMinus()).mul(wander.mul(0.3).add(0.7)).mul(0.5);
  material.colorNode = vec4(air.color.sun.mul(light).add(pale).mul(soft).mul(near), 1);
  const sprite = new THREE.Sprite(material);
  sprite.count = MOTES + GNATS;
  sprite.frustumCulled = false;
  return sprite;
}
