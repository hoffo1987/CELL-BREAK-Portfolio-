import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { atan, attribute, cameraPosition, dot, float, floor, fract, fwidth, hash, int, length, max, min, mix, normalize, normalWorld, positionLocal, positionWorld, smoothstep, step, uniform, userData, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { Notte } from '../../worlds/motivo/notte';
import { extrude, softLathe, tube } from '../artifacts/kit';
import { type FloatNode, type Vec2Node, type Vec3Node, writeCelAttribute } from '../celPipeline';
import type { SlotName } from '../palette';
import { clamp, random, type SetKit, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * MOTIVO, "La piazza storta": una città di case alte che si sporgono tutte verso la luna, ad anfiteatro intorno a una
 * piazza che è un orologio di pietra. Più la luna è vicina, più le case si piegano verso di lei e la luce cala.
 * Tra i tetti corrono fili di maschere: quando la figura scambia il volto, due maschere si scambiano il posto.
 */

type Vec3 = readonly [number, number, number];
const { PI, sin, cos, abs, hypot } = Math;

const FLOOR = -2.6;
/** Il centro della piazza sta sotto l'oggetto, un po' indietro; oltre l'orlo dell'isola ci sono solo nuvole. */
const HEART: Vec3 = [0, FLOOR, -3];
const ISLAND = 10.6;
const HOUR = PI / 6;
/** Secondi tra uno scatto e l'altro della piazza. */
const TICK = 2.6;

// ------------------------------------------------------------------ muratura

/** Come si piega una casa: il piede resta a terra, la punta arriva a `reach`, il tetto fa ancora un ricciolo. */
interface Bend {
  height: number;
  /** Spostamento della punta nel piano della casa: x a destra, z verso chi guarda. */
  reach: readonly [number, number];
  curl?: readonly [from: number, by: number];
}

const bent = new THREE.Vector3();

/** Il punto `p` della casa dritta, dove finisce quando la casa è piegata. Restituisce l'inclinazione in quel punto. */
function bendPoint(p: THREE.Vector3, { height, reach, curl = [1, 0] }: Bend, out: THREE.Vector3): number {
  const far = hypot(reach[0], reach[1]) || 1e-6;
  const dx = reach[0] / far;
  const dz = reach[1] / far;
  const s = Math.max(0, p.y / height);
  const room = Math.max(1e-3, 1 - curl[0]);
  const c = Math.max(0, (s - curl[0]) / room);
  const along = far * s * (0.42 + 0.58 * s) + curl[1] * c * c;
  const tilt = Math.atan((far * (0.42 + 1.16 * s) + (curl[1] * 2 * c) / room) / height);
  const u = p.x * dx + p.z * dz;
  const v = p.z * dx - p.x * dz;
  const nu = along + u * cos(tilt);
  out.set(nu * dx - v * dz, p.y - (far * far * s * s * 0.42) / height - u * sin(tilt), nu * dz + v * dx);
  return tilt;
}

/** Trave con le giunture: piegandosi diventa una curva e non uno spigolo. */
const beam = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d, 1, Math.max(1, Math.ceil(h / 0.42)), 1);

/** Porta, finestra o nicchia: dritta sotto e tonda sopra. */
function arch(w: number, h: number, depth: number): THREE.BufferGeometry {
  const r = w / 2;
  const points: [number, number][] = [
    [-r, 0],
    [r, 0],
  ];
  for (let i = 0; i <= 6; i++) points.push([cos((i / 6) * PI) * r, h - r * 0.9 + sin((i / 6) * PI) * r * 0.9]);
  return extrude(points, depth, 0);
}

/** Falda di un tetto tra due quote, a base quadrata o tonda: ogni fila di tegole è un anello un po' più largo di quello sopra. */
function skirt(sides: number, rx: number, rz: number, y0: number, f0: number, y1: number, f1: number): THREE.BufferGeometry {
  const k = sides === 4 ? Math.SQRT2 : 1;
  const corner = (i: number, f: number, y: number): Vec3 => {
    const a = ((i + 0.5) / sides) * PI * 2;
    return [cos(a) * rx * f * k, y, sin(a) * rz * f * k];
  };
  const p: number[] = [];
  for (let i = 0; i < sides; i++) {
    const [a0, b0, a1, b1] = [corner(i, f0, y0), corner(i + 1, f0, y0), corner(i, f1, y1), corner(i + 1, f1, y1)];
    p.push(...a0, ...a1, ...b0, ...b0, ...a1, ...b1, 0, y0, 0, ...a0, ...b0);
  }
  return flat(p);
}

/** Lastra di pietra ad arco, per le corone della piazza. */
function wedge(r0: number, r1: number, a0: number, a1: number, h: number, n = 1): THREE.BufferGeometry {
  const at = (r: number, a: number, y: number): Vec3 => [cos(a) * r, y, sin(a) * r];
  const p: number[] = [];
  const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): void => void p.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    const b = a0 + ((a1 - a0) * (i + 1)) / n;
    quad(at(r0, a, h), at(r0, b, h), at(r1, b, h), at(r1, a, h));
    quad(at(r1, a, h), at(r1, b, h), at(r1, b, 0), at(r1, a, 0));
    quad(at(r0, b, h), at(r0, a, h), at(r0, a, 0), at(r0, b, 0));
  }
  quad(at(r0, a0, h), at(r1, a0, h), at(r1, a0, 0), at(r0, a0, 0));
  quad(at(r1, a1, h), at(r0, a1, h), at(r0, a1, 0), at(r1, a1, 0));
  return flat(p);
}

function flat(points: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Quasi piatto in gronda, ripido in punta: quota e larghezza, 0-1. */
const BRIM = [
  [0, 1],
  [0.09, 0.8],
  [0.24, 0.61],
  [0.42, 0.43],
  [0.61, 0.27],
  [0.8, 0.13],
  [1, 0.015],
] as const;

/** Un vetro che si accende e si spegne quando gli pare; una luce che non si spegne mai. */
const WINDOW = 1;
const LANTERN = 2;

/**
 * Il muratore: raccoglie solidi dritti e li consegna già piegati, tutti insieme. Lavora su una facciata per volta:
 * x a destra, y in alto, z verso chi guarda.
 */
class Mason {
  /** Muri e legni hanno un segno solo per casa: a gesso restano le sagome, non le loro giunture. */
  readonly wall: number;
  readonly timber: number;
  private readonly parts: THREE.BufferGeometry[] = [];
  private readonly frame = new THREE.Matrix4();
  private readonly place = new THREE.Matrix4();

  constructor(private readonly kit: SetKit) {
    this.wall = kit.nextSeed();
    this.timber = kit.nextSeed();
  }

  add(geometry: THREE.BufferGeometry, slot: SlotName, { at = [0, 0, 0], rot = [0, 0, 0], scale = 1, tone = 0, glow = 0, outline }: SetPlacement = {}): this {
    const size = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale);
    this.place.compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), size).premultiply(this.frame);
    geometry.applyMatrix4(this.place);
    writeCelAttribute(geometry, slot, outline ?? this.kit.nextSeed(), glow, tone);
    for (const name of Object.keys(geometry.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'aCel') geometry.deleteAttribute(name);
    if (!geometry.index) geometry.setIndex(Array.from({ length: geometry.getAttribute('position').count }, (_, i) => i));
    this.parts.push(geometry);
    return this;
  }

  /** Si lavora in un altro angolo: un'altra facciata, un abbaino, una torretta. */
  within(at: Vec3, turn: number, work: () => void): this {
    const before = this.frame.clone();
    this.frame.multiply(new THREE.Matrix4().makeRotationY(turn).setPosition(...at));
    work();
    this.frame.copy(before);
    return this;
  }

  /** Legno strutturale: scuro, senza giunture nel disegno. */
  wood(geometry: THREE.BufferGeometry, at: Vec3, rot: Vec3 = [0, 0, 0], tone = -0.12): this {
    return this.add(geometry, 'body', { at, rot, tone, outline: this.timber });
  }

  /** Qualche mattone scoperto, sparso: basta a dire pietra. */
  bricks(count: number, w: number, h: number, tone: number, rnd: (min: number, max: number) => number): this {
    for (let i = 0; i < count; i++) {
      const y = Math.floor(rnd(0.6, h / 0.15 - 0.4)) * 0.15;
      this.add(beam(rnd(0.16, 0.26), 0.1, 0.05), 'accent', { at: [rnd(-0.42, 0.42) * w, y, 0], tone: tone + (i % 3 ? 0.16 : -0.2), outline: this.wall });
    }
    return this;
  }

  window(x: number, y: number, w: number, h: number, { shutters, glow = WINDOW }: { shutters?: SlotName; glow?: number } = {}): this {
    this.wood(arch(w + 0.1, h + 0.1, 0.1), [x, y - 0.05, 0], [0, 0, 0], -0.2);
    this.add(arch(w, h, 0.06), 'secondary', { at: [x, y, 0.035], glow });
    this.wood(beam(0.032, h, 0.03), [x, y + h / 2, 0.07], [0, 0, 0], -0.2);
    this.wood(beam(w, 0.032, 0.03), [x, y + h * 0.46, 0.07], [0, 0, 0], -0.2);
    this.add(beam(w + 0.2, 0.055, 0.16), 'accent', { at: [x, y - 0.07, 0.04], tone: 0.28 });
    if (shutters) for (const side of [-1, 1]) this.add(beam(w * 0.5, h * 0.94, 0.04), shutters, { at: [x + side * (w * 0.8 + 0.03), y + h * 0.46, 0.09], rot: [0, side * -0.45, 0], tone: -0.3 });
    return this;
  }

  /** `open`: dalla porta esce la luce. */
  door(x: number, w: number, h: number, open = false): this {
    this.add(arch(w + 0.16, h + 0.1, 0.12), 'accent', { at: [x, 0, 0], tone: 0.24 });
    this.add(arch(w, h, 0.08), open ? 'secondary' : 'board', { at: [x, 0, 0.04], tone: -0.05, glow: open ? LANTERN : 0 });
    this.add(beam(w + 0.3, 0.09, 0.3), 'accent', { at: [x, 0.02, 0.1], tone: 0.1 });
    return open ? this : this.add(new THREE.SphereGeometry(0.025, 6, 5), 'copper', { at: [x + w * 0.3, h * 0.45, 0.1] });
  }

  /** Tetto a cappello: il tono alterna a ogni fila di tegole; `seams` dice ogni quante file si vede una cucitura. */
  hat(sides: number, rx: number, rz: number, y: number, h: number, slot: SlotName, tone: number, { rows = 6, seams = 2 } = {}): this {
    const first = this.kit.nextSeed();
    for (let i = 0; i < rows; i++) {
      const [t0, f0] = BRIM[i]!;
      const [t1, f1] = i === rows - 1 ? BRIM[6] : BRIM[i + 1]!;
      this.add(skirt(sides, rx, rz, y + t0 * h - 0.03, f0 * 1.05, y + t1 * h, f1), slot, { tone: tone + (i % 2 ? 0.07 : -0.04), outline: first + Math.floor(i / seams) * 0.5 });
    }
    return this;
  }

  /** Abbaino: una casetta che esce dal tetto, col suo cappello. L'origine è il davanzale. */
  dormer(at: Vec3, size: number, tone: number, tiles: SlotName, tilesTone: number, glow = WINDOW): this {
    return this.within(at, 0, () => {
      this.add(beam(0.44 * size, 0.5 * size, 0.6 * size), 'accent', { at: [0, 0.2 * size, -0.3 * size], tone });
      this.window(0, 0.04 * size, 0.25 * size, 0.33 * size, { glow });
      this.within([0, 0, -0.16 * size], 0, () => this.hat(4, 0.34 * size, 0.42 * size, 0.44 * size, 0.56 * size, tiles, tilesTone, { rows: 3, seams: 3 }));
    });
  }

  /** Comignolo in due pezzi che non si parlano. Restituisce la bocca, da cui esce il fumo. */
  chimney(x: number, y: number, z: number, h: number, size = 0.24, lean = 0.08): Vec3 {
    this.add(beam(size, h, size), 'board', { at: [x, y + h / 2, z], rot: [0, 0, lean], tone: -0.25 });
    const top: Vec3 = [x - sin(lean) * h, y + h, z];
    this.add(beam(size + 0.1, 0.08, size + 0.1), 'accent', { at: top, rot: [0, 0, lean], tone: 0.05 });
    this.add(new THREE.CylinderGeometry(size * 0.26, size * 0.34, 0.18, 8), 'copper', { at: [top[0], top[1] + 0.12, z], rot: [0, 0, -lean * 1.5], tone: -0.25 });
    return [top[0], top[1] + 0.22, z];
  }

  /** Lanterna appesa a un braccio di ferro. `side` dice da che parte sporge. */
  lantern(x: number, y: number, side: number, size = 1): this {
    this.wood(beam(0.3 * size, 0.035, 0.035), [x + side * 0.14 * size, y, 0.06]);
    return this.within([x + side * 0.26 * size, y - 0.03, 0.08], 0, () => {
      this.add(new THREE.CylinderGeometry(0.065 * size, 0.05 * size, 0.16 * size, 6), 'secondary', { at: [0, -0.16 * size, 0], glow: LANTERN });
      this.add(new THREE.ConeGeometry(0.105 * size, 0.09 * size, 6), 'rubber', { at: [0, -0.04 * size, 0] });
      this.add(new THREE.CylinderGeometry(0.06 * size, 0.045 * size, 0.03 * size, 6), 'rubber', { at: [0, -0.25 * size, 0] });
    });
  }

  /** Scala esterna di legno: gradini, fianco, corrimano. */
  stairs(x0: number, y0: number, x1: number, y1: number, z: number, width: number): this {
    const [dx, dy] = [x1 - x0, y1 - y0];
    const n = Math.max(3, Math.round(abs(dy) / 0.095));
    const step = this.kit.nextSeed();
    for (let i = 0; i < n; i++) this.add(beam(abs(dx) / n + 0.03, 0.045, width), 'board', { at: [x0 + (dx * (i + 0.5)) / n, y0 + (dy * (i + 1)) / n, z], tone: 0.12, outline: step });
    const slope = Math.atan2(dy, dx);
    const long = hypot(dx, dy);
    const [x, y, front] = [(x0 + x1) / 2, (y0 + y1) / 2, z + width / 2];
    this.wood(beam(long, 0.075, 0.04), [x, y - 0.03, front], [0, 0, slope]);
    this.wood(beam(long, 0.04, 0.045), [x, y + 0.3, front], [0, 0, slope]);
    for (let i = 0; i <= n; i += 3) this.wood(beam(0.032, 0.32, 0.032), [x0 + (dx * i) / n, y0 + (dy * i) / n + 0.15, front]);
    return this;
  }

  /** Fonde tutto e lo piega. Da dritto a piegato ogni vertice si sposta di `aBend`: lo shader ne fa una molla. */
  finish(bend?: Bend): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts, false);
    for (const part of this.parts) part.dispose();
    const at = merged.getAttribute('position');
    const normal = merged.getAttribute('normal');
    const moved = new Float32Array(at.count * 3);
    if (bend) {
      const p = new THREE.Vector3();
      const far = hypot(...bend.reach) || 1e-6;
      const [dx, dz] = [bend.reach[0] / far, bend.reach[1] / far];
      for (let i = 0; i < at.count; i++) {
        p.set(at.getX(i), at.getY(i), at.getZ(i));
        const tilt = bendPoint(p, bend, bent);
        moved.set([bent.x - p.x, bent.y - p.y, bent.z - p.z], i * 3);
        at.setXYZ(i, bent.x, bent.y, bent.z);
        const along = normal.getX(i) * dx + normal.getZ(i) * dz;
        const across = normal.getZ(i) * dx - normal.getX(i) * dz;
        const turned = along * cos(tilt) + normal.getY(i) * sin(tilt);
        normal.setXYZ(i, turned * dx - across * dz, normal.getY(i) * cos(tilt) - along * sin(tilt), turned * dz + across * dx);
      }
    }
    merged.setAttribute('aBend', new THREE.BufferAttribute(moved, 3));
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  }
}

// ------------------------------------------------------------------ progetti delle case

interface Built {
  height: number;
  smoke: Vec3[];
}

interface Cottage {
  w: number;
  d: number;
  /** Da che parte sta la luna: lì scende la scala. */
  side: 1 | -1;
  tone: number;
  tiles: SlotName;
  tilesTone: number;
  shutters: SlotName;
  seed: number;
}

/** Casetta con la cantina di pietra, la scala fuori e un cappello più grande di lei. */
function cottage(m: Mason, { w, d, side, tone, tiles, tilesTone, shutters, seed }: Cottage): Built {
  const rnd = random(seed);
  const base = 0.62;
  const loft = 0.5;
  const eaves = base + 0.07 + loft;
  m.add(beam(w * 0.88, base + 0.3, d * 0.9), 'accent', { at: [0, base / 2 - 0.15, 0], tone: tone - 0.1, outline: m.wall });
  m.wood(beam(w + 0.12, 0.09, d + 0.12), [0, base + 0.03, 0]);
  m.add(beam(w, loft, d), 'accent', { at: [0, base + 0.07 + loft / 2, 0], tone, outline: m.wall });
  m.within([0, 0, d * 0.45], 0, () => {
    m.bricks(9, w * 0.88, base, tone - 0.1, rnd);
    m.door(-side * w * 0.24, 0.3, 0.46);
    m.lantern(-side * w * 0.04, 0.5, side, 0.9);
  });
  m.within([0, base + 0.08, d / 2], 0, () => {
    for (const x of [-0.48, -0.16, 0.48]) m.wood(beam(0.07, loft, 0.06), [x * w, loft / 2, 0]);
    m.wood(beam(0.06, loft * 1.05, 0.05), [-side * 0.32 * w, loft / 2, 0], [0, 0, side * 0.55]);
    m.window(side * w * 0.32, 0.12, 0.24, 0.29, { shutters });
    m.add(arch(0.25, 0.42, 0.07), 'board', { at: [side * w * 0.01, 0, 0.02], tone: 0.1 });
  });
  m.stairs(side * (w / 2 + 0.36), 0, side * w * 0.12, base + 0.06, d / 2 + 0.2, 0.3);
  m.add(beam(w * 0.3, 0.06, 0.36), 'board', { at: [0, base + 0.04, d / 2 + 0.18], tone: 0.05 });
  m.hat(4, w / 2 + 0.24, d / 2 + 0.24, eaves, 1.02, tiles, tilesTone, { seams: 3 });
  m.dormer([-side * 0.04, eaves + 0.14, d / 2 + 0.04], 0.86, tone, tiles, tilesTone + 0.05, LANTERN);
  return { height: eaves + 1.02, smoke: [m.chimney(-side * w * 0.3, eaves + 0.05, -0.05, 0.72, 0.22, side * 0.12)] };
}

interface Townhouse {
  w: number;
  d: number;
  floors: readonly number[];
  roof: number;
  side: 1 | -1;
  tone: number;
  tiles: SlotName;
  tilesTone: number;
  shutters?: SlotName;
  /** Una torretta tonda appesa all'angolo verso la luna. */
  turret?: boolean;
  /** Ai lati, sotto i testi della pagina, il disegno resta semplice. */
  plain?: boolean;
  seed: number;
}

/** Casa alta: ogni piano sporge un po' più di quello sotto, come se spingesse per vedere meglio. */
function townhouse(m: Mason, { w, d, floors, roof, side, tone, tiles, tilesTone, shutters, turret = false, plain = false, seed }: Townhouse): Built {
  const rnd = random(seed);
  const jetty = 0.055;
  let y = 0;
  floors.forEach((h, i) => {
    const wide = w + i * jetty;
    const deep = d + i * jetty;
    const shift = rnd(-0.05, 0.05);
    const buried = i === 0 ? 0.4 : 0;
    m.add(beam(wide, h + buried, deep), 'accent', { at: [shift, y + (h - buried) / 2, 0], tone: tone + (i === 0 ? -0.1 : rnd(-0.05, 0.05)), outline: m.wall });
    m.wood(beam(wide + 0.18, 0.12, deep + 0.18), [shift, y + h, 0], [0, 0, rnd(-0.02, 0.02)]);
    m.within([shift, y, deep / 2], 0, () => {
      // Il pianterreno sta dietro alle casette e ai testi: solo la porta.
      if (i === 0) {
        m.door(side * w * 0.18, 0.42, h * 0.66);
        if (!plain) m.bricks(8, wide, h, tone - 0.1, rnd);
        return;
      }
      for (const x of plain ? [-0.49, 0.49] : [-0.49, 0, 0.49]) m.wood(beam(0.09, h, 0.06), [x * wide, h / 2, 0]);
      if (!plain && i % 2) for (const x of [-1, 1]) m.wood(beam(0.07, h * 1.02, 0.05), [x * wide * 0.37, h / 2, 0], [0, 0, x * -0.42]);
      const count = plain ? 1 : 2;
      for (let k = 0; k < count; k++) m.window((count === 1 ? rnd(-0.1, 0.1) : (k - 0.5) * 0.5) * wide, h * 0.26 + rnd(-0.04, 0.04), 0.32, 0.46, { shutters: i % 2 ? undefined : shutters });
    });
    // La parete verso la luna ha una finestra sola, e si vede da lontano.
    if (i > 0) m.within([shift + (side * wide) / 2, y, 0], (side * PI) / 2, () => m.window(rnd(-0.2, 0.2), h * 0.28, 0.32, 0.42));
    y += h;
  });
  const wide = w + floors.length * jetty;
  const deep = d + floors.length * jetty;
  m.hat(4, wide / 2 + 0.28, deep / 2 + 0.28, y, roof, tiles, tilesTone, { seams: plain ? 3 : 2 });
  m.dormer([side * wide * 0.12, y + roof * 0.12, deep / 2 + 0.02], clamp(roof * 0.55, 0.85, 1.35), tone, tiles, tilesTone + 0.06, plain ? WINDOW : LANTERN);
  if (turret) {
    m.within([side * wide * 0.5, y - 2.2, deep * 0.42], 0, () => {
      m.add(new THREE.CylinderGeometry(0.4, 0.08, 0.5, 10), 'body', { at: [0, -0.2, 0], tone: -0.05 });
      m.add(new THREE.CylinderGeometry(0.42, 0.4, 1.05, 10, 3), 'accent', { at: [0, 0.55, 0], tone: tone + 0.1 });
      m.within([0, 0, 0.4], 0, () => m.window(0, 0.38, 0.22, 0.36, { glow: LANTERN }));
      m.hat(10, 0.6, 0.6, 1.05, 1.35, tiles, tilesTone + 0.05, { rows: 5 });
    });
  }
  return { height: y + roof, smoke: [m.chimney(-side * wide * 0.3, y + roof * 0.08, 0, roof * 0.6, plain ? 0.3 : 0.26, side * 0.1)] };
}

/** Quota del quadrante sulla torre: esce appena sopra il titolo. */
const FACE = { y: 7.28, z: 0.86, r: 0.56 };

/** La torre dell'orologio, con la scala che le gira intorno e la porta a mezz'aria. */
function tower(m: Mason): Built {
  const rnd = random(4);
  const stone = (r1: number, r0: number, y0: number, y1: number, tone: number): void => {
    m.add(new THREE.CylinderGeometry(r1, r0, y1 - y0, 8, Math.ceil((y1 - y0) / 0.5)).toNonIndexed(), 'accent', { at: [0, (y0 + y1) / 2, 0], rot: [0, PI / 8, 0], tone, outline: m.wall });
  };
  stone(0.76, 0.9, -0.4, 1.75, 0.02);
  stone(0.7, 0.76, 1.75, 3.9, 0.08);
  stone(0.76, 0.7, 3.9, 6, 0.02);
  stone(1.06, 0.76, 6, 6.4, -0.1);
  for (const [r, y] of [[0.76, 1.75], [0.7, 3.9], [0.76, 6]] as const) m.wood(new THREE.CylinderGeometry(r + 0.07, r + 0.04, 0.14, 8), [0, y, 0], [0, PI / 8, 0]);
  for (const [turn, r] of [[0, 0.75], [-PI / 4, 0.76], [PI / 4, 0.76]] as const) m.within([sin(turn) * r, 0, cos(turn) * r], turn, () => m.bricks(9, 0.6, 5.6, 0.02, rnd));
  for (const [a, y] of [[-0.35, 2.6], [0.3, 4.3], [-0.1, 5.1]] as const) m.within([sin(a) * 0.68, y, cos(a) * 0.68], a, () => m.window(0, 0, 0.2, 0.42));
  // La scala parte da terra dalla parte della piazza, sale passando davanti e poi gira dietro.
  const helix = (t: number, r: number, up: number): Vec3 => [cos(PI * (1 - 3 * t)) * r, t * 4.6 + up, sin(PI * (1 - 3 * t)) * r];
  const STEPS = 45;
  const step = m.timber + 0.5;
  for (let i = 0; i < STEPS; i++) {
    const t = (i + 0.5) / STEPS;
    m.add(beam(0.42, 0.07, 0.27), 'board', { at: helix(t, 1.06, 0), rot: [0, PI * (3 * t - 1), 0], tone: i % 2 ? 0.2 : 0.02, outline: step });
    if (i % 4 === 0) m.wood(beam(0.04, 0.36, 0.04), helix(t, 1.25, 0.18));
  }
  for (const [up, r] of [[0.37, 0.03], [-0.05, 0.045]] as const) m.wood(tube(Array.from({ length: 28 }, (_, i) => helix(i / 27, 1.26, up)), r, 84, 4), [0, 0, 0]);
  m.within([0, 0.9, 0.79], 0, () => m.door(0.1, 0.36, 0.6, true).lantern(0.42, 0.72, 1, 1.4));

  m.add(beam(1.72, 1.62, 1.6), 'accent', { at: [0, 7.21, 0], tone: 0.06 });
  for (const y of [6.44, 8.02]) m.wood(beam(1.96, 0.13, 1.84), [0, y, 0]);
  for (const x of [-0.84, 0.84]) m.wood(beam(0.13, 1.56, 0.1), [x, 7.22, 0.8]);
  // Il quadrante: smalto chiaro, dodici tacche, un cerchio d'ottone.
  m.within([0, FACE.y, FACE.z - 0.06], 0, () => {
    m.add(new THREE.CylinderGeometry(FACE.r, FACE.r, 0.08, 28), 'cream', { rot: [PI / 2, 0, 0], glow: 0.32 });
    m.add(new THREE.TorusGeometry(FACE.r + 0.03, 0.06, 6, 28), 'copper', { at: [0, 0, 0.03], tone: -0.08 });
    for (let i = 0; i < 12; i++) m.wood(beam(i % 3 ? 0.035 : 0.06, i % 3 ? 0.09 : 0.14, 0.02), [sin(i * HOUR) * FACE.r * 0.8, cos(i * HOUR) * FACE.r * 0.8, 0.05], [0, 0, -i * HOUR], -0.5);
  });
  // Sopra il quadrante la cella della campana, aperta.
  for (const [x, z] of [[-0.6, 0.55], [0.6, 0.55], [-0.6, -0.55], [0.6, -0.55]] as const) m.add(beam(0.16, 1, 0.16), 'accent', { at: [x, 8.55, z] });
  m.add(softLathe([[0, 0.42], [0.12, 0.4], [0.17, 0.2], [0.21, 0.05], [0.31, -0.06], [0.3, -0.1], [0, -0.1]], 16), 'copper', { at: [0, 8.42, 0], tone: -0.05 });
  m.hat(4, 1.16, 1.08, 9.05, 2.3, 'body', -0.2);
  return { height: 11.35, smoke: [] };
}

// ------------------------------------------------------------------ maschere

/** Le quattro facce dell'oggetto, ridisegnate per essere lette da lontano. Pendono dall'origine e guardano avanti. */
const FACES: readonly ((m: Mason) => void)[] = [
  // Ardere: un sole arrabbiato.
  (m) => {
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * PI * 2 + 0.24;
      const long = i % 2 ? 0.2 : 0.3;
      m.add(new THREE.ConeGeometry(0.085, long, 4), 'secondary', { at: [cos(a) * (0.29 + long / 2), -0.5 + sin(a) * (0.29 + long / 2), -0.03], rot: [0, 0, a - PI / 2 + 0.25], tone: i % 2 ? -0.42 : -0.24, outline: m.wall });
    }
    m.add(new THREE.SphereGeometry(0.31, 16, 10), 'secondary', { at: [0, -0.5, 0], scale: [1, 1.04, 0.5], tone: 0.04 });
    for (const side of [-1, 1]) {
      m.add(beam(0.21, 0.055, 0.06), 'rubber', { at: [side * 0.12, -0.4, 0.15], rot: [0, 0, side * 0.42] });
      m.add(new THREE.SphereGeometry(0.045, 8, 6), 'rubber', { at: [side * 0.12, -0.48, 0.145], scale: [1.3, 0.8, 0.5] });
    }
    m.add(arch(0.24, 0.12, 0.05), 'rubber', { at: [0, -0.7, 0.13] });
  },
  // Andare: un becco di foglia e un ventaglio di piume.
  (m) => {
    for (let i = 0; i < 9; i++) {
      const a = PI / 2 + (i - 4) * 0.33;
      const long = 0.32 - abs(i - 4) * 0.018;
      m.add(new THREE.ConeGeometry(0.06, long, 4), 'tint1', { at: [cos(a) * (0.2 + long / 2), -0.42 + sin(a) * (0.13 + long / 2), -0.03], rot: [0, 0, a - PI / 2], tone: i % 2 ? 0.35 : -0.25, outline: m.wall });
    }
    const [top, tip, low, brow]: Vec3[] = [[0, -0.2, 0.06], [0, -0.74, 0.13], [0, -0.98, 0.02], [0, -0.32, 0.17]];
    for (const side of [-1, 1]) {
      const wide: Vec3 = [side * 0.3, -0.38, -0.02];
      const faces = [[top!, wide, brow!], [wide, low!, tip!], [wide, tip!, brow!]].map((f) => (side > 0 ? f.toReversed() : f));
      m.add(flat(faces.flat(2)), 'tint1', { tone: side > 0 ? -0.22 : 0.12 });
      m.add(beam(0.16, 0.05, 0.04), 'rubber', { at: [side * 0.13, -0.44, 0.1], rot: [0, side * 0.5, side * -0.35] });
    }
    m.add(beam(0.035, 0.46, 0.05), 'board', { at: [0, -0.56, 0.16], tone: -0.1 });
  },
  // Restare: un blocco che non si sposta.
  (m) => {
    m.add(beam(0.54, 0.6, 0.24), 'tint2', { at: [0, -0.56, 0] });
    m.add(beam(0.68, 0.16, 0.32), 'tint2', { at: [0, -0.24, 0], tone: 0.14 });
    m.add(beam(0.42, 0.08, 0.05), 'tint2', { at: [0, -0.4, 0.13], tone: 0.45 });
    for (const side of [-1, 1]) m.add(beam(0.15, 0.06, 0.03), 'rubber', { at: [side * 0.13, -0.52, 0.125] });
    m.add(beam(0.09, 0.2, 0.08), 'tint2', { at: [0, -0.56, 0.14], tone: 0.3 });
    m.add(beam(0.32, 0.07, 0.03), 'rubber', { at: [0, -0.74, 0.125] });
  },
  // Chiamare: una campana con la bocca aperta.
  (m) => {
    m.add(softLathe([[0, 0.4], [0.1, 0.38], [0.19, 0.27], [0.23, 0.1], [0.29, -0.12], [0.4, -0.36], [0.37, -0.42], [0, -0.42]], 16), 'tint3', { at: [0, -0.5, 0], scale: [1, 1, 0.55] });
    m.add(new THREE.SphereGeometry(0.13, 12, 8), 'rubber', { at: [0, -0.68, 0.12], scale: [0.85, 1.25, 0.5] });
    for (const side of [-1, 1]) {
      m.add(beam(0.16, 0.045, 0.04), 'rubber', { at: [side * 0.11, -0.4, 0.115], rot: [0, side * 0.3, side * -0.5] });
      m.add(new THREE.SphereGeometry(0.032, 6, 5), 'rubber', { at: [side * 0.11, -0.47, 0.115] });
    }
  },
];

// ------------------------------------------------------------------ il set

interface House {
  name: string;
  piece: SetPiece;
  mesh: THREE.Mesh;
  at: THREE.Vector3;
  yaw: number;
  bend: Bend;
  smoke: Vec3[];
  delay: number;
  /** Quanto si sporge: 0 = dritta, 1 = come nel disegno. */
  lean: Spring;
  hop: Spring;
  /** Secondi in cui resta sull'attenti. */
  hold: number;
  /** Secondi prima che l'onda della campana la raggiunga. */
  wait: number;
  phase: number;
  /** Di quanto si fa avanti sugli schermi stretti, dove i lati non si vedono. */
  slide: number;
}

const LEAN = { stiffness: 78, damping: 6.2 } as const;

export function create({ kit, emit, materials, rig, reducedMotion }: SetContext): HubSet {
  const rnd = random(31);
  const notte = rig.root.userData.notte as Notte;
  const moonGroup = notte.nodi.get('luna')!;

  /** 0 = la luna è lontana, 1 = è addosso. */
  const near = uniform(0);
  /** 1 = la luna ha avuto "restare": è l'alba. */
  const dawn = uniform(0);
  /** Quante finestre hanno il permesso di accendersi, 0-1. */
  const alight = uniform(1);
  const moon = uniform(new THREE.Vector3(0, 1.1, -1.3));
  const { uniforms: u } = materials;

  /** La sera: più la luna è vicina, più ogni banda scivola in quella sotto. */
  const evening = (color: Vec3Node, below: Vec3Node, amount: number): Vec3Node => mix(color, below, near.mul(amount)) as unknown as Vec3Node;

  /** La vernice del kit con quattro cose in più che servono a questa città: la sera, la luna che fa luce, le finestre che vivono da sole e la piega. */
  const cityPaint = (bends: boolean): THREE.MeshBasicNodeMaterial => {
    const cel = attribute<'vec4'>('aCel', 'vec4');
    const slot = int(cel.x.add(0.5));
    const band = (bank: typeof u.palLit, name: string): Vec3Node => varying(materials.shift(bank.element(slot) as unknown as Vec3Node, cel.w as unknown as FloatNode), name) as unknown as Vec3Node;
    const lit = band(u.palLit, 'vCityLit');
    const mid = band(u.palMid, 'vCityMid');
    const shade = band(u.palShade, 'vCityShade');
    const seed = varying(cel.y, 'vCitySeed') as unknown as FloatNode;
    const source = varying(cel.z, 'vCitySource') as unknown as FloatNode;

    const id = floor(seed.mul(2).add(0.5));
    const isWindow = step(0.75, source).mul(step(source, 1.5));
    // Ogni finestra ha il suo giro di 9-23 secondi: se ne accende o spegne una alla volta.
    const turn = fract(kit.time.div(hash(id).mul(14).add(9)).add(hash(id.add(7))));
    const isLit = step(turn, near.mul(0.2).add(0.74)).mul(step(hash(id.add(3)), alight));
    const awake = bends ? (userData('awake', 'float') as unknown as FloatNode) : float(0);
    const on = max(isLit, awake).clamp(0, 1);
    const glow = mix(source.min(1), on, isWindow) as unknown as FloatNode;
    const dark = isWindow.mul(float(1).sub(on));
    const pane = (color: Vec3Node, tone: number): Vec3Node => mix(color, kit.tone('body', tone), dark) as unknown as Vec3Node;
    const paint = materials.painted(pane(evening(lit, mid, 0.7), 0.1), pane(evening(mid, shade, 0.6), 0), pane(evening(shade, shade.mul(0.6) as unknown as Vec3Node, 0.6), -0.2), glow);

    // Le pareti girate verso la luna prendono la sua luce, in una quarta banda col bordo a pennello.
    const away = moon.sub(positionWorld).toVar();
    const facing = dot(normalize(normalWorld), normalize(vec3(away.x, away.y.mul(0.3).add(0.4), 1.1)));
    const stroke = kit.grain(vec2(positionWorld.x.add(positionWorld.z), positionWorld.y).mul(0.4) as unknown as Vec2Node).g.sub(0.5).mul(0.3);
    const reach = smoothstep(14, 5, length(away)).mul(near.mul(0.25).add(0.5));
    const moonlight = smoothstep(0.6, 0.66, facing.add(stroke)).mul(reach).mul(float(1).sub(glow));

    const material = new THREE.MeshBasicNodeMaterial();
    material.name = bends ? 'motivo-case' : 'motivo-cose';
    if (bends) material.positionNode = positionLocal.add(attribute<'vec3'>('aBend', 'vec3').mul((userData('lean', 'float') as unknown as FloatNode).sub(1)));
    material.colorNode = vec4(mix(paint.rgb, kit.tone('accent', 0.6), moonlight), 1);
    material.mrtNode = materials.layer('set', seed);
    return kit.owns(material);
  };
  const housePaint = cityPaint(true);
  const plainPaint = cityPaint(false);

  // ---------------------------------------------------------------- cielo: le stelle lasciano scie a cerchio intorno alla luna
  kit.sky({
    stops: [
      { at: -1, slot: 'accent', tone: 0.45 },
      { at: -0.02, slot: 'accent', tone: 0.2 },
      { at: 0.22, slot: 'accent', tone: -0.02 },
      { at: 0.5, slot: 'accent', tone: -0.2 },
      { at: 0.82, slot: 'tint2', tone: -0.42 },
    ],
    rough: 0.1,
    soft: 0.09,
    over: (_at, color) => {
      // Il raggio che va da chi guarda al cielo, fermato alla distanza della luna: gli anelli le stanno intorno anche se ci si sporge.
      const ratio = cameraPosition.z.sub(moon.z).div(cameraPosition.z.sub(positionWorld.z));
      const from = cameraPosition.xy.add(positionWorld.xy.sub(cameraPosition.xy).mul(ratio)).sub(moon.xy).toVar();
      const reach = length(from).toVar();
      const blot = kit.grain(from.mul(0.21) as unknown as Vec2Node).toVar();
      const evenly = reach.add(blot.r.sub(0.5).mul(0.16));
      let out = evening(color, color.mul(0.55) as unknown as Vec3Node, 0.8);
      out = mix(out, kit.tone('tint3', -0.3), near.mul(0.5).mul(smoothstep(4.5, 1.2, reach))) as unknown as Vec3Node;
      out = mix(out, kit.tone('secondary', 0.35), dawn.mul(0.5).mul(smoothstep(5, 1, reach))) as unknown as Vec3Node;
      for (const [radius, strength] of [[2.3, 0.12], [1.86, 0.16], [1.48, 0.2]] as const) {
        out = mix(out, kit.tone('accent', 0.55), smoothstep(radius + 0.012, radius - 0.012, evenly).mul(strength)) as unknown as Vec3Node;
      }
      const lane = reach.div(0.115).toVar();
      const ring = floor(lane).toVar();
      const count = ring.mod(4).add(5);
      const around = atan(from.y, from.x).div(PI * 2).add(0.5);
      const walk = around.mul(count).add(hash(ring).mul(9)).add(kit.time.mul(0.006).mul(count)).toVar();
      const seat = floor(walk).mod(count).add(ring.mul(16)).toVar();
      const part = fract(walk).toVar();
      const long = hash(seat.add(5)).mul(0.5).add(0.14);
      const across = fract(lane).sub(0.5).abs().mul(0.115);
      const pixel = fwidth(reach).max(0.001);
      const arc = smoothstep(pixel.mul(1.6).add(0.006), pixel.mul(0.5).add(0.004), across).mul(smoothstep(0, long, part)).mul(step(part, long));
      const head = length(vec2(across, part.sub(long).div(count).mul(PI * 2).mul(reach)));
      const star = smoothstep(pixel.mul(1.5).add(0.026), pixel.mul(0.5).add(0.018), head);
      const here = step(0.52, hash(seat)).mul(smoothstep(1.3, 1.6, reach));
      return mix(out, kit.tone('cream', 0.3), max(arc.mul(0.42), star.mul(0.9)).mul(here).mul(float(1).sub(dawn))) as unknown as Vec3Node;
    },
  });

  // ---------------------------------------------------------------- mare di nuvole: tre file che scorrono, come le onde di un teatro
  const banks = [
    { z: -15.4, y: -2.9, tone: 0.42, period: 15, speed: 0.2, size: 1, delay: 0.1 },
    { z: -19.5, y: -2.3, tone: 0.5, period: 19, speed: -0.13, size: 1.25, delay: 0.18 },
    { z: -25, y: -1.75, tone: 0.58, period: 24, speed: 0.07, size: 1.6, delay: 0.26 },
  ].map(({ z, y, tone, period, speed, size, delay }, i) => {
    const m = new Mason(kit);
    const half = (7.1 - z) * 0.62 + 4;
    const bumps = Array.from({ length: 8 }, (_, k) => ({ x: ((k + rnd(-0.25, 0.25)) / 8) * period, r: rnd(0.9, 1.5) * size, up: rnd(-0.35, 0.25) * size, back: rnd(-0.7, 0.7) }));
    for (let lap = Math.floor(-half / period) - 1; lap * period < half; lap++) {
      for (const { x, r, up, back } of bumps) {
        m.add(new THREE.SphereGeometry(1, 14, 7, 0, PI * 2, 0, PI * 0.55), 'accent', { at: [x + lap * period, up, back], scale: [r * 1.25, r * 0.86, r], tone: tone + (r > 1.2 * size ? 0.08 : 0), outline: m.wall });
      }
    }
    m.add(beam(half * 2 + period * 2, 3.2, 1), 'accent', { at: [0, -1.5, 0.2], tone, outline: m.wall });
    const piece = kit.piece(`nuvole-${i}`, { at: [0, y, z], entrance: 'rise', delay, loose: 0.6 });
    piece.mesh(m.finish(), plainPaint).frustumCulled = false;
    return { piece, period, speed };
  });

  // ---------------------------------------------------------------- isola e selciato
  const plaza = kit.ground(FLOOR, 'accent', {
    tone: -0.08,
    pattern: (at, base) => {
      const r = length(at).toVar();
      const lane = r.div(0.5).toVar();
      const row = floor(lane);
      const count = row.mul(5).add(5);
      const walk = atan(at.y, at.x).div(PI * 2).add(0.5).mul(count).add(hash(row)).toVar();
      const stone = hash(row.mul(97).add(floor(walk).mod(count)));
      const seam = min(fract(lane).sub(0.5).abs().sub(0.5).abs().mul(0.5), fract(walk).sub(0.5).abs().sub(0.5).abs().div(count).mul(PI * 2).mul(r));
      const pixel = fwidth(r).max(0.004);
      const joint = smoothstep(pixel.mul(0.4), pixel.mul(1.4).add(0.03), seam);
      const lit = base.mul(stone.mul(0.22).add(0.89)).mul(joint.mul(0.3).add(0.7)) as unknown as Vec3Node;
      return evening(lit, lit.mul(0.5) as unknown as Vec3Node, 0.8);
    },
  });
  plaza.geometry.dispose();
  plaza.geometry = new THREE.CircleGeometry(ISLAND, 72).rotateX(-PI / 2);
  plaza.position.set(...HEART);

  // ---------------------------------------------------------------- il quadrante della piazza: una ruota dentata di pietra
  const slabs = new Mason(kit);
  slabs.add(new THREE.CylinderGeometry(4.34, 4.34, 0.03, 64), 'accent', { tone: -0.5 });
  slabs.add(wedge(4.32, 4.58, 0, PI * 2, 0.13, 72), 'accent', { tone: 0.34 });
  for (const [r0, r1, n, tone] of [[0.72, 1.5, 6, 0.26], [1.54, 2.5, 12, 0.12]] as const) {
    for (let i = 0; i < n; i++) slabs.add(wedge(r0, r1, (i / n) * PI * 2 + 0.012, ((i + 1) / n) * PI * 2 - 0.012, 0.06, 5), 'accent', { tone: tone + rnd(-0.07, 0.07) });
  }
  slabs.add(new THREE.CylinderGeometry(0.62, 0.66, 0.1, 24), 'copper', { at: [0, 0.03, 0], tone: -0.15 });
  const base = kit.piece('lastre', { at: HEART, entrance: 'grow', loose: 0.15 });
  base.mesh(slabs.finish(), plainPaint);

  const crown = new Mason(kit);
  for (let i = 0; i < 12; i++) {
    const a = i * HOUR;
    const stone = { tone: i % 2 ? 0.36 : 0, outline: kit.nextSeed() };
    crown.add(wedge(2.66, 3.86, a - HOUR / 2 + 0.01, a + HOUR / 2 - 0.01, 0.1, 6), 'accent', stone);
    for (let k = 0; k < 4; k++) crown.add(wedge(3.86, 4.12, a + ((k - 1.5) * HOUR) / 4 - 0.04, a + ((k - 1.5) * HOUR) / 4 + 0.04, 0.1), 'accent', stone);
    for (let k = 1; k < 5; k++) crown.add(wedge(3.6, 3.76, a + (k * HOUR) / 5 - 0.011, a + (k * HOUR) / 5 + 0.011, 0.106), 'accent', { ...stone, tone: -0.4 });
    // La tacca delle dodici è una luna: si vede girare.
    if (i === 6) {
      crown.add(new THREE.CylinderGeometry(0.4, 0.42, 0.08, 20), 'copper', { at: [cos(a) * 3.22, 0.1, sin(a) * 3.22], tone: 0.1 });
      crown.add(new THREE.CylinderGeometry(0.3, 0.3, 0.04, 18), 'accent', { at: [cos(a) * 3.22 + 0.1, 0.13, sin(a) * 3.22 + 0.06], tone: -0.4 });
    } else crown.add(wedge(i % 3 ? 3 : 2.8, 3.5, a - (i % 3 ? 0.035 : 0.055), a + (i % 3 ? 0.035 : 0.055), 0.14), 'copper', { tone: i % 3 ? -0.2 : 0.05 });
  }
  const dial = kit.piece('quadrante', { at: HEART, entrance: 'grow', delay: 0.06, loose: 0.15, tap: "Fai scattare l'ora" });
  dial.mesh(crown.finish(), plainPaint);

  // ---------------------------------------------------------------- le case
  const houses: House[] = [];
  const build = (name: string, at: readonly [x: number, z: number], yaw: number, reach: readonly [number, number], delay: number, plan: (m: Mason) => Built, { tap = 'Raddrizza la casa', curl = [0.72, 0.3], slide = 0 }: { tap?: string; curl?: Bend['curl']; slide?: number } = {}): House => {
    const m = new Mason(kit);
    const { height, smoke } = plan(m);
    // La luna sta dove sta: la direzione si dà nel mondo e qui si riporta nel piano della casa.
    const bend: Bend = { height, reach: [reach[0] * cos(yaw) - reach[1] * sin(yaw), reach[0] * sin(yaw) + reach[1] * cos(yaw)], curl };
    const piece = kit.piece(name, { at: [at[0], FLOOR, at[1]], rot: [0, yaw, 0], entrance: 'fold', delay, loose: 0.5, apart: [Math.sign(at[0]) * 0.5, 0, -0.4], tap });
    const mesh = piece.mesh(m.finish(bend), housePaint);
    mesh.userData.lean = 1;
    mesh.userData.awake = 0;
    const house: House = { name, piece, mesh, at: new THREE.Vector3(at[0], FLOOR, at[1]), yaw, bend, smoke, delay, lean: new Spring(LEAN, 1), hop: new Spring({ stiffness: 210, damping: 9 }), hold: 0, wait: Infinity, phase: rnd(0, 6), slide };
    houses.push(house);
    return house;
  };
  const low = { curl: [0.6, 0.35] } as const;
  build('casa-1', [-4.1, -5.5], -0.12, [0.62, 0.15], 0.12, (m) => cottage(m, { w: 1.62, d: 1.25, side: 1, tone: 0, tiles: 'tint2', tilesTone: -0.16, shutters: 'tint3', seed: 1 }), low);
  build('casa-2', [-7.2, -6.6], 0.1, [0.75, 0.15], 0.2, (m) => cottage(m, { w: 1.9, d: 1.4, side: 1, tone: -0.1, tiles: 'accent', tilesTone: -0.42, shutters: 'tint1', seed: 2 }), low);
  const right = build('casa-3', [7.6, -6.5], -0.1, [-0.7, 0.15], 0.24, (m) => cottage(m, { w: 1.75, d: 1.3, side: -1, tone: -0.05, tiles: 'tint2', tilesTone: -0.2, shutters: 'tint1', seed: 3 }), low);
  const left = build('casa-4', [-5.1, -9.3], 0.1, [2.3, 0.5], 0.3, (m) => townhouse(m, { w: 1.45, d: 1.4, floors: [1.2, 1.15, 1.1, 1.05, 1, 0.95, 0.95], roof: 1.25, side: 1, tone: -0.12, tiles: 'body', tilesTone: -0.3, shutters: 'tint3', turret: true, seed: 5 }), { slide: 1.5 });
  build('casa-5', [-8.2, -9.8], 0.25, [2.3, 0.5], 0.36, (m) => townhouse(m, { w: 2, d: 1.7, floors: [1.2, 1.1, 1.05, 1, 0.9], roof: 2.6, side: 1, tone: -0.2, tiles: 'tint2', tilesTone: -0.45, shutters: 'tint1', plain: true, seed: 9 }), { slide: 1.8 });
  const belfry = build('torre', [4.95, -8.5], -0.1, [-1.75, 0.5], 0.26, tower, { tap: 'Suona la torre', curl: [0.9, 0.2], slide: 1.2 });
  build('casa-6', [7.9, -10.6], -0.22, [-2.2, 0.5], 0.36, (m) => townhouse(m, { w: 1.9, d: 1.7, floors: [1.2, 1.1, 1.05, 1, 0.95], roof: 2.8, side: -1, tone: -0.16, tiles: 'body', tilesTone: -0.3, shutters: 'tint3', turret: true, seed: 14 }), { slide: 1.8 });
  build('casa-7', [10.8, -9.6], -0.3, [-2.4, 0.4], 0.42, (m) => townhouse(m, { w: 2, d: 1.7, floors: [1.2, 1.1, 1.05], roof: 2.9, side: -1, tone: -0.22, tiles: 'tint2', tilesTone: -0.45, plain: true, seed: 21 }));
  build('casa-8', [-10.9, -9], 0.35, [2.4, 0.4], 0.42, (m) => townhouse(m, { w: 2, d: 1.7, floors: [1.2, 1.1, 1.05], roof: 2.9, side: 1, tone: -0.24, tiles: 'accent', tilesTone: -0.5, plain: true, seed: 27 }));

  /** 0 = schermo largo, 1 = telefono: le case dei lati si stringono intorno alla luna. */
  let narrow = 0;
  /** Un punto fissato a una casa, con la piega di adesso. */
  const probe = new THREE.Vector3();
  const slideOf = ({ at, slide }: House): number => -Math.sign(at.x) * slide * narrow;
  const hook = (house: House, p: Vec3, out: THREE.Vector3): THREE.Vector3 => {
    const { at, yaw, bend, lean, hop } = house;
    probe.set(...p);
    bendPoint(probe, bend, out);
    const x = p[0] + (out.x - p[0]) * lean.value;
    const z = p[2] + (out.z - p[2]) * lean.value;
    return out.set(at.x + slideOf(house) + x * cos(yaw) + z * sin(yaw), at.y + p[1] + (out.y - p[1]) * lean.value + Math.max(0, hop.value) * 0.3, at.z - x * sin(yaw) + z * cos(yaw));
  };

  // Le lancette vere: stanno fuori dal muro, quindi la piega la seguono a mano.
  const hands = [0.4, 0.27].map((long, i) => {
    const hand = belfry.piece.moving(`lancetta-${i}`);
    hand.add(beam(0.065 + i * 0.02, long, 0.03), 'rubber', { at: [0, long / 2 - 0.05, 0.02 + i * 0.03] });
    return hand;
  });

  // Tetti lontani che affiorano dalle nuvole: danno profondità sul telefono e tra le lettere.
  const far = [[-3.4, -17.5, 5.4, 1], [-6.6, -20, 6.4, 1], [3.6, -18, 5.8, -1], [6.9, -20.5, 6.6, -1], [-11, -19, 6, 1], [11.5, -19, 6, -1]].map(([x, z, h, side], i) => {
    const m = new Mason(kit);
    const w = rnd(1.3, 1.7);
    m.add(beam(w, h!, w), 'accent', { at: [0, h! / 2, 0], tone: -0.25 });
    m.within([0, h! * 0.62, w / 2], 0, () => m.window(rnd(-0.2, 0.2), 0, 0.4, 0.55).window(rnd(-0.2, 0.2), 1.1, 0.4, 0.55));
    m.hat(4, w / 2 + 0.3, w / 2 + 0.3, h!, 2.6 + (i % 3) * 0.4, 'body', -0.1, { rows: 5, seams: 5 });
    return m.finish({ height: h! + 2.8, reach: [side! * 1.7, 0.4], curl: [0.7, 0.4] }).translate(x!, -3.6, z!);
  });
  const skyline = kit.piece('lontane', { entrance: 'rise', delay: 0.34, loose: 0.2 });
  const farMesh = skyline.mesh(mergeGeometries(far, false), housePaint);
  farMesh.userData.lean = 1;
  farMesh.userData.awake = 0;
  for (const geometry of far) geometry.dispose();

  // ---------------------------------------------------------------- fili e maschere
  const ropes = [
    { from: [left, [0.8, 8.05, 0.3]], to: [belfry, [-0.9, 8.4, 0.7]], sag: 0.16, seats: [0.13, 0.32, 0.51, 0.7, 0.88], size: 0.86 },
    { from: [belfry, [0.72, 1.95, 0.7]], to: [right, [0, 2.15, 0]], sag: 0.16, seats: [0.27, 0.62], size: 0.92 },
  ] as const;
  const SEGMENTS = 24;
  const cord = new THREE.BufferGeometry();
  const strand = new THREE.BufferAttribute(new Float32Array(ropes.length * (SEGMENTS + 1) * 9), 3).setUsage(THREE.DynamicDrawUsage);
  cord.setAttribute('position', strand);
  cord.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(strand.count * 3).fill(0.577), 3));
  const lines: number[] = [];
  for (let r = 0; r < ropes.length; r++) for (let i = 0; i < SEGMENTS; i++) for (let k = 0; k < 3; k++) {
    const a = (r * (SEGMENTS + 1) + i) * 3 + k;
    const b = (r * (SEGMENTS + 1) + i) * 3 + ((k + 1) % 3);
    lines.push(a, b, a + 3, b, b + 3, a + 3);
  }
  cord.setIndex(lines);
  writeCelAttribute(cord, 'rubber', kit.nextSeed(), 0);
  const garland = kit.piece('maschere', { entrance: 'drop', delay: 0.62, loose: 0, tap: 'Cambia faccia' });
  garland.mesh(cord, plainPaint).frustumCulled = false;

  const masks = ropes.flatMap(({ seats, size }, rope) => seats.map((seat, i) => ({
    rope,
    size,
    face: (i * 3 + rope * 2) % 4,
    seat: new Spring({ stiffness: 46, damping: 10.5 }, seat),
    /** Mezzi giri: a metà di ognuno la maschera è di taglio, e lì cambia faccia. */
    turn: new Spring({ stiffness: 90, damping: 9 }),
    swing: new Spring({ stiffness: 34, damping: 2.4 }),
    lift: 0,
    phase: rnd(0, 6),
    at: new THREE.Vector3(),
  })));
  const faces = FACES.map((carve) => {
    const m = new Mason(kit);
    m.add(beam(0.02, 0.24, 0.02), 'rubber', { at: [0, -0.1, 0] });
    carve(m);
    const mesh = new THREE.InstancedMesh(m.finish(), plainPaint, masks.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    // Le maschere volano: i limiti per il tocco si danno larghi una volta sola.
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 60);
    mesh.boundingBox = new THREE.Box3(new THREE.Vector3(-30, -30, -30), new THREE.Vector3(30, 30, 30));
    garland.group.add(mesh);
    return mesh;
  });

  // ---------------------------------------------------------------- fumo e gatto
  const puffs = houses.flatMap((house) => house.smoke.flatMap((mouth) => [0, 1, 2, 3].map((i) => ({ house, mouth, at: i / 4 + rnd(-0.05, 0.05), size: rnd(0.8, 1.2) }))));
  const lobes = new Mason(kit);
  for (const [x, y, r] of [[0, 0, 0.19], [0.17, 0.05, 0.13], [-0.15, 0.08, 0.12]] as const) lobes.add(new THREE.IcosahedronGeometry(r, 1), 'accent', { at: [x, y, 0], tone: 0.5, outline: lobes.wall });
  const smoke = new THREE.InstancedMesh(lobes.finish(), plainPaint, puffs.length);
  smoke.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  smoke.frustumCulled = false;
  kit.piece('fumo', { entrance: 'none', loose: 0 }).group.add(smoke);

  // Il gatto della piazza: sta seduto sull'anello e la sua coda fa da pendolo.
  const CAT = new THREE.Vector3(-2.85, FLOOR + 0.1, -2.3);
  const CAT_YAW = 0.95;
  const cat = kit.piece('gatto', { at: [CAT.x, CAT.y, CAT.z], rot: [0, CAT_YAW, 0], entrance: 'drop', delay: 0.6, loose: 0.8, tap: 'Fai saltare il gatto' });
  const torso = cat.moving('corpo');
  torso.add(softLathe([[0, 0], [0.13, 0.01], [0.165, 0.07], [0.15, 0.17], [0.1, 0.28], [0.065, 0.35], [0, 0.37]], 14), 'rubber', { scale: [0.92, 1, 1.12], tone: -0.25, outline: 0.5 });
  for (const x of [-0.05, 0.05]) torso.add(new THREE.CylinderGeometry(0.026, 0.034, 0.2, 7), 'rubber', { at: [x, 0.1, 0.14], rot: [-0.18, 0, 0], tone: -0.25, outline: 0.5 });
  const head = torso.moving('testa', [0, 0.36, 0.05]);
  head.add(new THREE.SphereGeometry(0.115, 12, 9), 'rubber', { at: [0, 0.05, 0.02], scale: [1.12, 0.94, 0.96], tone: -0.25 });
  for (const x of [-1, 1]) {
    head.add(new THREE.ConeGeometry(0.05, 0.12, 4), 'rubber', { at: [x * 0.075, 0.155, 0], rot: [0, 0, x * -0.28], tone: -0.25 });
    head.add(new THREE.SphereGeometry(0.024, 7, 5), 'secondary', { at: [x * 0.045, 0.07, 0.115], glow: 1 });
  }
  const tail = torso.moving('coda', [0, 0.05, -0.14]);
  tail.add(tube([[0, 0, 0], [0.01, 0.13, -0.09], [0, 0.28, -0.08], [0.03, 0.42, -0.05], [0.09, 0.46, -0.04]], 0.026, 16, 6), 'rubber', { tone: -0.25, outline: 0.5 });
  /** Salto vero: velocità, gravità, atterraggio che schiaccia. */
  const leap = { y: 0, speed: 0, squash: new Spring({ stiffness: 260, damping: 12 }), spin: new Spring({ stiffness: 60, damping: 11 }) };
  const jump = (speed: number): void => {
    if (!reducedMotion && leap.y < 0.02) leap.speed = speed;
  };

  // ---------------------------------------------------------------- vita
  const round = new Spring({ stiffness: 170, damping: 11 });
  const clock = new Spring({ stiffness: 60, damping: 11 });
  const candle = { at: [0, FLOOR, -1.6] as [number, number, number], radius: 4, slot: 'secondary' as const };
  let steps = notte.passi;
  let nextTick = TICK;
  let tolls = 0;
  let lastToll = -99;
  let now = 0;

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const gone = new THREE.Matrix4().makeScale(0, 0, 0);

  const ropeAt = (t: number, sag: number, wind: number): THREE.Vector3 => p.lerpVectors(a, b, t).setY(p.y - sag * 4 * t * (1 - t)).setZ(p.z + wind * sin(t * PI));

  /** Case, lancette, fili, maschere, fumo e gatto prendono posa: dodici volte al secondo. */
  function pose(time: number, since: number, presence: number, pointer: THREE.Vector3): void {
    for (const house of houses) {
      const { piece, mesh, yaw, lean, hop, hold } = house;
      const x = slideOf(house);
      mesh.userData.lean = lean.value;
      mesh.userData.awake = hold > 0 ? 1 : 0;
      piece.group.position.set(x * cos(yaw), Math.max(0, hop.value) * 0.3, x * sin(yaw));
      piece.group.scale.set(1 - hop.value * 0.07, 1 + hop.value * 0.12, 1 - hop.value * 0.07);
    }
    probe.set(0, FACE.y, FACE.z);
    const tilt = bendPoint(probe, belfry.bend, a) * belfry.lean.value * Math.sign(belfry.bend.reach[0]);
    hands.forEach(({ group }, i) => {
      group.position.set(a.x * belfry.lean.value, FACE.y + (a.y - FACE.y) * belfry.lean.value, FACE.z + (a.z - FACE.z) * belfry.lean.value);
      group.rotation.z = -tilt - clock.value * HOUR * (i ? 1 / 12 : 1) - (i ? 1.9 : 0);
    });

    for (const mesh of faces) for (let i = 0; i < masks.length; i++) mesh.setMatrixAt(i, gone);
    ropes.forEach(({ from, to, sag }, r) => {
      hook(from[0], from[1], a);
      hook(to[0], to[1], b);
      const wind = reducedMotion ? 0 : sin(time * 1.1 + r * 2) * 0.06;
      for (let i = 0; i <= SEGMENTS; i++) {
        ropeAt(i / SEGMENTS, sag, wind);
        const o = (r * (SEGMENTS + 1) + i) * 3;
        strand.setXYZ(o, p.x, p.y + 0.02, p.z);
        strand.setXYZ(o + 1, p.x, p.y - 0.012, p.z + 0.016);
        strand.setXYZ(o + 2, p.x, p.y - 0.012, p.z - 0.016);
      }
      masks.forEach((mask, i) => {
        if (mask.rope !== r) return;
        ropeAt(mask.seat.value, sag, wind);
        const flight = abs(mask.seat.target - mask.seat.value) > 0.004 ? clamp(abs(mask.seat.velocity) * 1.4, 0, 1) * mask.lift : 0;
        p.y += flight * 0.24;
        p.z += flight * 0.5;
        mask.at.copy(p);
        const breeze = reducedMotion ? 0 : sin(time * 1.7 + mask.phase) * 0.1 + sin(time * 2.9 + mask.phase * 2) * 0.04;
        const look = clamp((pointer.x - p.x) * 0.12, -0.7, 0.7) * presence;
        const turns = Math.floor(mask.turn.value + 0.5);
        q.setFromEuler(e.set(sin(time * 1.3 + mask.phase) * (reducedMotion ? 0 : 0.05), (mask.turn.value - turns) * PI + look, breeze + mask.swing.value));
        faces[(mask.face + turns) % 4]!.setMatrixAt(i, matrix.compose(p, q, s.setScalar(mask.size * (1 + abs(flight) * 0.15))));
      });
    });
    strand.needsUpdate = true;
    for (const mesh of faces) mesh.instanceMatrix.needsUpdate = true;

    puffs.forEach(({ house, mouth, at, size }, i) => {
      const life = reducedMotion ? at : (time * 0.16 + at) % 1;
      hook(house, mouth, p);
      const drift = -Math.sign(house.at.x) * life * life * 0.9;
      p.set(p.x + drift + sin(life * 7 + i) * 0.07, p.y + life * 1.25, p.z + life * 0.2);
      const grown = since < house.delay + 0.7 ? 0 : size * sin(Math.min(1, life * 1.15 + 0.08) * PI) * (0.6 + life * 0.9);
      q.setFromEuler(e.set(0, 0, drift * 1.2 + i));
      smoke.setMatrixAt(i, matrix.compose(p, q, s.setScalar(Math.max(0.0001, grown))));
    });
    smoke.instanceMatrix.needsUpdate = true;

    // Il gatto guarda la luna; se c'è qualcuno, guarda lui. Più la luna è vicina, più si fa piccolo.
    const crouch = near.value * 0.22;
    const slide = narrow * 1.1;
    torso.group.position.set(slide * cos(CAT_YAW), leap.y, slide * sin(CAT_YAW));
    torso.group.rotation.y = leap.spin.value;
    torso.group.scale.set(1 + crouch * 0.4 - leap.squash.value * 0.3, 1 - crouch + leap.squash.value * 0.5, 1 + crouch * 0.4 - leap.squash.value * 0.3);
    const x = CAT.x + slide;
    const [dx, dy, dz] = [mixed(moon.value.x, pointer.x, presence) - x, mixed(moon.value.y, pointer.y, presence) - CAT.y - 0.4, mixed(moon.value.z, 1.5, presence) - CAT.z];
    head.group.rotation.set(-clamp(Math.atan2(dy, hypot(dx, dz)), -0.5, 0.7), clamp(Math.atan2(dx, dz) - CAT_YAW, -1.3, 1.3), 0, 'YXZ');
    tail.group.rotation.z = reducedMotion ? 0.3 : sin(time * PI * 1.5) * 0.55;
  }

  /** Due maschere vicine sul filo più in vista si scambiano il posto: una passa sopra, l'altra davanti. */
  function swap(): void {
    const row = masks.filter(({ rope }) => rope === 0).sort((x, y) => x.seat.target - y.seat.target);
    const i = Math.floor(Math.random() * (row.length - 1));
    const [one, two] = [row[i]!, row[i + 1]!];
    [one.seat.target, two.seat.target] = [two.seat.target, one.seat.target];
    one.lift = 1;
    two.lift = -0.7;
    for (const mask of [one, two]) {
      if (reducedMotion) mask.seat.snap(mask.seat.target);
      else mask.swing.kick(mask === one ? 2.4 : -2.4);
    }
  }

  function tick(hours: number): void {
    round.target -= hours * HOUR;
    clock.target += hours;
    nextTick = TICK;
    jump(2.1);
    if (reducedMotion) {
      round.snap(round.target);
      clock.snap(clock.target);
    }
  }

  return {
    air: { slot: 'accent', tone: 0.4, from: 13, to: 36, max: 0.72 },
    lamp: candle,
    shadow: 0.9,
    wind: 1,
    update({ dt, onTwos, time, since, gaze, pointer, presence }) {
      now = time;
      near.value = notte.vicina;
      dawn.value = notte.alba;
      moon.value.setFromMatrixPosition(moonGroup.matrixWorld);
      alight.value = Math.min(1, alight.value + dt * 0.4);
      narrow = clamp((u.back.value - 3) / 2.5, 0, 1);

      // Ogni passo della luna è un'ora sulla piazza; la manovella la riporta indietro.
      if (notte.passi !== steps) {
        tick(notte.passi === 0 && steps > 1 ? 12 : notte.passi - steps);
        steps = notte.passi;
      }
      nextTick -= dt;
      if (nextTick <= 0 && !reducedMotion) tick(1);
      dial.group.rotation.y = round.step(dt);
      clock.step(dt);

      let flames = 0;
      for (const flame of notte.fiamme) flames += flame;
      candle.radius = 1.8 + (flames / notte.fiamme.length) * 2.2;

      for (const house of houses) {
        if (house.wait < Infinity && (house.wait -= dt) <= 0) {
          house.wait = Infinity;
          house.hop.kick(8);
        }
        house.hold = Math.max(0, house.hold - dt);
        const slump = (1 + notte.vicina * 0.7) * (1 - notte.alba * 0.7);
        // Chi guarda si sposta e la città lo segue con la testa.
        const curious = gaze.x * presence * -Math.sign(house.at.x) * 0.14;
        const breath = reducedMotion ? 0 : sin(time * 0.8 + house.phase) * 0.035;
        house.lean.target = house.hold > 0 || since < house.delay + 0.3 ? 0 : slump + curious + breath;
        if (reducedMotion) house.lean.snap(house.lean.target);
        else house.lean.step(dt);
        house.hop.step(dt);
      }
      for (const mask of masks) {
        mask.seat.step(dt);
        mask.turn.step(dt);
        mask.swing.step(dt);
      }
      if (leap.speed !== 0 || leap.y > 0) {
        leap.y += leap.speed * dt;
        leap.speed -= 15 * dt;
        if (leap.y <= 0) {
          leap.y = 0;
          leap.speed = 0;
          leap.squash.kick(-4);
        }
      }
      leap.squash.step(dt);
      leap.spin.step(dt);
      if (!onTwos) return;
      if (!reducedMotion) for (const { piece, period, speed } of banks) piece.group.position.x = (time * speed) % period;
      pose(time, since, presence, pointer);
    },
    onEvent(event) {
      if (event.type !== 'sfx') return;
      if (event.id === 'mask_swap') swap();
      else if (event.id === 'moon_fall') {
        // Tocca terra: le case si schiacciano, tutte le finestre si spengono e poi tornano, una alla volta.
        alight.value = 0;
        jump(5);
        for (const house of houses) {
          house.hop.kick(-9);
          house.lean.kick(-5);
        }
      }
    },
    onImpact(_origin, strength) {
      for (const mask of masks) mask.swing.kick((mask.phase > 3 ? 1 : -1) * 3 * strength);
      for (const house of houses) house.lean.kick(-1.6 * strength);
      jump(3 * strength);
    },
    onTap(name, point) {
      if (name === 'quadrante') {
        tick(1);
        emit({ type: 'sfx', id: 'crown_tick', gain: 0.6 });
      } else if (name === 'maschere') {
        let best = masks[0]!;
        for (const mask of masks) if (mask.at.distanceToSquared(point) < best.at.distanceToSquared(point)) best = mask;
        best.turn.target += 1;
        best.swing.kick(1.6);
        if (reducedMotion) best.turn.snap(best.turn.target);
        emit({ type: 'sfx', id: 'mask_swap', gain: 0.55 });
      } else if (name === 'gatto') {
        jump(4.4);
        leap.spin.target += PI * 2;
        emit({ type: 'sfx', id: 'wood_block', gain: 0.45, rate: 1.7 });
      } else if (name === 'torre') {
        tolls = now - lastToll < 5 ? tolls + 1 : 1;
        lastToll = now;
        clock.target += 12;
        houses.forEach((house) => (house.wait = house.at.distanceTo(belfry.at) * 0.045));
        jump(3);
        emit({ type: 'sfx', id: 'bronze_bell', gain: 0.6, rate: 0.9 });
        if (tolls >= 3) {
          tolls = 0;
          for (const house of houses) house.hold = 2.4;
        }
      } else {
        const house = houses.find((candidate) => candidate.name === name);
        if (!house) return;
        house.hold = 0.9;
        house.lean.kick(-6);
        house.hop.kick(5);
        emit({ type: 'sfx', id: 'wood_block', gain: 0.5, rate: 1.5 - house.bend.height * 0.08 });
      }
    },
    onEnter() {
      steps = notte.passi;
      alight.value = 1;
      nextTick = TICK;
      // La piazza arriva girando, come una ruota appena lasciata.
      round.snap(round.target);
      if (!reducedMotion) round.value += 2.6;
      for (const house of houses) {
        house.lean.snap(reducedMotion ? 1 : 0);
        house.hop.snap(0);
        house.hold = 0;
        house.wait = Infinity;
      }
      pose(0, 99, 0, p.set(0, 0, 0));
    },
  };
}

const mixed = (from: number, to: number, t: number): number => from + (to - from) * t;
