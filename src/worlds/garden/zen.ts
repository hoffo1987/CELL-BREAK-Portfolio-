import * as THREE from 'three/webgpu';
import {
  attribute, clamp, distance, float, length, max, min, mix, modelViewMatrix, normalize, normalLocal, positionLocal, smoothstep, step, texture,
  transformNormalToView, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { manyCubes, perCube, sphereAt, stair } from './cubes';
import type { Garden } from './forge';
import { CELL, LAWN, MID } from './grid';
import { K } from './kinds';
import { ZEN } from './land';
import type { Matter } from './matter';
import { hash3 } from './noise';
import { MOUNDS } from './places';
import { BED, createRake, HALF, TINE } from './rake';
import type { Sky } from './sky';

/**
 * La ghiaia del giardino zen: quattro grani per lato di cubo, ognuno con la sua altezza. Le altezze stanno in una tessitura, così ogni grano
 * vede quelli accanto e i solchi prendono la luce come solchi veri. Il rastrello è trainato dalla mano come un carretto: le curve vengono
 * pulite anche se la mano trema, e attorno alle pietre lascia cerchi.
 */

const FINE = 4;
const GRAIN = 1 / FINE;
/** Altezze di un grano, in cubi: fondo del solco, cresta, e la ghiaia spianata. */
const [LOW, CREST, FLAT] = [0.06, 0.74, 0.5];
/** Quanto la testa resta indietro rispetto alla mano. */
const ROPE = 1.3;
/** Quanto la testa sta lontana dal muschio e dalla cornice: i denti di fuori ci passano sopra. */
const MARGIN = 1.4;
const [COLS, ROWS] = [(ZEN.x1 - ZEN.x0 + 1) * FINE, (ZEN.z1 - ZEN.z0 + 1) * FINE];
/** Dopo quanti secondi senza rastrellare arriva il vento a spianare, e quanto ci mette ad attraversare. */
const QUIET = 26;
const GUST_SECONDS = 1.5;

/** L'altezza della ghiaia a `side` cubi dalla linea di un dente: creste tonde, solchi stretti. */
const furrow = (side: number): number => LOW + (CREST - LOW) * Math.abs(Math.sin((side / TINE) * Math.PI));

/** Come l'ha lasciata chi c'era prima: cerchi attorno alle pietre e passate dritte, l'ultima interrotta a metà. */
const LAST = { x: 52.5, z: 25.5, turn: Math.PI / 2 };
function drawn(x: number, z: number): number {
  let ring = 99;
  for (const mound of MOUNDS) ring = Math.min(ring, Math.hypot(x - mound.x, z - mound.z) - mound.r);
  if (ring < TINE * 3) return furrow(ring - TINE / 2);
  const isDone = x < LAST.x - HALF || (x < LAST.x + HALF && z < LAST.z);
  return isDone ? furrow(x - LAST.x) : FLAT;
}

/** `isStill`: il tempo non scorre, quindi ogni grano arriva subito alla sua altezza. */
export function createZen(
  garden: Garden, matter: Matter, sky: Sky, time: FloatNode, thaw: FloatNode, isStill: boolean, keep: <T extends { dispose(): void }>(thing: T) => T,
) {
  const group = new THREE.Group();
  // ---------------------------------------------------------------- i grani
  /** Per ogni grano: altezza di prima, altezza nuova, istante in cui comincia a cambiare, e il suo caso (0 = lì non c'è ghiaia). */
  const levels = new Float32Array(COLS * ROWS * 4);
  const spots: number[] = [];
  for (let k = 0; k < ROWS; k++)
    for (let i = 0; i < COLS; i++) {
      if (garden.solids.isola.get(ZEN.x0 + Math.floor(i / FINE), LAWN - 1, ZEN.z0 + Math.floor(k / FINE)) !== 0) continue;
      levels[(k * COLS + i) * 4 + 3] = 0.05 + hash3(i, 0, k, 711) * 0.95;
      spots.push(i, k);
    }
  const map = keep(new THREE.DataTexture(levels, COLS, ROWS, THREE.RGBAFormat, THREE.FloatType));

  /** Il punto sotto la mano (x, z) e quanto si vede. */
  const near = uniform(new THREE.Vector3());
  const grain = attribute<'vec2'>('spot', 'vec2');
  const spot = grain.add(0.5).mul(GRAIN).add(vec2(ZEN.x0, ZEN.z0));
  const grainAt = (far: Vec2Node): Vec4Node => texture(map, grain.add(far).add(0.5).div(vec2(COLS, ROWS))).level(float(0)) as unknown as Vec4Node;
  /** L'altezza di un grano adesso: chi è stato rastrellato fa un saltino e si posa. */
  const topOf = (one: Vec4Node): FloatNode => {
    const since = time.sub(one.z);
    const kick = smoothstep(0, 0.09, since).mul(smoothstep(0.34, 0.09, since)).mul(0.3);
    return mix(one.x, one.y, smoothstep(0, 0.2, since)).add(kick).add(one.w.sub(0.5).mul(0.05)) as unknown as FloatNode;
  };
  const self = grainAt(vec2(0, 0) as unknown as Vec2Node);
  const touched = smoothstep(2.6, 0.4, distance(spot, near.xy)).mul(near.z);
  const own = topOf(self);
  /** Accanto a un grano che non c'è si resta alla propria altezza. */
  const beside = (x: number | FloatNode, z: number | FloatNode): FloatNode => {
    const one = grainAt(vec2(x as number, z as number) as unknown as Vec2Node);
    return mix(own, topOf(one), step(0.01, one.w)) as unknown as FloatNode;
  };
  const [east, west, south, north] = [beside(1, 0), beside(-1, 0), beside(0, 1), beside(0, -1)];

  const isWall = float(1).sub(normalLocal.y);
  const next = mix(south, east, normalLocal.x);
  const [high, low] = [max(own, next), min(own, next)];
  const height = mix(own, mix(high, low, positionLocal.y.negate()), isWall);
  const gravel = keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0, side: THREE.DoubleSide }));
  gravel.positionNode = vec3(spot.x.add(positionLocal.x.mul(GRAIN)), height.add(BED - MID), spot.y.add(positionLocal.z.mul(GRAIN))).mul(CELL) as unknown as Vec3Node;

  // Da lontano i solchi sono più fitti dei pixel: si spianano, o farebbero un tremolio.
  const isClose = smoothstep(4.4, 2.2, modelViewMatrix.mul(vec4(spot.x.mul(CELL), 0, spot.y.mul(CELL), 1)).z.negate());
  const slope = vec2(east.sub(west), south.sub(north)).div(GRAIN * 2).mul(isClose);
  const face = mix(vec3(0, 1, 0), normalLocal.mul(step(next, own).mul(2).sub(1)), isWall);
  const round = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
  gravel.normalNode = varying(transformNormalToView(normalize(mix(face, round, 0.8)))).normalize() as unknown as Vec3Node;

  // Una cresta fa ombra nel solco dietro di lei: con la luce bassa del tramonto si vede da lontano.
  const { key } = sky.u;
  const flat = max(length(key.xz), 0.001);
  const above = (far: number): FloatNode => {
    const towards = key.xz.div(flat).mul(far);
    return beside(towards.x as unknown as FloatNode, towards.y as unknown as FloatNode).sub(own).sub(key.y.div(flat).mul(far * GRAIN)) as unknown as FloatNode;
  };
  const shadow = smoothstep(0, 0.3, max(above(1.6), above(3.2)));
  // Quanto cielo vede: meno in fondo ai solchi e ai piedi di una parete. Guardando la ghiaia di sbieco si vedono quasi solo le pareti: se non
  // si scurissero in fretta, un solco che corre nel verso della luce sparirebbe.
  const foot = high.sub(height).mul(2.4).add(smoothstep(0.05, 0.3, high.sub(low)).mul(0.3)).mul(isWall);
  const open = own.sub(east.add(west).add(south).add(north).div(4)).mul(3).add(0.72).sub(foot);
  const tone = varying(clamp(open.sub(shadow.mul(0.42)), 0, 1).sub(0.62).mul(isClose).add(0.62));

  const chance = varying(self.w);
  const stone = matter.tintOf(K.ghiaia, chance as unknown as FloatNode).mul(0.8);
  const shade = matter.tintOf(K.solcoGhiaia, chance as unknown as FloatNode).mul(vec3(0.24, 0.235, 0.27));
  const snow = mix(vec3(0.16, 0.27, 0.5), vec3(0.82, 0.88, 0.97), tone);
  const albedo = mix(snow, mix(shade, stone, tone), thaw).mul(matter.veilOf(K.ghiaia, K.solcoGhiaia));
  gravel.colorNode = vec4(albedo, 1) as unknown as Vec4Node;
  gravel.emissiveNode = albedo
    .mul(matter.lampAt(vec3(varying(spot.x), BED + 1.6, varying(spot.y)) as unknown as Vec3Node))
    .add(albedo.mul(varying(touched)).mul(0.14)) as unknown as Vec3Node;
  const cells = keep(manyCubes(keep(stair()), { spot: perCube(spots, 2) }));
  cells.boundingSphere = sphereAt((ZEN.x0 + ZEN.x1 + 1) / 2, BED, (ZEN.z0 + ZEN.z1 + 1) / 2, 19);
  const bed = new THREE.Mesh(cells, gravel);
  bed.receiveShadow = true;

  const rake = createRake(garden, matter, isStill, keep);
  group.add(bed, rake.mesh);

  // ---------------------------------------------------------------- la mano
  /** Dove tira la mano, dov'è la testa del rastrello e verso dove va. */
  const hand = { x: LAST.x, z: LAST.z };
  const head = { x: LAST.x, z: LAST.z, turn: LAST.turn };
  /** Da dove è partito quando la mano l'ha chiamato, e il verso che si vede girare. */
  const start = { x: 0, z: 0, turn: 0 };
  let shownTurn = LAST.turn;
  let isHeld = false;
  /** Il primo passo dopo la presa sceglie il verso. */
  let isFresh = false;
  /** Secondi dall'ultimo solco; -1 se non c'è niente da spianare. */
  let quiet = -1;
  /** Vero da quando il vento ha spianato tutto a quando qualcuno rastrella di nuovo. */
  let isBare = false;
  let hop = 0;
  let traveled = 0;
  let isNear = false;

  const set = (at: number, to: number, from: number): void => {
    if (levels[at + 3] === 0 || levels[at + 1] === to) return;
    levels[at] = levels[at + 1]!;
    levels[at + 1] = to;
    levels[at + 2] = isStill ? -9 : from;
    map.needsUpdate = true;
  };

  const restore = (): void => {
    for (let k = 0; k < ROWS; k++)
      for (let i = 0; i < COLS; i++) {
        const at = (k * COLS + i) * 4;
        levels[at] = levels[at + 1] = drawn(ZEN.x0 + (i + 0.5) * GRAIN, ZEN.z0 + (k + 0.5) * GRAIN);
        levels[at + 2] = -9;
      }
    map.needsUpdate = true;
    quiet = -1;
    hop = 0;
    isBare = isHeld = isNear = false;
    Object.assign(head, LAST);
    shownTurn = LAST.turn;
    rake.lay(head.x, head.z, head.turn);
    // Un secondo di caduta, tutto in una volta: chi arriva lo trova già sdraiato.
    for (let i = 0; i < 60; i++) rake.update(1 / 60, false, false);
  };
  restore();

  /** Segna i grani sotto i denti: solo quelli all'altezza della testa, a `side` cubi dal centro. */
  const press = (now: number): void => {
    const [dx, dz] = [Math.cos(head.turn), Math.sin(head.turn)];
    const reach = Math.ceil((HALF + 0.5) * FINE);
    const ci = Math.floor((head.x - ZEN.x0) * FINE);
    const ck = Math.floor((head.z - ZEN.z0) * FINE);
    for (let k = Math.max(0, ck - reach); k <= Math.min(ROWS - 1, ck + reach); k++)
      for (let i = Math.max(0, ci - reach); i <= Math.min(COLS - 1, ci + reach); i++) {
        const x = ZEN.x0 + (i + 0.5) * GRAIN - head.x;
        const z = ZEN.z0 + (k + 0.5) * GRAIN - head.z;
        const side = z * dx - x * dz;
        if (Math.abs(x * dx + z * dz) < 0.3 && Math.abs(side) < HALF) set((k * COLS + i) * 4, furrow(side), now);
      }
  };

  /** Dove finisce davvero la testa se la si porta lì: fuori dalle isole di muschio e dentro la cornice. */
  const free = { x: 0, z: 0 };
  const settle = (x: number, z: number): void => {
    for (let i = 0; i < MOUNDS.length; i++) {
      const mound = MOUNDS[i]!;
      const off = Math.hypot(x - mound.x, z - mound.z) || 1;
      const least = mound.r + MARGIN;
      if (off >= least) continue;
      x = mound.x + ((x - mound.x) / off) * least;
      z = mound.z + ((z - mound.z) / off) * least;
    }
    free.x = THREE.MathUtils.clamp(x, ZEN.x0 + MARGIN, ZEN.x1 + 1 - MARGIN);
    free.z = THREE.MathUtils.clamp(z, ZEN.z0 + MARGIN, ZEN.z1 + 1 - MARGIN);
  };
  const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

  /** Un passetto della testa verso la mano. Restituisce quanto si è mossa. */
  const advance = (step: number): number => {
    const far = Math.hypot(hand.x - head.x, hand.z - head.z) || 1;
    settle(head.x + ((hand.x - head.x) / far) * step, head.z + ((hand.z - head.z) / far) * step);
    const { x, z } = free;
    const moved = Math.hypot(x - head.x, z - head.z);
    if (moved < 0.004) return 0;
    head.turn += wrap(Math.atan2(z - head.z, x - head.x) - head.turn) * (isFresh ? 1 : Math.min(1, moved * 1.4));
    head.x = x;
    head.z = z;
    isFresh = false;
    return moved;
  };

  return {
    group,
    get isMoving(): boolean {
      return isHeld || hop > 0 || rake.isMoving;
    },
    get isBare(): boolean {
      return isBare;
    },
    /** Da lontano di ogni grano si disegna solo la cima: i fianchi sono più piccoli di un pixel. */
    look(isClose: boolean): void {
      cells.setDrawRange(0, isClose ? Infinity : 6);
    },
    /** La mano sfiora la ghiaia, o se ne va. */
    hover(x: number, z: number, isOver: boolean): void {
      isNear = isOver;
      if (isOver) near.value.set(x, z, near.value.z);
    },
    /** La mano afferra: il rastrello si alza e le salta sotto. */
    grab(x: number, z: number): void {
      Object.assign(start, { x: head.x, z: head.z, turn: shownTurn });
      settle(x, z);
      Object.assign(hand, { x, z });
      Object.assign(head, free);
      isHeld = isFresh = true;
      hop = isStill ? 0 : 1;
    },
    pull(x: number, z: number): void {
      hand.x = THREE.MathUtils.clamp(x, ZEN.x0 - 2, ZEN.x1 + 3);
      hand.z = THREE.MathUtils.clamp(z, ZEN.z0 - 2, ZEN.z1 + 3);
    },
    drop(): void {
      isHeld = false;
      rake.lay(head.x, head.z, head.turn);
    },
    /** Il vento attraversa il giardino e spiana tutto, grano per grano. */
    smooth(now: number): void {
      for (let k = 0; k < ROWS; k++)
        for (let i = 0; i < COLS; i++) {
          const at = (k * COLS + i) * 4;
          set(at, FLAT, now + (i / COLS) * GUST_SECONDS + levels[at + 3]! * 0.35);
        }
      quiet = -1;
      isBare = true;
    },
    restore,
    /** Vero quando ha fatto abbastanza strada da farsi sentire. */
    update(dt: number, now: number): 'graffia' | 'vento' | 'posato' | null {
      let news: 'graffia' | 'vento' | 'posato' | null = null;
      near.value.z += ((isNear && !isHeld ? 1 : 0) - near.value.z) * Math.min(1, dt * 9);
      hop = Math.max(0, hop - dt * 5);
      if (isHeld && hop < 0.25) {
        const gap = Math.hypot(hand.x - head.x, hand.z - head.z);
        // La testa segue la mano solo quando il manico è teso, un passetto per volta.
        const way = Math.max(0, gap - ROPE) * (isStill ? 1 : Math.min(1, dt * 22));
        const steps = Math.ceil(way / 0.2);
        for (let i = 0; i < steps; i++) {
          const moved = advance(way / steps);
          if (moved < 0.004) break;
          traveled += moved;
          press(now);
          quiet = 0;
          isBare = false;
        }
        if (traveled > 5) {
          traveled = 0;
          news = 'graffia';
        }
      } else if (quiet >= 0) {
        quiet += dt;
        if (quiet > QUIET) news = 'vento';
      }
      if (rake.update(dt, isHeld, isNear)) news = 'posato';
      shownTurn += wrap(head.turn - shownTurn) * (isStill ? 1 : Math.min(1, dt * 20));
      // Il volo dal posto in cui stava alla mano, con un arco.
      const left = hop * hop * (3 - 2 * hop);
      const away = Math.min(1, Math.hypot(start.x - head.x, start.z - head.z) / 5);
      rake.place(
        head.x + (start.x - head.x) * left,
        BED + (isHeld ? 0.02 : 0.2) + Math.sin(hop * Math.PI) * (0.5 + away * 2.2),
        head.z + (start.z - head.z) * left,
        shownTurn,
      );
      return news;
    },
  };
}
