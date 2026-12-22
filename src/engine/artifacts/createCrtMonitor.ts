import * as THREE from 'three/webgpu';
import { type LiveTextures, noise, setDisplayFont } from '../liveTextures';
import { clamp, Spring, SPRINGS } from '../physics';
import { addScrew, box, chamferRect, cylinder, extrude, FACE_FRONT, hardLathe, softLathe, torus, tube } from './kit';
import type { ArtifactFactory, ArtifactFrame } from './types';

/** NIGHTSHIFT: monitor di sorveglianza a tubo catodico, quattro tasti canale e un'antenna storta. */

type Point = [number, number];
type Ring = [number, number, number][];

const CAMS = 4;
/** Il monitor è modellato un poco abbondante e poi riportato nell'ingombro comune agli artefatti. */
const POSE_SCALE = 0.93;
/** Vetro 4:3 come il feed, più largo dell'apertura della cornice. */
const GLASS_W = 2.16;
const GLASS_H = 1.62;
const GLASS_BULGE = 0.24;
/** Il feed si restringe un poco sul vetro, così le scritte ai bordi non finiscono sotto la cornice. */
const FEED_INSET = 1.07;
/** Esponente della superellisse del vetro: più alto = angoli più vivi. */
const CORNER = 9;
const SCREEN: Point = [-0.47, 0.2];
const KEY_PITCH = 0.48;
const KEY_Z = 0.25;
const KEY_TRAVEL = 0.1;
const KEY_TILT = 0.24;
/** Oltre questa distanza dal centro un colpo alla cornice è un colpo al case. */
const FLANK = 1.5;
const SIGNAL_BARS = 8;
/** Molle sottosmorzate: le due antenne oscillano a lungo e a ritmi diversi. */
const EAR_LONG = { stiffness: 190, damping: 3 };
const EAR_SHORT = { stiffness: 330, damping: 4 };
const RATTLE = { stiffness: 1100, damping: 15 };
const EAR_LONG_REST = 0.86;
const EAR_SHORT_REST = -0.52;

// ------------------------------------------------------------------ geometrie proprie

/** Rettangolo con angoli tondi, in senso antiorario. */
function roundRect(w: number, h: number, r: number, steps = 7): Point[] {
  const corners = [[1, -1, -Math.PI / 2], [1, 1, 0], [-1, 1, Math.PI / 2], [-1, -1, Math.PI]] as const;
  return corners.flatMap(([sx, sy, start]) =>
    Array.from({ length: steps + 1 }, (_, i): Point => {
      const a = start + (i / steps) * (Math.PI / 2);
      return [sx * (w / 2 - r) + Math.cos(a) * r, sy * (h / 2 - r) + Math.sin(a) * r];
    }),
  );
}

/** Anello rettangolare smussato alla quota z, con centro spostabile in altezza. */
const chamferRing = (z: number, w: number, h: number, cut: number, cy = 0): Ring =>
  chamferRect(w, h, cut).map(([x, y]) => [x, y + cy, z]);

/** Anello che va da rettangolo (n alto) a cerchio (n = 2): l'imbuto di vetro del tubo. */
const superRing = (z: number, w: number, h: number, n: number, count = 48): Ring =>
  Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [Math.sign(c) * Math.abs(c) ** (2 / n) * (w / 2), Math.sign(s) * Math.abs(s) ** (2 / n) * (h / 2), z];
  });

/**
 * Pelle tesa tra anelli, dal fronte (+Z) al retro. Con gli anelli in ordine inverso la pelle guarda
 * verso l'interno, quindi un case cavo si fa con due loft. `smooth` = superficie continua, altrimenti lamiera.
 */
function loft(rings: readonly Ring[], options: { smooth?: boolean; first?: boolean; last?: boolean } = {}): THREE.BufferGeometry {
  const count = rings[0]!.length;
  const index: number[] = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const front = r * count;
      const back = front + count;
      index.push(back + i, back + j, front + j, back + i, front + j, front + i);
    }
  }
  const last = (rings.length - 1) * count;
  for (let i = 1; i < count - 1; i++) {
    if (options.first) index.push(0, i, i + 1);
    if (options.last) index.push(last, last + i + 1, last + i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(rings.flat(2), 3));
  geometry.setIndex(index);
  const skin = options.smooth ? geometry : geometry.toNonIndexed();
  skin.computeVertexNormals();
  return skin;
}

/** Quota del vetro in un punto (u, v) tra -1 e 1. */
const bulge = (u: number, v: number): number => GLASS_BULGE * (1 - 0.55 * u * u - 0.45 * v * v);

/** Porta un punto del quadrato -1..1 dentro la sagoma ad angoli tondi del vetro. */
function roundCorner(u: number, v: number): Point {
  const m = Math.max(Math.abs(u), Math.abs(v));
  if (m === 0) return [0, 0];
  const s = 1 / (Math.abs(u / m) ** CORNER + Math.abs(v / m) ** CORNER) ** (1 / CORNER);
  return [u * s, v * s];
}

function domedGlass(): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(2, 2, 24, 18);
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < position.count; i++) {
    const [u, v] = roundCorner(position.getX(i), position.getY(i));
    position.setXYZ(i, (u * GLASS_W) / 2, (v * GLASS_H) / 2, bulge(u, v));
    uv.setXY(i, (u * FEED_INSET + 1) / 2, (v * FEED_INSET + 1) / 2);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Riflesso a bordo netto appoggiato sul vetro: una virgola che segue la curva del bordo sinistro. */
function glare(u: number, width: number, v0: number, v1: number): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(1, 1, 2, 18);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const t = position.getY(i) + 0.5;
    const v = v0 + (v1 - v0) * t;
    const x = u + 0.1 * (2 * t - 1) ** 4 + position.getX(i) * width * Math.sin(Math.PI * t) ** 0.6;
    position.setXYZ(i, (x * GLASS_W) / 2, (v * GLASS_H) / 2, bulge(x, v) + 0.006);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Tratto dritto di antenna telescopica, dalla base verso l'alto. */
const rod = (radius: number, length: number, from: number): THREE.BufferGeometry =>
  cylinder(radius, radius, length, 14, 0.008).translate(0, from + length / 2, 0);

// ------------------------------------------------------------------ grafiche stampate

function hazard(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, step: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  for (let i = x - h; i < x + w + h; i += step * 2) {
    ctx.beginPath();
    ctx.moveTo(i, y + h);
    ctx.lineTo(i + step, y + h);
    ctx.lineTo(i + step + h, y);
    ctx.lineTo(i + h, y);
    ctx.fill();
  }
  ctx.restore();
}

/** Scritta che riempie al massimo `max` pixel di larghezza, con la base alla quota `y`. */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, max: number, stretch = 125): void {
  ctx.textBaseline = 'alphabetic';
  setDisplayFont(ctx, size, 900, stretch);
  const width = ctx.measureText(text).width;
  if (width > max) setDisplayFont(ctx, (size * max) / width, 900, stretch);
  ctx.fillText(text, x, y);
}

function keyFace(live: LiveTextures, index: number, active: boolean): THREE.Texture {
  return live.custom(240, 160, (ctx, t) => {
    ctx.fillStyle = t.color(active ? 'accent' : 'chalk');
    ctx.fillRect(0, 0, 240, 160);
    ctx.fillStyle = t.color('ink');
    ctx.textAlign = 'left';
    fitText(ctx, 'CAM', 16, 46, 40, 96);
    ctx.fillRect(16, 60, 96, 12);
    if (active) ctx.fillRect(16, 86, 96, 52);
    ctx.textAlign = 'right';
    fitText(ctx, String(index + 1), 228, 138, 164, 112, 100);
  }).texture;
}

export const createCrtMonitor: ArtifactFactory = ({ kit, live, project, interactSfx, emit }) => {
  // Posa da tre quarti: davanti si legge lo schermo, di lato si vede quanto è profondo.
  kit.root.rotation.set(0.07, -0.13, 0.03);
  kit.root.scale.setScalar(POSE_SCALE);
  kit.root.position.set(0, 0.05, -0.035);

  // ---------------------------------------------------------------- cornice
  const bezel = kit.part('bezel', { at: [0, -0.36, 0.36], explode: [-0.91, -0.24, 1.1], explodeRot: [0, -0.2, 0], anchor: [-1.5, -0.86, 0.3] });
  const frame: Point[] = [[-1.32, -1.12], [0.86, -1.12], [0.86, 1.1], [-1.5, 1.1], [-1.66, 0.94], [-1.66, -0.78]];
  const opening = roundRect(2.1, 1.56, 0.26).map(([x, y]): Point => [x + SCREEN[0], y + SCREEN[1]]);
  bezel.add(extrude(frame, 0.5, 0.05, [opening]), 'chalk');
  // Svasatura scura che accompagna l'occhio dal bordo al vetro.
  bezel.add(extrude(roundRect(2.16, 1.62, 0.28), 0.2, 0.07, [roundRect(2.06, 1.52, 0.27)]), 'rubber', { at: [SCREEN[0], SCREEN[1], 0.1] });
  // Visiera: una palpebra pesante e storta che dà al monitor uno sguardo cattivo.
  const hood: Point[] = [[-0.22, 0], [0.4, -0.1], [0.4, -0.02], [0, 0.17], [-0.22, 0.17]];
  bezel.add(extrude(hood, 2.44, 0.03).rotateY(-Math.PI / 2), 'body', { at: [-0.49, 1.1, 0], rot: [0, 0, -0.045] });
  bezel.add(box(2.5, 0.07, 0.05, 0.015), 'accent', { at: [-0.49, 1.045, 0.43], rot: [0, 0, -0.045] });
  bezel.surface(live.label('CCTV 24H', { bg: 'chalk', fg: 'ink', aspect: 3.6, stretch: 125, weight: 900, fill: 0.66 }), [0.68, 0.19], {
    geometry: new THREE.PlaneGeometry(0.68, 0.19).rotateX(-1.127),
    at: [0.2, 1.186, 0.223],
    rot: [0, 0, -0.045],
    printed: true,
  });
  // Paraspigoli di gomma solo a sinistra: a destra fa da scudo la pulsantiera.
  bezel.add(
    extrude([[-1.74, -0.84], [-1.38, -1.2], [-0.96, -1.2], [-0.96, -1.04], [-1.28, -1.04], [-1.56, -0.76], [-1.56, -0.36], [-1.74, -0.36]], 0.66, 0.03),
    'body',
  );
  for (let i = 0; i < 4; i++) bezel.add(box(0.12, 0.08, 0.4, 0.015), 'accent', { at: [-1.7, 0.62 - i * 0.17, 0] });
  addScrew(bezel, [-1.28, -0.86, 0.26], 0.05);

  // Mento: targa e forza del segnale.
  bezel.surface(
    live.custom(640, 140, (ctx, t) => {
      ctx.fillStyle = t.color('accent');
      ctx.fillRect(0, 0, 640, 140);
      ctx.fillStyle = t.color('ink');
      ctx.textAlign = 'left';
      fitText(ctx, project.title, 24, 106, 104, 590);
    }).texture,
    [1.28, 0.28],
    { at: [-0.54, -0.87, 0.254], printed: true },
  );
  const meter = live.bars(SIGNAL_BARS, 5, { aspect: 2, hot: 'signal' });
  bezel.add(box(0.58, 0.34, 0.06, 0.02), 'rubber', { at: [0.42, -0.87, 0.25] });
  bezel.surface(meter.texture, [0.5, 0.25], { at: [0.42, -0.87, 0.285] });

  // Lampeggiante di registrazione, imbullonato sulla visiera.
  bezel.add(cylinder(0.17, 0.19, 0.07, 24, 0.02), 'rubber', { at: [-1.32, 1.34, -0.02] });
  const tally = bezel.moving('tally', [-1.32, 1.37, -0.02]);
  tally.add(softLathe([[0.125, 0], [0.125, 0.1], [0.1, 0.17], [0.05, 0.205], [0, 0.21]], 24), 'signal', { glow: 1 });

  // ---------------------------------------------------------------- pulsantiera
  // Guarnizione che chiude il case dietro ai tasti.
  bezel.add(extrude([[0.78, -1.04], [1.38, -1.04], [1.56, -0.86], [1.56, 0.86], [1.38, 1.04], [0.78, 1.04]], 0.16, 0.03), 'rubber', { at: [0, 0, -0.17] });
  const column = bezel.moving('column', [1.14, 0.03, 0.08]);
  column.add(extrude([[-0.39, -1.2], [0.24, -1.2], [0.39, -1.05], [0.39, 1.04], [0.16, 1.27], [-0.39, 1.27]], 0.5, 0.04), 'body');
  // Costole sul fianco: la stessa lingua di quelle a sinistra, qui sono la presa per girare il monitor.
  for (let i = 0; i < 4; i++) column.add(box(0.1, 0.09, 0.3, 0.015), 'accent', { at: [0.42, -0.5 - i * 0.17, -0.02] });
  column.surface(
    live.custom(256, 780, (ctx, t) => {
      ctx.fillStyle = t.color('ink');
      ctx.fillRect(0, 0, 256, 780);
      ctx.fillStyle = t.color('accent');
      hazard(ctx, 0, 716, 256, 64, 26);
      ctx.textAlign = 'left';
      fitText(ctx, 'SELECT', 22, 50, 46, 180);
    }).texture,
    [0.72, 2.24],
    { at: [0, 0, 0.254], printed: true },
  );
  const keys = Array.from({ length: CAMS }, (_, i) => {
    const y = 0.72 - i * KEY_PITCH;
    column.add(box(0.56, 0.44, 0.08, 0.03), 'rubber', { at: [0.07, y, 0.25] });
    column.add(box(0.09, 0.32, 0.06, 0.02), 'gunmetal', { at: [-0.28, y, 0.26] });
    const led = column.moving(`led-${i + 1}`, [-0.28, y, 0.29]);
    led.add(box(0.075, 0.29, 0.06, 0.02), 'signal', { glow: 1 });
    const key = column.moving(`cam-${i + 1}`, [0.07, y, KEY_Z]).asControl(`cam-${i + 1}`);
    key.add(extrude([[0, -0.16], [0.23, -0.16], [0.15, 0.16], [0, 0.16]], 0.46, 0.03).rotateY(-Math.PI / 2), 'chalk');
    const place = { at: [0, 0.002, 0.227] as const, rot: [-KEY_TILT, 0, 0] as const };
    const off = key.surface(keyFace(live, i, false), [0.45, 0.31], { ...place, printed: true });
    const on = key.surface(keyFace(live, i, true), [0.45, 0.31], { ...place, boost: 1.1 });
    return { key: key.group, led: led.group, off, on };
  });

  // ---------------------------------------------------------------- tubo catodico
  const crt = kit.part('tube', { at: [SCREEN[0], SCREEN[1] - 0.36, 0.24], explode: [1.4, 0.62, 0.75], explodeRot: [0, -0.42, 0], anchor: [0.3, 0.6, 0.31] });
  const feed = live.crtFeed(project.media?.videoUrl);
  const glass = crt.surface(feed.texture, [GLASS_W, GLASS_H], { geometry: domedGlass(), at: [0, 0, 0.14] });
  // Il riflesso condivide l'id del vetro: niente contorno a china, sembra luce e non un adesivo.
  const glassSeed = glass.geometry.getAttribute('aCel').getY(0);
  for (const shine of [glare(-0.84, 0.08, -0.42, 0.52), glare(-0.835, 0.06, -0.62, -0.52)]) {
    crt.add(shine, 'chalk', { at: [0, 0, 0.14], glow: 1 });
    const cel = shine.getAttribute('aCel');
    for (let i = 0; i < cel.count; i++) cel.setY(i, glassSeed);
  }
  const face = (z: number, grow: number): Ring => superRing(z, GLASS_W + grow, GLASS_H + grow, CORNER);
  // Bordo del vetro: segue la curva della bombatura fino alla fascia.
  const rim = face(0.14, 0).map(([x, y, z]): Ring[number] => [x, y, z + bulge((x / GLASS_W) * 2, (y / GLASS_H) * 2)]);
  crt.add(loft([rim, face(-0.02, 0)], { smooth: true }), 'glass');
  // Fascia antimplosione in acciaio con le quattro orecchie di fissaggio.
  crt.add(loft([face(-0.01, 0.03), face(-0.01, 0.1), face(-0.12, 0.1), face(-0.12, -0.1)]), 'steel');
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    crt.add(box(0.22, 0.2, 0.05, 0.015), 'steel', { at: [x * 1.06, y * 0.79, -0.07], rot: [0, 0, 0.785] });
    addScrew(crt, [x * 1.11, y * 0.84, -0.035], 0.045);
  }
  // Imbuto di vetro grafitato.
  crt.add(
    loft([superRing(-0.12, 2.06, 1.52, 8), superRing(-0.26, 1.72, 1.28, 5), superRing(-0.42, 1.12, 0.92, 3), superRing(-0.54, 0.56, 0.54, 2.2)], { smooth: true, last: true }),
    'gunmetal',
  );
  // Ventosa dell'alta tensione e il suo cavo rosso.
  crt.add(cylinder(0.12, 0.15, 0.06, 18), 'rubber', { at: [0.5, 0.42, -0.31], rot: [-0.9, 0, -0.4] });
  crt.add(tube([[0.52, 0.44, -0.34], [0.72, 0.6, -0.46], [0.7, 0.3, -0.56], [0.4, 0.05, -0.5]], 0.04, 24, 8), 'signal');

  // Giogo di deflessione: esplodendo scivola all'indietro lungo l'asse del tubo.
  const yoke = kit.part('yoke', { at: [SCREEN[0], SCREEN[1] - 0.36, -0.24], explode: [2.32, 0.6, -0.05], explodeRot: [0, -0.42, 0] });
  yoke.add(cylinder(0.34, 0.44, 0.14, 28), 'copper', { rot: FACE_FRONT });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    yoke.add(box(0.1, 0.12, 0.2, 0.015), 'accent', { at: [Math.cos(a) * 0.39, Math.sin(a) * 0.39, -0.01], rot: [0, 0, a] });
  }
  yoke.add(cylinder(0.33, 0.33, 0.04, 28), 'rubber', { at: [0, 0, 0.065], rot: FACE_FRONT });
  yoke.add(torus(0.3, 0.06), 'copper', { at: [0, 0, -0.11] });
  yoke.add(cylinder(0.27, 0.27, 0.07, 28), 'cream', { at: [0, 0, -0.18], rot: FACE_FRONT });
  yoke.add(cylinder(0.13, 0.13, 0.26, 20), 'glass', { at: [0, 0, -0.28], rot: FACE_FRONT });
  yoke.add(cylinder(0.16, 0.16, 0.08, 20), 'signal', { at: [0, 0, -0.41], rot: FACE_FRONT });

  // ---------------------------------------------------------------- case
  const shell = kit.part('shell', { at: [0, -0.36, 0], explode: [0.93, 0.02, -0.9], explodeRot: [0, -0.24, 0], anchor: [1.69, 0.36, -0.08] });
  const can = shell.moving('can');
  const skin = (z: number, grow: number): Ring => chamferRing(z, 3.32 + grow, 2.2 + grow, 0.24);
  can.add(loft([skin(0.14, -0.16), skin(0.14, 0), skin(-0.32, 0)]), 'chalk');
  can.add(loft([chamferRing(-0.71, 2.2, 1.5, 0.2, -0.14), skin(-0.34, -0.2), skin(0.14, -0.16)], { first: true }), 'rubber');
  can.add(loft([skin(-0.3, 0), skin(-0.3, 0.12), skin(-0.44, 0.12), skin(-0.44, 0)]), 'accent');
  can.add(
    loft([skin(-0.42, -0.06), chamferRing(-0.73, 2.34, 1.6, 0.2, -0.16), chamferRing(-0.84, 2.24, 1.5, 0.2, -0.18)], { last: true }),
    'body',
  );
  // Nervature interne: si vedono solo a monitor aperto.
  for (const y of [-0.6, 0.6]) can.add(box(2.9, 0.07, 0.06, 0), 'gunmetal', { at: [0, y, -0.34] });
  for (const x of [-0.9, 0.9]) can.add(box(0.07, 1.8, 0.06, 0), 'gunmetal', { at: [x, 0, -0.36] });
  // Feritoie sui fianchi e sulla parte rastremata.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) can.add(box(0.05, 0.07, 0.34, 0.01), 'body', { at: [side * 1.66, 0.62 - i * 0.13, -0.08] });
    for (let i = 0; i < 5; i++) {
      can.add(box(0.05, 0.62 - i * 0.03, 0.035, 0), 'gunmetal', { at: [side * (1.53 - i * 0.075), -0.08, -0.487 - i * 0.051], rot: [0, side * 0.977, 0] });
    }
  }
  for (let i = 0; i < 9; i++) can.add(box(0.07, 0.04, 0.34, 0), 'rubber', { at: [-0.72 + i * 0.18, 0.855, -0.575], rot: [-0.946, 0, 0] });
  // Retro: presa, connettore antenna e un adesivo che nessuno leggerà mai.
  can.add(box(0.42, 0.3, 0.06, 0.02), 'rubber', { at: [0.7, -0.62, -0.86] });
  can.add(cylinder(0.08, 0.08, 0.09, 16), 'copper', { at: [-0.8, 0.3, -0.87], rot: FACE_FRONT });
  can.surface(live.label('NON VOLTARTI', { bg: 'accent', fg: 'ink', aspect: 3.4, stretch: 125, weight: 900, hazard: true }), [1.1, 0.32], {
    at: [0, 0.1, -0.846],
    rot: [0, Math.PI, 0],
    printed: true,
  });
  // Adesivo a strisce sul fianco destro, il lato da prendere a pugni.
  can.surface(
    live.custom(256, 256, (ctx, t) => {
      ctx.fillStyle = t.color('accent');
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = t.color('ink');
      hazard(ctx, 0, 0, 256, 60, 28);
      hazard(ctx, 0, 196, 256, 60, 28);
      ctx.textAlign = 'center';
      fitText(ctx, 'COLPIRE', 128, 122, 60, 226);
      fitText(ctx, 'QUI', 128, 178, 60, 226);
    }).texture,
    [0.38, 0.46],
    { at: [1.664, -0.26, -0.08], rot: [0, Math.PI / 2, 0], printed: true },
  );
  // Piedi larghi e maniglia da trasporto.
  for (const x of [-1.02, 1.02]) {
    can.add(extrude([[-0.36, -0.1], [0.36, -0.1], [0.46, 0.1], [-0.46, 0.1]], 1.04, 0.03), 'rubber', { at: [x, -1.2, 0.02] });
  }
  can.add(tube([[-1.02, 1, -0.12], [-0.98, 1.32, -0.12], [-0.76, 1.42, -0.12], [-0.26, 1.42, -0.12], [-0.04, 1.32, -0.12], [0, 1, -0.12]], 0.075, 40, 10), 'body');
  can.add(cylinder(0.115, 0.115, 0.46, 18, 0.02), 'accent', { at: [-0.51, 1.42, -0.12], rot: [0, 0, Math.PI / 2] });
  // Manopola di sintonia sul fianco: scatta a ogni cambio canale.
  can.add(cylinder(0.27, 0.27, 0.05, 24, 0.01), 'body', { at: [1.68, -0.78, -0.08], rot: [0, 0, -Math.PI / 2] });
  const dial = shell.moving('dial', [1.76, -0.78, -0.08]);
  dial.add(cylinder(0.19, 0.22, 0.14, 12, 0.03), 'accent', { rot: [0, 0, -Math.PI / 2] });
  dial.add(box(0.05, 0.18, 0.05, 0), 'rubber', { at: [0.07, 0.1, 0] });

  // ---------------------------------------------------------------- scheda logica
  const board = kit.part('board', { at: [0.1, -1.2, -0.1], explode: [1.5, -0.3, 1], explodeRot: [1, 0, 0.04], anchor: [0.1, 0.12, 0.2] });
  board.add(box(2.3, 0.05, 0.9, 0), 'board');
  board.surface(
    live.custom(920, 360, (ctx, t) => {
      ctx.fillStyle = t.color('secondary');
      ctx.fillRect(0, 0, 920, 360);
      // Piste a 45°, disegnate come una metropolitana.
      ctx.strokeStyle = t.color('accent');
      ctx.fillStyle = t.color('accent');
      ctx.lineWidth = 7;
      ctx.lineJoin = 'round';
      for (let i = 0; i < 9; i++) {
        const y = 30 + i * 36;
        const x = 180 + noise(i) * 160;
        const drop = (i - 4) * -14;
        ctx.beginPath();
        ctx.moveTo(26, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x + Math.abs(drop), y + drop);
        ctx.lineTo(900 - noise(i + 9) * 180, y + drop);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(26, y, 9, 0, Math.PI * 2);
        ctx.arc(900 - noise(i + 9) * 180, y + drop, 9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = t.color('chalk');
      ctx.textAlign = 'left';
      fitText(ctx, 'NIGHTSHIFT.PY', 560, 346, 34, 330);
    }).texture,
    [2.26, 0.86],
    { at: [0, 0.0265, 0], rot: [-Math.PI / 2, 0, 0], printed: true },
  );
  // Processore con la macchina a stati, piedinato sui quattro lati.
  board.add(box(0.5, 0.09, 0.5, 0.015), 'rubber', { at: [-0.1, 0.07, 0] });
  for (let i = 0; i < 6; i++) {
    const d = -0.19 + i * 0.076;
    for (const s of [-1, 1]) {
      board.add(box(0.08, 0.04, 0.035, 0), 'steel', { at: [-0.1 + s * 0.28, 0.045, d] });
      board.add(box(0.035, 0.04, 0.08, 0), 'steel', { at: [-0.1 + d, 0.045, s * 0.28] });
    }
  }
  board.surface(live.label('AI', { bg: 'claude', fg: 'ink', aspect: 1, weight: 900, stretch: 125, fill: 0.6 }), [0.36, 0.36], {
    at: [-0.1, 0.119, 0],
    rot: [-Math.PI / 2, 0, 0],
    printed: true,
  });
  // Quattro colonne, quattro animatronici: lo stato di ognuno.
  const states = live.bars(CAMS, 4, { aspect: 1.5, hot: 'signal' });
  board.add(box(0.5, 0.1, 0.36, 0.02), 'body', { at: [0.56, 0.07, -0.16] });
  board.surface(states.texture, [0.42, 0.28], { at: [0.56, 0.124, -0.16], rot: [-Math.PI / 2, 0, 0] });
  for (let i = 0; i < 3; i++) {
    board.add(cylinder(0.08, 0.08, 0.2, 16, 0.015), i === 1 ? 'accent' : 'gemini', { at: [0.42 + i * 0.2, 0.12, 0.24] });
    board.add(cylinder(0.06, 0.06, 0.02, 14, 0), 'steel', { at: [0.42 + i * 0.2, 0.225, 0.24] });
  }
  for (let i = 0; i < 5; i++) board.add(box(0.03, 0.2, 0.4, 0), 'steel', { at: [-1.02 + i * 0.075, 0.12, -0.18] });
  board.add(box(0.36, 0.05, 0.42, 0.01), 'gunmetal', { at: [-0.87, 0.05, -0.18] });
  board.add(box(0.34, 0.08, 0.16, 0.015), 'rubber', { at: [-0.78, 0.06, 0.24] });
  board.add(box(0.14, 0.2, 0.3, 0.02), 'signal', { at: [1.0, 0.12, -0.16] });
  board.add(cylinder(0.1, 0.1, 0.16, 18, 0.02), 'copper', { at: [0.98, 0.1, 0.22] });
  for (let i = 0; i < 9; i++) board.add(box(0.05, 0.06, 0.08, 0), 'copper', { at: [-0.32 + i * 0.075, 0, 0.47] });

  // ---------------------------------------------------------------- antenna
  const antenna = kit.part('antenna', { at: [0.62, 0.79, -0.12], explode: [1.16, 0.28, -0.5], explodeRot: [0, 0, -0.1], anchor: [0.2, 0.05, 0.1] });
  antenna.add(cylinder(0.33, 0.33, 0.06, 28), 'accent', { at: [0, -0.02, 0] });
  antenna.add(hardLathe([[0, 0], [0.29, 0], [0.27, 0.08], [0.16, 0.17], [0, 0.19]], 28), 'body');
  antenna.add(torus(0.17, 0.03), 'steel', { at: [0.02, 0.34, -0.06], rot: [0, 0.3, 0] });
  const longEar = antenna.moving('ear-long', [-0.06, 0.14, 0.02]);
  longEar.add(rod(0.055, 0.4, 0), 'steel').add(rod(0.04, 0.32, 0.38), 'chalk').add(rod(0.028, 0.22, 0.68), 'steel');
  longEar.add(new THREE.SphereGeometry(0.08, 18, 12), 'accent', { at: [0, 0.93, 0] });
  // L'altra è stata piegata e riparata col nastro.
  const shortEar = antenna.moving('ear-short', [0.09, 0.14, 0.02]);
  shortEar.add(rod(0.055, 0.34, 0), 'steel').add(rod(0.038, 0.36, 0), 'chalk', { at: [0, 0.33, 0], rot: [0, 0, -0.62] });
  shortEar.add(cylinder(0.078, 0.078, 0.13, 12, 0.015), 'signal', { at: [0.015, 0.33, 0], rot: [0, 0, -0.3] });
  shortEar.add(new THREE.SphereGeometry(0.075, 18, 12), 'accent', { at: [Math.sin(0.62) * 0.38, 0.33 + Math.cos(0.62) * 0.38, 0] });

  const parts = kit.finish();
  const origin = (partId: string): number => parts.find((part) => part.id === partId)?.object.position.x ?? 0;

  // ---------------------------------------------------------------- comportamento
  const presses = keys.map(() => new Spring(SPRINGS.control));
  const tuning = new Spring(SPRINGS.eject);
  const earLong = new Spring(EAR_LONG);
  const earShort = new Spring(EAR_SHORT);
  const rattle = new Spring(RATTLE);
  const signal = new Float32Array(SIGNAL_BARS);
  const moods = new Float32Array(CAMS);
  let active = 0;
  let twitch = 0;

  const latch = (index: number): void => {
    active = index;
    keys.forEach(({ led, off, on }, i) => {
      const lit = i === index;
      led.visible = lit;
      on.visible = lit;
      off.visible = !lit;
      presses[i]!.target = lit ? 1 : 0;
    });
    tuning.target = index * -0.7;
  };
  const wobble = (strength: number): void => {
    earLong.kick(strength);
    earShort.kick(strength * -1.25);
  };
  const reset = (): void => {
    latch(0);
    presses.forEach((press) => press.snap(press.target));
    tuning.snap(tuning.target);
    for (const spring of [earLong, earShort, rattle]) spring.snap(0);
    // Il segnale si aggancia mentre il monitor entra in scena.
    feed.setChannel(0);
    feed.glitch(0.45);
  };
  reset();

  return {
    type: 'crt-monitor',
    root: kit.root,
    parts,
    controls: keys.map((_, i) => ({ id: `cam-${i + 1}`, partId: 'bezel', label: `CAM-0${i + 1}`, kind: 'press' as const })),
    update({ dt, time, tick12, onTwos, audio, explode, reducedMotion }: ArtifactFrame) {
      feed.update(dt, time, tick12);
      for (let i = 0; i < CAMS; i++) keys[i]!.key.position.z = KEY_Z - presses[i]!.step(dt) * KEY_TRAVEL;
      dial.group.rotation.x = tuning.step(dt);
      const jolt = rattle.step(dt);
      can.group.position.x = jolt;
      can.group.rotation.z = jolt * 0.4;
      longEar.group.rotation.z = EAR_LONG_REST + earLong.step(dt) + twitch;
      shortEar.group.rotation.z = EAR_SHORT_REST + earShort.step(dt) - twitch;
      if (!onTwos) return;

      if (!reducedMotion) twitch = audio.live ? audio.high * 0.12 * (tick12 % 2 ? 1 : -1) : Math.round(Math.sin(time * 1.7) * 2) * 0.012;
      tally.setGlow(tick12 % 12 < 7 ? 1 : 0);
      // Più l'antenna balla, meno segnale arriva.
      const reception = clamp(1 - Math.abs(earLong.value) * 4, 0.1, 1);
      for (let i = 0; i < SIGNAL_BARS; i++) {
        const idle = 0.32 + 0.5 * noise(i * 7 + active * 31 + Math.floor(tick12 / 3));
        signal[i] = (audio.live ? (audio.spectrum[i * 2] ?? 0) * 1.2 : idle) * reception;
      }
      meter.draw(signal);
      if (explode < 0.02) return;
      for (let i = 0; i < CAMS; i++) moods[i] = Math.ceil(noise(i * 13 + Math.floor(tick12 / (14 + i * 5))) * 4) / 4;
      states.draw(moods);
    },
    onControl(id, phase) {
      const index = Number(id.slice(-1)) - 1;
      const press = presses[index];
      if (phase === 'up' || !press) return;
      latch(index);
      // Il dito spinge oltre lo scatto, poi il tasto torna sulla tacca.
      press.kick(9);
      feed.setChannel(index);
      emit({ type: 'sfx', id: interactSfx, rate: 0.94 + index * 0.04 });
      emit({ type: 'tap', strength: 0.35 });
    },
    onPartClick(partId, local) {
      const x = local.x - origin(partId);
      // Anche i bordi esterni della cornice contano come fianco del monitor.
      if (partId === 'shell' || (partId === 'bezel' && Math.abs(x) > FLANK)) {
        const side = Math.sign(x) || 1;
        feed.glitch(0.5);
        wobble(side * 6.5);
        rattle.kick(side * -2.2);
        emit({ type: 'sfx', id: 'crt_hit' });
        emit({ type: 'impact', strength: 1, partId: 'shell' });
        emit({ type: 'spin', yaw: side * 10, pitch: 1.5 });
        return;
      }
      emit({ type: 'sfx', id: 'part_tap' });
      if (partId === 'antenna') {
        wobble(x > 0 ? 5 : -5);
        feed.glitch(0.3);
      } else if (partId === 'tube') feed.glitch(0.18);
      emit({ type: 'tap', strength: partId === 'antenna' ? 0.4 : 0.7 });
    },
    onLeave: reset,
    dispose: () => kit.dispose(),
  };
};
