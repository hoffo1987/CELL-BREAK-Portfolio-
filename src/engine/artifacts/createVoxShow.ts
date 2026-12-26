import * as THREE from 'three/webgpu';
import { keepAbove, loadModel, type Model, type ModelPart, shorten } from '../models';
import type { SlotName } from '../palette';
import { clamp, Spring, SPRINGS } from '../physics';
import { box, cylinder, FACE_FRONT, softLathe, type SolidGroup } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * VOXSHOW: il leggio, il microfono a condensatore sul suo braccio e la spia ON AIR.
 * Sono i modelli della versione 3D del gioco (repo `voxshow-3d`), alleggeriti: vedi `public/models/voxshow/README.md`.
 */

/** Che colore prende ogni materiale dei modelli. Quelli che mancano non si disegnano. */
const SLOTS: Readonly<Record<string, SlotName>> = {
  Ghisa: 'gunmetal',
  Cromo: 'steel',
  Alluminio: 'steel',
  Tornito: 'copper',
  Ottone: 'copper',
  TargaSpia: 'copper',
  Gomma: 'rubber',
  Tela: 'rubber',
  Grafite: 'rubber',
  SmaltoPetrolio: 'tint2',
  LaccaRame: 'tint3',
  GommaRosa: 'tint3',
  Cedro: 'accent',
  Tampografia: 'cream',
  CartaLeggio: 'cream',
  NoceLeggio: 'tint1',
  PelleLeggio: 'body',
  Opale: 'glow',
  InOnda: 'signal',
  OpalinaSpia: 'chalk',
};

/** Minuterie che nella base diventerebbero solo nero: molle, zigrinature, scritte. */
const FINE = new Set(['Cromo', 'Gomma', 'Tampografia']);

/** Aggiunge un pezzo separando i dettagli minuti, che si vedono solo dentro il mondo. */
function addDetailed(target: SolidGroup, part: ModelPart): void {
  const pick = (isFine: boolean): ModelPart => new Map([...part].filter(([name]) => FINE.has(name) === isFine));
  target.addModel(pick(false), SLOTS);
  target.moving(`${target.group.name}-fine`).onlyIn('world').addModel(pick(true), SLOTS);
}

/** Metri dei modelli in unità della scena. */
const UNIT = 2.45;
/** Il braccio con il microfono è più grande del vero: è lui il protagonista. */
const ARM = 1.5;
const HEAD = 2.9;

// Le stesse quote di VoxBoom.cpp, in metri: perno sul palo, gomito, polso.
const BASE = new THREE.Vector2(0.309, 0.46);
const HINGE = new THREE.Vector2(0.149, 0.85);
const WRIST = new THREE.Vector2(-0.241, 0.72);
const LOWER = HINGE.distanceTo(BASE);
const UPPER = WRIST.distanceTo(HINGE);
/** Il piano del braccio passa appena dietro all'origine dei modelli. */
const PLANE = -0.025;
/** Quanto sporge il polso dal palo, e quanto sale: fermo e alzato. */
const REACH = { x: 0.3, low: -0.06, high: 0.1 };

const PAGE = { w: 0.21, h: 0.297 };
const AXLE = 1.13;

interface Page {
  scene: string;
  title: string;
  line: readonly [string, string];
}

/** Il copione che sta sul leggio nello studio del gioco. */
const PAGES: readonly Page[] = [
  { scene: 'SCENA 01', title: 'MARTA', line: ['Ci sei', 'ancora?'] },
  { scene: 'SCENA 01', title: 'LEO', line: ['Guarda', 'il molo.'] },
  { scene: 'SCENA 02', title: 'LEO', line: ['Vedi', 'la luce?'] },
];

const PAPER = '#ECE4D3';
const INK = '#1C1915';
const TEAL = '#104348';
const RUST = '#A93420';
const HIGHLIGHT = '#F2CF74';
const COURIER = '"Courier Prime", "Courier New", monospace';

/** Le sette barre del marchio, come sulla carta intestata dello studio. */
function paintBars(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  [31, 62, 83, 54, 75, 47, 24].forEach((height, i) => {
    ctx.fillStyle = i === 3 ? RUST : TEAL;
    ctx.fillRect(x + (i - 3) * size * 0.4 - size * 0.12, y - (height / 83) * size, size * 0.24, (height / 83) * size * 2);
  });
}

function paintCover(ctx: CanvasRenderingContext2D): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);
  paintBars(ctx, w * 0.5, h * 0.19, w * 0.1);
  ctx.textAlign = 'center';
  ctx.fillStyle = INK;
  ctx.font = `700 ${w * 0.17}px ${COURIER}`;
  ctx.fillText('Il', w * 0.5, h * 0.46);
  ctx.fillText('traghetto', w * 0.5, h * 0.58);
  ctx.fillStyle = TEAL;
  ctx.fillRect(w * 0.12, h * 0.67, w * 0.76, h * 0.008);
  ctx.font = `700 ${w * 0.068}px ${COURIER}`;
  ctx.fillText('EST. PORTO, SERA', w * 0.5, h * 0.75);
  for (let i = 0; i < 3; i++) ctx.fillRect(w * 0.16, h * (0.82 + i * 0.04), w * (i === 2 ? 0.4 : 0.68), h * 0.007);
}

/** Una pagina di copione: battuta in grande, evidenziatore, un segno a matita. */
function paintPage(ctx: CanvasRenderingContext2D, page: Page): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = HIGHLIGHT;
  ctx.fillRect(w * 0.08, h * 0.35, w * 0.84, h * 0.28);
  ctx.fillStyle = TEAL;
  ctx.textAlign = 'left';
  ctx.font = `700 ${w * 0.075}px ${COURIER}`;
  ctx.fillText(page.scene, w * 0.1, h * 0.12);
  ctx.fillRect(w * 0.1, h * 0.145, w * 0.8, h * 0.008);
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.font = `700 ${w * 0.095}px ${COURIER}`;
  ctx.fillText(page.title, w * 0.5, h * 0.29);
  ctx.font = `700 ${w * 0.17}px ${COURIER}`;
  page.line.forEach((text, i) => ctx.fillText(text, w * 0.5, h * (0.465 + i * 0.125)));
  for (let i = 0; i < 6; i++) ctx.fillRect(w * 0.12, h * (0.7 + i * 0.038), w * (i === 5 ? 0.3 : 0.76), h * 0.007);
  ctx.strokeStyle = RUST;
  ctx.lineWidth = w * 0.014;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(w * 0.05, h * 0.36);
  ctx.quadraticCurveTo(w * 0.01, h * 0.49, w * 0.055, h * 0.62);
  ctx.stroke();
}

/** La rete vista da lontano: rombi a china e, dietro, l'oro della capsula. */
function paintMesh(ctx: CanvasRenderingContext2D): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = '#B9B4A8';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#C98A2E';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.7, w * 0.11, h * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = w * 0.005;
  const step = w / 18;
  for (let x = -h; x < w + h; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + h * 0.9, h);
    ctx.moveTo(x + h * 0.9, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
}

/** Quattro fili per verso, ripetuti su tutto il velo: rosso = quanta trama c'è in quel punto. */
function paintNylon(ctx: CanvasRenderingContext2D): void {
  const { width } = ctx.canvas;
  const step = width / 4;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, width);
  ctx.fillStyle = '#f00';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(i * step, 0, step * 0.3, width);
    ctx.fillRect(0, i * step, width, step * 0.3);
  }
}

/** Gomito sopra la congiungente fra palo e polso, come `SolveElbow` nel gioco. Scrive in `out`. */
function solveElbow(base: THREE.Vector2, wrist: THREE.Vector2, out: THREE.Vector2): void {
  const x = wrist.x - base.x;
  const y = wrist.y - base.y;
  const d = Math.hypot(x, y);
  const along = (d * d + LOWER * LOWER - UPPER * UPPER) / (2 * d);
  const rise = Math.sqrt(Math.max(0, LOWER * LOWER - along * along));
  out.set(base.x + (x * along + y * rise) / d, base.y + (y * along - x * rise) / d);
}

/** Sposta l'origine di un pezzo sul suo perno. */
const pivoted = (part: ModelPart, at: THREE.Vector2): ModelPart =>
  new Map([...part].map(([name, geometry]) => [name, geometry.clone().translate(-at.x, -at.y, -PLANE)]));

/** Porta il piano del leggio, che nei modelli è inclinato di 42 gradi, sul piano XY con le pagine verso +Z. */
const flattened = (part: ModelPart): ModelPart =>
  new Map([...part].map(([name, geometry]) => [name, geometry.clone().translate(0, -AXLE, 0).rotateX(THREE.MathUtils.degToRad(48))]));

/** Coordinate della stampa ricavate dalla posizione sul foglio. */
function sheetGeometry(source: THREE.BufferGeometry, side: -1 | 1): THREE.BufferGeometry {
  const geometry = source.clone();
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const position = geometry.getAttribute('position');
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    uv[i * 2] = (position.getX(i) - min.x) / (max.x - min.x);
    uv[i * 2 + 1] = (position.getY(i) - min.y) / (max.y - min.y);
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry.translate(-side * (PAGE.w / 2 + 0.005), 0, 0);
}

/** Scarica i modelli e restituisce la fabbrica già pronta a montarli. */
export async function load(): Promise<ArtifactFactory> {
  const model = await loadModel('voxshow/postazione.glb');
  return (context) => createVoxShow(context, model);
}

function createVoxShow({ kit, live, interactSfx, emit }: ArtifactContext, model: Model): ArtifactRig {
  const piece = (name: string): ModelPart => {
    const part = model.get(name);
    if (!part) throw new Error(`postazione.glb: manca il pezzo "${name}"`);
    return part;
  };
  const m = (x: number, y: number, z: number): [number, number, number] => [x * UNIT, y * UNIT - 1.62, z * UNIT];

  // ---------------------------------------------------------------- leggio
  /** La colonna è più bassa di mezzo metro: il piano deve stare vicino al microfono. */
  const CUT = 0.48;
  const PITCH = -0.42;
  const DESK = { x: -0.42, z: -0.16 };
  const lectern = kit.part('leggio', { at: m(DESK.x, 0, DESK.z), explode: [-0.25, 0, 0.1], anchor: [-0.5, 1.3, 0.3] });
  lectern.group.scale.setScalar(UNIT);
  lectern.addModel(shorten(piece('base'), 0.4, CUT), SLOTS);
  lectern.addModel(piece('stelo'), SLOTS, { at: [0, -CUT, 0] });
  const board = lectern.moving('board', [0, AXLE - CUT, 0]);
  board.group.rotation.x = PITCH;
  board.addModel(flattened(piece('leggio')), SLOTS, { glowing: { Opale: 1 } });
  // Il punto da cui ogni mondo fa partire la luce della lampada.
  board.moving('lamp', [0, 0.2, 0.05]);

  // ---------------------------------------------------------------- copione
  const script = kit.part('copione', { at: m(DESK.x, AXLE - CUT, DESK.z), explode: [-0.35, 0.42, 0.85], explodeRot: [0.1, 0.18, 0.05], anchor: [-0.3, 0.2, 0.12] });
  script.group.scale.setScalar(UNIT);
  const stack = script.moving('stack');
  stack.group.rotation.x = PITCH;
  const sheets3d = flattened(piece('fogli'));
  stack.addModel(sheets3d, SLOTS);
  const font = { font: '700 40px "Courier Prime"' };
  const print = (paint: (ctx: CanvasRenderingContext2D) => void): THREE.Texture => live.custom(620, 877, paint, font).texture;
  const cover = stack.moving('cover', [-(PAGE.w / 2 + 0.005), 0, 0.0012]);
  cover.surface(print(paintCover), [PAGE.w, PAGE.h], { geometry: sheetGeometry(sheets3d.get('CopioneSx')!, -1), printed: true });
  // In sala i fogli non si girano, si fanno scivolare di lato: la carta voltata si sente nel microfono.
  const LEFT = -(PAGE.w + 0.01);
  const sheets = PAGES.map((page, i) => {
    const sheet = stack.moving(`page-${i}`, [PAGE.w / 2 + 0.005, 0, 0]).asControl('pagina');
    sheet.surface(print((ctx) => paintPage(ctx, page)), [PAGE.w, PAGE.h], { geometry: sheetGeometry(sheets3d.get('CopioneDx')!, 1), printed: true });
    return sheet;
  });

  // ---------------------------------------------------------------- braccio
  const POST = { x: 0.66, y: 0.16, z: -0.3 };
  const YAW = 0.55;
  const LOW = 0.075;
  const POST_CUT = 0.11;
  const arm = kit.part('braccio', { at: m(POST.x, 0, POST.z), explode: [0.55, -0.05, -0.4], anchor: [-0.22, 1.9, 0.1] });
  // Il piede è lo stesso del leggio; del morsetto resta il palo, senza le ganasce.
  arm.addModel(shorten(piece('base'), 0.4, 0.66), SLOTS, { scale: UNIT * 1.02 });
  const rig = arm.moving('arm', [0, POST.y * UNIT, 0]);
  rig.group.rotation.y = YAW;
  rig.group.scale.setScalar(UNIT * ARM);
  const offset = new THREE.Vector2(BASE.x, LOW);
  addDetailed(rig, pivoted(shorten(keepAbove(piece('morsetto'), 0.07), 0.3, POST_CUT), offset));
  const root = new THREE.Vector2(0, BASE.y - POST_CUT - LOW);
  const lower = rig.moving('lower', [0, root.y, 0]);
  addDetailed(lower, pivoted(piece('bilanciere'), BASE));
  const upper = rig.moving('upper');
  addDetailed(upper, pivoted(piece('avambraccio'), HINGE));
  const LOWER_REST = HINGE.clone().sub(BASE).angle();
  const UPPER_REST = WRIST.clone().sub(HINGE).angle();

  const foot = new THREE.Vector3(...m(POST.x, 0, POST.z));
  /** Dal piano del braccio alla scena: dove sta il polso. Scrive in `out`. */
  const toScene = (at: THREE.Vector2, out: THREE.Vector3): THREE.Vector3 =>
    out.set(at.x * Math.cos(YAW), at.y, -at.x * Math.sin(YAW)).multiplyScalar(UNIT * ARM).setY(at.y * UNIT * ARM + POST.y * UNIT).add(foot);
  const wrist = new THREE.Vector2();
  const reachFor = (lift: number): THREE.Vector2 => wrist.set(-REACH.x + lift * 0.03, root.y + REACH.low + (REACH.high - REACH.low) * lift);
  const rest = toScene(reachFor(0), new THREE.Vector3());

  // ---------------------------------------------------------------- microfono
  const at = rest.toArray();
  /** La testata si gira verso chi legge, qualunque sia l'angolo del braccio. */
  const HEAD_YAW = -0.12;
  const head = (id: string, explode: [number, number, number], anchor: [number, number, number], explodeRot?: [number, number, number]) => {
    const part = kit.part(id, { at, explode, anchor, ...(explodeRot ? { explodeRot } : {}) });
    part.group.scale.setScalar(UNIT * HEAD);
    part.group.rotation.y = HEAD_YAW;
    return part;
  };
  const body = head('microfono', [0.35, 0.1, 0.35], [0.1, 0.15, 0.2]);
  const barrel = body.moving('barrel').asControl('registra');
  addDetailed(barrel, pivoted(piece('microfono'), WRIST));
  addDetailed(barrel, pivoted(piece('sospensione'), WRIST));
  // La spia sul corpo: si accende registrando.
  const led = barrel.moving('led', [-0.05, 0.103, 0.0285]);
  led.add(box(0.007, 0.007, 0.004, 0.0015), 'signal', { glow: 1 });
  const capsule = head('capsula', [0.4, 0.5, 0.75], [-0.2, 1.1, 0.15]);
  capsule.addModel(pivoted(piece('capsula'), WRIST), SLOTS);
  const grille = head('griglia', [0.35, 1.0, 0.1], [0.1, 0.75, 0.1]);
  const { Alluminio: wires, ...frame } = Object.fromEntries(pivoted(piece('griglia'), WRIST));
  grille.addModel(new Map(Object.entries(frame)), SLOTS);
  grille.moving('rete').onlyIn('world').addModel(new Map([['Alluminio', wires!]]), SLOTS);
  // Nella base la rete è una calotta con i rombi disegnati, dello stesso profilo.
  const dome = Array.from({ length: 9 }, (_, i): [number, number] => {
    const a = (i / 8) * (Math.PI / 2);
    return [0.0078 + 0.0195 * Math.cos(a), 0.1945 + 0.0195 * Math.sin(a)];
  });
  const shell = softLathe([[0.0273, 0.118], [0.0273, 0.145], [0.0273, 0.17], ...dome], 40).rotateY(Math.PI);
  grille
    .moving('calotta', [-0.05, 0, 0])
    .onlyIn('hub')
    .surface(live.custom(1024, 420, paintMesh).texture, [1, 1], { geometry: shell, printed: true });
  const pop = head('filtro', [-0.2, -0.75, 0.9], [0.46, 0.88, 0.1], [0, 0.3, 0]);
  // Il collo d'oca è girato di lato: davanti coprirebbe il microfono.
  const swing = pop.moving('collo');
  swing.group.rotation.y = 1.15;
  addDetailed(swing, pivoted(piece('filtro'), WRIST));
  // Il velo teso nel cerchio: nel gioco lo aggiunge il motore, non sta nel modello.
  const hoop: [number, number, number] = [-0.291 - WRIST.x, 0.86 - WRIST.y, 0.075 - PLANE];
  const VEIL = 0.0612;
  swing.moving('velo', hoop).onlyIn('hub').add(cylinder(VEIL, VEIL, 0.0012, 48, 0), 'gunmetal', { rot: FACE_FRONT });
  // Una texture e non una formula: da lontano i fili sono più fini di un pixel e le sue versioni ridotte li sfumano in un velo.
  const nylon = live.custom(128, 128, paintNylon).texture;
  nylon.wrapS = nylon.wrapT = THREE.RepeatWrapping;
  nylon.repeat.setScalar(19);
  nylon.colorSpace = THREE.NoColorSpace;
  swing.moving('velo-vero', hoop).onlyIn('world').surface(nylon, [1, 1], { geometry: new THREE.CircleGeometry(VEIL, 48) });

  // ---------------------------------------------------------------- insegna ON AIR
  const SIGN = 1.22;
  const onair = kit.part('onair', { at: m(DESK.x, 0.98, DESK.z - 0.16), explode: [-0.4, 0.66, 0.1], explodeRot: [0, 0.16, 0.05], anchor: [-0.6, 0.4, 0.12] });
  for (const x of [-0.17, 0.17]) onair.add(cylinder(0.022, 0.022, 0.9, 12), 'copper', { at: [x * UNIT, -0.42, -0.02] });
  const sign = onair.moving('sign').asControl('registra');
  sign.group.scale.setScalar(UNIT * SIGN);
  sign.addModel(piece('spia'), SLOTS, { glowing: { InOnda: 1, OpalinaSpia: 0.75 } });

  const parts = kit.finish();

  // ---------------------------------------------------------------- comportamento
  const turn = PAGES.map(() => new Spring(SPRINGS.framing));
  const lift = new Spring(SPRINGS.control);
  const tug = new Spring(SPRINGS.squash);
  let isRecording = false;
  let page = 0;
  /** I pezzi appesi al polso si muovono insieme. */
  const hanging = [body, capsule, grille, pop];
  const elbow = new THREE.Vector2();
  const moved = new THREE.Vector3();

  const applyLamp = (): void => {
    sign.setGlow(isRecording ? 1 : 0);
    led.setGlow(isRecording ? 1 : 0);
    // Registrando, la lampada del copione resta l'unica luce: si alza appena.
    board.setGlow(isRecording ? 1 : 0.75);
  };
  applyLamp();

  const showPage = (next: number): void => {
    page = next;
    turn.forEach((spring, i) => {
      spring.target = i < page ? 1 : 0;
    });
  };

  /** Come nel gioco: lo stesso tasto registra e ferma. */
  const label = (): void => emit({ type: 'control', id: 'registra', label: isRecording ? 'Stop' : 'Registra' });

  const toggle = (): void => {
    isRecording = !isRecording;
    applyLamp();
    label();
    emit({ type: 'sfx', id: interactSfx, rate: isRecording ? 1 : 0.92 });
    emit({ type: 'rim', power: isRecording ? 1.4 : 0.75 });
    if (isRecording) emit({ type: 'impact', strength: 0.5, partId: 'onair' });
    else emit({ type: 'tap', strength: 0.5 });
  };

  return {
    type: 'voxshow',
    root: kit.root,
    parts,
    controls: [
      { id: 'registra', partId: 'onair', label: 'Registra', kind: 'press' },
      { id: 'pagina', partId: 'copione', label: 'Gira pagina', kind: 'press' },
      { id: 'braccio', partId: 'braccio', label: 'Alza il braccio', kind: 'drag-y' },
    ],
    update({ dt, time, onTwos, audio, explode, reducedMotion }: ArtifactFrame) {
      const target = reachFor(lift.step(dt) * (1 - explode));
      solveElbow(root, target, elbow);
      lower.group.rotation.z = Math.atan2(elbow.y - root.y, elbow.x - root.x) - LOWER_REST;
      upper.group.position.set(elbow.x, elbow.y, 0);
      upper.group.rotation.z = Math.atan2(target.y - elbow.y, target.x - elbow.x) - UPPER_REST;
      // Il microfono segue il polso restando a piombo.
      toScene(target, moved).sub(rest);
      const pull = tug.step(dt);
      for (const part of hanging) {
        part.group.position.set(moved.x, moved.y + pull * 0.03, moved.z);
        part.group.rotation.z = pull * 0.08;
      }
      for (let i = 0; i < sheets.length; i++) {
        const { group } = sheets[i]!;
        const t = turn[i]!.step(dt);
        // Si alza appena, passa sopra gli altri e si posa: l'ultimo spostato sta in cima.
        const height = (1 - t) * (PAGES.length - i) * 0.0014 + t * (0.0026 + i * 0.0014) + Math.sin(clamp(t, 0, 1) * Math.PI) * 0.03;
        group.position.set(PAGE.w / 2 + 0.005 + t * LEFT, 0, height);
        group.rotation.z = t * (0.02 - i * 0.03);
      }
      // Mentre si registra la spia respira con la voce, a scatti. Con il movimento ridotto resta accesa e basta.
      if (!onTwos || !isRecording || reducedMotion) return;
      const voice = audio.live ? audio.mid : 0.55 + 0.45 * Math.sin(time * 5.2) * Math.sin(time * 1.7);
      led.setGlow(0.45 + Math.round(clamp(voice, 0, 1) * 4) / 7);
    },
    onControl(id, phase) {
      if (phase === 'up') return;
      if (id === 'registra') toggle();
      else if (id === 'pagina') {
        showPage((page + 1) % PAGES.length);
        emit({ type: 'sfx', id: 'paper_slide' });
        emit({ type: 'tap', strength: 0.4 });
      } else lift.target = lift.target >= 0.99 ? 0 : lift.target + 0.25;
    },
    onControlDrag(id, delta) {
      if (id === 'braccio') lift.target = clamp(lift.target + delta * 0.9, 0, 1);
    },
    onPartClick(partId) {
      emit({ type: 'sfx', id: 'part_tap' });
      if (partId === 'microfono' || partId === 'griglia' || partId === 'filtro') {
        tug.kick(7);
        emit({ type: 'impact', strength: 0.5, partId });
      } else emit({ type: 'tap', strength: 0.7 });
    },
    onLeave() {
      isRecording = false;
      lift.snap(0);
      showPage(0);
      applyLamp();
      label();
      emit({ type: 'rim', power: 0.75 });
    },
    dispose: () => kit.dispose(),
  };
}
