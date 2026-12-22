import type * as THREE from 'three/webgpu';
import { type LiveTextures, setDisplayFont } from '../liveTextures';
import { clamp, Spring, SPRINGS } from '../physics';
import { addScrew, box, chamferRect, circlePoints, cylinder, extrude, FACE_FRONT, hardLathe, type SolidGroup, torus, tube } from './kit';
import type { ArtifactFactory, ArtifactFrame } from './types';

/**
 * B-SIDES: mangianastri pirata con una faccia. Le bobine sono gli occhi, i tasti i denti
 * (uno è saltato), la tromba il cappello e l'equalizzatore è legato al fianco con una cinghia.
 */

type Point = [number, number];
type Triple = readonly [number, number, number];

/**
 * Il frontale è appena inclinato all'indietro: tutto ciò che ci sta sopra passa da `onFace`.
 * Oltre 0.04 le facce frontali entrano nel cono speculare e l'accento sbiadisce in rosa.
 */
const LEAN = 0.03;
const DECK_AT = [0, -0.2, -0.14] as const;
const CASSETTE_TILT = 0.09;
const EQ_BANDS = 8;
const EQ_SEGMENTS = 9;
const VALVES = [0, 2, 3, 5, 7] as const;
const VALVE_TRAVEL = 0.34;
const KEY_DROP = 0.3;
/** Corsa della molla di un tasto: oltre il fondo c'è un fermo rigido, non un rimbalzo dentro la mandibola. */
const KEY_STOPS = [-0.14, 1.04] as const;
/** Velocità angolari delle bobine in rad/s. */
const PLAY_SPEED = 2.2;
const BEAT_SPEED = 3.6;
const WIND_SPEED = 17;
const WIND_RATE = 1.6;
const PACK_RADIUS = 0.42;
const DIGITS = '0123456789';

const DECK_OUTLINE: Point[] = [
  [-1.48, -1.26],
  [1.4, -1.26],
  [1.54, -1.02],
  [1.6, 0.34],
  [1.36, 0.58],
  [-1.36, 0.72],
  [-1.64, 0.44],
  [-1.6, -1],
];
/** Stessa sagoma con lo scasso in alto a destra: è la culla in cui siede l'equalizzatore. */
const DOCK_OUTLINE: Point[] = [
  [-1.48, -1.26],
  [1.4, -1.26],
  [1.54, -1.02],
  [1.567, -0.385],
  [0.84, -0.33],
  [0.84, 0.607],
  [-1.36, 0.72],
  [-1.64, 0.44],
  [-1.6, -1],
];
/** Mascherina con la gola aperta in alto: la cassetta è troppo grande e sporge. */
const FACE_OUTLINE: Point[] = [
  [-1.44, -1.2],
  [1.36, -1.2],
  [1.48, -0.98],
  [1.505, -0.42],
  [0.8, -0.365],
  [0.8, 0.555],
  [0.68, 0.56],
  [0.66, -0.5],
  [0.54, -0.62],
  [-1.24, -0.62],
  [-1.36, -0.5],
  [-1.38, 0.63],
  [-1.57, 0.42],
  [-1.54, -0.96],
];
/** Profilo dei tasti in (z, y), con il perno in (0, 0). */
const KEY_PROFILE: Point[] = [
  [0, -0.14],
  [0.62, -0.14],
  [0.64, -0.08],
  [0.64, 0.29],
  [0.52, 0.4],
  [0, 0.26],
];

/** Fulmine sui fianchi della mandibola, in (z, y). */
const BOLT: Point[] = [
  [0.09, 0.22],
  [-0.17, -0.04],
  [-0.02, -0.04],
  [-0.09, -0.22],
  [0.17, 0.05],
  [0.02, 0.05],
];

const scaled = (points: readonly Point[], factor: number): Point[] => points.map(([x, y]) => [x * factor, y * factor]);

const onFace = (x: number, y: number, z: number): [number, number, number] => [
  x,
  DECK_AT[1] + y * Math.cos(LEAN) + z * Math.sin(LEAN),
  DECK_AT[2] - y * Math.sin(LEAN) + z * Math.cos(LEAN),
];

/** Ruota dentata: `root` alla base del dente, `tip` in punta. */
function cog(teeth: number, root: number, tip: number): Point[] {
  const points: Point[] = [];
  const pitch = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    for (const [at, r] of [[-0.3, root], [-0.17, tip], [0.17, tip], [0.3, root]] as const) {
      const a = (i + at) * pitch;
      points.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
  }
  return points;
}

/** Facce piatte: ogni spicchio prende una banda tonale sola e uno spigolo a china. */
function faceted(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.computeVertexNormals();
  return flat;
}

/** Molla a spirale lungo Y. */
function coil(radius: number, height: number, turns: number, wire: number): THREE.BufferGeometry {
  const steps = turns * 8;
  const points = Array.from({ length: steps + 1 }, (_, i): [number, number, number] => {
    const a = (i / 8) * Math.PI * 2;
    return [Math.cos(a) * radius, (i / steps) * height, Math.sin(a) * radius];
  });
  return tube(points, wire, steps * 2, 6);
}

/** Triangolo "play" rivolto a destra (o a sinistra con dir = -1). */
const arrow = (dir: 1 | -1, size: number): Point[] =>
  dir === 1
    ? [[-size * 0.42, -size * 0.5], [size * 0.46, 0], [-size * 0.42, size * 0.5]]
    : [[size * 0.42, size * 0.5], [-size * 0.46, 0], [size * 0.42, -size * 0.5]];

const LABEL_W = 704;
const LABEL_H = 440;

/** Etichetta della cassetta: pennarello, evidenziatore e nessun rispetto per i margini. */
function paintLabel(ctx: CanvasRenderingContext2D, live: LiveTextures): void {
  const ink = live.color('ink');
  const accent = live.color('accent');
  const secondary = live.color('secondary');
  const stroke = (color: string, width: number, ...pts: number[]): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i]!, pts[i + 1]!);
    ctx.stroke();
  };
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';
  ctx.fillStyle = live.color('chalk');
  ctx.fillRect(0, 0, LABEL_W, LABEL_H);
  // Fasce diagonali sul fondo, come una grafica anni '90 stampata storta.
  for (const [color, x, w] of [[secondary, -60, 210], [accent, 150, 70], [ink, 220, 26], [secondary, 540, 60], [ink, 600, 180]] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, LABEL_H);
    ctx.lineTo(x + w, LABEL_H);
    ctx.lineTo(x + w + 110, 150);
    ctx.lineTo(x + 110, 150);
    ctx.fill();
  }
  // Evidenziatore dietro la B.
  ctx.fillStyle = secondary;
  ctx.beginPath();
  for (const [x, y] of [[498, 18], [690, 4], [676, 124], [512, 138]] as const) ctx.lineTo(x, y);
  ctx.fill();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = ink;
  setDisplayFont(ctx, 150, 900, 125);
  const width = ctx.measureText('LATO').width;
  ctx.save();
  ctx.translate(26, 122);
  ctx.scale(440 / width, 1);
  ctx.fillText('LATO', 0, 0);
  ctx.restore();
  ctx.save();
  ctx.translate(594, 78);
  ctx.rotate(-0.12);
  ctx.textAlign = 'center';
  setDisplayFont(ctx, 190, 900, 125);
  ctx.fillText('B', 0, 64);
  ctx.restore();
  // Scarabocchi: cerchiatura, freccia, zig-zag e una stella.
  stroke(accent, 11, 486, 30, 560, 6, 688, 14, 696, 96, 640, 140, 508, 144, 484, 84, 500, 22, 590, 0);
  stroke(ink, 9, 300, 250, 330, 214, 352, 262, 380, 206, 398, 268, 424, 212);
  stroke(ink, 10, 352, 410, 352, 330);
  stroke(ink, 10, 324, 360, 352, 326, 382, 360);
  stroke(accent, 9, 16, 160, 70, 146, 40, 176, 104, 158, 62, 192);
}

export const createTapeSynth: ArtifactFactory = ({ kit, live, interactSfx, emit }) => {
  // ---------------------------------------------------------------- bobine
  const CASSETTE = [-0.36, 0.21] as const;
  const reels = kit.part('reels', { at: onFace(CASSETTE[0], CASSETTE[1], 0.43), explode: [0.68, -0.14, 1.2], anchor: [-0.47, -0.1, 0.1] });
  const reelRig = reels.moving('reel-rig');
  reelRig.group.rotation.set(-LEAN, 0, CASSETTE_TILT);
  const packs = [-1, 1].map((side) => {
    const pack = reelRig.moving(`pack-${side}`, [side * 0.47, -0.11, 0.03]);
    pack.add(cylinder(PACK_RADIUS, PACK_RADIUS, 0.07, 36, 0.014), 'body', { rot: FACE_FRONT });
    for (const r of [0.37, 0.405]) pack.add(torus(r, 0.008, Math.PI * 2, 36), 'gunmetal', { at: [0, 0, 0.034] });
    return pack.group;
  });
  const spools = [-1, 1].map((side) => {
    const spool = reelRig.moving(`spool-${side}`, [side * 0.47, -0.11, 0.12]);
    const hole = cog(6, 0.1, 0.062);
    const windows = [0, 1, 2].map((i) => circlePoints(0.043, 12, Math.cos(i * 2.094) * 0.172, Math.sin(i * 2.094) * 0.172));
    spool.add(extrude(cog(11, 0.245, 0.3), 0.1, 0.014, [hole, ...windows]), 'chalk');
    spool.add(cylinder(0.052, 0.052, 0.2, 12, 0.012), 'steel', { rot: FACE_FRONT });
    spool.add(cylinder(0.235, 0.235, 0.03, 28, 0), 'rubber', { at: [0, 0, -0.05], rot: FACE_FRONT });
    // Tacca colorata: senza un riferimento la rotazione non si legge.
    spool.add(box(0.075, 0.1, 0.03, 0), 'signal', { at: [0, 0.225, 0.048] });
    return spool.group;
  });

  // ---------------------------------------------------------------- cassetta
  const cassette = kit.part('cassette', { at: onFace(CASSETTE[0], CASSETTE[1], 0.29), explode: [0.24, 0.98, 0.25], explodeRot: [0, 0.1, 0.06], anchor: [0.8, 0.44, 0.14] });
  const shell = cassette.moving('shell');
  shell.group.rotation.set(-LEAN, 0, CASSETTE_TILT);
  shell.add(extrude(chamferRect(1.84, 1.24, 0.1), 0.26, 0.035), 'accent');
  shell.add(extrude([[-0.74, -0.15], [0.74, -0.15], [0.64, 0.13], [-0.64, 0.13]], 0.36, 0.025), 'accent', { at: [0, -0.49, 0] });
  for (const x of [-0.42, 0.42]) shell.add(cylinder(0.055, 0.055, 0.03, 14, 0), 'rubber', { at: [x, -0.5, 0.175], rot: FACE_FRONT });
  for (const x of [-0.14, 0.14]) shell.add(box(0.1, 0.1, 0.03, 0), 'rubber', { at: [x, -0.5, 0.175] });
  shell.surface(live.custom(LABEL_W, LABEL_H, paintLabel).texture, [1.68, 1.05], { at: [0, 0.09, 0.134], printed: true });
  for (const side of [-1, 1]) {
    addScrew(shell, [side * 0.86, -0.56, 0.135], 0.035);
    // Zigrinatura per le dita sui fianchi e fori antiregistrazione, a filo del bordo.
    for (let i = 0; i < 5; i++) shell.add(box(0.03, 0.035, 0.2, 0), 'rubber', { at: [side * 0.952, -0.2 + i * 0.09, 0] });
    shell.add(box(0.2, 0.05, 0.13, 0), 'rubber', { at: [side * 0.68, 0.632, 0] });
  }
  // Fori dei mozzi: compaiono solo quando le bobine si staccano.
  for (const x of [-0.47, 0.47]) {
    shell.add(cylinder(0.29, 0.29, 0.03, 28, 0), 'rubber', { at: [x, -0.11, 0.134], rot: FACE_FRONT });
    shell.add(torus(0.29, 0.02, Math.PI * 2, 32), 'accent', { at: [x, -0.11, 0.145] });
    shell.add(extrude(cog(6, 0.13, 0.19), 0.03, 0), 'steel', { at: [x, -0.11, 0.142] });
  }
  // La linguetta di destra è stata forzata: resta piegata in su, attaccata per il bordo.
  shell.add(box(0.19, 0.13, 0.028, 0.008), 'accent', { at: [0.68, 0.705, -0.085], rot: [-0.42, 0, 0] });

  // ---------------------------------------------------------------- equalizzatore
  const eq = kit.part('eq', { at: onFace(1.18, 0.36, 0.2), explode: [0.77, 0.13, 0.45], explodeRot: [0, -0.1, -0.05], anchor: [0.36, 0.64, 0.36] });
  const rack = eq.moving('rack');
  rack.group.rotation.set(-LEAN, 0, -0.075);
  rack.add(extrude(chamferRect(0.86, 1.34, 0.09), 0.62, 0.035), 'body');
  rack.add(extrude(chamferRect(0.94, 0.15, 0.04), 0.7, 0.025), 'accent', { at: [0, 0.68, 0] });
  rack.add(box(0.82, 0.68, 0.06, 0.02), 'rubber', { at: [0, 0.24, 0.315] });
  const meter = live.bars(EQ_BANDS, EQ_SEGMENTS, { aspect: 0.74 / 0.6, hot: 'secondary' });
  rack.surface(meter.texture, [0.74, 0.6], { at: [0, 0.24, 0.352], boost: 1.1 });
  // Contagiri del nastro: corre avanti con FF e all'indietro con REW.
  let count = 137;
  const paintCounter = (ctx: CanvasRenderingContext2D, theme: LiveTextures): void => {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    setDisplayFont(ctx, 62, 900, 100);
    for (let i = 0; i < 3; i++) {
      const digit = Math.floor(count / (i === 0 ? 100 : i === 1 ? 10 : 1)) % 10;
      ctx.fillStyle = theme.color(i === 2 ? 'accent' : 'ink');
      ctx.fillRect(i * 64, 0, 64, 72);
      ctx.fillStyle = theme.color('chalk');
      ctx.fillText(DIGITS[digit]!, i * 64 + 32, 58);
    }
    ctx.fillStyle = theme.color('chalk');
    ctx.fillRect(62, 0, 4, 72);
    ctx.fillRect(126, 0, 4, 72);
  };
  const counter = live.custom(192, 72, paintCounter);
  rack.add(extrude(chamferRect(0.7, 0.29, 0.05), 0.06, 0.012), 'chalk', { at: [0, -0.27, 0.32] });
  rack.surface(counter.texture, [0.56, 0.21], { at: [0, -0.27, 0.355], printed: true });
  // Cinghia da bagagli: prosegue sul fianco e sul retro del corpo, dove è avvitata.
  rack.add(box(0.98, 0.13, 0.74, 0.02), 'secondary', { at: [0, -0.53, 0], rot: [0, 0, 0.09] });
  rack.add(extrude(chamferRect(0.24, 0.23, 0.04), 0.05, 0.01, [chamferRect(0.13, 0.1, 0.01)]), 'steel', { at: [-0.18, -0.545, 0.385], rot: [0, 0, 0.09] });
  for (let i = 0; i < 5; i++) rack.add(box(0.03, 0.045, 0.34, 0), 'rubber', { at: [0.462, 0.42 - i * 0.1, 0] });
  // Connettore posteriore: entra nella culla del corpo.
  rack.add(extrude(chamferRect(0.5, 0.5, 0.06), 0.05, 0.01), 'rubber', { at: [0, -0.24, -0.315] });
  for (let i = 0; i < 4; i++) rack.add(box(0.05, 0.36, 0.03, 0), 'copper', { at: [-0.165 + i * 0.11, -0.24, -0.345] });
  const valves = VALVES.map((_, i) => {
    const x = -0.34 + i * 0.17;
    rack.add(cylinder(0.065, 0.065, 0.06, 14, 0.01), 'gunmetal', { at: [x, 0.77, 0.08] });
    const valve = rack.moving(`valve-${i}`, [x, 0.8, 0.08]);
    valve.add(cylinder(0.03, 0.03, 0.44, 8, 0), 'steel', { at: [0, -0.17, 0] });
    valve.add(cylinder(0.078, 0.078, 0.1, 16, 0.02), i % 2 ? 'chalk' : 'secondary', { at: [0, 0.08, 0] });
    return valve.group;
  });
  // Cavo penzolante con lo spinotto che non è collegato a niente.
  const cable = rack.moving('cable', [0.4, -0.42, 0.2]);
  cable.add(cylinder(0.07, 0.07, 0.1, 14, 0.015), 'steel', { at: [0.06, 0, 0], rot: [0, 0, Math.PI / 2] });
  cable.add(tube([[0.08, 0, 0], [0.14, -0.05, 0.05], [0.15, -0.26, 0.12], [0.06, -0.48, 0.2], [-0.05, -0.6, 0.22], [0.02, -0.72, 0.22]], 0.036, 32, 8), 'accent');
  cable.add(cylinder(0.05, 0.075, 0.2, 14, 0.015), 'rubber', { at: [0.05, -0.8, 0.22], rot: [0, 0, 0.3] });
  cable.add(cylinder(0.03, 0.03, 0.14, 10, 0.01), 'copper', { at: [0.095, -0.94, 0.22], rot: [0, 0, 0.3] });

  // ---------------------------------------------------------------- tasti
  const keys = kit.part('keys', { at: [-0.36, -1.18, 0.46], explode: [0.26, -0.32, 0.75], anchor: [-0.78, 0.15, 0.3] });
  const alongX: Triple = [0, -Math.PI / 2, 0];
  const jaw = keys.moving('jaw');
  jaw.add(extrude([[-0.42, -0.36], [0.38, -0.36], [0.44, -0.3], [0.4, -0.18], [-0.42, -0.18]], 2.2, 0.02), 'body', { rot: alongX });
  jaw.add(extrude([[0.35, -0.34], [0.44, -0.34], [0.48, -0.29], [0.445, -0.06], [0.35, -0.06]], 2.2, 0.018), 'accent', { rot: alongX });
  for (const side of [-1, 1]) {
    jaw.add(extrude([[-0.42, -0.38], [0.4, -0.38], [0.49, -0.28], [0.42, 0.08], [0.1, 0.3], [-0.42, 0.3]], 0.11, 0.025), 'body', { at: [side * 1.13, 0, 0], rot: alongX });
    jaw.add(cylinder(0.07, 0.07, 0.03, 16, 0.008), 'steel', { at: [side * 1.19, 0.17, -0.1], rot: [0, 0, Math.PI / 2] });
    jaw.add(extrude(BOLT, 0.04, 0.008), 'secondary', { at: [side * 1.19, -0.11, 0.16], rot: alongX });
  }
  // Etichette da etichettatrice: anche la parola è un bersaglio, non solo il tasto.
  for (const [id, text, x, width, tilt, bg] of [
    ['rew', 'REW', -0.78, 0.46, 0.025, 'ink'],
    ['play', 'PLAY', -0.16, 0.56, -0.02, 'secondary'],
    ['ff', 'FF', 0.46, 0.34, 0.03, 'ink'],
  ] as const) {
    const tag = jaw.moving(`tag-${id}`, [x, -0.175, 0.487]).asControl(id);
    tag.group.rotation.set(-0.151, 0, tilt);
    tag.surface(live.label(text, { bg, fg: bg === 'ink' ? 'chalk' : 'ink', aspect: width / 0.17, stretch: 125, weight: 900, fill: 0.7 }), [width, 0.17], { printed: true });
  }
  // Sotto il dente mancante nessuna etichetta: solo una croce.
  for (const [tilt, z] of [[-0.8, 0.474], [0.8, 0.484]] as const) jaw.add(box(0.19, 0.045, 0.03, 0), 'rubber', { at: [0.91, -0.175, z], rot: [-0.151, 0, tilt] });

  const makeKey = (id: string, x: number, width: number, slot: 'chalk' | 'secondary', tall = 1): SolidGroup => {
    const key = jaw.moving(`key-${id}`, [x, 0, -0.33]).asControl(id);
    key.add(extrude(KEY_PROFILE.map(([z, y]) => [z, y > 0 ? y * tall : y]), width - 0.05, 0.03), slot, { rot: alongX });
    // Incavo per il dito sullo smusso anteriore, l'unica faccia alta che si vede dalla camera.
    const slope = Math.atan2(0.11 * tall, 0.12);
    key.add(box(width * 0.62, 0.02, 0.045, 0), 'rubber', { at: [0, 0.345 * tall + Math.cos(slope) * 0.03, 0.58 + Math.sin(slope) * 0.03], rot: [slope, 0, 0] });
    return key;
  };
  const rew = makeKey('rew', -0.78, 0.55, 'chalk');
  const play = makeKey('play', -0.16, 0.65, 'secondary', 1.28);
  const ff = makeKey('ff', 0.46, 0.55, 'chalk');
  for (const [key, dir] of [[rew, -1], [ff, 1]] as const) {
    for (const x of [-0.1, 0.1]) key.add(extrude(arrow(dir, 0.2), 0.05, 0.008), 'rubber', { at: [x, 0.15, 0.685] });
  }
  play.add(extrude(arrow(1, 0.24), 0.05, 0.008), 'rubber', { at: [0.01, 0.235, 0.685] });
  // Il dente mancante: resta la molla, con un moncone di REC appeso.
  jaw.add(box(0.26, 0.05, 0.6, 0), 'gunmetal', { at: [0.91, -0.15, 0] });
  jaw.add(coil(0.075, 0.28, 4, 0.018), 'steel', { at: [0.91, -0.12, 0.2] });
  const stub = jaw.moving('stub', [0.91, 0.2, 0.2]);
  stub.group.rotation.set(0.2, 0.2, -0.32);
  stub.add(extrude([[-0.11, -0.06], [0.11, -0.06], [0.11, 0.03], [0.04, 0.08], [0, 0.03], [-0.06, 0.1], [-0.11, 0.05]], 0.24, 0.012), 'signal', { glow: 0.6 });

  // ---------------------------------------------------------------- tromba
  const horn = kit.part('horn', { at: [-0.98, 0.54, -0.36], explode: [-1.08, 0.08, 0], explodeRot: [0, 0.1, 0.14], anchor: [0, 0.48, 0.3] });
  horn.add(cylinder(0.17, 0.21, 0.14, 18, 0.025), 'gunmetal');
  const bell = horn.moving('bell', [0, 0.04, 0]);
  bell.add(tube([[0, -0.04, 0], [0.02, 0.14, -0.06], [0, 0.31, -0.08], [0, 0.41, 0.02]], 0.085, 20, 12), 'steel');
  bell.add(torus(0.1, 0.035, Math.PI * 2, 20), 'accent', { at: [0.01, 0.12, -0.05], rot: FACE_FRONT });
  const flare = bell.moving('flare', [0, 0.42, 0.04]);
  flare.group.rotation.set(-0.16, 0.12, 0.12);
  const curve: Point[] = [[0.11, -0.12], [0.14, 0.04], [0.22, 0.18], [0.36, 0.3], [0.5, 0.36]];
  flare.add(faceted(hardLathe(curve, 10)), 'body', { rot: FACE_FRONT });
  flare.add(faceted(hardLathe([[0.5, 0.37], ...[...curve].reverse().map(([r, y]): Point => [r - 0.025, y + 0.012])], 10)), 'secondary', { rot: FACE_FRONT });
  flare.add(faceted(hardLathe([[0.475, 0.34], [0.54, 0.34], [0.54, 0.41], [0.475, 0.41], [0.475, 0.34]], 10)), 'chalk', { rot: FACE_FRONT });
  // Tappo sulla gola: da dietro non si deve vedere attraverso.
  flare.add(cylinder(0.13, 0.13, 0.09, 16, 0.015), 'gunmetal', { at: [0, 0, -0.1], rot: FACE_FRONT });
  const cone = flare.moving('cone', [0, 0, 0.12]);
  cone.add(cylinder(0.05, 0.13, 0.16, 14, 0.03), 'accent', { rot: FACE_FRONT });

  // ---------------------------------------------------------------- corpo
  const deck = kit.part('deck', { at: DECK_AT, explode: [0.1, -0.14, -0.55], anchor: [1.1, -0.95, 0.4] });
  const hull = deck.moving('hull');
  hull.group.rotation.x = -LEAN;
  hull.add(extrude(scaled(DECK_OUTLINE, 0.955), 0.5, 0.05), 'body', { at: [0, 0, -0.35] });
  hull.add(extrude(scaled(DOCK_OUTLINE, 0.955), 0.26, 0.02), 'body', { at: [0, 0, 0] });
  hull.add(extrude(DOCK_OUTLINE, 0.13, 0.03), 'accent', { at: [0, 0, 0.02] });
  hull.add(extrude(DECK_OUTLINE, 0.09, 0.03), 'accent', { at: [0, 0, -0.42] });
  hull.add(extrude(FACE_OUTLINE, 0.2, 0.035), 'chalk', { at: [0, 0, 0.2] });
  hull.add(extrude([[-1.36, -0.6], [0.66, -0.6], [0.66, 0.56], [-1.36, 0.64]], 0.04, 0), 'rubber', { at: [0, 0, 0.125] });
  // Meccanica sotto la cassetta: testina, capstan e rullino.
  hull.add(box(0.36, 0.16, 0.16, 0.02), 'copper', { at: [-0.36, -0.52, 0.2] });
  hull.add(box(0.1, 0.17, 0.17, 0), 'steel', { at: [-0.36, -0.52, 0.205] });
  for (const x of [-0.78, 0.06]) hull.add(cylinder(0.085, 0.085, 0.18, 16, 0.015), 'gunmetal', { at: [x, -0.52, 0.2], rot: FACE_FRONT });
  // Perni e contatti: si vedono solo a pezzi separati.
  for (const side of [-1, 1]) {
    const at = (z: number): Triple => [-0.36 + side * 0.468, 0.1 + side * 0.042, z];
    hull.add(cylinder(0.24, 0.24, 0.04, 24, 0.01), 'gunmetal', { at: at(0.155), rot: FACE_FRONT });
    hull.add(torus(0.18, 0.018, Math.PI * 2, 24), 'accent', { at: at(0.175) });
    hull.add(extrude(cog(3, 0.045, 0.085), 0.2, 0.01), 'chalk', { at: at(0.24) });
  }
  hull.add(extrude(chamferRect(1.76, 0.3, 0.07), 0.04, 0.01), 'rubber', { at: [-0.36, -0.92, 0.3] });
  for (const [x, w] of [[-0.78, 0.3], [-0.16, 0.38], [0.36, 0.3]] as const) hull.add(box(w, 0.13, 0.05, 0), 'copper', { at: [x, -0.92, 0.315] });
  // Culla dell'equalizzatore: presa a pettine, due guide e cuscinetti d'appoggio.
  hull.add(extrude(chamferRect(0.62, 0.72, 0.08), 0.05, 0.012), 'gunmetal', { at: [1.2, 0.12, -0.09] });
  hull.add(extrude(chamferRect(0.46, 0.52, 0.05), 0.05, 0.01), 'rubber', { at: [1.2, 0.12, -0.07] });
  for (let i = 0; i < 4; i++) hull.add(box(0.05, 0.36, 0.04, 0), 'copper', { at: [1.035 + i * 0.11, 0.12, -0.045] });
  for (const y of [-0.2, 0.42]) hull.add(cylinder(0.035, 0.035, 0.2, 12, 0.012), 'steel', { at: [1.2, y, -0.01], rot: FACE_FRONT });
  for (const x of [1, 1.4]) hull.add(box(0.2, 0.04, 0.2, 0.01), 'rubber', { at: [x, -0.315 - (x - 1) * 0.075, 0.1], rot: [0, 0, -0.075] });
  // Ganci ai lati della gola.
  for (const [x, dir] of [[-1.42, 1], [0.72, -1]] as const) {
    hull.add(extrude([[0, -0.09], [dir * 0.12, -0.04], [dir * 0.12, 0.04], [0, 0.09]].map(([px, py]): Point => [px!, py!]), 0.09, 0.014), 'steel', { at: [x, -0.32, 0.36] });
  }
  // Manopola del volume, bloccata oltre il massimo.
  hull.add(cylinder(0.235, 0.235, 0.04, 28, 0.01), 'rubber', { at: [1.09, -0.955, 0.31], rot: FACE_FRONT });
  hull.add(extrude(cog(12, 0.172, 0.192), 0.17, 0.02), 'accent', { at: [1.09, -0.955, 0.41] });
  hull.add(box(0.05, 0.16, 0.05, 0), 'chalk', { at: [1.14, -0.913, 0.485], rot: [0, 0, -0.9] });
  hull.surface(live.label('NON TOCCARE', { bg: 'secondary', fg: 'ink', aspect: 2.5, stretch: 75, weight: 900, hazard: true, fill: 0.66 }), [0.68, 0.272], { at: [1.07, -0.6, 0.312], rot: [0, 0, 0.1], printed: true });
  // Spia di marcia: spenta resta solo la calotta scura sotto.
  hull.add(cylinder(0.055, 0.08, 0.05, 16, 0.01), 'rubber', { at: [-1.47, 0.32, 0.31], rot: FACE_FRONT });
  const lamp = hull.moving('lamp', [-1.47, 0.32, 0.325]);
  lamp.add(cylinder(0.06, 0.07, 0.07, 16, 0.02), 'signal', { rot: FACE_FRONT, glow: 1 });
  for (let i = 0; i < 5; i++) hull.add(box(0.1, 0.035, 0.03, 0), 'rubber', { at: [-1.465, 0.16 - i * 0.08, 0.3] });
  for (const [x, y] of [[-1.44, -0.9], [1.4, -1.08], [0.76, -1.08]] as const) addScrew(hull, [x, y, 0.31], 0.042);
  // Fianchi e retro: prese d'aria, spinotti e un sigillo di garanzia già violato.
  for (const side of [-1, 1]) {
    const x = side < 0 ? -1.575 : 1.545;
    for (let i = 0; i < 3; i++) hull.add(box(0.05, 0.3, 0.045, 0), 'rubber', { at: [x, side < 0 ? -0.62 : 0.14, -0.16 - i * 0.075] });
  }
  hull.surface(live.label('B', { bg: 'secondary', fg: 'ink', aspect: 0.62, weight: 900, border: true, fill: 0.5 }), [0.3, 0.484], { at: [-1.614, 0, -0.2], rot: [-0.12, -Math.PI / 2, 0], printed: true });
  hull.add(extrude(chamferRect(2.3, 1.2, 0.14), 0.06, 0.015), 'chalk', { at: [0, -0.2, -0.61] });
  for (let i = 0; i < 7; i++) hull.add(box(0.9, 0.05, 0.04, 0), 'rubber', { at: [-0.5, 0.18 - i * 0.12, -0.64] });
  hull.surface(live.label('GARANZIA SCADUTA', { bg: 'secondary', fg: 'ink', aspect: 2.4, stretch: 75, weight: 900, hazard: true }), [0.86, 0.36], { at: [0.55, 0.13, -0.648], rot: [0, Math.PI, 0.08], printed: true });
  // Ritorno della cinghia attorno al corpo, fermato da una piastra.
  hull.add(box(0.1, 0.13, 0.5, 0.02), 'secondary', { at: [1.57, -0.17, -0.42] });
  hull.add(box(1.02, 0.13, 0.05, 0.015), 'secondary', { at: [1.11, -0.17, -0.655] });
  hull.add(box(0.15, 0.19, 0.07, 0.015), 'steel', { at: [0.58, -0.18, -0.66] });
  // Prese RCA scompagnate e viti del pannello.
  for (const [x, slot] of [[0.86, 'signal'], [0.58, 'chalk'], [0.3, 'accent']] as const) {
    hull.add(cylinder(0.1, 0.1, 0.05, 18, 0.01), slot, { at: [x, -0.52, -0.655], rot: FACE_FRONT });
    hull.add(cylinder(0.055, 0.055, 0.12, 14, 0.01), 'steel', { at: [x, -0.52, -0.68], rot: FACE_FRONT });
    hull.add(cylinder(0.026, 0.026, 0.13, 10, 0), 'rubber', { at: [x, -0.52, -0.682], rot: FACE_FRONT });
  }
  for (const [x, y] of [[-1.04, 0.24], [-1.04, -0.64], [1.04, -0.66]] as const) hull.add(cylinder(0.04, 0.04, 0.03, 12, 0.006), 'steel', { at: [x, y, -0.645], rot: FACE_FRONT });
  // Antenna rubata a una gruccia, raddrizzata male e fissata col nastro.
  const antenna = hull.moving('antenna', [0.36, 0.64, -0.3]);
  antenna.add(cylinder(0.08, 0.1, 0.1, 14, 0.02), 'gunmetal');
  antenna.add(tube([[0, 0, 0], [-0.03, 0.4, 0]], 0.03, 2, 8), 'steel');
  antenna.add(tube([[-0.03, 0.39, 0], [0.16, 0.6, 0]], 0.026, 2, 8), 'steel');
  antenna.add(tube([[0.16, 0.6, 0], [0.04, 0.88, 0]], 0.022, 2, 8), 'steel');
  // Snodo sul gomito: senza, tra i due tubi resta una crepa.
  antenna.add(cylinder(0.042, 0.042, 0.07, 12, 0.01), 'gunmetal', { at: [0.16, 0.6, 0], rot: FACE_FRONT });
  antenna.add(box(0.12, 0.12, 0.1, 0.015), 'secondary', { at: [-0.03, 0.38, 0], rot: [0, 0, -0.35] });
  antenna.add(cylinder(0.06, 0.06, 0.12, 12, 0.03), 'signal', { at: [0.03, 0.92, 0] });
  // Zoppica: a sinistra un piedino, a destra due custodie impilate.
  deck.add(box(0.5, 0.14, 0.6, 0.02), 'rubber', { at: [-1.1, -1.32, -0.05] });
  deck.add(box(0.7, 0.07, 0.66, 0.01), 'secondary', { at: [1.02, -1.35, 0], rot: [0, 0.12, 0] });
  deck.add(box(0.66, 0.07, 0.62, 0.01), 'chalk', { at: [1, -1.28, 0], rot: [0, -0.1, 0] });

  const parts = kit.finish();

  // ---------------------------------------------------------------- comportamento
  const keySprings = { rew: new Spring(SPRINGS.control), play: new Spring(SPRINGS.control, 0.5), ff: new Spring(SPRINGS.control) };
  const spin = new Spring(SPRINGS.eject, PLAY_SPEED);
  const swing = new Spring({ stiffness: 60, damping: 3.2 });
  const jolt = new Spring({ stiffness: 420, damping: 14 });
  const levels = new Float32Array(EQ_BANDS);
  const peaks = new Float32Array(EQ_BANDS);
  let playing = true;
  spools[1]!.rotation.z = 2.2;
  /** -1 riavvolge, 1 avanza, 0 marcia normale. */
  let winding: -1 | 0 | 1 = 0;
  let beat = 0;
  let turns = 0;
  /** Quanto nastro è passato sulla bobina destra, 0-1. */
  let wound = 0.3;

  const latchPlay = (): void => {
    keySprings.play.target = playing ? 0.5 : 0;
    lamp.group.visible = playing;
  };
  latchPlay();

  const togglePlay = (): void => {
    playing = !playing;
    latchPlay();
    keySprings.play.kick(playing ? 14 : -8);
    swing.kick(playing ? 1.6 : -1.6);
    emit({ type: 'sfx', id: interactSfx, rate: playing ? 1.06 : 0.9 });
    emit({ type: 'track', playing });
    emit({ type: 'tap', strength: 0.7 });
  };

  const keyAngle = (key: Spring, dt: number): number => clamp(key.step(dt), KEY_STOPS[0], KEY_STOPS[1]) * KEY_DROP;

  const startWind = (id: 'rew' | 'ff'): void => {
    const dir = id === 'rew' ? -1 : 1;
    if (winding === dir) return;
    // Un solo tasto alla volta: premere l'altro fa scattare in su il primo.
    if (winding !== 0) keySprings[id === 'rew' ? 'ff' : 'rew'].target = 0;
    winding = dir;
    keySprings[id].target = 1;
    // Un colpo oltre al bersaglio: da tastiera "giù" e "su" possono arrivare nello stesso frame.
    keySprings[id].kick(24);
    spin.kick(dir * 130);
    swing.kick(dir * 2.4);
    emit({ type: 'sfx', id: interactSfx });
    emit({ type: 'music-rate', rate: WIND_RATE });
    emit({ type: 'tap', strength: 0.6 });
  };

  const stopWind = (id: 'rew' | 'ff'): void => {
    if (winding !== (id === 'rew' ? -1 : 1)) return;
    winding = 0;
    keySprings[id].target = 0;
    emit({ type: 'sfx', id: interactSfx, rate: 0.82 });
    emit({ type: 'music-rate', rate: 1 });
  };

  return {
    type: 'tape-synth',
    root: kit.root,
    parts,
    controls: [
      { id: 'rew', partId: 'keys', label: 'REW', kind: 'hold' },
      { id: 'play', partId: 'keys', label: 'PLAY', kind: 'press' },
      { id: 'ff', partId: 'keys', label: 'FF', kind: 'hold' },
    ],
    update({ dt, time, tick12, onTwos, audio, reducedMotion }: ArtifactFrame) {
      rew.group.rotation.x = keyAngle(keySprings.rew, dt);
      play.group.rotation.x = keyAngle(keySprings.play, dt);
      ff.group.rotation.x = keyAngle(keySprings.ff, dt);

      spin.target = winding !== 0 ? winding * WIND_SPEED : playing ? PLAY_SPEED + beat * BEAT_SPEED : 0;
      const step = spin.step(dt) * dt;
      wound = clamp(wound + step * 0.004, 0, 1);
      turns += step;
      for (let i = 0; i < 2; i++) {
        const radius = 0.32 + 0.1 * (i === 0 ? 1 - wound : wound);
        const size = radius / PACK_RADIUS;
        packs[i]!.scale.set(size, size, 1);
        // Meno nastro sulla bobina, più giri a parità di velocità.
        spools[i]!.rotation.z += (step * 0.37) / radius;
      }
      const bounce = jolt.step(dt);
      shell.group.position.z = reelRig.group.position.z = Math.max(0, bounce) * 0.1;
      flare.group.rotation.z = 0.12 + bounce * 0.12;
      cable.group.rotation.z = swing.step(dt) * 0.5;
      antenna.group.rotation.z = swing.value * -0.4;

      if (!onTwos) return;
      beat = audio.live ? Math.floor(audio.bass * 4) / 4 : 0;
      // In riavvolgimento la cassetta trema nella sede, a scatti.
      const shake = winding !== 0 && !reducedMotion ? (tick12 % 2 ? 1 : -1) * 0.014 : 0;
      shell.group.position.y = reelRig.group.position.y = shake;
      shell.group.position.x = reelRig.group.position.x = tick12 % 3 === 0 ? -shake : 0;
      stub.group.rotation.z = -0.32 + (tick12 % 24 < 2 ? 0.16 : 0) + shake * 8;
      // La mandibola morde a tempo.
      jaw.group.position.y = reducedMotion ? 0 : beat * 0.05;
      if (beat >= 0.75 && !reducedMotion) swing.kick(tick12 % 2 ? 0.5 : -0.5);

      const mood = playing ? 0.42 : 0.12;
      const pulse = audio.live ? beat : Math.round((0.5 + 0.5 * Math.sin(time * 3.4)) * 2) * 0.25 * mood;
      const grow = 1 + (reducedMotion ? 0 : pulse * 0.4);
      cone.group.scale.set(grow, grow, 1 + pulse * 0.9);

      for (let i = 0; i < EQ_BANDS; i++) {
        const raw = Math.max(audio.spectrum[i * 2] ?? 0, audio.spectrum[i * 2 + 1] ?? 0);
        const idle = mood * (1 + 0.62 * Math.sin(time * (1.7 + (i % 3) * 0.8) + i * 1.9));
        const want = clamp(audio.live ? raw * 1.1 : idle + (winding !== 0 ? 0.25 : 0), 0, 1);
        const level = Math.max(want, levels[i]! - 0.16);
        levels[i] = level;
        peaks[i] = Math.max(level, peaks[i]! - 0.045);
      }
      meter.draw(levels, peaks);
      for (let i = 0; i < VALVES.length; i++) {
        valves[i]!.position.y = 0.8 + (Math.round(levels[VALVES[i]!]! * 5) / 5) * VALVE_TRAVEL;
      }

      const next = (((137 + Math.floor(turns * 0.7)) % 1000) + 1000) % 1000;
      if (next !== count) {
        count = next;
        paintCounter(counter.ctx, live);
        counter.commit();
      }
    },
    onControl(id, phase) {
      if (id === 'play') {
        if (phase === 'down') togglePlay();
      } else if (id === 'rew' || id === 'ff') {
        if (phase === 'down') startWind(id);
        else stopWind(id);
      }
    },
    onPartClick(partId) {
      if (partId === 'cassette' || partId === 'reels') {
        emit({ type: 'sfx', id: interactSfx, rate: 0.88 });
        emit({ type: 'impact', strength: 0.7, partId: 'cassette' });
        emit({ type: 'spin', yaw: partId === 'reels' ? -7 : 7 });
        jolt.kick(26);
        spin.kick(partId === 'reels' ? -260 : 260);
      } else {
        emit({ type: 'sfx', id: 'part_tap' });
        emit({ type: 'tap', strength: 0.7 });
        if (partId === 'horn') jolt.kick(30);
        if (partId === 'eq') levels.fill(1);
      }
      swing.kick(2.2);
    },
    onTrackChange(next) {
      if (next === playing) return;
      playing = next;
      latchPlay();
    },
    onLeave() {
      // Nessun evento 'track' o 'music-rate': a ogni cambio scena il motore audio riparte già da zero.
      playing = true;
      winding = 0;
      keySprings.rew.snap(0);
      keySprings.ff.snap(0);
      keySprings.play.snap(0.5);
      spin.snap(PLAY_SPEED);
      swing.snap(0);
      jolt.snap(0);
      latchPlay();
    },
    dispose: () => kit.dispose(),
  };
};
