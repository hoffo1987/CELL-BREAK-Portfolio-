import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { CELL, cellAt, cellCenter, DISC, findPath, PLACES, RIM } from '../../worlds/lanternaria/borgo';
import { loadModel, type Model, type ModelPart } from '../models';
import type { SlotName } from '../palette';
import { clamp, Spring, SPRINGS } from '../physics';
import { box, cylinder, extrude, hardLathe, type Placement, type SolidGroup, torus, tube } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * LANTERNARIA: una lanterna d'argento appesa sopra Borgo Brace, il villaggio della campagna demo.
 * Nel mondo il borgo è quello vero, uscito dai generatori del progetto (vedi `src/worlds/lanternaria/borgo.ts`);
 * nella base lo stesso villaggio, casa per casa, ma in poche forme grandi.
 */

/** Quota del prato. */
const GROUND = -1.02;
/** Il palo sta sul bordo dietro al borgo; il braccio porta la lanterna sopra la piazza. */
const POLE = { z: -1.8, reach: 1.86, top: 1.66 };
/** Dove riposa il dado, sul prato davanti. */
const DIE = { x: 0.62, z: 1.18, radius: 0.27 };
/** Una miniatura del gioco è alta una cella: qui cresce un po' per vedersi. */
const MINI = 1.5;
/** Ampiezza del giro automatico, in radianti. */
const SWEEP = 0.62;
/** La fiamma a riposo: una brace. Accesa vale 1. */
const EMBER = 0.1;
/** Celle al secondo, come nel gioco. */
const WALK_SPEED = 6.5;
const SERIF = '"Lanternaria Serif", "Palatino Linotype", Georgia, serif';

interface House {
  id: number;
  /** Centro sul disco. */
  at: readonly [number, number];
  /** Lati e altezza delle pareti, in celle. */
  size: readonly [number, number];
  wall: number;
  rise: number;
  ridge: 'x' | 'z';
  walls: SlotName;
  roof: SlotName;
  door: 'x+' | 'x-' | 'z+' | 'z-';
}

/** Pianta vera del borgo: misure, tetti e porte dal generatore. */
const HOUSES: readonly House[] = [
  { id: 0, at: [0.408, -0.753], size: [6, 5], wall: 2.8, rise: 2.3, ridge: 'x', walls: 'steel', roof: 'gunmetal', door: 'x+' },
  { id: 1, at: [-1.089, 0.29], size: [4, 4], wall: 2.2, rise: 1.68, ridge: 'x', walls: 'cream', roof: 'secondary', door: 'x-' },
  { id: 2, at: [0.862, 0.064], size: [4, 5], wall: 2.2, rise: 1.68, ridge: 'z', walls: 'cream', roof: 'secondary', door: 'z+' },
  { id: 3, at: [-0.817, -0.526], size: [4, 4], wall: 2.2, rise: 1.68, ridge: 'x', walls: 'cream', roof: 'copper', door: 'z-' },
];
/** Le case sono dritte sulla griglia, e chi guarda sta a nord-est. */
const HOUSE_TURN = -Math.PI * 0.75;

/** I quattro personaggi d'esempio della campagna, vicino alla strada. */
const PARTY: readonly { id: string; at: readonly [number, number]; turn: number; slot: SlotName }[] = [
  { id: 'guerriera', at: [0.05, 1.02], turn: 0.3, slot: 'secondary' },
  { id: 'mago', at: [-0.3, 0.84], turn: 0.7, slot: 'gunmetal' },
  { id: 'chierica', at: [0.36, 0.72], turn: -0.5, slot: 'chalk' },
  { id: 'ladro', at: [-0.56, 1.14], turn: 0.2, slot: 'tint2' },
];

/**
 * Aggiunge un pezzo del borgo con il suo colore per vertice. Il colore arriva a 24 bit nelle uv del modello
 * e prosegue nel quarto canale di `aCel`, che la base non usa: lo legge solo il materiale del mondo.
 */
function addColored(target: SolidGroup, part: ModelPart, place: Placement = {}, slot: SlotName = 'chalk'): void {
  for (const source of part.values()) {
    const geometry = source.clone();
    const uv = source.getAttribute('uv');
    target.add(geometry, slot, place);
    const cel = geometry.getAttribute('aCel');
    for (let i = 0; i < cel.count; i++) cel.setW(i, 1 + Math.round(uv.getX(i) * 65535) * 256 + Math.round(uv.getY(i) * 65535));
  }
}

/** La terra sotto il prato: segue la quota del bordo e scende fino all'ottone. */
function soilGeometry(bottom: number): THREE.BufferGeometry {
  const steps = RIM.length - 1;
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  RIM.forEach((y, i) => {
    const a = (i / steps) * Math.PI * 2;
    for (const height of [y, bottom]) {
      positions.push(Math.cos(a) * DISC, height, Math.sin(a) * DISC);
      normals.push(Math.cos(a), 0, Math.sin(a));
    }
    if (i < steps) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 2, i * 2 + 3, i * 2 + 1);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Tronco di piramide: la gabbia della lanterna si stringe verso il basso, come nel marchio dell'app. */
function frustum(top: number, bottom: number, height: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(top * Math.SQRT1_2, bottom * Math.SQRT1_2, height, 4, 1).toNonIndexed().rotateY(Math.PI / 4);
}

interface DieFace {
  value: number;
  /** Porta la faccia in cima, con il numero dritto per chi guarda. */
  up: THREE.Quaternion;
}

/** Un icosaedro con le facce opposte che sommano 21 e un ritaglio di stampa per ciascuna. */
function buildDie(radius: number): { shell: THREE.BufferGeometry; faces: DieFace[] } {
  const shell = new THREE.IcosahedronGeometry(radius, 0);
  const position = shell.getAttribute('position');
  const uv = new Float32Array(position.count * 2);
  const corners = Array.from({ length: 20 }, (_, f) => [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, f * 3 + k)));
  const normals = corners.map(([a, b, c]) => a!.clone().add(b!).add(c!).normalize());
  const values = new Array<number>(20).fill(0);
  let next = 20;
  normals.forEach((normal, i) => {
    if (values[i]) return;
    const high = (i % 2 === 0) === next % 2 > 0 ? next : 21 - next;
    values[i] = high;
    values[normals.findIndex((other) => other.dot(normal) < -0.99)] = 21 - high;
    next--;
  });
  const faces = corners.map(([a, b, c], f) => {
    // Il primo vertice è l'alto della cifra.
    const normal = normals[f]!;
    const center = a!.clone().add(b!).add(c!).divideScalar(3);
    const high = a!.clone().sub(center).normalize();
    const right = new THREE.Vector3().crossVectors(high, normal);
    [a!, b!, c!].forEach((corner, k) => {
      const local = corner.clone().sub(center).divideScalar(radius);
      const cell = values[f]! - 1;
      uv[(f * 3 + k) * 2] = ((cell % 5) + 0.5 + local.dot(right) * 0.72) / 5;
      uv[(f * 3 + k) * 2 + 1] = 1 - (Math.floor(cell / 5) + 0.5 - local.dot(high) * 0.72) / 4;
    });
    const frame = new THREE.Matrix4().makeBasis(right, normal, high.clone().negate());
    return { value: values[f]!, up: new THREE.Quaternion().setFromRotationMatrix(frame).invert() };
  });
  shell.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return { shell, faces };
}

/** Una lastra a trapezio, con la stampa stesa da bordo a bordo. */
function paneGeometry(top: number, bottom: number, height: number): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(2, height);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) * (position.getY(i) > 0 ? top : bottom));
  return geometry;
}

/** Vetro vecchio: fumo in alto e qualche riga d'acqua. Bianco = opaco. */
function paintGlass(ctx: CanvasRenderingContext2D): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const soot = ctx.createLinearGradient(0, 0, 0, h * 0.5);
  soot.addColorStop(0, 'rgba(255,255,255,0.75)');
  soot.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = soot;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 14; i++) {
    const x = ((i * 0.618) % 1) * w;
    ctx.fillStyle = `rgba(255,255,255,${0.05 + (i % 4) * 0.03})`;
    ctx.fillRect(x, 0, 1 + (i % 3), h * (0.35 + ((i * 0.37) % 1) * 0.6));
  }
}

/** Le venti cifre, una per riquadro. */
function paintDie(ctx: CanvasRenderingContext2D): void {
  const cell = ctx.canvas.width / 5;
  ctx.fillStyle = '#ECE3CC';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = '#17231F';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `400 ${cell * 0.46}px ${SERIF}`;
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = cell * 0.016;
  for (let i = 0; i < 20; i++) {
    const x = ((i % 5) + 0.5) * cell;
    const y = (Math.floor(i / 5) + 0.5) * cell;
    ctx.fillText(String(i + 1), x, y + cell * 0.15);
    ctx.strokeText(String(i + 1), x, y + cell * 0.15);
    if (i === 5 || i === 8) ctx.fillRect(x - cell * 0.1, y + cell * 0.21, cell * 0.2, cell * 0.03);
  }
}

function paintPlaque(ctx: CanvasRenderingContext2D): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = '#D7B780';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#2D281E';
  ctx.lineWidth = h * 0.035;
  ctx.strokeRect(h * 0.12, h * 0.12, w - h * 0.24, h * 0.76);
  ctx.fillStyle = '#2D281E';
  ctx.textAlign = 'center';
  ctx.font = `400 ${h * 0.56}px ${SERIF}`;
  ctx.fillText('Borgo Brace', w / 2, h * 0.68);
  ctx.lineWidth = h * 0.012;
  ctx.strokeText('Borgo Brace', w / 2, h * 0.68);
}

/** Terreno, muretti e alberi del borgo in poche facce, per il puntatore. */
function villageShape(ground: ModelPart): THREE.BufferGeometry {
  const pieces = [...ground.values()].map((geometry) => geometry.clone());
  const low = 0.68 * CELL;
  for (const { at, size } of HOUSES) {
    pieces.push(new THREE.BoxGeometry(size[0] * CELL, low, size[1] * CELL).rotateY(HOUSE_TURN).translate(at[0], low / 2, at[1]));
  }
  for (const [name, copies] of Object.entries(PLACES)) {
    if (!name.startsWith('pino') && !name.startsWith('quercia')) continue;
    for (const [x, y, z, , scale] of copies) pieces.push(new THREE.CylinderGeometry(0.04, 0.16, 0.46, 6).translate(0, 0.23, 0).scale(scale, scale, scale).translate(x, y, z));
  }
  return mergeGeometries(pieces);
}

/** Pareti alte e tetto di una casa, in un solo profilo con le gronde. */
function roofShape({ at, size, wall, rise, ridge }: House): THREE.BufferGeometry {
  const [span, along] = ridge === 'x' ? [size[1] * CELL / 2, size[0] * CELL] : [size[0] * CELL / 2, size[1] * CELL];
  const top = wall * CELL;
  const eave = top - rise * CELL * 0.16;
  const profile = [[-span, 0.68 * CELL], [span, 0.68 * CELL], [span, eave], [span * 1.16, eave], [0, top + rise * CELL], [-span * 1.16, eave], [-span, eave]] as const;
  return extrude(profile, along * 1.12, 0)
    .rotateY((ridge === 'x' ? Math.PI / 2 : 0) + HOUSE_TURN)
    .translate(at[0], 0, at[1]);
}

/**
 * Il puntatore confronta il raggio con ogni triangolo, a ogni mossa, anche di ciò che in quel momento non si vede.
 * I pezzi nascosti si saltano, quelli fitti valgono la loro sagoma e quelli senza sagoma (null) si attraversano.
 */
function easePicking(root: THREE.Object3D, shapes: ReadonlyMap<string, THREE.BufferGeometry | null>): void {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const shape = shapes.get(object.parent!.name);
    const solid = shape ? new THREE.Mesh(shape) : object;
    object.raycast = (raycaster, hits) => {
      if (shape === null || !object.visible) return;
      const found: THREE.Intersection[] = [];
      solid.matrixWorld = object.matrixWorld;
      THREE.Mesh.prototype.raycast.call(solid, raycaster, found);
      for (const hit of found) hits.push({ ...hit, object });
    };
  });
}

/** Durata del lancio in secondi, e i salti: inizio, fine e altezza. */
const ROLL = 1.35;
const HOPS: readonly (readonly [number, number, number])[] = [
  [0, 0.5, 0.95],
  [0.5, 0.8, 0.3],
  [0.8, 1, 0.08],
];

const distance = (house: number, x: number, z: number): number => Math.hypot(HOUSES[house]!.at[0] - x, HOUSES[house]!.at[1] - z);

/** Il villaggio si scarica con l'oggetto: è lo stesso file per la base e per il mondo. */
export async function load(): Promise<ArtifactFactory> {
  const model = await loadModel('lanternaria/borgo.glb');
  return (context) => createLanternaria(context, model);
}

function createLanternaria({ kit, live, interactSfx, emit }: ArtifactContext, model: Model): ArtifactRig {
  const piece = (name: string): ModelPart => {
    const part = model.get(name);
    if (!part) throw new Error(`borgo.glb: manca il pezzo "${name}"`);
    return part;
  };
  const print = { font: `40px "Lanternaria Serif"` };

  // ---------------------------------------------------------------- disco
  const disc = kit.part('disco', { at: [0, GROUND, 0], explode: [0, -0.4, 0], anchor: [-0.95, -0.24, 1.58] });
  disc.add(
    hardLathe([[1.7, -0.13], [1.7, -0.055], [1.735, -0.035], [1.845, -0.035], [1.88, -0.07], [1.88, -0.15], [1.84, -0.19], [1.7, -0.19]], 96),
    'secondary',
  );
  disc.add(hardLathe([[1.7, -0.18], [1.82, -0.18], [1.79, -0.22], [1.72, -0.25], [1.7, -0.33]], 96), 'body');
  disc.add(hardLathe([[1.68, -0.32], [1.77, -0.32], [1.77, -0.37], [1.68, -0.37], [0, -0.37]], 96), 'secondary');
  disc.moving('terra-vera').onlyIn('world').add(soilGeometry(-0.12), 'tint3');
  disc.moving('terra-semplice').onlyIn('hub').add(new THREE.CylinderGeometry(DISC - 0.005, DISC - 0.005, 0.1, 96, 1, true), 'tint3', { at: [0, -0.07, 0] });
  const ticks = disc.moving('tacche').onlyIn('world');
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    ticks.add(box(i % 6 === 0 ? 0.07 : 0.035, 0.004, 0.006, 0), 'rubber', { at: [Math.cos(a) * 1.79, -0.034, Math.sin(a) * 1.79], rot: [0, -a, 0] });
  }
  const plaque = live.custom(768, 128, paintPlaque, print);
  disc.surface(plaque.texture, [0.84, 0.14], { at: [0, -0.205, 1.904], rot: [-0.1, 0, 0], printed: true });
  disc.add(box(0.9, 0.19, 0.06, 0.012), 'secondary', { at: [0, -0.207, 1.87], rot: [-0.1, 0, 0] });

  // ---------------------------------------------------------------- borgo
  const village = kit.part('borgo', { at: [0, GROUND, 0], explode: [0, -0.12, 0], anchor: [-0.62, 0.02, 1.0] });
  const real = village.moving('borgo-vero').onlyIn('world');
  for (const name of ['terra', 'case', 'oggetti']) addColored(real, piece(name));
  // L'erba sta a parte: il mondo le toglie l'ombra, che nessuno vedrebbe.
  const grass = village.moving('erba').onlyIn('world');
  for (const [name, copies] of Object.entries(PLACES)) {
    const isTree = name.startsWith('pino') || name.startsWith('quercia');
    for (const [x, y, z, turn, scale] of copies) {
      if (!isTree && Math.hypot(x - DIE.x, z - DIE.z) < 0.36) continue;
      addColored(isTree ? real : grass, piece(name), { at: [x, y, z], rot: [0, turn, 0], scale });
    }
  }
  const hearths = village.moving('focolari').onlyIn('world');
  for (const geometry of piece('focolari').values()) hearths.add(geometry.clone(), 'glow', { glow: 1 });

  const simple = village.moving('borgo-semplice').onlyIn('hub');
  simple.add(cylinder(DISC, DISC, 0.1, 64, 0), 'accent', { at: [0, -0.05, 0] });
  // Le due strade che si incontrano al pozzo.
  simple.add(box(0.36, 0.02, 1.5, 0), 'cream', { at: [0.02, 0.004, 0.94], rot: [0, 0.05, 0] });
  simple.add(box(0.32, 0.02, 1.35, 0), 'cream', { at: [-0.72, 0.003, 0.68], rot: [0, -0.92, 0] });
  simple.add(cylinder(0.4, 0.4, 0.02, 28, 0), 'cream', { at: [-0.06, 0.006, 0.16] });
  for (const [name, copies] of Object.entries(PLACES)) {
    if (name.startsWith('pino')) {
      copies.forEach(([x, , z, turn, scale], i) => {
        if (i % 2 === 1 && z < -0.6) return;
        const h = scale * 0.5;
        simple.add(cylinder(0.03, 0.035, 0.14, 8, 0), 'tint3', { at: [x, 0.07, z] });
        for (const [r, y, tall] of [[0.2, 0.3, 0.42], [0.145, 0.62, 0.4]] as const) {
          simple.add(new THREE.ConeGeometry(r * scale, h * tall * 1.7, 7), 'tint2', { at: [x, 0.08 + h * y * 1.35, z], rot: [0, turn, 0] });
        }
      });
    } else if (name.startsWith('quercia')) {
      for (const [x, , z, turn] of copies) {
        simple.add(cylinder(0.03, 0.04, 0.26, 8, 0), 'tint3', { at: [x, 0.13, z] });
        simple.add(new THREE.IcosahedronGeometry(0.19, 0), name === 'quercia' ? 'tint2' : 'copper', { at: [x, 0.36, z], rot: [turn, turn, 0], scale: [1, 0.8, 1] });
      }
    }
  }
  simple.add(cylinder(0.1, 0.11, 0.12, 14), 'steel', { at: [-0.091, 0.06, 0.109] });
  for (const side of [-1, 1]) simple.add(box(0.02, 0.24, 0.02, 0), 'tint3', { at: [-0.091 + side * 0.085, 0.2, 0.109] });
  simple.add(new THREE.ConeGeometry(0.17, 0.11, 4), 'gunmetal', { at: [-0.091, 0.36, 0.109], rot: [0, Math.PI / 4, 0] });

  // ---------------------------------------------------------------- tetti: si alzano insieme alle pareti alte, come nel gioco
  const roofs = kit.part('tetti', { at: [0, GROUND, 0], explode: [0, 0.62, 0], anchor: [0.75, 0.62, -0.5] });
  const lids = HOUSES.map((house) => {
    const lid = roofs.moving(`tetto${house.id}`);
    addColored(lid.moving(`tetto-vero${house.id}`).onlyIn('world'), piece(`tetto${house.id}`));
    const panes = lid.moving(`vetri${house.id}`).onlyIn('world');
    for (const geometry of piece(`vetri${house.id}`).values()) panes.add(geometry.clone(), 'glow', { glow: 1 });
    const extra = addFrontWindows(lid, house);
    const windows = buildSimpleHouse(simple, lid, house);
    return { lid, windows: [panes, extra, windows], lift: new Spring(SPRINGS.framing), isOpen: false };
  });

  // ---------------------------------------------------------------- miniature
  const party = PARTY.map(({ id, at, turn, slot }) => {
    const mini = village.moving(id);
    const cell = cellAt(at[0], at[1]);
    const full = mini.moving(`${id}-vera`).onlyIn('world');
    addColored(full, piece(id), { scale: MINI });
    addColored(full, piece(`${id}Luce`), { scale: MINI });
    const pawn = mini.moving(`${id}-semplice`).onlyIn('hub');
    pawn.add(cylinder(0.075, 0.08, 0.03, 16, 0.006), 'secondary', { at: [0, 0.015, 0] });
    pawn.add(new THREE.ConeGeometry(0.062, 0.16, 10), slot === 'secondary' ? 'signal' : slot, { at: [0, 0.11, 0] });
    pawn.add(new THREE.SphereGeometry(0.038, 12, 8), 'cream', { at: [0, 0.205, 0] });
    mini.group.position.copy(cellCenter(cell) as THREE.Vector3);
    mini.group.rotation.y = turn;
    return { mini, cell, turn };
  });
  const active = party[0]!;
  /** Il segnalino che nel gioco sta sopra chi è di turno. */
  const marker = active.mini.moving('segnalino', [0, 0.3, 0]);
  // Nella base il contorno d'inchiostro coprirebbe un anello così sottile: lì è più grosso.
  marker.moving('segnalino-semplice').onlyIn('hub').add(torus(0.085, 0.026, Math.PI * 2, 24), 'secondary', { rot: [Math.PI / 2, 0, 0], glow: 0.6 });
  marker.moving('segnalino-vero').onlyIn('world').add(torus(0.052, 0.009, Math.PI * 2, 24), 'secondary', { rot: [Math.PI / 2, 0, 0], glow: 0.6 });
  /** La cella d'arrivo. */
  const goal = village.moving('meta');
  for (let i = 0; i < 4; i++) goal.add(box(CELL * 0.94, 0.008, 0.012, 0), 'secondary', { at: [Math.sin((i * Math.PI) / 2) * CELL * 0.47, 0, Math.cos((i * Math.PI) / 2) * CELL * 0.47], rot: [0, (i * Math.PI) / 2, 0], glow: 0.6 });
  goal.group.rotation.y = Math.PI / 4;
  goal.group.visible = false;

  // ---------------------------------------------------------------- gancio
  const HOOK = { y: POLE.top, z: POLE.z + POLE.reach };
  const hook = kit.part('gancio', { at: [0, 0, POLE.z], explode: [1.55, 0.05, 0.2], anchor: [0, 0.6, 0.05] });
  hook.add(cylinder(0.036, 0.045, 2.62, 16, 0), 'gunmetal', { at: [0, GROUND - 0.02 + 1.31, 0] });
  hook.add(cylinder(0.09, 0.11, 0.07, 20), 'secondary', { at: [0, GROUND - 0.02, 0] });
  const boom = hook.moving('braccio');
  boom.add(cylinder(0.062, 0.062, 0.12, 20), 'secondary', { at: [0, 1.32, 0] });
  const R = POLE.reach;
  boom.add(tube([[0, 1.3, 0], [0, 1.54, 0.05], [0, 1.73, 0.32], [0, 1.785, R * 0.55], [0, 1.79, R - 0.16], [0, 1.755, R - 0.02], [0, 1.69, R + 0.01]], 0.03, 60, 10), 'gunmetal');
  // Il ricciolo di ferro battuto che sostiene il braccio.
  boom.add(tube([[0, 1.32, 0.05], [0, 1.41, 0.3], [0, 1.56, 0.52], [0, 1.7, 0.62], [0, 1.745, 0.5], [0, 1.65, 0.44]], 0.015, 40, 8), 'gunmetal');
  boom.add(new THREE.SphereGeometry(0.05, 16, 12), 'secondary', { at: [0, 1.54, 0.02] });

  // ---------------------------------------------------------------- lanterna
  const lantern = kit.part('lanterna', { at: [0, HOOK.y, HOOK.z], explode: [0, 0.32, 0.35], anchor: [0.3, -0.62, 0.2] });
  const hang = lantern.moving('appesa').asControl('sposta');
  // Le proporzioni del marchio: anello, collare rovescio, vetro che si stringe, base.
  const U = 0.0287;
  const y = (logo: number): number => -(logo - 5) * U;
  hang.add(torus(3.4 * U, 0.6 * U, Math.PI * 2, 28), 'secondary', { at: [0, y(6.6), 0] });
  hang.add(cylinder(0.05, 0.07, 0.05, 16), 'secondary', { at: [0, y(10.2), 0] });
  hang.add(frustum(9 * U, 16.5 * U, 2.4 * U), 'steel', { at: [0, y(11.6), 0] });
  hang.add(frustum(16.8 * U, 13 * U, 5 * U), 'steel', { at: [0, y(15.2), 0] });
  hang.add(frustum(21 * U, 21 * U, 1.1 * U), 'secondary', { at: [0, y(18.2), 0] });
  hang.add(frustum(18.5 * U, 20 * U, 3.4 * U), 'steel', { at: [0, y(50), 0] });
  hang.add(frustum(21.5 * U, 21.5 * U, 1 * U), 'secondary', { at: [0, y(52), 0] });
  const CAGE = { top: 9.2 * U, bottom: 7.4 * U, y0: y(18.6), y1: y(48.4) };
  const cageHeight = CAGE.y0 - CAGE.y1;
  const lean = Math.atan2(CAGE.top - CAGE.bottom, cageHeight);
  const middle = (CAGE.y0 + CAGE.y1) / 2;
  const half = (CAGE.top + CAGE.bottom) / 2;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    hang.add(box(0.042, cageHeight, 0.042, 0.008), 'steel', { at: [sx * half, middle, sz * half], rot: [sz * lean, 0, -sx * lean] });
  }
  /** Un lato della gabbia, visto di fronte: cornice sottile e una traversa. */
  const addPane = (target: SolidGroup, turn: number): void => {
    const spin = new THREE.Euler(0, turn, 0);
    const bar = (w: number, h: number, x: number, dy: number, slot: SlotName): void => {
      const at = new THREE.Vector3(x, middle + dy, half - Math.tan(lean) * -dy).applyEuler(spin);
      target.add(box(w, h, 0.02, 0.004), slot, { at: at.toArray(), rot: [lean * Math.cos(turn), turn, -lean * Math.sin(turn)] });
    };
    bar(half * 1.86, 0.018, 0, cageHeight * 0.2, 'secondary');
    bar(0.016, cageHeight * 0.98, 0, 0, 'secondary');
  };
  for (const turn of [Math.PI / 2, Math.PI, -Math.PI / 2]) addPane(hang, turn);
  // I vetri si vedono solo nel mondo: a china coprirebbero la fiamma.
  const glass = live.custom(128, 192, paintGlass).texture;
  const lastra = (): THREE.BufferGeometry => paneGeometry(CAGE.top, CAGE.bottom, cageHeight);
  const panes = hang.moving('vetro').onlyIn('world');
  for (const turn of [Math.PI / 2, Math.PI, -Math.PI / 2]) {
    panes.surface(glass, [1, 1], { geometry: lastra().rotateX(lean).translate(0, middle, half).rotateY(turn), boost: 3 });
  }
  hang.add(cylinder(0.05, 0.075, 0.1, 20), 'secondary', { at: [0, y(46.4), 0] });
  hang.add(cylinder(0.008, 0.008, 0.06, 6, 0), 'rubber', { at: [0, y(43.4), 0] });
  const flame = hang.moving('fiamma', [0, y(43), 0]);
  const drop = (r: number, h: number): THREE.BufferGeometry => hardLathe([[0, 0], [r * 0.72, h * 0.12], [r, h * 0.32], [r * 0.8, h * 0.52], [r * 0.38, h * 0.78], [0, h]], 9);
  flame.add(drop(6.2 * U, 17 * U), 'secondary', { glow: 1 });
  const core = hang.moving('cuore', [0, y(43), 0]);
  core.add(drop(3.3 * U, 9.5 * U), 'glow', { at: [0, 0.01, 0.0], glow: 1 });
  core.onlyIn('world');
  const heart = hang.moving('cuore-semplice', [0, y(43), 0]).onlyIn('hub');
  heart.add(drop(3.2 * U, 9 * U), 'chalk', { at: [0, 0.01, 4.4 * U], glow: 1 });
  // Lo sportello è la faccia davanti: cardine a sinistra, pomello a destra.
  const door = hang.moving('sportello', [-half, 0, half]).asControl('accendi');
  const leaf = (w: number, h: number, x: number, dy: number, slot: SlotName): void => {
    door.add(box(w, h, 0.026, 0.006), slot, { at: [half + x, middle + dy, 0.012 + Math.tan(lean) * dy], rot: [lean, 0, 0] });
  };
  for (const side of [-1, 1]) leaf(0.034, cageHeight * 0.96, side * half * 0.86, 0, 'secondary');
  for (const side of [-1, 1]) leaf(half * 1.78, 0.034, 0, side * cageHeight * 0.465, 'secondary');
  leaf(half * 1.7, 0.016, 0, cageHeight * 0.2, 'secondary');
  door.moving('vetro-sportello').onlyIn('world').surface(glass, [1, 1], { geometry: lastra().rotateX(lean).translate(half, middle, 0.01), boost: 3 });
  door.add(new THREE.SphereGeometry(0.032, 14, 10), 'copper', { at: [half * 1.86, middle, 0.045] });

  // ---------------------------------------------------------------- d20
  const INRADIUS = DIE.radius * 0.7947;
  const ground = cellCenter(cellAt(DIE.x, DIE.z)).y;
  const die = kit.part('d20', { at: [DIE.x, GROUND + ground + INRADIUS, DIE.z], explode: [0.95, 0.42, 0.6], anchor: [0, 0.24, 0] });
  const cube = die.moving('dado').asControl('dado');
  const { shell, faces } = buildDie(DIE.radius);
  cube.add(new THREE.IcosahedronGeometry(DIE.radius * 0.985, 0), 'cream');
  cube.surface(live.custom(1280, 1024, paintDie, print).texture, [1, 1], { geometry: shell, printed: true, boost: 2 });

  const parts = kit.finish();
  easePicking(kit.root, new Map<string, THREE.BufferGeometry | null>([
    ['borgo-vero', villageShape(piece('terra'))],
    ['erba', null],
    ['focolari', null],
    ...HOUSES.flatMap((house) => [
      [`tetto-vero${house.id}`, roofShape(house)] as const,
      [`vetri${house.id}`, null] as const,
      [`vetri-nord${house.id}`, null] as const,
    ]),
  ]));

  // ---------------------------------------------------------------- stato
  const swingConfig = { stiffness: 26, damping: 1.7 };
  const boomTurn = new Spring(SPRINGS.framing);
  const swingX = new Spring(swingConfig);
  const swingZ = new Spring(swingConfig);
  const doorTurn = new Spring(SPRINGS.eject);
  const power = new Spring({ stiffness: 60, damping: 11 }, EMBER);
  let isLit = false;
  /** Secondi da quando la fiamma è cambiata: le finestre rispondono in ordine di distanza. */
  let since = 99;
  const order = HOUSES.map((_, i) => i);
  const windowLight = HOUSES.map(() => 0);

  let isHeld = false;
  /** Vero se l'ultima pressione ha preso la gabbia: al rilascio si vede se era un tocco o un trascinamento. */
  let wasHeld = false;
  let heldFor = 0;
  /** Da dove parte il giro automatico, così la lanterna non fa un salto. */
  let sweep = 0;
  let pull = 0;
  const grab = { isOnStage: false, x: 0, y: 0, moved: 0, at: 0 };

  const blocked = new Set<number>();
  const around = [-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => [a, b] as const));
  for (const [a, b] of around) blocked.add(cellAt(DIE.x + a * CELL, DIE.z + b * CELL));
  let path: number[] | null = null;
  let walked = 0;
  let refuse = 0;

  let value = 20;
  const face = (wanted: number): THREE.Quaternion => faces.find((f) => f.value === wanted)!.up;
  const rest = face(value).clone();
  const spinAxis = new THREE.Vector3(1, 0.35, 0.2).normalize();
  const tumble = new THREE.Quaternion();
  /** Secondi dal lancio, -1 = fermo. */
  let rolling = -1;
  let bounce = 0;
  cube.group.quaternion.copy(rest);
  cube.group.userData.value = value;

  const setLit = (next: boolean): void => {
    isLit = next;
    since = 0;
    doorTurn.target = next ? 1 : 0;
    power.target = next ? 1 : EMBER;
    const x = hang.group.position.x;
    const z = HOOK.z + hang.group.position.z;
    order.sort((a, b) => distance(a, x, z) - distance(b, x, z));
  };
  const toggleLight = (): void => {
    setLit(!isLit);
    emit({ type: 'sfx', id: interactSfx, rate: isLit ? 1 : 0.88 });
    emit({ type: 'rim', power: isLit ? 1.3 : 0.75 });
    emit(isLit ? { type: 'impact', strength: 0.35, partId: 'lanterna' } : { type: 'tap', strength: 0.4 });
  };
  const roll = (): void => {
    if (rolling >= 0) return;
    // Mai due volte di fila lo stesso numero: sembrerebbe rotto.
    value = ((value - 1 + 1 + Math.floor(Math.random() * 19)) % 20) + 1;
    rolling = 0;
    bounce = 0;
    spinAxis.set(1, Math.random() - 0.5, Math.random() - 0.5).normalize();
    emit({ type: 'sfx', id: 'part_tap', rate: 1.2 });
  };
  const land = (): void => {
    rolling = -1;
    cube.group.userData.value = value;
    if (value === 20) emit({ type: 'impact', strength: 0.8, partId: 'd20' });
    else emit({ type: 'tap', strength: 0.5 });
  };

  // Il motore passa ai comandi solo «giù» e «su»: per spostare la lanterna serve anche il percorso del dito.
  const listeners = new AbortController();
  window.addEventListener(
    'pointerdown',
    (event) => {
      grab.isOnStage = event.target instanceof Element && event.target.closest('button') === null;
      // Una presa da tastiera finisce senza `pointerup`: non deve contare come un tocco sulla gabbia.
      wasHeld = false;
      grab.x = event.clientX;
      grab.y = event.clientY;
      grab.moved = 0;
      grab.at = event.timeStamp;
    },
    { capture: true, signal: listeners.signal },
  );
  window.addEventListener(
    'pointermove',
    (event) => {
      if (!isHeld || event.buttons === 0) return;
      const dx = event.clientX - grab.x;
      const dy = event.clientY - grab.y;
      grab.x = event.clientX;
      grab.y = event.clientY;
      grab.moved += Math.abs(dx) + Math.abs(dy);
      heldFor = 0;
      const wanted = boomTurn.target + (dx / window.innerHeight) * 2.7;
      boomTurn.target = clamp(wanted, -0.72, 0.72);
      swingX.kick((dx / window.innerHeight) * 9);
      pull = clamp(pull + (dy / window.innerHeight) * 2.4, -0.3, 0.42);
      swingZ.target = pull;
    },
    { signal: listeners.signal },
  );
  window.addEventListener(
    'pointerup',
    (event) => {
      // Un tocco breve sulla gabbia vale come toccare lo sportello.
      if (grab.isOnStage && wasHeld && grab.moved < 7 && event.timeStamp - grab.at < 400) toggleLight();
      grab.isOnStage = false;
    },
    { signal: listeners.signal },
  );

  const walk = (cell: number): void => {
    // Se sta già camminando finisce il passo che ha cominciato, e la strada nuova parte da lì.
    const step = path ? Math.min(Math.floor(walked), path.length - 2) : -1;
    const from = step < 0 ? active.cell : path![step + 1]!;
    const found = step >= 0 && from === cell ? [cell] : findPath(from, cell, new Set([...blocked, ...party.slice(1).map((p) => p.cell)]));
    if (!found) {
      if (!path) refuse = 0.5;
      emit({ type: 'sfx', id: 'part_tap', rate: 0.7 });
      return;
    }
    path = step < 0 ? found : [path![step]!, ...found];
    walked = step < 0 ? 0 : walked - step;
    const end = cellCenter(cell);
    goal.group.position.set(end.x, end.y + 0.012, end.z);
    goal.group.visible = true;
    emit({ type: 'sfx', id: 'dial_click' });
  };

  const setWindows = (i: number, glow: number): void => {
    windowLight[i] = glow;
    for (const group of lids[i]!.windows) group.setGlow(glow);
  };
  HOUSES.forEach((_, i) => setWindows(i, 0));
  hearths.setGlow(0.5);

  return {
    type: 'lanternaria',
    root: kit.root,
    parts,
    controls: [
      { id: 'accendi', partId: 'lanterna', label: 'Accendi o spegni', kind: 'press' },
      { id: 'sposta', partId: 'lanterna', label: 'Sposta la luce', kind: 'hold' },
      { id: 'dado', partId: 'd20', label: 'Tira il dado', kind: 'press' },
    ],
    update({ dt, time, explode, reducedMotion }: ArtifactFrame) {
      // Braccio e pendolo. Tenendo premuto senza muovere (o da tastiera) la lanterna fa il giro da sola.
      if (isHeld) {
        heldFor += dt;
        if (!grab.isOnStage && heldFor > 0.2) boomTurn.target = Math.sin(sweep + heldFor * 1.3) * SWEEP;
      }
      const before = boomTurn.value;
      const turn = boomTurn.step(dt);
      if (dt > 0) swingX.kick(-(turn - before) * 5);
      const idle = reducedMotion ? 0 : 1;
      const sx = swingX.step(dt) + Math.sin(time * 0.9) * 0.018 * idle;
      const sz = swingZ.step(dt) + Math.sin(time * 0.67 + 1) * 0.014 * idle;
      const folded = 1 - clamp(explode, 0, 1);
      boom.group.rotation.y = turn * folded;
      hang.group.position.set(Math.sin(turn) * POLE.reach * folded, 0, (Math.cos(turn) - 1) * POLE.reach * folded);
      hang.group.rotation.set(-clamp(sz, -0.6, 0.6), turn * 0.7 * folded, clamp(sx, -0.6, 0.6));

      // Sportello, fiamma, finestre.
      door.group.rotation.y = -clamp(doorTurn.step(dt), 0, 1.15) * 1.95;
      const level = power.step(dt);
      since += dt;
      const flicker = reducedMotion ? 0 : Math.sin(time * 11.1) * 0.05 + Math.sin(time * 27) * 0.03;
      // A china una brace è solo una macchia: nella base la fiamma bassa resta più grande.
      const isInWorld = core.group.children[0]!.visible;
      const wide = isInWorld ? 0.38 : 0.62;
      const tall = isInWorld ? 0.22 : 0.52;
      flame.group.scale.set(wide + level * (1 - wide), (tall + level * (1 - tall)) * (1 + flicker), wide + level * (1 - wide));
      core.group.scale.copy(flame.group.scale);
      heart.group.scale.copy(flame.group.scale);
      flame.setGlow(clamp(0.35 + level * 0.65, 0, 1));
      core.setGlow(clamp(0.45 + level * 0.55, 0, 1));
      heart.setGlow(1);
      order.forEach((house, place) => {
        const t = clamp((since - 0.35 - place * 0.32) / 0.3, 0, 1);
        const glow = isLit ? Math.max(windowLight[house]!, t) : Math.min(windowLight[house]!, 1 - clamp((since - place * 0.12) / 0.3, 0, 1));
        if (glow !== windowLight[house]) setWindows(house, glow);
      });

      for (const { lid, lift } of lids) lid.group.position.y = lift.step(dt) * 0.62 * folded;

      // La miniatura di turno e il suo segnalino.
      marker.group.position.y = 0.3 + Math.sin(time * 3.33) * 0.014 * idle;
      marker.group.rotation.y = time * 1.1 * idle;
      const figure = active.mini.group;
      if (path) {
        walked = reducedMotion ? path.length : walked + dt * WALK_SPEED;
        const step = Math.min(Math.floor(walked), path.length - 1);
        const a = cellCenter(path[step]!);
        const b = cellCenter(path[Math.min(step + 1, path.length - 1)]!);
        const t = Math.min(1, walked - step);
        figure.position.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + Math.sin(t * Math.PI) * 0.022, a.z + (b.z - a.z) * t);
        if (b.x !== a.x || b.z !== a.z) figure.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
        if (walked >= path.length - 1) {
          active.cell = path[path.length - 1]!;
          figure.position.copy(cellCenter(active.cell) as THREE.Vector3);
          path = null;
          goal.group.visible = false;
          emit({ type: 'sfx', id: 'wood_block', rate: 1.3, gain: 0.5 });
        }
      } else if (refuse > 0) {
        refuse = Math.max(0, refuse - dt);
        figure.rotation.z = reducedMotion ? 0 : Math.sin(refuse * 38) * refuse * 0.35;
      }

      // Dado: tre salti, il giro finisce esattamente sulla faccia uscita.
      if (rolling >= 0) {
        rolling = reducedMotion ? 2 : rolling + dt;
        const t = Math.min(1, rolling / ROLL);
        let height = 0;
        for (const [i, [from, to, high]] of HOPS.entries()) {
          if (t < from || t > to) continue;
          const u = (t - from) / (to - from);
          height = 4 * u * (1 - u) * high;
          if (i > bounce) {
            bounce = i;
            emit({ type: 'sfx', id: 'wood_block', rate: 1 + i * 0.12, gain: 0.9 / i });
          }
        }
        const left = (1 - t) ** 2;
        const swirl = left * Math.sin(t * Math.PI);
        cube.group.position.set(-swirl * 0.5, height, swirl * 0.5);
        tumble.setFromAxisAngle(spinAxis, left * 17);
        cube.group.quaternion.copy(face(value)).premultiply(tumble);
        if (t >= 1) land();
      }
    },
    onControl(id, phase) {
      if (id === 'sposta') {
        isHeld = phase === 'down';
        if (isHeld) {
          wasHeld = true;
          heldFor = 0;
          sweep = Math.asin(clamp(boomTurn.value / SWEEP, -1, 1));
          pull = 0;
          swingX.kick(0.5);
        } else {
          swingZ.target = 0;
          // A sinistra la lanterna copre il titolo del mondo: appena la si lascia, il braccio torna in mezzo.
          boomTurn.target = Math.max(boomTurn.target, 0);
        }
        return;
      }
      if (phase === 'up') return;
      if (id === 'accendi') toggleLight();
      else roll();
    },
    onPartClick(partId, local) {
      if (partId === 'borgo') walk(cellAt(local.x, local.z));
      else if (partId === 'tetti') {
        const near = HOUSES.reduce((best, _, i) => (distance(i, local.x, local.z) < distance(best, local.x, local.z) ? i : best), 0);
        const picked = lids[near]!;
        picked.isOpen = !picked.isOpen;
        picked.lift.target = picked.isOpen ? 1 : 0;
        emit({ type: 'sfx', id: 'wood_block', rate: picked.isOpen ? 0.9 : 0.75 });
        emit({ type: 'tap', strength: 0.3 });
      } else {
        emit({ type: 'sfx', id: 'part_tap' });
        emit({ type: 'tap', strength: 0.5 });
        if (partId === 'gancio') swingX.kick(1.4);
      }
    },
    onLeave() {
      if (isLit) setLit(false);
      isHeld = false;
      swingZ.target = 0;
      boomTurn.target = 0;
      for (const lid of lids) {
        lid.isOpen = false;
        lid.lift.target = 0;
      }
      emit({ type: 'rim', power: 0.75 });
    },
    dispose() {
      listeners.abort();
      kit.dispose();
    },
  };
}

/**
 * Il generatore mette le finestre dove capita: una casa non ne ha, e quelle sul lato nord, che qui si vede, sono poche.
 * Tre case ne hanno due in più da quel lato. Nel gioco non ci sono: è scritto anche nel README dei modelli.
 */
function addFrontWindows(lid: SolidGroup, house: House): SolidGroup {
  const panes = lid.moving(`vetri-nord${house.id}`, [house.at[0], 0, house.at[1]]).onlyIn('world');
  panes.group.rotation.y = HOUSE_TURN;
  if (house.id === 2) return panes;
  const [w, d] = [house.size[0] * CELL, house.size[1] * CELL];
  const y = house.wall * CELL * 0.62;
  const z = -d * 0.485;
  for (const x of [-0.31 * w, 0.31 * w]) {
    panes.add(box(0.13, 0.13, 0.034, 0), 'board', { at: [x, y, z] });
    panes.add(box(0.108, 0.108, 0.038, 0), 'glow', { at: [x, y, z], glow: 1 });
    panes.add(box(0.009, 0.108, 0.044, 0), 'board', { at: [x, y, z] });
    panes.add(box(0.108, 0.009, 0.044, 0), 'board', { at: [x, y + 0.01, z] });
    panes.add(box(0.155, 0.014, 0.06, 0), 'board', { at: [x, y - 0.07, z] });
  }
  return panes;
}

/** Una casa in poche forme: basamento sul prato, pareti e tetto sul coperchio. Restituisce le finestre. */
function buildSimpleHouse(ground: SolidGroup, lid: SolidGroup, house: House): SolidGroup {
  const [w, d] = [house.size[0] * CELL, house.size[1] * CELL];
  const at: [number, number, number] = [house.at[0], 0, house.at[1]];
  const base = ground.moving(`base${house.id}`, at);
  const upper = lid.moving(`casa${house.id}`, at).onlyIn('hub');
  const windows = lid.moving(`finestre${house.id}`, at).onlyIn('hub');
  for (const { group } of [base, upper, windows]) group.rotation.y = HOUSE_TURN;
  const low = 0.68 * CELL;
  const top = house.wall * CELL;
  base.onlyIn('hub').add(box(w, low, d, 0.01), 'steel', { at: [0, low / 2, 0] });
  upper.add(box(w * 0.95, top - low, d * 0.95, 0), house.walls, { at: [0, (top + low) / 2, 0] });
  if (house.walls === 'cream') for (const sx of [-1, 1]) for (const sz of [-1, 1]) upper.add(box(0.04, top - low, 0.04, 0), 'tint3', { at: [(sx * w * 0.95) / 2, (top + low) / 2, (sz * d * 0.95) / 2] });
  // Timpano dello stesso colore delle pareti, poi due falde che sporgono.
  const along = house.ridge === 'x' ? w : d;
  const span = (house.ridge === 'x' ? d : w) / 2;
  const rise = house.rise * CELL;
  const turn = house.ridge === 'x' ? Math.PI / 2 : 0;
  upper.add(extrude([[-span * 0.95, 0], [span * 0.95, 0], [0, rise * 0.95]], along * 0.95, 0), house.walls, { at: [0, top, 0], rot: [0, turn, 0] });
  const slope = Math.atan2(rise, span);
  const length = Math.hypot(rise, span) * 1.16;
  for (const side of [-1, 1]) {
    const slab = box(length, 0.05, along * 1.12, 0.008);
    slab.translate(length / 2, 0.02, 0).rotateZ(-slope).translate(0, rise, 0);
    if (side < 0) slab.rotateY(Math.PI);
    upper.add(slab, house.roof, { at: [0, top, 0], rot: [0, turn, 0] });
  }
  if (house.walls === 'cream') upper.add(box(0.09, 0.24, 0.09, 0.008), 'gunmetal', { at: [w * 0.22, top + rise * 0.95, d * 0.18] });
  const isX = house.door[0] === 'x';
  const sign = house.door[1] === '+' ? 1 : -1;
  const facing: [number, number, number] = [0, isX ? Math.PI / 2 : 0, 0];
  upper.add(box(0.13, 0.23, 0.03, 0.006), 'tint3', { at: isX ? [(sign * w) / 2, 0.13, 0] : [0, 0.13, (sign * d) / 2], rot: facing });
  // Chi guarda vede le facce a est e a nord: lì stanno le finestre.
  const pane = (x: number, z: number, isSide: boolean): void => {
    windows.add(box(0.1, 0.1, 0.03, 0), 'secondary', { at: [x, (top + low) / 2 + 0.01, z], rot: [0, isSide ? Math.PI / 2 : 0, 0], glow: 1 });
  };
  for (const k of [-0.3, 0.3]) {
    if (house.door !== 'z-') pane(k * w, -d * 0.48, false);
    pane(w * 0.48, k * d, true);
  }
  return windows;
}
