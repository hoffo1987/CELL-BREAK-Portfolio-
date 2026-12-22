import * as THREE from 'three/webgpu';
import type { AiModelId } from '../../types/project';
import { setDisplayFont } from '../liveTextures';
import { Spring, SPRINGS } from '../physics';
import type { SlotName } from '../palette';
import { box, chamferRect, circlePoints, cylinder, extrude, FACE_FRONT, hardLathe, type SolidGroup, torus, tube } from './kit';
import type { ArtifactFactory, ArtifactFrame } from './types';

/** SILICON LAB: scheda di modding a quattro strati sul suo banco prova, con tre chip che fanno da filtro squadra. */

type Point = readonly [number, number];
type P3 = [number, number, number];

/** Inclinazione all'indietro: la scheda sta a circa 61° da terra. */
const TILT = 0.5;
const SIN = Math.sin(TILT);
const COS = Math.cos(TILT);
/** Centro della faccia superiore della scheda, in coordinate dell'artefatto. */
const ORIGIN_Y = 0.12;
const ORIGIN_Z = -0.02;

/** Da coordinate scheda (x, y lungo il piano, altezza sopra la faccia) a coordinate artefatto. */
const onBoard = (x: number, y: number, h = 0): P3 => [x, ORIGIN_Y + y * COS + h * SIN, ORIGIN_Z - y * SIN + h * COS];
/** Vettore perpendicolare alla scheda, con eventuale scarto nel piano dello schermo. */
const lift = (h: number, dx = 0, dy = 0, dz = 0): P3 => [dx, h * SIN + dy, h * COS + dz];

/** Contorno della scheda: smusso grande sotto la ventola, tacche laterali, pettine con chiave decentrata. */
const OUTLINE: Point[] = [
  [-1.14, 1.34], [1.48, 1.34], [1.66, 1.16], [1.66, 0.44], [1.57, 0.35], [1.57, 0.2], [1.66, 0.11], [1.66, -1.02], [1.48, -1.2],
  [1.1, -1.2], [1.1, -1.48], [0.42, -1.48], [0.42, -1.26], [0.3, -1.26], [0.3, -1.48], [-1.2, -1.48], [-1.2, -1.2],
  [-1.5, -1.2], [-1.66, -1.04], [-1.66, 0.12], [-1.57, 0.21], [-1.57, 0.36], [-1.66, 0.45], [-1.66, 0.8],
];

interface ChipSpec {
  model: AiModelId;
  label: string;
  at: Point;
  size: number;
  /** Taglio degli angoli: è ciò che rende i tre chip diversi anche in silhouette. */
  cut: number;
  explode: P3;
  explodeRot: P3;
  /** Aggancio del callout in frazioni del lato: sul fianco da cui arriva il filo, così non attraversa gli altri chip. */
  anchor: Point;
  /** Pista: linea di mezzeria dal chip al suo condensatore, solo tratti dritti e a 45°. */
  bus: Point[];
  strands: number;
  cap: { at: Point; radius: number; height: number; sleeve: SlotName; stripe: SlotName };
  rate: number;
}

const CHIPS: readonly ChipSpec[] = [
  {
    model: 'claude',
    label: 'Chip Claude',
    at: [-1.05, -0.42],
    size: 0.86,
    cut: 0.1,
    explode: lift(0.75, -0.62),
    explodeRot: [0, 0.16, 0.08],
    anchor: [-0.44, -0.2],
    bus: [[-1.22, 0.04], [-1.22, 0.24], [-0.96, 0.5], [-0.41, 0.5], [-0.13, 0.78], [-0.13, 0.9]],
    strands: 3,
    cap: { at: [-0.13, 1.02], radius: 0.24, height: 0.66, sleeve: 'chalk', stripe: 'body' },
    rate: 1,
  },
  {
    model: 'gemini',
    label: 'Chip Gemini',
    at: [0.01, -0.64],
    size: 0.7,
    cut: 0.03,
    explode: lift(1, 0.24, -0.16),
    explodeRot: [0.1, 0, -0.06],
    anchor: [-0.36, -0.36],
    bus: [[-0.12, -0.24], [-0.12, -0.06], [0.42, 0.48], [0.42, 0.75]],
    strands: 2,
    cap: { at: [0.42, 0.9], radius: 0.27, height: 0.82, sleeve: 'accent', stripe: 'body' },
    rate: 1.12,
  },
  {
    model: 'gpt',
    label: 'Chip GPT',
    at: [1.06, -0.48],
    size: 0.88,
    cut: 0.24,
    explode: lift(0.8, 0.8),
    explodeRot: [0, -0.16, -0.06],
    anchor: [0.3, 0.3],
    bus: [[1.17, -0.1], [1.17, 0.2], [0.92, 0.45], [0.92, 0.9]],
    strands: 3,
    cap: { at: [0.92, 1], radius: 0.21, height: 0.56, sleeve: 'chalk', stripe: 'body' },
    rate: 0.9,
  },
];

const SEGMENTS = 5;
const STRAND_PITCH = 0.128;
const STRAND_WIDTH = 0.074;
/** Passi della scintilla lungo la pista. */
const SPARK_STEPS = 10;
const CHIP_DEPTH = 0.09;
const ARMATURE_OPEN = -0.12;
const ARMATURE_CLOSED = 0.17;
const PLUNGER_TRAVEL = 0.17;
/** Quanto si allontana ogni strato della scheda dal precedente, e quanto arretra il cavalletto per fargli posto. */
const LAYER_GAP: P3 = [0.08, -0.05, -0.18];
const EASEL_SLIDE = 0.62;

// ------------------------------------------------------------------ geometria delle piste

/** Parallela a una spezzata, con giunti a quartabuono. */
function offsetPath(path: readonly Point[], distance: number): Point[] {
  return path.map((p, i) => {
    const prev = path[i - 1] ?? p;
    const next = path[i + 1] ?? p;
    const inLen = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    const outLen = Math.hypot(next[0] - p[0], next[1] - p[1]);
    const inDir = inLen > 0 ? [(p[0] - prev[0]) / inLen, (p[1] - prev[1]) / inLen] : null;
    const outDir = outLen > 0 ? [(next[0] - p[0]) / outLen, (next[1] - p[1]) / outLen] : null;
    const [ax, ay] = (inDir ?? outDir) as [number, number];
    const [bx, by] = (outDir ?? inDir) as [number, number];
    const k = distance / (1 + ax * bx + ay * by);
    return [p[0] - (ay + by) * k, p[1] + (ax + bx) * k];
  });
}

/** Contorno chiuso di una striscia larga `width` che segue la spezzata. */
const strip = (path: readonly Point[], width: number): Point[] => [...offsetPath(path, width / 2), ...offsetPath(path, -width / 2).reverse()];

/**
 * Nastro in rilievo che segue la spezzata: faccia superiore e due fianchi, senza testate.
 * Le testate cadrebbero proprio sui giunti tra un segmento e l'altro e sporcherebbero la china.
 */
function rail(path: readonly Point[], width: number, height: number): THREE.BufferGeometry {
  const left = offsetPath(path, width / 2);
  const right = offsetPath(path, -width / 2);
  const positions: number[] = [];
  const quad = (a: Point, az: number, b: Point, bz: number, c: Point, cz: number, d: Point, dz: number): void => {
    positions.push(...a, az, ...b, bz, ...c, cz, ...a, az, ...c, cz, ...d, dz);
  };
  for (let i = 0; i < path.length - 1; i++) {
    const [l0, l1, r0, r1] = [left[i]!, left[i + 1]!, right[i]!, right[i + 1]!];
    quad(r0, height, r1, height, l1, height, l0, height);
    quad(l0, height, l1, height, l1, 0, l0, 0);
    quad(r0, 0, r1, 0, r1, height, r0, height);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Distanza di ogni vertice dall'inizio della spezzata. */
function pathMarks(path: readonly Point[]): number[] {
  const marks = [0];
  for (let i = 1; i < path.length; i++) {
    marks.push(marks[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]));
  }
  return marks;
}

/**
 * Divide la spezzata in `count` tratti e restituisce le frazioni di taglio, estremi compresi.
 * I tagli stanno lontani dalle curve: una fascia larga tagliata a ridosso di un angolo si
 * ripiegherebbe su se stessa.
 */
function cutMarks(path: readonly Point[], count: number, clearance: number): number[] {
  const marks = pathMarks(path);
  const total = marks[marks.length - 1]!;
  return Array.from({ length: count + 1 }, (_, i) => {
    let s = (i / count) * total;
    if (i > 0 && i < count) {
      for (const corner of marks.slice(1, -1)) {
        if (Math.abs(s - corner) < clearance) s = corner + (s < corner ? -clearance : clearance);
      }
    }
    return s / total;
  });
}

/** Tratto di spezzata tra due frazioni (0-1) della sua lunghezza. */
function slicePath(path: readonly Point[], from: number, to: number): Point[] {
  const marks = pathMarks(path);
  const total = marks[marks.length - 1]!;
  const at = (s: number): Point => {
    let i = 1;
    while (i < path.length - 1 && marks[i]! < s) i++;
    const t = (s - marks[i - 1]!) / (marks[i]! - marks[i - 1]!);
    const a = path[i - 1]!;
    const b = path[i]!;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const start = from * total;
  const end = to * total;
  const inner = path.filter((_, i) => marks[i]! > start + 0.004 && marks[i]! < end - 0.004);
  return [at(start), ...inner, at(end)];
}

// ------------------------------------------------------------------ normali ritoccate

/** Posa di riposo che il motore dà all'artefatto (beccheggio, imbardata). */
const REST_POSE = new THREE.Euler(0.1, -0.3, 0);

/**
 * Normali corrette a mano, come nei modelli di Guilty Gear. La faccia della scheda guarda dritta
 * nel riflesso speculare: a riposo tutto diventerebbe slavato. Qui i piani rivolti in alto
 * dichiarano allo shader una normale a 60° da terra: sempre in luce e mai nello speculare, da
 * qualunque lato si giri l'oggetto. `sideLift` alza i fianchi dei pezzi alti, che visti da sotto
 * starebbero tutti nel retino.
 */
function bendNormals(tilted: THREE.Object3D, sideLift: number): void {
  const flat = new THREE.Vector3(-0.29, 0.866, 0.41).normalize();
  flat.applyQuaternion(new THREE.Quaternion().setFromEuler(REST_POSE).invert());
  flat.applyAxisAngle(new THREE.Vector3(1, 0, 0), TILT);
  const n = new THREE.Vector3();
  tilted.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const normals = (node.geometry as THREE.BufferGeometry).getAttribute('normal');
    for (let i = 0; i < normals.count; i++) {
      n.fromBufferAttribute(normals, i);
      if (n.z > 0.96) n.copy(flat);
      else if (sideLift > 0) n.setZ(n.z + sideLift).normalize();
      normals.setXYZ(i, n.x, n.y, n.z);
    }
  });
}

/**
 * Dà lo stesso id di contorno ai solidi corrispondenti di segmenti contigui. Ogni segmento ha gli
 * stessi `solids` solidi nello stesso ordine: senza questo passaggio la china segnerebbe ogni
 * giunto e la pista accesa sembrerebbe un muretto di mattoni.
 */
function joinInk(segments: readonly SolidGroup[], solids: number): void {
  let first = Infinity;
  for (const { group } of segments) {
    group.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const cel = (node.geometry as THREE.BufferGeometry).getAttribute('aCel');
      first = Math.min(first, cel.getY(0));
      for (let i = 0; i < cel.count; i++) cel.setY(i, first + ((cel.getY(i) - first) % solids));
    });
  }
}

// ------------------------------------------------------------------ minuteria

/** Vite cicciotta con piazzola chiara, sul piano della scheda. */
function bolt(target: SolidGroup, x: number, y: number, z: number, radius = 0.07): void {
  target.add(cylinder(radius * 1.45, radius * 1.45, 0.03, 20, 0.006), 'chalk', { at: [x, y, z + 0.012], rot: FACE_FRONT });
  target.add(cylinder(radius, radius, 0.06, 16, 0.014), 'steel', { at: [x, y, z + 0.05], rot: FACE_FRONT });
  target.add(box(radius * 1.35, radius * 0.36, 0.014, 0), 'rubber', { at: [x, y, z + 0.082], rot: [0, 0, 0.7] });
  target.add(box(radius * 0.36, radius * 1.35, 0.013, 0), 'rubber', { at: [x, y, z + 0.082], rot: [0, 0, 0.7] });
}

/** Componente SMD: corpo e due terminali saldati. */
function smd(target: SolidGroup, x: number, y: number, slot: SlotName, vertical = false, size = 0.1): void {
  const rot: P3 = [0, 0, vertical ? Math.PI / 2 : 0];
  target.add(box(size * 1.7, size * 0.9, 0.05, 0.008), 'steel', { at: [x, y, 0.028], rot });
  target.add(box(size, size * 0.98, 0.075, 0.008), slot, { at: [x, y, 0.038], rot });
}

export const createModchipBoard: ArtifactFactory = ({ kit, live, project, interactSfx, emit }) => {
  const inclined: { node: THREE.Object3D; sideLift: number }[] = [];
  /** Pezzo appoggiato alla scheda: il nodo del motore resta dritto, l'inclinazione sta nel figlio. */
  const mount = (id: string, x: number, y: number, explode: P3, anchor: P3, explodeRot: P3 = [0, 0, 0], sideLift = 0): SolidGroup => {
    const [ax, ay, ah] = anchor;
    const tilted = kit
      .part(id, { at: onBoard(x, y), explode, explodeRot, anchor: lift(ah, ax, ay * COS, -ay * SIN) })
      .moving(`${id}-tilt`);
    tilted.group.rotation.x = -TILT;
    inclined.push({ node: tilted.group, sideLift });
    return tilted;
  };

  // ---------------------------------------------------------------- scheda a 4 strati
  // Il callout si aggancia allo spigolo basso a destra: è lì che, aprendosi, si contano gli strati.
  const board = mount('board', 0, 0, [0, 0.1, 0.12], [1.5, -0.86, 0]);
  board.add(extrude(OUTLINE, 0.075, 0.008), 'board', { at: [0, 0, -0.0375] });
  const layers = (
    [
      ['copper', 0.055, -0.104],
      ['cream', 0.055, -0.161],
      ['board', 0.07, -0.225],
    ] as const
  ).map(([slot, depth, z], i) => {
    const layer = board.moving(`layer-${i + 2}`);
    layer.add(extrude(OUTLINE, depth, 0.006), slot, { at: [0, 0, z] });
    if (i === 2) {
      // Retro: distanziali e barre di alimentazione, visibili quando la scheda gira.
      for (const [x, y] of [[-1.5, 0.6], [1.5, 0.28], [-1.02, 1.16], [1.42, -1.04]] as const) {
        layer.add(cylinder(0.07, 0.07, 0.16, 6, 0.01), 'copper', { at: [x, y, z - 0.11], rot: FACE_FRONT });
      }
      for (const y of [-0.7, -0.5, 0.75]) layer.add(box(2.4, 0.09, 0.03, 0.01), 'copper', { at: [0, y, z - 0.045] });
      layer.add(box(1.5, 0.5, 0.03, 0.01), 'chalk', { at: [0, 0.12, z - 0.045], rot: [0, 0, 0.05] });
      layer.surface(live.label('GARANZIA NULLA', { bg: 'chalk', fg: 'ink', aspect: 3.2, weight: 900, hazard: true, fill: 0.7 }), [1.4, 0.4375], { at: [0, 0.12, z - 0.062], rot: [0, Math.PI, -0.05], printed: true });
    }
    return layer.group;
  });

  // Isola di potenza: il grande campo chiaro sotto condensatori e relè.
  board.add(
    extrude([[-0.44, 1.28], [1.45, 1.28], [1.6, 1.13], [1.6, 0.56], [1.4, 0.36], [0.82, 0.36], [0.66, 0.52], [0.12, 0.52], [-0.02, 0.66], [-0.44, 0.66]], 0.016, 0.004),
    'chalk',
    { at: [0, 0, 0.006] },
  );

  for (let i = 0; i < 18; i++) {
    const x = -1.12 + i * 0.125;
    if (x > 0.24 && x < 0.48) continue;
    board.add(box(0.078, 0.36, 0.022, 0.006), 'copper', { at: [x, -1.29, 0.01] });
  }

  // Zoccoli: cornice chiara, contatti a molla sopra e sotto, tacca di orientamento.
  for (const { at: [x, y], size, cut } of CHIPS) {
    const outer = size + 0.17;
    board.add(extrude(chamferRect(outer, outer, cut + 0.05), 0.15, 0.016, [chamferRect(size + 0.03, size + 0.03, cut)]), 'chalk', { at: [x, y, 0.075] });
    board.add(extrude(chamferRect(size + 0.08, size + 0.08, cut + 0.03), 0.04, 0), 'rubber', { at: [x, y, 0.02] });
    // Letto di contatti: si scopre solo quando il chip si solleva.
    const grid = Math.floor((size - 0.12) / 0.13);
    for (let i = 0; i < grid * grid; i++) {
      const gx = ((i % grid) - (grid - 1) / 2) * 0.13;
      const gy = (Math.floor(i / grid) - (grid - 1) / 2) * 0.13;
      if (Math.abs(gx) + Math.abs(gy) < size - cut - 0.1) board.add(box(0.055, 0.055, 0.03, 0), 'copper', { at: [x + gx, y + gy, 0.05] });
    }
    const flat = outer - (cut + 0.05) * 2;
    const pins = Math.floor((flat + 0.05) / 0.105);
    for (let i = 0; i < pins; i++) {
      const px = x + (i - (pins - 1) / 2) * 0.105;
      for (const side of [-1, 1]) board.add(box(0.055, 0.09, 0.06, 0.008), 'copper', { at: [px, y + side * (outer / 2 + 0.03), 0.035] });
    }
    if (cut > 0.2) {
      // Il socket ottagonale porta i contatti anche sugli smussi.
      const reach = outer / 2 - (cut + 0.05) / 2 + 0.02;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const t of [-0.075, 0, 0.075]) board.add(box(0.055, 0.09, 0.06, 0.008), 'copper', { at: [x + sx * (reach + t), y + sy * (reach - t), 0.035], rot: [0, 0, (-sx * sy * Math.PI) / 4] });
        }
      }
    }
  }

  // Piste in rame: ogni chip ha il suo bus, diviso in segmenti accendibili uno alla volta.
  const buses = CHIPS.map((chip) => {
    const offsets = Array.from({ length: chip.strands }, (_, k) => (k - (chip.strands - 1) / 2) * STRAND_PITCH);
    const cuts = cutMarks(chip.bus, SEGMENTS, 0.12);
    const bus = board.moving(`bus-${chip.model}`);
    for (const offset of offsets) board.add(extrude(strip(offsetPath(chip.bus, offset), STRAND_WIDTH - 0.012), 0.034, 0.006), 'copper', { at: [0, 0, 0.022] });
    const segments = Array.from({ length: SEGMENTS }, (_, s) => {
      const segment = bus.moving(`segment-${s}`);
      // Acceso = fascia larga nel colore del modello con i conduttori incandescenti sopra.
      // La sovrapposizione di un soffio col tratto successivo chiude il giunto.
      const piece = slicePath(chip.bus, cuts[s]!, Math.min(1, cuts[s + 1]! + 0.008));
      segment.add(rail(piece, chip.strands * STRAND_PITCH + 0.08, 0.037), chip.model, { glow: 1 });
      for (const offset of offsets) segment.add(rail(offsetPath(piece, offset), STRAND_WIDTH, 0.051), 'chalk', { glow: 1 });
      segment.group.visible = false;
      return segment;
    });
    const sparkPath = Array.from({ length: SPARK_STEPS + 1 }, (_, i) => slicePath(chip.bus, 0, Math.max(0.01, i / SPARK_STEPS)).at(-1)!);
    return { segments, sparkPath };
  });
  const spark = board.moving('spark');
  // Una tinta sola e un solo contorno: a questa scala un secondo bordo si mangerebbe il colore.
  spark.add(extrude([[0, 0.18], [0.135, 0], [0, -0.18], [-0.135, 0]], 0.09, 0), 'accent', { glow: 1 });
  spark.group.visible = false;

  // Minuteria, viti e ponticello volante.
  for (const [x, y] of [[-1.47, 0.27], [1.5, 0.28], [1.54, -1.04]] as const) bolt(board, x, y, 0);
  smd(board, -0.68, 0.24, 'cream');
  smd(board, 0.76, 0.2, 'body', true);
  smd(board, -0.49, -0.94, 'body', true, 0.08);
  // Il cavetto esce dall'alto dei due cappucci: così si vede dove è infilato anche di fronte.
  board.add(tube([[-0.42, 0.2, 0.14], [-0.4, 0.2, 0.28], [-0.2, 0.1, 0.36], [0.28, 0.06, 0.36], [0.52, 0.15, 0.28], [0.54, 0.15, 0.14]], 0.042, 30, 8), 'signal');
  for (const [x, y] of [[-0.42, 0.2], [0.54, 0.15]] as const) {
    board.add(box(0.17, 0.17, 0.03, 0.006), 'steel', { at: [x, y, 0.014] });
    board.add(box(0.13, 0.13, 0.2, 0.014), 'accent', { at: [x, y, 0.12] });
  }

  // ---------------------------------------------------------------- banco prova
  const DOCK_Y = -1.42;
  // Si sfila dal pettine lungo il piano della scheda, come un connettore vero.
  const dock = kit.part('dock', { at: onBoard(0, DOCK_Y), explode: [0, -0.36, 0.2], anchor: [-1.1, -0.1, 0.3] });
  const cradle = dock.moving('cradle');
  cradle.group.rotation.x = -TILT;
  inclined.push({ node: cradle.group, sideLift: 0 });
  cradle.add(box(2.6, 0.3, 0.52, 0.04), 'body', { at: [-0.05, -0.07, -0.07] });
  cradle.add(box(2.5, 0.05, 0.07, 0.012), 'accent', { at: [-0.05, 0.09, 0.14] });
  cradle.add(box(1.42, 0.26, 0.05, 0.02), 'chalk', { at: [-0.55, -0.08, 0.2] });
  cradle.surface(live.label(project.title, { bg: 'chalk', fg: 'ink', aspect: 6.4, weight: 900, stretch: 125, fill: 0.66 }), [1.3, 0.2], { at: [-0.55, -0.08, 0.227], printed: true });
  cradle.add(box(0.86, 0.28, 0.06, 0.02), 'rubber', { at: [0.68, -0.08, 0.2] });
  const scope = live.bars(12, 4, { aspect: 3.9 });
  cradle.surface(scope.texture, [0.78, 0.2], { at: [0.68, -0.08, 0.232] });
  // Cavalletto: due triangoli alleggeriti che arretrano quando la scheda si apre.
  const easel = dock.moving('easel');
  // Leve di ritegno: le due grandi pinze che mordono la scheda.
  for (const side of [-1, 1]) {
    const claw: Point[] = [[-0.04, -0.24], [0.2, -0.24], [0.36, -0.06], [0.36, 0.2], [0.2, 0.36], [0.08, 0.36], [0.08, 0.26], [0.18, 0.16], [0.1, 0.06], [-0.04, 0.06]];
    cradle.add(extrude(claw.map(([x, y]) => [x * side, y]), 0.42, 0.025), 'accent', { at: [side * 1.27 - 0.03, 0, -0.03] });
    cradle.add(cylinder(0.075, 0.075, 0.05, 16, 0.012), 'steel', { at: [side * 1.42 - 0.03, -0.07, 0.19], rot: FACE_FRONT });
    easel.add(
      extrude([[0.27, -0.42], [0.29, -0.35], [0.18, -0.22], [-0.24, -0.22], [-0.95, 1.1], [-1.13, 1.1], [-1.46, -0.33], [-1.46, -0.42]], 0.32, 0.025, [[[-0.46, -0.2], [-1.0, 0.76], [-1.24, -0.2]]]),
      'chalk',
      { at: [side, 0, 0], rot: [0, -Math.PI / 2, 0] },
    );
    easel.add(box(0.38, 0.06, 0.48, 0.02), 'rubber', { at: [side, -0.425, 0.04] });
    easel.add(box(0.12, 0.03, 0.03, 0.006), 'accent', { at: [side, -0.325, 0.285] });
  }

  // ---------------------------------------------------------------- chip
  const chips = CHIPS.map((chip) => {
    const { model, size, cut } = chip;
    const holder = mount(`chip-${model}`, chip.at[0], chip.at[1], chip.explode, [size * chip.anchor[0], size * chip.anchor[1], 0.3], chip.explodeRot);
    const die = holder.moving('die').asControl(`chip-${model}`);
    die.add(extrude(chamferRect(size, size, cut), 0.12, 0.012), 'gunmetal', { at: [0, 0, 0.12] });
    die.add(extrude(chamferRect(size - 0.06, size - 0.06, cut), 0.17, 0.035), model, { at: [0, 0, 0.235] });
    const pins = Math.round(size / 0.12);
    for (let i = 0; i < pins; i++) die.add(box(0.05, size - 0.1, 0.05, 0), 'copper', { at: [(i - (pins - 1) / 2) * 0.12, 0, 0.045] });
    const member = project.aiSquad.find((m) => m.model === model);
    const side = size - 0.19;
    const face = (on: boolean): THREE.Mesh => {
      const map = live.custom(256, 256, (ctx, l) => {
        ctx.fillStyle = l.color(on ? 'chalk' : model);
        ctx.fillRect(0, 0, 256, 256);
        ctx.fillStyle = l.color('ink');
        ctx.fillRect(0, 186, 256, 70);
        ctx.beginPath();
        ctx.arc(32 + (cut / side) * 128, 30, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        const name = model.toUpperCase();
        let px = 108;
        setDisplayFont(ctx, px, 900, 100);
        px *= Math.min(1, 236 / ctx.measureText(name).width);
        setDisplayFont(ctx, px, 900, 100);
        const m = ctx.measureText(name);
        ctx.fillText(name, 128, 116 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
        ctx.fillStyle = l.color(on ? 'chalk' : model);
        setDisplayFont(ctx, 46, 900, 100);
        ctx.fillText(`${member?.share ?? 0}%`, 128, 238);
      });
      const plate = new THREE.ShapeGeometry(new THREE.Shape(chamferRect(side, side, cut).map(([x, y]) => new THREE.Vector2(x, y))));
      const uvs = plate.getAttribute('uv');
      for (let i = 0; i < uvs.count; i++) uvs.setXY(i, uvs.getX(i) / side + 0.5, uvs.getY(i) / side + 0.5);
      return die.surface(map.texture, [side, side], { geometry: plate, at: [0, 0, 0.323], printed: !on, boost: on ? 1.1 : 1 });
    };
    return { die, off: face(false), on: face(true), press: new Spring(SPRINGS.control) };
  });

  // ---------------------------------------------------------------- condensatori
  const caps = mount('caps', 0.42, 0.95, lift(0.36, 0.06, 0.14), [0.1, 0.1, 0.8], [0, 0, 0], 0.36);
  const plungers = CHIPS.map(({ model, cap }) => {
    const { radius: r, height: h } = cap;
    const x = cap.at[0] - 0.42;
    const y = cap.at[1] - 0.95;
    caps.add(hardLathe([[0, 0], [r * 1.08, 0], [r * 1.08, 0.07], [r * 0.92, 0.09], [r * 0.92, 0.12], [r, 0.15], [r, h - 0.03], [r - 0.03, h], [r * 0.74, h], [r * 0.74, h - 0.05], [0, h - 0.05]], 30), cap.sleeve, { at: [x, y, 0.01], rot: FACE_FRONT });
    // Fascia di polarità con i segni meno, rivolta verso chi guarda.
    const band = new THREE.LatheGeometry([new THREE.Vector2(r + 0.012, 0.17), new THREE.Vector2(r + 0.012, h - 0.06)], 8, 0, 0.8);
    caps.add(band, cap.stripe, { at: [x, y, 0.01], rot: FACE_FRONT });
    const a = 0.4;
    const signs = Math.floor((h - 0.2) / 0.19);
    for (let i = 0; i < signs; i++) {
      const up = 0.19 + ((i + 0.5) / signs) * (h - 0.27);
      caps.add(box(r * 0.56, 0.085, 0.03, 0), 'chalk', { at: [x + Math.sin(a) * (r + 0.008), y - Math.cos(a) * (r + 0.008), up], rot: [Math.PI / 2, a, 0] });
    }
    const plunger = caps.moving(`plunger-${model}`, [x, y, h]);
    plunger.add(cylinder(r * 0.7, r * 0.7, 0.06, 26, 0.014), 'steel', { at: [0, 0, 0], rot: FACE_FRONT });
    plunger.add(box(r * 1.05, 0.026, 0.012, 0), 'rubber', { at: [0, 0, 0.032] });
    plunger.add(box(0.026, r * 1.05, 0.013, 0), 'rubber', { at: [0, 0, 0.032] });
    plunger.add(cylinder(r * 0.6, r * 0.6, PLUNGER_TRAVEL + 0.02, 26, 0), model, { at: [0, 0, -0.03 - (PLUNGER_TRAVEL + 0.02) / 2], rot: FACE_FRONT, glow: 1 });
    return { group: plunger.group, rest: h, lift: new Spring(SPRINGS.eject) };
  });

  // ---------------------------------------------------------------- relè a vista
  const relay = mount('relay', 1.38, 0.92, lift(0.42, 0.55, 0.12), [0, 0, 0.3], [0, 0, -0.14], 0.36);
  relay.add(box(0.5, 0.8, 0.12, 0.03), 'chalk', { at: [0, 0, 0.06] });
  relay.add(cylinder(0.12, 0.12, 0.36, 20, 0), 'copper', { at: [-0.1, -0.1, 0.28] });
  for (let i = 0; i < 4; i++) relay.add(torus(0.13, 0.04, Math.PI * 2, 22), 'copper', { at: [-0.1, -0.22 + i * 0.08, 0.28], rot: FACE_FRONT });
  for (const y of [-0.3, 0.1]) relay.add(cylinder(0.19, 0.19, 0.055, 22, 0.012), 'body', { at: [-0.1, y, 0.28] });
  relay.add(cylinder(0.07, 0.07, 0.12, 14, 0.01), 'steel', { at: [-0.1, 0.17, 0.28] });
  relay.add(box(0.1, 0.14, 0.3, 0.015), 'body', { at: [-0.19, 0.33, 0.22] });
  relay.add(box(0.07, 0.1, 0.12, 0.01), 'copper', { at: [-0.12, 0.33, 0.31] });
  const armature = relay.moving('armature', [0.17, -0.28, 0.3]);
  armature.add(box(0.14, 0.62, 0.15, 0.03), 'accent', { at: [0, 0.28, 0] });
  armature.add(extrude([[0.09, 0.52], [0.09, 0.7], [0.02, 0.77], [-0.12, 0.77], [-0.19, 0.7], [-0.19, 0.52]], 0.22, 0.025), 'accent');
  armature.add(box(0.05, 0.13, 0.15, 0.01), 'copper', { at: [-0.21, 0.61, 0] });
  armature.add(cylinder(0.11, 0.11, 0.24, 18, 0.025), 'steel', { rot: FACE_FRONT });

  // ---------------------------------------------------------------- ventola
  const fan = mount('fan', -1.32, 1.06, lift(0.3, -0.5, 0.18), [-0.3, 0.3, 0.3], [0, 0.2, 0.16]);
  fan.add(extrude(chamferRect(0.8, 0.8, 0.13), 0.2, 0.02, [circlePoints(0.35, 32)]), 'chalk', { at: [0, 0, 0.2] });
  fan.add(cylinder(0.36, 0.36, 0.03, 32, 0), 'rubber', { at: [0, 0, 0.11], rot: FACE_FRONT });
  fan.add(torus(0.35, 0.022, Math.PI * 2, 32), 'accent', { at: [0, 0, 0.3] });
  for (const x of [-0.31, 0.31]) {
    for (const y of [-0.31, 0.31]) {
      fan.add(cylinder(0.05, 0.05, 0.14, 12, 0), 'copper', { at: [x, y, 0.05], rot: FACE_FRONT });
      fan.add(cylinder(0.042, 0.042, 0.03, 12, 0.008), 'steel', { at: [x, y, 0.31], rot: FACE_FRONT });
    }
  }
  // Alimentazione: lo spinotto sta sulla scheda e si sfila insieme alla ventola.
  fan.add(tube([[0.06, -0.36, 0.2], [0.05, -0.5, 0.24], [-0.06, -0.54, 0.32], [-0.17, -0.52, 0.3], [-0.19, -0.52, 0.16]], 0.036, 26, 8), 'signal');
  fan.add(box(0.19, 0.15, 0.17, 0.02), 'body', { at: [-0.19, -0.52, 0.095] });
  fan.add(box(0.2, 0.05, 0.05, 0.008), 'accent', { at: [-0.19, -0.52, 0.12] });
  const rotor = fan.moving('rotor', [0, 0, 0.21]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const polar = (r: number, t: number): Point => [Math.cos(t) * r, Math.sin(t) * r];
    const blade = extrude([polar(0.1, -0.5), polar(0.22, -0.3), polar(0.325, -0.24), polar(0.33, 0.04), polar(0.325, 0.38), polar(0.22, 0.34), polar(0.1, 0.4)], 0.04, 0.008);
    // Passo dell'elica: ogni pala prende la luce in un punto diverso del giro.
    blade.rotateX(0.36);
    rotor.add(blade, 'accent', { rot: [0, 0, a] });
  }
  rotor.add(cylinder(0.13, 0.14, 0.17, 24, 0.03), 'body', { at: [0, 0, 0.02], rot: FACE_FRONT });
  rotor.add(extrude([[0, 0.07], [0.06, -0.035], [-0.06, -0.035]], 0.02, 0.004), 'chalk', { at: [0, 0, 0.11] });

  // ---------------------------------------------------------------- piattina di debug
  const ribbon = mount('ribbon', -0.66, 0.98, lift(0.1, -0.2, 0.3, -0.25), [0, 0.3, 0.3], [0, 0, 0], 0.36);
  ribbon.add(box(0.46, 0.22, 0.12, 0.02), 'rubber', { at: [0, 0, 0.06] });
  ribbon.add(box(0.42, 0.17, 0.13, 0.02), 'accent', { at: [0, 0, 0.16] });
  ribbon.add(box(0.46, 0.2, 0.14, 0.02), 'rubber', { at: [0, -0.42, -0.36] });
  const loop = new THREE.CatmullRomCurve3(
    ([[0.2, 0], [0.36, 0.05], [0.47, 0.22], [0.36, 0.42], [0.08, 0.5], [-0.3, 0.42], [-0.42, 0.1], [-0.36, -0.4]] as const).map(([z, y]) => new THREE.Vector3(z, y, 0)),
  )
    .getPoints(26)
    .map((p): Point => [p.x, p.y]);
  (['signal', 'chalk', 'gunmetal', 'chalk', 'gunmetal', 'chalk'] as const).forEach((slot, i) => {
    ribbon.add(extrude(strip(loop, 0.03), 0.062, 0.004), slot, { at: [-0.165 + i * 0.066, 0, 0], rot: [0, -Math.PI / 2, 0] });
  });

  const parts = kit.finish();
  for (const { node, sideLift } of inclined) bendNormals(node, sideLift);
  buses.forEach(({ segments }, i) => joinInk(segments, CHIPS[i]!.strands + 1));

  // ---------------------------------------------------------------- comportamento
  const relaySpring = new Spring(SPRINGS.control, ARMATURE_OPEN);
  const levels = new Float32Array(12);
  let active: AiModelId | null = null;
  let activeIndex = -1;
  /** Segmenti accesi del bus attivo, poi prosegue come contatore della scintilla. */
  let progress = 0;
  let idleStep = 0;
  let fanAngle = 0;
  let fanBoost = 0;

  const applyModel = (): void => {
    chips.forEach((chip, i) => {
      const on = CHIPS[i]!.model === active;
      chip.on.visible = on;
      chip.off.visible = !on;
      chip.press.target = on ? 0.45 : 0;
      plungers[i]!.lift.target = 0;
      for (const segment of buses[i]!.segments) segment.group.visible = false;
    });
    spark.group.visible = false;
    relaySpring.target = active ? ARMATURE_CLOSED : ARMATURE_OPEN;
  };
  applyModel();

  /** Porta la scheda sul modello indicato. Non emette nulla: la usano sia i chip sia il HUD. */
  const setModel = (model: AiModelId | null): void => {
    if (model === active) return;
    // Passando da un chip all'altro il relè si riapre e scatta di nuovo.
    if (active && model) relaySpring.value = ARMATURE_OPEN;
    active = model;
    activeIndex = CHIPS.findIndex((chip) => chip.model === model);
    progress = 0;
    idleStep = 0;
    applyModel();
  };

  const pressChip = (index: number): void => {
    const chip = CHIPS[index];
    if (!chip) return;
    const next = active === chip.model ? null : chip.model;
    setModel(next);
    // Fondo corsa già nel fotogramma congelato dall'hitstop, poi la molla lo restituisce.
    chips[index]!.press.value = 1;
    emit({ type: 'sfx', id: interactSfx, rate: next ? chip.rate : 0.84 });
    emit({ type: 'impact', strength: 0.6, partId: `chip-${chip.model}` });
    emit({ type: 'filter', model: next });
  };

  const stepActive = (index: number): void => {
    const { segments, sparkPath } = buses[index]!;
    const plunger = plungers[index]!;
    if (progress < SEGMENTS) {
      segments[progress]!.group.visible = true;
      segments[progress]!.setGlow(1);
    } else if (progress === SEGMENTS) {
      plunger.lift.target = 1;
      plunger.lift.kick(9);
    }
    // La scintilla riparte dal chip ogni giro: quando arriva, il condensatore sobbalza.
    const step = progress % (SPARK_STEPS + 3);
    const at = step <= SPARK_STEPS ? sparkPath[step] : undefined;
    spark.group.visible = at !== undefined;
    if (at) spark.group.position.set(at[0], at[1], 0.17);
    if (step === SPARK_STEPS && progress > SEGMENTS) plunger.lift.kick(5);
    progress++;
  };

  /** A riposo un solo segmento alla volta percorre una pista, poi tocca alla successiva. */
  const stepIdle = (): void => {
    const span = SEGMENTS + 3;
    const index = Math.floor(idleStep / span) % buses.length;
    const lit = idleStep % span;
    const { segments } = buses[index]!;
    for (let i = 0; i < SEGMENTS; i++) segments[i]!.group.visible = i === lit;
    if (lit < SEGMENTS) segments[lit]!.setGlow(0);
    else if (lit === SEGMENTS) plungers[index]!.lift.kick(3);
    idleStep++;
  };

  return {
    type: 'modchip-board',
    root: kit.root,
    parts,
    controls: CHIPS.map(({ model, label }) => ({ id: `chip-${model}`, partId: `chip-${model}`, label, kind: 'press' as const })),
    update({ dt, time, tick12, onTwos, audio, explode, reducedMotion }: ArtifactFrame) {
      for (const chip of chips) chip.die.group.position.z = -chip.press.step(dt) * CHIP_DEPTH;
      for (const plunger of plungers) plunger.group.position.z = plunger.rest + Math.max(0, plunger.lift.step(dt)) * PLUNGER_TRAVEL;
      armature.group.rotation.z = relaySpring.step(dt);
      // I quattro strati si sfogliano mentre l'artefatto si apre.
      const spread = Math.max(0, explode);
      for (let i = 0; i < layers.length; i++) {
        const k = spread * (i + 1);
        layers[i]!.position.set(k * LAYER_GAP[0], k * LAYER_GAP[1], k * LAYER_GAP[2]);
      }
      easel.group.position.z = -spread * EASEL_SLIDE;

      if (!onTwos || dt === 0) return;
      if (active) stepActive(activeIndex);
      else if (tick12 % (reducedMotion ? 6 : 2) === 0) stepIdle();

      fanBoost *= 0.9;
      const base = reducedMotion ? 0.06 : active ? 0.42 : 0.2;
      fanAngle = (fanAngle - base - fanBoost - (audio.live ? audio.bass * 0.12 : 0)) % (Math.PI * 2);
      rotor.group.rotation.z = fanAngle;

      for (let i = 0; i < levels.length; i++) {
        const idle = 0.34 + 0.3 * Math.sin(time * 2.2 + i * 0.9) + (active ? 0.25 : 0);
        levels[i] = Math.max(audio.live ? (audio.spectrum[i] ?? 0) * 1.15 : idle, (levels[i] ?? 0) - 0.14, 0.05);
      }
      scope.draw(levels);
    },
    onControl(id, phase) {
      if (phase === 'down') pressChip(CHIPS.findIndex(({ model }) => id === `chip-${model}`));
    },
    onPartClick(partId) {
      if (partId === 'relay') {
        relaySpring.kick(active ? -9 : 9);
        emit({ type: 'sfx', id: interactSfx, rate: 1.2, gain: 0.7 });
        emit({ type: 'tap', strength: 0.6 });
        return;
      }
      emit({ type: 'sfx', id: 'part_tap' });
      if (partId === 'fan') fanBoost = 0.4;
      if (partId === 'caps') for (const plunger of plungers) plunger.lift.kick(12);
      emit({ type: 'tap', strength: 0.7 });
    },
    onFilterChange: setModel,
    onLeave() {
      // Il filtro squadra è del HUD e resta com'è: qui si fermano solo i moti in corso.
      chips.forEach((chip) => chip.press.snap(chip.press.target));
      for (const plunger of plungers) plunger.lift.snap(plunger.lift.target);
      relaySpring.snap(relaySpring.target);
      fanBoost = 0;
    },
    dispose: () => kit.dispose(),
  };
};
