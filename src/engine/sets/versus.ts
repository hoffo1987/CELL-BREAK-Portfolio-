import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  dot,
  float,
  floor,
  fract,
  hash,
  instanceIndex,
  int,
  length,
  max,
  mix,
  mod,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  step,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
} from 'three/tsl';
import type { Side, VersusState } from '../../worlds/versus/lastra';
import { chamferRect, circlePoints, cylinder, extrude, torus } from '../artifacts/kit';
import { type FloatNode, type Vec2Node, type Vec3Node, writeCelAttribute } from '../celPipeline';
import type { SlotName } from '../palette';
import { clamp, random, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * VERSUS // ARCHIVE, "Il corridoio del caveau": una navata di cassetti montata come un libro a tunnel, chiusa da un portale
 * tondo che è il gemello gigante del quadrante sulla consolle. Sette lastre per lato, una per sede del gioco.
 * Due lame di luce, rossa e blu, si toccano sulla linea d'ottone sotto la consolle: a terra disegnano la V del titolo.
 */

const FLOOR = -2.2;
const TAU = Math.PI * 2;
const LUMA = vec3(0.2126, 0.7152, 0.0722);

/** La navata: mezza larghezza, quota a cui comincia la volta, parete di fondo, primo arco e passo tra gli archi. Il primo arco sta dietro al titolo. */
const NAVE = { half: 7.2, spring: 2.5, end: -18, arch: -4.9, step: 2.65, arches: 5 } as const;
const PORTAL = { y: 2.45, z: NAVE.end + 0.35, radius: 5.6 } as const;
/** Le due file: distanza dalla linea d'ottone, prima lastra, passo, quota del piedistallo. Le lastre si guardano, come prima di uno scontro. */
const FILE = { x: 4.4, z: -5, step: 1.9, count: 7, top: FLOOR + 0.4, yaw: 0.85 } as const;
const CARD = { w: 0.98, h: 1.5, t: 0.12 } as const;
const DRAWER = { w: 0.717, h: 0.68, rows: 6, sill: FLOOR + 0.36 } as const;

const SIDES = ['rossa', 'blu'] as const satisfies readonly Side[];
const SIGN = { rossa: -1, blu: 1 } as const;
const COLOR = { rossa: 'accent', blu: 'secondary' } as const satisfies Record<Side, SlotName>;

/** Le lamelle del portale hanno le proporzioni di quelle del quadrante: chi ha girato la ghiera le riconosce. */
const LEAF = { count: 8, scale: 14.2, offset: 0.022, curve: 1.94, pin: 0.238, throw: 0.455, tilt: 0.05 } as const;

type Point = readonly [number, number];

/** I nodi di TSL perdono il tipo a ogni passaggio: qui si dichiara cosa ne esce. */
const asFloat = (node: unknown): FloatNode => node as FloatNode;
const asVec2 = (node: unknown): Vec2Node => node as Vec2Node;
const asVec3 = (node: unknown): Vec3Node => node as Vec3Node;

// ------------------------------------------------------------------ sagome

/** Blocco smussato leggero: tiene la riga di luce sul bordo con un decimo dei triangoli di `box`. */
const block = (w: number, h: number, d: number, bevel = 0.03): THREE.BufferGeometry => {
  const x = w / 2 - bevel;
  const y = h / 2 - bevel;
  return extrude([[-x, -y], [x, -y], [x, y], [-x, y]], d, bevel);
};

/** I segni delle sette sedi, gli stessi della consolle, su una griglia 24 x 24 con y verso il basso. */
const on24 = (points: readonly Point[]): [number, number][] => points.map(([x, y]) => [(x - 12) / 24, (12 - y) / 24]);

function emblem(seat: number): THREE.BufferGeometry[] {
  const plate = (points: readonly Point[], holes: readonly (readonly Point[])[] = []): THREE.BufferGeometry => extrude(on24(points), 0.05, 0, holes.map(on24));
  const bar = (x: number, y: number, w: number, h: number): THREE.BufferGeometry => plate([[x, y + h], [x + w, y + h], [x + w, y], [x, y]]);
  switch (seat) {
    case 0:
      return [bar(4.6, 5, 3.4, 8), bar(8.4, 4, 3.4, 8), bar(12.2, 4, 3.4, 8), bar(16, 5, 3.4, 8), bar(4.6, 13.4, 11, 3.6), bar(6.4, 17.4, 11.4, 4.4)];
    case 1:
      return [plate([[14.4, 1.6], [4.2, 13.8], [10.4, 13.8], [9, 22.4], [19.8, 9.8], [13.2, 9.8]])];
    case 2: {
      const lid: Point[] = [];
      for (let i = 0; i <= 10; i++) lid.push([2 + i * 2, 12 + Math.sin((i / 10) * Math.PI) * 7]);
      for (let i = 9; i > 0; i--) lid.push([2 + i * 2, 12 - Math.sin((i / 10) * Math.PI) * 7]);
      const ring = (r: number): Point[] => circlePoints(r, 16, 12, 12);
      return [plate(lid, [ring(4.4)]), plate(ring(2.6))];
    }
    case 3:
      return [plate([[12, 2], [20, 5], [20, 11.4], [18.4, 15.8], [15.8, 19.2], [12, 22], [8.2, 19.2], [5.6, 15.8], [4, 11.4], [4, 5]], [[[11, 7], [13, 7], [13, 17], [11, 17]]])];
    case 4:
      return [plate([[6, 22], [18.6, 22], [18.6, 19.6], [17, 19], [18, 14.6], [17.4, 9.6], [15, 6], [11.6, 4.6], [9.4, 2.4], [9.2, 6], [5.6, 11], [5.4, 13.2], [7.4, 14.8], [10.2, 13.4], [12.4, 13.6], [9.6, 16.4], [8, 19], [6, 19.6]])];
    case 5: {
      const blade = (): THREE.BufferGeometry => extrude([[-0.045, -0.56], [0.045, -0.56], [0.045, -0.36], [0.17, -0.36], [0.17, -0.28], [0.055, -0.28], [0.055, 0.42], [0, 0.54], [-0.055, 0.42], [-0.055, -0.28], [-0.17, -0.28], [-0.17, -0.36], [-0.045, -0.36]], 0.05, 0);
      return [blade().rotateZ(0.72), blade().rotateZ(-0.72)];
    }
    default:
      return [plate([[2.4, 7], [7.4, 11.4], [12, 3.6], [16.6, 11.4], [21.6, 7], [19.4, 17.4], [4.6, 17.4]]), bar(4.6, 18.8, 14.8, 2.8)];
  }
}

/** Un arco della navata: due piedi e mezzo cerchio, visto di faccia. L'origine è il centro del cerchio. */
function archway(inner: number, outer: number, foot: number, depth: number, bevel: number): THREE.BufferGeometry {
  const points: [number, number][] = [[-outer, foot]];
  const arc = (r: number, from: number, to: number): void => {
    for (let i = 0; i <= 26; i++) {
      const a = from + ((to - from) * i) / 26;
      points.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
  };
  arc(outer, Math.PI, 0);
  points.push([outer, foot], [inner, foot]);
  arc(inner, 0, Math.PI);
  points.push([-inner, foot]);
  return extrude(points, depth, bevel);
}

const annulus = (outer: number, inner: number, depth: number, bevel = 0.03, segments = 64): THREE.BufferGeometry =>
  extrude(circlePoints(outer, segments), depth, bevel, [circlePoints(inner, segments)]);

/** Corona dentata, i denti verso fuori. */
function gear(tip: number, root: number, inner: number, teeth: number, depth: number): THREE.BufferGeometry {
  const rim: [number, number][] = [];
  for (let i = 0; i < teeth; i++) {
    for (const [k, r] of [[0.02, root], [0.14, tip], [0.5, tip], [0.62, root]] as const) {
      const a = ((i + k) / teeth) * TAU;
      rim.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
  }
  return extrude(rim, depth, 0.02, [circlePoints(inner, 56)]);
}

/** Lamella del diaframma, con la stessa curva di quelle del quadrante. */
function leaf(): THREE.BufferGeometry {
  const points: [number, number][] = [];
  for (let i = 0; i <= 14; i++) {
    const x = -0.175 + (i / 14) * 0.427;
    points.push([x, LEAF.offset + LEAF.curve * x * x]);
  }
  points.push([0.252, 0.27], [-0.175, 0.27]);
  return extrude(points, 0.006, 0);
}

/** Rovescia una superficie: le facce guardano verso l'interno. */
function insideOut(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  geometry.scale(-1, 1, 1);
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return geometry;
}

// ------------------------------------------------------------------ banco

type Rig = readonly [number, number, number, number];
/** Chi accetta solidi verniciati: un pezzo del kit o il banco. */
interface Paintable {
  add(geometry: THREE.BufferGeometry, slot: SlotName, place?: SetPlacement): unknown;
}

const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();

/**
 * Come `SetPiece.add`, ma il materiale lo decide chi chiama: serve dove cadono le lame di luce e dove i pezzi
 * si muovono nel vertex shader. `rig` finisce nell'attributo `aRig`.
 */
class Bench implements Paintable {
  private readonly pending: THREE.BufferGeometry[] = [];

  constructor(private readonly nextSeed: () => number) {}

  add(geometry: THREE.BufferGeometry, slot: SlotName, { at = [0, 0, 0], rot = [0, 0, 0], scale = 1, tone = 0, outline }: SetPlacement = {}, rig?: Rig): this {
    const size = typeof scale === 'number' ? ([scale, scale, scale] as const) : scale;
    matrix.compose(new THREE.Vector3(...at), quaternion.setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...size));
    geometry.applyMatrix4(matrix);
    writeCelAttribute(geometry, slot, outline ?? this.nextSeed(), 0, tone);
    const { count } = geometry.getAttribute('position');
    if (rig) {
      const data = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) data.set(rig, i * 4);
      geometry.setAttribute('aRig', new THREE.BufferAttribute(data, 4));
    }
    geometry.deleteAttribute('uv');
    if (!geometry.index) geometry.setIndex(Array.from({ length: count }, (_, i) => i));
    this.pending.push(geometry);
    return this;
  }

  /** Fonde tutto in una mesh dentro al pezzo dato. */
  into(piece: SetPiece, material: THREE.Material): THREE.Mesh {
    const merged = mergeGeometries(this.pending, false);
    for (const geometry of this.pending) geometry.dispose();
    this.pending.length = 0;
    return piece.mesh(merged, material);
  }
}

// ------------------------------------------------------------------ set

export function create(context: SetContext): HubSet {
  const { kit, materials, rig } = context;
  const rnd = random(14);
  const seed = (): number => kit.nextSeed();
  const palette = materials.uniforms;
  /** Portale: 0 chiuso, 1 spalancato. Chiavistelli: 0 nella cornice, 1 ritirati. */
  const open = uniform(0);
  const bolt = uniform(0);
  /** Quanto le lame di luce scivolano di lato, e mezza larghezza di ognuna: chi vince ne ha di più. */
  const drift = uniform(0);
  const reach = { rossa: uniform(0.86), blu: uniform(0.86) };
  /** Quante lastre di ogni fila mostrano il retro, 0-1: lo dice anche il riflesso. */
  const golden = { rossa: uniform(0), blu: uniform(0) };

  // ---------------------------------------------------------------- le due lame di luce
  // Un piano obliquo per lato, specchiato: parte dalla linea d'ottone sotto la consolle, sale sul muro e gira nella volta.
  const foot = new THREE.Vector3(0, FLOOR, -0.3);
  const atWall = new THREE.Vector3(NAVE.half, FLOOR, -7.6);
  const atVault = new THREE.Vector3(NAVE.half, NAVE.spring, -10.6);
  const tilt = new THREE.Vector3().crossVectors(atWall.clone().sub(foot), atVault.clone().sub(atWall)).normalize();
  const bladeAt = (at: Vec3Node, noise: FloatNode): FloatNode => {
    const off = dot(vec3(abs(at.x), at.y, at.z).sub(vec3(foot.x, foot.y, foot.z)), vec3(tilt.x, tilt.y, tilt.z)).sub(drift).add(noise.sub(0.5).mul(0.16));
    const half = mix(reach.rossa, reach.blu, step(0, at.x));
    const wide = float(1).sub(smoothstep(half, half.add(0.04), abs(off)));
    // Una scheggia staccata, come quelle del taglio della pagina.
    const sliver = float(1).sub(smoothstep(0.1, 0.13, abs(off.sub(half).sub(0.36))));
    return asFloat(max(wide, sliver));
  };
  const blue = kit.tone('secondary');
  const ruby = kit.tone('glow');
  const accentLight = dot(kit.tone('accent'), LUMA);
  /** Ciò che la lama tocca prende il suo colore e tiene il proprio chiaroscuro. */
  const inBlade = (color: Vec3Node, blade: FloatNode, x: FloatNode): Vec3Node => {
    const light = dot(color, LUMA).div(accentLight).clamp(0.12, 2.2);
    const lit = mix(mix(color, ruby.mul(light.mul(1.12)), 0.85), blue.mul(light.mul(1.1)), step(0, x));
    return asVec3(mix(color, lit, blade.mul(0.94)));
  };

  /** La vernice del kit con le lame addosso, e se serve coi pezzi mossi nel vertex shader. */
  const lacquer = (options: { bladed: boolean; position?: Vec3Node }): THREE.MeshBasicNodeMaterial => {
    const cel = attribute<'vec4'>('aCel', 'vec4');
    const slot = int(cel.x.add(0.5));
    const p = positionWorld;
    const blade = options.bladed ? asFloat(bladeAt(p, asFloat(kit.grain(asVec2(vec2(p.x.add(p.y).mul(0.3), p.z.mul(0.3)))).r)).toVar()) : null;
    const band = (bank: typeof palette.palLit, name: string): Vec3Node => {
      const color = asVec3(varying(materials.shift(asVec3(bank.element(slot)), asFloat(cel.w)), name));
      return blade ? inBlade(color, blade, asFloat(p.x)) : color;
    };
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = options.bladed ? 'versus-navata' : 'versus-meccanismo';
    if (options.position) material.positionNode = options.position;
    material.colorNode = materials.painted(band(palette.palLit, 'vNaveLit'), band(palette.palMid, 'vNaveMid'), band(palette.palShade, 'vNaveShade'));
    material.mrtNode = materials.layer('set', asFloat(varying(cel.y, 'vNaveSeed')));
    return kit.owns(material);
  };
  const stone = lacquer({ bladed: true });

  // ---------------------------------------------------------------- fondo
  kit.sky({ stops: [{ at: -1, slot: 'accent', tone: -0.6 }], rough: 0.12, soft: 0.06 });
  // I conci attorno al portale sporgono uno sì e uno no: da lontano è un sole di pietra, a gesso un colpo di scena.
  const end = kit.piece('fondo', { at: [0, 0, PORTAL.z], entrance: 'back', loose: 0.06 });
  const burst = new Bench(seed);
  const WEDGES = 28;
  for (let i = 0; i < WEDGES; i++) {
    const at = (k: number, r: number): [number, number] => [Math.cos(((i + k) / WEDGES) * TAU) * r, Math.sin(((i + k) / WEDGES) * TAU) * r];
    const proud = i % 2 === 0;
    burst.add(extrude([at(0.03, 5.45), at(0.03, 11), at(0.97, 11), at(0.97, 5.45)], 0.5, 0), 'accent', { at: [0, PORTAL.y, proud ? -0.1 : -0.36], tone: (proud ? -0.14 : -0.4) + rnd(-0.03, 0.03) });
  }
  for (let i = 0; i < 3; i++) burst.add(cylinder(6.4 - i * 0.55, 6.4 - i * 0.55, 0.26, 48, 0.03), i === 2 ? 'tint1' : 'accent', { at: [0, FLOOR + 0.13 + i * 0.25, 0], tone: -0.2 + i * 0.04 });
  burst.into(end, stone);

  // ---------------------------------------------------------------- pavimento lucido
  /** Il portale visto nel pavimento: le stesse corone, a macchie. */
  const portalTint = (at: Vec2Node): Vec3Node => {
    const r = asFloat(length(at));
    const wedge = step(0.5, fract(at.y.atan(at.x).div(TAU).mul(WEDGES / 2)));
    let color = asVec3(mix(kit.tone('accent', -0.4), kit.tone('accent', -0.14), wedge));
    const ring = (radius: FloatNode, tint: Vec3Node): void => {
      color = asVec3(mix(tint, color, smoothstep(radius.sub(0.05), radius.add(0.05), r)));
    };
    ring(asFloat(float(PORTAL.radius)), kit.tone('tint1', -0.12));
    ring(asFloat(float(4.95)), kit.tone('tint2', -0.2));
    ring(asFloat(float(4.15)), kit.tone('accent', -0.2));
    ring(asFloat(float(3.15)), kit.tone('tint2', -0.4));
    ring(asFloat(open.mul(3)), kit.tone('tint1', 0.55));
    return color;
  };
  /** Una lastra col suo piedistallo, vista allo specchio: `u` di traverso, `v` dal pavimento in su. */
  const slabTint = (u: FloatNode, v: FloatNode, face: Vec3Node, under: Vec3Node): Vec3Node => {
    const base = FILE.top - FLOOR + 0.03;
    const inside = (half: number, from: number, to: number): FloatNode => asFloat(step(abs(u), half).mul(step(from, v)).mul(step(v, to)));
    let color = asVec3(mix(under, kit.tone('body', 0.1), inside(0.5, -1, 0.3)));
    color = asVec3(mix(color, kit.tone('tint1', -0.1), inside(0.5, 0.3, 0.4)));
    color = asVec3(mix(color, face, inside(CARD.w / 2, base, base + CARD.h)));
    color = asVec3(mix(color, kit.tone('tint3', -0.1), inside(CARD.w / 2 - 0.1, base + 0.1, base + CARD.h - 0.36)));
    return asVec3(mix(color, face.mul(0.5), step(length(vec2(u, v.sub(base + 0.62))), 0.24)));
  };
  kit.ground(FLOOR, 'accent', {
    size: [24, 28],
    pattern: () => {
      const p = positionWorld;
      const { x, z } = p;
      const broad = kit.grain(asVec2(vec2(x.mul(0.13), z.mul(0.05)))).toVar();
      const right = step(0, x);

      // Scacchi di pietra: la fuga delle righe porta al portale.
      const tile = vec2(x, z).div(1.3);
      const checker = mod(floor(tile.x).add(floor(tile.y)), 2);
      const seam = fract(tile).sub(0.5).abs();
      const joint = step(0.488, max(seam.x, seam.y));
      const shade = hash(floor(tile.x).mul(13).add(floor(tile.y).mul(57)).add(400)).mul(0.12).add(0.94);
      const red = mix(kit.tone('accent', -0.16), kit.tone('accent', -0.34), checker);
      const cold = mix(kit.tone('accent', -0.3), kit.tone('accent', -0.46), checker);
      // Il buio sotto i piedistalli e lungo i muri li tiene attaccati a terra.
      const seat = floor(float(FILE.z).sub(z).div(FILE.step).add(0.5)).clamp(0, FILE.count - 1);
      const under = length(vec2(abs(x).sub(FILE.x).sub(right.mul(0.4).sub(0.2)), z.sub(float(FILE.z).sub(seat.mul(FILE.step))).add(0.1)));
      const ground = smoothstep(0.4, 0.95, under).mul(0.5).add(0.5).mul(smoothstep(NAVE.half - 0.2, NAVE.half - 1, abs(x)).mul(0.4).add(0.6));
      const slabs = asVec3(mix(red, cold, right).mul(shade).mul(joint.mul(-0.4).add(1)).mul(ground));

      // Lo specchio: il raggio rimbalza e incontra una lastra, un muro o il portale. Si calcola, non si disegna due volte.
      const ray = p.sub(cameraPosition).toVar();
      const ripple = kit.grain(asVec2(vec2(x.mul(0.5), z.mul(0.16)))).r.sub(0.5).toVar();
      const outward = step(0, ray.x).mul(2).sub(1).toVar();
      const dx = max(abs(ray.x), 0.001).mul(ripple.mul(0.3).add(1)).toVar();
      const dz = ray.z.min(-0.001);
      const climb = ray.y.negate().mul(ripple.mul(0.24).add(1)).toVar();
      const from = x.mul(outward).toVar();
      const toEnd = float(PORTAL.z).sub(z).div(dz).max(0);
      const toWall = float(NAVE.half).sub(from).div(dx).max(0).toVar();
      const wallAt = asVec3(vec3(outward.mul(NAVE.half), climb.mul(toWall).add(FLOOR), z.add(dz.mul(toWall))).toVar());
      const arch = step(0.8, fract(wallAt.z.sub(NAVE.arch - 0.26).div(NAVE.step)));
      const rows = step(0.1, fract(wallAt.y.sub(DRAWER.sill).div(DRAWER.h))).mul(0.24).add(0.76);
      const wall = asVec3(mix(kit.tone('accent', -0.36).mul(rows), kit.tone('accent', -0.1), arch));
      const litWall = inBlade(wall, bladeAt(wallAt, asFloat(float(0.5))), asFloat(outward));
      let mirror = asVec3(mix(portalTint(asVec2(vec2(from.add(dx.mul(toEnd)).mul(outward), climb.mul(toEnd).add(FLOOR - PORTAL.y)))), litWall, step(toWall, toEnd)));
      const face = asVec3(mix(mix(kit.tone('accent'), kit.tone('tint1'), golden.rossa), mix(blue, kit.tone('tint1'), golden.blu), step(0, outward)));
      const c = Math.cos(FILE.yaw);
      const s = Math.sin(FILE.yaw);
      const crossing = float(FILE.z).sub(z).sub(dz.mul(float(FILE.x).sub(from).div(dx))).div(FILE.step).toVar();
      // Prima la lastra dietro, poi quella davanti che la copre.
      for (const nearer of [1, 0]) {
        const i = floor(crossing).add(nearer).toVar();
        const cardZ = float(FILE.z).sub(i.mul(FILE.step));
        const t = float(FILE.x).sub(from).mul(-s).add(cardZ.sub(z).mul(c)).div(dx.mul(-s).add(dz.mul(c))).toVar();
        const u = from.add(dx.mul(t)).sub(FILE.x).mul(c).add(z.add(dz.mul(t)).sub(cardZ).mul(s));
        const real = step(-0.5, i).mul(step(i, FILE.count - 0.5)).mul(step(0, t)).mul(step(from, FILE.x));
        mirror = asVec3(mix(mirror, slabTint(asFloat(u), asFloat(climb.mul(t)), face, mirror), real));
      }
      const graze = float(1).sub(ray.y.abs().div(length(ray)));
      const gloss = pow(graze, 3).mul(0.7).mul(smoothstep(0.1, 0.55, broad.g).mul(0.35).add(0.65));
      const polished = asVec3(mix(slabs, mirror, gloss));

      // Le lame di luce, poi gli intarsi d'ottone che le separano.
      const bladed = inBlade(polished, bladeAt(p, asFloat(broad.r)), asFloat(x));
      const line = (distance: unknown, half: number): FloatNode => asFloat(float(1).sub(smoothstep(half, half + 0.018, abs(asFloat(distance)))));
      const r = length(vec2(x, z.add(0.1))).toVar();
      const angle = x.atan(z.add(0.1)).div(TAU);
      const ticks = step(abs(fract(angle.mul(28)).sub(0.5)), 0.07).mul(step(3.72, r)).mul(step(r, 3.95));
      const spine = max(line(x, 0.055), line(abs(x).sub(0.15), 0.014));
      const brass = max(max(line(r.sub(3.6), 0.06), line(r.sub(3.3), 0.018)), max(ticks, spine));
      const glint = kit.grain(asVec2(vec2(x.mul(0.05).add(kit.time.mul(0.012)), z.mul(0.05)))).a;
      return asVec3(mix(bladed, kit.tone('tint1').mul(glint.mul(0.5).add(0.72)), brass.mul(0.92)));
    },
  });

  // ---------------------------------------------------------------- archi: le pagine del libro a tunnel
  const legs = FLOOR - NAVE.spring;
  for (let i = 0; i < NAVE.arches; i++) {
    const piece = kit.piece(`arco-${i}`, { at: [0, FLOOR, NAVE.arch - i * NAVE.step], entrance: 'fold', delay: i * 0.07, loose: 0.12 });
    const arch = new Bench(seed);
    arch.add(archway(NAVE.half - 0.2, NAVE.half + 0.6, legs, 0.5, 0.04), 'accent', { at: [0, -legs, 0], tone: 0.02 });
    arch.add(archway(NAVE.half - 0.04, NAVE.half + 0.06, legs, 0.06, 0), 'tint1', { at: [0, -legs, 0.27], tone: -0.06 });
    for (const side of [-1, 1]) {
      arch.add(block(0.72, 0.44, 0.64, 0.04), 'tint1', { at: [side * (NAVE.half + 0.1), 0.22, 0.02], tone: -0.24 });
      arch.add(block(0.72, 0.26, 0.64, 0.04), 'tint1', { at: [side * (NAVE.half + 0.1), -legs - 0.1, 0.02], tone: -0.12 });
    }
    arch.into(piece, stone);
  }

  // ---------------------------------------------------------------- volta a cassettoni
  const vault = kit.piece('volta', { at: [0, NAVE.spring, 0], entrance: 'drop', delay: 0.12, loose: 0.08 });
  const coffers = new Bench(seed);
  const crown = NAVE.half + 0.42;
  coffers.add(insideOut(new THREE.CylinderGeometry(crown, crown, 16.4, 36, 1, true, Math.PI / 2, Math.PI)), 'accent', { at: [0, 0, -10.2], rot: [Math.PI / 2, 0, 0], tone: -0.6 });
  const PANELS = 11;
  for (let bay = 0; bay < NAVE.arches; bay++) {
    const z = NAVE.arch - (bay + 0.5) * NAVE.step;
    for (let j = 0; j < PANELS; j++) {
      const a = ((j + 0.5) / PANELS) * Math.PI;
      const r = NAVE.half + 0.32;
      coffers.add(new THREE.BoxGeometry((r * Math.PI) / PANELS - 0.44, 0.16, 1.72), 'accent', { at: [Math.cos(a) * r, Math.sin(a) * r, z], rot: [0, 0, a - Math.PI / 2], tone: -0.32 + rnd(-0.05, 0.05) });
      coffers.add(new THREE.CylinderGeometry(0.17, 0.22, 0.12, 8), 'tint1', { at: [Math.cos(a) * (r - 0.12), Math.sin(a) * (r - 0.12), z], rot: [0, 0, a + Math.PI / 2], tone: -0.1 });
    }
  }
  coffers.into(vault, stone);

  // ---------------------------------------------------------------- pareti di cassetti
  /** I cassetti che si aprono davvero, sulla parete di destra: campata, colonna, riga dal basso. */
  const PULLS = [
    { bay: 0, column: 1, row: 1 },
    { bay: 0, column: 2, row: 0 },
    { bay: 1, column: 1, row: 2 },
    { bay: 1, column: 2, row: 1 },
  ] as const;
  const cellAt = (bay: number, column: number, row: number): { y: number; z: number } => ({
    y: DRAWER.sill + (row + 0.5) * DRAWER.h,
    z: NAVE.arch - bay * NAVE.step - 0.25 - (column + 0.5) * DRAWER.w,
  });
  /** Un cassetto visto dal corridoio: frontale, maniglia, targhetta. Lontano, solo il frontale ha la sua linea. */
  const drawer = (into: Paintable, side: number, [x, y, z]: readonly [number, number, number], tone: number, outline?: number): void => {
    into.add(new THREE.BoxGeometry(0.1, DRAWER.h - 0.07, DRAWER.w - 0.07), 'accent', { at: [x, y, z], tone, outline });
    into.add(new THREE.BoxGeometry(0.07, 0.09, 0.28), 'tint1', { at: [x - side * 0.08, y - 0.14, z], tone: 0.02, outline });
    into.add(new THREE.BoxGeometry(0.03, 0.17, 0.36), 'tint3', { at: [x - side * 0.055, y + 0.12, z], tone: -0.12, outline });
  };
  /** Cartelle che spuntano da un cassetto aperto: riempiono `depth` a partire dal frontale. */
  const folders = (into: Paintable, side: number, [x, y, z]: readonly [number, number, number], depth: number, count: number): void => {
    for (let i = 0; i < count; i++) {
      const slot = (['tint3', 'accent', 'tint3', 'tint1', 'secondary'] as const)[i % 5]!;
      into.add(new THREE.BoxGeometry(0.04, DRAWER.h - 0.06 + rnd(0, 0.12), DRAWER.w - 0.2), slot, {
        at: [x + side * (0.12 + ((i + 0.5) / count) * depth), y + 0.09, z + rnd(-0.03, 0.03)],
        rot: [0, 0, side * rnd(-0.16, 0.1)],
        tone: -0.08,
      });
    }
  };
  for (const side of [-1, 1]) {
    const wall = kit.piece(side < 0 ? 'parete-rossa' : 'parete-blu', { entrance: side < 0 ? 'left' : 'right', delay: 0.05, loose: 0.1 });
    const bench = new Bench(seed);
    const x = side * (NAVE.half + 0.14);
    const plain = (w: number, h: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, 16);
    bench.add(plain(0.2, 5.2), 'accent', { at: [x + side * 0.14, FLOOR + 2.6, -10.2], tone: -0.62 });
    bench.add(plain(0.46, 0.34), 'accent', { at: [x, FLOOR + 0.17, -10.2], tone: -0.42 });
    bench.add(plain(0.42, 0.26), 'tint1', { at: [x, NAVE.spring - 0.12, -10.2], tone: -0.18 });
    for (let bay = -1; bay < NAVE.arches; bay++) {
      for (let column = 0; column < 3; column++) {
        for (let row = 0; row < DRAWER.rows; row++) {
          if (side > 0 && PULLS.some((p) => p.bay === bay && p.column === column && p.row === row)) continue;
          const { y, z } = cellAt(bay, column, row);
          const ajar = rnd() < 0.08 && row < 4 ? rnd(0.24, 0.5) : 0;
          drawer(bench, side, [x - side * (0.02 + ajar), y, z], -0.16 + rnd(-0.1, 0.07), bay > 1 ? seed() : undefined);
          if (ajar === 0) continue;
          for (const edge of [-1, 1]) bench.add(new THREE.BoxGeometry(ajar, DRAWER.h * 0.7, 0.04), 'accent', { at: [x - side * (ajar / 2 - 0.02), y - 0.06, z + edge * (DRAWER.w / 2 - 0.08)], tone: -0.4 });
          folders(bench, side, [x - side * ajar, y, z], ajar, 3);
        }
      }
    }
    // La rotaia della scala.
    bench.add(new THREE.CylinderGeometry(0.055, 0.055, 16, 8), 'tint1', { at: [side * (NAVE.half - 0.42), FLOOR + 4.26, -10.2], rot: [Math.PI / 2, 0, 0], tone: 0.1 });
    bench.into(wall, stone);
  }

  // ---------------------------------------------------------------- portale
  const door = kit.piece('portale', { at: [0, PORTAL.y, PORTAL.z], entrance: 'grow', delay: 0.16, loose: 0.1, tap: 'Gira il volantino' });
  const polar = (r: number, a: number, z: number): readonly [number, number, number] => [Math.cos(a) * r, Math.sin(a) * r, z];
  door.add(annulus(PORTAL.radius, 4.98, 0.5, 0.05, 72), 'tint1', { at: [0, 0, 0.05], tone: -0.14 });
  door.add(torus(PORTAL.radius - 0.04, 0.11, TAU, 72), 'tint1', { at: [0, 0, 0.28], tone: 0.12 });
  door.add(torus(5.02, 0.05, TAU, 64), 'tint1', { at: [0, 0, 0.3], tone: 0.2 });
  door.add(annulus(5.02, 3, 0.1, 0), 'accent', { at: [0, 0, -0.12], tone: -0.66 });
  for (let i = 0; i < 14; i++) {
    const a = Math.PI / 2 + ((i + 0.5) / 14) * TAU;
    door.add(block(1.04, 0.46, 0.12), 'rubber', { at: polar(5.3, a, 0.32), rot: [0, 0, a - Math.PI / 2] });
    const b = a + Math.PI / 14;
    door.add(cylinder(0.12, 0.14, 0.12, 10, 0.02), 'tint1', { at: polar(5.3, b, 0.33), rot: [Math.PI / 2, 0, 0], tone: 0.3 });
  }

  const outer = door.moving('corona', [0, 0, 0.14]);
  outer.add(gear(4.9, 4.66, 4.2, 48, 0.34), 'tint2', { tone: -0.14 });
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU;
    const isMain = i % 4 === 0;
    outer.add(new THREE.BoxGeometry(isMain ? 0.26 : 0.09, 0.26, 0.06), isMain ? 'accent' : 'rubber', { at: polar(4.42, a, 0.18), rot: [0, 0, a - Math.PI / 2] });
  }
  const inner = door.moving('crociera', [0, 0, 0.24]);
  inner.add(annulus(4.1, 3.15, 0.3, 0.03, 56), 'accent', { tone: -0.12 });
  inner.add(torus(3.19, 0.08, TAU, 48), 'tint1', { at: [0, 0, 0.14] });
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * TAU;
    inner.add(cylinder(0.15, 0.18, 0.12, 10, 0.02), 'tint1', { at: polar(3.64, a, 0.18), rot: [Math.PI / 2, 0, 0] });
    inner.add(new THREE.BoxGeometry(0.5, 0.1, 0.04), 'rubber', { at: polar(3.64, a + TAU / 24, 0.15), rot: [0, 0, a + TAU / 24] });
  }

  // Lamelle e chiavistelli: una mesh sola, mossa nel vertex shader. aRig = angolo, è una lamella, corsa.
  const works = new Bench(seed);
  for (let i = 0; i < LEAF.count; i++) works.add(leaf(), 'tint2', { at: [0, 0, -0.2], rot: [0, -LEAF.tilt, 0], scale: LEAF.scale, tone: i % 2 ? -0.34 : -0.18 }, [(i / LEAF.count) * TAU, 1, 0, 0]);
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 2 + (i / 6) * TAU;
    works.add(block(1.3, 0.56, 0.3, 0.05), 'tint2', { at: [4.2, 0, 0.6], tone: 0.26 }, [a, 0, -0.8, 0]);
    works.add(block(0.3, 0.74, 0.38, 0.05), 'tint1', { at: [4.84, 0, 0.6], tone: 0.1 }, [a, 0, -0.8, 0]);
    works.add(block(0.24, 0.24, 0.3, 0.04), 'accent', { at: [3.9, 0, 0.72] }, [a, 0, -0.8, 0]);
  }
  const mech = attribute<'vec4'>('aRig', 'vec4');
  const turned = mech.x.sub(open.mul(mech.y).mul(LEAF.throw));
  const arm = positionLocal.x.add(mech.z.mul(bolt));
  const pin = mech.y.mul(LEAF.pin * LEAF.scale);
  const mechAt = vec3(
    arm.mul(turned.cos()).sub(positionLocal.y.mul(turned.sin())).add(pin.mul(mech.x.cos().sub(turned.cos()))),
    arm.mul(turned.sin()).add(positionLocal.y.mul(turned.cos())).add(pin.mul(mech.x.sin().sub(turned.sin()))),
    positionLocal.z,
  );
  works.into(door, lacquer({ bladed: false, position: asVec3(mechAt) })).frustumCulled = false;

  // La luce che aspetta dietro le lamelle.
  const toEdge = uv().sub(0.5).length().mul(2);
  door.mesh(new THREE.CircleGeometry(3.3, 40), kit.custom(asVec3(mix(kit.tone('tint1', 0.7), kit.tone('glow', 0.1), smoothstep(0.2, 0.95, toEdge))), { airy: false }), { at: [0, 0, -0.6] });

  const wheel = door.moving('volantino', [0, 0, 1]);
  wheel.add(torus(2.05, 0.17, TAU, 52), 'tint1', { tone: 0.06 });
  wheel.add(cylinder(0.6, 0.72, 0.44, 24, 0.05), 'tint1', { rot: [Math.PI / 2, 0, 0], tone: -0.1 });
  wheel.add(cylinder(0.36, 0.4, 0.2, 18, 0.03), 'accent', { at: [0, 0, 0.26], rot: [Math.PI / 2, 0, 0] });
  for (let i = 0; i < 7; i++) {
    const a = Math.PI / 2 + (i / 7) * TAU;
    wheel.add(cylinder(0.08, 0.12, 1.9, 10, 0), 'tint1', { at: polar(1.5, a, 0), rot: [0, 0, a - Math.PI / 2], tone: -0.04 });
    wheel.add(new THREE.SphereGeometry(0.24, 12, 8), 'tint3', { at: polar(2.56, a, 0), tone: -0.06 });
  }

  // Quattordici lumi, uno per lastra: si accendono quando la loro si gira.
  const lit = Array.from({ length: 14 }, () => 0);
  const isLit = asFloat(uniformArray(lit, 'float').element(instanceIndex));
  const lampColor = mix(kit.tone('accent'), kit.tone('secondary'), step(6.5, float(instanceIndex)));
  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.84, 0.28, 0.1), kit.custom(asVec3(mix(lampColor.mul(0.42), mix(lampColor, vec3(1), 0.45), isLit)), { airy: false }), 14);
  const spot = new THREE.Object3D();
  for (let i = 0; i < 14; i++) {
    // Dall'alto in basso su ogni lato, come le lastre dalla più vicina alla più lontana.
    const a = Math.PI / 2 + (i < 7 ? 1 : -1) * (((i % 7) + 0.5) / 14) * TAU;
    spot.position.set(...polar(5.3, a, 0.4));
    spot.rotation.z = a - Math.PI / 2;
    spot.updateMatrix();
    lamps.setMatrixAt(i, spot.matrix);
  }
  lamps.frustumCulled = false;
  door.group.add(lamps);

  // ---------------------------------------------------------------- piedistalli e lastre
  const makeFile = (side: Side): SetPiece[] => {
    const sign = SIGN[side];
    const yaw = -sign * FILE.yaw;
    const plinths = kit.piece(`piedistalli-${side}`, { entrance: 'rise', delay: 0.16, loose: 0.4, apart: [sign * 0.7, 0, 0] });
    const bench = new Bench(seed);
    const cards = Array.from({ length: FILE.count }, (_, i) => {
      const z = FILE.z - i * FILE.step;
      const at = (y: number, forward = 0): SetPlacement => ({ at: [sign * FILE.x + Math.sin(yaw) * forward, y, z + Math.cos(yaw) * forward], rot: [0, yaw, 0] });
      bench.add(block(1.16, 0.1, 0.72), 'body', { ...at(FLOOR + 0.05), tone: 0.06 });
      bench.add(block(0.98, 0.24, 0.56), 'body', { ...at(FLOOR + 0.2), tone: 0.18 });
      bench.add(block(1.12, 0.1, 0.68), 'tint1', { ...at(FILE.top - 0.05), tone: -0.04 });

      const piece = kit.piece(`lastra-${side}-${i}`, { at: [sign * FILE.x, FILE.top, z], rot: [0, yaw, 0], entrance: 'fold', delay: 0.34 + i * 0.06, loose: 0.8, apart: [sign * 0.7, 0, 0], tap: 'Gira la lastra' });
      const middle = CARD.h / 2 + 0.03;
      const front = CARD.t / 2;
      piece.add(extrude(chamferRect(CARD.w, CARD.h, 0.13), CARD.t, 0.018), COLOR[side], { at: [0, middle, 0] });
      piece.add(new THREE.BoxGeometry(CARD.w - 0.2, 0.18, 0.03), 'tint1', { at: [0, CARD.h - 0.13, front] });
      piece.add(new THREE.BoxGeometry(CARD.w - 0.2, CARD.h - 0.48, 0.03), 'tint3', { at: [0, middle - 0.14, front] });
      const mark = kit.nextSeed();
      for (const shape of emblem(i)) piece.add(shape, COLOR[side], { at: [0, middle - 0.14, front + 0.02], scale: [0.66, 0.66, 0.6], tone: -0.4, outline: i === 0 || i === 5 ? undefined : mark });
      // Il retro: ottone, con le due barre del marchio.
      piece.add(new THREE.BoxGeometry(CARD.w - 0.18, CARD.h - 0.2, 0.03), 'tint1', { at: [0, middle, -front] });
      SIDES.forEach((bar, k) => {
        const slash = extrude([[-0.15, -0.42], [0.04, -0.42], [0.15, 0.42], [-0.04, 0.42]], 0.03, 0);
        piece.add(slash, COLOR[bar], { at: [(k === 0 ? 1 : -1) * 0.15, middle, -front - 0.02], rot: [0, Math.PI, 0] });
      });
      return piece;
    });
    bench.into(plinths, stone);
    return cards;
  };
  const files = { rossa: makeFile('rossa'), blu: makeFile('blu') };

  // ---------------------------------------------------------------- scala d'archivio
  const ladder = kit.piece('scala', { at: [NAVE.half - 1.06, FLOOR, 0], entrance: 'back', delay: 0.4, loose: 0.5, tap: 'Spingi la scala' });
  const LEAN = 0.14;
  for (const edge of [-1, 1]) {
    ladder.add(block(0.1, 4.6, 0.09, 0.02), 'copper', { at: [2.24 * LEAN, 2.3, edge * 0.36], rot: [0, 0, -LEAN] });
    ladder.add(cylinder(0.12, 0.12, 0.08, 14, 0.02), 'rubber', { at: [0, 0.12, edge * 0.36], rot: [Math.PI / 2, 0, 0] });
  }
  for (let i = 0; i < 9; i++) ladder.add(new THREE.BoxGeometry(0.1, 0.07, 0.66), 'copper', { at: [(0.42 + i * 0.47) * LEAN, 0.42 + i * 0.47, 0], tone: 0.14 });
  ladder.group.position.z = -9.4;

  // ---------------------------------------------------------------- cassetti che si aprono
  const pulls = PULLS.map(({ bay, column, row }, i) => {
    const { y, z } = cellAt(bay, column, row);
    const piece = kit.piece(`cassetto-${i}`, { at: [NAVE.half + 0.12, y, z], entrance: 'right', delay: 0.3 + i * 0.05, loose: 0.6, tap: 'Apri il cassetto' });
    drawer(piece, 1, [0, 0, 0], 0.04);
    for (const edge of [-1, 1]) piece.add(new THREE.BoxGeometry(1, DRAWER.h * 0.7, 0.04), 'accent', { at: [0.5, -0.06, edge * (DRAWER.w / 2 - 0.08)], tone: -0.36 });
    folders(piece, 1, [0, 0, 0], 0.9, 7);
    return { piece, slide: new Spring({ stiffness: 170, damping: 12 }), wait: 0 };
  });

  const versus = rig.root.userData.versus as VersusState | undefined;
  void versus;
  const lamp = { at: [0, 2.2, -15] as [number, number, number], radius: 8, slot: 'glow' as SlotName };
  return {
    air: { slot: 'accent', tone: -0.05, from: 14, to: 34, max: 0.4 },
    lamp,
    shadow: 1,
    update({ dt, time, onTwos }) {
      for (const { piece, slide } of pulls) piece.group.position.x = -0.95 * Math.max(0, slide.step(dt));
      if (!onTwos) return;
      for (const side of SIDES) files[side].forEach((card, i) => card.group.rotation.set(Math.sin(time * 0.9 + i) * 0.012, Math.sin(time * 0.6 + i * 1.7) * 0.05, 0));
      outer.group.rotation.z = Math.floor(time / 1.5) * (TAU / 48);
      inner.group.rotation.z = -Math.floor(time / 2.3) * (TAU / 24);
      open.value = 0;
      bolt.value = 0;
      drift.value = Math.sin(time * 0.2) * 0.2;
      lamp.radius = clamp(lamp.radius, 1, 20);
    },
  };
}
