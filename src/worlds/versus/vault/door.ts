import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  attribute,
  cameraPosition,
  dot,
  exp,
  float,
  fract,
  int,
  length,
  max,
  mix,
  mod,
  normalWorld,
  positionGeometry,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../../engine/worlds/types';
import { sheenOf } from './hall';
import { AMBER, BACK, DOOR, hairline, type HallLight, MOON, Vec } from './light';
import { ALLOY, crisp, type Dress, dressed, inward, LIT, pack, plate, radial, stud, TAU, turned } from './shape';

/**
 * La porta del Caveau 07: profilo, raggi e leghe vengono da `VaultLock.ts`. L'anello coi fari resta murato;
 * il disco si spacca sulla giunzione e i due battenti rientrano nel muro. Il volantino è in due metà come il resto:
 * solo dopo un giro intero la sua spaccatura torna sulla giunzione e la porta può aprirsi.
 */

const OUTER = 4.31;
const SEAT = 3.657;
export const LAMPS = 3.773;
/** I fari, uno ogni sesto di giro dalla destra in su: gli ultimi due starebbero nel pavimento, con i soli spigoli fuori. */
export const BEACONS = 4;
const SLIT = 0.036;

/** Sezione del portale dal bordo al mozzo: raggio, sporgenza, lega, quanta luce prende, se porta incisioni. */
const RING: readonly (readonly [number, number, string, number, boolean?])[] = [
  [OUTER, 0.45, ALLOY.ink, 0.26],
  [4.234, 0.54, ALLOY.iron, 0.48],
  [4.163, 0.54, ALLOY.slate, 0.5],
  [4.142, 0.502, ALLOY.brass, 0.72],
  [4.08, 0.502, ALLOY.ink, 0.19],
  [4.025, 0.608, ALLOY.iron, 0.64],
  [3.811, 0.608, ALLOY.slate, 0.55, true],
  [3.782, 0.56, ALLOY.nickel, 0.45],
  [3.706, 0.56, ALLOY.dusk, 0.3],
  // Da qui in dietro è la gola del muro, che si vede solo a porta aperta.
  [3.68, 0.2, ALLOY.pale, 0.7],
  [3.68, -0.5, ALLOY.slate, 0.5],
  [3.68, -0.62, ALLOY.brass, 0.8],
  [3.68, -1.02, ALLOY.dusk, 0.6],
];
const LEAF: typeof RING = [
  [SEAT, 0.71, ALLOY.slate, 0.47],
  [3.58, 0.71, ALLOY.dusk, 0.32],
  [3.546, 0.753, ALLOY.pale, 0.93],
  [3.136, 0.753, ALLOY.brass, 0.8, true],
  [3.1, 0.72, ALLOY.nickel, 0.98],
  [3.1, 0.5, ALLOY.dusk, 0.36],
  [2.78, 0.5, ALLOY.ink, 0.17],
  [2.765, 0.58, ALLOY.brass, 0.65],
  [2.722, 0.58, ALLOY.iron, 0.4],
  [2.69, 0.515, ALLOY.dusk, 0.29],
  [1.71, 0.515, ALLOY.iron, 0.62, true],
  [1.67, 0.59, ALLOY.nickel, 0.5],
  [1.56, 0.59, ALLOY.slate, 0.6, true],
  [1.53, 0.56, ALLOY.ink, 0.25],
  [1.45, 0.56, ALLOY.dusk, 0.26],
  [1.384, 0.72, ALLOY.iron, 0.53],
  [1.21, 0.72, ALLOY.slate, 0.5],
  [1.2, 0.804, ALLOY.ink, 0.37],
  [1.181, 0.84, ALLOY.pale, 0.8],
  [0.907, 0.84, ALLOY.brass, 0.66, true],
  [0.892, 0.814, ALLOY.dusk, 0.31],
  [0.823, 0.89, ALLOY.nickel, 0.59],
  [0.78, 0.919, ALLOY.pale, 0.9],
  [0, 0.919, ALLOY.nickel, 0.81],
];
/** Quanto è spesso un battente dietro la faccia. */
const DEPTH = 0.62;

type Half = 1 | -1;

/** I sei chiavistelli nell'ordine in cui cedono: si comincia in basso a sinistra e si gira in senso orario. */
const BOLTS = [(7 * Math.PI) / 6, (5 * Math.PI) / 6, Math.PI / 2, Math.PI / 6, (11 * Math.PI) / 6, -Math.PI / 2];
const isUpright = (a: number): boolean => Math.abs(Math.cos(a)) < 0.1;
const STROKE = -0.262;

/** Oltre questo codice di `engraved` il pezzo è inciso a righello: ciò che avanza è mezza larghezza della barra. */
const RULER = 2;

/**
 * Raggio del volantino, di quanto sporge dal piano e dove finiscono le impugnature.
 * Sporgendo scivola di lato con chi guarda: più largo di così coprirebbe il numero del caveau.
 */
export const WHEEL = { r: 1.6, z: 1.2, grip: 2.12 } as const;

function ringGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  let from: readonly [number, number] = [OUTER, 0.02];
  for (const [r, z, hex, light, engraved] of RING) {
    pieces.push(dressed(turned([from, [r, z]], 144), { hex, light, turned: 1, engraved: engraved ? 1 : 0 }));
    from = [r, z];
  }
  for (let i = 0; i < 36; i++) {
    const a = (TAU * (i + 0.5)) / 36;
    pieces.push(...stud(3.93 * Math.cos(a), 3.93 * Math.sin(a), 0.608, 0.054));
  }
  for (let i = 0; i < BEACONS; i++) {
    const a = (i * TAU) / 6;
    const block = (w: number, h: number, d: number, z: number, hex: string, light: number, lamp = 0): void => {
      pieces.push(dressed(radial(plate(w, h, d), a, LAMPS, 0, z), { hex, light, lamp }));
    };
    block(0.48, 0.84, 0.279, 0.714, ALLOY.dusk, 0.41);
    block(0.378, 0.736, 0.056, 0.875, ALLOY.pale, 0.86);
    block(0.263, 0.635, 0.026, 0.909, ALLOY.ink, 0.32);
    block(0.161, 0.543, 0.028, 0.928, '#FFCA79', 0.67, LIT.lamp + i);
    // Le quattro viti che tengono la mascherina di ogni faro.
    for (const u of [-0.155, 0.155]) for (const v of [-0.33, 0.33]) {
      const [x, y] = [(LAMPS + u) * Math.cos(a) - v * Math.sin(a), (LAMPS + u) * Math.sin(a) + v * Math.cos(a)];
      pieces.push(...stud(x, y, 0.9, 0.02));
    }
  }
  return pack(pieces);
}

/** Il taglio del battente lungo la giunzione, con le lamine d'ottone e i perni di centraggio. */
function cutFace(half: Half): THREE.BufferGeometry[] {
  const upper = LEAF.map(([r, z]) => new THREE.Vector2(r, z));
  const lower = upper.slice(0, -1).reverse().map(({ x, y }) => new THREE.Vector2(-x, y));
  const contour = [new THREE.Vector2(SEAT, -DEPTH), ...upper, ...lower, new THREE.Vector2(-SEAT, -DEPTH)];
  const position: number[] = [];
  for (const face of THREE.ShapeUtils.triangulateShape(contour, [])) {
    // Il battente di destra mostra il taglio a sinistra: stesso profilo, giro opposto.
    for (const i of half === 1 ? [...face].reverse() : face) position.push(0, contour[i!]!.x, contour[i!]!.y);
  }
  const face = new THREE.BufferGeometry();
  face.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  face.computeVertexNormals();
  const pieces = [dressed(face, { hex: ALLOY.slate, light: 0.9 })];
  for (const y of [-3.2, -2.35, -1.5, 1.5, 2.35, 3.2]) {
    pieces.push(dressed(plate(0.62, 0.09, 0.03).rotateY((-half * Math.PI) / 2).translate(-half * 0.012, y, -0.16), { hex: ALLOY.brass, light: 1 }));
    // Un battente ha i perni, l'altro i loro fori.
    const [length, x, look] = half === 1 ? [0.34, -0.17, { hex: ALLOY.nickel, light: 1, turned: 2 }] : [0.02, 0.012, { hex: ALLOY.ink, light: 0.2 }];
    pieces.push(dressed(new THREE.CylinderGeometry(0.13, 0.13, length, 20).rotateZ(Math.PI / 2).translate(x, y + 0.38, -0.14), look));
  }
  return pieces;
}

function leafGeometry(half: Half): THREE.BufferGeometry {
  const pieces = cutFace(half);
  const start = half === 1 ? -0.25 : 0.25;
  const isMine = (x: number): boolean => x * half > 0;
  let from: readonly [number, number] = [SEAT, -DEPTH];
  for (const [r, z, hex, light, engraved] of LEAF) {
    pieces.push(dressed(turned([from, [r, z]], 144, start, 0.5), { hex, light, turned: 1, engraved: engraved ? 1 : 0 }));
    from = [r, z];
  }
  for (let i = 0; i < 12; i++) {
    const a = (TAU * (i + 0.5)) / 12;
    if (isMine(Math.cos(a))) pieces.push(...stud(1.034 * Math.cos(a), 1.034 * Math.sin(a), 0.84, 0.088));
  }
  for (let i = 0; i < 120; i++) {
    const a = (TAU * (i + 0.5)) / 120;
    if (!isMine(Math.cos(a))) continue;
    // Stecche d'acciaio, smussate quanto basta perché ognuna prenda la sua lama di luce.
    const slat = plate(0.224, Math.abs(Math.cos(a)) < 0.044 ? 0.07 : 0.088, 0.152, 0.027);
    pieces.push(dressed(radial(slat, a, 2.946, 0, 0.576), { hex: ALLOY.nickel, light: 0.6 }));
  }
  BOLTS.forEach((a, i) => {
    const isSplit = isUpright(a);
    const h = isSplit ? 0.341 : 0.728;
    const width = h - 0.158;
    for (const mid of isSplit ? [-0.217, 0.217] : [0]) {
      const x = 2.3 * Math.cos(a) - mid * Math.sin(a);
      if (!isMine(x)) continue;
      const moving = { bolt: i + 1, travel: inward(a, STROKE) };
      type Extra = Omit<Dress, 'hex' | 'light'>;
      const block = (r: number, offset: number, w: number, tall: number, d: number, z: number, hex: string, light: number, extra?: Extra): void => {
        pieces.push(dressed(radial(plate(w, tall, d), a, r, mid + offset, z), { hex, light, ...extra }));
      };
      block(2.314, 0, 1.905, h, 0.23, 0.639, ALLOY.dusk, 0.58);
      for (const s of [-1, 1]) block(2.324, s * (h / 2 - 0.047), 1.733, 0.04, 0.068, 0.815, ALLOY.brass, 0.74);
      block(2.326, 0, 1.702, width, 0.098, 0.857, ALLOY.slate, 0.64, moving);
      block(2.369, 0, 1.384, width, 0.084, 0.94, ALLOY.nickel, 0.7, { ...moving, engraved: isSplit ? 0 : RULER + width / 2 });
      // La punta accesa: arancio finché il chiavistello è dentro l'anello.
      block(3.13, 0, 0.1, width * 0.94, 0.07, 0.95, ALLOY.pale, 0.9, moving);
      block(3.215, 0, 0.075, width * 0.9, 0.09, 0.95, '#FFB45A', 1, { ...moving, lamp: LIT.tip + i });
      const [cx, cy] = [2.86 * Math.cos(a) - mid * Math.sin(a), 2.86 * Math.sin(a) + mid * Math.cos(a)];
      pieces.push(...stud(cx, cy, 0.982, isSplit ? 0.056 : 0.086, moving));
      block(1.494, 0, 0.301, h + 0.016, 0.082, 1.039, ALLOY.iron, 0.74);
      block(1.561, 0, 0.025, h - 0.074, 0.012, 1.084, ALLOY.pale, 0.75);
    }
  });
  return pack(pieces);
}

/** Mezzo volantino: corona, tre razze con la loro impugnatura, i due morsetti che lo chiudono sull'altra metà. */
function wheelGeometry(half: Half): THREE.BufferGeometry {
  const { r, z } = WHEEL;
  const polished = 2;
  const start = half === 1 ? -0.25 : 0.25;
  const pieces: THREE.BufferGeometry[] = [
    dressed(new THREE.TorusGeometry(r, 0.074, 16, 56, Math.PI).rotateZ(start * TAU).translate(0, 0, z), { hex: '#D2A85A', light: 1, turned: polished }),
    dressed(turned(crisp([[1.3, 0.74], [1.3, 1.02], [1.27, 1.07], [1.22, 1.07], [1.19, 1.03], [1.19, 0.8]]), 96, start, 0.5), { hex: ALLOY.iron, light: 1.3, turned: 1 }),
  ];
  /** Pezzo al tornio con l'asse lungo il raggio. */
  const along = (a: number, profile: readonly (readonly [number, number])[], look: { hex: string; light: number }): void => {
    pieces.push(dressed(turned(profile, 20).rotateY(Math.PI / 2).rotateZ(a).translate(0, 0, z), { ...look, turned: polished }));
  };
  const brass = { hex: '#D8AE62', light: 1 };
  const chrome = { hex: ALLOY.nickel, light: 1 };
  for (const k of [-1, 0, 1]) {
    const a = (half === 1 ? 0 : Math.PI) + (k * TAU) / 6;
    // Razza d'acciaio: zoccolo avvitato nel mozzo, anello d'ottone, fusto dritto, bicchiere che stringe la corona.
    along(a, crisp([[0.12, 1.16], [0.12, 1.29], [0.1, 1.31]]), chrome);
    along(a, crisp([[0.106, 1.31], [0.106, 1.335], [0.058, 1.345]]), brass);
    along(a, crisp([[0.058, 1.34], [0.05, 1.45], [0.072, 1.46], [0.072, 1.48], [0.09, 1.49], [0.09, 1.54]]), chrome);
    along(a, crisp([[0.086, 1.66], [0.086, 1.72], [0.062, 1.74]]), brass);
    along(a, [[0.064, 1.73], [0.094, 1.775], [0.108, 1.87], [0.098, 1.99], [0.062, 2.06]], { hex: '#17130F', light: 1 });
    along(a, crisp([[0.058, 2.05], [0.058, 2.095], [0.036, 2.11], [0, WHEEL.grip]]), brass);
    pieces.push(...stud(1.245 * Math.cos(a + TAU / 12), 1.245 * Math.sin(a + TAU / 12), 1.07, 0.028));
  }
  for (const s of [-1, 1]) {
    const clamp = plate(0.12, 0.24, 0.24, 0.028).translate(half * 0.07, s * r, z);
    pieces.push(dressed(clamp, { hex: ALLOY.nickel, light: 0.95 }), ...stud(half * 0.07, s * r, z + 0.115, 0.034));
  }
  return pack(pieces);
}

/** Incisioni sul piano del portale: rosso taglia, verde riempie d'oro. */
function engravings(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, size, size);
  c.translate(size / 2, size / 2);
  c.scale(size / (2 * OUTER), size / (2 * OUTER));
  const ringOf = (r: number, w: number, rgb: string): void => {
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.strokeStyle = rgb;
    c.lineWidth = w;
    c.stroke();
  };
  for (const r of [0.96, 1.12, 1.6, 2.0, 2.62, 3.17, 3.52, 3.87]) ringOf(r, 0.02, '#c00000');
  for (const r of [1.75, 2.58, 3.2]) ringOf(r, 0.016, '#009a00');
  for (let i = 0; i < 180; i++) {
    c.save();
    c.rotate((i * TAU) / 180);
    const isLong = i % 15 === 0;
    const h = isLong ? 0.293 : i % 5 === 0 ? 0.195 : 0.096;
    const w = isLong ? 0.042 : i % 5 === 0 ? 0.026 : 0.018;
    c.fillStyle = '#d00000';
    c.fillRect(-w / 2, -3.18 - h, w, h);
    if (i % 3 === 0) c.fillRect(-0.02, -4.11, 0.04, isLong ? 0.13 : 0.07);
    c.restore();
  }
  c.fillStyle = '#00dc00';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.save();
  c.scale(1 / 200, 1 / 200);
  c.fontStretch = 'expanded';
  c.font = '800 19px Archivo, sans-serif';
  c.fillText('CAVEAU', 487, 58, 94);
  c.fillText('ARCHIVE', -474, 46);
  // Alte e strette, quanto lo spazio fra la corona del volantino e le stecche.
  c.font = '900 124px Archivo, sans-serif';
  c.translate(487, -6);
  c.scale(94 / c.measureText('07').width, 1);
  c.fillText('07', 0, 0);
  c.restore();
  c.save();
  c.translate(-2.37, -0.055);
  c.transform(1, 0, -0.38, 1, 0, 0);
  for (const x of [-0.135, 0.025]) c.fillRect(x, -0.155, 0.11, 0.31);
  c.restore();
  return new THREE.CanvasTexture(canvas);
}

export interface Door {
  group: THREE.Group;
  /** Mette la porta in posa: apertura dei battenti e rientro nel muro in unità della sala, giro del volantino in radianti. */
  pose(gap: number, sink: number, turn: number): void;
  /** Quanto è rientrato ogni chiavistello, 0-1. */
  bolts: number[];
  /** Livello dei sei fari, 0-1. */
  lamps: number[];
  dispose(): void;
}

interface DoorInputs {
  light: HallLight;
  tide: Vec3Node;
  steel: THREE.Texture;
  reflections: THREE.Texture;
}

export function buildDoor({ light, tide, steel, reflections }: DoorInputs): Door {
  const group = new THREE.Group();
  group.position.set(0, DOOR.y, BACK);
  group.scale.setScalar(DOOR.scale);
  const print = engravings();
  const wheelTurn = uniform(0);
  const scalar = (node: unknown): FloatNode => node as FloatNode;
  // Un livello per ogni codice di `LIT`: 0 spento, sei fari, sei punte, i fili sempre accesi.
  const glow = uniformArray(Array.from({ length: 14 }, () => 0), 'float');
  const strokes = uniformArray(Array.from({ length: 7 }, () => 0), 'float');

  const metal = new THREE.MeshBasicNodeMaterial();
  const alloy = attribute<'vec3'>('alloy', 'vec3');
  const finish = attribute<'vec4'>('finish', 'vec4');
  const travel = attribute<'vec3'>('travel', 'vec3');
  const stroke = strokes.element(int(travel.z.add(0.5))) as unknown as FloatNode;
  metal.positionNode = positionLocal.add(vec3(travel.xy.mul(stroke), 0)) as unknown as Vec3Node;
  /** Quanto è accesa la punta del chiavistello di cui il pezzo fa parte: 0 per ciò che sta fermo. */
  const tipped = varying(stroke.mul(-0.94).add(1).mul(step(0.5, travel.z))) as unknown as FloatNode;
  const lit = varying(glow.element(int(finish.w.add(0.5))) as unknown as FloatNode) as unknown as FloatNode;
  const flat = varying(positionGeometry.xy) as unknown as Vec2Node;
  const radius = max(length(flat), 0.03);
  const out = flat.div(radius);
  const isPolished = step(1.5, finish.y);
  const isTurned = finish.y.mul(isPolished.oneMinus());

  const isRuler = step(RULER, finish.z);
  const mark = texture(print, flat.div(OUTER * 2).add(0.5)).rg.mul(step(0.5, finish.z)).mul(isRuler.oneMinus());
  // Sui chiavistelli conta l'asse della barra: quanto si è lontani dal mozzo e quanto di lato. Lungo i due bordi, le tacche.
  const down = max(abs(flat.y), abs(flat.y).mul(0.5).add(abs(flat.x).mul(Math.sqrt(3) / 2)));
  const aside = dot(flat, flat).sub(down.pow2()).max(0).sqrt();
  const toBorder = finish.z.sub(RULER).sub(aside);
  const TICK = 0.056;
  const isFifth = step(abs(fract(down.div(TICK * 5)).sub(0.5)), 0.1);
  const ruler = smoothstep(0.011, 0.005, abs(fract(down.div(TICK)).sub(0.5)).mul(TICK))
    .mul(step(0.03, toBorder)).mul(step(toBorder, isFifth.mul(0.05).add(0.07))).mul(step(1.9, down)).mul(step(down, 2.7)).mul(isRuler);
  // Graffi di spazzola: dritti sulle barre, in tondo sui pezzi al tornio. Increspano il riflesso, il colore quasi non lo toccano.
  const straight = mix(flat, vec2(down, aside), isRuler).mul(vec2(0.07, 0.62));
  const scratch = hairline(steel, mix(straight, vec2(flat.x.mul(0.06), radius.mul(0.52)), isTurned) as unknown as Vec2Node).mul(isPolished.oneMinus());
  const eye = cameraPosition.sub(positionWorld).normalize();
  const normal = normalWorld as unknown as Vec3Node;
  // Sull'acciaio tornito il riflesso si apre a ventaglio e gira con chi guarda; di traverso resta quello freddo del lucernario.
  const fan = abs(dot(out, vec2(eye.x.mul(0.68).add(0.42), eye.y.mul(0.66).add(0.91)).normalize()));
  const spoke = pow(fan, 10).mul(1.05).add(pow(fan, 69).mul(1.4)).add(0.24);
  const sheen = mix(float(1), spoke, isTurned.mul(smoothstep(4.4, 0.4, radius).mul(0.45).add(0.5)));
  const facing = max(normal.y.mul(0.66).add(normal.z.mul(0.5)).add(0.36), 0.1);
  const high = smoothstep(-3.9, 3.6, light.place.y.sub(DOOR.y)).mul(0.9).add(0.42);

  const stock = mix(alloy, Vec('#F6D494').mul(0.86), mark.g).mul(scratch.mul(5).add(1));
  const join = smoothstep(SLIT * 0.6, SLIT * 1.6, abs(flat.x)).mul(0.9).add(0.1);
  const seam = mix(join, float(1), step(3.7, radius).max(isPolished).max(step(0.5, abs(normal.x))));
  // Ripiega i sei spicchi sul faro più vicino: un solo alone vale per tutti.
  const sector = max(abs(flat.x), abs(flat.x).mul(0.5).add(abs(flat.y).mul(Math.sqrt(3) / 2)));
  const along = dot(flat, flat).sub(sector.pow2()).max(0).sqrt();
  const nearest = mod(atan(flat.y, flat.x).mul(6 / TAU).round().add(6), 6);
  const burn = glow.element(int(nearest.add(LIT.lamp + 0.5))) as unknown as FloatNode;
  const halo = exp(sector.sub(LAMPS).mul(2.0).pow2().add(along.sub(0.2).max(0).mul(1.7).pow2()).mul(-1.5)).mul(burn);

  // L'ombra del volantino sul disco: la luce viene dall'alto e la butta in basso a destra.
  const cast = flat.sub(vec2(0.09, -0.18));
  const reach = length(cast);
  const wedge = TAU / 6;
  const nearSpoke = abs(sin(mod(atan(cast.y, cast.x).sub(wheelTurn).add(wedge / 2), wedge).sub(wedge / 2))).mul(reach);
  const spokes = smoothstep(0.2, 0.05, nearSpoke).mul(smoothstep(1.2, 1.3, reach)).mul(smoothstep(WHEEL.grip + 0.06, WHEEL.grip - 0.06, reach));
  const shade = max(smoothstep(0.24, 0.05, abs(reach.sub(WHEEL.r))), spokes).mul(0.52).mul(isPolished.oneMinus());

  const base = stock.mul(max(mark.r, ruler).mul(0.86).oneMinus()).mul(seam).mul(shade.oneMinus());
  // La punta accesa rischiara la barra che la porta: quando il chiavistello rientra si spegne, e la barra con lei.
  const ember = exp(down.sub(3.2).mul(2.4)).mul(tipped);
  // I pezzi lucidati vivono solo di riflessi; sugli altri il riflesso è appannato e si somma alla luce di sala.
  const ruffled = normal.add(vec3(mix(vec2(0, 1), out, isTurned), 0).mul(scratch).mul(1.6)).normalize() as unknown as Vec3Node;
  const mirrored = sheenOf(reflections, ruffled, scalar(mix(float(0.36), 0.14, isPolished))).mul(mix(float(0.6), 1.9, isPolished));
  const daylight = Vec('#FFEED8').mul(facing).mul(high).mul(sheen).mul(1.3).mul(isPolished.mul(-0.8).add(1));
  const cold = Vec(MOON).mul(abs(normal.x).mul(0.45).add(pow(fan.oneMinus().max(0), 5).mul(isTurned).mul(0.4)));
  const surface = base
    .mul(finish.x)
    .mul(daylight.add(cold).add(mirrored))
    .add(base.mul(Vec(AMBER)).mul(halo.mul(3).add(ember.mul(1.5))))
    .add(base.mul(light.gold(normal)).mul(1.6))
    .add(base.mul(tide).mul(0.7));
  const isTip = step(LIT.tip - 0.5, finish.w).mul(step(finish.w, LIT.thread - 0.5));
  const burning = mix(Vec('#FFC078').mul(7), Vec('#FF9A3C').mul(5.4), isTip).mul(lit);
  metal.colorNode = vec4(light.air(mix(surface, burning.add(alloy.mul(0.05)), step(0.5, finish.w)) as unknown as Vec3Node), 1);

  const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, metal);
    parent.add(mesh);
    return mesh;
  };
  add(group, ringGeometry());
  const halves = ([1, -1] as const).map((half) => {
    const leaf = new THREE.Group();
    add(leaf, leafGeometry(half));
    group.add(leaf);
    return { half, leaf, wheel: add(leaf, wheelGeometry(half)) };
  });

  const levels = glow.array as number[];
  const travelled = strokes.array as number[];
  const bolts = Array.from({ length: 6 }, () => 0);
  const lamps = Array.from({ length: 6 }, () => 1);
  return {
    group,
    bolts,
    lamps,
    pose(gap, sink, turn) {
      wheelTurn.value = turn;
      for (const { half, leaf, wheel } of halves) {
        leaf.position.set((half * gap) / DOOR.scale, 0, -sink / DOOR.scale);
        wheel.rotation.z = turn;
      }
      for (let i = 0; i < 6; i++) {
        travelled[i + 1] = bolts[i]!;
        levels[LIT.lamp + i] = lamps[i]!;
        levels[LIT.tip + i] = 1 - bolts[i]! * 0.94;
      }
    },
    dispose() {
      group.traverse((object) => object instanceof THREE.Mesh && (object.geometry as THREE.BufferGeometry).dispose());
      metal.dispose();
      print.dispose();
    },
  };
}
