import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, clamp, cos, dot, float, floor, fract, hash, int, length, max, mix, normalize, positionLocal, positionWorld, pow, reflect, sin,
  smoothstep, step, transformNormalToView, uniform, uniformArray, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { CubeList, sphereAt } from './cubes';
import type { Garden } from './forge';
import { CELL, MID } from './grid';
import { K } from './kinds';
import { FALLS, POND } from './land';
import type { Matter } from './matter';
import { hash3, randomFrom } from './noise';
import type { Sky } from './sky';

/** Lo stagno: acqua a tessere che si inclinano una per una, sette carpe vere che ci nuotano sotto, le briciole che le chiamano. */

const FISH = 7;
const CRUMBS = 6;
const RINGS = 4;
const BODIES = FISH + CRUMBS;
/** Quota del pelo dell'acqua, in cubi. */
const SURFACE = POND.level + 1 - 0.28;

/** Livree: corpo, macchie, quanto sono fitte. */
const COATS = [
  ['f6f1e6', 'e2502a', 0.42],
  ['f2a03a', 'ffd27a', 0.3],
  ['fbf7ee', '22242c', 0.36],
  ['d8431f', 'f7f1e4', 0.22],
  ['f6e9c8', 'e87a2c', 0.5],
  ['3a3f4c', 'e8b738', 0.2],
  ['ffffff', 'e0432b', 0.12],
] as const;
/** Mezza larghezza e altezza della carpa lungo il corpo, dal muso alla coda. */
const PROFILE = [0.62, 1, 1.12, 1.05, 0.84, 0.6, 0.4, 0.86] as const;

export function createPond(garden: Garden, matter: Matter, sky: Sky, time: FloatNode, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const group = new THREE.Group();
  /** Anelli sull'acqua: x, z, secondi, forza. */
  const rings = Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, 99, 0));
  const ringNodes = uniformArray(rings, 'vec4');
  const thaw = uniform(1);

  // ---------------------------------------------------------------- acqua
  const cube = positionLocal.div(CELL).add(vec3(0, MID, 0)) as unknown as Vec3Node;
  const cell = floor(cube.xz) as unknown as Vec2Node;
  const middle = cell.add(0.5) as unknown as Vec2Node;
  const chance = hash(int(cell.x.add(100)).add(int(cell.y.add(100)).mul(311)));
  /** Pendenza dell'acqua al centro di una tessera: onde lente più gli anelli. */
  const slope = ((): Vec2Node => {
    let tilt = vec2(
      sin(middle.x.mul(0.42).add(time.mul(1.5)).add(middle.y.mul(0.2))).add(sin(middle.y.mul(0.63).sub(time.mul(1.1))).mul(0.7)),
      cos(middle.y.mul(0.38).add(time.mul(1.2)).sub(middle.x.mul(0.24))).add(sin(middle.x.mul(0.57).add(time.mul(1.7))).mul(0.6)),
    ).mul(0.05) as unknown as Vec2Node;
    for (let i = 0; i < RINGS; i++) {
      const ring = ringNodes.element(i) as unknown as Vec4Node;
      const away = middle.sub(ring.xy);
      const d = length(away);
      const front = d.sub(ring.z.mul(7));
      const wave = sin(front.mul(1.5)).mul(smoothstep(3.6, 0, abs(front))).mul(ring.w).mul(smoothstep(2.4, 0.2, ring.z));
      tilt = tilt.add(away.div(max(d, 0.4)).mul(wave).mul(0.32)) as unknown as Vec2Node;
    }
    return tilt;
  })();
  const jitter = vec2(chance.sub(0.5), fract(chance.mul(57)).sub(0.5)).mul(0.05);
  const normal = normalize(vec3(slope.x.add(jitter.x).mul(thaw), 1, slope.y.add(jitter.y).mul(thaw))) as unknown as Vec3Node;
  const view = normalize(cameraPosition.sub(positionWorld));
  const bounced = reflect(view.negate(), normal) as unknown as Vec3Node;
  const fresnel = pow(float(1).sub(clamp(dot(view, normal), 0, 1)), 3).mul(0.72).add(0.06);
  const glint = pow(max(dot(bounced, sky.u.star), 0), 180).mul(5).mul(sky.u.power.mul(0.3));
  const point = vec3(middle.x, floor(cube.y).add(0.6), middle.y) as unknown as Vec3Node;
  // Nel canale in alto e nel ruscello la schiuma corre a trattini verso il salto; nello stagno sta ferma.
  const inPond = length(vec2(middle.x.sub(POND.x).div(POND.rx + 2), middle.y.sub(POND.z).div(POND.rz + 2)));
  const stream = max(step(POND.level + 4, cube.y), smoothstep(0.94, 1.08, inPond));
  const dash = floor(vec2(cube.x, cube.z.sub(time.mul(thaw).mul(7)).div(2.4)));
  const running = step(hash(int(dash.x.add(200)).add(int(dash.y.add(9000)).mul(613))), 0.2).mul(stream);
  // La schiuma sta contro le rive e dove batte la cascata.
  const bank = matter.fullnessAt(point);
  const under = length(vec2(max(abs(middle.x.sub((FALLS.x0 + FALLS.x1 + 1) / 2)).sub(4), 0), max(middle.y.sub(FALLS.z + 3), 0)));
  const beat = hash(int(cell.x.add(100)).add(int(cell.y.add(100)).mul(311)).add(int(time.mul(5)).mul(7)));
  const churn = step(beat, smoothstep(8, 1, under).mul(0.85)).mul(thaw).mul(step(cube.y, POND.level + 4));
  const foam = clamp(step(0.3, bank).mul(step(chance, 0.4)).mul(0.5).add(churn).add(running.mul(0.62)), 0, 1);
  // Gelando diventa opaca e si riga di crepe bianche.
  const crack = step(abs(sin(middle.x.mul(0.31).add(sin(middle.y.mul(0.27)).mul(2.1))).add(sin(middle.y.mul(0.41)).mul(0.5))), 0.1).mul(float(1).sub(thaw));
  const inTile = abs(fract(cube.xz).sub(0.5));
  const seam = smoothstep(0.4, 0.5, max(inTile.x, inTile.y)).mul(0.1);
  const body = mix(matter.tintOf(K.acqua, chance as unknown as FloatNode), vec3(0.93, 0.98, 1), clamp(foam.add(crack.mul(0.7)), 0, 1))
    .mul(float(1).sub(seam))
    .mul(matter.veilOf(K.acqua));
  const surface = keep(new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, roughness: 0.22, metalness: 0 }));
  surface.normalNode = transformNormalToView(normal) as unknown as Vec3Node;
  surface.colorNode = vec4(body, 1) as unknown as Vec4Node;
  surface.opacityNode = clamp(mix(float(0.86), float(0.5), thaw).add(fresnel.mul(0.5)).add(foam.mul(0.5)), 0, 1) as unknown as FloatNode;
  surface.emissiveNode = sky
    .airAt(bounced)
    .mul(fresnel)
    .add(sky.u.sun.mul(glint))
    .add(body.mul(matter.lampAt(vec3(middle.x, POND.level + 2, middle.y) as unknown as Vec3Node)).mul(0.7)) as unknown as Vec3Node;
  const water = new THREE.BufferGeometry();
  water.setAttribute('position', new THREE.BufferAttribute(garden.water.position, 3));
  water.setIndex(new THREE.BufferAttribute(garden.water.index, 1));
  const sheet = new THREE.Mesh(keep(water), surface);
  sheet.receiveShadow = true;
  sheet.renderOrder = 1;
  group.add(sheet);

  // ---------------------------------------------------------------- carpe e briciole
  const cubes = new CubeList();
  for (let f = 0; f < FISH; f++) {
    const [coat, spots, share] = COATS[f]!;
    const size = 0.86 + hash3(f, 1, 0, 601) * 0.34;
    PROFILE.forEach((half, i) => {
      const s = (3.4 - i) * size;
      const isTail = i === PROFILE.length - 1;
      for (const side of isTail ? [0] : [-0.5, 0.5]) {
        const hex = hash3(f, i, side * 2, 602) < share ? spots : coat;
        cubes.add(s, 0, side * half, hex, f, isTail ? 0.62 : half * 1.02 * size);
      }
    });
    for (const side of [-1, 1]) cubes.add(1.5 * size, -0.2, side * 1.25 * size, coat, f, 0.6 * size);
  }
  for (let i = 0; i < CRUMBS; i++) cubes.add(0, 0, 0, i % 2 ? 'e8c98a' : 'd9a95c', FISH + i, 0.62);
  /** Di ogni corpo: x, y, z in cubi e direzione; poi fase del nuoto, vivacità, misura. */
  const places = Array.from({ length: BODIES }, () => new THREE.Vector4());
  const moods = Array.from({ length: BODIES }, () => new THREE.Vector4(0, 0, 1, 0));
  const at = attribute<'vec4'>('at', 'vec4');
  const paint = attribute<'vec4'>('paint', 'vec4');
  const who = int(paint.w.add(0.5));
  const place = uniformArray(places, 'vec4').element(who) as unknown as Vec4Node;
  const mood = uniformArray(moods, 'vec4').element(who) as unknown as Vec4Node;
  // Il corpo ondeggia dalla testa alla coda, sempre di più.
  const toTail = clamp(float(3.4).sub(at.x).div(7), 0, 1);
  const wag = sin(mood.x.sub(toTail.mul(3.4))).mul(toTail.mul(toTail).mul(1.7).add(0.12)).mul(mood.y);
  const local = vec3(at.x, at.y, at.z.add(wag)).add(positionLocal.mul(vec3(1.02, 1, 1)).mul(at.w));
  const [c, s] = [cos(place.w), sin(place.w)];
  const fish = keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0 }));
  fish.positionNode = place.xyz
    .sub(vec3(0, MID, 0))
    .add(vec3(local.x.mul(c).sub(local.z.mul(s)), local.y, local.x.mul(s).add(local.z.mul(c))).mul(mood.z))
    .mul(CELL) as unknown as Vec3Node;
  fish.colorNode = vec4(varying(paint.rgb).mul(matter.veilOf()), 1) as unknown as Vec4Node;
  const school = new THREE.Mesh(keep(cubes.geometry()), fish);
  school.geometry.boundingSphere = sphereAt(POND.x, POND.level, POND.z, POND.rx + 4);
  group.add(school);

  const isWater = (x: number, z: number): boolean => garden.solids.isola.get(Math.floor(x), POND.level, Math.floor(z)) === K.acqua;
  const random = randomFrom(607);
  const swimmers = Array.from({ length: FISH }, (_, i) => ({
    x: POND.x + (random() - 0.5) * 16,
    z: POND.z + (random() - 0.5) * 10,
    heading: random() * 6.28,
    speed: 3,
    phase: random() * 6,
    turn: 0,
    wait: random() * 3,
    size: 1 + (i % 3) * 0.08,
  }));
  const crumbs = Array.from({ length: CRUMBS }, () => ({ x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, left: 0 }));
  let nextRing = 0;

  const ripple = (x: number, z: number, power: number): void => {
    rings[nextRing]!.set(x, z, 0, power);
    nextRing = (nextRing + 1) % RINGS;
  };

  /** Una briciola cade, si ferma sul pelo dell'acqua e lì aspetta qualcuno. */
  const sink = (i: number, dt: number): void => {
    const crumb = crumbs[i]!;
    if (crumb.left <= 0) {
      moods[FISH + i]!.z = 0;
      return;
    }
    if (crumb.y > SURFACE) {
      crumb.vy -= 60 * dt;
      crumb.y += crumb.vy * dt;
      if (crumb.y <= SURFACE) {
        crumb.y = SURFACE;
        ripple(crumb.x, crumb.z, 0.75);
      }
    }
    crumb.left -= dt;
    places[FISH + i]!.set(crumb.x, crumb.y + 0.1, crumb.z, i);
    moods[FISH + i]!.set(0, 0, Math.min(1, crumb.left * 3), 0);
  };

  /** La briciola che una carpa preferisce: la più vicina, con un gusto diverso per ognuna. -1 se non ne vede. */
  const choose = (i: number): number => {
    const me = swimmers[i]!;
    let goal = -1;
    let near = 26;
    for (let c = 0; c < CRUMBS; c++) {
      const crumb = crumbs[c]!;
      if (crumb.left <= 0 || crumb.y > SURFACE + 0.1) continue;
      const d = Math.hypot(crumb.x - me.x, crumb.z - me.z) + ((c + i) % 3) * 2;
      if (d >= near) continue;
      near = d;
      goal = c;
    }
    return goal;
  };

  /** Chi vede una briciola ci va; gli altri girano a caso, e nessuno sta fermo contro la riva. */
  const swim = (i: number, dt: number, cold: number): void => {
    const me = swimmers[i]!;
    const goal = choose(i);
    let wish = me.heading;
    let pace = (2.2 + (i % 3) * 0.8) * (1 - cold * 0.75);
    if (goal >= 0) {
      const crumb = crumbs[goal]!;
      wish = Math.atan2(crumb.z - me.z, crumb.x - me.x);
      pace = 11;
      if (Math.hypot(crumb.x - me.x, crumb.z - me.z) < 3.4) {
        crumb.left = 0;
        ripple(crumb.x, crumb.z, 1);
        me.wait = 0.4;
      }
    } else {
      me.wait -= dt;
      if (me.wait < 0) {
        me.wait = 1.2 + random() * 3;
        me.turn = (random() - 0.5) * 1.5;
      }
      wish += me.turn;
    }
    for (let look = 5.5; look > 2; look -= 2.5) {
      if (isWater(me.x + Math.cos(me.heading) * look, me.z + Math.sin(me.heading) * look)) continue;
      wish = Math.atan2(POND.z - me.z, POND.x - me.x);
      pace = Math.max(pace * 0.8, 2);
    }
    const off = Math.atan2(Math.sin(wish - me.heading), Math.cos(wish - me.heading));
    me.heading += off * Math.min(1, dt * (goal >= 0 ? 5 : 1.6));
    me.speed += (pace - me.speed) * Math.min(1, dt * 2.4);
    const x = me.x + Math.cos(me.heading) * me.speed * dt;
    const z = me.z + Math.sin(me.heading) * me.speed * dt;
    if (isWater(x, z)) {
      me.x = x;
      me.z = z;
    }
    me.phase += dt * (1.6 + me.speed * 0.95);
    places[i]!.set(me.x, SURFACE - 1.5 - (i % 3) * 0.55 + Math.sin(me.phase * 0.21 + i) * 0.25, me.z, me.heading);
    moods[i]!.set(me.phase, 0.45 + Math.min(1, me.speed * 0.09), me.size, 0);
  };

  return {
    group,
    thaw,
    /** Un pugno di briciole in un punto dell'acqua, in cubi. */
    feed(x: number, z: number): void {
      crumbs.forEach((crumb, i) => {
        crumb.x = x + (random() - 0.5) * 5;
        crumb.z = z + (random() - 0.5) * 5;
        crumb.y = SURFACE + 5 + i * 1.4;
        crumb.vy = 0;
        crumb.left = 5 + random() * 2;
      });
      ripple(x, z, 0.5);
    },
    update(dt: number): void {
      const cold = 1 - thaw.value;
      for (let i = 0; i < RINGS; i++) rings[i]!.z += dt;
      for (let i = 0; i < CRUMBS; i++) sink(i, dt);
      for (let i = 0; i < FISH; i++) swim(i, dt, cold);
    },
    reset(): void {
      for (const crumb of crumbs) crumb.left = 0;
      for (const ring of rings) ring.set(0, 0, 99, 0);
    },
  };
}
