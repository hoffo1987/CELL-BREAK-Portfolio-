import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { float, floor, fract, fwidth, hash, instanceIndex, mix, positionGeometry, positionLocal, sin, smoothstep, step, uniform, uv, vec2, vec3 } from 'three/tsl';
import { box, cylinder, extrude, softLathe, torus } from '../artifacts/kit';
import type { FloatNode, Vec2Node, Vec3Node } from '../celPipeline';
import { type SlotName, slotIndex } from '../palette';
import { clamp, random, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * LANTERNARIA, "Il bosco sul tavolo": una partita apparecchiata, vista ad altezza di miniatura. La mappa è stesa sul legno,
 * le colline sono fogli di cartone a curve di livello, dadi e matite sono massi e tronchi, lo schermo del master è la catena
 * di montagne in fondo. Quando si accende la lanterna scende la sera, e resta illuminato solo il tavolo.
 */

type Point = readonly [number, number];
type Vec3 = readonly [number, number, number];

/** Piano del tavolo; la mappa ci sta stesa sopra e comincia dopo una striscia di legno. */
const TABLE = -2.2;
const LAND = TABLE + 0.04;
const MAP_EDGE = -1.8;
/** La mappa e le ombre dipinte sopra hanno lo stesso segno: a gesso non si vedono confini. */
const LAND_SEED = 91;

/** Il ponticello di cartone: centro, mezza campata e altezza dell'arco. */
const BRIDGE = { x: -3.25, z: -4.7, half: 1.15, high: 0.6 } as const;
/** Il castello sta sul suo poggio, di tre quarti; `hinge` e `plank` sono il cardine e la lunghezza del ponte levatoio. */
const CASTLE = { x: 7.75, z: -10, turn: -0.7, size: 0.96, hinge: 1.5, plank: 1.45 } as const;
/** Un punto sull'asse del castello, dal centro verso il portone. */
const castleAxis = (along: number): Point => [CASTLE.x + Math.sin(CASTLE.turn) * along * CASTLE.size, CASTLE.z + Math.cos(CASTLE.turn) * along * CASTLE.size];
const LANDING = castleAxis(CASTLE.hinge + CASTLE.plank + 0.2);
const MOAT = castleAxis(CASTLE.hinge + CASTLE.plank * 0.5);

/** La strada delle pedine, da sinistra al fossato, e il fiume, dal fossato al bordo sinistro: x e z. */
const ROAD: readonly Point[] = [
  [-10.4, -5.3], [-8.2, -5], [-6.2, -4.72], [-4.6, -4.7], [BRIDGE.x, BRIDGE.z], [-1.9, -4.7],
  [-0.2, -4.85], [1.6, -4.7], [3.3, -4.75], [4.7, -5.25], [5.5, -6.3], LANDING,
];
const RIVER: readonly Point[] = [
  [16, -4.3], [11.4, -5.2], [8.6, -6.6], MOAT, [4.4, -9.6], [2, -9.4], [-0.1, -8.1], [-2, -6.5], [-2.95, -5.4], [BRIDGE.x, BRIDGE.z],
  [-3.3, -4.1], [-3.45, -3.45], [-4.4, -2.88], [-6.5, -2.6], [-10, -2.55], [-17, -2.7],
];

const spline = (points: readonly Point[]): THREE.CatmullRomCurve3 => new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');

// ------------------------------------------------------------------ carta e forbici

/** Una sagoma piatta rivolta a chi guarda. */
const flat = (points: readonly Point[], z = 0): THREE.BufferGeometry =>
  new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)))).translate(0, 0, z);

/** La stessa sagoma stampata sul retro del foglio. */
const reverse = (points: readonly Point[], z: number): THREE.BufferGeometry => flat(points.map(([x, y]) => [-x, y]), z).rotateY(Math.PI);

/** Allarga un contorno: è il bordo di cartone che resta in vista dietro la stampa. */
function grow(points: readonly Point[], by: number): Point[] {
  const n = points.length;
  let area = 0;
  points.forEach(([x, y], i) => {
    const next = points[(i + 1) % n]!;
    area += x * next[1] - next[0] * y;
  });
  const out = area > 0 ? by : -by;
  return points.map(([x, y], i) => {
    const a = points[(i + n - 1) % n]!;
    const b = points[(i + 1) % n]!;
    const before = Math.hypot(x - a[0], y - a[1]) || 1;
    const after = Math.hypot(b[0] - x, b[1] - y) || 1;
    const mx = (y - a[1]) / before + (b[1] - y) / after;
    const my = -(x - a[0]) / before - (b[0] - x) / after;
    const size = Math.hypot(mx, my) || 1;
    const k = Math.min(2 / size, 2.4) / size;
    return [x + mx * k * out, y + my * k * out];
  });
}

/** Taglia una sagoma tra due verticali: quello che è stampato su un'anta non esce dall'anta. */
function clipped(points: readonly Point[], min: number, max: number): Point[] {
  let shape = [...points];
  for (const [edge, side] of [[min, 1], [max, -1]] as const) {
    shape = shape.flatMap(([x, y], i, all) => {
      const [px, py] = all[(i + all.length - 1) % all.length]!;
      const isIn = (x - edge) * side >= 0;
      const crossing: Point = [edge, py + ((y - py) * (edge - px)) / (x - px || 1)];
      if ((px - edge) * side >= 0) return isIn ? [[x, y] as Point] : [crossing];
      return isIn ? [crossing, [x, y] as Point] : [];
    });
  }
  return shape;
}

/** Superficie tesa tra due file di punti [x, y, z, ...]. `closed` la chiude ad anello, `flip` la gira dall'altra parte. */
function strip(low: readonly number[], high: readonly number[], { closed = false, flip = false } = {}): THREE.BufferGeometry {
  const n = low.length / 3;
  const index: number[] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n;
    if (flip) index.push(i, j, n + i, n + i, j, n + j);
    else index.push(i, n + i, j, n + i, n + j, j);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...low, ...high], 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Dopo `add`, un tono diverso per vertice: le sfumature dentro un foglio solo. */
function shade(geometry: THREE.BufferGeometry, tone: (i: number, y: number) => number): void {
  const cel = geometry.getAttribute('aCel');
  const at = geometry.getAttribute('position');
  for (let i = 0; i < cel.count; i++) cel.setW(i, tone(i, at.getY(i)));
}

/** Abete da ritagliare: base a zero, punta a uno. */
function firOutline(tiers: number, wide: number, rnd: (min?: number, max?: number) => number): Point[] {
  const side = (): Point[] => {
    const points: Point[] = [];
    for (let i = 1; i <= tiers; i++) {
      const t = i / tiers;
      const y = 1 - 0.88 * t ** 0.94;
      const w = wide * (0.26 + 0.74 * t) * rnd(0.92, 1.08);
      points.push([w, y]);
      if (i < tiers) points.push([w * 0.48, y + 0.05]);
    }
    return points;
  };
  return [...side().map(([x, y]) => [-x, y] as const), ...side().reverse(), [0, 1]];
}

/** Due sagome incastrate a croce, come negli abeti di cartone: verde davanti e dietro, bordo chiaro in mezzo. */
function crossed(outline: readonly Point[], rim: number): { green: THREE.BufferGeometry; edge: THREE.BufferGeometry } {
  const both = (points: readonly Point[], z: number): THREE.BufferGeometry => {
    const sheet = mergeGeometries([flat(points, z), flat(points).rotateY(Math.PI).translate(0, 0, -z)]);
    return mergeGeometries([sheet, sheet.clone().rotateY(Math.PI / 2)]);
  };
  return { green: both(outline, 0.022), edge: both(grow(outline, rim), 0.008) };
}

/** I numeri incisi sui dadi: tratti dritti, come fatti col taglierino. */
const DIGITS: readonly (readonly Point[])[] = [
  [[0.15, 0], [0.45, 0], [0.6, 0.2], [0.6, 0.8], [0.45, 1], [0.15, 1], [0, 0.8], [0, 0.2], [0.15, 0]],
  [[0.08, 0.78], [0.34, 1], [0.34, 0]],
  [[0, 0.8], [0.15, 1], [0.45, 1], [0.6, 0.82], [0.6, 0.62], [0, 0], [0.62, 0]],
  [[0, 0.86], [0.15, 1], [0.45, 1], [0.6, 0.84], [0.6, 0.66], [0.4, 0.53], [0.6, 0.4], [0.6, 0.17], [0.45, 0], [0.15, 0], [0, 0.14]],
  [[0.46, 0], [0.46, 1], [0, 0.3], [0.64, 0.3]],
  [[0.56, 1], [0.06, 1], [0.02, 0.56], [0.4, 0.6], [0.6, 0.44], [0.6, 0.18], [0.42, 0], [0.12, 0], [0, 0.14]],
  [[0.5, 1], [0.15, 0.76], [0, 0.42], [0, 0.18], [0.15, 0], [0.45, 0], [0.6, 0.18], [0.6, 0.38], [0.45, 0.55], [0.15, 0.55], [0, 0.4]],
  [[0, 1], [0.6, 1], [0.2, 0]],
  [
    [0.3, 0.54], [0.08, 0.7], [0.08, 0.86], [0.2, 1], [0.4, 1], [0.52, 0.86], [0.52, 0.7], [0.3, 0.54],
    [0.02, 0.36], [0.02, 0.14], [0.17, 0], [0.43, 0], [0.58, 0.14], [0.58, 0.36], [0.3, 0.54],
  ],
  [[0.1, 0], [0.45, 0.24], [0.6, 0.58], [0.6, 0.82], [0.45, 1], [0.15, 1], [0, 0.82], [0, 0.62], [0.15, 0.45], [0.45, 0.45], [0.6, 0.6]],
];

/** Una cifra o due, piatte nel piano xy e centrate. */
function numeral(value: number, height: number, weight: number): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const text = String(value);
  [...text].forEach((char, k) => {
    const left = (k - text.length / 2) * 0.82 + 0.11;
    const stroke = DIGITS[Number(char)]!;
    stroke.slice(1).forEach(([x1, y1], i) => {
      const [x0, y0] = stroke[i]!;
      const long = Math.hypot(x1 - x0, y1 - y0) * height + weight;
      pieces.push(
        new THREE.PlaneGeometry(long, weight)
          .rotateZ(Math.atan2(y1 - y0, x1 - x0))
          .translate(((x0 + x1) / 2 + left) * height, ((y0 + y1) / 2 - 0.5) * height, 0),
      );
    });
  });
  return mergeGeometries(pieces);
}

interface Face {
  center: THREE.Vector3;
  normal: THREE.Vector3;
  /** Dal centro verso il primo vertice: l'alto della cifra. */
  high: THREE.Vector3;
}

/** Le facce piane di un poliedro: i triangoli con la stessa normale sono una faccia sola. */
function facesOf(geometry: THREE.BufferGeometry): Face[] {
  const at = geometry.getAttribute('position');
  const faces: Face[] = [];
  for (let i = 0; i < at.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(at, i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    if (faces.some((face) => face.normal.dot(normal) > 0.99)) continue;
    // In un poliedro regolare il centro della faccia sta sulla sua normale.
    const center = normal.clone().multiplyScalar(a.dot(normal));
    faces.push({ center, normal, high: a.clone().sub(center).normalize() });
  }
  return faces;
}

const cornersOf = (geometry: THREE.BufferGeometry): THREE.Vector3[] => {
  const at = geometry.getAttribute('position');
  const all = Array.from({ length: at.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(at, i));
  return all.filter((p, i) => all.findIndex((q) => q.distanceTo(p) < 0.001) === i);
};

// ------------------------------------------------------------------ colline

interface Hill {
  /** Quota del terreno in un punto; fuori dalla collina vale il piano della mappa. */
  heightAt(x: number, z: number): number;
}

interface HillOptions {
  at: Point;
  radius: Point;
  height: number;
  levels: number;
  seed: number;
  /** Quanto resta del raggio in cima. */
  top?: number;
  /** Di quanto la cima è spostata: da quel lato le curve si stringono. */
  lean?: Point;
  tone?: number;
  segments?: number;
}

/** Fogli di cartone impilati: ognuno ha il taglio chiaro e il dorso verde in leggera salita, più scuro sotto il foglio dopo. */
function addHill(target: SetPiece, { at, radius, height, levels, seed, top = 0.4, lean = [0, 0], tone = 0, segments = 72 }: HillOptions): Hill {
  const rnd = random(seed);
  const waves = [2, 3, 5].map((n, i) => ({ n, size: [0.09, 0.07, 0.032][i]!, phase: rnd(0, 6.283) }));
  const wobble = (a: number, level: number): number => waves.reduce((sum, { n, size, phase }) => sum + size * Math.sin(n * a + phase + level * 0.22), 1);
  const reach = (level: number): number => 1 - (1 - top) * (level / levels) ** 0.9;
  const rise = height / levels;
  const cut = Math.min(0.075, rise * 0.34);
  const middle = (level: number): Point => [at[0] + (lean[0] * level) / levels, at[1] + (lean[1] * level) / levels];
  const ring = (level: number, y: number): number[] => {
    const points: number[] = [];
    const [cx, cz] = middle(level);
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const r = reach(level) * wobble(a, level);
      points.push(cx + Math.cos(a) * radius[0] * r, y, cz + Math.sin(a) * radius[1] * r);
    }
    return points;
  };
  for (let level = 0; level < levels; level++) {
    const y = LAND + level * rise;
    const outline = 300 + seed * 20 + level;
    const base = tone + (level % 2 ? 0.05 : -0.04) + (level / levels) * 0.08;
    target.add(strip(ring(level, y - 0.03), ring(level, y + cut), { closed: true }), 'cream', { outline, tone: -0.06 });
    if (level < levels - 1) {
      const slope = strip(ring(level, y + cut), ring(level + 1, y + rise), { closed: true });
      target.add(slope, 'accent', { outline });
      shade(slope, (i) => (i < segments ? base + 0.08 : base - 0.34));
    } else {
      const rim = ring(level, y + cut);
      const [cx, cz] = middle(level);
      const cap = strip(rim, rim.map((v, i) => (i % 3 === 0 ? cx + (v - cx) * 0.02 : i % 3 === 1 ? y + rise * 0.8 : cz + (v - cz) * 0.02)), { closed: true });
      target.add(cap, 'accent', { outline, tone: base + 0.05 });
    }
  }
  return {
    heightAt(x, z) {
      let y = LAND;
      for (let level = 0; level < levels; level++) {
        const [cx, cz] = middle(level);
        const [dx, dz] = [(x - cx) / radius[0], (z - cz) / radius[1]];
        const inside = Math.hypot(dx, dz) / (reach(level) * wobble(Math.atan2(dz, dx), level));
        if (inside > 1) break;
        y = LAND + level * rise + cut + (1 - inside) * rise * 1.4;
      }
      return Math.min(y, LAND + height);
    },
  };
}

// ------------------------------------------------------------------ dadi

interface Die {
  piece: SetPiece;
  body: THREE.Group;
  corners: THREE.Vector3[];
  /** Per ogni valore, la rotazione che lo porta in cima. */
  up: Map<number, THREE.Quaternion>;
  value: number;
  yaw: number;
  from: THREE.Quaternion;
  to: THREE.Quaternion;
  axis: THREE.Vector3;
  turn: Spring;
  total: number;
  height: number;
  speed: number;
  side: number;
  /** Toccato: si sente quando batte. Quando rotolano tutti insieme basta il rumore del d20. */
  isLoud: boolean;
}

/** Il giro frena e supera appena la faccia d'arrivo: il dado oscilla sullo spigolo e si siede. */
const TUMBLE = { stiffness: 24, damping: 7.6 } as const;
const UP = new THREE.Vector3(0, 1, 0);

/** Lato del d6: a questa scala è un masso alto quanto una pedina. */
const SIDE = 1.2;

/** I puntini del d6 e, per ogni valore, la normale della sua faccia. */
function addPips(body: SetPiece): Map<number, THREE.Vector3> {
  const normals = new Map<number, THREE.Vector3>();
  const seats: Record<number, readonly Point[]> = {
    1: [[0, 0]],
    2: [[-1, -1], [1, 1]],
    3: [[-1, -1], [0, 0], [1, 1]],
    4: [[-1, -1], [1, 1], [-1, 1], [1, -1]],
    5: [[-1, -1], [1, 1], [-1, 1], [1, -1], [0, 0]],
    6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]],
  };
  const turns = [[1, [0, 0, 0]], [6, [0, Math.PI, 0]], [2, [0, Math.PI / 2, 0]], [5, [0, -Math.PI / 2, 0]], [3, [-Math.PI / 2, 0, 0]], [4, [Math.PI / 2, 0, 0]]] as const;
  for (const [value, rot] of turns) {
    const spin = new THREE.Euler(rot[0], rot[1], rot[2]);
    normals.set(value, new THREE.Vector3(0, 0, 1).applyEuler(spin).round());
    for (const [x, y] of seats[value]!) {
      const place = new THREE.Vector3(x * SIDE * 0.27, y * SIDE * 0.27, SIDE / 2 + 0.004).applyEuler(spin);
      body.add(new THREE.CircleGeometry(value === 1 ? SIDE * 0.17 : SIDE * 0.095, 18), value === 1 ? 'signal' : 'rubber', { at: place.toArray(), rot });
    }
  }
  return normals;
}

/** Cifre incise, con le facce opposte che sommano sempre allo stesso numero, come nei dadi veri. */
function addNumbers(body: SetPiece, faces: readonly Face[], height: number): Map<number, THREE.Vector3> {
  const values = new Map<number, Face>();
  let next = 1;
  for (const face of faces) {
    if ([...values.values()].includes(face)) continue;
    const low = next % 2 ? next : faces.length + 1 - next;
    values.set(low, face);
    values.set(faces.length + 1 - low, faces.find((other) => other.normal.dot(face.normal) < -0.99)!);
    next++;
  }
  for (const [value, { center, normal, high }] of values) {
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(high, normal), high, normal).setPosition(center.clone().addScaledVector(normal, 0.01));
    const mark = numeral(value, height, height * 0.17);
    // Il 6 e il 9 sono sottolineati, come nei dadi veri.
    const line = value % 10 === 6 || value % 10 === 9 ? [new THREE.PlaneGeometry(height * 0.5, height * 0.13).translate(0, height * -0.76, 0)] : [];
    body.add(mergeGeometries([mark, ...line]).applyMatrix4(basis), 'rubber');
  }
  return new Map([...values].map(([value, face]) => [value, face.normal]));
}

// ------------------------------------------------------------------ set

interface CutoutPlace extends SetPlacement {
  /** Bordo di cartone in vista: larghezza, colore e tono. */
  rim?: number;
  rimSlot?: SlotName;
  rimTone?: number;
  thick?: number;
  /** Stampata da tutte e due le parti. */
  both?: boolean;
}

type AddCutout = (target: SetPiece, points: readonly Point[], slot: SlotName, place?: CutoutPlace) => void;

interface Stop {
  x: number;
  y: number;
  z: number;
  turn: number;
  size: number;
}

interface Hero {
  piece: SetPiece;
  cell: number;
  from: number;
  /** 0-1: a che punto è il saltello. */
  hop: number;
  flip: number;
  tilt: Spring;
  squash: Spring;
  taps: number;
  lastTap: number;
}

interface Tree {
  piece: SetPiece;
  angle: number;
  speed: number;
  /** Secondi a terra; -1 = in piedi. */
  down: number;
  isFalling: boolean;
  hasPushed: boolean;
}

export function create({ kit, materials, rig, emit, reducedMotion }: SetContext): HubSet {
  const rnd = random(12);
  /** 0 = giorno sul tavolo, 1 = lanterna accesa. */
  const night = uniform(0);

  /** Sagoma in piedi: la stampa davanti e, dietro, lo stesso cartone un po' più grande. A gesso è una linea sola. */
  const addCutout: AddCutout = (target, points, slot, place = {}) => {
    const { rim = 0.05, rimSlot = 'cream', rimTone = 0, thick = 0.05, both = false, outline = kit.nextSeed(), ...rest } = place;
    target.add(extrude(grow(points, rim), thick, 0), rimSlot, { ...rest, outline, tone: rimTone });
    target.add(flat(points, thick / 2 + 0.012), slot, { ...rest, outline });
    if (both) target.add(reverse(points, thick / 2 + 0.012), slot, { ...rest, outline });
  };

  /** Materiale dipinto con un motivo calcolato, come il terreno del kit. */
  const painted = (color: Vec3Node, seed: number): THREE.MeshBasicNodeMaterial => {
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = materials.painted(color, color.mul(0.66) as unknown as Vec3Node, color.mul(0.36) as unknown as Vec3Node);
    material.mrtNode = kit.flat('set', seed);
    return kit.owns(material);
  };

  // ---------------------------------------------------------------- cielo
  kit.sky({
    stops: [
      { at: -1, slot: 'accent', tone: 0.1 },
      { at: 0.3, slot: 'accent', tone: 0.3 },
      { at: 0.9, slot: 'accent', tone: 0.12 },
    ],
    soft: 0.06,
    rough: 0.08,
    over: (at, color) => {
      const dusk = mix(color.mul(0.16), kit.tone('body', -0.3), 0.55);
      // Il cielo di sera è un cartoncino bucato: la luce passa dai fori.
      const cell = at.mul(vec2(11, 13));
      const id = cell.floor().dot(vec2(17.3, 41.7)).toVar();
      const spot = fract(cell).sub(0.5).add(vec2(hash(id).sub(0.5), hash(id.add(7)).sub(0.5)).mul(0.6)).toVar();
      const twinkle = sin(kit.time.mul(hash(id.add(3)).mul(1.3).add(0.5)).add(hash(id).mul(6.28))).mul(0.25).add(0.75);
      const star = float(1).sub(smoothstep(0.07, 0.09, spot.length().mul(hash(id.add(5)).mul(0.8).add(0.7)))).mul(step(0.45, hash(id.add(11))));
      return mix(color, mix(dusk, kit.tone('cream', 0.3), star.mul(twinkle)), night) as unknown as Vec3Node;
    },
  });

  // ---------------------------------------------------------------- tavolo di legno
  const plank = 1.05;
  const table = kit.ground(TABLE, 'tint3', {
    size: [70, 48],
    tone: 0.04,
    pattern: (at, base) => {
      const lane = at.y.div(plank).add(0.32);
      const board = lane.floor();
      const tone = hash(board.add(60)).mul(0.3).add(0.84);
      const seam = smoothstep(0.012, 0.03, fract(lane)).mul(0.6).add(0.4);
      const joint = step(0.006, fract(at.x.div(7.5).add(hash(board).mul(5)))).mul(0.5).add(0.5);
      const vein = kit.grain(vec2(at.x.mul(0.055), at.y.mul(0.42).add(hash(board).mul(3))) as unknown as Vec2Node).g.sub(0.5).mul(0.42).add(1);
      return base.mul(tone).mul(seam).mul(joint).mul(vein) as unknown as Vec3Node;
    },
  });
  table.position.z = 10 - 24;

  // ---------------------------------------------------------------- mappa: foglio stampato col bordo che si solleva
  const sheet = kit.piece('mappa', { at: [0, LAND, MAP_EDGE], entrance: 'grow', loose: 0 });
  const rows = [0, 0.08, 0.2, 0.36, 0.6, 0.95, 1.4, 34];
  const lift = (x: number): number => 0.05 + 0.1 * Math.max(0, Math.sin(x * 0.62 + 0.7)) ** 2 + 0.05 * Math.sin(x * 1.7);
  const grid: number[] = [];
  const COLUMNS = 65;
  for (const back of rows) for (let i = 0; i < COLUMNS; i++) {
    const x = (i / (COLUMNS - 1) - 0.5) * 52;
    grid.push(x, back < 1 ? Math.max(0, lift(x)) * (1 - back) ** 2.4 : 0, -back);
  }
  const row = (r: number): number[] => grid.slice(r * COLUMNS * 3, (r + 1) * COLUMNS * 3);
  const paper = mergeGeometries(rows.slice(1).map((_, r) => strip(row(r), row(r + 1), { flip: true })));
  const at = vec2(positionLocal.x, positionLocal.z.negate()) as unknown as Vec2Node;
  const cells = at.div(0.92);
  const line = (v: FloatNode, wide: number): FloatNode => {
    const d = fract(v.add(0.5)).sub(0.5).abs();
    const w = fwidth(v).mul(0.8);
    return float(1).sub(smoothstep(float(wide).sub(w), float(wide).add(w), d)).mul(smoothstep(0.9, 0.2, w)) as unknown as FloatNode;
  };
  const meadow = mix(kit.tone('accent', -0.2), kit.tone('accent', 0.02), smoothstep(0.3, 0.7, kit.grain(at.mul(0.045) as unknown as Vec2Node).r));
  const drawn = mix(meadow, kit.tone('accent', -0.42), line(cells.x as unknown as FloatNode, 0.028).max(line(cells.y as unknown as FloatNode, 0.028)).mul(0.6));
  // La cornice a scacchi delle carte geografiche.
  const margin = float(1).sub(smoothstep(0.62, 0.63, at.y));
  const frame = step(0.2, at.y).mul(step(at.y, 0.46));
  const zebra = step(0.5, fract(at.x.div(1.1)));
  sheet.mesh(paper, painted(mix(drawn, mix(kit.tone('cream'), kit.tone('tint3', -0.25), frame.mul(zebra)), margin) as unknown as Vec3Node, LAND_SEED));
  sheet.add(strip(row(0).map((v, i) => (i % 3 === 1 ? v - 0.045 : v)), row(0)), 'cream', { tone: 0.1 });

  // Truciolo, briciole di mina e qualche moneta: siamo sul tavolo, non in un prato.
  const pleats = (radius: number, height: number, depth: number): number[] =>
    Array.from({ length: 91 }, (_, i) => {
      const a = 0.5 + i * 0.062;
      const fold = Math.cos(i * 1.047);
      const r = radius * (1 + fold * depth) * (1 + i * 0.0012);
      return [Math.cos(a) * r, height + fold * depth * 0.12 + i * 0.0006, Math.sin(a) * r];
    }).flat();
  for (const [x, z, size, tilt, turn] of [[-1.27, 1.84, 1, 0.98, 0.3], [-0.72, 1.98, 0.5, 1.2, -1.9]] as const) {
    const place: SetPlacement = { at: [x, TABLE - LAND + 0.19 * size, z], rot: [tilt, turn, 0.12], scale: size, outline: 61 };
    for (const flip of [false, true]) {
      const wood = strip(pleats(0.08, 0.12, 0), pleats(0.31, 0.02, 0.035), { flip });
      sheet.add(wood, 'cream', place);
      shade(wood, (i) => (flip ? -0.24 : -0.08) + Math.cos((i % 91) * 1.047) * 0.1);
      sheet.add(strip(pleats(0.31, 0.02, 0.035), pleats(0.35, 0.005, 0.045), { flip }), 'secondary', place);
    }
  }
  for (const [x, z, s] of [[-0.95, 2.02, 0.035], [-0.86, 1.9, 0.022], [-1.66, 1.98, 0.026], [-0.5, 1.74, 0.02]] as const) {
    sheet.add(box(s * 1.6, s, s, 0), 'rubber', { at: [x, TABLE - LAND + s / 2, z], rot: [0, x * 9, 0] });
  }
  for (const [x, z, high, tilt] of [[0.34, 1.92, 0, 0], [0.36, 1.9, 1, 0], [0.32, 1.92, 2, 0], [0.78, 2.2, 0, 0], [0.06, 2.1, 0.8, 0.42]] as const) {
    const place: SetPlacement = { at: [x, TABLE - LAND + 0.024 + high * 0.046, z], rot: [0, 0, tilt] };
    sheet.add(cylinder(0.17, 0.17, 0.044, 22, 0.008), 'secondary', { ...place, tone: high % 2 ? -0.1 : 0 });
    sheet.add(cylinder(0.12, 0.12, 0.05, 6, 0), 'secondary', { ...place, tone: 0.2 });
  }

  // ---------------------------------------------------------------- fiume di carta
  const river = spline(RIVER);
  const BANKS = 110;
  const banks: [number[], number[]] = [[], []];
  const flowUv: number[] = [];
  const spot = new THREE.Vector3();
  const heading = new THREE.Vector3();
  const riverLong = river.getLength();
  for (let i = 0; i <= BANKS; i++) {
    const t = i / BANKS;
    river.getPointAt(t, spot);
    river.getTangentAt(t, heading);
    const half = 0.5 + 0.24 * clamp((t - 0.5) / 0.12, 0, 1) + 0.05 * Math.sin(t * 40);
    banks[0].push(spot.x - heading.z * half, 0, spot.z + heading.x * half);
    banks[1].push(spot.x + heading.z * half, 0, spot.z - heading.x * half);
    flowUv.push(t * riverLong);
  }
  const water = kit.piece('fiume', { at: [0, LAND + 0.022, 0], entrance: 'grow', delay: 0.12, loose: 0 });
  const ribbon = strip(banks[0], banks[1], { flip: true });
  ribbon.setAttribute('uv', new THREE.Float32BufferAttribute([...flowUv.flatMap((v) => [0, v]), ...flowUv.flatMap((v) => [1, v])], 2));
  const across = uv().x as unknown as FloatNode;
  const along = uv().y as unknown as FloatNode;
  const current = kit.grain(vec2(across.mul(0.55), along.mul(0.07).sub(kit.time.mul(0.03))) as unknown as Vec2Node).r;
  const bank = smoothstep(0.4, 0.43, across.sub(0.5).abs());
  const deep = mix(kit.tone('glass', 0.06, 'mid'), kit.tone('glass', -0.12), smoothstep(0.45, 0.48, current));
  const flow = mix(deep, kit.tone('chalk'), smoothstep(0.62, 0.65, current).max(bank));
  water.mesh(ribbon, painted(flow as unknown as Vec3Node, LAND_SEED + 1));

  // ---------------------------------------------------------------- creste che non finiscono
  /** Le quote delle creste sono in altezze di schermo: così ogni foglio spunta sempre dietro quello prima. */
  const RIDGES = 6;
  const ridges: SetPiece[] = [];
  /** Dove passa la strada lontana su ogni foglio, in larghezze di schermo dal centro. */
  const TRAIL = [-0.07, -0.045, -0.02, 0, 0.03, 0.07, 0.115] as const;
  for (let r = 0; r < RIDGES; r++) {
    const t = r / (RIDGES - 1);
    const z = -14 - r * 2.1;
    const far = 7.1 - z;
    const tall = far * 0.6886;
    const wide = far * 0.82;
    if (r % 2 === 0) ridges.push(kit.piece(`creste-${r / 2}`, { at: [0, 0, z], entrance: 'rise', delay: 0.06 + r * 0.05, loose: 0.25, apart: [0, 0, -0.4] }));
    const ridge = ridges.at(-1)!;
    const back = r % 2 ? -2.1 : 0;
    const count = 12;
    const humps = Array.from({ length: count }, (_, i) => ({ x: ((i + rnd(0.15, 0.85)) / count - 0.5) * wide * 2.1, w: rnd(0.12, 0.2) * wide, h: rnd(0.3, 1) }));
    const crest = (x: number): number => {
      const hump = humps.reduce((best, { x: c, w, h }) => Math.max(best, h * Math.max(0, 1 - ((x - c) / w) ** 2) ** 0.75), 0);
      return tall * (t * 0.135 - 0.108 + (0.045 + t * 0.022) * hump);
    };
    const lines = (drop: number): number[] => Array.from({ length: 141 }, (_, i) => wide * (1 - i / 70)).flatMap((x) => [x, drop < 0 ? -4 : crest(x) - drop, back]);
    const outline = 700 + r * 3;
    const rim = tall * 0.0052;
    const front = strip(lines(-1), lines(rim));
    ridge.add(front, 'accent', { outline });
    const pale = -0.16 + t * 0.52;
    shade(front, (i) => (i < 141 ? pale - 0.5 : pale));
    ridge.add(strip(lines(rim), lines(0)), 'cream', { outline, tone: -0.04 });
    // Boschi in lontananza: poche sagome intere, non una siepe.
    if (r > 0 && r < 5) {
      for (let i = 0; i < 9 + r * 2; i++) {
        const x = rnd(-0.62, 0.62) * wide;
        const size = tall * rnd(0.045, 0.075) * (1 - t * 0.35);
        ridge.add(flat(firOutline(3, 0.34, rnd), 0.03), 'tint2', { at: [x, crest(x) - size * 0.2, back], scale: size, outline: outline + 1, tone: -0.12 + t * 0.12 });
      }
    }
    // La strada continua anche dove la mappa finisce.
    const [from, to] = [TRAIL[r]! * 2 * far * 0.6121, TRAIL[r + 1]! * 2 * far * 0.6121];
    for (let i = 0; i < 4; i++) {
      const k = (i + 0.5) / 4;
      const x = to + (from - to) * k;
      const place: SetPlacement = { at: [x, crest(x) - tall * (0.012 + k * 0.05), back + 0.03], rot: [0, 0, from < to ? 0.7 : -0.7], outline, tone: 0.2 };
      ridge.add(box(tall * 0.016, tall * 0.0085, 0.01, 0), 'cream', place);
    }
  }

  // ---------------------------------------------------------------- colline a curve di livello
  const westPiece = kit.piece('collina-ovest', { at: [0, 0, 0], entrance: 'rise', delay: 0.14, loose: 0.35, apart: [-0.5, 0, 0] });
  const west = addHill(westPiece, { at: [-7.4, -9.6], radius: [5.2, 2.9], height: 1.95, levels: 6, seed: 3, top: 0.5, lean: [0.2, -0.2] });
  const eastPiece = kit.piece('collina-est', { at: [0, 0, 0], entrance: 'rise', delay: 0.2, loose: 0.35, apart: [0.5, 0, 0] });
  const mound = addHill(eastPiece, { at: [8.1, -10.7], radius: [3.3, 2.25], height: 0.62, levels: 2, seed: 5, top: 0.84, tone: -0.02 });
  const knoll = addHill(eastPiece, { at: [2.6, -13], radius: [3.5, 1.8], height: 2, levels: 5, seed: 9, top: 0.36, lean: [-0.35, -0.2], tone: -0.05, segments: 56 });
  addHill(eastPiece, { at: [11.6, -13.2], radius: [4.6, 1.9], height: 2.5, levels: 6, seed: 11, top: 0.4, lean: [-0.4, -0.2], tone: -0.06, segments: 56 });

  // ---------------------------------------------------------------- abeti
  const addFir = (piece: SetPiece, place: Vec3, size: number, tone: number): void => {
    const { green, edge } = crossed(firOutline(4, 0.34, rnd), 0.02);
    const turn = rnd(0.35, 1.2);
    const bend = (_x: number, y: number): number => Math.max(0, y - place[1]) ** 1.5 * 0.05;
    const outline = kit.nextSeed();
    piece.add(cylinder(0.035, 0.045, 0.2, 6, 0), 'tint3', { at: [place[0], place[1] + 0.06 * size, place[2]], scale: size, tone: -0.2, outline, sway: 0 });
    piece.add(edge, 'cream', { at: place, rot: [0, turn, 0], scale: size, outline, sway: bend });
    piece.add(green, 'tint2', { at: place, rot: [0, turn, 0], scale: size, outline, sway: bend });
    shade(green, (_, y) => tone - 0.18 + ((y - place[1]) / size) * 0.3);
  };
  const wood = (name: string, center: Vec3, hills: readonly Hill[], places: readonly (readonly [number, number, number])[], delay: number): void => {
    const piece = kit.piece(name, { at: center, entrance: 'grow', delay, thin: true, loose: 0.8 });
    for (const [x, z, size] of places) {
      const y = Math.max(...hills.map((hill) => hill.heightAt(x, z))) - 0.02;
      addFir(piece, [x - center[0], y - center[1], z - center[2]], size, rnd(-0.08, 0.08));
    }
  };
  /** x, z e altezza di ogni abete. */
  const WEST_WOOD = [
    [-5.75, -7.65, 1.25], [-6.8, -7.4, 1.35], [-7.9, -7.75, 1.15], [-9.2, -8, 1.3], [-5.9, -9.4, 1.1], [-3.3, -9, 1.2], [-8.2, -9.2, 1.2], [-10.4, -9, 1.35],
  ] as const;
  const EAST_WOOD = [
    [4.95, -10.5, 1.3], [5.75, -11.3, 1.55], [4.2, -11.2, 1.2], [1.1, -12.1, 1.15], [3.75, -12.3, 1.1], [10.7, -9.7, 1.3], [11.4, -10.9, 1.5],
  ] as const;
  wood('bosco-ovest', [-6.5, LAND, -8.6], [west], WEST_WOOD, 0.42);
  wood('bosco-est', [6, LAND, -11.4], [mound, knoll], EAST_WOOD, 0.46);
  const trees: Tree[] = ([[-4.25, -7.5, 1.4], [-3.45, -7.75, 1.25], [-2.7, -7.95, 1.3]] as const).map(([x, z, size], i) => {
    const foot: Vec3 = [x, west.heightAt(x, z) - 0.02, z];
    const piece = kit.piece(`abete-${i + 1}`, { at: foot, entrance: 'grow', delay: 0.5 + i * 0.06, thin: true, loose: 0.8, tap: 'Fai cadere un abete' });
    addFir(piece, [0, 0, 0], size, i * 0.03);
    return { piece, angle: 0, speed: 0, down: -1, isFalling: false, hasPushed: false };
  });

  // ---------------------------------------------------------------- dadi come massi
  const dice: Die[] = [];
  interface DieOptions {
    at: Vec3;
    yaw: number;
    /** La faccia che si vede in cima all'arrivo. */
    value: number;
    delay: number;
    apart: Vec3;
    corners: THREE.Vector3[];
  }
  const addDie = (name: string, { at, yaw, value, delay, apart, corners }: DieOptions, build: (body: SetPiece) => Map<number, THREE.Vector3>): void => {
    const piece = kit.piece(name, { at, entrance: 'drop', delay, loose: 1.4, tap: 'Tira il dado', apart });
    const body = piece.moving(`${name}-corpo`);
    const up = new Map([...build(body)].map(([v, normal]) => [v, new THREE.Quaternion().setFromUnitVectors(normal, UP)] as const));
    const to = new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(up.get(value)!);
    const still = { axis: new THREE.Vector3(1, 0, 0), turn: new Spring(TUMBLE), total: 0, height: 0, speed: 0, side: 0, isLoud: false };
    dice.push({ piece, body: body.group, corners, up, value, yaw, from: to.clone(), to, ...still });
  };
  const cube = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => new THREE.Vector3(x, y, z).multiplyScalar(SIDE / 2 - 0.015))));
  addDie('d6', { at: [4.2, LAND, -6.75], yaw: 0.62, value: 4, delay: 0.36, apart: [0.7, 0, 0], corners: cube }, (body) => {
    body.add(box(SIDE, SIDE, SIDE, 0.13), 'cream');
    return addPips(body);
  });
  const octa = new THREE.OctahedronGeometry(0.9);
  addDie('d8', { at: [2.3, knoll.heightAt(2.3, -13.2) - 0.03, -13.2], yaw: 0.35, value: 5, delay: 0.42, apart: [0, 0.4, 0], corners: cornersOf(octa) }, (body) => {
    const faces = facesOf(octa);
    body.add(octa, 'secondary');
    return addNumbers(body, faces, 0.48);
  });
  const dodeca = new THREE.DodecahedronGeometry(0.76);
  addDie('d12', { at: [-5.05, west.heightAt(-5.05, -8.9) - 0.03, -8.9], yaw: 0.3, value: 12, delay: 0.5, apart: [-0.6, 0, 0], corners: cornersOf(dodeca) }, (body) => {
    const faces = facesOf(dodeca);
    body.add(dodeca, 'tint1');
    return addNumbers(body, faces, 0.42);
  });

  // ---------------------------------------------------------------- castello di cartone
  const ground = mound.heightAt(CASTLE.x, CASTLE.z) + 0.02;
  const castle = kit.piece('castello', {
    at: [CASTLE.x, ground, CASTLE.z],
    rot: [0, CASTLE.turn, 0],
    entrance: 'fold',
    delay: 0.34,
    loose: 0.7,
    tap: 'Alza il ponte',
    apart: [0.7, 0, -0.4],
  });
  castle.group.scale.setScalar(CASTLE.size);
  buildCastle(castle, () => kit.nextSeed());
  const windows = castle.moving('finestre');
  for (const [x, y, z, w, h] of [
    [0.02, 1.36, 0.37, 0.16, 0.26], [0.42, 1.36, 0.37, 0.16, 0.26], [0.92, 2, -0.2, 0.13, 0.26],
    [-0.88, 1.5, -0.35, 0.12, 0.22], [-1.5, 0.95, 1.53, 0.11, 0.24], [1.5, 0.95, 1.53, 0.11, 0.24],
  ] as const) {
    windows.add(box(w, h, 0.05, 0), 'secondary', { at: [x, y, z], glow: 1 });
  }
  const drawbridge = castle.moving('ponte', [0, 0.03, CASTLE.hinge]);
  for (let i = 0; i < 6; i++) {
    drawbridge.add(box(0.62, 0.05, CASTLE.plank / 6 - 0.02, 0), 'tint3', { at: [0, 0, ((i + 0.5) * CASTLE.plank) / 6], tone: i % 2 ? 0.12 : 0.02 });
  }
  for (const side of [-1, 1]) drawbridge.add(box(0.05, 0.08, CASTLE.plank, 0), 'tint3', { at: [side * 0.3, 0.02, CASTLE.plank / 2], tone: -0.25 });
  const chains = castle.moving('catene', [0, 0.96, CASTLE.hinge - 0.02]);
  for (const side of [-1, 1]) chains.add(box(0.022, 0.022, 1, 0), 'gunmetal', { at: [side * 0.33, 0, 0.5] });

  // ---------------------------------------------------------------- schermo del master
  const wall = kit.piece('schermo', { at: [0, 0, -31], entrance: 'rise', delay: 0, loose: 0.1 });
  // Abbastanza indietro perché le ante, piegate in avanti, non taglino l'ultima cresta.
  wall.group.scale.setScalar(1.07);
  const HINGE = 9.2;
  /** Un monte stampato: versante in luce, versante in ombra con la cresta spezzata, neve in cima. */
  interface Peak {
    x: number;
    y: number;
    /** Mezza larghezza alla base, e quota della base. */
    w: number;
    foot: number;
    z: number;
    outline: number;
    slot?: SlotName;
    light: number;
    dark: number;
    /** Quanto scende la neve. */
    snow?: number;
    from?: number;
    to?: number;
  }
  const printPeak = (target: SetPiece, { x, y, w, foot, z, outline, slot = 'accent', light, dark, snow = 1, from = -99, to = 99 }: Peak): void => {
    const h = y - foot;
    const p = (dx: number, down: number): Point => [x + dx * w, y - down * h];
    const face = (points: readonly Point[], fill: SlotName, tone: number, front = 0): void => {
      target.add(flat(clipped(points, from, to)), fill, { at: [0, 0, z + front], outline, tone });
    };
    const spine = [p(0.08, 0.17), p(0.01, 0.31), p(0.15, 0.55), p(0.07, 1)];
    face([p(-1, 1), p(-0.54, 0.5), p(-0.43, 0.45), p(0, 0), ...spine], slot, light);
    face([p(0, 0), p(0.41, 0.44), p(0.54, 0.52), p(1, 1), ...[...spine].reverse()], 'tint2', dark);
    const cap = (points: readonly Point[]): Point[] => points.map(([dx, down]) => p(dx * snow, down * snow));
    face(cap([[0, 0], [-0.29, 0.303], [-0.2, 0.27], [-0.13, 0.36], [-0.05, 0.25], [0.05, 0.3], [0.08, 0.17]]), 'chalk', 0, 0.01);
    face(cap([[0, 0], [0.08, 0.17], [0.05, 0.3], [0.14, 0.23], [0.2, 0.33], [0.27, 0.29]]), 'tint1', -0.18, 0.01);
  };
  const treeline = (from: number, to: number, y: number, seed: number): Point[] => {
    const pick = random(seed);
    const points: Point[] = [[to, -3], [from, -3]];
    for (let x = from; x < to; ) {
      const w = pick(0.5, 0.85);
      const h = pick(0.5, 1.7);
      const half = y + h * 0.5;
      const at = (share: number): number => Math.min(to, x + w * share);
      points.push([x, y], [at(0.3), half], [at(0.24), half], [at(0.5), y + h], [at(0.76), half], [at(0.7), half]);
      x += w;
    }
    points.push([to, y]);
    return points;
  };
  const panel = (target: SetPiece, from: number, to: number, seed: number, tone: number): void => {
    const pick = random(seed);
    const outline = 760 + seed * 4;
    const STEEP = 1.36;
    const count = Math.round((to - from) / 3.05);
    const tops = Array.from({ length: count }, (_, i): Point => [from + ((to - from) * (i + 0.5)) / count + pick(-0.3, 0.3), pick(10.1, 11.7)]);
    // Il profilo della catena è quello dei monti che ci sono stampati sopra: le valli stanno dove due versanti si incontrano.
    const crest: Point[] = [[from, tops[0]![1] - (tops[0]![0] - from) * STEEP]];
    tops.forEach(([x, y], i) => {
      const next = tops[i + 1] ?? [to + (to - x), y];
      const valley = (x + next[0]) / 2 + (y - next[1]) / (2 * STEEP);
      crest.push([x, y], [valley, y - (valley - x) * STEEP]);
    });
    addCutout(target, [[from, -3], [to, -3], ...[...crest].reverse()], 'tint2', { rim: 0.1, thick: 0.2, tone, outline });
    tops.forEach(([x, y], i) => {
      const z = 0.125 + ((i * 3) % 7) * 0.02;
      printPeak(target, { x, y, w: (y - 1) / STEEP, foot: 1, z, outline, light: tone - 0.46, dark: tone - 0.16, snow: 0.5, from, to });
    });
    // Seconda catena, più bassa: è quella che si vede tra le lettere del titolo.
    const low = Math.round((to - from) / 4.1);
    for (let i = 0; i < low; i++) {
      const x = from + ((i + 0.5) / low) * (to - from) + pick(-0.3, 0.3);
      const z = 0.32 + ((i * 3) % 5) * 0.02;
      printPeak(target, { x, y: pick(5.6, 7.6), w: pick(3.6, 4.4), foot: -0.4, z, outline: outline + 1, light: tone - 0.12, dark: tone - 0.08, from, to });
    }
    target.add(flat(treeline(from, to, 1.1, seed + 5), 0.46), 'tint2', { outline: outline + 3, tone: tone - 0.1 });
    // Le pieghe: nastro di tela e taglio chiaro.
    for (const x of [from + 0.07, to - 0.07]) target.add(box(0.14, 13, 0.04, 0), 'cream', { at: [x, 2.6, 0.48], outline: outline + 3, tone: -0.12 });
  };
  panel(wall, -HINGE, HINGE, 21, 0);
  // I monti che riempiono le finestre accanto alla lanterna.
  for (const [x, y, w, light] of [[5.1, 4.3, 3.7, -0.08], [-3.3, 4.9, 3.9, -0.08], [-7.6, 3.5, 3, -0.14]] as const) {
    printPeak(wall, { x, y, w, foot: -0.6, z: 0.42, outline: 905, light, dark: light + 0.08, from: -HINGE });
  }
  // La strada sale anche sullo schermo, fino alla croce rossa delle mappe del tesoro.
  const bends: readonly Point[] = [[4.75, 1.5], [5.5, 1.75], [5.75, 2.1], [5.1, 2.35], [4.25, 2.4], [3.72, 2.75], [4.1, 3.15]];
  const climb = new THREE.CatmullRomCurve3(bends.map(([x, y]) => new THREE.Vector3(x, y, 0.5)));
  for (let i = 0; i < 9; i++) {
    const at = climb.getPointAt((i + 0.5) / 9.6);
    const way = climb.getTangentAt((i + 0.5) / 9.6);
    wall.add(new THREE.PlaneGeometry(0.3, 0.12), 'cream', { at: at.toArray(), rot: [0, 0, Math.atan2(way.y, way.x)], outline: 905, tone: 0.3 });
  }
  for (const turn of [0.7, -0.75]) wall.add(new THREE.PlaneGeometry(0.62, 0.16), 'signal', { at: [4.32, 3.42, 0.51], rot: [0, 0, turn], outline: 905 });
  const FOLD = 0.34;
  const wings = [-1, 1].map((side) => {
    const wing = wall.moving(side < 0 ? 'anta-sinistra' : 'anta-destra', [side * HINGE, 0, 0], [0, -side * FOLD, 0]);
    if (side < 0) panel(wing, -15, 0, 22, -0.14);
    else panel(wing, 0, 15, 23, 0.02);
    return wing;
  });

  // ---------------------------------------------------------------- nuvole, sole e luna appesi a un filo
  const cloudShape = (seed: number, size: number): Point[] => {
    const pick = random(seed);
    const puffs = Array.from({ length: 5 }, (_, i) => ({ x: (i - 2) * 0.52 + pick(-0.08, 0.08), r: [0.34, 0.5, 0.62, 0.48, 0.32][i]! * pick(0.92, 1.12) }));
    const points: Point[] = [];
    const left = Math.min(...puffs.map((p) => p.x - p.r));
    const right = Math.max(...puffs.map((p) => p.x + p.r));
    for (let i = 0; i <= 46; i++) {
      const x = left + ((right - left) * i) / 46;
      points.push([x, puffs.reduce((best, p) => Math.max(best, Math.abs(x - p.x) < p.r ? Math.sqrt(p.r ** 2 - (x - p.x) ** 2) : best), 0)]);
    }
    points.push([right - 0.05, -0.09], [right - 0.16, -0.14], [left + 0.16, -0.14], [left + 0.05, -0.09]);
    return points.map(([x, y]) => [x * size, y * size] as const);
  };
  const clouds = ([[-6.2, 6.6, -15.5, 1.05, 0.16], [4.6, 7.25, -17.2, 1.2, 0.12], [13.4, 6.7, -15.2, 1, 0.18]] as const).map(([x, y, z, size, speed], i) => {
    const piece = kit.piece(`nuvola-${i + 1}`, { at: [0, y, z], entrance: 'drop', delay: 0.3 + i * 0.07, loose: 0.6, tap: 'Dondola la nuvola' });
    const points = cloudShape(31 + i, size);
    for (const side of [-0.65, 0.65]) piece.add(box(0.03, 14, 0.03, 0), 'rubber', { at: [side, 7.2, -0.02] });
    addCutout(piece, points.map(([px, py]) => [px + 0.24, py + 0.16]), 'tint1', { at: [0, 0, -0.12], rim: 0.05, tone: 0.1 });
    addCutout(piece, points, 'chalk', { rim: 0.055, rimSlot: 'cream', rimTone: -0.2 });
    return { piece, x: x as number, speed, size, boost: 0, sway: new Spring({ stiffness: 9, damping: 1.1 }) };
  });
  const SKY_MARK: Vec3 = [-1.95, 7.75, -19];
  const sun = kit.piece('sole', { at: SKY_MARK, entrance: 'drop', delay: 0.38, loose: 0.6 });
  sun.add(box(0.035, 12, 0.03, 0), 'rubber', { at: [0, 6, -0.08] });
  /** Un disco, o una stella se i vertici dispari stanno più vicini al centro. */
  const round = (count: number, radius: number, inner = radius): Point[] =>
    Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2;
      const r = i % 2 ? inner : radius;
      return [Math.sin(a) * r, Math.cos(a) * r];
    });
  addCutout(sun, round(26, 1, 0.66), 'secondary', { rim: 0.05, glow: 0.4 });
  addCutout(sun, round(28, 0.5), 'secondary', { at: [0, 0, 0.09], rim: 0.04, tone: 0.35, glow: 0.3 });
  const moon = kit.piece('luna', { at: SKY_MARK, entrance: 'none', loose: 0.6 });
  moon.add(box(0.035, 12, 0.03, 0), 'rubber', { at: [0.1, 6.6, -0.05] });
  const crescent: Point[] = [];
  for (let i = 0; i <= 26; i++) crescent.push([Math.cos(0.75 + (i / 26) * (Math.PI * 2 - 1.5)) * 0.86, Math.sin(0.75 + (i / 26) * (Math.PI * 2 - 1.5)) * 0.86]);
  for (let i = 1; i < 18; i++) crescent.push([0.47 + Math.cos(-1.93 - (i / 18) * (Math.PI * 2 - 3.86)) * 0.63, Math.sin(-1.93 - (i / 18) * (Math.PI * 2 - 3.86)) * 0.63]);
  addCutout(moon, crescent, 'cream', { rim: 0.05, rimSlot: 'secondary', glow: 0.7 });

  // Uno stormo di gabbiani ritagliati attraversa il cielo a freccia: la sagoma è quella che si disegna da bambini.
  const BIRDS = 5;
  const rank = instanceIndex.add(1).div(2);
  const arm = float(instanceIndex.mod(2)).mul(2).sub(1).mul(float(rank));
  const reachOut = positionGeometry.x.abs().mul(2).toVar();
  const beatUp = sin(kit.time.mul(4.6).add(float(rank).mul(1.3)));
  const spine = sin(reachOut.mul(2.3)).mul(beatUp.mul(0.09).add(0.15)).add(reachOut.mul(beatUp).mul(0.13));
  const chord = float(1).sub(reachOut).clamp(0, 1).pow(0.6).mul(0.075).add(0.012).add(smoothstep(0.24, 0, reachOut).mul(0.05));
  const glide = fract(kit.time.mul(0.011).add(0.47)).mul(38).sub(19);
  const plumage = mix(kit.tone('tint1', -0.12), kit.tone('chalk'), smoothstep(0.3, 0.36, uv().y)).mul(float(1).sub(night.mul(0.62)));
  const flock = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1, 16, 1), kit.custom(plumage as unknown as Vec3Node, {
    thin: true,
    airy: false,
    position: vec3(
      glide.sub(float(rank).mul(0.95)).add(positionGeometry.x.mul(0.95)),
      positionGeometry.y.mul(2).mul(chord).add(spine).add(6.5).add(arm.mul(0.17)).add(sin(kit.time.mul(0.8).add(float(rank))).mul(0.07)),
      arm.mul(0.4).sub(14.4),
    ) as unknown as Vec3Node,
  }), BIRDS);
  flock.frustumCulled = false;
  const fixed = new THREE.Matrix4();
  for (let i = 0; i < BIRDS; i++) flock.setMatrixAt(i, fixed);
  kit.root.add(flock);

  // ---------------------------------------------------------------- strada, ponte, pedine
  const road = spline(ROAD);
  const roadLong = road.getLength();
  let middle = 0;
  for (let i = 0; i <= 400; i++) if (Math.abs(road.getPointAt(i / 400, spot).x - BRIDGE.x) < Math.abs(road.getPointAt(middle, heading).x - BRIDGE.x)) middle = i / 400;
  middle *= roadLong;
  /** Prospettiva forzata da teatrino: verso il castello caselle e pedine rimpiccioliscono. */
  const sizeAt = (s: number): number => 1.12 - 0.54 * clamp((s - middle - 3) / (roadLong - middle - 3), 0, 1);
  const deck = (x: number): number => Math.max(0, 1 - ((x - BRIDGE.x) / BRIDGE.half) ** 2) * BRIDGE.high;
  const seats: number[] = [];
  for (let s = middle; s > 0; s -= sizeAt(s) * 1.08) seats.unshift(s);
  const onBridge = seats.length - 1;
  for (let s = middle + sizeAt(middle) * 1.08; s < roadLong - 0.25; s += sizeAt(s) * 1.08) seats.push(s);
  const stops: Stop[] = seats.map((s) => {
    road.getPointAt(s / roadLong, spot);
    road.getTangentAt(s / roadLong, heading);
    return { x: spot.x, y: LAND + 0.03 + deck(spot.x), z: spot.z, turn: Math.atan2(heading.x, heading.z), size: sizeAt(s) };
  });
  const slope = 0.3;
  const inward = CASTLE.turn + Math.PI;
  stops.push({ x: LANDING[0], y: LAND + 0.04, z: LANDING[1], turn: inward, size: 0.58 });
  const beforeGate = stops.length - 1;
  const [px, pz] = castleAxis(CASTLE.hinge + CASTLE.plank * 0.5);
  stops.push({ x: px, y: ground + (0.06 - Math.sin(slope) * CASTLE.plank * 0.5) * CASTLE.size, z: pz, turn: inward, size: 0.56 });
  const [gx, gz] = castleAxis(0.9);
  stops.push({ x: gx, y: ground, z: gz, turn: inward, size: 0.5 });

  const lane = kit.piece('strada', { at: [0, 0, 0], entrance: 'rise', delay: 0.3, loose: 0.4, thin: true });
  stops.forEach(({ x, y, z, turn, size }, i) => {
    if (i > beforeGate || Math.abs(x - BRIDGE.x) < BRIDGE.half * 0.9) return;
    lane.add(box(0.5 * size, 0.035, 0.62 * size, 0), 'cream', { at: [x, y - 0.012, z], rot: [0, turn, 0], tone: -0.04 });
  });
  // Ombre dipinte sotto le cose pesanti: senza, sembrano galleggiare.
  for (const [x, z, w, d] of [[4.42, -6.85, 1.05, 0.62], [BRIDGE.x + 0.3, BRIDGE.z, 1.35, 0.55]] as const) {
    lane.add(new THREE.CircleGeometry(1, 26).rotateX(-Math.PI / 2), 'accent', { at: [x, LAND + 0.012, z], scale: [w, 1, d], tone: -0.5, outline: LAND_SEED });
  }
  // Onde da teatrino: file di carta dentellata che il vento fa scorrere avanti e indietro.
  const wave = (long: number, high: number): Point[] => {
    const points: Point[] = [[long, -0.05], [-long, -0.05]];
    for (let i = 0; i <= 50; i++) {
      const u = i / 50;
      points.push([(u * 2 - 1) * long, high * (0.2 + (1 - Math.abs(Math.cos(u * Math.PI * 5)) ** 2.2) * 0.8) * Math.sin(u * Math.PI) ** 0.4]);
    }
    return points;
  };
  for (const [x, z, long, high, tone] of [
    [-3.3, -3.98, 0.66, 0.12, -0.3], [-3.5, -3.4, 0.74, 0.13, -0.5], [-2.95, -5.5, 0.6, 0.12, -0.3], [6.1, -8.05, 0.42, 0.09, -0.3], [-6.4, -2.35, 1.1, 0.12, -0.45],
  ] as const) {
    addCutout(lane, wave(long, high), 'glass', { at: [x, LAND + 0.03, z], rim: 0.02, rimSlot: 'chalk', thick: 0.02, tone, sway: 0.16 });
  }
  // Davanti a tutto, dove arriva solo la camera del telefono, il vassoio dei dadi: panno verde e bordo di cuoio.
  const [trayX, trayZ] = [0.2, 6.2];
  lane.add(new THREE.CircleGeometry(3.6, 48).rotateX(-Math.PI / 2), 'accent', { at: [trayX, TABLE + 0.03, trayZ], tone: -0.46, outline: 62 });
  lane.add(torus(3.68, 0.13, Math.PI * 2, 72), 'tint3', { at: [trayX, TABLE + 0.09, trayZ], rot: [Math.PI / 2, 0, 0], tone: -0.15, outline: 63 });
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2;
    lane.add(box(0.11, 0.014, 0.022, 0), 'cream', { at: [trayX + Math.sin(a) * 3.68, TABLE + 0.22, trayZ + Math.cos(a) * 3.68], rot: [0, a, 0], outline: 63 });
  }
  // Ciuffi d'erba ritagliati, lontani da strada e fiume.
  const isFree = (x: number, z: number): boolean => {
    for (let i = 0; i <= 60; i++) {
      road.getPointAt(i / 60, spot);
      if (Math.hypot(spot.x - x, spot.z - z) < 0.62) return false;
      river.getPointAt(i / 60, spot);
      if (Math.hypot(spot.x - x, spot.z - z) < 1.05) return false;
    }
    return west.heightAt(x, z) === LAND && mound.heightAt(x, z) === LAND && knoll.heightAt(x, z) === LAND && Math.hypot(x - 4.2, z + 6.75) > 1.1;
  };
  const tuft: readonly Point[] = [
    [0.07, 0], [0.17, 0.12], [0.07, 0.06], [0.1, 0.2], [0.025, 0.08], [-0.01, 0.25], [-0.04, 0.08], [-0.11, 0.17], [-0.075, 0.05], [-0.16, 0.09], [-0.07, 0],
  ];
  for (let i = 0, tries = 0; i < 34 && tries < 900; tries++) {
    const z = rnd(-11.5, -3);
    const x = rnd(-0.42, 0.42) * (7.1 - z) * 1.22;
    if (!isFree(x, z)) continue;
    const place: SetPlacement = { at: [x, LAND, z], rot: [0, rnd(-0.4, 0.4), 0], scale: rnd(0.75, 1.2), tone: rnd(-0.1, 0.16), outline: 610 + (i % 5) };
    lane.add(flat(tuft), 'tint2', { ...place, sway: (_x, y) => (y - LAND) * 0.16 });
    i++;
  }

  const span = kit.piece('ponte-di-carta', { at: [BRIDGE.x, LAND, BRIDGE.z], entrance: 'fold', delay: 0.3, loose: 0.8, apart: [-0.7, 0, 0] });
  const S = BRIDGE.half + 0.06;
  const arch: Point[] = [[-S, -0.04], [-0.78, -0.04]];
  for (let i = 0; i <= 16; i++) arch.push([Math.cos(Math.PI * (1 - i / 16)) * 0.76, Math.sin(Math.PI * (1 - i / 16)) * 0.48]);
  arch.push([0.78, -0.04], [S, -0.04]);
  for (let i = 0; i <= 20; i++) arch.push([S * (1 - i / 10), Math.max(0, 1 - (1 - i / 10) ** 2) * BRIDGE.high + 0.16]);
  for (const z of [0.42, -0.42]) {
    const outline = kit.nextSeed();
    addCutout(span, arch, 'cream', { at: [0, 0, z], tone: -0.26, rim: 0.035, thick: 0.05, outline });
    // I conci stampati attorno all'arco, e qualche mattone sulle spalle.
    const front = z + 0.042;
    const arc = (r: number): number[] =>
      Array.from({ length: 25 }, (_, i) => [-Math.cos((i / 24) * Math.PI) * (0.76 + r), Math.sin((i / 24) * Math.PI) * (0.48 + r), front]).flat();
    span.add(strip(arc(0.13), arc(0.146), { flip: true }), 'tint3', { outline, tone: -0.05 });
    for (let i = 1; i < 11; i++) {
      const a = (i / 11) * Math.PI;
      const joint: SetPlacement = { at: [Math.cos(a) * 0.835, Math.sin(a) * 0.555, front], rot: [0, 0, a - Math.PI / 2], outline, tone: -0.05 };
      span.add(new THREE.PlaneGeometry(0.014, 0.11), 'tint3', joint);
    }
    for (const [x, y] of [[-0.98, 0.2], [-0.86, 0.35], [-0.66, 0.5], [0.98, 0.22], [0.84, 0.38], [0.6, 0.55], [-0.2, 0.69], [0.16, 0.68]] as const) {
      span.add(new THREE.PlaneGeometry(0.1, 0.022), 'tint3', { at: [x, y, front], outline, tone: 0.2 });
    }
  }
  for (let i = 0; i < 9; i++) {
    const x = ((i + 0.5) / 9 - 0.5) * 2 * BRIDGE.half;
    const steep = Math.atan((-2 * x * BRIDGE.high) / BRIDGE.half ** 2);
    span.add(box(0.245, 0.04, 0.84, 0), 'tint3', { at: [x, deck(x + BRIDGE.x), 0], rot: [0, 0, steep], tone: i % 2 ? 0.05 : -0.08 });
  }

  const heroes: Hero[] = (['guerriera', 'mago', 'chierica', 'ladro'] as const).map((name, i) => {
    const piece = kit.piece(name, { entrance: 'drop', delay: 0.55 + i * 0.07, loose: 1.3, tap: 'Fai un passo' });
    buildHero(piece, name);
    const cell = [onBridge, onBridge + 6, onBridge - 2, beforeGate - 1][i]!;
    const springs = { tilt: new Spring({ stiffness: 170, damping: 9 }), squash: new Spring({ stiffness: 320, damping: 14 }) };
    return { piece, cell, from: cell, hop: 1, flip: 0, ...springs, taps: 0, lastTap: -9 };
  });

  // ---------------------------------------------------------------- barchetta di carta
  const boat = kit.piece('barchetta', { entrance: 'drop', delay: 0.7, loose: 0.6, thin: true });
  const hull = new THREE.BufferGeometry();
  const [bow, stern, keelA, keelB, port, board] = [[0.6, 0.3, 0], [-0.6, 0.3, 0], [0.3, 0, 0], [-0.3, 0, 0], [0, 0.22, 0.24], [0, 0.22, -0.24]] as const;
  const sides = [stern, keelB, port, keelB, keelA, port, keelA, bow, port, keelB, stern, board, keelA, keelB, board, bow, keelA, board];
  hull.setAttribute('position', new THREE.Float32BufferAttribute(sides.flat(), 3));
  hull.computeVertexNormals();
  const boatSeed = kit.nextSeed();
  boat.add(hull, 'cream', { outline: boatSeed, tone: -0.05 });
  boat.add(extrude([[-0.26, 0.16], [0.26, 0.16], [0, 0.56]], 0.03, 0), 'signal', { outline: boatSeed + 900 });

  /** La rotta, calcolata una volta sola: x, z e prua. */
  const COURSE = 260;
  const course = Array.from({ length: COURSE + 1 }, (_, i): Vec3 => {
    river.getPointAt(i / COURSE, spot);
    river.getTangentAt(i / COURSE, heading);
    return [spot.x, spot.z, Math.atan2(-heading.z, heading.x)];
  });

  // ---------------------------------------------------------------- matite come tronchi
  const pencil = (name: string, tip: Vec3, turn: number, slot: SlotName, entrance: 'left' | 'right', delay: number): void => {
    const piece = kit.piece(name, { at: tip, rot: [0, turn, 0], entrance, delay, loose: 1, apart: [entrance === 'left' ? -0.8 : 0.8, 0, 0] });
    buildPencil(piece, slot);
  };
  pencil('matita-sinistra', [-1.86, TABLE + 0.22, -0.62], 0.13, 'secondary', 'left', 0.2);
  pencil('matita-destra', [1.85, TABLE + 0.22, 0.7], Math.PI - 0.14, 'tint2', 'right', 0.26);

  // ---------------------------------------------------------------- drago di cartone, per chi insiste col ponte
  const dragon = kit.piece('drago', { at: [CASTLE.x, 0, CASTLE.z], entrance: 'none', loose: 0 });
  const wingFlap = buildDragon(dragon, addCutout);
  dragon.group.visible = false;

  // ---------------------------------------------------------------- luce della lanterna e lucciole
  const reach = uv().sub(0.5).length().mul(2).add(kit.grain(uv().mul(0.6) as unknown as Vec2Node).r.sub(0.5).mul(0.1));
  const halo = floor(float(1).sub(reach).clamp(0, 0.999).mul(5)).div(5).mul(night).mul(0.16);
  const light = kit.veil(kit.tone('secondary'), halo as unknown as FloatNode, { additive: true });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(11, 11), light);
  glow.position.set(0, 1.6, -5);
  kit.root.add(glow);

  const FIREFLIES = 54;
  const swarm = new THREE.InstancedMesh(new THREE.CircleGeometry(0.03, 6), undefined, FIREFLIES);
  const id = instanceIndex;
  const wander = kit.time.mul(hash(id.add(4)).mul(0.25).add(0.12)).add(hash(id).mul(40));
  const pulse = sin(kit.time.mul(hash(id.add(6)).mul(1.1).add(0.6)).add(hash(id.add(2)).mul(6.28))).mul(0.5).add(0.5);
  const size = hash(id.add(8)).mul(0.9).add(0.7).mul(mix(0.55, 1.25, night));
  swarm.material = kit.veil(mix(kit.tone('chalk'), kit.tone('secondary', 0.35), night) as unknown as Vec3Node, pulse.mul(mix(0.5, 1, night)) as unknown as FloatNode, {
    position: vec3(
      positionLocal.x.mul(size).add(hash(id.add(1)).sub(0.5).mul(19)).add(sin(wander.mul(1.7)).mul(0.7)),
      positionLocal.y.mul(size).add(hash(id.add(3)).mul(3.4)).add(TABLE + 0.2).add(sin(wander.mul(2.3)).mul(0.35)),
      hash(id.add(5)).mul(-8).sub(5).add(sin(wander).mul(0.6)),
    ) as unknown as Vec3Node,
  });
  swarm.frustumCulled = false;
  for (let i = 0; i < FIREFLIES; i++) swarm.setMatrixAt(i, fixed);
  kit.root.add(swarm);

  // ---------------------------------------------------------------- stato
  const dusk = new Spring({ stiffness: 30, damping: 10 });
  const unfold = new Spring({ stiffness: 60, damping: 11 }, 1);
  const gate = new Spring({ stiffness: 70, damping: 9.5 });
  const lamp = { at: [0.2, TABLE, -0.6] as [number, number, number], radius: 6, slot: 'secondary' as const };
  const lantern = rig.root.getObjectByName('appesa');
  const d20 = rig.root.getObjectByName('dado');
  const amber = new THREE.Vector3();
  const dark = new THREE.Vector3();
  const white = new THREE.Vector3(1, 1, 1);
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  let isRolling = false;
  let lastRoll = d20?.userData.value as number | undefined;
  let gateHold = 0;
  let gateTaps = 0;
  let lastGateTap = -9;
  let flight = -1;
  let boatAt = 0.55;
  let beat = 1.2;
  let clock = 0;
  let lead = 0;

  const poseDie = (die: Die): void => {
    const share = die.total === 0 ? 1 : clamp(die.turn.value / die.total, 0, 1);
    die.body.quaternion.slerpQuaternions(die.from, die.to, share).premultiply(q.setFromAxisAngle(die.axis, die.turn.value));
    let low = 0;
    for (const corner of die.corners) low = Math.min(low, p.copy(corner).applyQuaternion(die.body.quaternion).y);
    die.body.position.set(Math.sin(share * Math.PI) * die.side, die.height - low, 0);
  };
  const roll = (die: Die, force = 1): void => {
    const values = [...die.up.keys()].filter((v) => v !== die.value);
    die.value = values[Math.floor(Math.random() * values.length)]!;
    die.from.copy(die.body.quaternion);
    die.to.setFromAxisAngle(UP, die.yaw + (Math.random() - 0.5) * 0.7).multiply(die.up.get(die.value)!);
    const way = Math.random() < 0.5 ? -1 : 1;
    die.axis.set(0.25, 0, -way).normalize();
    die.total = Math.PI * 2 * (force > 0.8 ? 2 : 1);
    die.side = way * 0.5 * force;
    die.turn.snap(reducedMotion ? die.total : 0);
    die.turn.target = die.total;
    die.speed = reducedMotion ? 0 : 4.4 * force;
    if (reducedMotion) poseDie(die);
  };
  for (const die of dice) poseDie(die);

  const poseGate = (): void => {
    const angle = slope - gate.value * 1.8;
    drawbridge.group.rotation.x = angle;
    const dy = 0.03 - Math.sin(angle) * CASTLE.plank * 0.92 - 0.96;
    const dz = Math.cos(angle) * CASTLE.plank * 0.92 + 0.02;
    chains.group.rotation.x = Math.atan2(-dy, dz);
    chains.group.scale.z = Math.hypot(dy, dz);
  };
  poseGate();

  const placeHero = (hero: Hero, look: number, beatUp: number): void => {
    const a = stops[hero.from]!;
    const b = stops[hero.cell]!;
    const t = hero.hop;
    const { group } = hero.piece;
    const size = a.size + (b.size - a.size) * t;
    const yaw = a.turn * 0.5 + (b.turn - a.turn) * 0.5 * t + look;
    // La capriola gira attorno alla vita, non attorno alla base: la testa non passa mai sotto il terreno.
    const spin = hero.flip * t * Math.PI * 2;
    const waist = 0.46 * size;
    group.position.set(
      a.x + (b.x - a.x) * t - Math.sin(spin) * waist * Math.cos(yaw),
      a.y + (b.y - a.y) * t + Math.sin(t * Math.PI) * 0.46 * size * (1 + hero.flip * 0.5) + (1 - Math.cos(spin)) * waist,
      a.z + (b.z - a.z) * t + Math.sin(spin) * waist * Math.sin(yaw),
    );
    const stretch = clamp(hero.squash.value, -0.25, 0.25) - beatUp;
    group.scale.set(size * (1 - stretch * 0.5), size * (1 + stretch), size * (1 - stretch * 0.5));
    group.rotation.set(0, yaw, hero.tilt.value * 0.3 - spin);
  };
  for (const hero of heroes) placeHero(hero, 0, 0);

  const heroAt = (cell: number): Hero | undefined => heroes.find((hero) => hero.cell === cell);
  const isGateOpen = (): boolean => gate.value < 0.15 && gate.target < 0.5;
  /** Una casella avanti; se è occupata, chi ci sta viene spinto. */
  const advance = (hero: Hero): boolean => {
    if (hero.hop < 1) return false;
    const next = hero.cell + 1;
    if (next >= stops.length || (hero.cell === beforeGate && !isGateOpen())) return false;
    const other = heroAt(next);
    if (other && !advance(other)) return false;
    hero.from = hero.cell;
    hero.cell = next;
    hero.hop = reducedMotion ? 1 : 0;
    return true;
  };
  /** Da sola la fila si muove con calma: chi è sul ponticello aspetta che arrivi il compagno dietro. */
  const march = (): void => {
    for (let i = 0; i < heroes.length; i++) {
      const hero = heroes[(lead + i) % heroes.length]!;
      if (hero.cell === onBridge && !heroAt(onBridge - 1)) continue;
      if (heroAt(hero.cell + 1)) continue;
      if (!advance(hero)) continue;
      lead = (lead + i + 1) % heroes.length;
      return;
    }
  };

  const fell = (tree: Tree, push: number): void => {
    if (tree.down >= 0 || tree.isFalling) return;
    tree.isFalling = true;
    tree.hasPushed = false;
    tree.speed = push;
  };
  const GROUNDED = 1.38;
  const stepTree = (tree: Tree, index: number, dt: number): void => {
    if (tree.isFalling) {
      tree.speed += 11 * Math.sin(tree.angle + 0.16) * dt;
      tree.angle += tree.speed * dt;
      const next = trees[index + 1];
      if (tree.angle > 0.62 && !tree.hasPushed && next) {
        tree.hasPushed = true;
        fell(next, 1.1);
      }
      if (tree.angle >= GROUNDED) {
        tree.angle = GROUNDED;
        if (tree.speed > 1.2) tree.speed *= -0.3;
        else {
          tree.isFalling = false;
          tree.down = 0;
          tree.speed = 0;
        }
      }
    } else if (tree.down >= 0) {
      tree.down += dt;
      // Si rialzano al contrario: l'ultimo caduto è il primo in piedi.
      if (tree.down > 1.1 + (trees.length - index) * 0.16) {
        tree.down = -1;
        if (reducedMotion) tree.angle = 0;
      }
    } else {
      tree.speed += (-tree.angle * 95 - tree.speed * 8.5) * dt;
      tree.angle += tree.speed * dt;
    }
    tree.piece.group.rotation.z = -tree.angle;
  };

  const release = (): void => {
    if (flight >= 0 || reducedMotion) return;
    flight = 0;
    dragon.group.visible = true;
    emit({ type: 'sfx', id: 'wind_gust', gain: 0.7 });
  };
  const LAP = 4.6;

  return {
    air: { slot: 'accent', tone: 0.3, from: 14, to: 40, max: 0.44 },
    lamp,
    shadow: 1,
    update({ dt, time, onTwos, audio, gaze, pointer, presence }) {
      clock += dt;
      night.value = clamp(dusk.step(dt), 0, 1);
      unfold.step(dt);
      if (gate.target > 0.5 && (gateHold -= dt) <= 0) gate.target = 0;
      gate.step(dt);
      poseGate();
      for (const die of dice) {
        if (die.turn.settled && die.height === 0 && die.speed === 0) continue;
        die.turn.step(dt);
        die.height += die.speed * dt;
        die.speed -= 17 * dt;
        if (die.height <= 0) {
          die.height = 0;
          if (die.isLoud) emit({ type: 'sfx', id: 'wood_block', gain: Math.min(0.5, die.speed * -0.09), rate: 1.4 });
          die.speed = die.speed < -1.6 ? -die.speed * 0.42 : 0;
          if (die.speed === 0) die.isLoud = false;
        }
        poseDie(die);
      }
      for (let i = 0; i < trees.length; i++) stepTree(trees[i]!, i, dt);
      for (const cloud of clouds) {
        cloud.sway.step(dt);
        cloud.boost *= 1 - Math.min(1, dt * 0.8);
        cloud.x += (cloud.speed + cloud.boost) * (reducedMotion ? 0 : dt);
        if (cloud.x > 17) cloud.x -= 34;
      }
      for (const hero of heroes) {
        hero.tilt.step(dt);
        hero.squash.step(dt);
        if (hero.hop < 1) {
          hero.hop = Math.min(1, hero.hop + dt / (0.4 + hero.flip * 0.25));
          if (hero.hop === 1) {
            hero.squash.kick(-2.6);
            hero.flip = 0;
          }
        }
      }
      if (d20) {
        // Il d20 fa tre salti: tocca il prato anche a metà lancio, ma torna esattamente al centro solo quando si ferma.
        const isOut = d20.position.x !== 0;
        const value = d20.userData.value as number;
        // Col movimento ridotto il lancio non si vede: resta il numero cambiato.
        if ((isOut && !isRolling) || (reducedMotion && value !== lastRoll)) for (let i = 0; i < dice.length; i++) roll(dice[i]!, 0.9 + i * 0.16);
        // Uno naturale: il gruppo vacilla.
        if (!isOut && isRolling && value === 1 && !reducedMotion) for (const hero of heroes) hero.tilt.kick(26);
        isRolling = isOut;
        lastRoll = value;
      }
      if (!onTwos) return;

      if (!reducedMotion && (beat -= 1 / 12) <= 0) {
        beat = 1.5;
        march();
        // Chi è entrato nel castello ricomincia la campagna da capo.
        const inside = heroAt(stops.length - 1);
        if (inside && inside.hop === 1 && !heroAt(0)) inside.cell = inside.from = 0;
      }
      const look = gaze.x * 0.45 * presence;
      const bass = audio.live ? audio.bass * 0.08 : 0;
      for (const hero of heroes) placeHero(hero, look, bass);

      // La luce sta sotto la lanterna e ne segue il dondolio, molto più largo sul tavolo che lassù.
      if (lantern) lantern.getWorldPosition(p);
      const calm = reducedMotion ? 0 : 1;
      const lean = presence * calm;
      lamp.at[0] = p.x * 1.6 + Math.sin(time * 0.9) * 0.5 * calm + pointer.x * 0.35 * lean;
      lamp.at[2] = -0.9 + Math.sin(time * 0.67 + 1) * 0.35 * calm - pointer.y * 0.4 * lean;
      lamp.radius = 6.4 + night.value * 9 + Math.sin(time * 2.3) * 0.12 * calm;
      glow.position.set(p.x * 1.7, p.y * 1.7 - 0.55, -5);
      glow.scale.setScalar(0.4 + night.value * 0.3 + Math.sin(time * 1.9) * 0.012 * calm);
      const u = materials.uniforms;
      amber.copy(u.bands.lit[slotIndex('secondary')]!);
      u.lampColor.value.copy(amber).multiplyScalar(1 + night.value * 1.5);
      u.air.value.copy(u.bands.lit[slotIndex('accent')]!).lerp(white, 0.246).lerp(dark.copy(u.bands.lit[slotIndex('body')]!).multiplyScalar(0.3), night.value);
      u.airRange.value.set(14 - night.value * 5.5, 40 - night.value * 17, 0.44 + night.value * 0.46);
      windows.setGlow(night.value);
      moon.setGlow(night.value);
      sun.group.position.y = night.value * 5 + Math.sin(time * 0.7) * 0.06 * calm;
      moon.group.position.y = (1 - night.value) * 5 + Math.sin(time * 0.6) * 0.06 * calm;
      sun.group.rotation.z = Math.sin(time * 0.45) * 0.1 * calm;
      moon.group.rotation.z = Math.sin(time * 0.5) * 0.08 * calm;

      for (let i = 0; i < clouds.length; i++) {
        const { piece, x, sway } = clouds[i]!;
        piece.group.position.x = x + sway.value * 1.6 + gaze.x * 0.25;
        piece.group.rotation.z = sway.value * 0.22 + Math.sin(time * 0.6 + i * 1.7) * 0.03 * calm;
      }
      // Fogli su binari, come nei teatrini: guardando di lato il fondo scorre meno del davanti.
      for (let i = 0; i < ridges.length; i++) ridges[i]!.group.position.x = gaze.x * (0.12 + i * 0.12);
      for (let i = 0; i < 2; i++) wings[i]!.group.rotation.y = (i ? -1 : 1) * (FOLD + (1 - unfold.value) * 1.1 + Math.sin(time * 0.35 + i) * 0.008 * calm);

      boatAt += (reducedMotion ? 0 : 1 / 12) * 0.016;
      if (boatAt > 1) boatAt -= 1;
      const mile = Math.min(Math.floor(boatAt * COURSE), COURSE - 1);
      const here = course[mile]!;
      const there = course[mile + 1]!;
      const between = boatAt * COURSE - mile;
      boat.group.position.set(here[0] + (there[0] - here[0]) * between, LAND + 0.03 + Math.sin(time * 2.2) * 0.02 * calm, here[1] + (there[1] - here[1]) * between);
      boat.group.rotation.set(Math.sin(time * 1.6) * 0.08 * calm, here[2], Math.sin(time * 1.9) * 0.07 * calm);
      boat.group.scale.setScalar(0.62);

      if (flight >= 0) {
        flight += 1 / 12 / LAP;
        if (flight >= 1) {
          flight = -1;
          dragon.group.visible = false;
        } else {
          // Un giro del castello: spunta dal prato davanti al portone, passa dietro le torri e si rituffa dov'era.
          const a = Math.PI * (1.5 - flight * 2);
          const rise = Math.sin(clamp(flight / 0.18, 0, 1) * Math.PI * 0.5) * Math.sin(clamp((1 - flight) / 0.18, 0, 1) * Math.PI * 0.5);
          dragon.group.position.set(Math.cos(a) * 2.9 - 0.5, -3.4 + rise * 4 + Math.sin(time * 5) * 0.08, -Math.sin(a) * 3.1);
          dragon.group.rotation.y = clamp(Math.sin(a) * 4, -1, 1) * Math.PI * 0.5 + Math.PI * 0.5;
          wingFlap.rotation.x = Math.sin(time * 9) * 0.7;
        }
      }
    },
    onEvent(event) {
      if (event.type === 'rim') dusk.target = event.power > 1 ? 1 : 0;
      else if (event.type === 'sfx' && event.id === 'dial_click') march();
      else if (event.type === 'impact' && event.partId === 'd20') {
        // Venti naturale: il gruppo esulta.
        for (const hero of heroes) {
          if (hero.hop < 1 || reducedMotion) continue;
          hero.from = hero.cell;
          hero.hop = 0;
          hero.flip = 1;
        }
      }
    },
    onImpact(_origin, strength) {
      if (reducedMotion) return;
      for (const die of dice) if (die.height === 0 && !isRolling) die.speed = 2.6 * strength;
      for (const [i, hero] of heroes.entries()) hero.tilt.kick((i % 2 ? 9 : -9) * strength);
      for (const tree of trees) if (tree.down < 0 && !tree.isFalling) tree.speed += 5 * strength;
      for (const { sway } of clouds) sway.kick(1.4 * strength);
      gate.kick(1.6 * strength);
    },
    onTap(name) {
      const die = dice.find(({ piece }) => piece.group.name === name);
      if (die) {
        roll(die);
        die.isLoud = !reducedMotion;
        emit({ type: 'sfx', id: 'wood_block', gain: 0.4, rate: 1.1 });
        return;
      }
      const hero = heroes.find(({ piece }) => piece.group.name === name);
      if (hero) {
        hero.taps = clock - hero.lastTap < 1.4 ? hero.taps + 1 : 1;
        hero.lastTap = clock;
        if (hero.taps % 3 === 0 && !reducedMotion) hero.flip = 1;
        if (!advance(hero)) hero.tilt.kick(7);
        emit({ type: 'sfx', id: 'wood_block', gain: 0.4, rate: 0.9 + hero.taps * 0.12 });
        return;
      }
      const tree = trees.findIndex(({ piece }) => piece.group.name === name);
      if (tree >= 0) {
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.6 });
        if (!reducedMotion) fell(trees[tree]!, 1.6);
        else if (trees[tree]!.down < 0) {
          trees[tree]!.angle = GROUNDED;
          trees[tree]!.down = 0;
        }
        return;
      }
      const cloud = clouds.find(({ piece }) => piece.group.name === name);
      if (cloud) {
        if (reducedMotion) cloud.x += 0.9;
        else {
          cloud.sway.kick(3.2);
          cloud.boost = 0.9;
        }
        emit({ type: 'sfx', id: 'wind_gust', gain: 0.35, rate: 1.3 });
        return;
      }
      if (name !== 'castello') return;
      gateTaps = clock - lastGateTap < 4 ? gateTaps + 1 : 1;
      lastGateTap = clock;
      gate.target = gate.target > 0.5 ? 0 : 1;
      if (reducedMotion) gate.snap(gate.target);
      gateHold = 3.6;
      emit({ type: 'sfx', id: 'plate_slide', gain: 0.55, rate: gate.target ? 1 : 0.85 });
      // Chi era sulla passerella torna indietro con un salto.
      const caught = heroAt(beforeGate + 1);
      if (caught && gate.target > 0.5 && !heroAt(beforeGate)) {
        caught.from = caught.cell;
        caught.cell = beforeGate;
        caught.hop = reducedMotion ? 1 : 0;
        caught.flip = reducedMotion ? 0 : 1;
      }
      if (gateTaps >= 3) {
        gateTaps = 0;
        release();
      }
    },
    onEnter() {
      dusk.snap(0);
      dusk.target = 0;
      // Se il set entra di colpo (movimento ridotto, ritorno dal mondo) le ante sono già aperte.
      unfold.snap(sheet.group.parent!.scale.x > 0.5 ? 1 : 0);
      unfold.target = 1;
    },
  };
}

// ------------------------------------------------------------------ modellini

/** Il castello: pareti di cartone con i mattoni stampati, tetti d'ambra, linguette incollate alla base. */
function buildCastle(target: SetPiece, seed: () => number): void {
  const rnd = random(77);
  const wall = (geometry: THREE.BufferGeometry, place: SetPlacement): void => void target.add(geometry, 'cream', { ...place, tone: -0.14 + (place.tone ?? 0) });
  /** Merli lungo una linea, tutti con lo stesso segno del muro. */
  const merlons = (from: Vec3, to: Vec3, count: number, size: number, outline: number, tone = 0): void => {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / (count - 1);
      wall(box(size, size, size, 0), { at: [from[0] + (to[0] - from[0]) * t, from[1] + size / 2, from[2] + (to[2] - from[2]) * t], outline, tone });
    }
  };
  /** Mattoni stampati: pochi trattini, dove un pittore li metterebbe. */
  const bricks = (x: number, y: number, z: number, w: number, h: number, count: number, outline: number): void => {
    for (let i = 0; i < count; i++) {
      target.add(new THREE.PlaneGeometry(rnd(0.07, 0.13), 0.035), 'tint3', { at: [x + rnd(-w, w), y + Math.round(rnd(-h, h) / 0.09) * 0.09, z], outline, tone: 0.34 });
    }
  };
  const tab = (x: number, z: number, w: number): void => void target.add(box(w, 0.012, 0.13, 0), 'cream', { at: [x, 0.01, z], tone: 0.1 });
  // Mura
  for (const side of [-1, 1]) {
    const id = seed();
    wall(box(0.95, 0.78, 0.14, 0), { at: [side * 0.98, 0.39, 1.2], outline: id });
    merlons([side * 0.64, 0.78, 1.2], [side * 1.16, 0.78, 1.2], 3, 0.14, id);
    bricks(side * 0.88, 0.42, 1.276, 0.2, 0.26, 5, id);
    tab(side * 0.86, 1.34, 0.42);
    const flank = seed();
    wall(box(0.14, 0.78, 2.1, 0), { at: [side * 1.5, 0.39, 0.15], outline: flank, tone: -0.08 });
    merlons([side * 1.5, 0.78, -0.7], [side * 1.5, 0.78, 0.8], 5, 0.14, flank, -0.08);
  }
  // Portone: la facciata è un foglio con l'arco ritagliato
  const arch: Point[] = [[-0.56, 0], [-0.27, 0], [-0.27, 0.46]];
  for (let i = 1; i < 9; i++) arch.push([-Math.cos((i / 9) * Math.PI) * 0.27, 0.46 + Math.sin((i / 9) * Math.PI) * 0.27]);
  arch.push([0.27, 0.46], [0.27, 0], [0.56, 0]);
  for (let i = 0; i < 7; i++) {
    const y = i % 2 ? 1.2 : 1.34;
    arch.push([0.56 - (i / 7) * 1.12, y], [0.56 - ((i + 1) / 7) * 1.12, y]);
  }
  const front = seed();
  wall(extrude(arch, 0.4, 0), { at: [0, 0, 1.26], outline: front, tone: 0.06 });
  bricks(-0.42, 0.6, 1.466, 0.07, 0.42, 5, front);
  bricks(0.42, 0.6, 1.466, 0.07, 0.42, 5, front);
  target.add(box(0.6, 0.8, 0.05, 0), 'rubber', { at: [0, 0.4, 1.1] });
  for (let i = -2; i <= 2; i++) target.add(box(0.025, 0.26, 0.025, 0), 'gunmetal', { at: [i * 0.1, 0.6, 1.4], outline: 41 });
  target.add(box(0.52, 0.025, 0.03, 0), 'gunmetal', { at: [0, 0.52, 1.4], outline: 41 });
  // Lo stemma: un d20 visto di faccia.
  const hexagon = (r: number): Point[] => Array.from({ length: 6 }, (_, i) => [Math.sin((i / 6) * Math.PI * 2) * r, Math.cos((i / 6) * Math.PI * 2) * r] as const);
  target.add(extrude(hexagon(0.17), 0.03, 0), 'accent', { at: [0, 0.98, 1.48] });
  target.add(flat([[0, 0.1], [-0.09, -0.05], [0.09, -0.05]], 0.02), 'cream', { at: [0, 0.98, 1.48] });
  // Mastio
  const keep = seed();
  wall(box(1.25, 1.85, 1, 0), { at: [0.2, 0.92, -0.18], outline: keep, tone: -0.06 });
  merlons([-0.34, 1.85, 0.24], [0.74, 1.85, 0.24], 5, 0.16, keep, -0.06);
  merlons([-0.34, 1.85, -0.6], [0.74, 1.85, -0.6], 5, 0.16, keep, -0.06);
  bricks(0.2, 1.68, 0.326, 0.44, 0.1, 6, keep);
  // Torri tonde col tetto a cono
  const tower = (x: number, z: number, r: number, h: number, roof: SlotName, cone: number): void => {
    const id = seed();
    wall(cylinder(r, r * 1.04, h, 20, 0), { at: [x, h / 2, z], outline: id });
    wall(cylinder(r * 1.22, r * 1.12, 0.2, 20, 0), { at: [x, h + 0.08, z], tone: 0.1 });
    target.add(new THREE.ConeGeometry(r * 1.48, cone, 20), roof, { at: [x, h + 0.18 + cone / 2, z], tone: -0.02 });
    target.add(cylinder(r * 1.5, r * 1.5, 0.035, 20, 0), 'tint3', { at: [x, h + 0.19, z], tone: 0.1 });
    target.add(box(0.03, 0.42, 0.03, 0), 'rubber', { at: [x, h + 0.18 + cone + 0.16, z], outline: id + 9000 });
    target.add(extrude([[0, 0], [0, 0.22], [0.38, 0.11]], 0.02, 0), 'signal', { at: [x + 0.015, h + cone + 0.32, z], sway: (px) => Math.max(0, px - x) ** 1.4 * 0.35 });
  };
  tower(-1.5, 1.2, 0.33, 1.32, 'secondary', 0.76);
  tower(1.5, 1.2, 0.33, 1.32, 'secondary', 0.76);
  tower(0.92, -0.5, 0.3, 2.38, 'secondary', 0.88);
  tower(-0.88, -0.6, 0.25, 1.86, 'copper', 0.68);
}

/** Una matita esagonale: la punta è nell'origine, il fusto va verso le x negative. Il legno si scopre a festoni, come con un temperino vero. */
function buildPencil(target: SetPiece, slot: SlotName): void {
  const R = 0.235;
  const CONE = 0.78;
  const LONG = 7.4;
  const faces = 6;
  for (let f = 0; f < faces; f++) {
    const middle = ((f + 0.5) / faces) * Math.PI * 2;
    const near: number[] = [];
    const farther: number[] = [];
    for (let i = 0; i <= 8; i++) {
      const a = middle + (i / 8 - 0.5) * (Math.PI / 3);
      const r = (R * Math.cos(Math.PI / 6)) / Math.cos(a - middle);
      const [y, z] = [Math.cos(a) * r, Math.sin(a) * r];
      near.push((-r / R) * CONE, y, z);
      farther.push(-LONG, y, z);
    }
    target.add(strip(farther, near), slot, { tone: f % 2 ? -0.05 : 0.03 });
  }
  const LEAD = 0.3;
  const lying: Vec3 = [0, 0, -Math.PI / 2];
  target.add(new THREE.CylinderGeometry(R * LEAD, R, CONE * (1 - LEAD), 24, 1, true), 'cream', { at: [(-CONE * (1 + LEAD)) / 2, 0, 0], rot: lying, tone: -0.08 });
  target.add(new THREE.ConeGeometry(R * LEAD, CONE * LEAD, 16), 'rubber', { at: [(-CONE * LEAD) / 2, 0, 0], rot: lying });
}

/** Le quattro pedine, le stesse della campagna: base tonda, corpo tornito e un segno che si riconosce dalla sagoma. */
function buildHero(target: SetPiece, name: 'guerriera' | 'mago' | 'chierica' | 'ladro'): void {
  const cloth = ({ guerriera: 'signal', mago: 'gunmetal', chierica: 'chalk', ladro: 'tint2' } as const)[name];
  target.add(cylinder(0.27, 0.3, 0.1, 24, 0.025), 'secondary', { at: [0, 0.05, 0], tone: -0.05 });
  target.add(softLathe([[0, 0.1], [0.215, 0.1], [0.205, 0.2], [0.145, 0.38], [0.1, 0.5], [0.125, 0.55], [0.085, 0.59], [0, 0.6]], 20), cloth);
  target.add(new THREE.SphereGeometry(0.145, 18, 12), 'cream', { at: [0, 0.71, 0], outline: 5, tone: -0.04 });
  for (const side of [-1, 1]) {
    target.add(new THREE.SphereGeometry(0.02, 8, 6), 'rubber', { at: [side * 0.055, 0.715, 0.134], scale: [1, 1.7, 0.5] });
  }
  if (name === 'guerriera') {
    target.add(new THREE.SphereGeometry(0.16, 18, 8, 0, Math.PI * 2, 0, Math.PI * 0.46), 'steel', { at: [0, 0.725, -0.01] });
    // Il pennacchio è un foglio piegato all'indietro: di lato, sul ponte, è la sua sagoma.
    const plume: Point[] = [
      [-0.05, 0], [-0.09, 0.12], [-0.02, 0.25], [0.12, 0.31], [0.25, 0.25], [0.33, 0.08], [0.31, -0.06], [0.25, 0.08], [0.19, 0.1], [0.17, 0.02], [0.11, 0.1], [0.04, 0],
    ];
    target.add(extrude(plume, 0.05, 0), 'secondary', { at: [0, 0.87, -0.01], rot: [0, Math.PI / 2, 0] });
    target.add(cylinder(0.15, 0.15, 0.04, 20, 0.01), 'steel', { at: [-0.17, 0.36, 0.13], rot: [Math.PI / 2, 0, 0.3] });
    target.add(new THREE.SphereGeometry(0.05, 10, 8), 'secondary', { at: [-0.17, 0.36, 0.16] });
    target.add(box(0.045, 0.46, 0.02, 0), 'steel', { at: [0.25, 0.66, 0.05], rot: [0, 0, -0.22] });
    target.add(box(0.17, 0.035, 0.04, 0), 'secondary', { at: [0.2, 0.43, 0.05], rot: [0, 0, -0.22] });
  } else if (name === 'mago') {
    target.add(cylinder(0.25, 0.25, 0.025, 24, 0), 'gunmetal', { at: [0, 0.8, -0.01], rot: [-0.08, 0, 0], tone: -0.12, outline: 6 });
    target.add(softLathe([[0.15, 0], [0.11, 0.14], [0.05, 0.32], [0, 0.42]], 16), 'gunmetal', { at: [0, 0.8, -0.01], rot: [-0.14, 0, 0.12], tone: -0.12, outline: 6 });
    target.add(torus(0.146, 0.02, Math.PI * 2, 24), 'secondary', { at: [0, 0.826, -0.01], rot: [Math.PI / 2 - 0.08, 0, 0] });
    target.add(torus(0.132, 0.02, Math.PI * 2, 24), 'secondary', { at: [0, 0.42, 0], rot: [Math.PI / 2, 0, 0] });
    target.add(softLathe([[0, -0.24], [0.05, -0.16], [0.1, 0], [0.06, 0.04], [0, 0.05]], 12), 'chalk', { at: [0, 0.65, 0.1], scale: [1, 1, 0.6] });
    target.add(cylinder(0.018, 0.018, 0.86, 8, 0), 'tint3', { at: [0.24, 0.5, 0.06], rot: [0, 0, -0.06] });
    target.add(new THREE.SphereGeometry(0.065, 12, 10), 'glow', { at: [0.266, 0.96, 0.06], glow: 0.6 });
  } else if (name === 'chierica') {
    target.add(new THREE.SphereGeometry(0.17, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), 'chalk', { at: [0, 0.725, -0.03], tone: -0.08 });
    target.add(torus(0.2, 0.021, Math.PI * 2, 28), 'secondary', { at: [0, 0.82, -0.14] });
    target.add(box(0.07, 0.24, 0.02, 0), 'secondary', { at: [0, 0.32, 0.17], rot: [-0.24, 0, 0], outline: 7 });
    target.add(box(0.17, 0.06, 0.02, 0), 'secondary', { at: [0, 0.36, 0.165], rot: [-0.24, 0, 0], outline: 7 });
  } else {
    target.add(new THREE.SphereGeometry(0.175, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), 'tint2', { at: [0, 0.725, -0.035], tone: -0.14, outline: 8 });
    target.add(new THREE.ConeGeometry(0.1, 0.24, 12), 'tint2', { at: [0, 0.88, -0.1], rot: [-0.75, 0, 0], tone: -0.14, outline: 8 });
    target.add(torus(0.32, 0.018, Math.PI * 0.9, 20), 'tint3', { at: [-0.08, 0.42, -0.12], rot: [0, 0, Math.PI * 0.55], tone: 0.2 });
    target.add(box(0.03, 0.2, 0.02, 0), 'steel', { at: [0.2, 0.42, 0.12], rot: [0, 0, -0.5] });
  }
}

/** Burattino di cartone su un bastone, di profilo. Restituisce il gruppo dell'ala, da sbattere. */
function buildDragon(target: SetPiece, addCutout: AddCutout): THREE.Group {
  const body: readonly Point[] = [
    [-1.2, 0.42], [-1.05, 0.56], [-0.92, 0.6], [-0.8, 0.62], [-0.72, 0.78], [-0.48, 1], [-0.55, 0.72], [-0.4, 0.6], [-0.27, 0.36], [-0.1, 0.22], [0.08, 0.2],
    [0.2, 0.32], [0.3, 0.16], [0.43, 0.25], [0.52, 0.08], [0.67, 0.13], [0.76, -0.03], [0.96, -0.06], [1.14, 0.05], [1.24, 0.22], [1.14, 0.3], [1.52, 0.5],
    [1.48, 0.1], [1.36, 0.16], [1.22, -0.1], [1, -0.24], [0.74, -0.27], [0.6, -0.31], [0.63, -0.46], [0.74, -0.62], [0.48, -0.62], [0.42, -0.44], [0.2, -0.38],
    [0, -0.36], [-0.05, -0.5], [0.02, -0.64], [-0.24, -0.64], [-0.24, -0.42], [-0.36, -0.2], [-0.48, 0.06], [-0.58, 0.26], [-0.74, 0.32], [-0.95, 0.27], [-1.15, 0.3],
  ];
  target.add(box(0.06, 5, 0.04, 0), 'tint3', { at: [0.16, -2.6, -0.04], tone: 0.1 });
  addCutout(target, body, 'signal', { rim: 0.045, both: true });
  const belly: readonly Point[] = [
    [-0.48, 0.1], [-0.34, 0.06], [-0.2, -0.16], [0.02, -0.24], [0.3, -0.24], [0.56, -0.2], [0.42, -0.36], [0.2, -0.33], [0, -0.32], [-0.2, -0.32], [-0.34, -0.14],
  ];
  target.add(mergeGeometries([flat(belly, 0.045), reverse(belly, 0.045)]), 'secondary');
  for (const side of [1, -1]) {
    const rot: Vec3 = [0, side > 0 ? 0 : Math.PI, 0];
    target.add(new THREE.CircleGeometry(0.06, 14), 'chalk', { at: [-0.83, 0.48, side * 0.05], rot });
    target.add(new THREE.CircleGeometry(0.028, 10), 'rubber', { at: [-0.85, 0.48, side * 0.06], rot });
  }
  addCutout(target, [[-1.22, 0.36], [-1.5, 0.52], [-1.46, 0.4], [-1.78, 0.36], [-1.46, 0.28], [-1.52, 0.16]], 'secondary', { rim: 0.03, both: true });
  const wing = target.moving('ala', [0.02, 0.14, 0.09]);
  const web: readonly Point[] = [[-0.14, 0], [0.02, 0.82], [0.26, 1.16], [0.42, 0.86], [0.74, 0.98], [0.78, 0.64], [1.08, 0.58], [0.78, 0.22], [0.26, -0.06]];
  addCutout(wing, web, 'signal', { rim: 0.04, tone: -0.22, both: true });
  return wing.group;
}
