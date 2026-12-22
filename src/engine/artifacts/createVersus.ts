import * as THREE from 'three/webgpu';
import { fractureOf, RARITIES, seamRibbon, type Side, SIDES, SLAB, type VersusState } from '../../worlds/versus/lastra';
import type { LiveCanvas, LiveTextures } from '../liveTextures';
import { clamp, Spring, SPRINGS } from '../physics';
import { box, circlePoints, cylinder, extrude, FACE_FRONT, type SolidGroup, torus } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * VERSUS // ARCHIVE: la consolle del Caveau 07 ridotta all'osso. Quadrante con ghiera e diaframma,
 * sette sedi per lato, la targa, e due lastre faccia a faccia che si scontrano davvero.
 * Le misure di diaframma e lastre sono quelle del gioco (`Iris.ts`, `layout.ts`).
 */

const other = (side: Side): Side => (side === 'rossa' ? 'blu' : 'rossa');
const COLOR = { rossa: 'accent', blu: 'secondary' } as const;
/** Le effigi di partenza: gufo contro volpe. */
const FIRST = { rossa: 0, blu: 1 } as const;
const SIGN = { rossa: -1, blu: 1 } as const;

/** Chi vince i sette duelli della partita dimostrativa: finisce 4 a 3. */
const WINNERS: readonly Side[] = ['rossa', 'blu', 'blu', 'rossa', 'blu', 'rossa', 'rossa'];

/** I segni delle sette categorie, dal set di icone del gioco (griglia 24 x 24): tratti, pieni, cerchi. */
const GLYPHS: readonly { strokes?: string; fill?: string; circles?: readonly (readonly [number, number, number])[]; dots?: readonly (readonly [number, number, number])[] }[] = [
  {
    strokes:
      'M7.5 11V8a1.6 1.6 0 0 1 3.2 0v3M10.7 10.6V6.9a1.6 1.6 0 0 1 3.2 0v3.9M13.9 10.8V7.6a1.6 1.6 0 0 1 3.2 0v3.6M17.1 10.4a1.6 1.6 0 0 1 3.2 0v3.1c0 4-2.9 7-6.8 7h-2.3c-3.3 0-5.8-2.6-5.8-5.8v-2.3c0-1 .8-1.9 1.9-1.9h2.4a1.9 1.9 0 0 1 0 3.8H8.8',
  },
  { fill: 'M13.6 2.2 4.4 13.6h6.1l-1.2 8.2 9.3-11.6h-6.2l1.2-8Z' },
  { strokes: 'M2.2 12s3.6-6.6 9.8-6.6S21.8 12 21.8 12s-3.6 6.6-9.8 6.6S2.2 12 2.2 12Z', circles: [[12, 12, 3.2]], dots: [[12, 12, 1.1]] },
  { strokes: 'M12 2.6 19.6 5.4V11c0 5-3.3 8.7-7.6 10.4C7.7 19.7 4.4 16 4.4 11V5.4L12 2.6ZM12 7v10' },
  {
    strokes: 'M6 21h12M8.2 21v-1.2c0-2.3 1.2-3.8 3.1-5.2l-3.3-1.5a1.5 1.5 0 0 1-.6-2.1l2.9-4.6-.6-3 2.7 1.6c3.6.8 5.8 4.3 5.8 8.6V21',
    dots: [[12.6, 8.9, 1]],
  },
  { strokes: 'M3.5 3.5 14 14M12 16.2l4.2-4.2M14 14l5.6 5.6M20.5 3.5 10 14M7.8 12l4.2 4.2M10 14l-5.6 5.6' },
  { strokes: 'M3 7.5l4.6 4.2L12 4.6l4.4 7.1L21 7.5l-1.8 9.8H4.8L3 7.5ZM5 20.4h14' },
];

function drawGlyph(ctx: CanvasRenderingContext2D, index: number, x: number, y: number, size: number, color: string): void {
  const glyph = GLYPHS[index]!;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (glyph.strokes) ctx.stroke(new Path2D(glyph.strokes));
  if (glyph.fill) ctx.fill(new Path2D(glyph.fill));
  for (const [list, paint] of [[glyph.circles, 'stroke'], [glyph.dots, 'fill']] as const) {
    for (const [cx, cy, r] of list ?? []) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx[paint]();
    }
  }
  ctx.restore();
}

// ------------------------------------------------------------------ stampe

const INK = '#0B0B0E';
const wide = (size: number, weight = 900): string => `${weight} ${size}px Archivo, sans-serif`;

/** Archivo larghissimo, come i titoli del gioco. */
function setWide(ctx: CanvasRenderingContext2D, size: number, weight = 900): void {
  ctx.fontStretch = 'expanded';
  ctx.font = wide(size, weight);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
}

/** Le due barre del marchio, rossa e blu. */
function drawSlashes(ctx: CanvasRenderingContext2D, live: LiveTextures, x: number, y: number, h: number): void {
  SIDES.forEach((side, i) => {
    const left = x + (i - 1) * h * 0.52 + h * 0.06;
    ctx.fillStyle = live.color(COLOR[side]);
    ctx.beginPath();
    ctx.moveTo(left, y + h / 2);
    ctx.lineTo(left + h * 0.36, y - h / 2);
    ctx.lineTo(left + h * 0.62, y - h / 2);
    ctx.lineTo(left + h * 0.26, y + h / 2);
    ctx.fill();
  });
}

const STAMP = 512;

/** L'effigie a tre toni: china, tinta della squadra, gesso. */
function inkStamp(sheet: HTMLImageElement, rarity: number, tint: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = STAMP;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data as unknown as [number, number, number];
  ctx.drawImage(sheet, (rarity % 2) * STAMP, Math.floor(rarity / 2) * STAMP, STAMP, STAMP, 0, 0, STAMP, STAMP);
  const image = ctx.getImageData(0, 0, STAMP, STAMP);
  const { data } = image;
  const ink = [11, 11, 14];
  const chalk = [247, 245, 239];
  const mid = [r, g, b];
  for (let i = 0; i < data.length; i += 4) {
    const tone = data[i]! / 127.5;
    for (let k = 0; k < 3; k++) data[i + k] = tone < 1 ? ink[k]! + (mid[k]! - ink[k]!) * tone : mid[k]! + (chalk[k]! - mid[k]!) * (tone - 1);
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function paintSlab(ctx: CanvasRenderingContext2D, live: LiveTextures, side: Side, rarity: number, stampOf: (rarity: number, tint: string) => HTMLCanvasElement): void {
  const { width: w, height: h } = ctx.canvas;
  const tint = live.color(COLOR[side]);
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, w, h);
  // Targhetta con la rarità.
  ctx.fillStyle = INK;
  ctx.fillRect(w * 0.075, h * 0.04, w * 0.85, h * 0.14);
  ctx.fillStyle = live.color('tint1');
  ctx.fillRect(w * 0.1, h * 0.055, w * 0.8, h * 0.11);
  ctx.fillStyle = INK;
  setWide(ctx, h * 0.078);
  ctx.fillText(RARITIES[rarity]!, w / 2, h * 0.113, w * 0.72);
  // Finestra con l'effigie.
  ctx.fillStyle = INK;
  ctx.fillRect(w * 0.075, h * 0.205, w * 0.85, h * 0.745);
  ctx.fillStyle = live.color('chalk');
  ctx.fillRect(w * 0.105, h * 0.224, w * 0.79, h * 0.707);
  ctx.save();
  ctx.beginPath();
  ctx.rect(w * 0.105, h * 0.224, w * 0.79, h * 0.707);
  ctx.clip();
  const size = w * [1.1, 1.02, 0.84, 0.88][rarity]!;
  ctx.drawImage(stampOf(rarity, tint), w / 2 - size / 2, h * 0.578 - size / 2, size, size);
  ctx.restore();
}

/** Dove stanno le sette sedi nel pannello: il Capitano in testa, le altre sei a coppie. */
const SEATS: readonly (readonly [number, number, number, number])[] = [
  ...Array.from({ length: 6 }, (_, i) => [0.27 + (i % 2) * 0.46, 0.4 + Math.floor(i / 2) * 0.225, 0.4, 0.19] as const),
  [0.5, 0.16, 0.86, 0.2],
];

/** Il vetro delle sedi: spente, in gioco, o vinte. */
function paintSeats(ctx: CanvasRenderingContext2D, live: LiveTextures, side: Side, winners: readonly Side[], current: number): void {
  const { width: w, height: h } = ctx.canvas;
  const tint = live.color(COLOR[side]);
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, w, h);
  SEATS.forEach(([x, y, sw, sh], i) => {
    const isWon = winners[i] === side;
    const isLost = winners[i] === other(side);
    const isNow = i === current;
    const cut = w * 0.05;
    const [left, top, right, bottom] = [(x - sw / 2) * w, (y - sh / 2) * h, (x + sw / 2) * w, (y + sh / 2) * h];
    ctx.beginPath();
    ctx.moveTo(left + cut, top);
    ctx.lineTo(right, top);
    ctx.lineTo(right, bottom - cut);
    ctx.lineTo(right - cut, bottom);
    ctx.lineTo(left, bottom);
    ctx.lineTo(left, top + cut);
    ctx.closePath();
    ctx.globalAlpha = isLost ? 0.24 : isWon ? 1 : 0.62;
    ctx.fillStyle = tint;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (isNow || isWon) {
      ctx.strokeStyle = isWon ? live.color('chalk') : live.color('tint1');
      ctx.lineWidth = w * 0.022;
      ctx.stroke();
    }
    drawGlyph(ctx, i, x * w, y * h, h * 0.142, isLost ? '#6C6A70' : live.color('chalk'));
  });
}

function paintDial(ctx: CanvasRenderingContext2D, live: LiveTextures): void {
  const { width: w } = ctx.canvas;
  const c = w / 2;
  ctx.fillStyle = '#1B2440';
  ctx.fillRect(0, 0, w, w);
  ctx.translate(c, c);
  ctx.strokeStyle = live.color('tint1');
  ctx.lineCap = 'butt';
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const isLong = i % 4 === 0;
    ctx.lineWidth = w * (isLong ? 0.012 : 0.007);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * w * 0.485, Math.sin(a) * w * 0.485);
    ctx.lineTo(Math.cos(a) * w * (isLong ? 0.425 : 0.45), Math.sin(a) * w * (isLong ? 0.425 : 0.45));
    ctx.stroke();
  }
  ctx.fillStyle = '#D9D8D4';
  ctx.beginPath();
  ctx.arc(0, 0, w * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = w * 0.01;
  ctx.stroke();
  // Settori chiari e scuri, come la luce che gira sull'acciaio tornito.
  ctx.fillStyle = '#B4B3B2';
  for (const a of [0.35, 0.35 + Math.PI]) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, w * 0.393, a, a + 0.8);
    ctx.fill();
  }
  ctx.fillStyle = INK;
  for (const a of [0, Math.PI]) {
    ctx.save();
    ctx.rotate(a);
    ctx.fillRect(w * 0.24, -w * 0.017, w * 0.13, w * 0.034);
    ctx.restore();
  }
}

function paintPlaque(ctx: CanvasRenderingContext2D, live: LiveTextures): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = live.color('tint1');
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = INK;
  setWide(ctx, h * 0.5);
  ctx.fillText('VERSUS', w * 0.235, h * 0.53, w * 0.4);
  ctx.fillText('ARCHIVE', w * 0.765, h * 0.53, w * 0.4);
  drawSlashes(ctx, live, w * 0.488, h * 0.5, h * 0.52);
}

function paintPlaqueBack(ctx: CanvasRenderingContext2D, live: LiveTextures): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = live.color('tint3');
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = live.color('tint1');
  ctx.lineWidth = h * 0.05;
  ctx.strokeRect(h * 0.08, h * 0.08, w - h * 0.16, h * 0.84);
  ctx.fillStyle = INK;
  setWide(ctx, h * 0.46);
  ctx.fillText('CAVEAU 07', w / 2, h * 0.53, w * 0.8);
}

function paintKey(ctx: CanvasRenderingContext2D, live: LiveTextures): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = live.color('tint3');
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = INK;
  setWide(ctx, h * 0.6, 800);
  ctx.fillText('SCONTRO', w * 0.58, h * 0.54, w * 0.7);
  drawSlashes(ctx, live, w * 0.14, h * 0.5, h * 0.62);
}

// ------------------------------------------------------------------ geometrie proprie

/** Inclinazione del piano della consolle rispetto all'orizzontale. */
const SLOPE = 0.6;
/** Porta il fronte di un pezzo (asse Z) sulla normale del piano. */
const TILT = SLOPE - Math.PI / 2;
/** Il centro del piano. */
const DECK = new THREE.Vector3(0, -0.7625, 0.16);
/** Da un punto del piano (u a destra, v in salita, n in fuori) alla scena. */
const onDeck = (u: number, v: number, n = 0): [number, number, number] => [
  u,
  DECK.y + v * Math.sin(SLOPE) + n * Math.cos(SLOPE),
  DECK.z - v * Math.cos(SLOPE) + n * Math.sin(SLOPE),
];

/** Fianco della consolle visto di lato (profondità, altezza), estruso lungo X. */
function profile(points: readonly (readonly [number, number])[], width: number, bevel: number): THREE.BufferGeometry {
  return extrude(points, width, bevel).rotateY(-Math.PI / 2);
}

/** Ghiera zigrinata: un ingranaggio basso con il foro per il disco. */
function knurled(outer: number, inner: number, teeth: number, bite: number, depth: number): THREE.BufferGeometry {
  const rim: [number, number][] = [];
  for (let i = 0; i < teeth; i++) {
    for (const [k, r] of [[0.06, outer - bite], [0.2, outer], [0.6, outer], [0.74, outer - bite]] as const) {
      const a = ((i + k) / teeth) * Math.PI * 2;
      rim.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
  }
  return extrude(rim, depth, 0.012, [circlePoints(inner, 72)]);
}

/** Corona con coordinate della stampa prese dal piano, così il disegno resta tondo. */
function discFace(inner: number, outer: number): THREE.BufferGeometry {
  return new THREE.RingGeometry(inner, outer, 96, 1);
}

/** Il diaframma vero: otto lamelle con filo curvo, perno fuori dal foro e corsa misurata (`Iris.ts`). */
const LEAF = { scale: 0.62, offset: 0.022, curve: 1.94, pin: 0.238, throw: 0.455, tilt: 0.052, count: 8 } as const;

function leafGeometry(): THREE.BufferGeometry {
  const { offset, curve } = LEAF;
  const points: [number, number][] = [];
  for (let i = 0; i <= 18; i++) {
    const x = -0.175 + (i / 18) * 0.427;
    points.push([x, offset + curve * x * x]);
  }
  points.push([0.252, 0.27], [-0.175, 0.27]);
  return extrude(points, 0.006, 0.0015);
}

// ------------------------------------------------------------------ fabbrica

const loadImage = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`immagine non trovata: ${url}`));
    image.src = url;
  });

export async function load(): Promise<ArtifactFactory> {
  const stamps = await loadImage(`${import.meta.env.BASE_URL}models/versus/effigi.webp`);
  return (context) => createVersus(context, stamps);
}

/** Una lastra: intera e a pezzi, la stampa, le molle. */
interface Slab {
  side: Side;
  flight: SolidGroup;
  whole: THREE.Group;
  /** Gli otto pezzi, in scena solo mentre la lastra si rompe. */
  shards: THREE.Group;
  pieces: { group: THREE.Group; walls: THREE.Group; away: THREE.Vector3; spin: THREE.Vector3; reach: number }[];
  /** Il nastro della riparazione, scoperto un tratto per volta. */
  gold: THREE.Mesh;
  print: LiveCanvas;
  /** Ogni carta tiene la sua cicatrice finché si resta nel progetto. */
  scars: boolean[];
  flip: Spring;
  hop: Spring;
}

/** Tempi dello scontro in secondi, da `Showdown.ts`: caricamento, corsa, urto, volo, attesa, saldatura. */
const CLASH = { windup: 0.24, dash: 0.4, thrown: 0.68, held: 1.15, healed: 2.05, home: 2.5 } as const;

const ramp = (from: number, to: number, t: number): number => clamp((t - from) / (to - from), 0, 1);
const easeOut = (t: number): number => 1 - (1 - t) ** 3;
const easeIn = (t: number): number => t ** 3;
const smooth = (t: number): number => t * t * (3 - 2 * t);

function createVersus({ kit, live, interactSfx, emit }: ArtifactContext, stamps: HTMLImageElement): ArtifactRig {
  const font = { font: wide(60) };
  const cache = new Map<string, HTMLCanvasElement>();
  const stampOf = (rarity: number, tint: string): HTMLCanvasElement => {
    const key = `${tint}/${rarity}`;
    const known = cache.get(key) ?? inkStamp(stamps, rarity, tint);
    cache.set(key, known);
    return known;
  };
  /** Le superfici hanno un nome: ogni mondo le riconosce da lì. */
  const named = (name: string, canvas: LiveCanvas): LiveCanvas => {
    canvas.texture.name = name;
    return canvas;
  };

  const state: VersusState = {
    iris: 0,
    charge: 0,
    winner: null,
    shown: { ...FIRST },
    gold: { rossa: 0, blu: 0 },
    broken: { rossa: 0, blu: 0 },
    score: { rossa: 0, blu: 0 },
  };
  kit.root.userData.versus = state;

  // ---------------------------------------------------------------- consolle
  const LIFT = 1.1;
  const console_ = kit.part('consolle', { at: [0, -LIFT, 0], explode: [0, -0.08, -0.2], anchor: [-1.35, 0.1, 0.55] });
  const abs = (x: number, y: number, z: number): [number, number, number] => [x, y + LIFT, z];
  console_.add(
    profile([[0.8, -1.2], [-0.48, -0.325], [-0.95, -0.325], [-0.95, -1.62], [-0.82, -1.74], [0.68, -1.74], [0.83, -1.62], [0.83, -1.24]].map(([z, y]) => [z!, y! + LIFT] as const), 3.34, 0.012),
    'gunmetal',
  );
  for (const x of [-1.71, 1.71]) {
    console_.add(
      profile([[0.86, -1.18], [-0.47, -0.265], [-1.01, -0.265], [-1.01, -1.64], [-0.86, -1.785], [0.72, -1.785], [0.9, -1.64], [0.9, -1.22]].map(([z, y]) => [z!, y! + LIFT] as const), 0.11, 0.025),
      'body',
      { at: [x, 0, 0] },
    );
  }
  console_.add(box(3.1, 0.12, 1.42, 0.02), 'rubber', { at: abs(0, -1.8, -0.06) });
  // Sede della targa e perni.
  console_.add(box(2.24, 0.41, 0.05, 0.015), 'rubber', { at: abs(0, -1.44, 0.82) });
  for (const x of [-1.05, 1.05]) console_.add(cylinder(0.06, 0.06, 0.09, 20, 0.012), 'tint1', { at: abs(x, -1.44, 0.87), rot: FACE_FRONT });
  // Le scarpe d'ottone che tengono in piedi le lastre.
  const STAND = { x: 0.925, y: -0.29 + SLAB.h / 2, z: -0.7, yaw: 0.36 } as const;
  for (const side of SIDES) {
    console_.add(box(1.06, 0.09, 0.29, 0.02), 'tint1', { at: abs(SIGN[side] * STAND.x, -0.29, STAND.z), rot: [0, -SIGN[side] * STAND.yaw, 0] });
  }

  const deck = console_.moving('piano', abs(DECK.x, DECK.y, DECK.z));
  deck.group.rotation.x = TILT;
  const winners: Side[] = [];
  const seats = SIDES.map((side) => {
    const u = SIGN[side] * 1.165;
    deck.add(box(0.98, 1.4, 0.05, 0.018), 'cream', { at: [u, 0, 0.012] });
    deck.add(box(0.88, 1.27, 0.03, 0.01), 'tint1', { at: [u, 0, 0.032] });
    const paint = (ctx: CanvasRenderingContext2D, theme: LiveTextures): void => paintSeats(ctx, theme, side, winners, winners.length);
    const canvas = named(`sedi-${side}`, live.custom(480, 702, paint));
    deck.surface(canvas.texture, [0.82, 1.2], { at: [u, 0, 0.049] });
    return { paint, canvas };
  });
  const showSeats = (): void => {
    for (const { paint, canvas } of seats) {
      paint(canvas.ctx, live);
      canvas.commit();
    }
  };
  // Il tasto d'avorio, nella sua cornice.
  deck.add(box(0.98, 0.25, 0.04, 0.012), 'rubber', { at: [0, -0.61, 0.012] });
  const key = deck.moving('tasto', [0, -0.61, 0.07]).asControl('scontro');
  key.add(box(0.9, 0.19, 0.1, 0.03), 'cream');
  key.surface(named('tasto', live.custom(620, 110, paintKey, font)).texture, [0.8, 0.14], { at: [0, 0, 0.0515], printed: true });

  // Dettagli che a china diventerebbero solo nero.
  const fine = console_.moving('minuterie').onlyIn('world');
  for (const x of [-1.71, 1.71]) {
    const outside = Math.sign(x) * 0.075;
    fine.add(box(0.035, 0.07, 0.82, 0.014), 'tint1', { at: abs(x + outside, -1.36, -0.2) });
    for (const z of [-0.56, 0.16]) fine.add(cylinder(0.035, 0.035, 0.06, 18, 0.01), 'tint1', { at: abs(x + outside * 0.75, -1.36, z), rot: [0, 0, Math.PI / 2] });
  }
  for (let i = 0; i < 5; i++) {
    for (const side of [-1, 1]) fine.add(box(0.042, 0.27, 0.03, 0.012), 'tint1', { at: abs(side * (1.25 + i * 0.082), -1.44, 0.832) });
  }
  fine.add(box(3.3, 0.014, 0.02, 0.004), 'tint1', { at: abs(0, -1.235, 0.835) });
  fine.add(box(3.3, 0.014, 0.02, 0.004), 'tint1', { at: abs(0, -1.655, 0.828) });
  const rivets = deck.moving('viti').onlyIn('world');
  for (const u of [-1.6, -0.73, 0.73, 1.6]) for (const v of [-0.64, 0.64]) rivets.add(cylinder(0.021, 0.021, 0.014, 6, 0.004), 'steel', { at: [u, v, 0.042], rot: FACE_FRONT });
  // Filo di luce sotto la consolle: nel gioco è la gola del basamento.
  const cove = console_.moving('gola').onlyIn('world');
  cove.add(box(3.0, 0.02, 0.03, 0.004), 'glow', { at: abs(0, -1.752, 0.66), glow: 1 });

  // ---------------------------------------------------------------- quadrante
  const DIAL = onDeck(0, 0.17);
  const dial = kit.part('quadrante', { at: DIAL, explode: [0, 0.42, 0.5], anchor: [0.42, 0.3, 0.2] });
  dial.group.rotation.x = TILT;
  dial.add(cylinder(0.6, 0.63, 0.07, 72, 0.015), 'gunmetal', { at: [0, 0, 0.035], rot: FACE_FRONT });
  const ring = dial.moving('ghiera', [0, 0, 0.115]).asControl('ghiera');
  const simple = ring.moving('ghiera-china').onlyIn('hub').asControl('ghiera');
  simple.add(knurled(0.575, 0.475, 26, 0.035, 0.12), 'tint1');
  const milled = ring.moving('ghiera-fine').onlyIn('world').asControl('ghiera');
  milled.add(knurled(0.572, 0.505, 144, 0.012, 0.085), 'gunmetal', { at: [0, 0, -0.015] });
  milled.add(torus(0.49, 0.016, Math.PI * 2, 96), 'tint1', { at: [0, 0, 0.032] });
  milled.add(torus(0.575, 0.012, Math.PI * 2, 96), 'tint1', { at: [0, 0, -0.055] });
  // I due indici: uno per squadra, più quattro d'ottone.
  for (const side of SIDES) ring.add(box(0.1, 0.055, 0.05, 0.012), COLOR[side], { at: [SIGN[side] * 0.525, 0, 0.062] });
  for (const a of [Math.PI / 2, -Math.PI / 2]) milled.add(box(0.075, 0.035, 0.04, 0.01), 'tint1', { at: [0, Math.sin(a) * 0.53, 0.05], rot: [0, 0, a] });
  const face = dial.moving('disco', [0, 0, 0.128]);
  face.add(cylinder(0.476, 0.476, 0.05, 72, 0), 'steel', { at: [0, 0, -0.03], rot: FACE_FRONT });
  face.add(cylinder(0.2, 0.2, 0.012, 48, 0), 'rubber', { at: [0, 0, 0], rot: FACE_FRONT });
  face.surface(named('quadrante', live.custom(768, 768, paintDial)).texture, [1, 1], { geometry: discFace(0.19, 0.474), printed: true });

  // ---------------------------------------------------------------- diaframma
  const iris = kit.part('diaframma', { at: DIAL, explode: [0, 1.0, 1.05], anchor: [-0.12, 0.12, 0.17] });
  iris.group.rotation.x = TILT;
  iris.add(extrude(circlePoints(0.222, 64), 0.062, 0.014, [circlePoints(0.128, 64)]), 'tint1', { at: [0, 0, 0.148] });
  const screws = iris.moving('viti-diaframma').onlyIn('world');
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * Math.PI * 2;
    screws.add(cylinder(0.0085, 0.0085, 0.01, 6, 0.002), 'tint2', { at: [Math.cos(a) * 0.182, Math.sin(a) * 0.182, 0.181], rot: FACE_FRONT });
  }
  const lens = iris.moving('lente', [0, 0, 0.09]).asControl('ghiera');
  lens.add(new THREE.SphereGeometry(0.15, 40, 12, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.16), 'glow', { glow: 1 });
  const leaves = Array.from({ length: LEAF.count }, (_, i) => {
    const leaf = iris.moving(`lamella-${i}`, [0, 0, 0.136]).asControl('ghiera');
    leaf.group.scale.setScalar(LEAF.scale);
    // Ognuna pende un poco: quella davanti passa sopra alla vicina.
    leaf.add(leafGeometry(), 'tint2', { rot: [0, -LEAF.tilt, 0] });
    return leaf.group;
  });
  const setIris = (open: number): void => {
    leaves.forEach((leaf, i) => {
      const a = (i / LEAF.count) * Math.PI * 2;
      const turned = a - open * LEAF.throw;
      const pin = LEAF.pin * LEAF.scale;
      leaf.rotation.z = turned;
      leaf.position.x = pin * (Math.cos(a) - Math.cos(turned));
      leaf.position.y = pin * (Math.sin(a) - Math.sin(turned));
    });
  };

  // ---------------------------------------------------------------- targa
  const plaque = kit.part('targa', { at: [0, -1.44, 0.885], explode: [0, -0.12, 0.5], anchor: [0.75, 0.1, 0.05] });
  const drum = plaque.moving('cartiglio');
  drum.add(box(1.98, 0.345, 0.05, 0.016), 'tint1');
  drum.surface(named('targa', live.custom(1160, 190, paintPlaque, font)).texture, [1.9, 0.31], { at: [0, 0, 0.0265], printed: true });
  drum.surface(named('targa-retro', live.custom(1160, 190, paintPlaqueBack, font)).texture, [1.9, 0.31], { at: [0, 0, -0.0265], rot: [Math.PI, 0, 0], printed: true });

  // ---------------------------------------------------------------- lastre
  const slabs = Object.fromEntries(
    SIDES.map((side): [Side, Slab] => {
      const sign = SIGN[side];
      const part = kit.part(`lastra-${side}`, {
        at: [sign * STAND.x, STAND.y, STAND.z],
        explode: [sign * 0.72, 0.3, 0.05],
        anchor: [sign * 0.35, 0.72, 0.1],
      });
      const flight = part.moving(`volo-${side}`);
      const print = named(`lastra-${side}`, live.custom(480, 772, (ctx, theme) => paintSlab(ctx, theme, side, state.shown[side], stampOf), font));
      const fracture = fractureOf(side);
      const whole = flight.moving(`${side}-intera`);
      whole.add(fracture.whole.shell.clone(), COLOR[side]);
      whole.surface(print.texture, [1, 1], { geometry: fracture.whole.front.clone(), printed: true });
      const shards = flight.moving(`${side}-schegge`);
      shards.group.visible = false;
      const pieces = fracture.fragments.map(({ front, shell, break: broken, center }, i) => {
        const piece = shards.moving(`${side}-${i}`);
        piece.add(shell.clone(), COLOR[side]);
        piece.surface(print.texture, [1, 1], { geometry: front.clone(), printed: true });
        const walls = piece.moving(`${side}-${i}-rotta`);
        walls.add(broken.clone(), 'gunmetal');
        const away = new THREE.Vector3(center[0] - fracture.impact[0], center[1] - fracture.impact[1], 0);
        const reach = away.length() / fracture.reach;
        away.normalize().multiplyScalar(0.2 - reach * 0.07).setZ(0.08 + 0.2 * Math.abs(Math.sin(i * 2.4)));
        const spin = new THREE.Vector3(Math.sin(i * 1.7) * 0.5, Math.cos(i * 2.3) * 0.45, Math.sin(i * 3.1) * 0.35);
        return { group: piece.group, walls: walls.group, away, spin, reach };
      });
      const seam = flight.moving(`oro-${side}`).onlyIn('hub');
      seam.add(seamRibbon(fracture, 0.03, SLAB.t / 2 + 0.006), 'tint1');
      const slab: Slab = {
        side,
        flight,
        whole: whole.group,
        shards: shards.group,
        pieces,
        gold: undefined as unknown as THREE.Mesh,
        print,
        scars: RARITIES.map(() => false),
        flip: new Spring(SPRINGS.framing),
        hop: new Spring(SPRINGS.eject),
      };
      return [side, slab];
    }),
  ) as Record<Side, Slab>;

  const parts = kit.finish();

  // Intera o a pezzi la lastra è un corpo solo: tutto ha lo stesso numero, quindi nessun contorno finché le schegge si toccano.
  for (const side of SIDES) {
    const slab = slabs[side];
    slab.gold = kit.root.getObjectByName(`oro-${side}:solid`) as THREE.Mesh;
    for (const kind of [0, 1]) {
      let shared: number | undefined;
      for (const group of [slab.whole, ...slab.pieces.map((piece) => piece.group)]) {
        const mesh = group.children.filter((child) => child instanceof THREE.Mesh)[kind]!;
        const cel = mesh.geometry.getAttribute('aCel') as THREE.BufferAttribute;
        shared ??= cel.getY(0);
        for (let i = 0; i < cel.count; i++) cel.setY(i, shared);
      }
    }
  }

  // ---------------------------------------------------------------- comportamento
  const REST_IRIS = 0.34;
  const aperture = new Spring(SPRINGS.framing, REST_IRIS);
  const turn = new Spring(SPRINGS.framing);
  const wheel = new Spring(SPRINGS.framing);
  const press = new Spring(SPRINGS.control);
  const page = new Spring(SPRINGS.framing);
  let notch = 0;
  /** Secondi dall'inizio dello scontro, -1 = nessuno in corso. */
  let clash = -1;
  let loser: Side = 'blu';
  let hasHit = false;
  let hasRung = false;

  const reveal = (slab: Slab, amount: number): void => {
    state.gold[slab.side] = amount;
    slab.gold.parent!.visible = amount > 0;
    const total = slab.gold.geometry.index!.count;
    slab.gold.geometry.setDrawRange(0, Math.floor((amount * total) / 6) * 6);
  };
  const repaint = (slab: Slab): void => {
    paintSlab(slab.print.ctx, live, slab.side, state.shown[slab.side], stampOf);
    slab.print.commit();
  };

  /** La lastra gira sul suo asse lungo e torna con un'altra effigie, come quando nel gioco vola nella sede. */
  const change = (side: Side): void => {
    const slab = slabs[side];
    slab.flip.snap(0);
    slab.flip.target = 1;
    slab.hop.kick(1.1);
  };
  const show = (slab: Slab, rarity: number): void => {
    state.shown[slab.side] = rarity;
    repaint(slab);
    reveal(slab, slab.scars[rarity] ? 1 : 0);
  };

  const strike = (): void => {
    if (clash >= 0) return;
    if (winners.length === WINNERS.length) {
      winners.length = 0;
      state.score.rossa = 0;
      state.score.blu = 0;
      showSeats();
    }
    loser = other(WINNERS[winners.length]!);
    clash = 0;
    hasHit = false;
    hasRung = false;
    emit({ type: 'sfx', id: 'plate_slide', gain: 0.8 });
  };

  const hit = (): void => {
    hasHit = true;
    const winner = other(loser);
    const slab = slabs[loser];
    winners.push(winner);
    state.winner = winner;
    state.score[winner]++;
    slab.scars[state.shown[slab.side]] = true;
    showSeats();
    emit({ type: 'sfx', id: 'crystal_break' });
    emit({ type: 'impact', strength: 1, partId: `lastra-${loser}` });
    emit({ type: 'rim', power: 1.4 });
  };

  const setNotch = (next: number): void => {
    if (next === notch) return;
    emit({ type: 'sfx', id: interactSfx, rate: 0.94 + 0.02 * next });
    notch = next;
  };
  /** Dodici tacche da chiuso ad aperto. */
  const openIris = (open: number): void => {
    aperture.target = clamp(open, 0, 1);
    turn.target = aperture.target * 1.9;
    setNotch(Math.round(aperture.target * 12));
  };

  const place = (slab: Slab, frame: ArtifactFrame): void => {
    const { side, flight, pieces } = slab;
    const { group } = flight;
    const { dt, time, explode, reducedMotion } = frame;
    const sign = SIGN[side];
    const calm = reducedMotion ? 0.35 : 1;
    const isLoser = side === loser;
    let x = 0;
    let y = 0;
    let z = 0;
    let yaw = -sign * STAND.yaw;
    let roll = 0;
    let open = 0;

    if (clash >= 0) {
      const lift = easeOut(ramp(0, CLASH.windup, clash)) * (1 - smooth(ramp(CLASH.healed, CLASH.home, clash)));
      const back = smooth(ramp(0, CLASH.windup, clash)) * (1 - easeIn(ramp(CLASH.windup, CLASH.dash, clash)));
      const reachIn = easeIn(ramp(CLASH.windup, CLASH.dash, clash));
      const after = clash - CLASH.dash;
      const thrown = after > 0 ? easeOut(ramp(0, CLASH.thrown - CLASH.dash, after)) : 0;
      const home = smooth(ramp(isLoser ? CLASH.held : CLASH.dash + 0.1, isLoser ? CLASH.healed : CLASH.held + 0.2, clash));
      // Il bordo interno deve arrivare al centro, anche con i pezzi distanziati.
      const gap = STAND.x - (SLAB.w / 2) * Math.cos(STAND.yaw) + 0.72 * explode;
      y += 0.17 * lift;
      z += 0.32 * lift;
      x += sign * 0.26 * back - sign * gap * reachIn * (1 - thrown);
      roll += -sign * 0.13 * back + sign * 0.05 * reachIn * (1 - thrown);
      if (isLoser) {
        x += sign * 0.22 * thrown * (1 - home) * calm;
        yaw += sign * 0.42 * thrown * (1 - home) * calm;
        roll += -sign * 0.2 * thrown * (1 - home) * calm;
        open = thrown * (1 - smooth(ramp(CLASH.held, CLASH.healed - 0.25, clash))) * calm;
      } else x += -sign * 0.1 * thrown * (1 - home);
    } else if (!reducedMotion) {
      // I magneti le tengono appena sospese.
      y += 0.012 * Math.sin(time * 1.1 + (sign > 0 ? 1.7 : 0));
      yaw += 0.016 * Math.sin(time * 0.7 + sign);
    }

    const flip = slab.flip.step(dt);
    const waiting = pending[side];
    if (waiting !== null && flip > 0.5) {
      show(slab, waiting);
      pending[side] = null;
    }
    if (slab.flip.target === 1 && slab.flip.settled) slab.flip.snap(0);
    y += Math.max(0, slab.hop.step(dt)) + Math.sin(clamp(flip, 0, 1) * Math.PI) * 0.1;
    group.position.set(x, y, z);
    group.rotation.set(0, yaw + sign * flip * Math.PI * 2, roll);

    state.broken[side] = open;
    // Le schegge entrano già con la rincorsa, ancora unite: all'urto sono pronte e non c'è niente da preparare.
    const isShattering = clash >= 0 && isLoser;
    slab.whole.visible = !isShattering;
    slab.shards.visible = isShattering;
    if (!isShattering) return;
    for (const { group: piece, walls, away, spin, reach } of pieces) {
      // I pezzi vicini all'urto partono prima e arrivano più lontano.
      const t = open * (1.15 - reach * 0.5);
      piece.position.set(away.x * t, away.y * t, away.z * t);
      walls.visible = open > 0;
      piece.rotation.set(spin.x * t, spin.y * t, spin.z * t);
    }
  };

  /** Rarità da mostrare quando la lastra, girando, si vede di taglio. */
  const pending: Record<Side, number | null> = { rossa: null, blu: null };
  const next = (side: Side): void => {
    if (clash >= 0 || pending[side] !== null) return;
    pending[side] = (state.shown[side] + 1) % RARITIES.length;
    change(side);
  };

  reveal(slabs.rossa, 0);
  reveal(slabs.blu, 0);
  setIris(REST_IRIS);

  return {
    type: 'versus',
    root: kit.root,
    parts,
    controls: [
      { id: 'scontro', partId: 'consolle', label: 'Scontro', kind: 'press' },
      { id: 'ghiera', partId: 'quadrante', label: 'Gira la ghiera', kind: 'drag-y' },
      { id: 'cambia', partId: 'lastra-rossa', label: 'Cambia lastre', kind: 'press' },
    ],
    update(frame: ArtifactFrame) {
      const { dt, time, reducedMotion } = frame;
      if (clash >= 0) {
        clash += dt;
        state.charge = clash < CLASH.dash ? ramp(0, CLASH.dash, clash) : 0;
        if (!hasHit && clash >= CLASH.dash) hit();
        if (hasHit) {
          const flow = smooth(ramp(CLASH.held - 0.1, CLASH.healed, clash));
          reveal(slabs[loser], Math.max(flow, 0));
          if (!hasRung && clash > CLASH.held + 0.2) {
            hasRung = true;
            emit({ type: 'sfx', id: 'medal_ring', gain: 0.7 });
          }
        }
        if (clash > CLASH.home) {
          clash = -1;
          emit({ type: 'rim', power: 0.75 });
          emit({ type: 'sfx', id: 'glass_clink', gain: 0.4 });
        }
      }
      for (const side of SIDES) place(slabs[side], frame);

      // Fermo, il diaframma respira e il disco gira piano.
      const breath = reducedMotion ? 0 : 0.035 * Math.sin(time * 0.9);
      const open = clamp(aperture.step(dt) + breath + state.charge * 0.5, 0, 1);
      setIris(open);
      state.iris = open;
      lens.setGlow(0.45 + open * 0.55);
      ring.group.rotation.z = turn.step(dt);
      face.group.rotation.z = -turn.value * 0.4 + wheel.step(dt) + (reducedMotion ? 0 : time * 0.06);
      key.group.position.z = 0.07 - press.step(dt) * 0.045;
      const page_ = page.step(dt);
      drum.group.rotation.x = page_ * Math.PI;
      drum.group.position.z = Math.abs(Math.sin(page_ * Math.PI)) * 0.2;
    },
    onControl(id, phase) {
      if (id === 'scontro') {
        press.target = phase === 'down' ? 1 : 0;
        if (phase === 'up') return;
        // Il tasto torna su da solo anche se il rilascio non arriva.
        press.snap(1);
        press.target = 0;
        emit({ type: 'sfx', id: interactSfx });
        strike();
        return;
      }
      if (phase === 'up') return;
      if (id === 'ghiera') openIris(aperture.target >= 0.99 ? 0 : aperture.target + 0.25);
      else {
        emit({ type: 'sfx', id: 'plate_slide' });
        next('rossa');
        next('blu');
      }
    },
    onControlDrag(id, delta) {
      if (id === 'ghiera') openIris(aperture.target + delta * 0.8);
    },
    onPartClick(partId) {
      if (partId === 'lastra-rossa' || partId === 'lastra-blu') {
        emit({ type: 'sfx', id: 'plate_slide' });
        emit({ type: 'tap', strength: 0.5 });
        next(partId === 'lastra-rossa' ? 'rossa' : 'blu');
        return;
      }
      emit({ type: 'sfx', id: 'part_tap' });
      emit({ type: 'tap', strength: 0.8 });
      if (partId === 'targa') page.target += 1;
      else if (partId === 'consolle') for (const side of SIDES) slabs[side].hop.kick(1.5);
      else wheel.target += Math.PI;
    },
    onLeave() {
      clash = -1;
      winners.length = 0;
      state.winner = null;
      state.charge = 0;
      state.score.rossa = 0;
      state.score.blu = 0;
      showSeats();
      aperture.snap(REST_IRIS);
      turn.snap(0);
      page.snap(0);
      for (const side of SIDES) {
        const slab = slabs[side];
        slab.scars.fill(false);
        slab.flip.snap(0);
        slab.hop.snap(0);
        pending[side] = null;
        show(slab, FIRST[side]);
      }
      emit({ type: 'rim', power: 0.75 });
    },
    dispose: () => kit.dispose(),
  };
}
