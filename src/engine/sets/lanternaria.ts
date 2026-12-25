import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { float, fract, fwidth, hash, mix, positionLocal, sin, smoothstep, step, uniform, uv, vec2 } from 'three/tsl';
import { box, cylinder, extrude, softLathe, torus } from '../artifacts/kit';
import type { FloatNode, Vec2Node, Vec3Node } from '../celPipeline';
import { type SlotName, slotIndex } from '../palette';
import { clamp, random, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * LANTERNARIA, "Il bosco sul tavolo": una partita apparecchiata, vista ad altezza di miniatura. La mappa è stesa sul legno,
 * le colline sono fogli di cartone a curve di livello, dadi e matite sono massi e tronchi, lo schermo del master è la catena
 * di montagne in fondo. Quando si accende la lanterna scende la sera, e il tavolo resta l'unica cosa illuminata.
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
const BRIDGE = { x: -3.15, z: -3.35, half: 1.15, high: 0.46 };
/** Il castello sta sul suo poggio, girato verso chi guarda. */
const CASTLE = { x: 7.55, z: -9.7, turn: -0.42, hinge: 1.5, plank: 1.45 };

/** La strada delle pedine, da sinistra al portone, e il fiume, dal fossato al bordo della mappa: x e z. */
const ROAD: readonly Point[] = [[-9, -3.5], [-6.6, -3.3], [-4.6, -3.4], [-3.15, -3.35], [-1.5, -3.5], [0.6, -4.3], [2.4, -4.7], [4, -4.7], [5.3, -5.4], [6.2, -6.75], [6.94, -8.33]];
const RIVER: readonly Point[] = [[14, -5.2], [10.4, -6.1], [8.3, -6.75], [6.6, -7.35], [4.8, -8], [2.6, -7.9], [0.4, -7], [-1.5, -5.6], [-2.7, -4.4], [-3.15, -3.35], [-3.6, -2.4], [-4.05, -1.35]];

const spline = (points: readonly Point[]): THREE.CatmullRomCurve3 => new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');

// ------------------------------------------------------------------ carta e forbici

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
  const face = (points: readonly Point[], z: number): THREE.BufferGeometry => new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)))).translate(0, 0, z);
  const both = (make: () => THREE.BufferGeometry): THREE.BufferGeometry => mergeGeometries([make(), make().rotateY(Math.PI / 2)]);
  return {
    green: both(() => mergeGeometries([face(outline, 0.022), face(outline, 0).rotateY(Math.PI).translate(0, 0, -0.022)])),
    edge: both(() => mergeGeometries([face(grow(outline, rim), 0.008), face(grow(outline, rim), 0).rotateY(Math.PI).translate(0, 0, -0.008)])),
  };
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
  [[0.3, 0.54], [0.08, 0.7], [0.08, 0.86], [0.2, 1], [0.4, 1], [0.52, 0.86], [0.52, 0.7], [0.3, 0.54], [0.02, 0.36], [0.02, 0.14], [0.17, 0], [0.43, 0], [0.58, 0.14], [0.58, 0.36], [0.3, 0.54]],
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
  const faces: (Face & { count: number })[] = [];
  for (let i = 0; i < at.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(at, i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const known = faces.find((face) => face.normal.dot(normal) > 0.99);
    const middle = a.clone().add(b).add(c);
    if (known) {
      known.center.add(middle);
      known.count += 3;
    } else faces.push({ center: middle, normal, high: a.clone(), count: 3 });
  }
  for (const face of faces) {
    face.center.copy(face.normal).multiplyScalar(face.center.divideScalar(face.count).dot(face.normal));
    face.high.sub(face.center).normalize();
  }
  return faces;
}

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
      shade(slope, (i) => (i < segments ? base + 0.05 : base - 0.17));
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
}

/** Il giro frena e supera appena la faccia d'arrivo: il dado oscilla sullo spigolo e si siede. */
const TUMBLE = { stiffness: 24, damping: 7.6 } as const;
const UP = new THREE.Vector3(0, 1, 0);

// ------------------------------------------------------------------ set

export function create({ kit, materials, rig, emit, reducedMotion }: SetContext): HubSet {
  const rnd = random(12);
  /** 0 = giorno sul tavolo, 1 = lanterna accesa. */
  const night = uniform(0);

  /** Sagoma in piedi: la stampa davanti e, dietro, lo stesso cartone un po' più grande. A gesso è una linea sola. */
  const addCutout = (target: SetPiece, points: readonly Point[], slot: SlotName, place: SetPlacement & { rim?: number; rimSlot?: SlotName; rimTone?: number; thick?: number } = {}): THREE.BufferGeometry => {
    const { rim = 0.05, rimSlot = 'cream', rimTone = 0, thick = 0.05, outline = kit.nextSeed(), ...rest } = place;
    const front = new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)))).translate(0, 0, thick / 2 + 0.012);
    target.add(extrude(grow(points, rim), thick, 0), rimSlot, { ...rest, outline, tone: rimTone });
    target.add(front, slot, { ...rest, outline });
    return front;
  };

  /** Materiale dipinto con un motivo calcolato, come il terreno del kit. */
  const painted = (color: Vec3Node, seed: number, thin = false): THREE.MeshBasicNodeMaterial => {
    const material = new THREE.MeshBasicNodeMaterial({ side: thin ? THREE.DoubleSide : THREE.FrontSide });
    material.colorNode = materials.painted(color, color.mul(0.66) as unknown as Vec3Node, color.mul(0.36) as unknown as Vec3Node);
    material.mrtNode = kit.flat('set', seed);
    return kit.owns(material);
  };

  // ---------------------------------------------------------------- cielo
  kit.sky({
    stops: [
      { at: -1, slot: 'accent', tone: 0.1 },
      { at: 0.3, slot: 'accent', tone: 0.34 },
      { at: 0.86, slot: 'accent', tone: 0.2 },
    ],
    soft: 0.06,
    rough: 0.08,
    over: (at, color) => {
      const dusk = mix(color.mul(0.16), kit.tone('body', -0.3), 0.55);
      // Il cielo di sera è un cartoncino bucato: la luce passa dai fori.
      const cell = at.mul(vec2(7.5, 9));
      const id = cell.floor().dot(vec2(17.3, 41.7)).toVar();
      const spot = fract(cell).sub(0.5).add(vec2(hash(id).sub(0.5), hash(id.add(7)).sub(0.5)).mul(0.6)).toVar();
      const twinkle = sin(kit.time.mul(hash(id.add(3)).mul(1.3).add(0.5)).add(hash(id).mul(6.28))).mul(0.25).add(0.75);
      const star = float(1).sub(smoothstep(0.05, 0.065, spot.length().mul(hash(id.add(5)).mul(0.8).add(0.7)))).mul(step(0.45, hash(id.add(11))));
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
  const SPAN = 26;
  for (const back of rows) for (let i = 0; i <= 64; i++) {
    const x = (i / 64 - 0.5) * SPAN * 2;
    grid.push(x, back < 1 ? Math.max(0, lift(x)) * (1 - back) ** 2.4 : 0, -back);
  }
  const paper = mergeGeometries(rows.slice(1).map((_, r) => strip(grid.slice(r * 195, (r + 1) * 195), grid.slice((r + 1) * 195, (r + 2) * 195), { flip: true })));
  const at = vec2(positionLocal.x, positionLocal.z.negate()) as unknown as Vec2Node;
  const cells = at.div(0.92);
  const line = (v: FloatNode, wide: number): FloatNode => {
    const d = fract(v.add(0.5)).sub(0.5).abs();
    const w = fwidth(v).mul(0.8);
    return float(1).sub(smoothstep(float(wide).sub(w), float(wide).add(w), d)).mul(smoothstep(0.9, 0.2, w)) as unknown as FloatNode;
  };
  const patch = kit.grain(at.mul(0.045) as unknown as Vec2Node).r;
  const meadow = mix(kit.tone('accent', -0.2), kit.tone('accent', 0.02), smoothstep(0.3, 0.7, patch));
  const drawn = mix(meadow, kit.tone('accent', -0.42), line(cells.x as unknown as FloatNode, 0.028).max(line(cells.y as unknown as FloatNode, 0.028)).mul(0.6));
  // La cornice a scacchi delle carte geografiche.
  const margin = float(1).sub(smoothstep(0.4, 0.41, at.y));
  const frame = step(0.14, at.y).mul(step(at.y, 0.3));
  const zebra = step(0.5, fract(at.x.div(0.9)));
  const border = mix(kit.tone('cream'), kit.tone('tint3', -0.25), frame.mul(zebra));
  sheet.mesh(paper, painted(mix(drawn, border, margin) as unknown as Vec3Node, LAND_SEED));
  sheet.add(strip(grid.slice(0, 195), grid.slice(0, 195).map((v, i) => (i % 3 === 1 ? v - 0.045 : v)), {}), 'cream', { tone: 0.1 });

  // ---------------------------------------------------------------- fiume di carta
  const river = spline(RIVER);
  const BANKS = 90;
  const left: number[] = [];
  const right: number[] = [];
  const flowUv: number[] = [];
  const spot = new THREE.Vector3();
  const heading = new THREE.Vector3();
  const riverLong = river.getLength();
  for (let i = 0; i <= BANKS; i++) {
    const t = i / BANKS;
    river.getPointAt(t, spot);
    river.getTangentAt(t, heading);
    const half = 0.5 + 0.07 * Math.sin(t * 23);
    left.push(spot.x - heading.z * half, 0, spot.z + heading.x * half);
    right.push(spot.x + heading.z * half, 0, spot.z - heading.x * half);
    flowUv.push(t * riverLong);
  }
  const water = kit.piece('fiume', { at: [0, LAND + 0.025, 0], entrance: 'grow', delay: 0.12, loose: 0 });
  const ribbon = strip(left, right);
  ribbon.setAttribute('uv', new THREE.Float32BufferAttribute([...flowUv.flatMap((v) => [0, v]), ...flowUv.flatMap((v) => [1, v])], 2));
  const across = uv().x as unknown as FloatNode;
  const along = uv().y as unknown as FloatNode;
  const current = kit.grain(vec2(across.mul(0.9), along.mul(0.09).sub(kit.time.mul(0.035))) as unknown as Vec2Node).r;
  const shore = smoothstep(0.34, 0.4, across.sub(0.5).abs());
  const flow = mix(mix(kit.tone('glass', -0.3), kit.tone('tint1', -0.1), smoothstep(0.42, 0.46, current)), kit.tone('chalk', -0.04), smoothstep(0.62, 0.65, current).max(shore));
  water.mesh(ribbon, painted(flow as unknown as Vec3Node, LAND_SEED + 1));

  // ---------------------------------------------------------------- creste che non finiscono
  const RIDGES = 6;
  for (let r = 0; r < RIDGES; r++) {
    const t = r / (RIDGES - 1);
    const z = -13.2 - r * 2.5;
    const far = 7.1 - z;
    const wide = far * 0.78;
    const base = -1.25 + t * 1.75;
    const ridge = kit.piece(`cresta-${r}`, { at: [0, 0, z], entrance: 'rise', delay: 0.06 + r * 0.05, loose: 0.25, apart: [0, 0, -0.4] });
    const humps = Array.from({ length: 9 }, (_, i) => ({ x: ((i + rnd(0.1, 0.9)) / 9 - 0.5) * wide * 2.1, w: rnd(0.16, 0.26) * wide, h: rnd(0.35, 1) }));
    const crest = (x: number): number => base + (0.5 + t * 0.55) * humps.reduce((best, { x: c, w, h }) => Math.max(best, h * Math.max(0, 1 - ((x - c) / w) ** 2) ** 0.8), 0);
    const lines = (drop: number): number[] => Array.from({ length: 101 }, (_, i) => wide * (1 - i / 50)).flatMap((x) => [x, drop < 0 ? -3 : crest(x) - drop, 0]);
    const outline = 700 + r;
    const rim = 0.05 + t * 0.03;
    const front = strip(lines(-1), lines(rim));
    ridge.add(front, 'accent', { outline });
    shade(front, (i) => (i < 101 ? 0.1 : -0.12 + (r % 2) * 0.08));
    ridge.add(strip(lines(rim), lines(0)), 'cream', { outline, tone: -0.04 });
  }

  // ---------------------------------------------------------------- colline a curve di livello
  const westPiece = kit.piece('collina-ovest', { at: [0, 0, 0], entrance: 'rise', delay: 0.14, loose: 0.35, apart: [-0.5, 0, 0] });
  const west = addHill(westPiece, { at: [-7.2, -9.3], radius: [5.4, 3.1], height: 1.85, levels: 6, seed: 3, top: 0.5, lean: [0.2, -0.2] });
  const eastPiece = kit.piece('collina-est', { at: [0, 0, 0], entrance: 'rise', delay: 0.2, loose: 0.35, apart: [0.5, 0, 0] });
  const mound = addHill(eastPiece, { at: [7.8, -10], radius: [3.7, 2.5], height: 0.6, levels: 2, seed: 5, top: 0.82, tone: -0.02 });
  addHill(eastPiece, { at: [4.4, -12.6], radius: [3.9, 1.6], height: 1.25, levels: 4, seed: 9, top: 0.4, tone: -0.06, segments: 56 });
  addHill(eastPiece, { at: [13.4, -11.4], radius: [4, 2], height: 1.7, levels: 5, seed: 11, top: 0.42, segments: 56 });

  // ---------------------------------------------------------------- abeti
  const grove = (name: string, center: Vec3, trees: readonly { x: number; z: number; y: number; size: number; tone?: number }[], delay: number): SetPiece => {
    const piece = kit.piece(name, { at: center, entrance: 'grow', delay, thin: true, loose: 0.8 });
    for (const { x, z, y, size, tone = 0 } of trees) addFir(piece, [x - center[0], y - center[1], z - center[2]], size, tone);
    return piece;
  };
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
  const seat = (hill: Hill, x: number, z: number, size: number, tone = 0): { x: number; z: number; y: number; size: number; tone: number } => ({ x, z, y: hill.heightAt(x, z) - 0.02, size, tone });
  grove('abeti-ovest', [-4.6, LAND, -7.6], [seat(west, -4.5, -7.1, 1.35), seat(west, -3.5, -7.5, 1.1, -0.06), seat(west, -5.4, -7.6, 1.2, 0.05), seat(west, -2.7, -8.2, 1.25), seat(west, -6.5, -7.2, 1.3, -0.04), seat(west, -7.6, -7.4, 1.1, 0.04)], 0.42);
  grove('abeti-est', [5, LAND, -11], [seat(mound, 5.1, -9.6, 1.15), seat(mound, 5.7, -10.6, 1.3, -0.06), seat(mound, 10.2, -9.2, 1.2), seat(mound, 10.9, -10.2, 1.4, -0.05), seat(mound, 9.5, -8.3, 0.95, 0.05)], 0.46);

  // ---------------------------------------------------------------- dadi come massi
  const dice: Die[] = [];
  const addDie = (name: string, place: Vec3, slot: SlotName, ink: SlotName, shape: THREE.BufferGeometry, yaw: number, value: number, delay: number, decorate: (body: SetPiece, faces: readonly Face[]) => Map<number, THREE.Vector3>, corners: THREE.Vector3[], faces: readonly Face[], apart: Vec3): void => {
    const piece = kit.piece(name, { at: place, entrance: 'drop', delay, loose: 1.4, tap: 'Tira il dado', apart });
    piece.add(new THREE.CircleGeometry(0.82, 24).rotateX(-Math.PI / 2), 'accent', { at: [0.2, 0.012, -0.12], scale: [1.15, 1, 0.8], tone: -0.5, outline: LAND_SEED });
    const body = piece.moving('cubo');
    body.add(shape, slot, { tone: ink === 'rubber' ? 0 : -0.05 });
    const normals = decorate(body, faces);
    const up = new Map([...normals].map(([v, normal]) => [v, new THREE.Quaternion().setFromUnitVectors(normal, UP)] as const));
    const to = new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(up.get(value)!);
    dice.push({ piece, body: body.group, corners, up, value, yaw, from: to.clone(), to, axis: new THREE.Vector3(1, 0, 0), turn: new Spring(TUMBLE), total: 0, height: 0, speed: 0, side: 0 });
  };
  const opposite = (faces: readonly Face[], sum: number): Map<number, Face> => {
    const values = new Map<number, Face>();
    let next = 1;
    for (const face of faces) {
      if ([...values.values()].includes(face)) continue;
      const low = next % 2 ? next : sum - next;
      values.set(low, face);
      values.set(sum - low, faces.find((other) => other.normal.dot(face.normal) < -0.99)!);
      next++;
    }
    return values;
  };
  const engrave = (sum: number, height: number, ink: SlotName) => (body: SetPiece, faces: readonly Face[]): Map<number, THREE.Vector3> => {
    const values = opposite(faces, sum);
    for (const [v, { center, normal, high }] of values) {
      const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(high, normal), high, normal).setPosition(center.clone().addScaledVector(normal, 0.008));
      body.add(numeral(v, height, height * 0.17).applyMatrix4(basis), ink);
    }
    return new Map([...values].map(([v, face]) => [v, face.normal]));
  };
  const SIDE = 1.15;
  const pips = (body: SetPiece): Map<number, THREE.Vector3> => {
    const normals = new Map<number, THREE.Vector3>();
    const seats: Record<number, readonly Point[]> = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, 1], [-1, 1], [1, -1]], 5: [[-1, -1], [1, 1], [-1, 1], [1, -1], [0, 0]], 6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]] };
    for (const [value, rot] of [[1, [0, 0, 0]], [6, [0, Math.PI, 0]], [2, [0, Math.PI / 2, 0]], [5, [0, -Math.PI / 2, 0]], [3, [-Math.PI / 2, 0, 0]], [4, [Math.PI / 2, 0, 0]]] as const) {
      const spin = new THREE.Euler(rot[0], rot[1], rot[2]);
      normals.set(value, new THREE.Vector3(0, 0, 1).applyEuler(spin).round());
      for (const [x, y] of seats[value]!) {
        const place = new THREE.Vector3(x * SIDE * 0.27, y * SIDE * 0.27, SIDE / 2 + 0.004).applyEuler(spin);
        body.add(new THREE.CircleGeometry(value === 1 ? SIDE * 0.17 : SIDE * 0.095, 18), value === 1 ? 'signal' : 'rubber', { at: place.toArray(), rot });
      }
    }
    return normals;
  };
  const cube = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => new THREE.Vector3(x, y, z).multiplyScalar(SIDE / 2 - 0.015))));
  addDie('d6', [4.35, LAND, -6.45], 'cream', 'rubber', box(SIDE, SIDE, SIDE, 0.13), 0.62, 4, 0.36, pips, cube, [], [0.7, 0, 0]);
  const solid = (geometry: THREE.BufferGeometry): THREE.Vector3[] => {
    const position = geometry.getAttribute('position');
    const all = Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i));
    return all.filter((p, i) => all.findIndex((q) => q.distanceTo(p) < 0.001) === i);
  };
  const octa = new THREE.OctahedronGeometry(0.86);
  addDie('d8', [6.75, LAND, -5.05], 'secondary', 'rubber', octa, 0.5, 5, 0.42, engrave(9, 0.42, 'rubber'), solid(octa), facesOf(octa), [0.9, 0, 0]);
  const dodeca = new THREE.DodecahedronGeometry(0.74);
  addDie('d12', [-4.95, west.heightAt(-4.95, -8.5) - 0.03, -8.5], 'tint1', 'rubber', dodeca, 0.3, 12, 0.5, engrave(13, 0.36, 'rubber'), solid(dodeca), facesOf(dodeca), [-0.6, 0, 0]);

  // ---------------------------------------------------------------- castello di cartone
  const top = mound.heightAt(CASTLE.x, CASTLE.z) + 0.02;
  const castle = kit.piece('castello', { at: [CASTLE.x, top, CASTLE.z], rot: [0, CASTLE.turn, 0], entrance: 'fold', delay: 0.34, loose: 0.7, tap: 'Alza il ponte', apart: [0.7, 0, -0.4] });
  buildCastle(castle, kit.nextSeed.bind(kit));
  const windows = castle.moving('finestre');
  for (const [x, y, z, w, h] of [[0.02, 1.32, 0.37, 0.16, 0.26], [0.42, 1.32, 0.37, 0.16, 0.26], [0.2, 0.92, 0.37, 0.14, 0.2], [0.92, 2.0, -0.2, 0.13, 0.24], [-0.88, 1.5, -0.32, 0.12, 0.22], [-1.5, 0.95, 1.55, 0.11, 0.22], [1.5, 0.95, 1.55, 0.11, 0.22]] as const) {
    windows.add(box(w, h, 0.05, 0), 'secondary', { at: [x, y, z], glow: 1 });
  }
  const plankPiece = castle.moving('ponte', [0, 0.03, CASTLE.hinge]);
  for (let i = 0; i < 6; i++) plankPiece.add(box(0.62, 0.05, CASTLE.plank / 6 - 0.02, 0), 'tint3', { at: [0, 0, ((i + 0.5) * CASTLE.plank) / 6], tone: i % 2 ? 0.12 : 0.02 });
  for (const side of [-1, 1]) plankPiece.add(box(0.05, 0.08, CASTLE.plank, 0), 'tint3', { at: [side * 0.3, 0.02, CASTLE.plank / 2], tone: -0.25 });
  const chains = castle.moving('catene', [0, 1.02, CASTLE.hinge + 0.06]);
  for (const side of [-1, 1]) chains.add(box(0.028, 0.028, 1, 0), 'rubber', { at: [side * 0.33, 0, 0.5] });

  // ---------------------------------------------------------------- schermo del master
  const wall = kit.piece('schermo', { at: [0, 0, -28.5], entrance: 'back', delay: 0, loose: 0.1 });
  const mountains = (from: number, to: number, count: number, low: number, high: number, seed: number): Point[] => {
    const dice = random(seed);
    const points: Point[] = [];
    for (let i = 0; i <= count * 2; i++) {
      const x = from + ((to - from) * i) / (count * 2);
      const edge = i === 0 || i === count * 2;
      points.push([x + (edge ? 0 : dice(-0.3, 0.3)), i % 2 ? dice(low + (high - low) * 0.55, high) : dice(low, low + (high - low) * 0.35)]);
    }
    return points;
  };
  const HINGE = 9.2;
  const panel = (target: SetPiece, from: number, to: number, seed: number, tone: number): void => {
    const count = Math.round((to - from) / 2.9);
    const crest = mountains(from, to, count, 9.3, 11.7, seed);
    const outline = 760 + seed;
    addCutout(target, [[from, -3], [to, -3], ...[...crest].reverse()], 'tint2', { rim: 0.1, thick: 0.2, tone, outline });
    crest.forEach(([x, y], i) => {
      if (i % 2 === 0) return;
      const a = crest[i - 1]!;
      const b = crest[i + 1]!;
      const down = (p: Point, k: number): Point => [x + (p[0] - x) * k, y + (p[1] - y) * k];
      target.add(new THREE.ShapeGeometry(new THREE.Shape([[x, y], down(a, 0.46), [x - 0.16, y - 0.72], [x + 0.02, y - 0.5], [x + 0.22, y - 0.86], down(b, 0.42)].map(([px, py]) => new THREE.Vector2(px, py)))), 'tint1', { at: [0, 0, 0.13], outline, tone: 0.3 });
    });
    for (const [low, high, z, slot, shift] of [[5.6, 8.4, 0.14, 'accent', -0.34], [2.6, 5.4, 0.16, 'accent', -0.2]] as const) {
      const range = mountains(from, to, count + 1, low, high, seed + z * 100);
      target.add(new THREE.ShapeGeometry(new THREE.Shape([[from, -3], [to, -3], ...[...range].reverse()].map(([px, py]) => new THREE.Vector2(px, py)))), slot, { at: [0, 0, z], outline, tone: shift });
    }
  };
  panel(wall, -HINGE, HINGE, 21, 0);
  const wings = [-1, 1].map((side) => {
    const wing = wall.moving(side < 0 ? 'anta-sinistra' : 'anta-destra', [side * HINGE, 0, 0], [0, -side * 0.62, 0]);
    if (side < 0) panel(wing, -15, 0, 22, -0.1);
    else panel(wing, 0, 15, 23, 0.06);
    return wing;
  });

  // ---------------------------------------------------------------- nuvole, sole e luna appesi a un filo
  const cloudShape = (seed: number): Point[] => {
    const pick = random(seed);
    const puffs = Array.from({ length: 5 }, (_, i) => ({ x: (i - 2) * 0.52 + pick(-0.08, 0.08), r: [0.34, 0.5, 0.62, 0.48, 0.32][i]! * pick(0.92, 1.12) }));
    const points: Point[] = [];
    for (let i = 0; i <= 46; i++) {
      const x = -1.42 + (2.84 * i) / 46;
      points.push([x, puffs.reduce((best, p) => Math.max(best, Math.abs(x - p.x) < p.r ? Math.sqrt(p.r ** 2 - (x - p.x) ** 2) : best), 0.02)]);
    }
    return [...points, [1.3, -0.12], [-1.3, -0.12]];
  };
  const CLOUDS: readonly { x: number; y: number; z: number; size: number; speed: number }[] = [
    { x: -6.4, y: 6.75, z: -15.5, size: 1.05, speed: 0.16 },
    { x: 2.6, y: 7.3, z: -17.2, size: 1.25, speed: 0.12 },
    { x: 11, y: 6.6, z: -15.2, size: 1, speed: 0.18 },
    { x: 11.5, y: 1.7, z: -13.6, size: 0.8, speed: 0.1 },
  ];
  const clouds = CLOUDS.map(({ x, y, z, size, speed }, i) => {
    const piece = kit.piece(`nuvola-${i}`, { at: [0, y, z], entrance: 'drop', delay: 0.3 + i * 0.07, loose: 0.6 });
    const points = cloudShape(31 + i);
    piece.add(box(0.03, 14, 0.03, 0), 'rubber', { at: [-0.6, 7.2, -0.02], scale: 1 });
    piece.add(box(0.03, 14, 0.03, 0), 'rubber', { at: [0.7, 7.2, -0.02], scale: 1 });
    addCutout(piece, points.map(([px, py]) => [px * size + 0.24, py * size + 0.16]), 'tint1', { at: [0, 0, -0.12], rim: 0.05, tone: 0.1 });
    addCutout(piece, points.map(([px, py]) => [px * size, py * size]), 'chalk', { rim: 0.055, rimSlot: 'tint3', rimTone: 0.5 });
    return { piece, x, speed, size };
  });

  // ---------------------------------------------------------------- strada, ponte, pedine
  const road = spline(ROAD);
  const roadLong = road.getLength();
  /** Prospettiva forzata da teatrino: verso il castello caselle e pedine rimpiccioliscono. */
  const sizeAt = (s: number): number => 1.12 - 0.56 * clamp((s / roadLong - 0.3) / 0.7, 0, 1);
  const deck = (x: number): number => Math.max(0, 1 - ((x - BRIDGE.x) / BRIDGE.half) ** 2) * BRIDGE.high;
  const stops: { x: number; y: number; z: number; turn: number; size: number }[] = [];
  for (let s = 0.2; s < roadLong; ) {
    const size = sizeAt(s);
    road.getPointAt(s / roadLong, spot);
    road.getTangentAt(s / roadLong, heading);
    stops.push({ x: spot.x, y: LAND + 0.03 + (Math.abs(spot.x - BRIDGE.x) < BRIDGE.half ? deck(spot.x) : 0), z: spot.z, turn: Math.atan2(heading.x, heading.z), size });
    s += size * 0.86;
  }
  const lane = kit.piece('strada', { at: [0, 0, 0], entrance: 'rise', delay: 0.3, loose: 0.4 });
  stops.forEach(({ x, y, z, turn, size }) => {
    if (z < -7 || Math.abs(x - BRIDGE.x) < BRIDGE.half) return;
    lane.add(box(0.46 * size, 0.035, 0.6 * size, 0), 'cream', { at: [x, y - 0.012, z], rot: [0, turn, 0], tone: -0.04 });
  });
  const span = kit.piece('ponte-di-carta', { at: [BRIDGE.x, LAND, BRIDGE.z], entrance: 'fold', delay: 0.3, loose: 0.8, apart: [-0.7, 0, 0] });
  const S = BRIDGE.half + 0.06;
  const arch: Point[] = [[-S, -0.04], [-0.66, -0.04]];
  for (let i = 0; i <= 14; i++) {
    const a = Math.PI * (1 - i / 14);
    arch.push([Math.cos(a) * 0.64, Math.sin(a) * 0.36]);
  }
  arch.push([0.66, -0.04], [S, -0.04]);
  for (let i = 0; i <= 18; i++) {
    const x = S * (1 - i / 9);
    arch.push([x, Math.max(0, 1 - (x / S) ** 2) * BRIDGE.high + 0.15]);
  }
  for (const z of [0.4, -0.4]) addCutout(span, arch, 'tint3', { at: [0, 0, z], tone: 0.46, rim: 0.035, thick: 0.05 });
  for (let i = 0; i < 9; i++) {
    const x = ((i + 0.5) / 9 - 0.5) * 2 * BRIDGE.half;
    const slope = Math.atan((-2 * x * BRIDGE.high) / BRIDGE.half ** 2);
    span.add(box(0.235, 0.04, 0.8, 0), 'tint3', { at: [x, deck(x + BRIDGE.x), 0], rot: [0, 0, slope], tone: i % 2 ? 0.05 : -0.08 });
  }

  const heroes = (['guerriera', 'mago', 'chierica', 'ladro'] as const).map((name, i) => {
    const piece = kit.piece(name, { entrance: 'drop', delay: 0.55 + i * 0.07, loose: 1.3, tap: 'Fai un passo' });
    buildHero(piece, name);
    return { piece, cell: 0, from: 0, hop: 1, wait: 0, tilt: new Spring({ stiffness: 170, damping: 9 }) };
  });
  const onBridge = stops.reduce((best, { x }, i) => (Math.abs(x - BRIDGE.x) < Math.abs(stops[best]!.x - BRIDGE.x) ? i : best), 0);
  const last = stops.length - 1;
  [onBridge, onBridge + 8, onBridge - 2, last - 5].forEach((cell, i) => {
    heroes[i]!.cell = heroes[i]!.from = cell;
  });

  // ---------------------------------------------------------------- matite come tronchi
  const pencil = (name: string, tip: Vec3, turn: number, slot: SlotName, entrance: 'left' | 'right', delay: number): SetPiece => {
    const piece = kit.piece(name, { at: tip, rot: [0, turn, 0], entrance, delay, loose: 1, apart: [entrance === 'left' ? -0.8 : 0.8, 0, 0] });
    buildPencil(piece.moving('fusto'), slot);
    return piece;
  };
  pencil('matita-sinistra', [-2.6, TABLE + 0.25, -1.25], 0.16, 'secondary', 'left', 0.2);
  pencil('matita-destra', [1.75, TABLE + 0.25, 0.75], Math.PI - 0.12, 'signal', 'right', 0.26);

  // ---------------------------------------------------------------- stato
  const dusk = new Spring({ stiffness: 30, damping: 10 });
  const gate = new Spring({ stiffness: 70, damping: 9.5 });
  const lamp = { at: [0.2, TABLE, -0.6] as [number, number, number], radius: 6, slot: 'secondary' as const };
  const lantern = rig.root.getObjectByName('appesa');
  const day = new THREE.Vector3();
  const dark = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();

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
  };
  for (const die of dice) poseDie(die);

  const hinge = new THREE.Vector3();
  const poseGate = (): void => {
    const angle = 0.3 - gate.value * 1.8;
    plankPiece.group.rotation.x = angle;
    hinge.set(0, 0.03 - Math.sin(angle) * CASTLE.plank * 0.92, CASTLE.hinge + Math.cos(angle) * CASTLE.plank * 0.92);
    const [dy, dz] = [hinge.y - 1.02, hinge.z - CASTLE.hinge - 0.06];
    chains.group.rotation.x = Math.atan2(-dy, dz);
    chains.group.scale.z = Math.hypot(dy, dz);
  };
  poseGate();

  const placeHero = (hero: (typeof heroes)[number]): void => {
    const a = stops[hero.from]!;
    const b = stops[hero.cell]!;
    const t = hero.hop;
    const { group } = hero.piece;
    group.position.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + Math.sin(t * Math.PI) * 0.34 * b.size, a.z + (b.z - a.z) * t);
    group.scale.setScalar(a.size + (b.size - a.size) * t);
    group.rotation.set(0, b.turn * 0.45, hero.tilt.value * 0.3);
  };
  heroes.forEach(placeHero);

  return {
    air: { slot: 'accent', tone: 0.28, from: 13, to: 37, max: 0.62 },
    lamp,
    shadow: 1,
    update({ dt, time, onTwos, gaze }) {
      night.value = clamp(dusk.step(dt), 0, 1);
      gate.step(dt);
      poseGate();
      for (const die of dice) {
        if (die.turn.settled && die.height === 0 && die.speed === 0) continue;
        die.turn.step(dt);
        die.height += die.speed * dt;
        die.speed -= 17 * dt;
        if (die.height <= 0) {
          die.height = 0;
          die.speed = die.speed < -1.6 ? -die.speed * 0.42 : 0;
        }
        poseDie(die);
      }
      windows.setGlow(night.value);
      if (!onTwos) return;

      // La luce sta sotto la lanterna e ne segue il dondolio, molto più largo sul tavolo che lassù.
      if (lantern) lantern.getWorldPosition(p);
      const swing = reducedMotion ? 0 : Math.sin(time * 0.9) * 0.45;
      lamp.at[0] = p.x * 1.6 + swing;
      lamp.at[2] = -0.8 + (reducedMotion ? 0 : Math.sin(time * 0.67 + 1) * 0.3);
      lamp.radius = 6.2 + night.value * 11;
      const u = materials.uniforms;
      day.copy(u.bands.lit[slotIndex('accent')]!).lerp(p.set(1, 1, 1), 0.23);
      dark.copy(u.bands.lit[slotIndex('body')]!).multiplyScalar(0.35);
      u.air.value.copy(day).lerp(dark, night.value);
      u.airRange.value.set(13 - night.value * 4, 37 - night.value * 12, 0.62 + night.value * 0.26);

      const drift = reducedMotion ? 0 : time;
      clouds.forEach(({ piece, x, speed }, i) => {
        const wide = 34;
        piece.group.position.x = ((((x + drift * speed + wide / 2) % wide) + wide) % wide) - wide / 2 + gaze.x * 0.3;
        piece.group.rotation.z = reducedMotion ? 0 : Math.sin(time * 0.6 + i * 1.7) * 0.03;
      });
      for (const wing of wings) wing.group.rotation.y += 0;
    },
    onEvent(event) {
      if (event.type === 'rim') dusk.target = event.power > 1 ? 1 : 0;
    },
    onTap(name) {
      const die = dice.find(({ piece }) => piece.group.name === name);
      if (die) roll(die);
      else if (name === 'castello') {
        gate.target = gate.target > 0.5 ? 0 : 1;
        emit({ type: 'sfx', id: 'plate_slide', gain: 0.5 });
      }
    },
  };
}

// ------------------------------------------------------------------ modellini

/** Il castello: pareti di cartone, tetti d'ambra, linguette incollate alla base. */
function buildCastle(target: SetPiece, seed: () => number): void {
  const KRAFT = 0.44;
  const wall = (geometry: THREE.BufferGeometry, place: SetPlacement): void => void target.add(geometry, 'tint3', { ...place, tone: KRAFT + (place.tone ?? 0) });
  /** Merli lungo una linea, tutti con lo stesso segno del muro. */
  const merlons = (from: Vec3, to: Vec3, count: number, size: number, outline: number, tone = 0): void => {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / (count - 1);
      wall(box(size, size, size, 0), { at: [from[0] + (to[0] - from[0]) * t, from[1] + size / 2, from[2] + (to[2] - from[2]) * t], outline, tone });
    }
  };
  // Mura
  for (const side of [-1, 1]) {
    const id = seed();
    wall(box(0.95, 0.78, 0.14, 0), { at: [side * 0.98, 0.39, 1.2], outline: id });
    merlons([side * 0.62, 0.78, 1.2], [side * 1.18, 0.78, 1.2], 3, 0.14, id);
    const flank = seed();
    wall(box(0.14, 0.78, 2.1, 0), { at: [side * 1.5, 0.39, 0.15], outline: flank, tone: -0.06 });
    merlons([side * 1.5, 0.78, -0.7], [side * 1.5, 0.78, 0.8], 5, 0.14, flank, -0.06);
  }
  // Portone: la facciata è un foglio con l'arco ritagliato
  const arch: Point[] = [[-0.56, 0], [-0.27, 0], [-0.27, 0.46]];
  for (let i = 1; i < 9; i++) arch.push([-Math.cos((i / 9) * Math.PI) * 0.27, 0.46 + Math.sin((i / 9) * Math.PI) * 0.27]);
  arch.push([0.27, 0.46], [0.27, 0], [0.56, 0]);
  const steps = 7;
  for (let i = 0; i < steps; i++) {
    const [a, b] = [0.56 - (i / steps) * 1.12, 0.56 - ((i + 1) / steps) * 1.12];
    const y = i % 2 ? 1.2 : 1.34;
    arch.push([a, y], [b, y]);
  }
  wall(extrude(arch, 0.4, 0), { at: [0, 0, 1.26] });
  target.add(box(0.6, 0.8, 0.05, 0), 'rubber', { at: [0, 0.4, 1.1] });
  for (let i = -2; i <= 2; i++) target.add(box(0.025, 0.26, 0.025, 0), 'gunmetal', { at: [i * 0.1, 0.6, 1.4], outline: 41 });
  target.add(box(0.52, 0.025, 0.03, 0), 'gunmetal', { at: [0, 0.52, 1.4], outline: 41 });
  // Mastio
  const keep = seed();
  wall(box(1.25, 1.85, 1, 0), { at: [0.2, 0.92, -0.18], outline: keep, tone: 0.04 });
  merlons([-0.34, 1.85, 0.24], [0.74, 1.85, 0.24], 5, 0.16, keep, 0.04);
  merlons([-0.34, 1.85, -0.6], [0.74, 1.85, -0.6], 5, 0.16, keep, 0.04);
  // Torri tonde col tetto a cono
  const tower = (x: number, z: number, r: number, h: number, roof: SlotName, cone: number): void => {
    const id = seed();
    wall(cylinder(r, r * 1.04, h, 18, 0), { at: [x, h / 2, z], outline: id });
    wall(cylinder(r * 1.22, r * 1.12, 0.2, 18, 0), { at: [x, h + 0.08, z], tone: 0.08 });
    target.add(new THREE.ConeGeometry(r * 1.48, cone, 18), roof, { at: [x, h + 0.18 + cone / 2, z], tone: -0.02 });
    target.add(box(0.03, 0.42, 0.03, 0), 'rubber', { at: [x, h + 0.18 + cone + 0.16, z], outline: id + 9000 });
    target.add(extrude([[0, 0], [0, 0.2], [0.34, 0.1]], 0.02, 0), 'signal', { at: [x + 0.015, h + cone + 0.32, z] });
  };
  tower(-1.5, 1.2, 0.33, 1.32, 'secondary', 0.72);
  tower(1.5, 1.2, 0.33, 1.32, 'secondary', 0.72);
  tower(0.92, -0.5, 0.3, 2.38, 'secondary', 0.84);
  tower(-0.88, -0.6, 0.25, 1.86, 'copper', 0.64);
}

/** Una matita esagonale: la punta è nell'origine, il fusto va verso le x negative. Il legno si scopre a festoni, come con un temperino vero. */
function buildPencil(target: SetPiece, slot: SlotName): void {
  const R = 0.26;
  const CONE = 0.95;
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
  target.add(new THREE.ConeGeometry(R, CONE, 24, 1, true).rotateZ(-Math.PI / 2).translate(-CONE / 2, 0, 0), 'cream', { tone: -0.12 });
  target.add(new THREE.ConeGeometry(R * 0.27, CONE * 0.262, 16).rotateZ(-Math.PI / 2).translate(-CONE * 0.129, 0, 0), 'rubber');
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
    target.add(extrude([[-0.03, 0], [0.03, 0], [0.12, 0.1], [0.06, 0.22], [-0.08, 0.24], [-0.16, 0.12]], 0.05, 0), 'secondary', { at: [0, 0.86, -0.02], rot: [0, Math.PI / 2, 0] });
    target.add(cylinder(0.15, 0.15, 0.04, 20, 0.01), 'steel', { at: [-0.17, 0.36, 0.13], rot: [Math.PI / 2, 0, 0.3] });
    target.add(new THREE.SphereGeometry(0.05, 10, 8), 'secondary', { at: [-0.17, 0.36, 0.16] });
    target.add(box(0.045, 0.46, 0.02, 0), 'steel', { at: [0.25, 0.66, 0.05], rot: [0, 0, -0.22] });
    target.add(box(0.17, 0.035, 0.04, 0), 'secondary', { at: [0.2, 0.43, 0.05], rot: [0, 0, -0.22] });
  } else if (name === 'mago') {
    target.add(cylinder(0.25, 0.25, 0.025, 24, 0), 'gunmetal', { at: [0, 0.8, -0.01], rot: [-0.08, 0, 0], tone: -0.12, outline: 6 });
    target.add(softLathe([[0.15, 0], [0.11, 0.14], [0.05, 0.32], [0, 0.42]], 16), 'gunmetal', { at: [0, 0.8, -0.01], rot: [-0.14, 0, 0.12], tone: -0.12, outline: 6 });
    target.add(softLathe([[0, -0.24], [0.05, -0.16], [0.1, 0], [0.06, 0.04], [0, 0.05]], 12), 'chalk', { at: [0, 0.65, 0.1], scale: [1, 1, 0.6] });
    target.add(cylinder(0.018, 0.018, 0.86, 8, 0), 'tint3', { at: [0.24, 0.5, 0.06], rot: [0, 0, -0.06] });
    target.add(new THREE.SphereGeometry(0.065, 12, 10), 'glow', { at: [0.266, 0.96, 0.06], glow: 0.6 });
  } else if (name === 'chierica') {
    target.add(new THREE.SphereGeometry(0.17, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), 'chalk', { at: [0, 0.725, -0.03], tone: -0.08 });
    target.add(torus(0.2, 0.02, Math.PI * 2, 28), 'secondary', { at: [0, 0.82, -0.14] });
    target.add(box(0.07, 0.24, 0.02, 0), 'secondary', { at: [0, 0.32, 0.17], rot: [-0.24, 0, 0], outline: 7 });
    target.add(box(0.17, 0.06, 0.02, 0), 'secondary', { at: [0, 0.36, 0.165], rot: [-0.24, 0, 0], outline: 7 });
  } else {
    target.add(new THREE.SphereGeometry(0.175, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), 'tint2', { at: [0, 0.725, -0.035], tone: -0.14, outline: 8 });
    target.add(new THREE.ConeGeometry(0.1, 0.24, 12), 'tint2', { at: [0, 0.88, -0.1], rot: [-0.75, 0, 0], tone: -0.14, outline: 8 });
    target.add(torus(0.32, 0.018, Math.PI * 0.9, 20), 'tint3', { at: [-0.08, 0.42, -0.12], rot: [0, 0, Math.PI * 0.55], tone: 0.2 });
    target.add(box(0.03, 0.2, 0.02, 0), 'steel', { at: [0.2, 0.42, 0.12], rot: [0, 0, -0.5] });
  }
}
