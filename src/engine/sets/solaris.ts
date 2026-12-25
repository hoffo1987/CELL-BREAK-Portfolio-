import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  dot,
  exp,
  float,
  Fn,
  fract,
  hash,
  instanceIndex,
  int,
  length,
  max,
  mix,
  mrt,
  normalize,
  normalView,
  normalWorld,
  packNormalToRGB,
  positionGeometry,
  positionLocal,
  positionView,
  positionWorld,
  screenSize,
  screenUV,
  sin,
  smoothstep,
  step,
  uniform,
  uniformArray,
  userData,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { circlePoints, cylinder, extrude, softLathe } from '../artifacts/kit';
import { CUT_TAN } from '../celComposer';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../celPipeline';
import { type SlotName, slotIndex } from '../palette';
import { clamp, random, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * SOLARIS FRACTA, "Il ponte delle campane": siamo sul ponte, che piega verso la torre tra sette cavalletti gemelli
 * dell'oggetto. Sotto, un mare di nubi diventate quarzo; davanti, in controluce, il sole rotto in schegge.
 * Suonare finisce il disegno: ogni lanterna accesa dipinge il suo tondo di foglio nero, e con tutte e otto il sole si ricompone.
 */

const TAU = Math.PI * 2;
const DECK = -2.2;
/** Metri di ponte: comincia dietro a chi guarda, anche da un telefono, dove la camera sta quasi al doppio. Finisce alla torre. */
const START = -15;
const END = 32.4;
/** Da qui parte la posa delle pietre, appena fuori dall'inquadratura larga. */
const NEAR = -3.6;
/** Il sole: centro e raggio in unità mondo. L'orlo in alto resta sopra al titolo: è lì che si legge che è un disco. */
const SUN = { x: 0.3, y: 1, z: -28.6, r: 10.3 } as const;
/** Il punto in cui il sole è stato colpito, in frazioni di raggio. */
const HIT: Point = [0.13, -0.16];
/** Da dove arriva la luce sulle pietre: dietro a tutto, ma abbastanza alta da accendere i piani. */
const BACKLIGHT = new THREE.Vector3(0.4, 13, -25);
/** Distanza della camera a riposo dal piano dell'oggetto. */
const EYE = 7.1;
/** Metà altezza dello schermo sul piano del cielo, a z = -31: l'unità delle sue coordinate. */
const SKY_HALF = (EYE + 31) * Math.tan((19 * Math.PI) / 180);

/**
 * Cavalletti: metro del ponte e mezza luce tra i montanti. Le misure vengono dall'inquadratura: il primo sta nascosto dietro
 * l'oggetto, la campana del secondo pende intera nella finestra libera alla sua destra, le altre sfilano nel retino.
 */
const GATES = [[5.2, 1.55], [12.6, 1.92], [15.3, 1.95], [17.8, 1.92], [20.1, 1.85], [22.1, 1.75], [23.9, 1.7]] as const;
/** Lanterne: metro del ponte e lato, da chi guarda verso la torre. È l'ordine in cui le note le accendono. */
const LAMPS = [[2.9, -1], [2.4, 1], [5, 1], [15, 1], [15.4, -1], [18.4, -1], [19.6, 1], [24, -1]] as const;
const RIPPLES = 4;
const EMBERS = 340;
/** Quante pagine si vedono di solito, da 0 a 1: il resto aspetta le tre note di fila. */
const CALM = 0.38;

/** `bronze_bell` a velocità 1 è un La diesis: queste sono le note dell'oggetto, e la scala delle campane del ponte. */
const NOTES = { mi: 0.7076, sol: 0.8415, la: 0.9445 } as const;
const CHIME = [0.7076, 0.8415, 0.9445, 1.0602, 1.2608, 1.4152, 1.683] as const;

type Point = readonly [number, number];
type Rig = readonly [number, number, number, number];
type Note = keyof typeof NOTES;
type Random = (min?: number, max?: number) => number;

/** I nodi di TSL perdono il tipo a ogni passaggio: qui si dichiara cosa ne esce. */
const asFloat = (node: unknown): FloatNode => node as FloatNode;
const asVec2 = (node: unknown): Vec2Node => node as Vec2Node;
const asVec3 = (node: unknown): Vec3Node => node as Vec3Node;
const asVec4 = (node: unknown): Vec4Node => node as Vec4Node;

// ------------------------------------------------------------------ il tracciato

const ease = (from: number, to: number, x: number): number => {
  const t = clamp((x - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

const PACE = 0.05;
/** Il ponte visto dall'alto, un passo ogni cinque centimetri: piega a destra, poi torna indietro verso la torre. */
const TRACK = (() => {
  const steps: { x: number; z: number; yaw: number }[] = [];
  let x = 0;
  let z = 0;
  for (let i = 0; i <= 720; i++) {
    const s = i * PACE;
    const yaw = 0.6 * ease(1, 9, s) + 0.32 * ease(9, 21, s) - 2.2 * ease(23.6, 29, s);
    steps.push({ x, z, yaw });
    x += Math.sin(yaw) * PACE;
    z -= Math.cos(yaw) * PACE;
  }
  return steps;
})();

/** Un punto del ponte: dove sta, da che parte va, metà larghezza. In fondo le cose sono un po' più piccole del vero: il ponte sembra più lungo. */
function road(s: number): { x: number; y: number; z: number; yaw: number; wide: number; scale: number } {
  const at = TRACK[clamp(Math.round(s / PACE), 0, TRACK.length - 1)]!;
  const down = s < 2 ? 0 : s < 4 ? (s - 2) ** 2 / 4 : s - 3;
  return {
    x: at.x,
    y: DECK - 0.1 * down,
    z: s < 0 ? -s : at.z,
    yaw: at.yaw,
    wide: 3.45 - 0.95 * ease(1, 8, s) - 0.95 * ease(8, END, s),
    scale: 1 - 0.32 * ease(6, 24, s),
  };
}

/** Dalle coordinate del ponte (metri, di lato, in alto) al mondo. */
function spot(s: number, u: number, v: number): THREE.Vector3 {
  const { x, y, z, yaw } = road(s);
  return new THREE.Vector3(x + Math.cos(yaw) * u, y + v, z + Math.sin(yaw) * u);
}

// ------------------------------------------------------------------ cava

interface Paint {
  slot: SlotName;
  seed: number;
  tone?: number;
  /** Valore già deciso per questa faccia: luce per quarzo e sole, che cos'è per il resto. */
  light?: number;
}

const STILL: Rig = [0, 0, 0, 0];
const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();

/**
 * Dove si tagliano pietre, cristalli e schegge: facce piane una per una, fuse in una mesh sola. `aRig` porta allo shader
 * ciò che serve per muoverle.
 */
class Quarry {
  private readonly at: number[] = [];
  private readonly normal: number[] = [];
  private readonly cel: number[] = [];
  private readonly rig: number[] = [];

  /** Faccia convessa, vertici in senso antiorario visti da fuori. */
  face(points: readonly THREE.Vector3[], { slot, seed, tone = 0, light = 0 }: Paint, rig: Rig | ((point: THREE.Vector3, i: number) => Rig) = STILL): this {
    const n = normalOf(points);
    const index = slotIndex(slot);
    for (let i = 2; i < points.length; i++) {
      for (const k of [0, i - 1, i]) {
        const p = points[k]!;
        this.at.push(p.x, p.y, p.z);
        this.normal.push(n.x, n.y, n.z);
        this.cel.push(index, seed, light, tone);
        this.rig.push(...(typeof rig === 'function' ? rig(p, k) : rig));
      }
    }
    return this;
  }

  /** Un solido già pronto. Viene consumato. */
  solid(source: THREE.BufferGeometry, slot: SlotName, seed: number, place: SetPlacement & { rig?: Rig; light?: number } = {}): this {
    const { at = [0, 0, 0], rot = [0, 0, 0], scale = 1, tone = 0, rig = STILL, light = 0 } = place;
    const size = typeof scale === 'number' ? ([scale, scale, scale] as const) : scale;
    const geometry = source.index ? source.toNonIndexed() : source;
    geometry.applyMatrix4(matrix.compose(new THREE.Vector3(...at), quaternion.setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...size)));
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const index = slotIndex(slot);
    for (let i = 0; i < position.count; i++) {
      this.at.push(position.getX(i), position.getY(i), position.getZ(i));
      this.normal.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      this.cel.push(index, seed, light, tone);
      this.rig.push(...rig);
    }
    source.dispose();
    geometry.dispose();
    return this;
  }

  /** Fonde tutto in una mesh dentro al gruppo dato. */
  into(group: THREE.Group, material: THREE.Material): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    for (const [name, data, size] of [['position', this.at, 3], ['normal', this.normal, 3], ['aCel', this.cel, 4], ['aRig', this.rig, 4]] as const) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
    }
    const mesh = new THREE.Mesh(geometry, material);
    group.add(mesh);
    return mesh;
  }
}

function normalOf(points: readonly THREE.Vector3[]): THREE.Vector3 {
  const n = new THREE.Vector3();
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    n.x += (a.y - b.y) * (a.z + b.z);
    n.y += (a.z - b.z) * (a.x + b.x);
    n.z += (a.x - b.x) * (a.y + b.y);
  });
  return n.normalize();
}

/** Quanta luce del sole prende una faccia, -1..1. */
const sunlight = (points: readonly THREE.Vector3[]): number => normalOf(points).dot(BACKLIGHT.clone().sub(points[0]!).normalize());

const flat = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
  const loose = geometry.index ? geometry.toNonIndexed() : geometry;
  loose.computeVertexNormals();
  return loose;
};
const block = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
/** Tronco di piramide a base quadrata: raggi = mezzo lato in basso e in alto. */
const four = (low: number, high: number, h: number): THREE.BufferGeometry =>
  flat(new THREE.CylinderGeometry(high * Math.SQRT2, low * Math.SQRT2, h, 4, 1).rotateY(Math.PI / 4));
const six = (low: number, high: number, h: number): THREE.BufferGeometry => flat(new THREE.CylinderGeometry(high, low, h, 6, 1));

// ------------------------------------------------------------------ ponte

/** Muretto e copertina dei parapetti, visti di taglio: di lato rispetto al bordo, in alto dal lastricato. */
const WALL: readonly Point[] = [[-0.15, -0.3], [0.17, -0.3], [0.17, 0.42], [-0.15, 0.42]];
const COPING: readonly Point[] = [[-0.23, 0.42], [0.25, 0.42], [0.25, 0.53], [0.18, 0.6], [-0.16, 0.6], [-0.23, 0.53]];

/** L'anima del muro, più stretta: nelle fughe si vede malta, non ciò che c'è dietro. */
const CORE: readonly Point[] = [[-0.11, -0.3], [0.13, -0.3], [0.13, 0.55], [-0.11, 0.55]];

/** Un concio di parapetto: la sezione tirata lungo il ponte. */
function course(stone: Quarry, section: readonly Point[], side: number, from: number, to: number, paint: Paint, rig: Rig): void {
  const ring = (s: number): THREE.Vector3[] => {
    const { wide } = road(s);
    const points = section.map(([u, v]) => spot(s, side * (wide + u), v));
    return side > 0 ? points : points.reverse();
  };
  const near = ring(from);
  const far = ring(to);
  stone.face(near, paint, rig);
  near.forEach((a, i) => {
    const j = (i + 1) % near.length;
    stone.face([a, far[i]!, far[j]!, near[j]!], paint, rig);
  });
}

/** Una lastra del pavimento, in metri di ponte: angoli smussati a caso, bordo consumato, niente fondo. */
function slab(stone: Quarry, corners: readonly Point[], v: number, cuts: readonly number[], paint: Paint, rig: Rig): void {
  const outline: Point[] = [];
  corners.forEach((c, i) => {
    const before = corners[(i + corners.length - 1) % corners.length]!;
    const after = corners[(i + 1) % corners.length]!;
    const cut = cuts[i]!;
    outline.push([c[0] + (before[0] - c[0]) * cut, c[1] + (before[1] - c[1]) * cut], [c[0] + (after[0] - c[0]) * cut, c[1] + (after[1] - c[1]) * cut]);
  });
  const middle = outline.reduce<[number, number]>((sum, p) => [sum[0] + p[0] / outline.length, sum[1] + p[1] / outline.length], [0, 0]);
  const ring = (shrink: number, lift: number): THREE.Vector3[] =>
    outline.map(([u, s]) => spot(middle[1] + (s - middle[1]) * shrink, middle[0] + (u - middle[0]) * shrink, v + lift));
  const top = ring(0.93, 0);
  const edge = ring(1, -0.05);
  const foot = ring(1, -0.22);
  stone.face(top, paint, rig);
  top.forEach((_, i) => {
    const j = (i + 1) % top.length;
    stone.face([edge[i]!, edge[j]!, top[j]!, top[i]!], paint, rig);
    stone.face([foot[i]!, foot[j]!, edge[j]!, edge[i]!], paint, rig);
  });
}

// ------------------------------------------------------------------ campane e cavalletti

/** Il profilo della campana grande dell'oggetto, con meno punti. */
const BELL: readonly Point[] = [
  [0, -0.9], [0.7, -0.98], [0.8, -1.02], [0.885, -0.92], [0.84, -0.84], [0.74, -0.7], [0.655, -0.5], [0.59, -0.24],
  [0.545, 0.06], [0.515, 0.36], [0.485, 0.58], [0.42, 0.76], [0.31, 0.89], [0.16, 0.95], [0, 0.96],
];

/** Il giogo ad arco dell'oggetto: un tronco più grosso in mezzo. */
function yoke(half: number): THREE.BufferGeometry {
  const points: [number, number][] = [];
  const N = 12;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * 2 - 1;
    points.push([t * (half + 0.3), -0.1 + (1 - t * t) * 0.2]);
  }
  for (let i = N; i >= 0; i--) {
    const t = (i / N) * 2 - 1;
    points.push([t * (half + 0.3), 0.18 + (1 - t * t) * 0.56]);
  }
  return extrude(points, 0.42, 0.04);
}

// ------------------------------------------------------------------ quarzo

interface Shaft {
  x: number;
  z: number;
  r: number;
  top: number;
  sides: number;
  turn: number;
  /** Quanto pende la faccia in cima, sui due assi. */
  lean: Point;
  /** Altezza della punta sopra la spalla: 0 = tagliato netto. */
  tip: number;
  /** Di quanto la cima è spostata rispetto al piede. */
  slant: number;
  tone: number;
}

const FOOT = -13;

/** Una colonna di quarzo: prisma, spalla smussata che prende il controluce, faccia inclinata o punta. */
function raise(sea: Quarry, shaft: Shaft, seed: number, rnd: Random): void {
  const { x, z, r, top, sides, turn, lean, tip, slant, tone } = shaft;
  const spokes = Array.from({ length: sides }, (_, k) => ({ a: turn + ((k + rnd(-0.18, 0.18)) / sides) * TAU, r: r * rnd(0.9, 1.08) }));
  const ring = (scale: number, lift: number, isFoot: boolean): THREE.Vector3[] =>
    spokes.map(({ a, r: reach }) => {
      const px = Math.cos(a) * reach * scale;
      const pz = -Math.sin(a) * reach * scale;
      return new THREE.Vector3(x + px + (isFoot ? 0 : slant), (isFoot ? FOOT : top + px * lean[0] + pz * lean[1]) + lift, z + pz);
    });
  const foot = ring(1, 0, true);
  const shoulder = ring(1, 0, false);
  const paint = (points: readonly THREE.Vector3[], bonus = 0): Paint => ({ slot: 'accent', seed, tone, light: sunlight(points) + bonus });
  // `aRig`: centro in pianta, posizione di traverso sulla faccia, metri sotto la spalla (-1 = corona, -2 = piano in cima).
  const wall = (_: THREE.Vector3, i: number): Rig => [x, z, i === 1 || i === 2 ? 1 : 0, i < 2 ? top - FOOT : 0];
  const crown: Rig = [x, z, 0.5, -1];
  const roof: Rig = [x, z, 0.5, -2];
  const next = (k: number): number => (k + 1) % sides;
  shoulder.forEach((_, k) => {
    const side = [foot[k]!, foot[next(k)]!, shoulder[next(k)]!, shoulder[k]!];
    sea.face(side, paint(side), wall);
  });
  if (tip > 0) {
    const apex = new THREE.Vector3(x + slant * 1.1 + r * lean[0], top + tip, z + r * lean[1]);
    shoulder.forEach((_, k) => {
      const facet = [shoulder[k]!, shoulder[next(k)]!, apex];
      sea.face(facet, paint(facet), roof);
    });
    return;
  }
  const table = ring(0.8, r * 0.16, false);
  shoulder.forEach((_, k) => {
    const facet = [shoulder[k]!, shoulder[next(k)]!, table[next(k)]!, table[k]!];
    sea.face(facet, paint(facet), crown);
  });
  sea.face(table, paint(table), roof);
}

/** Una nube: centro in pianta, semiassi, quota della cima e del piede. */
type Cloud = readonly [x: number, z: number, rx: number, rz: number, top: number, foot: number];

/** Le colonne di una nube: una cupola grande e quattro più piccole attorno, a gradini come una scogliera. */
function billow([cx, cz, rx, rz, top, foot]: Cloud, pitch: number, rnd: Random): Shaft[] {
  const high = top - foot;
  const lobes = [[0, 0, 1, 1], [-0.62, 0.12, 0.56, 0.62], [0.6, 0.05, 0.6, 0.54], [-0.2, 0.55, 0.62, 0.42], [0.36, 0.5, 0.46, 0.36]] as const;
  const shafts: Shaft[] = [];
  const rows = Math.ceil((rz * 2) / (pitch * 0.86));
  for (let row = 0; row <= rows; row++) {
    const z = cz + rz - row * pitch * 0.86;
    for (let x = cx - rx * 1.25 + (row % 2) * pitch * 0.5; x < cx + rx * 1.25; x += pitch) {
      const [px, pz] = [x + rnd(-0.12, 0.12) * pitch, z + rnd(-0.12, 0.12) * pitch];
      let height = 0;
      for (const [lx, lz, size, tall] of lobes) {
        const d = ((px - cx - lx * rx) / (rx * size)) ** 2 + ((pz - cz - lz * rz) / (rz * size)) ** 2;
        if (d < 1) height = Math.max(height, high * tall * Math.sqrt(1 - d));
      }
      if (height < 0.12) continue;
      const stepped = foot + Math.round((height + rnd(-0.18, 0.18)) / 0.4) * 0.4;
      const isPoint = rnd() < 0.16;
      const r = pitch * rnd(0.55, 0.62);
      const [turn, lean] = [rnd(-0.2, 0.2) + Math.PI / 6, [rnd(-0.16, 0.16), rnd(-0.3, -0.04)] as const];
      shafts.push({ x: px, z: pz, r, top: stepped, sides: 6, turn, lean, tip: isPoint ? r * rnd(1, 1.8) : 0, slant: 0, tone: rnd(-0.1, 0.1) });
    }
  }
  return shafts;
}

// ------------------------------------------------------------------ sole

const area = (points: readonly Point[]): number =>
  Math.abs(points.reduce((sum, a, i) => sum + a[0] * points[(i + 1) % points.length]![1] - points[(i + 1) % points.length]![0] * a[1], 0)) / 2;

const centre = (points: readonly Point[]): Point => {
  let [x, y, twice] = [0, 0, 0];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const cross = a[0] * b[1] - b[0] * a[1];
    x += (a[0] + b[0]) * cross;
    y += (a[1] + b[1]) * cross;
    twice += cross;
  });
  return [x / (3 * twice), y / (3 * twice)];
};

/** Taglia un poligono convesso con una retta: le due parti, se ci sono. */
function split(points: readonly Point[], through: Point, angle: number): Point[][] {
  const [nx, ny] = [-Math.sin(angle), Math.cos(angle)];
  const height = (p: Point): number => (p[0] - through[0]) * nx + (p[1] - through[1]) * ny;
  const parts: [Point[], Point[]] = [[], []];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const [ha, hb] = [height(a), height(b)];
    parts[ha >= 0 ? 0 : 1].push(a);
    if (ha >= 0 === hb >= 0) return;
    const t = ha / (ha - hb);
    const cut: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    parts[0].push(cut);
    parts[1].push(cut);
  });
  return parts.filter((part) => part.length > 2 && area(part) > 0.004);
}

/** Un disco di raggio 1 colpito in un punto: crepe a raggiera, poi le schegge grandi si spezzano di traverso. */
function shatter(rnd: Random): Point[][] {
  const first = 0.5;
  const side = (p: Point): number => Math.sign((p[1] - HIT[1]) * Math.cos(first) - (p[0] - HIT[0]) * Math.sin(first));
  let pieces = split(circlePoints(1, 72), HIT, first);
  const crack = (angle: number, which: number, slip: number): void => {
    const through: Point = [HIT[0] + Math.cos(first) * slip, HIT[1] + Math.sin(first) * slip];
    pieces = pieces.flatMap((piece) => (side(centre(piece)) === which ? split(piece, through, angle) : [piece]));
  };
  for (const [angle, slip] of [[1.12, 0.05], [1.72, -0.06], [2.36, 0.02], [2.98, -0.1]] as const) crack(angle, 1, slip);
  for (const [angle, slip] of [[1.02, -0.04], [1.5, 0.1], [2.1, 0], [2.72, 0.07]] as const) crack(angle, -1, slip);
  // Le rotture di traverso stanno più fitte vicino al colpo.
  for (let turn = 0; turn < 3; turn++) {
    pieces = pieces.flatMap((piece) => {
      const c = centre(piece);
      const [dx, dy] = [c[0] - HIT[0], c[1] - HIT[1]];
      if (area(piece) < 0.1 + Math.hypot(dx, dy) * 0.09) return [piece];
      const slide = rnd(-0.16, 0.1);
      return split(piece, [c[0] + dx * slide, c[1] + dy * slide], Math.atan2(dy, dx) + Math.PI / 2 + rnd(-0.55, 0.55));
    });
  }
  return pieces;
}

/** Il poligono rientrato di una misura uguale su ogni lato. */
function inset(points: readonly Point[], by: number): Point[] {
  const inward = (from: Point, to: Point): Point => {
    const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
    return [-(to[1] - from[1]) / l, (to[0] - from[0]) / l];
  };
  return points.map((p, i) => {
    const m = inward(points[(i + points.length - 1) % points.length]!, p);
    const n = inward(p, points[(i + 1) % points.length]!);
    const k = by / Math.max(0.35, 1 + m[0] * n[0] + m[1] * n[1]);
    return [p[0] + (m[0] + n[0]) * k, p[1] + (m[1] + n[1]) * k];
  });
}

// ------------------------------------------------------------------ set

export function create({ kit, materials, emit, reducedMotion }: SetContext): HubSet {
  const rnd = random(8044);
  const seed = (): number => kit.nextSeed();
  const palette = materials.uniforms;

  const lampSeats = LAMPS.map(([s, side]) => {
    const { wide, scale, yaw } = road(s);
    return { at: spot(s, side * wide, 0.64 * scale), scale: scale * 1.16, yaw };
  });
  const bellSeats = GATES.map(([s]) => spot(s, 0, 2.2 * road(s).scale));

  // ---------------------------------------------------------------- stati che gli shader leggono
  const vectors = (count: number): THREE.Vector4[] => Array.from({ length: count }, () => new THREE.Vector4());
  /** Lanterne: posizione, e in `w` quanta luce fanno. */
  const lampValues = lampSeats.map(({ at, scale }) => new THREE.Vector4(at.x, at.y + 0.3 * scale, at.z, 0));
  const lamps = uniformArray(lampValues, 'vec4');
  /** Fiammate: quanto escono dal tetto della lanterna. */
  const leapValues = vectors(LAMPS.length);
  const leaps = uniformArray(leapValues, 'vec4');
  /** Cerchi d'aria come li vede l'occhio: direzione del centro, raggio, forza. Li sentono schegge e quarzo. */
  const rippleValues = vectors(RIPPLES);
  const ripples = uniformArray(rippleValues, 'vec4');
  /** Gli stessi cerchi nel mondo: centro e raggio. */
  const hoopValues = vectors(RIPPLES);
  const hoops = uniformArray(hoopValues, 'vec4');
  /** Colonne di quarzo suonate: centro in pianta, alzata, quanto risuonano. */
  const struckValues = Array.from({ length: 3 }, () => new THREE.Vector4(99, 99, 0, 0));
  const struck = uniformArray(struckValues, 'vec4');
  /** Dove punta chi guarda, come direzione dall'occhio, e in `z` quanto è presente. */
  const look = uniform(new THREE.Vector3());
  /** 1 = sole intero. Rompendosi va sotto zero: le schegge schizzano oltre il loro posto e tornano. */
  const whole = uniform(0);
  const mended = asFloat(whole.clamp(0, 1));
  /** Con il sole intero ogni cosa in luce vira all'oro. */
  const gilded = (color: Vec3Node, amount: number): Vec3Node => asVec3(mix(color, kit.tone('secondary', 0.06), mended.mul(amount)));
  /** 0 = schegge ancora in volo, 1 = al loro posto. */
  const gather = uniform(1);
  /** Quanto è smontato l'oggetto: il sole si apre con lui. */
  const spread = uniform(0);
  /** Fin dove il ponte è posato, in metri. */
  const laid = uniform(END + 8);
  /** Un colpo che corre sul lastricato: dove, e quanto fa saltare le pietre. */
  const hop = uniform(new THREE.Vector2(-9, 0));
  /** Tempo delle braci, che può correre, e quante se ne vedono. */
  const flow = uniform(0);
  const swarm = uniform(CALM);
  /** Finestre accese della torre, dal basso, 0-1. */
  const awake = uniform(0);
  /** Il faro della torre: da che parte guarda, e quanto è aperto il fascio. */
  const beacon = uniform(new THREE.Vector2(0, 0));

  /** Un punto come lo vede l'occhio. Su un telefono, o smontando, la camera sta più indietro. */
  const eyeZ = asFloat(palette.back.add(EYE));
  const seeing = (p: Vec3Node): Vec2Node => asVec2(p.xy.div(eyeZ.sub(p.z)));
  /** Quanto il passaggio dei cerchi d'aria scuote un punto. */
  const shiver = (at: Vec2Node, thick: number): FloatNode => {
    let sum = asFloat(float(0));
    for (let i = 0; i < RIPPLES; i++) {
      const ripple = asVec4(ripples.element(i));
      const off = length(at.sub(ripple.xy)).sub(ripple.z).div(thick);
      sum = asFloat(sum.add(exp(off.mul(off).negate()).mul(ripple.w)));
    }
    return sum;
  };
  /** Su uno schermo stretto il ponte si stringe (`x`) e il sole rimpicciolisce (`y`): lanterne e torre restano in campo. */
  const fit = uniform(new THREE.Vector2(1, 1));
  const sunScale = asFloat(fit.y);

  /** 1 dove il foglio non è dipinto: a sinistra del taglio e nel retino a destra. Un pixel abbondante: il bordo del taglio è sfumato. */
  const beyond = (() => {
    const along = screenUV.x.sub(0.5).mul(screenSize.x.div(screenSize.y)).add(screenUV.y.sub(0.5).mul(CUT_TAN));
    return asFloat(max(step(along, palette.cut.x.add(float(1.5).div(screenSize.y))), step(palette.cut.y, along)).mul(step(palette.cut.w, 0.97)));
  })();
  const gold = kit.tone('secondary');
  const ember = asVec3(mix(kit.tone('accent', 0, 'mid'), kit.tone('secondary', 0, 'mid'), 0.35));

  /** Con il sole intero il disegno si finisce da solo: il raggio di un tondo che si allarga dal sole, in angoli d'occhio. */
  const dawn = uniform(0);
  /**
   * 1 dove il foglio sarebbe nero ma il disegno è già finito. Lo fanno due luci: il sole intero, su tutto, e la prima lanterna,
   * che sta proprio sul taglio e accendendosi apre un'iride di mare dipinto alla sua sinistra.
   */
  const unveiled = (() => {
    const eye = seeing(asVec3(positionWorld)).toVar();
    const lamp = asVec4(lamps.element(0));
    const nearLamp = step(length(eye.sub(seeing(asVec3(lamp.xyz)))).mul(eyeZ.add(LAMPS[0][0])), lamp.w.mul(1.22).sub(0.04));
    const nearSun = step(length(eye.sub(seeing(asVec3(vec3(SUN.x, SUN.y, SUN.z))))), dawn);
    return asFloat(max(nearLamp, nearSun).mul(beyond));
  })();
  /** Alfa per il compositore: 1, ma dove il disegno è già finito la china si alleggerisce. */
  const inked = (kept: FloatNode, strength = 0.34): FloatNode => asFloat(mix(float(1), float(strength), kept));
  const paperOf = (id: FloatNode): Vec4Node => asVec4(vec4(fract(id.mul(0.6180339)), fract(id.mul(0.7548776)), fract(id.mul(0.5698402)), 0));

  /**
   * Attorno alle lanterne: `pool` è la luce, a due gradini col bordo mosso dal pennello; `cover` è fin dove il disegno resta
   * dipinto, appena oltre la luce, così due tondi vicini si toccano. Accendendosi si allargano dalla fiamma.
   */
  const lampPool = (noise: FloatNode): { pool: FloatNode; cover: FloatNode } => {
    let pool = asFloat(float(0));
    let cover = asFloat(float(0));
    for (let i = 0; i < LAMPS.length; i++) {
      const lamp = asVec4(lamps.element(i));
      const reach = float(1).sub(length(positionWorld.sub(lamp.xyz).mul(vec3(1, 0.8, 1))).div(2.7 * lampSeats[i]!.scale)).add(noise.sub(0.5).mul(0.2)).toVar();
      const grown = reach.sub(float(1).sub(lamp.w).mul(1.25)).toVar();
      pool = asFloat(max(pool, smoothstep(0.02, 0.05, grown).add(smoothstep(0.4, 0.43, grown)).mul(0.5)));
      cover = asFloat(max(cover, step(-0.1, reach.sub(max(float(0.94).sub(lamp.w), 0).mul(1.4)))));
    }
    return { pool: asFloat(pool.toVar()), cover: asFloat(cover.toVar()) };
  };

  // ---------------------------------------------------------------- vernici
  interface Craft {
    /** La luce arriva dal sole in fondo; senza, è quella dell'oggetto. */
    backlit?: boolean;
    /** Lastre che si posano una dopo l'altra: `aRig` = metro del ponte, sfasamento, quanto saltano. */
    laying?: boolean;
    /** Vetri con la fiamma dentro: `aRig` = dove siamo sul vetro. */
    glazed?: boolean;
    /** Finestre che si accendono in fila. */
    windows?: boolean;
    /** Stoffa: `aRig` = quanto si muove, sfasamento, verso. */
    cloth?: boolean;
    /** Sotto una lanterna si schiarisce e basta: petrolio e oro mescolati farebbero grigio. */
    keepsHue?: boolean;
    /** Quanta aria prende in confronto al resto. */
    air?: number;
  }
  /**
   * La vernice di tutto ciò che è costruito. Dove arriva una lanterna il colore resta anche fuori dal taglio, con la china
   * ferma dell'oggetto: è la luce che finisce il disegno.
   */
  const craft = (name: string, options: Craft): THREE.MeshBasicNodeMaterial => {
    const cel = attribute<'vec4'>('aCel', 'vec4');
    const rig = attribute<'vec4'>('aRig', 'vec4');
    const slot = int(cel.x.add(0.5));
    const band = (bank: typeof palette.palLit, key: string): Vec3Node => asVec3(varying(materials.shift(asVec3(bank.element(slot)), asFloat(cel.w)), key));
    const [lit, mid, shade] = [band(palette.palLit, 'vCraftLit'), band(palette.palMid, 'vCraftMid'), band(palette.palShade, 'vCraftShade')];
    const id = asFloat(varying(cel.y, 'vCraftSeed'));
    // Senza fusione l'alfa arriva al compositore, che lo usa come forza della china.
    const material = new THREE.MeshBasicNodeMaterial({ blending: THREE.NoBlending, side: options.cloth ? THREE.DoubleSide : THREE.FrontSide });
    material.name = `solaris-${name}`;
    if (options.laying) {
      // Le lastre salgono una dopo l'altra, e a un colpo saltano nello stesso ordine.
      const due = laid.sub(rig.x).sub(rig.y).div(3).clamp(0, 1);
      const rise = float(1).sub(due).mul(float(1).sub(due)).mul(-5).add(sin(due.mul(Math.PI)).mul(0.24));
      const off = rig.x.sub(hop.x).div(1.6);
      material.positionNode = asVec3(positionLocal.add(vec3(0, rise.add(exp(off.mul(off).negate()).mul(hop.y).mul(rig.z)), 0)));
    }
    if (options.cloth) {
      const wave = sin(kit.time.mul(3.1).add(rig.y).sub(rig.x.mul(5))).mul(0.65).add(sin(kit.time.mul(5.3).add(rig.y.mul(2)).sub(rig.x.mul(9))).mul(0.35));
      material.positionNode = asVec3(positionLocal.add(vec3(rig.z, length(rig.zw).mul(0.3), rig.w).mul(wave.mul(rig.x))));
    }
    const [across, along] = [positionWorld.x.add(positionWorld.y.mul(0.7)), positionWorld.z.add(positionWorld.y.mul(0.4))];
    const noise = asVec4(kit.grain(asVec2(vec2(across, along).mul(0.13))).toVar());
    const { pool, cover } = lampPool(asFloat(noise.r));
    /** Sotto una lanterna ogni colore diventa fuoco: il chiaro oro, lo scuro brace. */
    const blaze = (color: Vec3Node, amount: number): Vec3Node => {
      const bright = smoothstep(0.05, 0.3, dot(color, vec3(0.2126, 0.7152, 0.0722)));
      return asVec3(mix(color, mix(ember, gold, bright), pool.mul(amount)));
    };
    let color: Vec3Node;
    if (options.backlit) {
      const fine = asVec4(kit.grain(asVec2(vec2(across.mul(0.33), positionWorld.z.add(positionWorld.y.mul(1.3)).mul(0.5)))).toVar());
      const toLight = normalize(vec3(BACKLIGHT.x, BACKLIGHT.y, BACKLIGHT.z).sub(positionWorld));
      // `light` = -1: il fondo delle fughe, dove il sole non arriva mai.
      const ndl = dot(normalize(normalWorld), toLight).add(noise.a.sub(0.5).mul(0.24)).sub(step(cel.z, -0.5).mul(2)).toVar();
      // Le ombre di pietra non sono mai solo blu: prendono il viola del cielo che hanno di fronte.
      const dim = mix(shade, kit.tone('accent', -0.2, 'shade'), 0.32);
      const isLit = smoothstep(0.37, 0.41, ndl);
      let toon = asVec3(mix(mix(dim, mix(mid, kit.tone('accent', -0.1, 'shade'), 0.2), smoothstep(-0.2, -0.16, ndl)), gilded(lit, options.laying ? 0.42 : 0.16), isLit));
      if (options.laying) {
        // Luce radente: strisce lunghe che puntano al sole, sopra le pietre.
        const ray = positionWorld.x.sub(SUN.x).div(positionWorld.z.sub(SUN.z)).toVar();
        const streak = kit.grain(asVec2(vec2(positionWorld.z.mul(0.018), ray.mul(1.5)))).g;
        const isTop = smoothstep(0.8, 0.9, normalWorld.y).mul(isLit);
        toon = asVec3(mix(toon, mix(toon, mix(gold, kit.tone('cream'), 0.5), 0.42), smoothstep(0.62, 0.68, streak).mul(isTop)));
        toon = asVec3(mix(toon, mix(toon, kit.tone('accent', -0.1, 'shade'), 0.5), smoothstep(0.4, 0.34, streak).mul(isTop)));
      }
      const washed = toon.mul(noise.r.sub(0.5).mul(0.16).add(fine.g.sub(0.5).mul(0.13)).add(1));
      const dry = mix(washed, vec3(1), smoothstep(0.7, 0.86, fine.g).mul(isLit).mul(0.08));
      const cast = mix(dry, dim.mul(0.7), materials.castShadow(asFloat(fine.g)).mul(0.8));
      const fired = blaze(asVec3(cast), 0.72);
      color = asVec3(mix(fired, materials.inAir(fired, asFloat(noise.r)), options.air ?? 1));
    } else {
      // Le lanterne prendono poco del proprio fuoco: devono restare le più scure attorno alla fiamma.
      const heat = options.glazed ? 0.35 : 1;
      const fired = (from: Vec3Node, amount: number): Vec3Node => (options.keepsHue ? asVec3(mix(from, lit, pool.mul(amount))) : blaze(from, amount * heat));
      color = asVec3(materials.painted(gilded(fired(lit, 0.4), 0.2), fired(mid, 0.42), fired(shade, 0.5), 0, 0.4).rgb);
    }
    let kept = asFloat(max(cover, unveiled));
    if (options.glazed) {
      const level = userData('level', 'float') as unknown as FloatNode;
      const isGlass = step(0.5, cel.z);
      const y = rig.y;
      const lick = rig.x.add(sin(kit.time.mul(9).add(id)).mul(0.16).add(sin(kit.time.mul(5.3).add(id.mul(3))).mul(0.12)).mul(y)).abs();
      const body = float(1).sub(y).mul(smoothstep(-0.08, 0.24, y)).mul(sin(kit.time.mul(7).add(id.mul(5))).mul(0.06).add(0.98));
      const backglow = mix(gold, mix(kit.tone('accent'), gold, 0.25), smoothstep(0.3, 1, y.add(rig.x.abs().mul(0.3))));
      const flame = mix(mix(backglow, kit.tone('secondary', 0.6), step(lick, body)), kit.tone('cream', 0.85), step(lick, body.mul(0.55)));
      const glint = smoothstep(0.1, 0.14, abs(rig.x.mul(0.5).add(y).sub(0.95)));
      const cold = mix(kit.tone('tint3', 0.62), mix(kit.tone('tint3', -0.06), kit.tone('tint3', 0.36), y), glint);
      color = asVec3(mix(color, mix(cold, flame, level), isGlass));
      kept = asFloat(max(kept, isGlass.mul(step(0.5, level))));
    }
    if (options.windows) {
      const isWindow = step(1.5, cel.z);
      const isLit = smoothstep(0, 0.04, awake.sub(cel.z.sub(2)));
      color = asVec3(mix(color, mix(kit.tone('tint3', -0.62), kit.tone('secondary', 0.25), isLit), isWindow));
      kept = asFloat(max(kept, isWindow.mul(isLit)));
    }
    // La china delle cose lontane è più leggera anche dove il disegno è finito.
    const far = smoothstep(4, 22, positionView.z.negate().sub(palette.back));
    material.colorNode = vec4(color, mix(float(1), mix(float(0.92), float(0.44), far), kept));
    material.mrtNode = mrt({ partId: paperOf(id), normal: vec4(packNormalToRGB(normalView), kept) });
    return kit.owns(material);
  };
  const stone = craft('lastricato', { backlit: true, laying: true });
  const masonry = craft('torre', { backlit: true, windows: true, air: 0.45 });
  const wood = craft('cavalletti', {});
  const metal = craft('lanterne', { glazed: true });
  const cloth = craft('stoffe', { cloth: true, keepsHue: true });
  const plumage = craft('passeri', { keepsHue: true });

  /**
   * Fiamme, braci, cerchi d'aria: ritagli pieni, ognuno col suo contorno. Dove il foglio è nero si dichiarano dipinti: la luce
   * non aspetta il taglio. Un velo lascerebbe passare la china di ciò che ha dietro, e si vedrebbe a pezzi.
   */
  const spark = (color: Vec3Node, position: Vec3Node, mask?: THREE.Node): THREE.MeshBasicNodeMaterial => {
    const material = new THREE.MeshBasicNodeMaterial({ blending: THREE.NoBlending, side: THREE.DoubleSide });
    material.colorNode = vec4(color, inked(beyond));
    material.positionNode = position;
    if (mask) material.maskNode = mask as typeof material.maskNode;
    material.mrtNode = mrt({ normal: vec4(0.5, 0.5, 1, beyond), partId: vec4(0.73, 0.21, 0.47, 0) });
    return kit.owns(material);
  };
  /** Tante copie mosse dallo shader. `seats` = un vec4 a testa, letto come `aSeat`. */
  const crowd = (geometry: THREE.BufferGeometry, material: THREE.Material, count: number, seats?: Float32Array): THREE.InstancedMesh => {
    if (seats) geometry.setAttribute('aSeat', new THREE.InstancedBufferAttribute(seats, 4));
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    const still = new THREE.Matrix4();
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, still);
    mesh.frustumCulled = false;
    return mesh;
  };

  // ---------------------------------------------------------------- cielo
  /** Il ponte arriva di lato alla torre: così se ne vedono la porta e il fianco acceso dal sole. */
  const TOWER = { turn: 0.45, at: spot(END, 0, 0).add(new THREE.Vector3(-1.5, 0, -0.5)) } as const;
  /** Quanto un punto del cielo sta nel fascio del faro: 0, 0,5 o 1. */
  const lit = (at: Vec2Node): FloatNode => {
    const lamp = vec2(fit.x.mul(TOWER.at.x), TOWER.at.y + 10.9).mul(eyeZ.add(31)).div(eyeZ.sub(TOWER.at.z)).div(SKY_HALF);
    const from = at.sub(lamp).toVar();
    const along = from.x.mul(beacon.x.cos()).add(from.y.mul(beacon.x.sin())).toVar();
    const across = abs(from.y.mul(beacon.x.cos()).sub(from.x.mul(beacon.x.sin())));
    const width = along.mul(0.24).add(0.04).mul(beacon.y).toVar();
    return asFloat(step(across, width).add(step(across, width.mul(0.55))).mul(0.5).mul(step(0, along)));
  };
  /** Dalle unità del piano del sole a quelle dello sfondo, che è più lontano. */
  const toSky = (EYE + 31) / (EYE - SUN.z) / SKY_HALF;
  const wine = asVec3(mix(kit.tone('accent', -0.64), kit.tone('tint3', -0.44), 0.5));
  const dark = asVec3(mix(kit.tone('accent', -0.78), kit.tone('tint3', -0.62), 0.55));
  const horizon = asVec3(mix(kit.tone('accent', 0.42), kit.tone('secondary', 0.3), 0.45));
  const sky = kit.sky({
    stops: [{ at: -1, slot: 'accent', tone: -0.1 }],
    over: (at) => {
      const grain = asVec4(kit.grain(asVec2(at.mul(vec2(0.2, 0.42)))).toVar());
      const fine = asVec4(kit.grain(asVec2(at.mul(vec2(0.5, 0.9)))).toVar());
      const high = asFloat(at.y.add(grain.g.sub(0.5).mul(0.13)).add(grain.a.sub(0.5).mul(0.1)).toVar());
      let sky = asVec3(mix(horizon, kit.tone('accent', 0.1), smoothstep(-0.02, 0.2, high)));
      sky = asVec3(mix(sky, kit.tone('accent', -0.2), smoothstep(0.26, 0.5, high)));
      sky = asVec3(mix(sky, asVec3(mix(kit.tone('accent', -0.46), kit.tone('tint3', -0.24), 0.42)), smoothstep(0.54, 0.8, high)));
      sky = asVec3(mix(sky, wine, smoothstep(0.86, 1.12, high)));
      // Sotto l'orizzonte c'è solo foschia: chiara in fondo, più calda e scura verso chi guarda.
      sky = asVec3(mix(sky, kit.tone('accent', 0.28), smoothstep(-0.05, -0.24, high)));
      sky = asVec3(mix(sky, kit.tone('accent', 0.04), smoothstep(-0.4, -0.75, high)));
      sky = asVec3(mix(sky, kit.tone('accent', -0.3), smoothstep(-0.8, -1.15, high)));
      // Creste di quarzo lontanissime: denti dritti, con un filo di luce in cima.
      const teeth = (scale: number, shift: number): FloatNode => {
        const x = at.x.mul(scale).add(shift);
        const saw = (f: number, p: number): FloatNode => asFloat(abs(fract(x.mul(f).add(p)).sub(0.5)).mul(2));
        return asFloat(saw(1, 0).mul(0.5).add(saw(2.3, 0.37).mul(0.32)).add(saw(4.7, 0.61).mul(0.18)));
      };
      for (const [scale, shift, top, tall, tone] of [[1.3, 0.2, -0.14, 0.12, 0.2], [1.9, 0.7, -0.27, 0.13, 0.06]] as const) {
        const over = at.y.sub(teeth(scale, shift).mul(tall).add(top)).toVar();
        const inside = smoothstep(0.004, -0.004, over);
        const crest = smoothstep(-0.02, -0.012, over);
        const body = mix(kit.tone('accent', tone), kit.tone('accent', 0.3), smoothstep(-0.06, -0.26, over));
        sky = asVec3(mix(sky, mix(body, horizon, crest.mul(0.8)), inside.mul(0.85)));
      }
      // Nubi a lama, stirate dal vento: bordo netto sotto, setole sopra.
      const blades = [
        [-1.25, 0.62, 0.72, 0.05, 0.16], [-0.98, 0.5, 0.42, 0.028, 0.3], [1.36, 0.7, 0.62, 0.045, 0.1], [1.12, 0.36, 0.56, 0.034, 0.34],
        [-1.5, 0.27, 0.5, 0.03, 0.36], [1.55, 0.9, 0.4, 0.03, -0.1], [-0.72, 0.9, 0.34, 0.026, -0.08],
      ] as const;
      for (const [x, y, long, thick, tone] of blades) {
        const [dx, dy] = [at.x.sub(x).div(long), at.y.sub(y)];
        const lens = float(1).sub(dx.mul(dx)).mul(thick).add(fine.g.sub(0.5).mul(thick * 1.5));
        sky = asVec3(mix(sky, kit.tone('accent', tone), smoothstep(0, 0.006, lens.sub(max(dy, dy.mul(-2.6)))).mul(step(abs(dx), 1)).mul(0.9)));
      }
      // Attorno al disco: aloni a gradini e un ventaglio di raggi che gira pianissimo.
      const from = at.sub(vec2(SUN.x * toSky, SUN.y * toSky)).div(sunScale).toVar();
      const r = asFloat(length(from).div(SUN.r * toSky).add(grain.a.sub(0.5).mul(0.03)).toVar());
      const halo = (radius: number, tone: number, amount: number): void => {
        const glow = mix(kit.tone('accent', tone), mix(kit.tone('accent', 0.04), gold, 0.55), mended.mul(0.85));
        sky = asVec3(mix(sky, glow, smoothstep(radius + 0.012, radius, r).mul(mended.mul(0.35).add(amount))));
      };
      halo(1.62, -0.06, 0.2);
      halo(1.38, 0.02, 0.34);
      halo(1.17, 0.16, 0.5);
      const angle = from.y.atan(from.x).add(kit.time.mul(0.012)).toVar();
      const fan = sin(angle.mul(5).add(1.3)).mul(0.5).add(sin(angle.mul(11).add(0.4)).mul(0.35)).add(sin(angle.mul(17).add(2.1)).mul(0.3));
      const ray = smoothstep(0.3, 0.36, fan).mul(smoothstep(2.9, 1.1, r)).mul(smoothstep(-0.5, -0.1, at.y));
      sky = asVec3(mix(sky, mix(mix(kit.tone('accent', 0.26), gold, 0.3), kit.tone('secondary', 0.35), mended), ray.mul(mended.mul(0.35).add(0.3))));
      const shaft = lit(at).toVar();
      sky = asVec3(mix(sky, mix(gold, kit.tone('secondary', 0.55), shaft), shaft.mul(0.85)));
      // Dentro il disco, il vuoto scuro che si vede tra le schegge: più caldo vicino al colpo.
      const hollow = asVec3(mix(asVec3(mix(wine, kit.tone('accent', -0.2, 'shade'), 0.6)), dark, smoothstep(0.1, 0.62, r)));
      // All'arrivo il vuoto si apre insieme alle schegge.
      sky = asVec3(mix(sky, mix(hollow, kit.tone('secondary', 0.1), mended), smoothstep(1.004, 0.99, r.div(gather.mul(gather).max(0.01)))));
      return asVec3(sky.mul(grain.r.sub(0.5).mul(0.1).add(fine.g.sub(0.5).mul(0.09)).add(1)));
    },
  });

  {
    const material = sky.material as THREE.MeshBasicNodeMaterial;
    material.blending = THREE.NoBlending;
    // Dove passa il faro il cielo si vede dipinto, anche sul foglio nero.
    const kept = asFloat(max(unveiled, step(0.25, lit(asVec2(positionLocal.xy.div(SKY_HALF)))).mul(beyond)));
    material.colorNode = vec4(asVec4(material.colorNode).rgb, inked(kept));
    material.mrtNode = mrt({ partId: paperOf(asFloat(float(199))), normal: vec4(packNormalToRGB(normalView), kept) });
  }

  // ---------------------------------------------------------------- sole a schegge
  const sun = kit.piece('sole', { at: [SUN.x, SUN.y, SUN.z], entrance: 'none', loose: 0 });
  const glass = new Quarry();
  const cutShard = (shape: readonly Point[], rim: number, thick: number): void => {
    const c = centre(shape);
    const id = seed();
    const tone = rnd(-0.1, 0.1);
    const rig: Rig = [c[0] * SUN.r, c[1] * SUN.r, rnd(), Math.hypot(c[0] - HIT[0], c[1] - HIT[1])];
    const lift = (points: readonly Point[], z: number): THREE.Vector3[] => points.map(([x, y]) => new THREE.Vector3(x * SUN.r, y * SUN.r, z));
    const edge = lift(shape, 0);
    const face = lift(inset(shape, rim), 0.34);
    const back = lift(shape, -thick);
    // La faccia non è piana: si alza verso un punto fuori centro, come un vetro soffiato.
    const heart = new THREE.Vector3((c[0] + rnd(-0.05, 0.05)) * SUN.r, (c[1] + rnd(-0.05, 0.05)) * SUN.r, 0.34 + Math.sqrt(area(shape)) * 1.4);
    edge.forEach((_, i) => {
      const j = (i + 1) % edge.length;
      const facet = [face[i]!, face[j]!, heart];
      const bevel = [edge[i]!, edge[j]!, face[j]!, face[i]!];
      const wall = [back[i]!, back[j]!, edge[j]!, edge[i]!];
      const slope = normalOf(facet);
      const cant = normalOf(bevel);
      glass.face(facet, { slot: 'accent', seed: id, tone, light: slope.y * 1.1 - slope.x * 0.6 }, rig);
      glass.face(bevel, { slot: 'secondary', seed: id, tone, light: 2 + cant.y * 0.7 - cant.x * 0.5 }, rig);
      glass.face(wall, { slot: 'accent', seed: id, tone, light: -2 }, rig);
    });
  };
  for (const shape of shatter(rnd)) cutShard(shape, 0.019, 1);
  // Le briciole finite fuori dal bordo.
  for (let i = 0; i < 16; i++) {
    const [a, far, size] = [rnd(0, TAU), rnd(1.1, 1.3), rnd(0.02, 0.05)];
    const spokes = Array.from({ length: i % 3 ? 3 : 4 }, (_, k): Point => {
      const b = a * 3 + ((k + rnd(-0.2, 0.2)) / (i % 3 ? 3 : 4)) * TAU;
      const reach = size * rnd(0.6, 1.4);
      return [Math.cos(a) * far + Math.cos(b) * reach, Math.sin(a) * far + Math.sin(b) * reach];
    });
    cutShard(spokes, 0.006, 0.4);
  }
  const shard = new THREE.MeshBasicNodeMaterial({ blending: THREE.NoBlending });
  shard.name = 'solaris-sole';
  shard.positionNode = Fn(() => {
    const own = attribute<'vec4'>('aRig', 'vec4');
    const from = seeing(asVec3(vec3(own.xy.mul(sunScale).add(vec2(SUN.x, SUN.y)), SUN.z))).toVar();
    const shake = shiver(asVec2(from), 0.05).toVar();
    const near = from.sub(look.xy).toVar();
    const push = exp(dot(near, near).mul(-30)).mul(look.z).toVar();
    // Il respiro: ogni scheggia col suo ritardo, più ampio dove il colpo è lontano.
    const breath = sin(kit.time.mul(0.62).add(own.z.mul(2.4)).sub(own.w.mul(1.6))).mul(0.34).add(1);
    const open = breath.mul(float(1).sub(whole)).mul(spread.mul(1.4).add(1)).toVar();
    const outward = own.xy.sub(vec2(HIT[0] * SUN.r, HIT[1] * SUN.r));
    const way = outward.div(max(length(outward), 0.3)).toVar();
    const late = float(1).sub(gather).toVar();
    const drift = way
      .mul(own.w.mul(0.62).add(0.12).mul(open).add(shake.mul(0.7)).add(late.mul(own.z.mul(14).add(9))))
      .add(near.div(max(length(near), 0.02)).mul(push).mul(0.8));
    const odd = own.z.sub(0.5).toVar();
    const turn = odd.mul(open.mul(0.13).add(shake.mul(0.6)).add(late.mul(5)).add(push.mul(0.35))).toVar();
    const tilt = sin(kit.time.mul(0.41).add(own.z.mul(37))).mul(0.24).mul(open).add(push.mul(0.5)).add(shake.mul(0.6));
    const q = positionLocal.xy.sub(own.xy).mul(float(1).sub(open.mul(0.03))).mul(vec2(tilt.cos(), 1)).toVar();
    const spun = vec2(q.x.mul(turn.cos()).sub(q.y.mul(turn.sin())), q.x.mul(turn.sin()).add(q.y.mul(turn.cos())));
    return vec3(own.xy.add(drift).add(spun).mul(sunScale), positionLocal.z.mul(sunScale).add(shake.mul(0.8)).add(late.mul(own.z).mul(9)));
  })() as unknown as Vec3Node;
  shard.colorNode = Fn(() => {
    const cel = attribute<'vec4'>('aCel', 'vec4');
    const own = attribute<'vec4'>('aRig', 'vec4');
    const p = positionLocal.xy.div(sunScale);
    const grain = kit.grain(asVec2(p.mul(vec2(0.022, 0.034)).add(own.z.mul(3)))).toVar();
    const fine = kit.grain(asVec2(p.mul(vec2(0.06, 0.09)))).toVar();
    const high = p.y.div(SUN.r).add(grain.a.sub(0.5).mul(0.3)).add(grain.g.sub(0.5).mul(0.16)).toVar();
    // Dal colpo verso l'orlo: oro, pesca, corallo pieno. In basso torna l'oro, dove il disco tocca le nubi.
    const heat = length(p.div(SUN.r).sub(vec2(HIT[0], HIT[1]))).add(grain.a.sub(0.5).mul(0.34)).add(grain.g.sub(0.5).mul(0.14)).toVar();
    let face = asVec3(mix(mix(gold, kit.tone('accent', 0.3), 0.42), mix(kit.tone('accent', 0.16), gold, 0.16), smoothstep(0.34, 0.4, heat)));
    face = asVec3(mix(face, kit.tone('accent', 0.02), smoothstep(0.66, 0.72, heat)));
    face = asVec3(mix(face, kit.tone('accent', -0.07), smoothstep(0.98, 1.04, heat)));
    face = asVec3(mix(mix(face, gold, 0.5), face, smoothstep(-0.92, -0.5, high)));
    const light = cel.z.add(cel.w.mul(1.3)).toVar();
    const flick = light.add(fine.r.sub(0.5).mul(0.1));
    face = asVec3(mix(face, mix(face, kit.tone('secondary', 0.45), 0.34), smoothstep(0.1, 0.12, flick)));
    face = asVec3(mix(face, mix(face, kit.tone('accent', 0, 'shade'), 0.34), smoothstep(-0.12, -0.14, flick)));
    const dazzle = asVec3(mix(kit.tone('secondary', 0.6), kit.tone('cream'), 0.45));
    const edge = asVec3(mix(mix(kit.tone('accent', -0.12, 'shade'), kit.tone('secondary', 0.14), smoothstep(1.74, 1.78, light)), dazzle, smoothstep(2.14, 2.18, light)));
    // Intero, il disco è d'oro e le giunte brillano: la rottura si vede ancora, ed è la parte più preziosa.
    const gleaming = mix(face, kit.tone('secondary', 0.14), mended.mul(0.74));
    const rim = asVec3(mix(edge, mix(kit.tone('secondary', 0.6), kit.tone('cream', 0.5), 0.5), mended));
    const color = mix(mix(gleaming, rim, step(1, cel.z)), kit.tone('accent', -0.34), step(cel.z, -1));
    return vec4(color.mul(grain.r.sub(0.5).mul(0.14).add(fine.g.sub(0.5).mul(0.12)).add(1)), inked(unveiled, 0.4));
  })() as unknown as Vec4Node;
  {
    const id = asFloat(varying(attribute<'vec4'>('aCel', 'vec4').y, 'vShardSeed'));
    shard.mrtNode = mrt({ partId: paperOf(id), normal: vec4(packNormalToRGB(normalView), unveiled) });
  }
  glass.into(sun.group, kit.owns(shard)).frustumCulled = false;

  // ---------------------------------------------------------------- mare di quarzo
  const quartz = new THREE.MeshBasicNodeMaterial({ blending: THREE.NoBlending });
  quartz.name = 'solaris-quarzo';
  {
    const cel = attribute<'vec4'>('aCel', 'vec4');
    const rig = attribute<'vec4'>('aRig', 'vec4');
    const own = asFloat(varying(fract(cel.y.mul(0.6180339)), 'vQuartzOwn'));
    /** 1 sulla colonna suonata, finché risuona: allora si vede dipinta anche dove il foglio è nero. */
    const rung = (() => {
      let sum = asFloat(float(0));
      for (let i = 0; i < struckValues.length; i++) {
        const hit = asVec4(struck.element(i));
        sum = asFloat(max(sum, step(length(vec2(rig.x, rig.y).sub(hit.xy)), 0.05).mul(hit.w)));
      }
      return asFloat(varying(sum, 'vQuartzRung'));
    })();
    const kept = asFloat(max(unveiled, step(0.25, rung).mul(beyond)));
    const lift = Fn(() => {
      // Un mare vero, ma di pietra: l'onda lunga passa e le colonne salgono e scendono.
      const jostle = sin(rig.x.mul(0.9).sub(kit.time.mul(0.8)).add(fract(cel.y.mul(0.6180339)).mul(5)));
      const swell = sin(rig.x.mul(0.42).add(rig.y.mul(0.23)).add(kit.time.mul(0.5))).mul(0.2).add(jostle.mul(0.07));
      const from = asVec2(seeing(asVec3(vec3(rig.x.mul(fit.x), -3, rig.y))).toVar());
      const near = from.sub(look.xy).mul(vec2(1, 0.7)).toVar();
      const call = exp(dot(near, near).mul(-70)).mul(look.z).mul(eyeZ.sub(rig.y)).mul(0.03);
      let sum = asFloat(swell.add(call).add(shiver(asVec2(from), 0.045).mul(0.6)));
      for (let i = 0; i < struckValues.length; i++) {
        const hit = asVec4(struck.element(i));
        const off = length(vec2(rig.x, rig.y).sub(hit.xy)).toVar();
        sum = asFloat(sum.add(hit.z.mul(exp(off.mul(off).mul(-0.5)).mul(0.4).add(step(off, 0.05).mul(0.6)))));
      }
      return sum;
    })();
    quartz.positionNode = asVec3(positionLocal.add(vec3(0, lift, 0)));
    const grain = asVec4(kit.grain(asVec2(vec2(positionWorld.x.mul(0.09).add(own), positionWorld.y.mul(0.13).add(own.mul(7))))).toVar());
    const light = asFloat(cel.z.add(cel.w).toVar());
    const bright = asVec3(mix(kit.tone('accent', 0.46), kit.tone('secondary', 0.6), 0.4));
    const violet = asVec3(mix(kit.tone('accent', -0.05, 'shade'), kit.tone('tint3', 0.05), 0.36));
    const deep = asVec3(mix(kit.tone('accent', -0.25, 'shade'), kit.tone('tint3', -0.26), 0.62));
    // Tre facce: verso il sole, di taglio, in ombra. Ognuna ha il suo riflesso interno, più chiaro.
    const isMid = smoothstep(-0.12, -0.08, light);
    const isSunny = smoothstep(0.24, 0.28, light);
    const body = mix(mix(violet, kit.tone('accent', -0.12), isMid), kit.tone('accent', 0.1), isSunny);
    const sheen = mix(mix(mix(kit.tone('accent', -0.14), kit.tone('tint3', 0.12), 0.35), kit.tone('accent', 0.08), isMid), kit.tone('accent', 0.32), isSunny);
    // I tagli del cristallo: righe inclinate che cambiano verso da una faccia all'altra.
    const across = rig.z.sub(0.5).mul(step(0.5, fract(cel.z.mul(9.7))).mul(2).sub(1)).toVar();
    const down = rig.w.add(grain.r.sub(0.5).mul(0.07)).toVar();
    const cut = down.sub(own.mul(0.35).add(0.42)).sub(across.mul(0.5));
    const vein = down.sub(own.mul(0.9).add(1.15)).sub(across.mul(0.95)).toVar();
    const inside = smoothstep(0.012, -0.012, cut).add(smoothstep(0.1, 0.085, abs(vein))).add(smoothstep(0.035, 0.02, abs(vein.sub(0.21)))).clamp(0, 1);
    let wall = asVec3(mix(body, deep, smoothstep(0.7, 3.8, down).mul(0.8)));
    wall = asVec3(mix(wall, sheen, inside.mul(smoothstep(4, 1.4, down))));
    wall = asVec3(mix(wall, bright, smoothstep(0.1, 0.075, down)));
    const table = mix(kit.tone('accent', -0.02), kit.tone('accent', 0.26), smoothstep(0.1, 0.14, light.add(grain.r.sub(0.5).mul(0.12))));
    const crown = mix(kit.tone('accent', 0.12), bright, smoothstep(0, 0.04, light));
    const facet = mix(mix(table, crown, step(-1.5, rig.w)), wall, step(-0.5, rig.w));
    const color = mix(facet, mix(mix(facet, gold, 0.6), kit.tone('secondary', 0.5), smoothstep(1.6, 0.1, down)), rung.mul(0.86));
    const airy = materials.inAir(gilded(asVec3(color.mul(grain.g.sub(0.5).mul(0.14).add(1))), 0.34), asFloat(grain.r));
    quartz.colorNode = vec4(mix(airy, kit.tone('accent', 0.14), smoothstep(5.4, 8.6, positionWorld.y.negate().add(grain.a)).mul(0.8)), inked(kept));
    quartz.mrtNode = mrt({ partId: paperOf(asFloat(varying(cel.y, 'vQuartzSeed'))), normal: vec4(packNormalToRGB(normalView), kept) });
    kit.owns(quartz);
  }

  const BANKS: readonly { name: string; pitch: number; delay: number; clouds: readonly Cloud[] }[] = [
    {
      name: 'nubi-lontane',
      pitch: 1.4,
      delay: 0.3,
      clouds: [
        [-16.5, -25.2, 5, 2, -0.4, -6], [-8.6, -25.4, 4, 1.6, -2.5, -6], [-2.4, -25.8, 3, 1.4, -3.7, -6.2],
        [3.8, -25.8, 2.6, 1.2, -4.1, -6.2], [16, -25.2, 4.2, 1.8, -1.6, -6], [22.4, -25, 3.6, 2, 0, -6],
      ],
    },
    { name: 'nubi-di-mezzo', pitch: 1.25, delay: 0.22, clouds: [[-13.4, -19.4, 4, 2.2, -0.9, -6.4], [-6.4, -20, 3.2, 1.8, -3, -6.4], [17.6, -19.4, 3.4, 2, -1.3, -6.4]] },
    { name: 'nubi-vicine', pitch: 1.15, delay: 0.14, clouds: [[-9.7, -13.2, 3.5, 1.9, -1.5, -6.4], [-4, -14, 2.2, 1.3, -4, -6.4], [14, -12.6, 2.8, 1.8, -2.7, -6.4]] },
    {
      name: 'scogli-di-quarzo',
      pitch: 0.95,
      delay: 0.08,
      clouds: [[-6.9, -7.6, 2.3, 1.4, -1.8, -5.8], [8.8, -7.2, 1.9, 1.3, -2.4, -5.8], [6.6, -9.6, 1.6, 1.1, -4.6, -6.8]],
    },
  ];
  const shafts = new Map<string, Shaft[]>();
  const banks: THREE.Group[] = [];
  for (const { name, pitch, delay, clouds } of BANKS) {
    const bank = kit.piece(name, { entrance: 'rise', delay, loose: 0.4, tap: 'Suona il quarzo' });
    const sea = new Quarry();
    const list = clouds.flatMap((cloud) => billow(cloud, pitch, rnd));
    if (name === 'nubi-di-mezzo') {
      // Le guglie viola: il quarzo che non è rimasto nube.
      const spires = [
        [-15.6, -22, 1.25, 6.4, -0.7], [-13.4, -22.6, 0.95, 3.4, 0.5], [-17.6, -21.4, 1, 3.8, -1],
        [-11.7, -21.8, 0.7, 0.9, 0.7], [20.4, -22, 1.1, 4.6, 0.9], [18.6, -22.4, 0.8, 1.6, -0.3],
      ] as const;
      for (const [x, z, r, top, slant] of spires) {
        list.push({ x, z, r, top, sides: 6, turn: rnd(0, 1), lean: [rnd(-0.1, 0.1), -0.1], tip: r * 3.2, slant, tone: -0.16 });
      }
    }
    for (const shaft of list) raise(sea, shaft, seed(), rnd);
    shafts.set(name, list);
    sea.into(bank.group, quartz);
    banks.push(bank.group);
  }

  // ---------------------------------------------------------------- ponte: lastricato, parapetti, archi
  const bridge = kit.piece('ponte', { entrance: 'none', loose: 0 });
  {
    const deck = new Quarry();
    const mortar: Paint = { slot: 'tint3', seed: seed(), tone: -0.3, light: -1 };
    const under: Paint = { slot: 'tint3', seed: seed(), tone: -0.1 };
    for (let s = START, row = 0; s < END; row++) {
      const { wide, scale } = road(s);
      const long = rnd(1, 1.4) * scale;
      const count = row % 2 ? 5 : 4;
      const joints = Array.from({ length: count + 1 }, (_, k) => (k / count) * 2 - 1 + (k === 0 || k === count ? 0 : rnd(-0.1, 0.1)));
      const order = s + rnd(0, 0.9);
      deck.face([spot(s - 0.1, -wide, -0.11), spot(s - 0.1, wide, -0.11), spot(s + long, wide, -0.11), spot(s + long, -wide, -0.11)], mortar, [s, 0, 0.6, 0]);
      for (let k = 0; k < count; k++) {
        const gap = 0.03;
        const jolt = (): number => rnd(-0.045, 0.045) * scale;
        const [u0, u1] = [joints[k]! * (wide - 0.12) + gap, joints[k + 1]! * (wide - 0.12) - gap];
        const [s0, s1] = [s + gap, s + long - gap];
        const corners: Point[] = [[u0 + jolt(), s0 + jolt()], [u1 + jolt(), s0 + jolt()], [u1 + jolt(), s1 + jolt()], [u0 + jolt(), s1 + jolt()]];
        const height = rnd(-0.02, 0.03);
        const cuts = corners.map(() => (rnd() < 0.4 ? rnd(0.14, 0.3) : rnd(0.03, 0.08)));
        slab(deck, corners, height, cuts, { slot: 'accent', seed: seed(), tone: rnd(-0.14, 0.18) }, [order, k * 0.22, rnd(0.6, 1.2), 1]);
      }
      s += long;
    }
    for (const side of [-1, 1]) {
      for (let s = START; s < END - 1; s += 1) course(deck, CORE, side, s, s + 1, mortar, [s, 0.9, 0.5, 0]);
      for (let s = START; s < END - 1; ) {
        const long = rnd(1.3, 2.1) * road(s).scale;
        course(deck, WALL, side, s + 0.02, s + long - 0.02, { slot: 'tint3', seed: seed(), tone: rnd(-0.08, 0.1) }, [s, 0.5, 0.5, 0]);
        s += long;
      }
      for (let s = START; s < END - 1; ) {
        const long = rnd(1.6, 2.6) * road(s).scale;
        course(deck, COPING, side, s + 0.025, s + long - 0.025, { slot: 'accent', seed: seed(), tone: rnd(0.04, 0.24) }, [s, 0.9, 0.7, 0]);
        s += long;
      }
    }
    // Sotto, gli archi: il fianco si vede dove il ponte piega.
    const [first, span] = [3, 4.2];
    for (let s = first; s < END - 1; s += span / 10) {
      const low = (at: number): number => {
        const t = (((at - first) / span) % 1) * 2 - 1;
        return (-0.75 - 2.5 * Math.abs(t) ** 2.6) * road(at).scale;
      };
      const to = s + span / 10;
      const [a, b] = [road(s).wide + 0.12, road(to).wide + 0.12];
      for (const side of [-1, 1]) {
        const quad = [spot(s, side * a, low(s)), spot(to, side * b, low(to)), spot(to, side * b, -0.3), spot(s, side * a, -0.3)];
        deck.face(side > 0 ? quad : quad.reverse(), under, [s, 0.5, 0.4, 0]);
      }
      deck.face([spot(s, -a, low(s)), spot(to, -b, low(to)), spot(to, b, low(to)), spot(s, a, low(s))], under, [s, 0.5, 0.4, 0]);
    }
    for (let s = first + span; s < END - 1; s += span) {
      const { x, y, z, yaw, wide, scale } = road(s);
      const rig: Rig = [s, 0.6, 0.3, 0];
      deck.solid(block(wide * 2 + 0.5, 12, 0.95 * scale), 'tint3', seed(), { at: [x, y - 6 - 2.6 * scale, z], rot: [0, -yaw, 0], tone: -0.02, rig });
      deck.solid(block(wide * 2 + 0.9, 0.3 * scale, 1.3 * scale), 'accent', seed(), { at: [x, y - 2.9 * scale, z], rot: [0, -yaw, 0], tone: -0.1, rig });
    }
    // I pilastrini delle lanterne.
    for (const [s, side] of LAMPS) {
      const { yaw, wide, scale } = road(s);
      const rig: Rig = [s, 1, 0.6, 0];
      const at = (v: number): readonly [number, number, number] => spot(s, side * wide, v * scale).toArray();
      deck.solid(block(0.62 * scale, 0.9 * scale, 0.62 * scale), 'tint3', seed(), { at: at(0.1), rot: [0, -yaw, 0], tone: 0, rig });
      deck.solid(four(0.42 * scale, 0.36 * scale, 0.12 * scale), 'accent', seed(), { at: at(0.58), rot: [0, -yaw, 0], tone: 0.12, rig });
    }
    deck.into(bridge.group, stone).frustumCulled = false;
  }

  // ---------------------------------------------------------------- torre
  const tower = kit.piece('torre', { at: TOWER.at.toArray(), rot: [0, TOWER.turn, 0], entrance: 'rise', delay: 0.34, loose: 0.1, tap: 'Bussa alla torre' });
  {
    const wall = new Quarry();
    const add = (geometry: THREE.BufferGeometry, slot: SlotName, at: readonly [number, number, number], tone = 0, more: SetPlacement & { light?: number } = {}): void => {
      wall.solid(geometry, slot, seed(), { ...more, at, tone });
    };
    /** Mezzo lato del fusto a una certa altezza. */
    const reach = (h: number): number => 1.5 - (h / 9.2) * 0.26;
    add(four(2, 1.85, 1), 'tint3', [0, -0.3, 0], -0.12);
    add(four(reach(0), reach(9.2), 9.2), 'tint3', [0, 4.8, 0], -0.1);
    for (const [h, r] of [[0.3, 1.74], [4.7, 1.54], [9.45, 1.5]] as const) add(four(r, r, 0.26), 'accent', [0, h, 0], -0.12);
    // Cantonali: conci chiari sfalsati lungo gli spigoli.
    for (let i = 0; i < 10; i++) {
      const h = 0.8 + i * 0.86;
      if (Math.abs(h - 4.7) < 0.3) continue;
      for (const side of [-1, 1]) add(block(i % 2 ? 0.5 : 0.32, 0.4, 0.5), 'tint3', [side * (reach(h) - 0.1), h, reach(h) - 0.16], 0.08);
    }
    // Porta ad arco e finestre: si accendono dal basso.
    const curve = (w: number, h: number): Point[] => {
      const vault = Array.from({ length: 7 }, (_, i): Point => [Math.cos((i / 6) * Math.PI) * w, h + Math.sin((i / 6) * Math.PI) * w]);
      return [[-w, 0], [w, 0], ...vault];
    };
    const arch = (w: number, h: number): THREE.BufferGeometry => extrude(curve(w, h), 0.12, 0);
    add(arch(0.74, 1.35), 'accent', [0, 0.42, reach(0.4)], -0.1);
    add(arch(0.52, 1.28), 'tint3', [0, 0.42, reach(0.4) + 0.08], 0, { light: 2.02 });
    for (const [x, h, order] of [[-0.6, 2.9, 0.14], [0.6, 2.9, 0.27], [0, 5.3, 0.4], [-0.56, 6.6, 0.55], [0.56, 6.6, 0.68], [0, 7.8, 0.82]] as const) {
      add(arch(0.25, 0.62), 'accent', [x, h, reach(h) - 0.02], -0.08);
      add(arch(0.16, 0.58), 'tint3', [x, h + 0.03, reach(h) + 0.05], 0, { light: 2 + order });
    }
    // La cella è aperta ad arco sui quattro lati: dentro c'è la campana, e dietro il cielo.
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      const panel = extrude([[-1.28, 0], [1.28, 0], [1.28, 2.5], [-1.28, 2.5]], 0.24, 0, [curve(0.76, 1.3).map(([x, y]): [number, number] => [x, y + 0.24])]);
      add(panel, 'tint3', [Math.sin(a) * 1.14, 9.56, Math.cos(a) * 1.14], -0.04, { rot: [0, a, 0] });
    }
    add(softLathe(BELL, 12), 'secondary', [0, 10.9, 0], -0.1, { scale: 0.7 });
    add(four(1.72, 1.72, 0.26), 'accent', [0, 12.16, 0], -0.06);
    // Il tetto è una campana anche lui: è la prima cosa che si vede, sopra al titolo.
    const dome: readonly Point[] = [
      [0.1, 12.2], [2.16, 12.26], [2.02, 12.52], [1.62, 12.9], [1.4, 13.4], [1.3, 13.95], [1.1, 14.45], [0.7, 14.82], [0.18, 14.98], [0, 15],
    ];
    add(flat(new THREE.LatheGeometry(dome.map(([x, y]) => new THREE.Vector2(x, y)), 8)), 'tint2', [0, 0, 0], -0.12);
    for (const [r, h] of [[2.1, 12.4], [1.34, 13.9]] as const) {
      add(flat(new THREE.TorusGeometry(r, 0.07, 4, 8).rotateX(Math.PI / 2).rotateY(Math.PI / 8)), 'secondary', [0, h, 0], 0);
    }
    add(new THREE.SphereGeometry(0.17, 10, 8), 'secondary', [0, 15.12, 0], 0.1);
    add(new THREE.CylinderGeometry(0.02, 0.05, 0.6, 6), 'secondary', [0, 15.5, 0], 0.1);
    wall.into(tower.group, masonry);
  }

  // ---------------------------------------------------------------- sette cavalletti con le loro campane
  interface Gate {
    piece: SetPiece;
    bell: THREE.Group;
    swing: Spring;
    at: THREE.Vector3;
    /** Secondi all'eco, e con che forza risponde. */
    wait: number;
    force: number;
  }
  const gates: Gate[] = GATES.map(([s, half], i) => {
    const { x, y, z, yaw, scale } = road(s);
    const piece = kit.piece(`campana-${i + 1}`, { at: [x, y, z], rot: [0, -yaw, 0], entrance: 'rise', delay: 0.2 + i * 0.07, loose: 0.5, tap: 'Suona la campana' });
    const h = half / scale;
    const frame = new Quarry();
    /** Misure del primo cavalletto; gli altri sono in scala. */
    const add = (into: Quarry, geometry: THREE.BufferGeometry, slot: SlotName, place: SetPlacement = {}): void => {
      const [px, py, pz] = place.at ?? [0, 0, 0];
      geometry.scale(scale, scale, scale);
      into.solid(geometry, slot, seed(), { ...place, at: [px * scale, py * scale, pz * scale] });
    };
    for (const side of [-1, 1]) {
      add(frame, four(0.34, 0.27, 0.34), 'steel', { at: [side * h, 0.17, 0], tone: -0.3 });
      add(frame, four(0.17, 0.14, 3), 'tint1', { at: [side * h, 1.8, 0] });
      add(frame, block(0.42, 0.36, 0.5), 'steel', { at: [side * h, 3.22, 0], tone: -0.12 });
      add(frame, cylinder(0.11, 0.11, 0.08, 10, 0.02), 'secondary', { at: [side * h, 3.22, 0.27], rot: [Math.PI / 2, 0, 0], tone: 0.2 });
      add(frame, block(0.2, 0.86, 0.5), 'steel', { at: [side * h * 0.44, 3.68, 0], tone: -0.16 });
    }
    add(frame, yoke(h), 'tint1', { at: [0, 3.38, 0], tone: 0.06 });
    add(frame, cylinder(0.18, 0.18, 0.1, 14, 0.02), 'secondary', { at: [0, 3.86, 0.24], rot: [Math.PI / 2, 0, 0], tone: 0.25 });
    frame.into(piece.group, wood);

    const bell = new THREE.Group();
    bell.position.y = 3.46 * scale;
    piece.group.add(bell);
    const bronze = new Quarry();
    add(bronze, softLathe(BELL, 14).scale(0.78, 0.78, 0.78), 'secondary', { at: [0, -1.24, 0] });
    add(bronze, new THREE.CylinderGeometry(0.12, 0.24, 0.26, 10, 1), 'tint2', { at: [0, -0.4, 0] });
    for (const [r, h] of [[0.42, -0.98], [0.57, -1.79]] as const) {
      add(bronze, new THREE.TorusGeometry(r, 0.03, 5, 20).rotateX(Math.PI / 2), 'tint1', { at: [0, h, 0], tone: -0.2 });
    }
    add(bronze, new THREE.SphereGeometry(0.14, 8, 6), 'tint1', { at: [0, -2.1, 0], tone: -0.3 });
    bronze.into(bell, wood);
    return { piece, bell, swing: new Spring({ stiffness: 11, damping: 0.6 }), at: bellSeats[i]!, wait: -1, force: 0 };
  });

  // ---------------------------------------------------------------- lanterne
  interface Lamp {
    mesh: THREE.Mesh;
    isLit: boolean;
    level: Spring;
    leap: Spring;
  }
  const lanterns: Lamp[] = lampSeats.map(({ at, scale, yaw }, i) => {
    const piece = kit.piece(`lanterna-${i + 1}`, {
      at: at.toArray(),
      rot: [0, -yaw, 0],
      entrance: 'drop',
      delay: 0.42 + i * 0.05,
      loose: 1.2,
      tap: 'Accendi la lanterna',
    });
    const parts = new Quarry();
    const add = (geometry: THREE.BufferGeometry, slot: SlotName, [x, y, z]: readonly [number, number, number], tone = 0): void => {
      parts.solid(geometry.scale(scale, scale, scale), slot, seed(), { at: [x * scale, y * scale, z * scale], tone });
    };
    add(six(0.24, 0.2, 0.08), 'tint1', [0, 0.04, 0], -0.2);
    const pane = seed();
    for (let k = 0; k < 6; k++) {
      const corner = (n: number, y: number): THREE.Vector3 => new THREE.Vector3(Math.sin((n / 6) * TAU) * 0.17, y, Math.cos((n / 6) * TAU) * 0.17).multiplyScalar(scale);
      // Il vetro porta con sé dove siamo, di lato e in altezza: lì sopra lo shader disegna la fiamma.
      const quad = [corner(k, 0.07), corner(k + 1, 0.07), corner(k + 1, 0.45), corner(k, 0.45)];
      parts.face(quad, { slot: 'tint3', seed: pane, light: 1 }, (p) => [p.x / scale / 0.17, (p.y / scale - 0.07) / 0.38, 0, 0]);
      const [a, b] = [Math.sin((k / 6) * TAU) * 0.185, Math.cos((k / 6) * TAU) * 0.185];
      add(block(0.036, 0.4, 0.036), 'tint1', [a, 0.26, b], -0.4);
    }
    add(six(0.31, 0.31, 0.035), 'tint1', [0, 0.465, 0], -0.2);
    add(six(0.31, 0.1, 0.17), 'secondary', [0, 0.565, 0]);
    add(six(0.12, 0.03, 0.12), 'secondary', [0, 0.7, 0], 0.1);
    add(new THREE.TorusGeometry(0.05, 0.016, 5, 10), 'tint1', [0, 0.8, 0]);
    const mesh = parts.into(piece.group, metal);
    mesh.userData.level = 0;
    return { mesh, isLit: false, level: new Spring({ stiffness: 60, damping: 11 }), leap: new Spring({ stiffness: 34, damping: 4.6 }) };
  });

  // ---------------------------------------------------------------- passeri-campana, uno per nota
  /** Campanelle che hanno messo le zampe: il più grande canta il Mi, il più piccolo il La. Metro del ponte, di lato, in alto, taglia, giro. */
  const PERCHES = [
    ['mi', 3.66, -road(3.66).wide, 0.63, 0.55, 0.15],
    ['sol', 5.3, 1.98, 0.02, 0.48, -0.45],
    ['la', 6.2, 2.3, 0.02, 0.37, -0.75],
  ] as const;
  const birds = PERCHES.map(([name, s, u, v, size, turn], i) => {
    const at = spot(s, u, v);
    const piece = kit.piece(`passero-${i + 1}`, { at: at.toArray(), rot: [0, turn, 0], entrance: 'drop', delay: 0.56 + i * 0.07, loose: 1.3, tap: 'Fallo cantare' });
    const body = new Quarry();
    // Un contorno solo per tutto il corpo: sono piccoli, e le righe interne li impasterebbero.
    const id = seed();
    type Triple = readonly [number, number, number];
    const add = (geometry: THREE.BufferGeometry, slot: SlotName, [x, y, z]: Triple, tone = 0, rot: Triple = [0, 0, 0]): void => {
      body.solid(geometry.scale(size, size, size), slot, id, { at: [x * size, y * size, z * size], rot, tone });
    };
    const lathe = (profile: readonly Point[], from = 0, arc = TAU): THREE.BufferGeometry =>
      new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 16, from, arc);
    add(lathe([[0, 0.18], [0.35, 0.17], [0.42, 0.2], [0.4, 0.3], [0.365, 0.44], [0.33, 0.6], [0.3, 0.74], [0.255, 0.86], [0.17, 0.96], [0, 1]]), 'cream', [0, 0, 0], 0.1);
    // Cappuccio e mantello di petrolio: lasciano scoperto il muso.
    add(lathe([[0.312, 0.8], [0.272, 0.88], [0.185, 0.985], [0, 1.03]]), 'tint2', [0, 0, 0], 0.05);
    add(lathe([[0.435, 0.26], [0.395, 0.42], [0.355, 0.6], [0.325, 0.74], [0.29, 0.85]], 0.85, TAU - 1.7), 'tint2', [0, 0, 0], -0.06);
    add(new THREE.TorusGeometry(0.4, 0.055, 6, 22).rotateX(Math.PI / 2), 'secondary', [0, 0.2, 0], 0.05);
    add(new THREE.TorusGeometry(0.085, 0.04, 6, 12), 'secondary', [0, 1.11, 0], 0.05);
    add(new THREE.ConeGeometry(0.115, 0.34, 7).rotateX(Math.PI / 2), 'secondary', [0, 0.66, 0.42], -0.05, [0.12, 0, 0]);
    add(four(0.15, 0.06, 0.42).scale(1, 1, 0.35), 'tint2', [0, 0.44, -0.5], -0.2, [-0.9, 0, 0]);
    for (const side of [-1, 1]) {
      add(new THREE.SphereGeometry(0.062, 8, 6), 'rubber', [side * 0.16, 0.77, 0.258], -0.6);
      add(new THREE.SphereGeometry(0.07, 8, 6).scale(1, 0.7, 0.5), 'accent', [side * 0.235, 0.62, 0.255], 0, [0, side * 0.6, 0]);
      add(new THREE.CylinderGeometry(0.035, 0.035, 0.18, 5), 'secondary', [side * 0.14, 0.09, 0.02], -0.2);
      add(block(0.16, 0.04, 0.22), 'secondary', [side * 0.14, 0.02, 0.08], -0.1);
    }
    body.into(piece.group, plumage);
    return { name, piece, at, turn, size, sing: new Spring({ stiffness: 150, damping: 9 }) };
  });

  const lights = kit.piece('luci', { entrance: 'none', loose: 0 });
  const seat = attribute<'vec4'>('aSeat', 'vec4');
  const perch = asVec3(seat.xyz.mul(vec3(fit.x, 1, 1)));
  const lampSeat = Float32Array.from(lampSeats.flatMap(({ at, scale }) => [at.x, at.y + 0.26 * scale, at.z, scale]));
  {
    // Aloni: tre gradini attorno alla fiamma, sempre di faccia. Stanno un metro più in là sulla linea di vista: chi è accanto
    // alla lanterna ci si staglia davanti, invece di finirci sotto.
    const lamp = asVec4(lamps.element(instanceIndex));
    const glow = asFloat(varying(lamp.w, 'vHalo'));
    const r = length(uv().sub(0.5)).mul(2);
    const [outer, middle, inner] = [smoothstep(1, 0.95, r), smoothstep(0.7, 0.65, r), smoothstep(0.38, 0.33, r)];
    const flare = asVec4(leaps.element(instanceIndex)).x;
    const back = eyeZ.sub(perch.z).toVar();
    const away = back.add(1.2).div(back).toVar();
    const size = seat.w.mul(lamp.w.mul(0.3).add(0.7).add(flare.mul(0.28))).mul(away);
    const place = vec3(perch.xy.mul(away), eyeZ.sub(back.mul(away))).add(positionGeometry.mul(size));
    const color = mix(mix(kit.tone('accent', 0.1), gold, 0.4), kit.tone('secondary', 0.2), middle);
    const halo = kit.veil(asVec3(color), asFloat(outer.mul(0.08).add(middle.mul(0.09)).add(inner.mul(0.24)).mul(glow)), { position: asVec3(place) });
    lights.group.add(crowd(new THREE.PlaneGeometry(3, 3), halo, LAMPS.length, lampSeat));
  }
  {
    // Fiammate: escono dal tetto quando una lanterna si accende o la si tocca di nuovo.
    const leap = asVec4(leaps.element(instanceIndex)).x;
    const p = positionGeometry;
    const bend = sin(kit.time.mul(11).add(float(instanceIndex).mul(2.1)).add(p.y.mul(3))).mul(0.16).mul(p.y);
    const place = perch.add(vec3(p.x.mul(leap.mul(0.45).add(1)).add(bend), p.y.mul(leap).mul(1.7).add(0.4), 0.02).mul(seat.w));
    const outline: readonly Point[] = [
      [0, 0], [0.13, 0.05], [0.21, 0.2], [0.19, 0.4], [0.1, 0.62], [0.05, 0.8], [0.06, 1], [-0.05, 0.84], [-0.13, 0.62], [-0.2, 0.42], [-0.2, 0.2], [-0.13, 0.05],
    ];
    const tongue = new THREE.ShapeGeometry(new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y))));
    const [x, y] = [asFloat(varying(abs(p.x), 'vFlameX')), asFloat(varying(p.y, 'vFlameY'))];
    const core = smoothstep(0.02, 0.0, x.sub(float(0.62).sub(y).mul(0.17)));
    const color = mix(mix(gold, mix(kit.tone('accent'), gold, 0.25), smoothstep(0.4, 0.75, y)), kit.tone('cream', 0.6), core);
    // Spenta, la fiamma si chiude in un punto.
    lights.group.add(crowd(tongue, spark(asVec3(color), asVec3(mix(perch, place, step(0.05, leap)))), LAMPS.length, lampSeat.slice()));
  }

  // ---------------------------------------------------------------- braci: pagine di ricordi che salgono dal ponte
  {
    const seats = new Float32Array(EMBERS * 4);
    for (let i = 0; i < EMBERS; i++) {
      const isNear = i % 14 === 0;
      const s = isNear ? rnd(1.8, 3.6) : 4.8 + 21 * rnd() ** 1.4;
      const { wide, scale } = road(s);
      const side = isNear ? (rnd() < 0.5 ? -1 : 1) * rnd(1.02, 1.4) : rnd(s < 11 ? -1.7 : -1.2, 1.2);
      seats.set([...spot(s, side * wide, -0.3).toArray(), scale], i * 4);
    }
    const id = float(instanceIndex);
    const [a, b, c] = [hash(id.add(3)), hash(id.add(401)), hash(id.add(907))];
    const life = fract(flow.mul(a.mul(0.05).add(0.05)).add(b)).toVar();
    // Le più vicine restano basse: più su passerebbero davanti alle lettere.
    const climb = mix(float(1.25), c.mul(5.5).add(5), step(seat.z, -4.4));
    const up = life.mul(climb);
    const sway = vec3(sin(up.mul(1.1).add(b.mul(40))).mul(0.5).add(sin(flow.mul(0.4).add(a.mul(20))).mul(0.2)), up, sin(up.mul(0.8).add(c.mul(30))).mul(0.4));
    const shown = smoothstep(0, 0.12, swarm.sub(hash(id.add(77)).mul(0.96)));
    const swollen = swarm.sub(CALM).clamp(0, 1).mul(0.9).add(1);
    const size = seat.w.mul(c.mul(0.1).add(0.12)).mul(swollen).mul(smoothstep(0, 0.06, life)).mul(smoothstep(1, 0.62, life)).mul(shown);
    // Un foglio piegato in due che si gira cadendo all'insù.
    const spin = flow.mul(a.mul(1.4).add(0.9)).add(b.mul(TAU)).toVar();
    const lean = sin(spin.mul(0.7)).mul(0.8).toVar();
    const p = positionGeometry.mul(size).toVar();
    const x = p.x.mul(spin.cos()).add(p.z.mul(spin.sin())).toVar();
    const leaf = vec3(x.mul(lean.cos()).sub(p.y.mul(lean.sin())), x.mul(lean.sin()).add(p.y.mul(lean.cos())), 0);
    const sheet = new THREE.PlaneGeometry(1, 1.4, 2, 1);
    const fold = sheet.getAttribute('position');
    for (let i = 0; i < fold.count; i++) if (fold.getX(i) === 0) fold.setZ(i, 0.3);
    const heat = asFloat(varying(life.add(a.mul(0.3)), 'vHeat'));
    const paper = mix(kit.tone('cream', 0.7), kit.tone('secondary', 0.3), smoothstep(0.22, 0.4, heat));
    const fresh = mix(paper, mix(kit.tone('accent', 0.15), gold, 0.3), smoothstep(0.72, 0.98, heat));
    // Una metà in ombra, e l'orlo in basso che brucia.
    const half = mix(fresh, mix(fresh, gold, 0.6), step(0.5, uv().x));
    const color = asVec3(mix(half, kit.tone('accent', -0.02), step(uv().y, 0.18)));
    const place = asVec3(perch.add(sway).add(leaf));
    // Nel dipinto sono velo, senza contorno: luce. Sul foglio nero, dove un velo sparisce, sono ritagli.
    lights.group.add(crowd(sheet, kit.veil(color, asFloat(float(1)), { position: place }), EMBERS, seats));
    lights.group.add(crowd(sheet.clone(), spark(color, place, beyond.greaterThan(0.5)), EMBERS, seats.slice()));
  }

  // ---------------------------------------------------------------- cerchi d'aria
  {
    const hoop = asVec4(hoops.element(instanceIndex));
    const ink = asFloat(varying(asVec4(ripples.element(instanceIndex)).w, 'vHoopInk'));
    const radius = asFloat(varying(hoop.w, 'vHoopRadius'));
    const p = uv().sub(0.5).mul(2.16).toVar();
    const r = length(p).mul(radius).toVar();
    // Allargandosi si assottiglia; finché è piccolo è un tratto solo, e leggero.
    const thin = ink.clamp(0, 1).mul(0.75).add(0.25).mul(radius.mul(0.4).add(0.35).min(1));
    const line = (gap: number, thick: number): FloatNode => asFloat(step(abs(r.sub(radius).add(gap)), thin.mul(thick)));
    // Il tratto si interrompe dove la mano si è alzata.
    const lifted = kit.grain(asVec2(vec2(p.y.atan(p.x).div(TAU).mul(2).add(radius.mul(0.02)), 0.3))).r;
    const echo = max(line(0.52, 0.085).mul(step(0.4, lifted)), line(0.86, 0.05).mul(step(0.55, lifted))).mul(step(2.4, radius));
    const strokes = max(line(0, 0.17).mul(step(0.16, lifted)), echo);
    const place = hoop.xyz.add(positionGeometry.mul(hoop.w).mul(1.08));
    const pale = asVec3(mix(kit.tone('cream', 0.4), kit.tone('secondary', 0.3), 0.35));
    lights.group.add(crowd(new THREE.PlaneGeometry(2, 2), spark(pale, asVec3(place), strokes.mul(step(0.01, ink)).greaterThan(0.5)), RIPPLES));
  }

  // ---------------------------------------------------------------- stoffe: teli sui parapetti, stendardi e fiamma della torre
  const banners = kit.piece('stendardi', { entrance: 'drop', delay: 0.5, loose: 0.5 });
  {
    /** Un telo a pieghe. `at` = punto lungo la caduta e di traverso; `loose` = quanto si muove; `way` = verso in cui sventola. */
    const weave = (
      fabric: Quarry,
      at: (t: number, w: number, fold: number) => THREE.Vector3,
      drop: readonly number[],
      cols: number,
      way: Point,
      paint: (row: number, col: number) => Paint,
      loose: (t: number) => number = (t) => t,
    ): void => {
      const phase = rnd(0, TAU);
      for (let row = 1; row < drop.length; row++) {
        for (let col = 0; col < cols; col++) {
          const [t0, t1] = [drop[row - 1]!, drop[row]!];
          const corner = (t: number, c: number): THREE.Vector3 => at(t, c / cols, c % 2);
          const rig = (_: THREE.Vector3, i: number): Rig => [loose(i < 2 ? t1 : t0), phase + (i === 1 || i === 2 ? col + 1 : col) * 0.5, way[0], way[1]];
          fabric.face([corner(t1, col), corner(t1, col + 1), corner(t0, col + 1), corner(t0, col)], paint(row, col), rig);
        }
      }
    };
    const petrol = seed();
    const trim = seed();
    const dye = (isTrim: boolean, col: number): Paint =>
      isTrim ? { slot: 'secondary', seed: trim, tone: col % 2 ? -0.16 : 0 } : { slot: 'tint2', seed: petrol, tone: col % 2 ? -0.2 : 0.04 };
    const drapes = new Quarry();
    // Buttati sulla copertina, pendono verso il lastricato.
    for (const [side, from, to] of [[-1, 3.4, 4.4], [-1, 1.15, 2.15], [1, 2.95, 4.1], [1, 0.9, 1.85]] as const) {
      const section: readonly Point[] = [[0.27, 0.56], [0.2, 0.62], [-0.2, 0.62], [-0.29, 0.54], [-0.32, 0.34], [-0.29, 0.12], [-0.28, 0.03]];
      const at = (t: number, w: number, fold: number): THREE.Vector3 => {
        const s = from + (to - from) * (side > 0 ? 1 - w : w);
        const [u, v] = section[Math.round(t * 6)]!;
        return spot(s, side * (road(s).wide + u - (t > 0.5 ? fold * 0.05 : 0)), v);
      };
      const { yaw } = road(from);
      const inward: Point = [-side * Math.cos(yaw) * 0.09, -side * Math.sin(yaw) * 0.09];
      weave(drapes, at, [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 1], 8, inward, (row, col) => dye(row === 6, col), (t) => Math.max(0, t - 0.5) * 2);
    }
    drapes.into(banners.group, cloth);

    const flags = new Quarry();
    for (const x of [-1, 1]) {
      const hang = (t: number, w: number, fold: number): THREE.Vector3 => {
        const notch = t === 1 ? Math.abs(w - 0.5) * 0.5 : 0;
        return new THREE.Vector3(x * 0.98 + (w - 0.5) * 0.6, 9.2 - t * 3.6 - notch, 1.42 + t * 0.14 + fold * 0.05);
      };
      const stripe = (row: number, col: number): Paint => (row === 4 ? dye(true, col) : { slot: 'accent', seed: petrol, tone: col % 2 ? -0.3 : -0.12 });
      weave(flags, hang, [0, 0.3, 0.6, 0.9, 1], 2, [0, 0.17], stripe);
    }
    // La fiamma in cima, lunga e a coda di rondine: d'oro contro il viola. Il vento non segue la torre: soffia di traverso.
    const [across, along] = [Math.cos(TOWER.turn), Math.sin(TOWER.turn)];
    const stream = (t: number, w: number): THREE.Vector3 => {
      const reach = 0.04 + t * 2.5 - (t === 1 && w === 0.5 ? 0.5 : 0);
      return new THREE.Vector3(reach * across, 15.58 + (0.5 - w) * 0.62 * (1 - t * 0.5) - t * t * 0.3, reach * along);
    };
    const gilt = (row: number): Paint => ({ slot: 'secondary', seed: trim, tone: row % 2 ? 0 : -0.14 });
    weave(flags, stream, [0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.85, 1], 2, [-0.9 * along, 0.9 * across], gilt);
    flags.into(tower.group, cloth);
  }

  // ---------------------------------------------------------------- composizione
  /**
   * Il kit tiene ogni pezzo al suo posto per uno schermo largo: qui si aggiunge lo scarto per uno stretto. Il ponte si stringe,
   * le campane e le lanterne restano tonde.
   */
  const compose = (): void => {
    const aspect = innerWidth / innerHeight;
    const k = clamp(aspect * 0.5 + 0.39, 0.62, 1);
    if (k === fit.value.x) return;
    fit.value.set(k, clamp(aspect * 0.82, 0.6, 1));
    for (const group of [bridge.group, banners.group, ...banks]) group.scale.x = k;
    const shift = (group: THREE.Group, x: number, turn: number): void => void group.position.set(x * (k - 1) * Math.cos(turn), 0, x * (k - 1) * Math.sin(turn));
    shift(tower.group, TOWER.at.x, TOWER.turn);
    lanterns.forEach(({ mesh }, i) => {
      const { at, yaw } = lampSeats[i]!;
      shift(mesh.parent as THREE.Group, at.x, -yaw);
      lampValues[i]!.x = at.x * k;
    });
    birds.forEach(({ piece, at, turn }) => shift(piece.group, at.x, turn));
    gates.forEach(({ piece, bell }, i) => {
      const { x, yaw } = road(GATES[i]![0]);
      const [u, w] = [Math.cos(yaw) * k, Math.sin(yaw)];
      const wide = Math.hypot(u, w);
      shift(piece.group, x, -yaw);
      piece.group.rotation.y = yaw - Math.atan2(w, u);
      piece.group.scale.x = wide;
      bell.scale.x = 1 / wide;
    });
  };

  // ---------------------------------------------------------------- regia
  const wholeSpring = new Spring({ stiffness: 30, damping: 8 });
  const dawnSpring = new Spring({ stiffness: 10, damping: 6.2 });
  const swarmSpring = new Spring({ stiffness: 5, damping: 4 }, CALM);
  const awakeSpring = new Spring({ stiffness: 16, damping: 8 });
  const shock = { at: -9, force: 0 };
  const strikes = struckValues.map(() => ({ rise: new Spring({ stiffness: 70, damping: 6 }), tall: 1 }));
  const waves = rippleValues.map(() => ({ age: 99, x: 0, y: 0, z: -10, force: 0, reach: 8 }));
  const later: { in: number; run: () => void }[] = [];
  let nextWave = 0;
  let nextStrike = 0;
  let sinceEnter = 99;
  let isMending = false;
  let isKnocking = false;
  /** Secondi da quando il faro si è acceso. */
  let sweep = 99;
  const SWEEP = 2.6;
  let heard: Note[] = [];
  /** Secondi di vita di un cerchio d'aria. */
  const LIFE = 1.9;

  const after = (wait: number, run: () => void): void => void later.push({ in: wait, run });
  type Sound = 'bronze_bell' | 'glass_clink' | 'crystal_break' | 'lantern_door' | 'wind_gust' | 'wood_block';
  const sfx = (id: Sound, gain: number, rate = 1): void => emit({ type: 'sfx', id, gain, rate });
  const litCount = (): number => lanterns.reduce((sum, lamp) => sum + (lamp.isLit ? 1 : 0), 0);

  /** Un cerchio d'aria parte da qui: le schegge e il quarzo lo sentono quando ci passa davanti. */
  const send = (from: THREE.Vector3, force: number, reach = 9): void => {
    if (reducedMotion) return;
    // Chi suona davanti al titolo manda il cerchio dietro alle lettere, sulla stessa linea di vista: non le taglia mai.
    const far = Math.max(1, (EYE + 5) / (EYE - from.z));
    Object.assign(waves[nextWave]!, { age: 0, x: from.x * fit.value.x * far, y: from.y * far, z: EYE - (EYE - from.z) * far, force, reach });
    nextWave = (nextWave + 1) % RIPPLES;
  };
  const ringBell = (i: number, force: number): void => {
    const gate = gates[i]!;
    if (!reducedMotion) gate.swing.kick(force * (gate.swing.velocity < 0 ? -1 : 1));
  };
  const strikeQuartz = (name: string, point: THREE.Vector3): void => {
    let best: Shaft | null = null;
    let least = 99;
    for (const shaft of shafts.get(name) ?? []) {
      const off = Math.hypot(shaft.x - point.x / fit.value.x, shaft.z - point.z) - shaft.r;
      if (off < least) [best, least] = [shaft, off];
    }
    if (!best) return;
    const strike = strikes[nextStrike]!;
    struckValues[nextStrike]!.set(best.x, best.z, 0, 0);
    nextStrike = (nextStrike + 1) % strikes.length;
    strike.tall = (EYE - best.z) * 0.09;
    strike.rise.snap(0);
    strike.rise.target = strike.tall;
    after(1.5, () => (strike.rise.target = 0));
    send(new THREE.Vector3(best.x, best.top, best.z), 0.55, 5);
    const step = clamp(Math.round((best.top + 6) * 1.15), 0, CHIME.length - 1);
    sfx('glass_clink', 0.55, CHIME[step]! * 0.95);
    sfx('bronze_bell', 0.1, CHIME[step]! * 1.5);
  };

  /** Un passero salta, si allunga con il becco al cielo e manda la sua nota. */
  const chirp = (i: number, gain = 0): void => {
    const { name, at, size, sing } = birds[i]!;
    if (!reducedMotion) sing.kick(17);
    if (gain > 0) sfx('bronze_bell', gain, NOTES[name] * 2);
    send(at.clone().add(new THREE.Vector3(0, size, 0.2)), 0.45, 2.2);
  };

  const mend = (): void => {
    isMending = true;
    after(0.8, () => {
      wholeSpring.target = 1;
      swarmSpring.target = 1.1;
      Object.values(NOTES).forEach((rate, i) => after(i * 0.16, () => sfx('bronze_bell', 0.28, rate)));
      gates.forEach((_, i) => after(0.1 + i * 0.07, () => ringBell(i, 1.6)));
    });
    // Chiuse le giunte, la luce si allarga e finisce di dipingere tutto il foglio.
    after(1.2, () => {
      dawnSpring.target = 1;
      send(new THREE.Vector3(SUN.x, SUN.y, SUN.z + 3), 1, 20);
    });
    after(5.8, () => {
      dawnSpring.target = 0;
      wholeSpring.target = 0;
      wholeSpring.kick(-7);
      swarmSpring.target = CALM;
      sfx('crystal_break', 0.5);
      send(new THREE.Vector3(SUN.x + HIT[0] * SUN.r, SUN.y + HIT[1] * SUN.r, SUN.z + 3), 1, 17);
    });
    lanterns.forEach((_, i) =>
      after(6.8 + i * 0.3, () => {
        const lamp = lanterns[LAMPS.length - 1 - i]!;
        lamp.isLit = false;
        sfx('lantern_door', 0.12, 1.25 - i * 0.05);
        if (i === LAMPS.length - 1) isMending = false;
      }),
    );
  };
  const light = (i: number): void => {
    const lamp = lanterns[i]!;
    if (!reducedMotion) lamp.leap.kick(lamp.isLit ? 9 : 6.5);
    if (lamp.isLit) {
      sfx('wind_gust', 0.22, 1.7);
      return;
    }
    lamp.isLit = true;
    sfx('lantern_door', 0.45, 1.12);
    if (litCount() === LAMPS.length && !isMending) mend();
  };
  const lightNext = (): void => {
    if (isMending) return;
    const next = lanterns.findIndex((lamp) => !lamp.isLit);
    if (next >= 0) light(next);
  };
  const burst = (): void => {
    heard = [];
    swarmSpring.target = 1.5;
    swarmSpring.kick(5);
    birds.forEach((_, i) => [0, 0.36, 0.72].forEach((wait) => after(wait + i * 0.12, () => chirp(i))));
    after(2.4, () => (swarmSpring.target = CALM));
  };
  /** Una nota dell'oggetto: la lanterna dopo si accende e le campane del ponte la ripetono, sempre più piano. */
  const note = (name: Note): void => {
    heard = [...heard, name].slice(-3);
    after(0.12, () => chirp(birds.findIndex((bird) => bird.name === name)));
    send(new THREE.Vector3(0, 0.1, -5), 0.7, 8);
    after(0.16, lightNext);
    gates.forEach((gate, i) => {
      gate.wait = 0.3 + i * 0.15;
      gate.force = 1.7 - i * 0.1;
    });
    [0.18, 0.11, 0.06].forEach((gain, i) => after(0.5 + i * 0.42, () => sfx('bronze_bell', gain, NOTES[name])));
    if (new Set(heard).size === 3) after(0.5, burst);
  };

  const enter = (): void => {
    compose();
    // Con il set già montato il kit non fa il pop-up: allora anche sole e ponte sono già al loro posto.
    const isInstant = reducedMotion || gates[0]!.piece.group.parent!.visible;
    sinceEnter = isInstant ? 99 : 0;
    gather.value = isInstant ? 1 : 0;
    laid.value = isInstant ? END + 8 : NEAR;
  };

  return {
    air: { slot: 'accent', tone: 0.34, from: 13, to: 44, max: 0.6 },
    shadow: 0.7,
    wind: 0.8,
    update({ dt, time, onTwos, explode, pointer, presence }) {
      for (let i = later.length - 1; i >= 0; i--) {
        const job = later[i]!;
        job.in -= dt;
        if (job.in > 0) continue;
        later.splice(i, 1);
        job.run();
      }
      if (sinceEnter < 1.6) {
        sinceEnter += dt;
        gather.value = 1 - (1 - clamp(sinceEnter / 1, 0, 1)) ** 3;
        laid.value = NEAR + (END + 8 - NEAR) * clamp(sinceEnter / 1, 0, 1) ** 0.9;
      }
      wholeSpring.step(dt);
      dawnSpring.step(dt);
      swarmSpring.step(dt);
      if (!isKnocking) awakeSpring.target = litCount() / LAMPS.length;
      awakeSpring.step(dt);
      shock.at += dt * 17;
      sweep += dt;
      flow.value += reducedMotion ? 0 : dt * (1 + Math.max(0, swarmSpring.value - CALM) * 3);
      for (const lamp of lanterns) {
        lamp.level.target = lamp.isLit ? 1 : 0;
        if (reducedMotion) lamp.level.snap(lamp.level.target);
        lamp.level.step(dt);
        lamp.leap.step(dt);
      }
      for (const { rise } of strikes) rise.step(dt);
      for (const { sing } of birds) sing.step(dt);
      for (const wave of waves) wave.age += dt;
      gates.forEach((gate, i) => {
        if (gate.wait > 0) {
          gate.wait -= dt;
          if (gate.wait <= 0) {
            ringBell(i, gate.force);
            if (i % 2 === 0) send(gate.at, 0.5, 6);
          }
        }
        gate.swing.step(dt);
      });
      if (!onTwos && !reducedMotion) return;
      compose();

      // Da qui in poi si disegna a scatti di 1/12, come il resto.
      whole.value = reducedMotion ? wholeSpring.target : wholeSpring.value;
      dawn.value = 0.8 * Math.max(0, reducedMotion ? dawnSpring.target : dawnSpring.value);
      swarm.value = reducedMotion ? CALM : swarmSpring.value;
      awake.value = awakeSpring.value;
      {
        // Una passata da destra a sinistra, sopra tutto il cielo: si apre partendo e si chiude arrivando.
        const t = clamp(sweep / SWEEP, 0, 1);
        beacon.value.set(reducedMotion ? 2.5 : -0.5 + 4 * t * t * (3 - 2 * t), t < 1 ? Math.min(1, t * 7, (1 - t) * 7) : 0);
      }
      spread.value = explode;
      hop.value.set(shock.at, shock.at > END ? 0 : shock.force);
      const eye = EYE + palette.back.value;
      look.value.set(pointer.x / eye, pointer.y / eye, reducedMotion ? 0 : presence);
      lanterns.forEach((lamp, i) => {
        const flicker = reducedMotion ? 0 : Math.sin(time * 7 + i * 2.3) * 0.04;
        const level = clamp(lamp.level.value, 0, 1);
        lamp.mesh.userData.level = level;
        lampValues[i]!.w = level * (1 + flicker);
        leapValues[i]!.x = Math.max(0, lamp.leap.value);
      });
      birds.forEach(({ piece: { group }, sing, size }, i) => {
        // Si guardano attorno a scatti, e ogni tanto un saltello.
        const beat = time * 0.8 + i * 0.37;
        const glance = reducedMotion ? 0 : Math.sin(Math.floor(beat) * 12.9 + i * 4.1) * 0.75;
        const skip = !reducedMotion && Math.floor(beat) % 3 === i && beat % 1 < 0.2 ? Math.sin((beat % 1) * 5 * Math.PI) * 0.16 : 0;
        const song = clamp(sing.value, -0.4, 1.2);
        group.position.y = (Math.max(0, song) * 0.9 + skip) * size;
        group.rotation.set(-0.42 * Math.max(0, song), glance * (1 - clamp(song, 0, 1)), 0);
        group.scale.set(1 - song * 0.16, 1 + song * 0.3, 1 - song * 0.16);
      });
      strikes.forEach(({ rise, tall }, i) => {
        const height = reducedMotion ? rise.target : rise.value;
        struckValues[i]!.z = height;
        struckValues[i]!.w = clamp(height / tall, 0, 1);
      });
      waves.forEach((wave, i) => {
        const t = clamp(wave.age / LIFE, 0, 1);
        const radius = 0.4 + wave.reach * (1 - (1 - t) ** 2);
        const ink = t < 1 ? wave.force * (1 - t) : 0;
        hoopValues[i]!.set(wave.x, wave.y, wave.z, ink > 0 ? radius : 0);
        rippleValues[i]!.set(wave.x / (eye - wave.z), wave.y / (eye - wave.z), radius / (eye - wave.z), ink);
      });
      gates.forEach(({ bell, swing }, i) => {
        const idle = reducedMotion ? 0 : Math.sin(time * 1.15 + i * 0.9) * 0.045;
        bell.rotation.set(swing.value * 0.22, 0, idle + swing.value);
      });
    },
    onEvent(event) {
      if (event.type !== 'sfx') return;
      if (event.id === 'bronze_bell') {
        const name = (Object.keys(NOTES) as Note[]).find((key) => Math.abs((event.rate ?? 1) / NOTES[key] - 1) < 0.02);
        if (name) note(name);
      } else if (event.id === 'wood_block') send(new THREE.Vector3(0, -0.2, -5), 0.3, 4);
      else if (event.id === 'lantern_door') lanterns.forEach((lamp, i) => lamp.isLit && !reducedMotion && after(0.1 + i * 0.05, () => lamp.leap.kick(5)));
      else if (event.id === 'paper_slide') swarmSpring.kick(1.6);
    },
    onImpact(origin, strength) {
      shock.at = -1;
      shock.force = reducedMotion ? 0 : 0.34 * strength;
      swarmSpring.kick(strength * 1.8);
      send(new THREE.Vector3(origin.x, origin.y, -5), strength, 12);
    },
    onTap(name, point) {
      const [kind, n] = [name.replace(/-\d+$/, ''), Number(/\d+$/.exec(name)?.[0] ?? 1) - 1];
      if (kind === 'lanterna') light(n);
      else if (kind === 'campana') {
        ringBell(n, 2.1);
        send(gates[n]!.at, 1, 10);
        sfx('bronze_bell', 0.5, CHIME[n]);
      } else if (kind === 'torre') {
        // Due colpi alla porta, poi qualcuno sveglia il faro: le finestre si accendono salendo e un fascio attraversa il cielo.
        isKnocking = true;
        awakeSpring.target = 1.05;
        [0, 0.17].forEach((wait) => after(wait, () => sfx('wood_block', 0.4, 0.62)));
        after(0.5, () => sfx('bronze_bell', 0.4, NOTES.la / 2));
        after(0.5, () => {
          sweep = 0;
          send(TOWER.at.clone().setY(TOWER.at.y + 10.9), 0.9, 12);
        });
        after(3, () => (isKnocking = false));
      } else if (kind === 'passero') chirp(n, 0.32);
      else strikeQuartz(name, point);
    },
    onEnter: enter,
    onLeave() {
      // Le azioni in coda si perdono: ciò che avrebbero rimesso a posto va rimesso qui. Le lanterne accese restano accese.
      later.length = 0;
      wholeSpring.snap(0);
      dawnSpring.snap(0);
      swarmSpring.snap(CALM);
      for (const { rise } of strikes) rise.snap(0);
      if (isMending) for (const lamp of lanterns) lamp.isLit = false;
      isMending = false;
      isKnocking = false;
      sweep = 99;
    },
  };
}
