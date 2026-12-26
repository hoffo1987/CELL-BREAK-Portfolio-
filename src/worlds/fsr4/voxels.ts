import * as THREE from 'three/webgpu';
import { dot, floor, fract, hash, length, max, mix, normalize, step, vec2, vec3 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { Brick } from './bricks';
import { BLOCKS, HUB, LAMP, LAMPS, PAINT, SHADE, SUN, SUN_AT } from './diorama';

/**
 * La scena dentro le lastre, costruita davvero: le stesse scatole che disegna `diorama.ts`, più ciò che dalla sua camera non si vedeva.
 * Qui ci sono i mattoni, la loro luce e il raggio che li tocca. Le misure sono quelle del diorama.
 */

type Rgb = readonly [number, number, number];

/** Che cos'è un mattone, nel suo numero `b`. */
export const KIND = { plain: 0, soil: 1, lit: 2 } as const;
/** Lato di una cella di terreno e altezza di un gradone. */
const CELL = 0.9;
const STEP = 0.45;
const FLOOR = -2 * STEP;
/** Quadretti della grana per unità. */
const GRAIN = 8;

const paint = (slot: keyof typeof PAINT): Rgb => PAINT[slot]!;
const span = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, tint: Rgb, b: number = KIND.plain): Brick => ({
  at: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
  size: [x1 - x0, y1 - y0, z1 - z0],
  tint,
  b,
});
/** Numeri sparsi ma sempre uguali. */
export const dice = (i: number): number => {
  const v = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/** Una colonna di terra con la sua zolla d'erba. */
const terrain = (x: number, z: number, steps: number): Brick[] => {
  const top = steps * STEP;
  const [x0, x1, z0, z1] = [x - CELL / 2, x + CELL / 2, z - CELL / 2, z + CELL / 2];
  return [span(x0, x1, top - 0.17, top, z0, z1, paint('tint3')), span(x0, x1, FLOOR - 0.6, top - 0.17, z0, z1, paint('copper'), KIND.soil)];
};

/** Collina, prato e casa continuano oltre il fotogramma: da dentro ci si gira, e il mondo non deve finire. */
function beyond(): Brick[] {
  const list: Brick[] = [];
  for (let k = -3; k < 13; k++) {
    for (let i = -8; i < 7; i++) {
      const isKnown = i >= 0 && k >= 0 && k < 7;
      if (isKnown || (i > 5 && k > 7) || (k < 0 && i > 3)) continue;
      const ridge = 8.4 - Math.abs(k - 6) * 1.15 - Math.max(0, i) * 1.05 + Math.min(0, i) * 0.35;
      list.push(...terrain(-5.85 + i * CELL, 2.6 - k * CELL, Math.max(k < 0 ? -2 : -1, Math.round(ridge + dice(i * 31 + k * 7) * 1.4 - 0.7))));
    }
  }
  const steel = paint('steel');
  const blue = paint('accent');
  // Il cortile verso chi guarda e verso destra, col muro e il ballatoio che proseguono.
  for (let i = 0; i < 11; i++) {
    for (let k = -4; k < 4; k++) {
      if (k >= 0 && i <= 4) continue;
      const top = FLOOR + ((k & 1) === (i & 1) ? 0.02 : 0);
      list.push(span(0.45 + i * 1.6, 2.02 + i * 1.6, FLOOR - 0.5, top, 3.03 - (k + 1) * 1.6, 3 - k * 1.6, steel));
    }
  }
  list.push(span(9, 19, FLOOR - 0.4, 4.25, -4.6, -3.2, paint('body')), span(9, 19, 4.25, 4.45, -4.7, -3.05, steel));
  list.push(span(9, 19, 1.62, 1.82, -3.2, -1.15, blue), span(9, 19, 2.68, 2.82, -1.3, -1.17, blue));
  for (const x of [9.82, 12.06, 14.3, 16.54]) {
    list.push(span(x - 0.12, x + 0.12, FLOOR, 1.62, -1.45, -1.21, blue), span(x - 0.07, x + 0.07, 1.82, 2.68, -1.3, -1.17, blue));
  }
  for (const x of [6.4, 9.9, 13.4]) {
    for (const [y0, y1] of [[2.95, 3.75], [-0.1, 0.95]] as const) list.push(span(x, x + 1.5, y0, y1, -3.22, -3.12, paint('cream'), KIND.lit));
  }
  // Sotto il ballatoio: due casse e un tubo lungo il muro, per chi ci passa accanto.
  list.push(span(6.1, 6.95, FLOOR, FLOOR + 0.7, -2.9, -2.1, paint('secondary')), span(6.3, 6.8, FLOOR + 0.7, FLOOR + 1.14, -2.8, -2.3, paint('cream')));
  list.push(span(1.2, 9, 1.34, 1.46, -3.12, -3, paint('gunmetal')));
  return list;
}

/** Ciuffi d'erba e qualche fiore sulle zolle: è il dettaglio che un fotogramma piccolo perde per primo. */
function tufts(ground: readonly Brick[]): Brick[] {
  const list: Brick[] = [];
  ground.forEach(({ at, size }, i) => {
    const top = at[1] + size[1] / 2;
    for (let n = 0; n < 3; n++) {
      const seed = i * 5 + n;
      if (dice(seed) < 0.42) continue;
      const x = at[0] + (Math.round(dice(seed + 0.3) * 6) / 6 - 0.5) * 0.72;
      const z = at[2] + (Math.round(dice(seed + 0.6) * 6) / 6 - 0.5) * 0.72;
      const tall = 0.1 + Math.round(dice(seed + 0.9) * 3) * 0.045;
      list.push({ at: [x, top + tall / 2, z], size: [0.05, tall, 0.05], tint: [0.27, 0.42, 0.07] });
      if (dice(seed + 0.2) < 0.8) continue;
      list.push({ at: [x, top + tall + 0.04, z], size: [0.12, 0.09, 0.12], tint: paint(dice(seed + 0.7) > 0.5 ? 'chalk' : 'secondary') });
    }
  });
  return list;
}

const fromBlock = ({ at, size, slot, tilt, isLit }: (typeof BLOCKS)[number]): Brick => {
  return { at, size, turn: tilt, tint: paint(slot), b: isLit ? KIND.lit : slot === 'copper' ? KIND.soil : KIND.plain };
};
const still = BLOCKS.filter((block) => !block.isBlade).map(fromBlock);
const more = beyond();
const isGround = ({ tint, size }: Brick): boolean => tint === PAINT.tint3 && size[0] === size[2];

/** Tutto ciò che sta fermo, ognuno con l'altezza della sua cima. I ciuffi stanno in fondo: il raggio non li guarda. */
export const SOLID: readonly Brick[] = [...still, ...more].map((brick) => ({ ...brick, a: brick.at[1] + brick.size[1] / 2 }));
export const SCENERY: readonly Brick[] = [...SOLID, ...tufts(SOLID.filter(isGround))];
/** Le quattro pale, attorno al loro perno. */
export const BLADES: readonly Brick[] = BLOCKS.filter((block) => block.isBlade).map((block) => {
  const brick = fromBlock(block);
  return { ...brick, at: [brick.at[0] - HUB[0], brick.at[1] - HUB[1], brick.at[2] - HUB[2]] as const };
});

/** Nuvole a blocchi, ferme: danno al cielo una distanza. */
export const CLOUDS: readonly Brick[] = Array.from({ length: 22 }, (_, i) => {
  const wide = 2 + Math.floor(dice(i * 3) * 4);
  return {
    at: [-34 + dice(i * 7 + 1) * 68, 13 + Math.floor(dice(i * 5 + 2) * 3) * 1.6, -36 + dice(i * 11 + 4) * 22] as const,
    size: [wide * 1.6, 0.8, (1 + Math.floor(dice(i * 13) * 3)) * 1.6] as const,
  };
});

const rgb = (c: Rgb): Vec3Node => vec3(...c) as unknown as Vec3Node;

/** La luce del diorama, la stessa di `colorAt`: il sole basso sulla collina, il cortile in ombra con due lampade. Più la grana dei blocchi. */
export function daylight(at: Vec3Node, normal: Vec3Node, tint: Vec3Node, kind: FloatNode, top: FloatNode): Vec3Node {
  const n = normalize(normal);
  // Ogni faccia è fatta di quadretti, un po' più chiari o più scuri: si contano nel piano in cui la faccia sta.
  const flat = mix(mix(at.xy, at.zy, step(0.5, n.x.abs())), at.xz, step(0.5, n.y.abs()));
  const spot = floor(flat.mul(GRAIN).add(vec2(0.01)));
  const grain = hash(spot.x.add(500).mul(3).add(spot.y.add(500).mul(1571)));
  // L'erba scende dalle zolle a denti, ognuno lungo quanto gli pare.
  const drip = floor(hash(spot.x.add(700).mul(11)).mul(3)).add(1).div(GRAIN);
  const isGrass = max(step(top.sub(at.y), drip).mul(step(n.y.abs(), 0.5)), step(0.5, n.y)).mul(step(0.5, kind)).mul(step(kind, 1.5));
  const own = mix(tint, rgb(PAINT.tint3!), isGrass).mul(grain.mul(0.3).add(0.83));
  const isShaded = step(-0.35, at.x).mul(step(at.y, at.x.mul(-0.16).add(2.75)));
  const sun = max(dot(n, rgb(SUN_AT)), 0).mul(isShaded.oneMinus());
  const sky = n.y.mul(0.16).add(n.z.mul(0.05)).add(0.2);
  const lamp = LAMPS.reduce<FloatNode>((sum, { at: place, power }) => {
    const to = rgb(place).sub(at);
    const far = length(to).add(0.05);
    return sum.add(max(dot(n, to).div(far), 0.12).mul(power).div(far.mul(far).mul(0.8).add(0.35))) as unknown as FloatNode;
  }, vec3(0).x as unknown as FloatNode);
  const lit = own.mul(rgb(SUN).mul(sun).mul(1.25).add(rgb(SHADE).mul(sky)).add(rgb(LAMP).mul(lamp)));
  return mix(lit, rgb(LAMP).mul(1.5), step(1.5, kind)) as unknown as Vec3Node;
}

/** Una lampada da posare: cornice, vetro acceso e una faccia più chiara dell'altra, perché da vicino resti un cubo. `local` va da -0,5 a 0,5. */
export function lantern(local: Vec3Node, normal: Vec3Node): Vec3Node {
  const far = local.abs();
  // Su una faccia una misura è sempre al massimo: quando lo è anche un'altra si è vicini al bordo.
  const rim = (from: number): FloatNode => step(1.5, step(from, far.x).add(step(from, far.y)).add(step(from, far.z))) as unknown as FloatNode;
  const glass = rgb(LAMP).mul(mix(1.75, 1.3, rim(0.25)));
  const face = mix(mix(1, 0.74, step(0.5, normal.x.abs())), 1.12, step(0.5, normal.y));
  return mix(glass, vec3(0.25, 0.1, 0.012), rim(0.375)).mul(face) as unknown as Vec3Node;
}

/** Un numero diverso per ogni mattone, dal suo centro. */
export const seedOf = (center: Vec3Node): FloatNode => fract(dot(center, vec3(0.7548, 0.5698, 0.3141)).mul(7.31)) as unknown as FloatNode;

export interface Touch {
  index: number;
  /** Quanto è lontano lungo il raggio. */
  far: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

/** Il primo mattone dritto incontrato dal raggio. Riempie `out` e dice se c'è: niente geometrie, solo scatole. */
export function touch(list: readonly Brick[], count: number, { origin, direction }: THREE.Ray, out: Touch): boolean {
  out.far = Infinity;
  for (let i = 0; i < count; i++) {
    const { at, size, turn } = list[i]!;
    if (turn) continue;
    let near = -Infinity;
    let end = Infinity;
    let axis = 0;
    let side = 1;
    for (let k = 0; k < 3; k++) {
      const o = origin.getComponent(k) - at[k]!;
      const d = direction.getComponent(k) || 1e-9;
      const half = size[k]! / 2;
      const enter = (-Math.sign(d) * half - o) / d;
      if (enter > near) {
        near = enter;
        axis = k;
        side = -Math.sign(d);
      }
      end = Math.min(end, (Math.sign(d) * half - o) / d);
    }
    if (near <= 0 || near > end || near >= out.far) continue;
    out.far = near;
    out.index = i;
    out.normal.set(0, 0, 0).setComponent(axis, side);
  }
  if (out.far === Infinity) return false;
  out.point.copy(direction).multiplyScalar(out.far).add(origin);
  return true;
}
