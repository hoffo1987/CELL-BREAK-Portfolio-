import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  log2,
  max,
  mix,
  normalLocal,
  normalWorld,
  positionGeometry,
  positionLocal,
  positionWorld,
  pow,
  sign,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../../engine/worlds/types';
import type { Field } from './field';
import { MIRRORED } from './floor';
import { columnAt, RACK, RACK_TOP, sheenOf, wingMatrix } from './hall';
import { FLOOR, hairline, type HallLight, inSheet, MOON, STRIP_LIGHT, Vec, WASH, WING } from './light';
import { ALLOY, dressed, pack, plate, surround, tile } from './shape';

/**
 * Lo schedario del Caveau 07: 640 cassetti veri, 320 per ala, ognuno con la sua targhetta scritta (`// B07·12`).
 * Quando la camera arriva davanti all'ala destra i cassetti vicini hanno viti, maniglia fusa e cornice; più lontano basta la sagoma.
 * Quelli che si aprono mostrano i divisori e la lastra che custodiscono.
 */

/** Quanti cassetti possono stare aperti insieme: l'onda che percorre il muro ne chiede sette, e altri possono essere già fuori. */
const OPEN = 10;
/** Entro questa distanza dall'ala destra si distinguono viti e cornici: più in là sono più sottili di un pixel. */
const CLOSE = 7;
/** Corsa di un cassetto, in unità della sala. */
const TRAVEL = 0.66;
/** Il piano delle facciate, davanti al fondo della carcassa. */
const FRONT = 0.4;
const CARD = { w: 0.42, h: 0.115, y: 0.088 } as const;
/** Il centro della lastra rispetto a quello del cassetto: dove sta da riposta, quanto sale, e la quota del fondo. */
const SLAB = { rest: -0.13, rise: 0.52, bottom: -0.17 } as const;
/** Codici di `finish.w` per ciò che non è metallo: la targhetta, il noce della scala, i cartoncini, la loro linguetta numerata. */
const PAPER = 1;
const WOOD = 2;
const SHEET = 3;
const TAB = 4;
/** Le sette linguette scalano da sinistra a destra, una per sede: quanto è larga la casella, quanto la linguetta, da dove a dove è alta. */
const STEP = { pitch: 0.1, w: 0.09, foot: 0.098, h: 0.056 } as const;

// ------------------------------------------------------------------ geometrie

/** Il cassetto dietro alla facciata: una vasca bassa d'acciaio scuro, coi bordi, le guide e i rivetti d'ottone. */
function tray(): THREE.BufferGeometry[] {
  const depth = TRAVEL + 0.06;
  const steel = { hex: '#5B5F68', light: 1 };
  const brass = { hex: '#CDA267', light: 1.1 };
  const run = (w: number, h: number, x: number, y: number, look: { hex: string; light: number }): THREE.BufferGeometry =>
    dressed(plate(w, h, depth, 0.003).translate(x, y, -depth / 2 - 0.02), look);
  const pieces = [run(0.75, 0.016, 0, -0.18, steel)];
  for (const s of [-1, 1]) {
    pieces.push(run(0.016, 0.2, s * 0.383, -0.09, steel), run(0.032, 0.016, s * 0.383, 0.016, brass), run(0.012, 0.026, s * 0.394, -0.142, brass));
    for (const z of [0.12, 0.36, 0.6]) {
      pieces.push(dressed(new THREE.CylinderGeometry(0.011, 0.015, 0.009, 8).rotateZ(-s * Math.PI / 2).translate(s * 0.394, -0.06, -z), brass));
    }
  }
  return pieces;
}

/** Maniglia a conchiglia: un arco di ottone colato che sporge, con le due alette avvitate. */
function handle(segments: number, sides: number): THREE.BufferGeometry {
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.15, 0, 0.012), new THREE.Vector3(0, -0.02, 0.13), new THREE.Vector3(0.15, 0, 0.012));
  return new THREE.TubeGeometry(curve, segments, 0.021, sides).scale(1, 1.5, 1).translate(0, -0.092, 0);
}

/** Vite piccola: a un braccio di distanza basta la testa smussata. Ce ne sono mille, il lato nascosto non si disegna. */
const screw = (x: number, y: number, z: number, radius: number): THREE.BufferGeometry[] => {
  const flank = new THREE.CylinderGeometry(radius * 0.72, radius * 1.15, radius * 0.6, 6, 1, true).rotateX(Math.PI / 2);
  const head = new THREE.CircleGeometry(radius * 0.72, 6).translate(0, 0, radius * 0.3);
  return [flank, head].map((piece) => dressed(piece.translate(x, y, z + radius * 0.3), { hex: ALLOY.pale, light: 0.95 }));
};

/** Come si guarda un cassetto: a un braccio di distanza, dal mezzo della sala, o nel pavimento appannato, dove ne resta solo il disegno. */
type Detail = 'near' | 'far' | 'echo';

function drawerGeometry(detail: Detail): THREE.BufferGeometry {
  const brass = { hex: '#CDA267', light: 1.15 };
  const enamel = { hex: '#686A70', light: 1 };
  const [w, h] = [RACK.w - 0.034, RACK.h - 0.034];
  const card = dressed(new THREE.PlaneGeometry(CARD.w, CARD.h).translate(0, CARD.y, 0.006), { hex: '#E4D6B6', light: 1, lamp: PAPER });
  if (detail === 'echo') {
    const frame = new THREE.PlaneGeometry(CARD.w + 0.034, CARD.h + 0.034).translate(0, CARD.y, 0.003);
    return pack([dressed(new THREE.PlaneGeometry(w, h), enamel), dressed(frame, brass), card, dressed(handle(2, 3), brass)]);
  }
  const front = dressed(plate(w, h, 0.05, 0.011).translate(0, 0, -0.025), enamel);
  if (detail === 'far') {
    return pack([front, card, dressed(tile(CARD.w + 0.034, CARD.h + 0.034, 0.003).translate(0, CARD.y, 0.001), brass), dressed(handle(5, 4), brass)]);
  }
  const pieces = [front, card, dressed(surround(CARD.w + 0.032, CARD.h + 0.032, 0.017, 0.016, 0.004).translate(0, CARD.y, 0), brass), dressed(handle(8, 6), brass)];
  for (const s of [-1, 1]) {
    pieces.push(dressed(tile(0.062, 0.056, 0.004).translate(s * 0.168, -0.092, 0.008), brass));
    pieces.push(...screw(s * 0.176, -0.092, 0.012, 0.0125));
    for (const y of [-0.186, 0.186]) pieces.push(...screw(s * 0.386, y, 0, 0.0095));
  }
  return pack(pieces);
}

/** Dentro: sette divisori con la linguetta numerata, e dietro a ognuno il suo mazzo. A metà resta il posto della lastra che sale. */
function insides(): THREE.BufferGeometry {
  const pieces = tray();
  const sheet = (h: number, z: number, hex: string): void => {
    pieces.push(dressed(plate(0.71, h, 0.0045, 0.0008).translate(0, h / 2 - 0.17, z), { hex, light: 1, lamp: SHEET }));
  };
  for (let i = 0; i < 7; i++) {
    const z = -0.072 - i * 0.08 - (i > 2 ? 0.03 : 0);
    sheet(STEP.foot + 0.17, z, '#A98F66');
    const tab = plate(STEP.w, STEP.h, 0.0045, 0.0008).translate((i - 3) * STEP.pitch, STEP.foot + STEP.h / 2, z);
    pieces.push(dressed(tab, { hex: '#F3E8CD', light: 1, lamp: TAB }));
    for (let k = 1; k < (i === 2 ? 3 : 6); k++) sheet(0.243 + ((i * 5 + k * 7) % 4) * 0.004, z - k * 0.0115, '#EADDBF');
  }
  return pack(pieces);
}

/** La scala: mezza larghezza da montante a centro, il piede a terra e la testa sulla rotaia. */
const RAIL = 0.35;
const FOOT = new THREE.Vector3(0, FLOOR + 0.09, 1.5);
const HEAD = new THREE.Vector3(0, RACK_TOP + 0.34, 1.02);

/** Due montanti di noce e diciassette pedate fonde col filo d'ottone: di taglio, lungo il muro, si legge dai denti. */
function ladderGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const span = HEAD.clone().sub(FOOT);
  const lean = Math.atan2(span.z, span.y);
  const length = span.length();
  const place = (geometry: THREE.BufferGeometry, x: number, t: number): THREE.BufferGeometry =>
    geometry.rotateX(lean).translate(x, FOOT.y + span.y * t, FOOT.z + span.z * t);
  for (const s of [-1, 1]) {
    pieces.push(dressed(place(plate(0.045, length, 0.1, 0.012), s * RAIL, 0.5), { hex: '#4E3626', light: 1.5, lamp: WOOD }));
    pieces.push(dressed(place(plate(0.053, 0.2, 0.11, 0.01), s * RAIL, 0.985), { hex: '#C6975A', light: 1.3 }));
    pieces.push(dressed(place(plate(0.053, 0.16, 0.11, 0.01), s * RAIL, 0.012), { hex: '#C6975A', light: 1.3 }));
    // Ruote a terra, rulli sulla rotaia.
    pieces.push(dressed(new THREE.CylinderGeometry(0.09, 0.09, 0.045, 20).rotateZ(Math.PI / 2).translate(s * RAIL, FLOOR + 0.09, 1.5), { hex: '#15161A', light: 1.4 }));
    const roller = new THREE.CylinderGeometry(0.045, 0.045, 0.07, 16).rotateX(Math.PI / 2);
    pieces.push(dressed(roller.translate(s * RAIL, RACK_TOP + 0.1, 1.0), { hex: ALLOY.nickel, light: 1.3 }));
    pieces.push(dressed(plate(0.05, 0.16, 0.05, 0.008).translate(s * RAIL, RACK_TOP + 0.17, 1.03), { hex: '#C6975A', light: 1.3 }));
  }
  const treads = 17;
  for (let i = 0; i < treads; i++) {
    const t = 0.045 + (i / (treads - 1)) * 0.9;
    const [y, z] = [FOOT.y + span.y * t, FOOT.z + span.z * t + 0.045];
    pieces.push(dressed(plate(RAIL * 2 - 0.045, 0.028, 0.19, 0.006).translate(0, y, z), { hex: '#4E3626', light: 1.7, lamp: WOOD }));
    pieces.push(dressed(plate(RAIL * 2 - 0.045, 0.04, 0.012, 0.004).translate(0, y - 0.004, z + 0.1), { hex: '#E8C07A', light: 3.2 }));
    // La staffa che regge la pedata, fuori dal montante: una testa di vite e un quadrello d'ottone.
    for (const s of [-1, 1]) pieces.push(dressed(plate(0.012, 0.075, 0.055, 0.004).translate(s * (RAIL + 0.028), y, z - 0.045), { hex: '#C9A264', light: 1.5 }));
  }
  return pack(pieces);
}

// ------------------------------------------------------------------ scritte

const GLYPHS = '0123456789AB/·  ';
const SLASH = GLYPHS.indexOf('/');
const DOT = GLYPHS.indexOf('·');
const BLANK = 14;

/** Le lettere delle targhette in fila: ogni cassetto compone la sua leggendo da qui. */
function glyphStrip(): THREE.CanvasTexture {
  const [w, h] = [64, 96];
  const canvas = document.createElement('canvas');
  canvas.width = w * GLYPHS.length;
  canvas.height = h;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, canvas.width, h);
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = "700 84px 'JetBrains Mono', monospace";
  [...GLYPHS].forEach((letter, i) => c.fillText(letter, (i + 0.5) * w, h * 0.54, w * 0.94));
  const map = new THREE.CanvasTexture(canvas);
  map.anisotropy = 8;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  return map;
}

// ------------------------------------------------------------------ montaggio

/** Un cassetto: ala (0 = A, a sinistra, 1 = B), colonna e fila da 1. */
export interface DrawerId {
  bank: 0 | 1;
  col: number;
  row: number;
}

export interface Archive {
  group: THREE.Group;
  /** Ciò che il pavimento specchia, oltre ai cassetti. */
  meshes: THREE.Mesh[];
  ladder: THREE.Mesh;
  /** Da vicino l'ala destra si divide in campate, e le più vicine hanno i cassetti rifiniti. `isWarming`: tutto in scena, per compilare gli shader. */
  look(from: THREE.Vector3, field: Field, isWarming: boolean): void;
  /** Il cassetto sotto il raggio, o null. */
  pick(ray: THREE.Ray): DrawerId | null;
  /** Vero se il raggio passa dalla scala. */
  onLadder(ray: THREE.Ray): boolean;
  /** Dove il raggio tocca l'ala destra, in metri lungo la fila. */
  alongWing(ray: THREE.Ray): number | null;
  /** Mette in posa l'apertura numero `slot`: quale cassetto, quanto è fuori, quanto è salita la lastra (0-1), che effigie. */
  pose(slot: number, id: DrawerId, pull: number, rise: number, effigy: number): void;
  /** Il cassetto indicato dal puntatore si illumina, poi la luce cala: quando la mano va sulla scheda nessuno lo dice alla scena. */
  point(id: DrawerId | null): void;
  fade(dt: number): void;
  /** Posizione della scala lungo l'ala destra. */
  slide(at: number): void;
  dispose(): void;
}

export const SLOTS_OPEN = OPEN;

interface ArchiveInputs {
  light: HallLight;
  tide: Vec3Node;
  steel: THREE.Texture;
  art: THREE.Texture;
  reflections: THREE.Texture;
}

export function buildArchive({ light, tide, steel, art, reflections }: ArchiveInputs): Archive {
  const group = new THREE.Group();
  const glyphs = glyphStrip();
  const wings = [wingMatrix(-1), wingMatrix(1)] as const;
  const inverse = wings.map((matrix) => matrix.clone().invert());
  const pointed = uniform(new THREE.Vector3(-1, 0, 0));
  const glint = uniform(0);
  const ladderAt = uniform(12);

  /** Una lettera della striscia. La sfocatura si sceglie a mano: fra una cella e l'altra le derivate saltano. */
  const letter = (id: FloatNode, at: Vec2Node, cells: number): FloatNode => {
    const spread = max(fwidth(at.x).mul(cells * 64), fwidth(at.y).mul(96)).max(1);
    const inner = fract(at.x.mul(cells)).mul(0.94).add(0.03);
    return texture(glyphs, vec2(id.add(inner).div(GLYPHS.length), at.y)).level(log2(spread)).r as unknown as FloatNode;
  };
  /** Le due cifre di un numero, prima le decine. */
  const digits = (value: FloatNode): [tens: FloatNode, units: FloatNode] => {
    const tens = floor(value.div(10).add(0.001));
    return [tens, value.sub(tens.mul(10))] as unknown as [FloatNode, FloatNode];
  };
  /** Sceglie il segno della casella: `ids[k]` per la casella k. */
  const cellOf = (at: Vec2Node, ids: readonly (FloatNode | number)[]): FloatNode => {
    const cell = floor(at.x.mul(ids.length).clamp(0, ids.length - 0.01));
    let id = float(BLANK) as unknown as FloatNode;
    ids.forEach((value, k) => {
      id = mix(id, value as FloatNode, step(abs(cell.sub(k)), 0.5)) as unknown as FloatNode;
    });
    return floor(id.add(0.5)) as unknown as FloatNode;
  };

  // ---------------------------------------------------------------- materia dei cassetti
  const code = attribute<'vec4'>('code', 'vec4');
  const pull = attribute<'float'>('pull', 'float') as unknown as FloatNode;
  const alloy = attribute<'vec3'>('alloy', 'vec3');
  const finish = attribute<'vec4'>('finish', 'vec4');
  const normal = normalWorld as unknown as Vec3Node;
  const drawerMaterial = new THREE.MeshBasicNodeMaterial();
  drawerMaterial.positionNode = positionLocal.add(vec3(code.x.mul(-2).add(1).mul(Math.sin(WING.turn)), 0, Math.cos(WING.turn)).mul(pull)) as unknown as Vec3Node;
  // Verso la sala: si ricava da che parte sta il punto, così vale anche per i divisori e le lastre dei cassetti aperti.
  const outward = vec3(sign(light.place.x).mul(-Math.sin(WING.turn)), 0, Math.cos(WING.turn));

  const tag = varying(code) as unknown as Vec4Node;
  const local = varying(positionGeometry) as unknown as Vec3Node;
  const isPaper = step(0.5, finish.w);
  const isMetal = isPaper.oneMinus();
  // La gola sotto la cornice bagna i cassetti dall'alto, il filo a terra risale appena.
  const drop = float(RACK_TOP + 0.1).sub(positionWorld.y).max(0);
  const above = exp(drop.mul(-0.34)).mul(1.1).add(exp(drop.mul(-0.09)).mul(0.22));
  const below = exp(positionWorld.y.sub(FLOOR).mul(-1.5)).mul(0.5);
  const facingUp = max(normal.y, 0);
  const facingOut = max(dot(normal, outward), 0);
  const wash = above.mul(facingUp.mul(1.5).add(facingOut.mul(0.5)).add(0.06)).add(below.mul(max(normal.y.negate(), 0).add(facingOut.mul(0.4))));
  // Un'ombra sotto a ogni bordo che sporge: la facciata sta incassata fra le vicine.
  const seat = smoothstep(0.5, 0.36, max(abs(local.x).div(RACK.w), abs(local.y).div(RACK.h))).mul(0.45).add(0.55);
  const shade = smoothstep(0.02, 0.12, local.y.sub(-0.092).abs().add(smoothstep(0.1, 0.2, abs(local.x)).mul(0.1))).mul(0.3).add(0.7);
  // La scala fa ombra ai cassetti che copre.
  const beside = abs(abs(varying(attribute<'float'>('reach', 'float')).add(local.x).sub(ladderAt)).sub(RAIL).sub(0.03));
  const ladderShade = mix(float(1), smoothstep(0.02, 0.16, beside).mul(0.5).add(0.5), tag.x);
  const brush = hairline(steel, vec2(local.x.mul(0.14).add(tag.w), local.y.mul(1.1).add(tag.w.mul(3))) as unknown as Vec2Node);
  const worn = smoothstep(0.43, 0.49, max(abs(local.x).div(RACK.w), abs(local.y).div(RACK.h))).mul(0.5);

  const cardAt = vec2(local.x.div(CARD.w).add(0.5), local.y.sub(CARD.y).div(CARD.h).add(0.5)) as unknown as Vec2Node;
  const textAt = vec2(cardAt.x.sub(0.09).div(0.82), cardAt.y.sub(0.16).div(0.68)) as unknown as Vec2Node;
  const inText = step(0, textAt.x).mul(step(textAt.x, 1)).mul(step(0, textAt.y)).mul(step(textAt.y, 1));
  const [bank, col, row] = [tag.x as unknown as FloatNode, tag.y as unknown as FloatNode, tag.z as unknown as FloatNode];
  const plateText = cellOf(textAt, [SLASH, SLASH, BLANK, bank.add(10) as unknown as FloatNode, ...digits(col), DOT, ...digits(row)]);
  const written = letter(plateText, textAt, 9).mul(inText);
  const paper = mix(alloy.mul(tag.w.mul(0.16).add(0.86)), Vec('#1A1410'), written.mul(0.9));

  const isPointed = step(dot(abs(tag.xyz.sub(pointed)), vec3(1)), 0.2);
  const ground = mix(alloy.mul(isMetal.mul(brush.mul(4.5).add(worn)).add(1).max(0.25)), paper, isPaper);
  const gloss = sheenOf(reflections, normal, float(0.3).add(brush.mul(1.5)) as unknown as FloatNode);
  const isBrass = smoothstep(0.12, 0.3, alloy.r.sub(alloy.b)).mul(isMetal);
  const warmth = Vec(STRIP_LIGHT).mul(wash).add(light.on(normal).mul(0.9)).add(Vec(MOON).mul(0.03)).add(tide.mul(0.14));
  const eye = cameraPosition.sub(positionWorld).normalize();
  const grazing = pow(max(dot(normal, eye), 0).oneMinus(), 4);
  // Nel filo caldo l'ottone virerebbe al rame: prende la luce con metà del suo colore.
  const candle = mix(warmth, vec3(warmth.g.mul(1.1)), isBrass.mul(0.42));
  const lit = ground
    .mul(candle)
    .mul(mix(seat.mul(shade), float(1), isPaper.add(isBrass).min(1)))
    .mul(isPaper.mul(0.5).add(1))
    .add(gloss.mul(alloy).mul(candle).mul(isMetal).mul(isBrass.mul(0.95).add(0.55)).mul(grazing.mul(1.4).add(1)));
  const chosen = isPointed.mul(isPaper.mul(1.1).add(0.55)).mul(glint);
  drawerMaterial.colorNode = vec4(light.air(lit.mul(ladderShade).mul(chosen.add(1)) as unknown as Vec3Node), 1);

  // ---------------------------------------------------------------- i 640 cassetti
  /** Quanto è fuori da fermo ogni cassetto, e dove si scrive la sua corsa: uno dell'ala destra sta in due maglie. */
  const slots = new Map<number, { rest: number; copies: { pulls: THREE.InstancedBufferAttribute; index: number }[] }>();
  const keyOf = (bank: number, col: number, row: number): number => bank * 10000 + col * 100 + row;
  const matrix = new THREE.Matrix4();
  const meshes: THREE.InstancedMesh[] = [];
  /** Le colonne di un'ala da `from` a `to`, con la loro maglia: quella che non è in vista non si disegna. */
  const block = (bank: 0 | 1, from: number, to: number, detail: Detail): THREE.InstancedMesh => {
    const side = bank === 1 ? 1 : -1;
    const count = (to - from) * RACK.rows;
    const geometry = drawerGeometry(detail);
    const codes = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    const pulls = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    const reaches = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    pulls.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('code', codes);
    geometry.setAttribute('pull', pulls);
    geometry.setAttribute('reach', reaches);
    const mesh = new THREE.InstancedMesh(geometry, drawerMaterial, count);
    let n = 0;
    for (let c = from; c < to; c++) {
      for (let r = 0; r < RACK.rows; r++) {
        matrix.makeTranslation(side * columnAt(c), RACK.base + (RACK.rows - r - 0.5) * RACK.h, FRONT).premultiply(wings[bank]);
        mesh.setMatrixAt(n, matrix);
        const random = Math.abs(Math.sin((c * 37 + r * 91 + bank * 17) * 12.9898) * 43758.5453) % 1;
        codes.setXYZW(n, bank, c + 1, r + 1, random);
        reaches.setX(n, columnAt(c));
        // Ogni tanto un cassetto non è stato richiuso del tutto.
        const rest = (c * 7 + r * 13 + bank * 5) % 53 === 0 ? 0.07 : 0;
        pulls.setX(n, rest);
        const key = keyOf(bank, c + 1, r + 1);
        const copy = { pulls, index: n };
        const slot = slots.get(key);
        if (slot) slot.copies.push(copy);
        else slots.set(key, { rest, copies: [copy] });
        n++;
      }
    }
    meshes.push(mesh);
    group.add(mesh);
    return mesh;
  };
  const wholes = [block(0, 0, RACK.cols, 'far'), block(1, 0, RACK.cols, 'far')] as const;
  const bays = Array.from({ length: RACK.cols / RACK.bay }, (_, k) => {
    const [first, end] = [k * RACK.bay, (k + 1) * RACK.bay];
    // Alla prima, dietro alla porta, da vicino non si passa.
    const views = k === 0 ? [block(1, first, end, 'far')] : [block(1, first, end, 'far'), block(1, first, end, 'near')];
    for (const view of views) view.frustumCulled = false;
    views[0]!.computeBoundingBox();
    // Un cassetto aperto sporge.
    return { views, start: columnAt(first), stop: columnAt(end - 1), box: views[0]!.boundingBox!.expandByScalar(TRAVEL), far: Infinity };
  });
  for (const whole of wholes) {
    const drawing = drawerGeometry('echo');
    for (const name of ['code', 'pull', 'reach']) drawing.setAttribute(name, whole.geometry.getAttribute(name));
    const echo = new THREE.InstancedMesh(drawing, drawerMaterial, whole.count);
    echo.instanceMatrix = whole.instanceMatrix;
    echo.layers.set(MIRRORED);
    meshes.push(echo);
    group.add(echo);
  }

  // ---------------------------------------------------------------- numeri di colonna sulla cornice
  const signs = new THREE.PlaneGeometry(0.42, 0.17);
  const signCodes = new THREE.InstancedBufferAttribute(new Float32Array(RACK.cols * 2 * 2), 2);
  signs.setAttribute('sign', signCodes);
  const signMaterial = new THREE.MeshBasicNodeMaterial();
  const column = varying(attribute<'vec2'>('sign', 'vec2')) as unknown as Vec2Node;
  const onSign = uv() as unknown as Vec2Node;
  const signAt = vec2(onSign.x.sub(0.12).div(0.76), onSign.y.sub(0.14).div(0.72)) as unknown as Vec2Node;
  const onText = step(0, signAt.x).mul(step(signAt.x, 1)).mul(step(0, signAt.y)).mul(step(signAt.y, 1));
  const signText = cellOf(signAt, [column.x.add(10) as unknown as FloatNode, ...digits(column.y as unknown as FloatNode)]);
  const number = letter(signText, signAt, 3).mul(onText);
  signMaterial.colorNode = vec4(light.air(mix(Vec('#2A2119'), Vec('#FFCF8E').mul(1.5), number) as unknown as Vec3Node), 1);
  const signMesh = new THREE.InstancedMesh(signs, signMaterial, RACK.cols * 2);
  for (const bank of [0, 1] as const) {
    for (let c = 0; c < RACK.cols; c++) {
      const n = bank * RACK.cols + c;
      signMesh.setMatrixAt(n, matrix.makeTranslation((bank * 2 - 1) * columnAt(c), RACK_TOP + 0.38, 0.906).premultiply(wings[bank]));
      signCodes.setXY(n, bank, c + 1);
    }
  }
  signMesh.frustumCulled = false;
  group.add(signMesh);

  // ---------------------------------------------------------------- ciò che sta nei cassetti aperti
  const contentMaterial = new THREE.MeshBasicNodeMaterial();
  const within = varying(positionGeometry) as unknown as Vec3Node;
  const isTab = step(TAB - 0.5, finish.w);
  const isCard = step(SHEET - 0.5, finish.w);
  // Dei cartoncini si vede il taglio: di faccia ognuno sta nell'ombra di quello davanti. La linguetta no, sporge sopra a tutti.
  const buried = mix(smoothstep(0.35, 0.9, normalLocal.y).mul(0.85).add(0.15).mul(smoothstep(-0.2, 0.07, within.y)), float(1), isTab);
  const slotOf = within.x.div(STEP.pitch).add(3.5);
  const tabAt = vec2(
    fract(slotOf).sub(0.5).mul(STEP.pitch / STEP.w).mul(1.5).add(0.5),
    within.y.sub(STEP.foot).div(STEP.h).sub(0.5).mul(1.25).add(0.5),
  ) as unknown as Vec2Node;
  const onTab = step(0, tabAt.x).mul(step(tabAt.x, 1)).mul(step(0, tabAt.y)).mul(step(tabAt.y, 1)).mul(isTab);
  const tabText = letter(cellOf(tabAt, digits(floor(slotOf).add(1) as unknown as FloatNode)), tabAt, 2).mul(onTab);
  // Nella vasca entra poca luce, e sempre meno verso il fondo. Il fianco fuori invece la prende dal filo, che corre lungo l'ala.
  const isOuter = step(0.37, abs(within.x));
  const well = smoothstep(-0.7, 0, within.z).mul(0.45).add(0.6).mul(mix(isOuter.mul(0.75).add(0.25), buried, isCard));
  const sideways = Vec(STRIP_LIGHT).mul(above.mul(0.8).add(0.2)).mul(isCard.mul(-0.4).add(1));
  const filling = mix(alloy, Vec('#1A1410'), tabText.mul(0.9));
  const shine = sheenOf(reflections, normal, float(0.32) as unknown as FloatNode).mul(alloy).mul(isCard.oneMinus());
  contentMaterial.colorNode = vec4(light.air(filling.add(shine).mul(warmth.add(sideways)).mul(well).mul(1.25) as unknown as Vec3Node), 1);
  const contents = new THREE.InstancedMesh(insides(), contentMaterial, OPEN);
  const slabGeometry = new THREE.BoxGeometry(0.4, 0.643, 0.036);
  const slabCodes = new THREE.InstancedBufferAttribute(new Float32Array(OPEN * 2), 2);
  slabGeometry.setAttribute('slab', slabCodes);
  const slabMaterial = new THREE.MeshBasicNodeMaterial();
  const slab = varying(attribute<'vec2'>('slab', 'vec2')) as unknown as Vec2Node;
  const print = texture(art, inSheet(slab.x, uv())).rgb;
  const isFace = step(0.6, abs(varying(attribute<'vec3'>('normal', 'vec3')).z));
  const frame = max(abs(uv().x.sub(0.5)).mul(2).pow(18), abs(uv().y.sub(0.5)).mul(2).pow(28));
  const drawn = mix(Vec('#F0BE58').mul(0.55), print.mul(1.15).add(Vec('#FFD79A').mul(frame).mul(0.6)), isFace);
  slabMaterial.colorNode = vec4(light.air(drawn.mul(warmth.mul(0.7).add(Vec(WASH).mul(slab.y.mul(0.8))).add(0.05)) as unknown as Vec3Node), 1);
  // È più alta del cassetto: finché non è salita ciò che starebbe sotto al fondo non si disegna, o da terra si vedrebbe bucare l'acciaio.
  const height = within.y.add(slab.y.mul(SLAB.rise)).add(SLAB.rest);
  slabMaterial.maskNode = height.greaterThan(SLAB.bottom) as unknown as typeof slabMaterial.maskNode;
  const slabs = new THREE.InstancedMesh(slabGeometry, slabMaterial, OPEN);
  const nowhere = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const mesh of [contents, slabs]) {
    for (let i = 0; i < OPEN; i++) mesh.setMatrixAt(i, nowhere);
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // ---------------------------------------------------------------- scala
  // Noce scuro, l'unico legno della sala, e ferramenta d'ottone. La vena corre lungo i montanti; della luce calda perde un terzo del colore, o diventerebbe rosso.
  const timber = new THREE.MeshBasicNodeMaterial();
  const isWood = step(abs(finish.w.sub(WOOD)), 0.5);
  const streak = texture(steel, vec2(within.y.mul(0.09), within.x.mul(2.1).add(within.z.mul(1.7)))).r.sub(0.382);
  const walnut = mix(Vec('#2A1A11'), Vec('#7E5A3C'), smoothstep(-0.11, 0.13, streak));
  const lamplight = light.on(normal).add(light.strip(normal).mul(0.85));
  const calm = mix(lamplight, vec3(lamplight.g), 0.3);
  // La gommalacca riflette ambra: con un riflesso neutro, di taglio, il noce sembrerebbe alluminio.
  const varnish = sheenOf(reflections, normal, float(0.3) as unknown as FloatNode).mul(mix(alloy, vec3(0.2, 0.115, 0.06), isWood)).mul(calm.g.mul(1.5).add(0.08));
  timber.colorNode = vec4(light.air(mix(alloy, walnut, isWood).mul(calm).mul(finish.x).mul(1.5).add(varnish) as unknown as Vec3Node), 1);
  const ladder = new THREE.Mesh(ladderGeometry(), timber);
  ladder.matrixAutoUpdate = false;
  ladder.frustumCulled = false;
  group.add(ladder);

  // ---------------------------------------------------------------- raggi
  const beam = new THREE.Ray();
  const hit = new THREE.Vector3();
  const back = new THREE.Matrix4();
  const facade = new THREE.Plane(new THREE.Vector3(0, 0, 1), -FRONT);
  const leaning = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(0, FOOT.z - HEAD.z, HEAD.y - FOOT.y).normalize(), FOOT);
  /** Punto del raggio su un piano dell'ala, nelle sue coordinate: i frontali dei cassetti, o la scala appoggiata. */
  const onWing = (bank: 0 | 1, ray: THREE.Ray, surface: THREE.Plane): THREE.Vector3 | null => {
    beam.copy(ray).applyMatrix4(back.copy(group.matrixWorld).invert()).applyMatrix4(inverse[bank]!);
    return beam.direction.z < 0 ? beam.intersectPlane(surface, hit) : null;
  };

  /** I cassetti fuori contano come scatole, e così la lastra che ne spunta: toccandoli deve rispondere il loro, non quello che sta dietro nel muro. */
  const shells = Array.from({ length: OPEN }, () => ({ id: null as DrawerId | null, box: new THREE.Box3(), slab: new THREE.Box3() }));
  /** Il cassetto fuori più vicino a chi guarda. `beam` è già nelle coordinate dell'ala. */
  const shellAt = (bank: 0 | 1): DrawerId | null => {
    let found: DrawerId | null = null;
    let nearest = Infinity;
    for (const { id, box, slab } of shells) {
      if (id?.bank !== bank) continue;
      for (const solid of [box, slab]) {
        if (!beam.intersectBox(solid, hit)) continue;
        const far = hit.distanceToSquared(beam.origin);
        if (far < nearest) [found, nearest] = [id, far];
      }
    }
    return found;
  };

  const lift = new THREE.Matrix4();
  const around = new THREE.Box3();
  return {
    group,
    meshes: [ladder],
    ladder,
    look(from, field, isWarming) {
      const { x, z } = hit.copy(from).applyMatrix4(back.copy(group.matrixWorld).invert()).applyMatrix4(inverse[1]);
      let nearest = Infinity;
      for (const bay of bays) {
        bay.far = Math.hypot(x - THREE.MathUtils.clamp(x, bay.start, bay.stop), z - FRONT);
        if (bay.views.length > 1) nearest = Math.min(nearest, bay.far);
      }
      const isClose = nearest < CLOSE;
      wholes[1].visible = isWarming || !isClose;
      for (const { views, box, far } of bays) {
        const isAhead = isClose && field.sees(around.copy(box).applyMatrix4(group.matrixWorld));
        const chosen = far < CLOSE ? views.length - 1 : 0;
        for (let i = 0; i < views.length; i++) views[i]!.visible = isWarming || (isAhead && i === chosen);
      }
    },
    pick(ray) {
      for (const bank of [1, 0] as const) {
        const at = onWing(bank, ray, facade);
        if (!at) continue;
        const [side, height] = [at.x, at.y];
        const shell = shellAt(bank);
        if (shell) return shell;
        const along = side * (bank === 1 ? 1 : -1);
        const row = Math.floor((RACK_TOP - height) / RACK.h) + 1;
        if (row < 1 || row > RACK.rows) continue;
        for (let c = 0; c < RACK.cols; c++) if (Math.abs(along - columnAt(c)) < RACK.w / 2) return { bank, col: c + 1, row };
      }
      return null;
    },
    onLadder(ray) {
      const at = onWing(1, ray, leaning);
      // Un bordo largo: lungo il muro si guarda quasi di taglio, e lo spessore dei montanti conta quanto la scala.
      return at !== null && Math.abs(at.x - (ladderAt.value as number)) < RAIL + 0.28 && at.y > FLOOR && at.y < RACK_TOP + 0.5;
    },
    alongWing(ray) {
      return onWing(1, ray, leaning)?.x ?? null;
    },
    pose(slot, id, amount, rise, effigy) {
      const entry = slots.get(keyOf(id.bank, id.col, id.row));
      if (!entry) return;
      for (const { pulls, index } of entry.copies) {
        pulls.setX(index, Math.max(entry.rest, amount * TRAVEL));
        pulls.needsUpdate = true;
      }
      const x = (id.bank === 1 ? 1 : -1) * columnAt(id.col - 1);
      const y = RACK.base + (RACK.rows - id.row + 0.5) * RACK.h;
      const z = FRONT + amount * TRAVEL;
      contents.setMatrixAt(slot, amount > 0.01 ? matrix.makeTranslation(x, y, z).premultiply(wings[id.bank]) : nowhere);
      contents.instanceMatrix.needsUpdate = true;
      const shell = shells[slot]!;
      shell.id = amount > 0.2 ? id : null;
      shell.box.min.set(x - RACK.w / 2, y - RACK.h / 2, FRONT);
      shell.box.max.set(x + RACK.w / 2, y + RACK.h / 2, z);
      shell.slab.makeEmpty();
      if (rise > 0.01) {
        const middle = y + SLAB.rest + rise * SLAB.rise;
        shell.slab.min.set(x - 0.2, middle - 0.32, z - 0.36);
        shell.slab.max.set(x + 0.2, middle + 0.32, z - 0.24);
        matrix.makeTranslation(x, middle, z - 0.3).multiply(lift.makeRotationX(-0.12 * rise)).premultiply(wings[id.bank]);
        slabCodes.setXY(slot, effigy, rise);
        slabCodes.needsUpdate = true;
      }
      slabs.setMatrixAt(slot, rise > 0.01 ? matrix : nowhere);
      slabs.instanceMatrix.needsUpdate = true;
    },
    point(id) {
      const mark = pointed.value as THREE.Vector3;
      if (id && mark.x === id.bank && mark.y === id.col && mark.z === id.row) return;
      mark.set(id ? id.bank : -1, id?.col ?? 0, id?.row ?? 0);
      glint.value = 1;
    },
    fade(dt) {
      if (glint.value > 0) glint.value = Math.max(0, glint.value - dt * 0.45);
    },
    slide(at) {
      ladderAt.value = at;
      ladder.matrix.makeTranslation(at, 0, 0).premultiply(wings[1]);
    },
    dispose() {
      for (const mesh of [...meshes, signMesh, contents, slabs]) mesh.dispose();
      for (const mesh of [...meshes, signMesh, contents, slabs, ladder]) mesh.geometry.dispose();
      for (const material of [drawerMaterial, signMaterial, contentMaterial, slabMaterial, timber]) material.dispose();
      glyphs.dispose();
    },
  };
}
