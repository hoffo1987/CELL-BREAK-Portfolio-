import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  dot,
  exp,
  float,
  fract,
  fwidth,
  hash,
  instanceIndex,
  length,
  max,
  mix,
  normalWorld,
  positionGeometry,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  step,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';

/**
 * Il Caveau 07 del gioco: il portale con i sei chiavistelli, i 640 cassetti, i pilastri di cemento.
 * Profilo, raggi e leghe del portale vengono da `VaultLock.ts`. È lontano e in penombra: come nell'originale
 * la luce delle lampade è calcolata nel materiale, così la sala non costa luci in più.
 */

export const FLOOR = -1.86;
const BACK = -14;
/** Le misure del portale originale, portate a questa distanza. */
const SCALE = 1.06;
const DOOR_Y = 1.3;
const FACE = 4.31;
const LAMPS = 3.773;
const SLIT = 0.036;
const TAU = Math.PI * 2;

export const Vec = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

const DUSK = '#1D2127';
const INK = '#090B10';
const IRON = '#50565A';
const SLATE = '#3A4048';
const BRASS = '#AB834E';
const PALE = '#D5B282';
const NICKEL = '#CABDA6';

/** Sezione del portale dal bordo al mozzo: raggio, sporgenza, lega, quanta luce prende, se porta incisioni. */
const TURNED: readonly (readonly [number, number, string, number, boolean?])[] = [
  [FACE, 0.45, INK, 0.26],
  [4.234, 0.54, IRON, 0.48],
  [4.163, 0.54, SLATE, 0.5],
  [4.142, 0.502, BRASS, 0.72],
  [4.08, 0.502, INK, 0.19],
  [4.025, 0.608, IRON, 0.64],
  [3.811, 0.608, SLATE, 0.55, true],
  [3.782, 0.56, NICKEL, 0.45],
  [3.706, 0.56, DUSK, 0.3],
  [3.657, 0.71, SLATE, 0.47],
  [3.58, 0.71, DUSK, 0.32],
  [3.546, 0.753, PALE, 0.93],
  [3.136, 0.753, BRASS, 0.84, true],
  [3.1, 0.72, PALE, 0.98],
  [3.1, 0.5, DUSK, 0.36],
  [2.78, 0.5, INK, 0.17],
  [2.765, 0.58, BRASS, 0.65],
  [2.722, 0.58, IRON, 0.4],
  [2.69, 0.515, DUSK, 0.29],
  [1.71, 0.515, IRON, 0.48, true],
  [1.67, 0.59, PALE, 0.36],
  [1.56, 0.59, SLATE, 0.5, true],
  [1.53, 0.56, INK, 0.25],
  [1.45, 0.56, DUSK, 0.26],
  [1.384, 0.72, IRON, 0.53],
  [1.26, 0.72, SLATE, 0.5],
  [1.21, 0.804, INK, 0.37],
  [1.181, 0.84, PALE, 0.8],
  [0.907, 0.84, BRASS, 0.66, true],
  [0.892, 0.814, DUSK, 0.31],
  [0.823, 0.89, NICKEL, 0.59],
  [0.78, 0.919, PALE, 0.9],
  [0.0, 0.919, NICKEL, 0.81],
];

/** I quattro chiavistelli in diagonale, più la coppia in alto e in basso. */
const BOLTS = [Math.PI / 6, (5 * Math.PI) / 6, (7 * Math.PI) / 6, (11 * Math.PI) / 6, Math.PI / 2, -Math.PI / 2];
/** Ruota i sei fari di mezzo passo rispetto ai chiavistelli, come nel gioco. */
const LAMP_ANGLES = Array.from({ length: 6 }, (_, i) => (i * TAU) / 6);

interface Dress {
  hex: string;
  light: number;
  /** 1 = pezzo tornito: la luce ci gira sopra a ventaglio. */
  turned?: number;
  engraved?: number;
  /** Numero del faro da 1 a 6, 0 se non è un faro. */
  lamp?: number;
  /** Corsa del pezzo quando il chiavistello arretra. */
  travel?: readonly [number, number];
}

const colour = new THREE.Color();

function dressed(geometry: THREE.BufferGeometry, { hex, light, turned = 0, engraved = 0, lamp = 0, travel = [0, 0] }: Dress): THREE.BufferGeometry {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  const count = plain.getAttribute('position').count;
  colour.set(hex);
  const fill = (name: string, values: readonly number[]): void => {
    const data = new Float32Array(count * values.length);
    for (let i = 0; i < count; i++) data.set(values, i * values.length);
    plain.setAttribute(name, new THREE.BufferAttribute(data, values.length));
  };
  plain.deleteAttribute('uv');
  fill('alloy', [colour.r, colour.g, colour.b]);
  fill('finish', [light, turned, engraved, lamp]);
  fill('travel', travel);
  return plain;
}

/** Barra messa di raggio: `a` è l'angolo, `r` la distanza dal centro, `offset` lo scarto di lato. */
function bar(a: number, r: number, offset: number, z: number, w: number, h: number, d: number, dress: Dress, stroke = 0): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(w, h, d);
  const position = geometry.getAttribute('position');
  const bevel = Math.min(w, h, d) * 0.18;
  for (let i = 0; i < position.count; i++) {
    if (position.getZ(i) <= 0) continue;
    position.setX(i, position.getX(i) * (1 - (2 * bevel) / w));
    position.setY(i, position.getY(i) * (1 - (2 * bevel) / h));
  }
  geometry.computeVertexNormals();
  geometry.rotateZ(a).translate(r * Math.cos(a) - offset * Math.sin(a), r * Math.sin(a) + offset * Math.cos(a), z);
  return dressed(geometry, { ...dress, travel: [stroke * Math.cos(a), stroke * Math.sin(a)] });
}

function stud(a: number, r: number, z: number, radius: number, offset = 0, stroke = 0): THREE.BufferGeometry[] {
  const x = r * Math.cos(a) - offset * Math.sin(a);
  const y = r * Math.sin(a) + offset * Math.cos(a);
  const travel = [stroke * Math.cos(a), stroke * Math.sin(a)] as const;
  const at = (geometry: THREE.BufferGeometry, lift: number, dress: Dress): THREE.BufferGeometry =>
    dressed(geometry.rotateX(Math.PI / 2).translate(x, y, z + lift), { ...dress, travel });
  return [
    at(new THREE.CylinderGeometry(radius, radius * 1.2, radius * 0.5, 10), radius * 0.2, { hex: PALE, light: 0.85 }),
    at(new THREE.CylinderGeometry(radius * 0.5, radius * 0.5, radius * 0.2, 6), radius * 0.45, { hex: INK, light: 0.3 }),
  ];
}

function portalGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  let [r0, z0] = [FACE, 0.02];
  for (const [r, z, hex, light, engraved] of TURNED) {
    // Il tornio lavora sull'asse Y: poi si mette di faccia.
    const lathe = new THREE.LatheGeometry([new THREE.Vector2(r0, z0), new THREE.Vector2(r, z)], 144);
    pieces.push(dressed(lathe.rotateX(Math.PI / 2), { hex, light, turned: 1, engraved: engraved ? 1 : 0 }));
    [r0, z0] = [r, z];
  }
  for (let i = 0; i < 36; i++) pieces.push(...stud((TAU * (i + 0.5)) / 36, 3.93, 0.608, 0.054));
  for (let i = 0; i < 12; i++) pieces.push(...stud((TAU * (i + 0.5)) / 12, 1.034, 0.84, 0.088));
  for (let i = 0; i < 120; i++) {
    const a = (TAU * (i + 0.5)) / 120;
    pieces.push(bar(a, 2.946, 0, 0.576, 0.224, Math.abs(Math.cos(a)) < 0.044 ? 0.07 : 0.092, 0.152, { hex: i % 5 === 0 ? PALE : BRASS, light: 0.59 }));
  }
  for (const a of BOLTS) {
    const isSplit = Math.abs(Math.cos(a)) < 0.1;
    const h = isSplit ? 0.341 : 0.728;
    const width = h - 0.158;
    for (const mid of isSplit ? [-0.217, 0.217] : [0]) {
      const stroke = -0.262;
      pieces.push(bar(a, 2.314, mid, 0.639, 1.905, h, 0.23, { hex: DUSK, light: 0.58 }));
      for (const s of [-1, 1]) pieces.push(bar(a, 2.324, mid + s * (h / 2 - 0.047), 0.815, 1.733, 0.04, 0.068, { hex: BRASS, light: 0.74 }));
      pieces.push(bar(a, 2.326, mid, 0.857, 1.702, width, 0.098, { hex: SLATE, light: 0.64 }, stroke));
      pieces.push(bar(a, 2.369, mid, 0.94, 1.384, width, 0.084, { hex: NICKEL, light: 0.74 }, stroke));
      pieces.push(...stud(a, 2.823, 0.982, isSplit ? 0.056 : 0.086, mid, stroke));
      pieces.push(bar(a, 1.494, mid, 1.039, 0.301, h + 0.016, 0.082, { hex: IRON, light: 0.74 }));
      pieces.push(bar(a, 1.561, mid, 1.084, 0.025, h - 0.074, 0.012, { hex: PALE, light: 0.75 }));
    }
  }
  LAMP_ANGLES.forEach((a, i) => {
    pieces.push(bar(a, LAMPS, 0, 0.714, 0.48, 0.84, 0.279, { hex: DUSK, light: 0.41 }));
    pieces.push(bar(a, LAMPS, 0, 0.875, 0.378, 0.736, 0.056, { hex: PALE, light: 0.86 }));
    pieces.push(bar(a, LAMPS, 0, 0.909, 0.263, 0.635, 0.026, { hex: INK, light: 0.32 }));
    pieces.push(bar(a, LAMPS, 0, 0.928, 0.161, 0.543, 0.028, { hex: '#FFCA79', light: 0.67, lamp: i + 1 }));
  });
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  return merged;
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
  c.scale(size / (2 * FACE), size / (2 * FACE));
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
  c.fontStretch = 'condensed';
  c.font = '900 150px Archivo, sans-serif';
  c.fillText('07', 447, -6);
  c.fontStretch = 'expanded';
  c.font = '700 24px Archivo, sans-serif';
  c.fillText('CAVEAU', 447, 74);
  c.fillText('ARCHIVE', -449, 60);
  c.restore();
  c.save();
  c.translate(-2.245, -0.07);
  c.transform(1, 0, -0.38, 1, 0, 0);
  for (const x of [-0.168, 0.032]) c.fillRect(x, -0.193, 0.136, 0.386);
  c.restore();
  const map = new THREE.CanvasTexture(canvas);
  return map;
}

export interface VaultInputs {
  /** Livello delle luci di sala, 1 a riposo. */
  room: FloatNode;
  /** 0-1: quanto sono arretrati i chiavistelli; accende anche i fari uno dopo l'altro. */
  open: FloatNode;
  /** Colore che la partita getta sulla sala. */
  tide: Vec3Node;
  concrete: THREE.Texture;
  steel: THREE.Texture;
}

export interface Vault {
  /** Portale, muri, cassetti: scorre con la camera per restare dietro all'oggetto. */
  group: THREE.Group;
  dispose(): void;
}

const AMBER = '#FFAC4A';
const WASH = '#FFCE8D';

/** Alone di un faretto a terra che risale la parete: stretto in basso, largo e fioco in alto. */
const uplight = (p: Vec2Node, x: number, reach: number, spread: number): FloatNode => {
  const h = max(p.y.sub(FLOOR), 0.001);
  const w = h.mul(spread).add(0.16);
  return exp(p.x.sub(x).div(w).pow2().negate())
    .mul(exp(h.div(reach).negate()))
    .mul(smoothstep(0, 0.12, h)) as unknown as FloatNode;
};

export function buildVault({ room, open, tide, concrete, steel }: VaultInputs): Vault {
  const group = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
    const mesh = new THREE.Mesh(keep(geometry), material);
    group.add(mesh);
    return mesh;
  };

  // ---------------------------------------------------------------- portale
  const metal = keep(new THREE.MeshBasicNodeMaterial());
  const alloy = attribute<'vec3'>('alloy', 'vec3');
  const finish = attribute<'vec4'>('finish', 'vec4');
  const travel = attribute<'vec2'>('travel', 'vec2');
  metal.positionNode = positionLocal.add(vec3(travel.mul(open), 0)) as unknown as Vec3Node;
  const flat = varying(positionGeometry.xy) as unknown as Vec2Node;
  const radius = max(length(flat), 0.03);
  const out = flat.div(radius);
  const mark = texture(keep(engravings()), flat.div(FACE * 2).add(0.5)).rg.mul(finish.z);
  const grain = mix(texture(steel, flat.div(2.06)).r, texture(steel, vec2(flat.x.mul(0.27), radius.mul(1.71))).r, finish.y).sub(0.382);
  const eye = cameraPosition.sub(positionWorld).normalize();
  // Sull'acciaio tornito il riflesso si apre a ventaglio e gira con chi guarda.
  const fan = abs(dot(out, vec2(eye.x.mul(0.68).add(0.42), eye.y.mul(0.66).add(0.91)).normalize()));
  const spoke = pow(fan, 10).mul(1.05).add(pow(fan, 69).mul(1.4)).add(0.24);
  const turned = mix(float(1), spoke, finish.y.mul(smoothstep(4.0, 0.2, radius).mul(0.7).add(0.2)));
  const facing = max(normalWorld.y.mul(0.66).add(normalWorld.z.mul(0.5)).add(0.36), 0.1);
  const high = smoothstep(-3.9, 3.6, flat.y).mul(0.9).add(0.42);
  const stock = mix(alloy, Vec('#F6D494').mul(0.86), mark.g).mul(grain.mul(3.4).add(1).max(0.2));
  const join = smoothstep(SLIT * 0.6, SLIT * 1.6, abs(flat.x)).mul(0.9).add(0.1);
  // Ripiega i sei spicchi sul faro più vicino: un solo alone vale per tutti.
  const sector = max(abs(flat.x), abs(flat.x).mul(0.5).add(abs(flat.y).mul(Math.sqrt(3) / 2)));
  const along = dot(flat, flat).sub(sector.pow2()).max(0).sqrt();
  const halo = exp(sector.sub(LAMPS).mul(2.0).pow2().add(along.sub(0.2).max(0).mul(1.7).pow2()).mul(-1.5));
  const isLamp = step(0.5, finish.w);
  const lit = mix(0.62, 1, smoothstep(0, 1, open.mul(7).sub(finish.w)));
  const carved = mark.r.mul(0.86).oneMinus().mul(join);
  const base = stock.mul(carved);
  const surface = base
    .mul(Vec('#FFE0B4').mul(facing).mul(high).mul(turned).mul(finish.x).mul(1.35).add(Vec('#9DBBEA').mul(normalWorld.x.abs().mul(0.5)).mul(finish.x)))
    .add(base.mul(Vec(AMBER)).mul(halo).mul(2.6))
    .add(base.mul(tide).mul(0.7));
  metal.colorNode = vec4(mix(surface, Vec('#FFC078').mul(7).mul(lit), isLamp).mul(room), 1);
  const portal = add(portalGeometry(), metal);
  portal.position.set(0, DOOR_Y, BACK);
  portal.scale.setScalar(SCALE);

  // ---------------------------------------------------------------- muro di cemento attorno al portale
  const wall = keep(new THREE.MeshBasicNodeMaterial());
  const place = positionLocal.xy as unknown as Vec2Node;
  const at = vec2(place.x, place.y);
  const slab = fract(vec2(at.x.div(2.9).add(0.5), at.y.div(2.4).add(0.12)));
  const line = max(smoothstep(0.012, 0.004, abs(slab.x.sub(0.5))), smoothstep(0.014, 0.005, abs(slab.y.sub(0.5))));
  const hole = smoothstep(0.075, 0.05, length(fract(vec2(at.x.div(1.45), at.y.div(1.2))).sub(0.5).mul(vec2(1.45, 1.2))));
  const raw = texture(concrete, at.mul(0.19)).r.sub(0.44).mul(1.9).add(1);
  const cement = Vec('#7C776E').mul(raw).mul(max(line, hole).mul(0.62).oneMinus());
  const fromDoor = length(at.sub(vec2(0, DOOR_Y))).sub(FACE * SCALE);
  const glowing = exp(fromDoor.max(0).mul(-0.9)).mul(0.5).mul(smoothstep(-0.02, 0.5, fromDoor).mul(0.7).add(0.3));
  const lamps = uplight(at, -5.15, 2.6, 0.42).add(uplight(at, 5.15, 2.6, 0.42));
  wall.colorNode = vec4(cement.mul(Vec(WASH).mul(lamps.mul(0.42)).add(Vec(AMBER).mul(glowing.mul(0.14))).add(Vec('#2C3A50').mul(0.1)).add(tide.mul(0.12))).mul(room), 1);
  add(new THREE.PlaneGeometry(60, 18), wall).position.set(0, 0, BACK);

  // ---------------------------------------------------------------- lo schedario: 640 cassetti
  const [COLS, ROWS] = [20, 16];
  const CELL = { w: 0.86, h: 0.462 } as const;
  const X0 = 6.35;
  const Y0 = FLOOR + 0.42;
  const front = dressed(new THREE.BoxGeometry(CELL.w - 0.035, CELL.h - 0.035, 0.2), { hex: '#39363A', light: 1 });
  const label = dressed(new THREE.PlaneGeometry(0.4, 0.12).translate(0, 0.085, 0.112), { hex: '#D9CBAE', light: 1.1 });
  const frame = dressed(new THREE.PlaneGeometry(0.45, 0.165).translate(0, 0.085, 0.105), { hex: '#A37C46', light: 1 });
  const pull = dressed(new THREE.CylinderGeometry(0.055, 0.055, 0.34, 6, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-0.5).translate(0, -0.095, 0.11), { hex: '#C6975A', light: 1.5 });
  const drawer = mergeGeometries([front, label, frame, pull], false);
  for (const piece of [front, label, frame, pull]) piece.dispose();
  const files = keep(new THREE.MeshBasicNodeMaterial());
  // La gola di luce sotto la cornice bagna i cassetti dall'alto; i pilastri li tagliano in campate.
  const top = Y0 + ROWS * CELL.h;
  const down = float(top + 0.1).sub(varying(positionWorld.y)).max(0);
  const wash = exp(down.mul(-0.42)).mul(1.25).add(0.1);
  const upward = max(normalWorld.y, 0).mul(1.6).add(normalWorld.z.max(0).mul(0.42)).add(0.05);
  const many = hash(instanceIndex);
  // Qualche targhetta prende più luce delle altre, come nelle riprese del gioco.
  const spark = step(0.86, many).mul(1.2).add(0.75);
  files.colorNode = vec4(
    alloy.mul(Vec(WASH).mul(wash).mul(upward).mul(varying(spark)).add(Vec('#33425A').mul(0.05)).add(tide.mul(0.16))).mul(room),
    1,
  );
  const bank = new THREE.InstancedMesh(keep(drawer), files, COLS * ROWS * 2);
  const pose = new THREE.Matrix4();
  let n = 0;
  for (const side of [-1, 1]) {
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        // Ogni tanto un cassetto non è stato richiuso del tutto.
        const pulled = (c * 7 + r * 13 + (side > 0 ? 5 : 0)) % 53 === 0 ? 0.16 : 0;
        pose.makeTranslation(side * (X0 + (c + 0.5) * CELL.w), Y0 + (r + 0.5) * CELL.h, BACK + 0.35 + pulled);
        bank.setMatrixAt(n++, pose);
      }
    }
  }
  bank.frustumCulled = false;
  trash.push(bank);
  group.add(bank);

  // ---------------------------------------------------------------- cornici, pilastri, zoccolo
  const carcass = keep(new THREE.MeshBasicNodeMaterial());
  carcass.colorNode = vec4(Vec('#14120F').mul(room.mul(0.5).add(0.3)), 1);
  const thread = keep(new THREE.MeshBasicNodeMaterial());
  thread.colorNode = vec4(Vec('#FFC98A').mul(2.6).mul(room), 1);
  const edging = keep(new THREE.MeshBasicNodeMaterial());
  edging.colorNode = vec4(Vec('#B98A4C').mul(max(normalWorld.y, 0).mul(0.6).add(0.3)).mul(room), 1);
  for (const side of [-1, 1]) {
    const middle = side * (X0 + (COLS * CELL.w) / 2);
    const width = COLS * CELL.w + 0.3;
    add(new THREE.BoxGeometry(width, 0.5, 0.95), carcass).position.set(middle, top + 0.36, BACK + 0.45);
    add(new THREE.BoxGeometry(width, 0.05, 0.05), thread).position.set(middle, top + 0.09, BACK + 0.86);
    add(new THREE.BoxGeometry(width, 0.06, 0.05), edging).position.set(middle, top + 0.6, BACK + 0.93);
    add(new THREE.BoxGeometry(width, 0.42, 0.7), carcass).position.set(middle, FLOOR + 0.2, BACK + 0.35);
  }

  const pier = keep(new THREE.MeshBasicNodeMaterial());
  const local = positionLocal;
  const across = normalWorld.z.abs().greaterThan(0.5).select(local.x, local.z);
  const pit = smoothstep(0.075, 0.05, length(fract(vec2(across.div(0.62).add(0.5), local.y.div(1.2))).sub(0.5).mul(vec2(0.62, 1.2))));
  const pour = smoothstep(0.012, 0.004, abs(fract(local.y.div(2.4)).sub(0.5)));
  const rough = texture(concrete, vec2(across, local.y).mul(0.27)).r.sub(0.44).mul(2).add(1);
  const height = positionWorld.y.sub(FLOOR).max(0);
  const climb = exp(height.mul(-0.36)).mul(smoothstep(0, 0.3, height)).mul(smoothstep(0.75, 0.1, abs(across)).mul(0.75).add(0.25));
  const towards = normalWorld.z.max(0).mul(0.8).add(0.2);
  pier.colorNode = vec4(
    Vec('#857E73')
      .mul(rough)
      .mul(max(pit, pour).mul(0.55).oneMinus())
      .mul(Vec(WASH).mul(climb.mul(0.62)).mul(towards).add(Vec('#2C3950').mul(0.11)).add(tide.mul(0.2)))
      .mul(room),
    1,
  );
  for (const x of [-20.2, -13.1, -6.0, 6.0, 13.1, 20.2]) {
    add(new THREE.BoxGeometry(0.98, 20, 1.1), pier).position.set(x, FLOOR + 10, BACK + 1.6);
    add(new THREE.BoxGeometry(1.2, 0.2, 1.4), edging).position.set(x, FLOOR + 0.1, BACK + 1.6);
    add(new THREE.BoxGeometry(0.5, 0.04, 0.08), thread).position.set(x, FLOOR + 0.23, BACK + 2.24);
  }
  // Gli stessi faretti ai piedi del portale.
  for (const x of [-5.15, 5.15]) add(new THREE.BoxGeometry(0.42, 0.05, 0.12), thread).position.set(x, FLOOR + 0.06, BACK + 0.35);

  return {
    group,
    dispose() {
      for (const thing of trash) thing.dispose();
    },
  };
}

/** Riga sottile d'intarsio, con il bordo sfumato di un pixel. */
export const inlay = (distance: FloatNode, half: number): FloatNode => {
  const soft = fwidth(distance).mul(0.9).add(0.001);
  return smoothstep(soft.add(half), max(float(half).sub(soft), 0), abs(distance)) as unknown as FloatNode;
};
