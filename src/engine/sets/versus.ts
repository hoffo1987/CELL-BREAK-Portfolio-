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

/**
 * La navata: mezza larghezza, quota a cui comincia la volta, parete di fondo, primo arco e passo tra gli archi.
 * Comincia tutta dietro al titolo (z = -4,5): anche sugli schermi larghissimi nessun muro copre una lettera.
 */
const NAVE = { half: 7.2, spring: 2.5, end: -18, arch: -4.9, step: 2.65, arches: 5 } as const;
/** Muri e volta corrono da dietro il primo arco alla parete di fondo. */
const RUN = { length: 13.5, middle: -11.45 } as const;
const PORTAL = { y: 2.45, z: NAVE.end + 0.35, radius: 5.6 } as const;
/**
 * Le due file: distanza dalla linea d'ottone della prima lastra, di quanto ogni altra si stringe verso il centro (prospettiva forzata,
 * come a teatro), passo, quota del piedistallo. Le lastre si guardano, come prima di uno scontro.
 */
const FILE = { x: 4.9, narrow: 0.25, z: -5, step: 1.7, count: 7, top: FLOOR + 0.4, yaw: 0.66 } as const;
const seatX = (seat: number): number => FILE.x - seat * FILE.narrow;
const CARD = { w: 0.98, h: 1.5, t: 0.12 } as const;
const DRAWER = { w: 0.717, h: 0.68, rows: 6, sill: FLOOR + 0.36 } as const;

const SIDES = ['rossa', 'blu'] as const satisfies readonly Side[];
const SIGN = { rossa: -1, blu: 1 } as const;
const COLOR = { rossa: 'accent', blu: 'secondary' } as const satisfies Record<Side, SlotName>;

/** Le lamelle del portale hanno la curva di quelle del quadrante, solo più corsa: chi ha girato la ghiera le riconosce. */
const LEAF = { count: 8, scale: 14.2, offset: 0.022, curve: 1.94, pin: 0.238, throw: 0.82, tilt: 0.05 } as const;
/** Volantino: raggio, quanto sporge dal portale, razze. */
const WHEEL = { radius: 2.05, z: 1, spokes: 7 } as const;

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
      return [
        plate(
          [[12, 2], [20, 5], [20, 11.4], [18.4, 15.8], [15.8, 19.2], [12, 22], [8.2, 19.2], [5.6, 15.8], [4, 11.4], [4, 5]],
          [[[11, 7], [13, 7], [13, 17], [11, 17]]],
        ),
      ];
    case 4:
      return [
        plate([
          [6, 22], [18.6, 22], [18.6, 19.6], [17, 19], [18, 14.6], [17.4, 9.6], [15, 6], [11.6, 4.6], [9.4, 2.4],
          [9.2, 6], [5.6, 11], [5.4, 13.2], [7.4, 14.8], [10.2, 13.4], [12.4, 13.6], [9.6, 16.4], [8, 19], [6, 19.6],
        ]),
      ];
    case 5: {
      const sword: Point[] = [
        [-0.045, -0.56], [0.045, -0.56], [0.045, -0.36], [0.17, -0.36], [0.17, -0.28], [0.055, -0.28], [0.055, 0.42],
        [0, 0.54], [-0.055, 0.42], [-0.055, -0.28], [-0.17, -0.28], [-0.17, -0.36], [-0.045, -0.36],
      ];
      return [0.72, -0.72].map((lean) => extrude(sword, 0.05, 0).rotateZ(lean));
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

const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();

/**
 * Come `SetPiece.add`, ma il materiale lo decide chi chiama: serve dove cadono le lame di luce e dove i pezzi
 * si muovono nel vertex shader. `rig` finisce nell'attributo `aRig`.
 */
class Bench {
  private readonly pending: THREE.BufferGeometry[] = [];

  constructor(readonly nextSeed: () => number) {}

  add(geometry: THREE.BufferGeometry, slot: SlotName, { at = [0, 0, 0], rot = [0, 0, 0], scale = 1, tone = 0, glow = 0, outline }: SetPlacement = {}, rig?: Rig): this {
    const size = typeof scale === 'number' ? ([scale, scale, scale] as const) : scale;
    matrix.compose(new THREE.Vector3(...at), quaternion.setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...size));
    geometry.applyMatrix4(matrix);
    writeCelAttribute(geometry, slot, outline ?? this.nextSeed(), glow, tone);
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

  /** Fonde tutto in una mesh. */
  merge(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.pending, false);
    for (const geometry of this.pending) geometry.dispose();
    this.pending.length = 0;
    return merged;
  }
}

// ------------------------------------------------------------------ set

/** Una lastra in fila, con le sue molle. */
interface Slab {
  piece: SetPiece;
  side: Side;
  seat: number;
  /** Mezzi giri in radianti: pari mostra il segno della sede, dispari il retro d'ottone. */
  flip: Spring;
  /** Quanto pende in avanti, e quanto sta sollevata dal piedistallo. */
  lean: Spring;
  lift: Spring;
  /** Secondi al proprio turno nel domino, e mezzi giri da fare. */
  flipIn: number;
  turns: number;
  /** Secondi all'urto della vicina, e con che forza arriva. */
  pushIn: number;
  push: number;
}

export function create(context: SetContext): HubSet {
  const { kit, materials, rig, emit, reducedMotion } = context;
  const rnd = random(14);
  const seed = (): number => kit.nextSeed();
  const palette = materials.uniforms;
  /** Portale: 0 chiuso, 1 spalancato. Chiavistelli: 0 nella cornice, 1 ritirati. */
  const open = uniform(0);
  const bolt = uniform(0);
  /** Di quanto è girato il volantino: la sua ombra a terra gira con lui. */
  const helm = uniform(0);
  /** Quanto le lame di luce scivolano di lato, e mezza larghezza di ognuna: chi vince ne ha di più. */
  const drift = uniform(0);
  const reach = { rossa: uniform(0.86), blu: uniform(0.86) };
  /** Quante lastre di ogni fila mostrano il retro, 0-1: lo dice anche il riflesso. */
  const golden = { rossa: uniform(0), blu: uniform(0) };
  /** Pavimento e pulviscolo compaiono quando i pezzi sono arrivati: prima non c'è niente da riflettere. */
  const polish = uniform(1);

  /** Il tempo degli shader: fermo per chi ha chiesto meno movimento. */
  const clock = asFloat(kit.time.mul(reducedMotion ? 0 : 1));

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
  const ruby = kit.tone('accent');
  /** Luce d'ottone: più forte e più calda, non più bianca. */
  const gold = asVec3(mix(kit.tone('tint1'), kit.tone('accent'), 0.12).mul(1.5));
  const accentLight = dot(kit.tone('accent'), LUMA);
  /** Ciò che la lama tocca prende il suo colore, si schiarisce e tiene il proprio chiaroscuro. */
  const inBlade = (color: Vec3Node, blade: FloatNode, x: FloatNode): Vec3Node => {
    const light = dot(color, LUMA).div(accentLight).clamp(0.04, 2.4).sqrt();
    return asVec3(mix(color, mix(ruby, blue, step(0, x)).mul(light), blade.mul(0.95)));
  };

  /** La vernice del kit con le lame addosso, e se serve coi pezzi mossi nel vertex shader o in controluce davanti al portale aperto. */
  const lacquer = (options: { bladed?: boolean; backlit?: boolean; position?: Vec3Node } = {}): THREE.MeshBasicNodeMaterial => {
    const cel = attribute<'vec4'>('aCel', 'vec4');
    const slot = int(cel.x.add(0.5));
    const p = positionWorld;
    const blade = options.bladed ? asFloat(bladeAt(p, asFloat(kit.grain(asVec2(vec2(p.x.add(p.y).mul(0.3), p.z.mul(0.3)))).r)).toVar()) : null;
    const band = (bank: typeof palette.palLit, name: string): Vec3Node => {
      const base = materials.shift(asVec3(bank.element(slot)), asFloat(cel.w));
      const color = asVec3(varying(options.backlit ? mix(base, kit.tone('accent', -0.62), open.mul(0.66)) : base, name));
      return blade ? inBlade(color, blade, asFloat(p.x)) : color;
    };
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = options.bladed ? 'versus-navata' : 'versus-portale';
    if (options.position) material.positionNode = options.position;
    // Setole a metà: su superfici così grandi e ripetute quelle piene fanno rumore.
    const glow = asFloat(varying(cel.z, 'vNaveGlow'));
    material.colorNode = materials.painted(band(palette.palLit, 'vNaveLit'), band(palette.palMid, 'vNaveMid'), band(palette.palShade, 'vNaveShade'), glow, 0.5);
    material.mrtNode = materials.layer('set', asFloat(varying(cel.y, 'vNaveSeed')));
    return kit.owns(material);
  };
  const stone = lacquer({ bladed: true });
  const metal = lacquer();
  const shadowed = lacquer({ backlit: true });
  /** Riempie un pezzo sul banco e lo vernicia in una mesh sola. */
  const dress = (piece: SetPiece, material: THREE.Material, fill: (bench: Bench) => void): SetPiece => {
    const bench = new Bench(seed);
    fill(bench);
    piece.mesh(bench.merge(), material);
    return piece;
  };
  const polar = (r: number, a: number, z: number): readonly [number, number, number] => [Math.cos(a) * r, Math.sin(a) * r, z];

  // ---------------------------------------------------------------- fondo
  kit.sky({ stops: [{ at: -1, slot: 'accent', tone: -0.6 }], rough: 0.12, soft: 0.06 });
  // I conci attorno al portale sporgono uno sì e uno no: da lontano è un sole di pietra, a gesso un colpo di scena.
  const WEDGES = 28;
  dress(kit.piece('fondo', { at: [0, 0, PORTAL.z], entrance: 'back', loose: 0.06 }), stone, (bench) => {
    for (let i = 0; i < WEDGES; i++) {
      const at = (k: number, r: number): [number, number] => [Math.cos(((i + k) / WEDGES) * TAU) * r, Math.sin(((i + k) / WEDGES) * TAU) * r];
      const isProud = i % 2 === 0;
      const tone = (isProud ? -0.26 : -0.74) + rnd(-0.03, 0.03);
      bench.add(extrude([at(0.03, 5.45), at(0.03, 11), at(0.97, 11), at(0.97, 5.45)], 0.5, 0), 'accent', { at: [0, PORTAL.y, isProud ? 0 : -0.22], tone });
    }
    for (let i = 0; i < 3; i++) {
      const tread = cylinder(5.8 - i * 0.5, 5.8 - i * 0.5, 0.26, 48, 0.03);
      bench.add(tread, i === 2 ? 'tint1' : 'accent', { at: [0, FLOOR + 0.13 + i * 0.25, 0], scale: [1, 1, 0.42], tone: -0.3 + i * 0.06 });
    }
  });

  // ---------------------------------------------------------------- pavimento lucido
  /** Il portale visto nel pavimento: le stesse corone, a macchie. */
  const portalTint = (at: Vec2Node): Vec3Node => {
    const r = length(at);
    const wedge = step(0.5, fract(at.y.atan(at.x).div(TAU).mul(WEDGES / 2)));
    let color = asVec3(mix(kit.tone('accent', -0.74), kit.tone('accent', -0.26), wedge));
    const ring = (radius: FloatNode, tint: Vec3Node): void => {
      color = asVec3(mix(tint, color, smoothstep(radius.sub(0.05), radius.add(0.05), r)));
    };
    ring(asFloat(float(PORTAL.radius)), kit.tone('tint1', -0.12));
    ring(asFloat(float(4.95)), kit.tone('tint2', -0.2));
    ring(asFloat(float(4.15)), kit.tone('accent', -0.2));
    ring(asFloat(float(3.15)), kit.tone('tint2', -0.4));
    ring(asFloat(open.mul(3)), gold);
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
  /** Aperto il portale, la luce attraversa il volantino e ne stende l'ombra sul pavimento, ingrandita verso chi guarda. */
  const helmLight = (at: Vec2Node, noise: FloatNode): FloatNode => {
    const source = { y: 6, z: PORTAL.z - 6 };
    const shrink = float(PORTAL.z + WHEEL.z - source.z).div(at.y.sub(source.z));
    const q = vec2(at.x.mul(shrink), shrink.mul(FLOOR - source.y).add(source.y - PORTAL.y));
    const r = length(q).add(noise.sub(0.5).mul(0.12)).toVar();
    const spoke = abs(fract(q.y.atan(q.x).sub(helm).div(TAU).mul(WHEEL.spokes).sub(WHEEL.spokes / 4)).sub(0.5));
    const lens = open.mul(2.9);
    const edge = 0.05;
    const through = float(1).sub(smoothstep(lens.sub(edge), lens.add(edge), r));
    const hub = smoothstep(0.75, 0.75 + edge, r);
    const rim = smoothstep(0.17, 0.17 + edge, abs(r.sub(WHEEL.radius)));
    const razors = smoothstep(0.1, 0.1 + edge, spoke.mul(TAU / WHEEL.spokes).mul(r));
    return asFloat(through.mul(hub).mul(rim).mul(razors));
  };
  const paving = (): Vec3Node => {
    const p = positionWorld;
    const { x, z } = p;
    const broad = kit.grain(asVec2(vec2(x.mul(0.13), z.mul(0.05)))).toVar();
    const right = step(0, x);

    // Scacchi di pietra: la fuga delle righe porta al portale.
    const tile = vec2(x, z).div(1.3);
    const checker = mod(floor(tile.x).add(floor(tile.y)), 2);
    const seam = fract(tile).sub(0.5).abs();
    const joint = step(0.484, max(seam.x, seam.y));
    const shade = hash(floor(tile.x).mul(13).add(floor(tile.y).mul(57)).add(400)).mul(0.12).add(0.94);
    const red = mix(kit.tone('accent', -0.46), kit.tone('accent', -0.68), checker);
    const cold = mix(kit.tone('accent', -0.56), kit.tone('accent', -0.76), checker);
    // Il buio sotto i piedistalli e lungo i muri li tiene attaccati a terra.
    const seat = floor(float(FILE.z).sub(z).div(FILE.step).add(0.5)).clamp(0, FILE.count - 1);
    const under = length(vec2(abs(x).sub(float(FILE.x).sub(seat.mul(FILE.narrow))).sub(right.mul(0.4).sub(0.2)), z.sub(float(FILE.z).sub(seat.mul(FILE.step))).add(0.1)));
    const contact = smoothstep(0.4, 0.95, under).mul(0.5).add(0.5).mul(float(1).sub(smoothstep(NAVE.half - 1, NAVE.half - 0.2, abs(x)).mul(0.4)));
    const slabs = asVec3(mix(red, cold, right).mul(shade).mul(joint.mul(-0.4).add(1)).mul(contact));

    // Lo specchio: il raggio rimbalza e incontra una lastra, un muro o il portale. Si calcola, non si disegna due volte.
    const ray = p.sub(cameraPosition).toVar();
    const ripple = kit.grain(asVec2(vec2(x.mul(0.3), z.mul(0.1)))).g.sub(0.5).toVar();
    const outward = step(0, ray.x).mul(2).sub(1).toVar();
    const dx = max(abs(ray.x), 0.001).mul(ripple.mul(0.05).add(1)).toVar();
    const dz = ray.z.min(-0.001);
    const climb = ray.y.negate().mul(ripple.mul(0.1).add(1)).toVar();
    const from = x.mul(outward).toVar();
    const toEnd = float(PORTAL.z).sub(z).div(dz).max(0);
    const toWall = float(NAVE.half).sub(from).div(dx).max(0).toVar();
    const wallAt = asVec3(vec3(outward.mul(NAVE.half), climb.mul(toWall).add(FLOOR), z.add(dz.mul(toWall))).toVar());
    const arch = step(0.8, fract(wallAt.z.sub(NAVE.arch - 0.26).div(NAVE.step)));
    const rows = step(0.1, fract(wallAt.y.sub(DRAWER.sill).div(DRAWER.h))).mul(0.24).add(0.76);
    const wall = asVec3(mix(kit.tone('accent', -0.46).mul(rows), kit.tone('accent', -0.16), arch));
    const litWall = inBlade(wall, bladeAt(wallAt, asFloat(float(0.5))), asFloat(outward));
    let mirror = asVec3(mix(portalTint(asVec2(vec2(from.add(dx.mul(toEnd)).mul(outward), climb.mul(toEnd).add(FLOOR - PORTAL.y)))), litWall, step(toWall, toEnd)));
    const face = asVec3(mix(mix(kit.tone('accent'), kit.tone('tint1'), golden.rossa), mix(blue, kit.tone('tint1'), golden.blu), step(0, outward)));
    const c = Math.cos(FILE.yaw);
    const s = Math.sin(FILE.yaw);
    // Dove il raggio taglia la linea della fila, contato in lastre dalla prima.
    const lean = FILE.narrow / FILE.step;
    const meet = float(FILE.x).add(z.sub(FILE.z).mul(lean)).sub(from).div(dx.sub(dz.mul(lean)));
    const crossing = float(FILE.z).sub(z).sub(dz.mul(meet)).div(FILE.step).toVar();
    // Prima la lastra dietro, poi quella davanti che la copre.
    for (const nearer of [1, 0]) {
      const i = floor(crossing).add(nearer).toVar();
      const cardZ = float(FILE.z).sub(i.mul(FILE.step));
      const cardX = float(FILE.x).sub(i.mul(FILE.narrow));
      const t = cardX.sub(from).mul(-s).add(cardZ.sub(z).mul(c)).div(dx.mul(-s).add(dz.mul(c))).toVar();
      const u = from.add(dx.mul(t)).sub(cardX).mul(c).add(z.add(dz.mul(t)).sub(cardZ).mul(s));
      const isReal = step(-0.5, i).mul(step(i, FILE.count - 0.5)).mul(step(0, t)).mul(step(from, cardX));
      mirror = asVec3(mix(mirror, slabTint(asFloat(u), asFloat(climb.mul(t)), face, mirror), isReal));
    }
    const graze = float(1).sub(ray.y.abs().div(length(ray)));
    const gloss = pow(graze, 3).mul(0.7).mul(smoothstep(0.1, 0.55, broad.g).mul(0.35).add(0.65)).mul(polish);
    // La pietra rossa tinge ciò che riflette: così il bianco delle lastre non sembra carta caduta a terra.
    const polished = asVec3(mix(slabs, mix(mirror, mirror.mul(kit.tone('accent')), 0.5), gloss));

    // Le lame, la luce che esce dal portale aperto, poi gli intarsi d'ottone.
    const bladed = inBlade(polished, bladeAt(p, asFloat(broad.r)), asFloat(x));
    // La luce del portale copre le lame, non ci si mescola: rosso, blu e ottone restano tre colori puliti.
    const sunny = gold.mul(shade).mul(checker.mul(-0.16).add(1)).mul(joint.mul(-0.3).add(1));
    const lightFall = helmLight(asVec2(vec2(x, z)), asFloat(broad.r)).toVar();
    const washed = mix(bladed, sunny, lightFall.mul(0.86));
    const line = (distance: unknown, half: number): FloatNode => asFloat(float(1).sub(smoothstep(half, half + 0.018, abs(asFloat(distance)))));
    const r = length(vec2(x, z.add(0.1))).toVar();
    const angle = x.atan(z.add(0.1)).div(TAU);
    const ticks = step(abs(fract(angle.mul(28)).sub(0.5)), 0.07).mul(step(3.72, r)).mul(step(r, 3.95));
    const spine = max(line(x, 0.055), line(abs(x).sub(0.15), 0.014));
    const brass = max(max(line(r.sub(3.6), 0.06), line(r.sub(3.3), 0.018)), max(ticks, spine));
    const glint = kit.grain(asVec2(vec2(x.mul(0.05).add(clock.mul(0.012)), z.mul(0.05)))).a;
    const inlay = mix(kit.tone('tint1').mul(glint.mul(0.5).add(0.72)), kit.tone('copper', -0.3), lightFall);
    return asVec3(mix(washed, inlay, brass.mul(0.92)));
  };
  const floorPaint = new THREE.MeshBasicNodeMaterial();
  floorPaint.name = 'versus-pavimento';
  const paved = paving();
  floorPaint.colorNode = materials.painted(paved, asVec3(paved.mul(0.66)), asVec3(paved.mul(0.36)), 0, 0.3);
  floorPaint.mrtNode = kit.flat('set', seed());
  // Arriva fin dietro la camera del telefono, che sta più lontana.
  kit.piece('pavimento', { at: [0, FLOOR, -5], entrance: 'none', loose: 0 }).mesh(new THREE.PlaneGeometry(36, 34).rotateX(-Math.PI / 2), kit.owns(floorPaint));

  // ---------------------------------------------------------------- archi: le pagine del libro a tunnel
  const legs = NAVE.spring - FLOOR;
  for (let i = 0; i < NAVE.arches; i++) {
    dress(kit.piece(`arco-${i}`, { at: [0, FLOOR, NAVE.arch - i * NAVE.step], entrance: 'fold', delay: i * 0.07, loose: 0.12 }), stone, (bench) => {
      bench.add(archway(NAVE.half - 0.2, NAVE.half + 0.6, -legs, 0.5, 0.04), 'accent', { at: [0, legs, 0], tone: -0.14 });
      bench.add(archway(NAVE.half - 0.04, NAVE.half + 0.06, -legs, 0.06, 0), 'tint1', { at: [0, legs, 0.27], tone: -0.06 });
      for (const side of [-1, 1]) {
        bench.add(block(0.72, 0.44, 0.64, 0.04), 'tint1', { at: [side * (NAVE.half + 0.1), 0.22, 0.02], tone: -0.24 });
        bench.add(block(0.72, 0.26, 0.64, 0.04), 'tint1', { at: [side * (NAVE.half + 0.1), legs - 0.1, 0.02], tone: -0.12 });
      }
    });
  }

  // ---------------------------------------------------------------- volta a cassettoni
  dress(kit.piece('volta', { at: [0, NAVE.spring, 0], entrance: 'drop', delay: 0.12, loose: 0.08 }), stone, (bench) => {
    const crown = NAVE.half + 0.42;
    const barrel = insideOut(new THREE.CylinderGeometry(crown, crown, RUN.length, 36, 1, true, Math.PI / 2, Math.PI));
    bench.add(barrel, 'accent', { at: [0, 0, RUN.middle], rot: [Math.PI / 2, 0, 0], tone: -0.82 });
    const PANELS = 11;
    for (let bay = 0; bay < NAVE.arches; bay++) {
      const z = NAVE.arch - (bay + 0.5) * NAVE.step;
      for (let j = 0; j < PANELS; j++) {
        const a = ((j + 0.5) / PANELS) * Math.PI;
        const r = NAVE.half + 0.32;
        const panel = new THREE.BoxGeometry((r * Math.PI) / PANELS - 0.44, 0.16, 1.72);
        bench.add(panel, 'accent', { at: polar(r, a, z), rot: [0, 0, a - Math.PI / 2], tone: -0.56 + rnd(-0.08, 0.08) });
        bench.add(new THREE.CylinderGeometry(0.17, 0.22, 0.12, 8), 'tint1', { at: polar(r - 0.12, a, z), rot: [0, 0, a + Math.PI / 2], tone: -0.1 });
      }
    }
  });

  // ---------------------------------------------------------------- pareti di cassetti
  /** I cassetti che si aprono davvero, a destra sotto il titolo, dove si toccano: campata, colonna, riga dal basso, e quanto stanno aperti da fermi. */
  const PULLS = [
    { bay: 0, column: 0, row: 1, rest: 0 },
    { bay: 0, column: 1, row: 0, rest: 0.5 },
    { bay: 0, column: 2, row: 1, rest: 0 },
    { bay: 1, column: 0, row: 1, rest: 0 },
  ] as const;
  const cellAt = (bay: number, column: number, row: number): { y: number; z: number } => ({
    y: DRAWER.sill + (row + 0.5) * DRAWER.h,
    z: NAVE.arch - bay * NAVE.step - 0.25 - (column + 0.5) * DRAWER.w,
  });
  /** Un cassetto visto dal corridoio: frontale, maniglia, targhetta. Con `outline` il segno è uno solo: lontano basta quello. */
  const drawer = (bench: Bench, side: number, [x, y, z]: readonly [number, number, number], tone: number, outline?: number): void => {
    bench.add(new THREE.BoxGeometry(0.1, DRAWER.h - 0.07, DRAWER.w - 0.07), 'accent', { at: [x, y, z], tone, outline });
    bench.add(new THREE.BoxGeometry(0.07, 0.09, 0.28), 'tint1', { at: [x - side * 0.08, y - 0.14, z], tone: 0.02, outline });
    bench.add(new THREE.BoxGeometry(0.03, 0.17, 0.36), 'tint3', { at: [x - side * 0.055, y + 0.12, z], tone: -0.12, outline });
  };
  /** Le sponde e le cartelle di un cassetto aperto di `depth`: `x` è il frontale. */
  const contents = (bench: Bench, side: number, [x, y, z]: readonly [number, number, number], depth: number, count: number): void => {
    for (const edge of [-1, 1]) {
      const at = [x + (side * depth) / 2, y - 0.06, z + edge * (DRAWER.w / 2 - 0.08)] as const;
      bench.add(new THREE.BoxGeometry(depth, DRAWER.h * 0.7, 0.04), 'accent', { at, tone: -0.44 });
    }
    for (let i = 0; i < count; i++) {
      const slot = (['tint3', 'accent', 'tint3', 'tint1', 'secondary'] as const)[i % 5]!;
      bench.add(new THREE.BoxGeometry(0.04, DRAWER.h - 0.06 + rnd(0, 0.12), DRAWER.w - 0.2), slot, {
        at: [x + side * (0.1 + ((i + 0.5) / count) * (depth - 0.1)), y + 0.09, z + rnd(-0.03, 0.03)],
        rot: [0, 0, side * rnd(-0.16, 0.1)],
        tone: -0.08,
      });
    }
  };
  for (const side of [-1, 1]) {
    dress(kit.piece(side < 0 ? 'parete-rossa' : 'parete-blu', { entrance: side < 0 ? 'left' : 'right', delay: 0.05, loose: 0.1 }), stone, (bench) => {
      const x = side * (NAVE.half + 0.14);
      const course = (w: number, h: number, slot: SlotName, at: number, y: number, tone: number): void => {
        bench.add(new THREE.BoxGeometry(w, h, RUN.length), slot, { at: [at, y, RUN.middle], tone });
      };
      course(0.2, 5.2, 'accent', x + side * 0.14, FLOOR + 2.6, -0.84);
      course(0.46, 0.34, 'accent', x, FLOOR + 0.17, -0.62);
      course(0.42, 0.26, 'tint1', x, NAVE.spring - 0.12, -0.18);
      for (let bay = 0; bay < NAVE.arches; bay++) {
        for (let column = 0; column < 3; column++) {
          for (let row = 0; row < DRAWER.rows; row++) {
            if (side > 0 && PULLS.some((p) => p.bay === bay && p.column === column && p.row === row)) continue;
            const { y, z } = cellAt(bay, column, row);
            const ajar = rnd() < 0.08 && row < 4 ? rnd(0.24, 0.5) : 0;
            drawer(bench, side, [x - side * (0.02 + ajar), y, z], -0.4 + rnd(-0.14, 0.1), bay > 1 ? seed() : undefined);
            if (ajar > 0) contents(bench, side, [x - side * ajar, y, z], ajar, 3);
          }
        }
      }
      // La rotaia della scala.
      const rail = new THREE.CylinderGeometry(0.055, 0.055, RUN.length, 8);
      bench.add(rail, 'tint1', { at: [side * (NAVE.half - 0.42), FLOOR + 4.26, RUN.middle], rot: [Math.PI / 2, 0, 0], tone: 0.1 });
      // La facciata attorno al primo arco: si vede solo sugli schermi più larghi di 16:9.
      const facade = (w: number, h: number, d: number, slot: SlotName, reachX: number, y: number, tone: number): void => {
        bench.add(new THREE.BoxGeometry(w, h, d), slot, { at: [side * (NAVE.half + 0.35 + reachX), y, NAVE.arch - 0.1], tone });
      };
      facade(11, 9, 0.2, 'accent', 5.5, FLOOR + 4.5, -0.5);
      facade(11, 0.34, 0.5, 'accent', 5.5, FLOOR + 0.17, -0.62);
      facade(11, 0.26, 0.5, 'tint1', 5.5, NAVE.spring - 0.12, -0.18);
      for (let i = 0; i < 4; i++) {
        facade(1.9, 3.5, 0.32, 'accent', 1.75 + i * 2.4, FLOOR + 2.34, -0.3);
        facade(0.5, 0.5, 0.4, 'tint1', 1.75 + i * 2.4, FLOOR + 2.34, -0.1);
      }
    });
  }
  const pulls = PULLS.map(({ bay, column, row, rest }, i) => {
    const { y, z } = cellAt(bay, column, row);
    const piece = kit.piece(`cassetto-${i}`, { at: [NAVE.half + 0.12, y, z], entrance: 'right', delay: 0.3 + i * 0.05, loose: 0.6, tap: 'Apri il cassetto' });
    dress(piece, stone, (bench) => {
      drawer(bench, 1, [0, 0, 0], -0.06);
      contents(bench, 1, [0, 0, 0], 1, 7);
    });
    return { piece, rest, at: { x: NAVE.half - 0.7, y: y + 0.4, z }, slide: new Spring({ stiffness: 170, damping: 12 }, rest), wait: 0 };
  });

  // ---------------------------------------------------------------- portale
  const door = kit.piece('portale', { at: [0, PORTAL.y, PORTAL.z], entrance: 'grow', delay: 0.16, loose: 0.1, tap: 'Gira il volantino' });
  dress(door, metal, (bench) => {
    bench.add(annulus(PORTAL.radius, 4.98, 0.5, 0.05, 72), 'tint1', { at: [0, 0, 0.05], tone: -0.14 });
    bench.add(torus(PORTAL.radius - 0.04, 0.11, TAU, 72), 'tint1', { at: [0, 0, 0.28], tone: 0.12 });
    bench.add(torus(5.02, 0.05, TAU, 64), 'tint1', { at: [0, 0, 0.3], tone: 0.2 });
    bench.add(annulus(5.02, 3.3, 0.1, 0), 'accent', { at: [0, 0, -0.12], tone: -0.72 });
    for (let i = 0; i < 14; i++) {
      const a = Math.PI / 2 + ((i + 0.5) / 14) * TAU;
      bench.add(block(1.04, 0.46, 0.12), 'rubber', { at: polar(5.3, a, 0.32), rot: [0, 0, a - Math.PI / 2] });
      const b = a + Math.PI / 14;
      bench.add(cylinder(0.12, 0.14, 0.12, 10, 0.02), 'tint1', { at: polar(5.3, b, 0.33), rot: [Math.PI / 2, 0, 0], tone: 0.3 });
    }
  });
  const outer = dress(door.moving('corona', [0, 0, 0.14]), metal, (bench) => {
    bench.add(gear(4.9, 4.66, 4.2, 48, 0.34), 'tint2', { tone: -0.3 });
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU;
      const isMain = i % 4 === 0;
      bench.add(new THREE.BoxGeometry(isMain ? 0.26 : 0.09, 0.26, 0.06), isMain ? 'accent' : 'rubber', { at: polar(4.42, a, 0.18), rot: [0, 0, a - Math.PI / 2] });
    }
  });
  const inner = dress(door.moving('crociera', [0, 0, 0.24]), metal, (bench) => {
    bench.add(annulus(4.1, 3.15, 0.3, 0.03, 56), 'accent', { tone: -0.2 });
    bench.add(torus(3.19, 0.08, TAU, 48), 'tint1', { at: [0, 0, 0.14] });
    for (let i = 0; i < 12; i++) {
      const a = ((i + 0.5) / 12) * TAU;
      bench.add(cylinder(0.15, 0.18, 0.12, 10, 0.02), 'tint1', { at: polar(3.64, a, 0.18), rot: [Math.PI / 2, 0, 0] });
      bench.add(new THREE.BoxGeometry(0.5, 0.1, 0.04), 'rubber', { at: polar(3.64, a + TAU / 24, 0.15), rot: [0, 0, a + TAU / 24] });
    }
  });
  const wheel = dress(door.moving('volantino', [0, 0, WHEEL.z]), shadowed, (bench) => {
    bench.add(torus(WHEEL.radius, 0.17, TAU, 52), 'tint1', { tone: 0.06 });
    bench.add(cylinder(0.6, 0.72, 0.44, 24, 0.05), 'tint1', { rot: [Math.PI / 2, 0, 0], tone: -0.1 });
    bench.add(cylinder(0.36, 0.4, 0.2, 18, 0.03), 'accent', { at: [0, 0, 0.26], rot: [Math.PI / 2, 0, 0] });
    for (let i = 0; i < WHEEL.spokes; i++) {
      const a = Math.PI / 2 + (i / WHEEL.spokes) * TAU;
      bench.add(cylinder(0.08, 0.12, 1.9, 10, 0), 'tint1', { at: polar(1.5, a, 0), rot: [0, 0, a - Math.PI / 2], tone: -0.04 });
      bench.add(new THREE.SphereGeometry(0.24, 12, 8), 'tint3', { at: polar(2.56, a, 0), tone: -0.06 });
    }
  });

  // Lamelle e chiavistelli: una mesh sola, mossa nel vertex shader. aRig = angolo, è una lamella, corsa.
  const mech = attribute<'vec4'>('aRig', 'vec4');
  const turned = mech.x.sub(open.mul(mech.y).mul(LEAF.throw));
  const arm = positionLocal.x.add(mech.z.mul(bolt));
  const pin = mech.y.mul(LEAF.pin * LEAF.scale);
  const mechAt = vec3(
    arm.mul(turned.cos()).sub(positionLocal.y.mul(turned.sin())).add(pin.mul(mech.x.cos().sub(turned.cos()))),
    arm.mul(turned.sin()).add(positionLocal.y.mul(turned.cos())).add(pin.mul(mech.x.sin().sub(turned.sin()))),
    positionLocal.z,
  );
  const works = new Bench(seed);
  for (let i = 0; i < LEAF.count; i++) {
    works.add(leaf(), 'tint2', { at: [0, 0, -0.2], rot: [0, -LEAF.tilt, 0], scale: LEAF.scale, tone: i % 2 ? -0.62 : -0.46 }, [(i / LEAF.count) * TAU, 1, 0, 0]);
  }
  for (let i = 0; i < 6; i++) {
    const at: Rig = [Math.PI / 2 + (i / 6) * TAU, 0, -0.8, 0];
    works.add(block(1.3, 0.56, 0.3, 0.05), 'tint2', { at: [4.2, 0, 0.6], tone: 0.3 }, at);
    works.add(block(0.3, 0.74, 0.38, 0.05), 'tint1', { at: [4.84, 0, 0.6], tone: 0.1 }, at);
    works.add(block(0.24, 0.24, 0.3, 0.04), 'accent', { at: [3.9, 0, 0.72] }, at);
  }
  door.mesh(works.merge(), lacquer({ position: asVec3(mechAt) })).frustumCulled = false;

  // La luce che aspetta dietro le lamelle, e i raggi che ne escono.
  const toEdge = uv().sub(0.5).length().mul(2);
  const glare = asVec3(mix(kit.tone('tint1', 0.9), gold, smoothstep(0.15, 0.95, toEdge)));
  door.mesh(new THREE.CircleGeometry(3.3, 40), kit.custom(glare, { airy: false }), { at: [0, 0, -0.6] });
  const from = positionLocal.xy;
  const spoke = abs(fract(from.y.atan(from.x).div(TAU).mul(WEDGES / 2).add(clock.mul(0.04))).sub(0.5));
  const fade = float(1).sub(smoothstep(2, 9.5, length(from))).mul(smoothstep(0.6, 2, length(from)));
  const rays = door.mesh(new THREE.PlaneGeometry(20, 16), kit.veil(gold, asFloat(smoothstep(0.24, 0.27, spoke).mul(fade).mul(open).mul(0.62))), { at: [0, 0, 0.84] });
  rays.visible = false;
  // Il velo è più grande del portale: se si potesse toccare, risponderebbe mezza navata.
  rays.raycast = () => undefined;

  // Quattordici lumi, uno per lastra: si accendono quando la loro si gira.
  const lit = Array.from({ length: 14 }, () => 0);
  const isLit = asFloat(uniformArray(lit, 'float').element(instanceIndex));
  const lampColor = mix(kit.tone('accent'), kit.tone('secondary'), step(6.5, float(instanceIndex)));
  const bulb = asVec3(mix(lampColor.mul(0.42), mix(lampColor, vec3(1), 0.45), isLit));
  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.84, 0.28, 0.1), kit.custom(bulb, { airy: false }), 14);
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
  const slabs = SIDES.flatMap((side): Slab[] => {
    const sign = SIGN[side];
    const yaw = -sign * FILE.yaw;
    dress(kit.piece(`piedistalli-${side}`, { entrance: 'rise', delay: 0.16, loose: 0.4, apart: [sign * 0.7, 0, 0] }), stone, (bench) => {
      for (let i = 0; i < FILE.count; i++) {
        const at = (y: number): SetPlacement => ({ at: [sign * seatX(i), y, FILE.z - i * FILE.step], rot: [0, yaw, 0] });
        // Spigoli vivi: con lo smusso il gesso raddoppia ogni riga.
        bench.add(new THREE.BoxGeometry(1.18, 0.1, 0.74), 'body', { ...at(FLOOR + 0.05), tone: -0.1 });
        bench.add(new THREE.BoxGeometry(0.98, 0.2, 0.56), 'body', at(FLOOR + 0.2));
        bench.add(new THREE.BoxGeometry(1.14, 0.1, 0.7), 'tint1', { ...at(FILE.top - 0.05), tone: -0.04 });
      }
    });
    return Array.from({ length: FILE.count }, (_, seat) => {
      const piece = kit.piece(`lastra-${side}-${seat}`, {
        at: [sign * seatX(seat), FILE.top, FILE.z - seat * FILE.step],
        rot: [0, yaw, 0],
        entrance: 'fold',
        delay: 0.34 + seat * 0.06,
        loose: 0.8,
        apart: [sign * 0.7, 0, 0],
        tap: 'Gira la lastra',
      });
      dress(piece, metal, (bench) => {
        const middle = CARD.h / 2 + 0.03;
        const front = CARD.t / 2;
        const slot = COLOR[side];
        bench.add(extrude(chamferRect(CARD.w, CARD.h, 0.13), CARD.t, 0.018), slot, { at: [0, middle, 0], glow: 0.5 });
        bench.add(new THREE.BoxGeometry(CARD.w - 0.2, 0.18, 0.03), 'tint1', { at: [0, CARD.h - 0.13, front], glow: 0.2 });
        bench.add(new THREE.BoxGeometry(CARD.w - 0.2, CARD.h - 0.48, 0.03), 'tint3', { at: [0, middle - 0.14, front], glow: 0.45, tone: -0.1 });
        const mark = seed();
        const isSplit = seat === 0 || seat === 5;
        const printed: SetPlacement = { at: [0, middle - 0.14, front + 0.02], scale: [0.66, 0.66, 0.6], tone: -0.4, outline: isSplit ? undefined : mark };
        for (const shape of emblem(seat)) bench.add(shape, slot, printed);
        // Il retro: ottone, con le due barre del marchio.
        bench.add(new THREE.BoxGeometry(CARD.w - 0.18, CARD.h - 0.2, 0.03), 'tint1', { at: [0, middle, -front], glow: 0.3 });
        SIDES.forEach((bar, k) => {
          const slash = extrude([[-0.15, -0.42], [0.04, -0.42], [0.15, 0.42], [-0.04, 0.42]], 0.03, 0);
          bench.add(slash, COLOR[bar], { at: [(k === 0 ? 1 : -1) * 0.15, middle, -front - 0.02], rot: [0, Math.PI, 0] });
        });
      });
      return {
        piece,
        side,
        seat,
        flip: new Spring({ stiffness: 58, damping: 8.5 }),
        lean: new Spring({ stiffness: 120, damping: 6.5 }),
        lift: new Spring({ stiffness: 130, damping: 11 }),
        flipIn: 0,
        turns: 1,
        pushIn: 0,
        push: 0,
      };
    });
  });

  // ---------------------------------------------------------------- scala d'archivio
  const ladder = kit.piece('scala', { at: [NAVE.half - 1.06, FLOOR, 0], entrance: 'back', delay: 0.4, loose: 0.5, tap: 'Spingi la scala' });
  const LEAN = 0.14;
  dress(ladder, metal, (bench) => {
    for (const edge of [-1, 1]) {
      bench.add(block(0.1, 4.6, 0.09, 0.02), 'copper', { at: [2.24 * LEAN, 2.3, edge * 0.36], rot: [0, 0, -LEAN] });
      bench.add(cylinder(0.12, 0.12, 0.08, 14, 0.02), 'rubber', { at: [0, 0.12, edge * 0.36], rot: [Math.PI / 2, 0, 0] });
    }
    for (let i = 0; i < 9; i++) bench.add(new THREE.BoxGeometry(0.1, 0.07, 0.66), 'copper', { at: [(0.42 + i * 0.47) * LEAN, 0.42 + i * 0.47, 0], tone: 0.14 });
  });
  // Tra un piolo e l'altro il dito passerebbe: la presa è un blocco pieno, che si tocca ma non si disegna.
  ladder.mesh(new THREE.BoxGeometry(0.3, 4.6, 0.9), metal, { at: [2.24 * LEAN, 2.3, 0], rot: [0, 0, -LEAN] }).visible = false;
  /** Dove si ferma lungo la rotaia: una volta sì e una no davanti, dove la si raggiunge. */
  const STOPS = [-5.7, -10.6, -5.7, -14] as const;
  let stop = 0;
  const roll = new Spring({ stiffness: 9, damping: 4.4 }, STOPS[0]);

  // ---------------------------------------------------------------- pulviscolo nelle lame
  const MOTES = 72;
  const mote = instanceIndex;
  const life = fract(hash(mote).add(clock.mul(hash(mote.add(9)).mul(0.02).add(0.008))));
  const flank = step(MOTES / 2, float(mote)).mul(2).sub(1);
  const along = hash(mote.add(3)).mul(0.8).add(0.12).add(life.mul(0.08));
  const rise = hash(mote.add(5)).mul(1.5).add(life.mul(0.3));
  const inside = hash(mote.add(7)).sub(0.5).mul(1.5);
  const moteAt = vec3(
    positionLocal.x.add(along.mul(NAVE.half).add(inside.mul(tilt.x)).mul(flank)),
    positionLocal.y.add(FLOOR).add(rise.mul(legs)).add(inside.mul(tilt.y)),
    along.mul(-7.3).sub(0.3).sub(rise.mul(3)).add(inside.mul(tilt.z)),
  );
  const moteColor = asVec3(mix(kit.tone('cream'), kit.tone('tint1', 0.55), open));
  const moteAlpha = asFloat(smoothstep(0, 0.2, life).mul(float(1).sub(smoothstep(0.75, 1, life))).mul(polish).mul(0.8));
  const dust = new THREE.InstancedMesh(new THREE.CircleGeometry(0.03, 5), kit.veil(moteColor, moteAlpha, { position: asVec3(moteAt) }), MOTES);
  dust.frustumCulled = false;
  for (let i = 0; i < MOTES; i++) dust.setMatrixAt(i, matrix.identity());
  kit.piece('pulviscolo', { entrance: 'none', loose: 0 }).group.add(dust);

  // ---------------------------------------------------------------- schede in volo
  // Un cassetto aperto in fretta e il portale che si spalanca fanno volare qualche scheda: salgono, si rigirano, planano.
  const flight = { from: uniform(new THREE.Vector3()), push: uniform(new THREE.Vector3()), spread: uniform(1), size: uniform(1), age: uniform(9) };
  const luck = vec3(hash(instanceIndex.add(21)), hash(instanceIndex.add(47)), hash(instanceIndex.add(83))).sub(0.5).mul(2);
  const aloft = flight.age.sub(luck.y.add(1).mul(0.12)).max(0);
  const glide = float(1).sub(aloft.mul(-1.9).exp()).div(1.9);
  const pitch = aloft.mul(luck.x.mul(2).add(4)).add(luck.z.mul(3));
  const yaw = aloft.mul(luck.z.mul(2)).add(luck.x.mul(3));
  const alive = smoothstep(0, 0.08, aloft).mul(float(1).sub(smoothstep(2.7, 3.2, aloft))).mul(flight.size);
  const flap = positionLocal.y.mul(pitch.sin());
  const sheetAt = vec3(positionLocal.x.mul(yaw.cos()).add(flap.mul(yaw.sin())), positionLocal.y.mul(pitch.cos()), flap.mul(yaw.cos()).sub(positionLocal.x.mul(yaw.sin())))
    .mul(alive)
    .add(flight.from)
    .add(vec3(flight.push).add(luck.mul(flight.spread)).mul(glide))
    .add(vec3(aloft.mul(4).add(luck.x.mul(6)).sin().mul(0.1), aloft.mul(-0.85), 0));
  const heading = mix(kit.tone('accent'), kit.tone('secondary'), mod(float(instanceIndex), 2));
  const sheets = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.36, 0.25),
    kit.custom(asVec3(mix(kit.tone('tint3', -0.05), heading, step(0.7, uv().y))), { thin: true, position: asVec3(sheetAt) }),
    14,
  );
  sheets.frustumCulled = false;
  sheets.visible = false;
  for (let i = 0; i < 14; i++) sheets.setMatrixAt(i, matrix.identity());
  kit.piece('schede', { entrance: 'none', loose: 0 }).group.add(sheets);
  let flown = 9;
  const fling = (from: THREE.Vector3Like, push: THREE.Vector3Like, spread: number, size: number): void => {
    if (reducedMotion) return;
    flight.from.value.copy(from);
    flight.push.value.copy(push);
    flight.spread.value = spread;
    flight.size.value = size;
    flown = 0;
  };

  // ---------------------------------------------------------------- vita
  const versus = rig.root.userData.versus as VersusState | undefined;
  const aperture = new Spring({ stiffness: 20, damping: 7.4 });
  const clamps = new Spring({ stiffness: 260, damping: 13 });
  const spin = {
    outer: new Spring({ stiffness: 210, damping: 13 }),
    inner: new Spring({ stiffness: 150, damping: 12 }),
    wheel: new Spring({ stiffness: 62, damping: 6.5 }),
  };
  const sweep = new Spring({ stiffness: 40, damping: 8 });
  const beam = { rossa: new Spring({ stiffness: 70, damping: 10 }, 0.86), blu: new Spring({ stiffness: 70, damping: 10 }, 0.86) };
  const flare = new Spring({ stiffness: 50, damping: 12 });
  const lamp = { at: [0, 2.2, -14.5] as [number, number, number], radius: 0.01, slot: 'tint1' as SlotName };
  /** Chi ha vinto ogni sede nella partita in corso. */
  const fate: (Side | null)[] = Array.from({ length: FILE.count }, () => null);
  const seen: Record<Side, number> = { rossa: versus?.shown.rossa ?? 0, blu: versus?.shown.blu ?? 0 };
  const pokes: Record<Side, number> = { rossa: 0, blu: 0 };
  const count: Record<Side, number> = { rossa: 0, blu: 0 };
  /** Secondi da quando la ghiera ha scelto ciascun lato. */
  const picked: Record<Side, number> = { rossa: 9, blu: 9 };
  let turnOf: Side = 'blu';
  /** Quanto vuole stare aperto il portale: lo decidono le file complete. */
  let wanted = 0;
  /** Duelli già giocati nella partita in corso. */
  let played = 0;
  /** Prossimi scatti, in secondi dall'entrata: anello esterno, anello interno, scala. */
  let nextOuter = 0;
  let nextInner = 0;
  let nextRoll = 0;
  /** Secondi che mancano perché la scala arrivi davanti e un cassetto si apra da solo: ci dev'essere su qualcuno. */
  let errand = 0;
  let served = 0;
  /** Le schede escono dal portale una volta sola per apertura. */
  let hasBurst = false;

  const isGold = (slab: Slab): boolean => Math.round(slab.flip.target / Math.PI) % 2 !== 0;
  /** Una fila girata apre il portale a metà; due, o una partita arrivata alla settima sede, lo spalancano. */
  const recount = (): void => {
    count.rossa = 0;
    count.blu = 0;
    for (const slab of slabs) if (isGold(slab)) count[slab.side]++;
    const full = SIDES.filter((side) => count[side] === FILE.count).length;
    const next = full === 2 || played === FILE.count ? 1 : full * 0.55;
    if (next > wanted) {
      spin.wheel.target -= (TAU * 6) / 7;
      emit({ type: 'sfx', id: 'medal_ring', gain: 0.7, rate: next === 1 ? 0.8 : 1 });
      emit({ type: 'sfx', id: 'bronze_bell', gain: next === 1 ? 0.8 : 0.4 });
    } else if (next < wanted) emit({ type: 'sfx', id: 'lantern_door', gain: 0.5, rate: 0.7 });
    wanted = next;
  };
  const turn = (slab: Slab): void => {
    slab.flip.target += Math.PI * slab.turns * SIGN[slab.side];
    slab.lift.kick(1.7);
    recount();
  };
  /** Le vicine prendono il colpo, sempre più tardi e più piano: quelle dietro cadono indietro, quelle davanti in avanti. */
  const topple = (from: Slab, force: number): void => {
    for (const slab of slabs) {
      const gap = slab.seat - from.seat;
      if (slab.side !== from.side || gap === 0) continue;
      slab.pushIn = Math.abs(gap) * 0.06;
      slab.push = (-Math.sign(gap) * force) / Math.abs(gap) ** 0.6;
    }
  };
  /** Uno scatto degli anelli, di `teeth` denti, coi chiavistelli che battono. */
  const ratchet = (teeth: number): void => {
    spin.outer.target += (TAU / 48) * teeth;
    spin.inner.target -= (TAU / 24) * teeth;
    clamps.kick(5);
  };
  const shove = (): void => {
    stop = (stop + 1) % STOPS.length;
    roll.target = STOPS[stop]!;
    errand = roll.target === STOPS[0] ? 2.4 : 0;
  };

  return {
    air: { slot: 'accent', tone: -0.2, from: 15, to: 36, max: 0.22 },
    lamp,
    shadow: 1,
    update({ dt, time, since, onTwos, gaze, pointer, presence, audio }) {
      for (const slab of slabs) {
        if (slab.flipIn > 0 && (slab.flipIn -= dt) <= 0) {
          turn(slab);
          slab.turns = 1;
          emit({ type: 'sfx', id: 'plate_slide', gain: 0.22, rate: 0.9 + slab.seat * 0.06 });
        }
        if (slab.pushIn > 0 && (slab.pushIn -= dt) <= 0) slab.lean.kick(slab.push);
        slab.flip.step(dt);
        slab.lean.step(dt);
        slab.lift.step(dt);
      }
      if (errand > 0 && (errand -= dt) <= 0) {
        const pull = pulls[served++ % pulls.length]!;
        pull.slide.target = 0.85;
        pull.wait = 1.7;
      }
      for (const pull of pulls) {
        if (pull.wait > 0 && (pull.wait -= dt) <= 0) pull.slide.target = pull.rest;
        pull.slide.step(dt);
      }
      flown += dt;
      picked.rossa += dt;
      picked.blu += dt;
      // Il portale è il gemello del diaframma sulla consolle: quando quello si spalanca, lui lascia uno spiraglio.
      const goal = Math.max(wanted, versus ? clamp((versus.iris - 0.6) * 0.9, 0, 0.34) : 0);
      // Le lamelle si muovono solo a chiavistelli ritirati, e i chiavistelli tornano solo a lamelle chiuse.
      clamps.target = goal > 0.02 || aperture.value > 0.06 ? 1 : 0;
      aperture.target = clamps.value > 0.8 ? goal : 0;
      open.value = Math.max(0, aperture.step(dt));
      bolt.value = clamp(clamps.step(dt), -0.12, 1.1);
      spin.outer.step(dt);
      spin.inner.step(dt);
      spin.wheel.step(dt);
      roll.step(dt);
      flare.step(dt);
      sweep.target = (versus?.charge ?? 0) * -1.7;
      sweep.step(dt);
      for (const side of SIDES) {
        const score = versus?.score[side] ?? 0;
        beam[side].target = 0.8 + score * 0.06 + (picked[side] < 1.2 ? 0.34 : 0) + (count[side] === FILE.count ? 0.4 : 0);
        reach[side].value = beam[side].step(dt);
      }
      drift.value = sweep.value + (reducedMotion ? 0 : Math.sin(time * 0.22) * 0.2 + gaze.x * presence * 0.35);
      lamp.radius = Math.max(0.01, open.value * 9, flare.value * 5.5);
      rays.visible = open.value > 0.04;
      if (open.value < 0.2) hasBurst = false;
      else if (!hasBurst && open.value > 0.6) {
        hasBurst = true;
        fling({ x: 0, y: PORTAL.y - 0.6, z: PORTAL.z + 1.2 }, { x: 0, y: 3, z: 8 }, 6.5, 2.2);
      }
      polish.value = reducedMotion ? 1 : clamp((since - 0.45) * 1.8, 0, 1);

      if (!onTwos) return;
      if (!reducedMotion) {
        if (since > nextOuter) {
          nextOuter = since + 1.5;
          spin.outer.target += TAU / 48;
        }
        if (since > nextInner) {
          nextInner = since + 2.3;
          spin.inner.target -= TAU / 24;
        }
        if (since > nextRoll) {
          nextRoll = since + 11;
          shove();
        }
      }
      outer.group.rotation.z = spin.outer.value;
      inner.group.rotation.z = spin.inner.value;
      wheel.group.rotation.z = spin.wheel.value;
      helm.value = spin.wheel.value;
      ladder.group.position.z = roll.value;
      // In cima è appesa alla rotaia: le ruote restano indietro.
      ladder.group.rotation.x = clamp(roll.velocity * 0.03, -0.12, 0.12);
      for (const { piece, slide } of pulls) piece.group.position.x = -Math.max(0, slide.value);
      sheets.visible = flown < 3.6;
      flight.age.value = flown;

      const duels = versus ? versus.score.rossa + versus.score.blu : 0;
      if (duels !== played) {
        played = duels;
        if (played === 0) fate.fill(null);
        recount();
      }
      for (const side of SIDES) {
        if (!versus || versus.shown[side] === seen[side]) continue;
        seen[side] = versus.shown[side];
        // Lastra cambiata sulla consolle: la fila intera fa un giro completo e torna dov'era.
        for (const slab of slabs) {
          if (slab.side !== side || slab.flipIn > 0) continue;
          slab.flipIn = 0.02 + slab.seat * 0.06;
          slab.turns = 2;
        }
      }
      const beat = audio.live && !reducedMotion ? audio.bass : 0;
      // Da fermo un lume alla volta fa il giro del portale, poi riposa per altrettanto.
      const lap = reducedMotion ? 28 : Math.floor(since * 2) % 28;
      const cursor = lap < 7 ? lap : 20 - lap;
      for (let i = 0; i < slabs.length; i++) {
        const slab = slabs[i]!;
        const { piece, side, seat, flip, lean, lift } = slab;
        const sign = SIGN[side];
        const won = fate[seat];
        const wave = picked[side] - seat * 0.05;
        lift.target = (wave > 0 && wave < 1 ? 0.3 : 0) + (won === side ? 0.24 : 0);
        lean.target = (won && won !== side ? -0.3 : 0) - (versus?.charge ?? 0) * 0.2;
        const sway = reducedMotion ? 0 : Math.sin(time * 0.9 + seat * 1.1 + sign);
        // Le lastre seguono chi guarda, come i ritratti nei corridoi.
        const aim = Math.atan2(pointer.x - sign * seatX(seat), seat * FILE.step - FILE.z) + sign * FILE.yaw;
        const look = reducedMotion ? 0 : clamp(aim * 0.55, -0.4, 0.4) * presence;
        piece.group.rotation.set(lean.value + sway * 0.014, flip.value + look + sway * 0.03, sway * 0.01);
        piece.group.position.y = Math.max(0, lift.value) + Math.abs(Math.sin(flip.value)) * 0.14 + beat * 0.05;
        // I lumi tengono il conto: pieni per le lastre girate e le sedi vinte, a metà per chi è di turno.
        const idle = i === cursor ? 0.45 : audio.live && !reducedMotion ? audio.spectrum[i]! * 0.6 : 0;
        const glow = isGold(slab) || won === side ? 1 : wave > 0 && wave < 1 ? 0.7 : idle;
        // La musica li fa respirare piano: niente lampeggi.
        lit[i] = lit[i]! + (glow - lit[i]!) * (audio.live && glow === idle ? 0.14 : 0.5);
      }
      for (const side of SIDES) golden[side].value = count[side] / FILE.count;
    },
    onEvent(event) {
      if (event.type === 'sfx' && event.id === 'dial_click' && event.rate !== undefined) {
        // Una tacca della ghiera: tocca all'altro lato, come nelle estrazioni a turno.
        picked[turnOf] = 9;
        turnOf = turnOf === 'rossa' ? 'blu' : 'rossa';
        picked[turnOf] = 0;
        ratchet(turnOf === 'rossa' ? 1 : -1);
      } else if (event.type === 'impact' && versus?.winner) {
        const seat = versus.score.rossa + versus.score.blu - 1;
        if (seat >= 0 && seat < FILE.count) fate[seat] = versus.winner;
        beam[versus.winner].kick(7);
        ratchet(4);
      } else if (event.type === 'rim') flare.target = event.power > 1 ? 1 : 0;
    },
    onTap(name) {
      const slab = slabs.find(({ piece }) => piece.group.name === name);
      if (slab) {
        turn(slab);
        topple(slab, 5);
        emit({ type: 'sfx', id: 'plate_slide', gain: 0.5, rate: 0.95 + slab.seat * 0.04 });
        // Chi insiste tre volte sulla stessa fila fa partire il domino vero: si girano tutte quelle che mancano.
        if (++pokes[slab.side] % 3 !== 0) return;
        for (const other of slabs) {
          if (other.side === slab.side && other !== slab && !isGold(other)) other.flipIn = 0.12 + Math.abs(other.seat - slab.seat) * 0.12;
        }
        return;
      }
      const pull = pulls.find(({ piece }) => piece.group.name === name);
      if (pull) {
        const isOut = pull.slide.target > 0.8;
        pull.slide.target = isOut ? pull.rest : 1;
        pull.wait = isOut ? 0 : 1.8;
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.6, rate: isOut ? 0.85 : 1 });
        if (!isOut) fling(pull.at, { x: -1.5, y: 3.6, z: 0.4 }, 1.3, 1);
      } else if (name === 'portale') {
        // Da aperto, il volantino richiude: le lastre girate tornano al loro posto, a cominciare da quelle sotto il portale.
        if (wanted > 0) {
          pokes.rossa = 0;
          pokes.blu = 0;
          for (const other of slabs) if (isGold(other)) other.flipIn = 0.1 + (FILE.count - 1 - other.seat) * 0.07;
        }
        spin.wheel.target -= TAU / 7;
        spin.wheel.kick(-3);
        ratchet(2);
        emit({ type: 'sfx', id: 'dial_click', gain: 0.8, rate: 0.6 });
      } else if (name === 'scala') {
        shove();
        nextRoll += 8;
        emit({ type: 'sfx', id: 'plate_slide', gain: 0.4, rate: 0.7 });
      }
    },
    onImpact(origin, strength) {
      for (const slab of slabs) {
        slab.pushIn = 0.05 + slab.seat * 0.05;
        slab.push = -2.6 * strength;
      }
      for (const { slide } of pulls) slide.kick((2.2 + origin.x) * strength);
    },
    onEnter() {
      for (const slab of slabs) {
        slab.flip.snap(0);
        slab.lean.snap(0);
        slab.lift.snap(0);
        slab.flipIn = 0;
        slab.pushIn = 0;
        slab.turns = 1;
      }
      for (const pull of pulls) {
        pull.slide.snap(pull.rest);
        pull.wait = 0;
      }
      for (const side of SIDES) {
        pokes[side] = 0;
        picked[side] = 9;
        if (versus) seen[side] = versus.shown[side];
      }
      fate.fill(null);
      played = 0;
      wanted = 0;
      recount();
      nextOuter = 1.5;
      nextInner = 2.3;
      nextRoll = 9;
      errand = 0;
      flown = 9;
      hasBurst = false;
      stop = 0;
      roll.snap(STOPS[0]);
      aperture.snap(0);
      clamps.snap(0);
      flare.snap(0);
      // Il portale arriva ancora in moto e si ferma con gli altri pezzi.
      const coast = reducedMotion ? 0 : 1;
      spin.outer.snap(-1.1 * coast);
      spin.outer.target = 0;
      spin.inner.snap(1.4 * coast);
      spin.inner.target = 0;
      spin.wheel.snap(2.4 * coast);
      spin.wheel.target = 0;
    },
  };
}
