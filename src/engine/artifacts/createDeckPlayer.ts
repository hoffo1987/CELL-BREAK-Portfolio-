import type { LabelInk, LiveTextures } from '../liveTextures';
import { setDisplayFont } from '../liveTextures';
import { clamp, Spring, SPRINGS } from '../physics';
import { addScrew, box, chamferRect, circlePoints, cylinder, extrude, FACE_FRONT, type SolidGroup, torus, tube } from './kit';
import type { ArtifactFactory, ArtifactFrame } from './types';

/** ROSTER DECK: lettore portatile a cartucce, metà console tascabile e metà mangianastri. */

type Point = [number, number];

const EJECT_TRAVEL = 0.73;
const KEY_TRAVEL = 0.11;
const BARS = 16;
/** Centro della cartuccia e del vano: tutto il lato sinistro è allineato qui. */
const BAY_X = -0.61;
const CART_Y = 0.68;
const REEL: Point = [1, -0.94];
/** Lo smusso di `extrude` allarga il profilo: i tasti si appoggiano oltre questa quota. */
const KEY_BEVEL = 0.025;
const KEY_FACE = 0.19;

/** Sagoma della scocca. Con `bay` il vano cartuccia è scavato, senza è il guscio posteriore pieno. */
function shellOutline(bay: boolean): Point[] {
  const corner = Array.from({ length: 11 }, (_, i): Point => {
    const a = -Math.PI / 2 + (i / 10) * (Math.PI / 2);
    return [REEL[0] + Math.cos(a) * 0.55, REEL[1] + Math.sin(a) * 0.55];
  });
  // Dietro la cartuccia il guscio scende con un gradino netto, come davanti.
  const slot: Point[] = bay ? [[0.16, 0], [-1.38, 0], [-1.38, 0.62]] : [[-0.08, 0.62]];
  return [
    [-1.55, -1.25],
    [-1.31, -1.49],
    ...corner,
    [1.55, 0.6],
    [1.45, 0.7],
    [0.62, 0.7],
    [0.46, 0.86],
    [0.16, 0.86],
    ...slot,
    [-1.47, 0.62],
    [-1.55, 0.52],
  ];
}

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** Settore di corona circolare: le tre finestre della bobina. */
function sector(inner: number, outer: number, from: number, to: number, steps = 8): Point[] {
  const arc = (r: number, a0: number, a1: number): Point[] =>
    Array.from({ length: steps + 1 }, (_, i): Point => {
      const a = a0 + ((a1 - a0) * i) / steps;
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
  return [...arc(outer, from, to), ...arc(inner, to, from)];
}

// ------------------------------------------------------------------ carta del roster

const CARD_W = 768;
const CARD_H = 504;

function poly(ctx: CanvasRenderingContext2D, fill: string, points: readonly number[]): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i]!, points[i + 1]!);
  ctx.closePath();
  ctx.fill();
}

type Bust = (ctx: CanvasRenderingContext2D, dark: string, light: string, pop: string) => void;

/** Cinque ruoli, cinque sagome: si riconoscono dal solo contorno. Origine sotto il mento, y verso il basso. */
const BUSTS: readonly Bust[] = [
  // Il mago: cappello a punta piegata, sguardo sotto la tesa.
  (ctx, dark, light, pop) => {
    poly(ctx, dark, [-78, 190, -66, 62, -24, 34, 24, 34, 66, 62, 78, 190]);
    poly(ctx, dark, [-34, -40, 34, -40, 28, 22, 0, 46, -28, 22]);
    poly(ctx, dark, [-96, -26, -44, -58, -30, -128, 6, -186, 74, -196, 40, -150, 42, -62, 96, -30, 40, -18, -40, -16]);
    poly(ctx, pop, [-41, -72, 42, -78, 42, -60, -44, -54]);
    poly(ctx, light, [-24, -4, -6, 2, -8, 10, -22, 6]);
    poly(ctx, light, [24, -4, 6, 2, 8, 10, 22, 6]);
  },
  // Il robot: testa squadrata, antenna, visore unico.
  (ctx, dark, light, pop) => {
    poly(ctx, dark, [-92, 190, -92, 66, -66, 44, 66, 44, 92, 66, 92, 190]);
    poly(ctx, dark, [-46, -78, 46, -78, 54, -62, 54, 22, 34, 44, -34, 44, -54, 22, -54, -62]);
    poly(ctx, dark, [22, -78, 30, -138, 38, -138, 36, -78]);
    poly(ctx, dark, [-68, -46, -54, -46, -54, 4, -68, 4]);
    poly(ctx, dark, [68, -46, 54, -46, 54, 4, 68, 4]);
    ctx.fillStyle = pop;
    ctx.beginPath();
    ctx.arc(34, -146, 15, 0, Math.PI * 2);
    ctx.fill();
    poly(ctx, light, [-38, -42, 40, -42, 30, -14, -30, -14]);
    poly(ctx, light, [-18, 92, 18, 92, 0, 122]);
  },
  // Il capitano: ciuffo tutto da un lato, benda sull'occhio, sciarpa al vento.
  (ctx, dark, light, pop) => {
    poly(ctx, pop, [18, 40, 128, 8, 104, 38, 150, 52, 20, 82]);
    poly(ctx, dark, [-100, 210, -88, 74, -38, 38, 38, 38, 88, 74, 100, 210]);
    poly(ctx, dark, [-38, -58, 38, -58, 34, 14, 2, 46, -34, 14]);
    poly(ctx, dark, [-42, 6, -54, -40, -46, -86, -14, -122, 34, -140, 98, -136, 66, -112, 112, -92, 72, -78, 100, -46, 58, -46, 66, -14, 40, 0, 36, -44, -34, -50]);
    poly(ctx, pop, [-44, 40, 44, 34, 58, 62, 0, 82, -58, 66]);
    poly(ctx, light, [-46, -62, -40, -70, 42, -14, 38, -4]);
    poly(ctx, light, [2, -26, 36, -20, 32, 4, 14, 10]);
    poly(ctx, light, [-30, -18, -5, -8, -9, 3, -28, -4]);
  },
  // Il colosso: spalle enormi, corna, testa piccola.
  (ctx, dark, light, pop) => {
    poly(ctx, dark, [-116, 190, -112, 34, -72, 2, 72, 2, 112, 34, 116, 190]);
    poly(ctx, dark, [-34, -58, 34, -58, 40, -8, 26, 28, -26, 28, -40, -8]);
    poly(ctx, dark, [-34, -52, -72, -58, -88, -106, -78, -132, -60, -88, -28, -76]);
    poly(ctx, dark, [34, -52, 72, -58, 88, -106, 78, -132, 60, -88, 28, -76]);
    poly(ctx, light, [-26, -30, -4, -22, -6, -14, -24, -20]);
    poly(ctx, light, [26, -30, 4, -22, 6, -14, 24, -20]);
    poly(ctx, pop, [-22, 6, 22, 6, 16, 16, -16, 16]);
    poly(ctx, light, [-58, 58, -26, 40, -26, 54, -58, 74]);
    poly(ctx, light, [58, 58, 26, 40, 26, 54, 58, 74]);
  },
  // La sprinter: coda alta, cuffie, mento in su.
  (ctx, dark, light, pop) => {
    poly(ctx, dark, [30, -92, 92, -126, 104, -64, 84, 20, 100, 78, 58, 44, 54, -34]);
    poly(ctx, dark, [-74, 190, -62, 70, -20, 40, 20, 40, 62, 70, 74, 190]);
    poly(ctx, dark, [-40, -64, -18, -100, 28, -104, 46, -64, 38, 14, 4, 46, -32, 18]);
    poly(ctx, dark, [-52, -26, -34, -96, 30, -112, 10, -66, -26, -48]);
    poly(ctx, pop, [26, -52, 56, -52, 60, -10, 28, -8]);
    poly(ctx, pop, [-14, -118, 20, -122, 44, -92, 46, -52, 34, -52, 30, -86, 14, -108, -12, -106]);
    poly(ctx, light, [-30, -22, -8, -14, -10, -4, -28, -8]);
    poly(ctx, light, [20, -24, 4, -14, 8, -4, 20, -10]);
  },
];

interface Slot {
  bg: LabelInk;
  pop: LabelInk;
  /** Quota di larghezza del pannello: il capitano ne prende di più. */
  span: number;
  scale: number;
}

const SLOTS: readonly Slot[] = [
  { bg: 'gemini', pop: 'signal', span: 0.18, scale: 1.14 },
  { bg: 'chalk', pop: 'signal', span: 0.18, scale: 1.12 },
  { bg: 'accent', pop: 'signal', span: 0.28, scale: 1.3 },
  { bg: 'claude', pop: 'chalk', span: 0.18, scale: 1.14 },
  { bg: 'gpt', pop: 'chalk', span: 0.18, scale: 1.18 },
];

function paintRosterCard(ctx: CanvasRenderingContext2D, live: LiveTextures): void {
  const ink = live.color('ink');
  const chalk = live.color('chalk');
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // Cinque pannelli inclinati, tagliati come una schermata di selezione.
  const top = 104;
  const bottom = CARD_H - 14;
  const lean = 58;
  const gap = 10;
  let x = -lean + 6;
  const usable = CARD_W + lean - 12;
  SLOTS.forEach((slot, i) => {
    const w = usable * slot.span - gap;
    const panel = [x + lean, top, x + lean + w, top, x + w, bottom, x, bottom];
    ctx.save();
    ctx.beginPath();
    for (let p = 0; p < panel.length; p += 2) ctx.lineTo(panel[p]!, panel[p + 1]!);
    ctx.clip();
    ctx.fillStyle = live.color(slot.bg);
    ctx.fillRect(x, top, w + lean, bottom - top);
    // Raggi piatti dietro la testa: due toni, nessuna sfumatura.
    ctx.fillStyle = slot.bg === 'chalk' ? 'rgb(0 0 0 / 0.1)' : 'rgb(255 255 255 / 0.24)';
    const cx = x + (w + lean) / 2;
    for (let r = 0; r < 9; r++) {
      const a = (r / 9) * Math.PI * 2 + i * 0.3;
      ctx.beginPath();
      ctx.moveTo(cx, 290);
      ctx.lineTo(cx + Math.cos(a) * 520, 290 + Math.sin(a) * 520);
      ctx.lineTo(cx + Math.cos(a + 0.32) * 520, 290 + Math.sin(a + 0.32) * 520);
      ctx.fill();
    }
    ctx.translate(cx - 6, 336);
    ctx.scale(slot.scale, slot.scale);
    BUSTS[i]!(ctx, ink, chalk, live.color(slot.pop));
    ctx.restore();
    // Zoccolo a tinta piena: senza, i busti neri si fondono in un'unica macchia.
    const foot = bottom - 34;
    const shift = (lean * 34) / (bottom - top);
    poly(ctx, live.color(slot.bg), [x + shift, foot, x + w + shift, foot, x + w, bottom, x, bottom]);
    x += w + gap;
  });

  // Testata: titolo a tutta larghezza e bollo rosso con il numero di giocatori.
  poly(ctx, chalk, [0, 0, CARD_W, 0, CARD_W, 92, 0, 92]);
  poly(ctx, live.color('signal'), [CARD_W - 190, 0, CARD_W, 0, CARD_W, 92, CARD_W - 214, 92]);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = ink;
  setDisplayFont(ctx, 82, 900, 150);
  const title = ctx.measureText('ROSTER').width;
  ctx.save();
  ctx.translate(22, 76);
  ctx.scale(Math.min(1.25, 508 / title), 1);
  ctx.fillText('ROSTER', 0, 0);
  ctx.restore();
  ctx.fillStyle = chalk;
  ctx.textAlign = 'center';
  setDisplayFont(ctx, 72, 900, 125);
  ctx.fillText('5P', CARD_W - 100, 72);
}

/** Targhetta adesiva con il nome su due righe a filo. */
function paintBadge(ctx: CanvasRenderingContext2D, live: LiveTextures): void {
  ctx.fillStyle = live.color('ink');
  ctx.fillRect(0, 0, 384, 224);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  setDisplayFont(ctx, 100, 900, 125);
  for (const [text, y, ink] of [['ROSTER', 102, 'chalk'], ['DECK', 194, 'accent']] as const) {
    ctx.save();
    ctx.translate(18, y);
    ctx.scale((text === 'DECK' ? 244 : 348) / ctx.measureText(text).width, 1);
    ctx.fillStyle = live.color(ink);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }
  poly(ctx, live.color('signal'), [296, 122, 366, 122, 350, 194, 280, 194]);
}

// ------------------------------------------------------------------ artefatto

export const createDeckPlayer: ArtifactFactory = ({ kit, live, interactSfx, emit }) => {
  // ---------------------------------------------------------------- cartuccia
  const cartridge = kit.part('cartridge', {
    at: [BAY_X, CART_Y, 0.13],
    explode: [-0.34, 0.5, 0.12],
    explodeRot: [0, 0, 0.09],
    anchor: [-0.5, 0.42, 0.2],
  });
  const cart = cartridge.moving('cart');
  cart.add(extrude([[-0.68, -0.63], [0.68, -0.63], [0.68, 0.26], [-0.68, 0.26]], 0.4, 0.05), 'accent');
  // Testa più spessa del corpo, con l'angolo tagliato che ne indica il verso.
  cart.add(extrude([[-0.7, 0.33], [0.7, 0.33], [0.7, 0.42], [0.47, 0.64], [-0.62, 0.64], [-0.7, 0.56]], 0.48, 0.045), 'chalk');
  for (let i = 0; i < 7; i++) {
    cart.add(box(0.062, 0.21, 0.09, 0.012), 'rubber', { at: [-0.52 + i * 0.115, 0.485, 0.225], rot: [0, 0, -0.3] });
    cart.add(box(0.062, 0.21, 0.09, 0.012), 'rubber', { at: [-0.52 + i * 0.115, 0.485, -0.225], rot: [0, 0, 0.3] });
  }
  cart.add(extrude([[0.34, 0.56], [0.48, 0.56], [0.41, 0.42]], 0.03, 0.005), 'signal', { at: [0, 0, 0.25] });
  cart.add(box(1.36, 0.9, 0.05, 0.02), 'body', { at: [0, -0.2, 0.195] });
  cart.surface(live.custom(CARD_W, CARD_H, paintRosterCard).texture, [1.28, 0.84], { at: [0, -0.2, 0.2225], printed: true });
  // Retro: etichetta e feritoie.
  cart.surface(live.label('TEAM CARTRIDGE', { bg: 'ink', fg: 'chalk', aspect: 5, weight: 900, stretch: 125, fill: 0.5 }), [1, 0.2], { at: [0, 0.11, -0.204], rot: [0, Math.PI, 0], printed: true });
  for (let i = 0; i < 4; i++) cart.add(box(0.9, 0.05, 0.03, 0), 'body', { at: [0, -0.18 - i * 0.1, -0.2] });
  for (const side of [-1, 1]) cart.add(box(0.05, 0.46, 0.2, 0.012), 'body', { at: [side * 0.73, -0.06, 0] });
  // Contatti: si vedono solo a cartuccia fuori.
  cart.add(box(1.02, 0.12, 0.14, 0.01), 'board', { at: [0, -0.72, 0] });
  for (let i = 0; i < 9; i++) cart.add(box(0.06, 0.09, 0.02, 0), 'copper', { at: [-0.44 + i * 0.11, -0.73, 0.075] });

  // ---------------------------------------------------------------- scocca
  const shell = kit.part('shell', { explode: [0, 0, -0.1], anchor: [-0.72, -1.36, 0.39] });
  const windows: Point[][] = [
    // Angoli tagliati come la cornice dello schermo, altrimenti spuntano ai suoi lati.
    chamferRect(1.66, 0.74, 0.11).map(([x, y]): Point => [x + BAY_X, y - 0.5]),
    rect(0.36, -0.41, 1.46, 0.6),
    circlePoints(0.47, 36, REEL[0], REEL[1]),
  ];
  shell.add(extrude(shellOutline(true), 0.2, 0.04, windows), 'chalk', { at: [0, 0, 0.26] });
  shell.add(extrude(shellOutline(true), 0.28, 0.008), 'body', { at: [0, 0, 0.02] });
  shell.add(extrude(shellOutline(true), 0.07, 0.03), 'accent', { at: [0, 0, 0.03] });
  shell.add(extrude(shellOutline(false), 0.3, 0.05), 'secondary', { at: [0, 0, -0.27] });

  // Spalla destra a contrasto: incornicia i tasti e scende ad abbracciare la bobina.
  const hug = Array.from({ length: 13 }, (_, i): Point => {
    const a = 2.68 - (i / 12) * (2.68 - 0.46);
    return [REEL[0] + Math.cos(a) * 0.49, REEL[1] + Math.sin(a) * 0.49];
  });
  shell.add(extrude([[0.26, -0.56], [0.42, -0.72], ...hug, [1.535, -0.72], [1.535, 0.59], [1.44, 0.685], [0.61, 0.685], [0.45, 0.845], [0.26, 0.845]], 0.05, 0.012, [rect(0.35, -0.4, 1.465, 0.605)]), 'secondary', { at: [0, 0, 0.365] });

  // Blocco di colore sull'angolo in basso: qui sta l'altoparlante.
  shell.add(extrude([[-1.53, -1.24], [-1.3, -1.47], [-0.62, -1.47], [-0.38, -0.98], [-1.53, -0.98]], 0.05, 0.012), 'accent', { at: [0, 0, 0.365] });
  shell.add(extrude([[-0.55, -1.47], [-0.45, -1.47], [-0.21, -0.98], [-0.31, -0.98]], 0.04, 0.008), 'secondary', { at: [0, 0, 0.365] });
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 7 - row; col++) {
      shell.add(cylinder(0.042, 0.042, 0.03, 14, 0), 'rubber', { at: [-1.36 + col * 0.13 + row * 0.03, -1.07 - row * 0.13, 0.385], rot: FACE_FRONT });
    }
  }
  shell.surface(live.custom(384, 224, paintBadge).texture, [0.57, 0.3325], { at: [0.115, -1.18, 0.3615], printed: true });
  addScrew(shell, [-1.47, 0.05, 0.37], 0.045);
  addScrew(shell, [0.44, -1.425, 0.37], 0.045);
  addScrew(shell, [0.5, 0.69, 0.4], 0.04);
  addScrew(shell, [1.43, -0.58, 0.4], 0.04);

  // Fondo del vano con il connettore dorato.
  shell.add(box(1.5, 0.05, 0.3, 0), 'rubber', { at: [BAY_X, 0.0, 0.05] });
  for (let i = 0; i < 9; i++) shell.add(box(0.05, 0.07, 0.03, 0), 'copper', { at: [BAY_X - 0.44 + i * 0.11, 0.05, 0.16] });

  // Interno: visibile solo nella vista esplosa.
  shell.add(box(1.6, 0.68, 0.03, 0), 'board', { at: [BAY_X, -0.5, 0.17] });
  shell.add(box(0.42, 0.34, 0.06, 0.012), 'rubber', { at: [-0.95, -0.46, 0.2] });
  shell.add(box(0.24, 0.2, 0.05, 0.01), 'gunmetal', { at: [-0.35, -0.34, 0.2] });
  for (let i = 0; i < 6; i++) shell.add(box(0.05, 0.1, 0.03, 0), 'copper', { at: [-1.1 + i * 0.062, -0.7, 0.19] });
  for (let i = 0; i < 4; i++) shell.add(box(0.5, 0.018, 0.012, 0), 'copper', { at: [-0.3, -0.56 - i * 0.05, 0.19] });
  shell.add(cylinder(0.07, 0.07, 0.14, 16, 0.01), 'copper', { at: [0.02, -0.36, 0.24], rot: FACE_FRONT });
  shell.add(cylinder(0.05, 0.05, 0.12, 16, 0.01), 'signal', { at: [0.02, -0.6, 0.23], rot: FACE_FRONT });
  shell.add(box(1.04, 0.94, 0.02, 0), 'gunmetal', { at: [0.91, 0.095, 0.165] });
  for (const y of [0.345, -0.115]) {
    // Interruttori meccanici con lo stelo a croce, uno per tasto.
    shell.add(box(0.34, 0.32, 0.07, 0.02), 'rubber', { at: [0.91, y, 0.2] });
    shell.add(box(0.24, 0.22, 0.05, 0.015), y > 0 ? 'signal' : 'accent', { at: [0.91, y, 0.25] });
    shell.add(box(0.13, 0.045, 0.06, 0), 'chalk', { at: [0.91, y, 0.29] });
    shell.add(box(0.045, 0.13, 0.06, 0), 'chalk', { at: [0.91, y, 0.29] });
    for (const x of [0.5, 0.58, 1.24, 1.32]) shell.add(box(0.045, 0.26, 0.02, 0), 'copper', { at: [x, y, 0.18] });
  }
  shell.add(cylinder(0.12, 0.16, 0.1, 20, 0.01), 'steel', { at: [REEL[0], REEL[1], 0.2], rot: FACE_FRONT });

  // Fianco destro: rotella del volume zigrinata e feritoie.
  const knurl = Array.from({ length: 48 }, (_, i): Point => {
    const a = (i / 48) * Math.PI * 2;
    const r = i % 4 < 2 ? 0.25 : 0.215;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  shell.add(extrude(knurl, 0.15, 0.012), 'gunmetal', { at: [1.44, 0.1, -0.03] });
  for (let i = 0; i < 4; i++) shell.add(box(0.03, 0.05, 0.2, 0), 'rubber', { at: [1.6, -0.36 - i * 0.1, -0.27] });

  // Retro: clip da cintura, pannello avvitato e adesivo. L'artefatto si può girare del tutto.
  shell.add(extrude(chamferRect(1.36, 1.02, 0.14), 0.05, 0.015), 'body', { at: [-0.74, -0.02, -0.43] });
  for (let i = 0; i < 4; i++) shell.add(box(0.36, 0.05, 0.03, 0), 'rubber', { at: [-1.14, 0.28 - i * 0.1, -0.46] });
  shell.add(extrude([[0, 0.42], [0.1, 0.5], [0.17, 0.46], [0.13, -0.5], [0.2, -0.62], [0.14, -0.64], [0.06, -0.52], [0.08, 0.36], [0, 0.32]], 0.42, 0.012), 'accent', { at: [-0.52, -0.02, -0.45], rot: [0, Math.PI / 2, 0] });
  shell.add(box(0.2, 0.3, 0.03, 0.01), 'chalk', { at: [-0.52, 0.06, -0.605] });
  for (const [x, y] of [[-1.32, 0.38], [-0.16, 0.38], [-1.32, -0.42]] as const) shell.add(cylinder(0.045, 0.045, 0.04, 12, 0.006), 'steel', { at: [x, y, -0.465], rot: FACE_FRONT });
  shell.surface(live.label('CO-OP READY', { bg: 'signal', fg: 'chalk', aspect: 4.6, weight: 900, stretch: 125, fill: 0.62 }), [0.92, 0.2], { at: [-0.86, -1.02, -0.4215], rot: [0, Math.PI, 0.06], printed: true });

  // Sede del pacco batteria: resta nascosta nel guscio cavo finché l'artefatto non si esplode.
  shell.add(extrude(chamferRect(1.2, 0.76, 0.1), 0.03, 0.008), 'body', { at: [0.72, -0.6, -0.432] });
  for (const y of [-0.3, -0.6, -0.9]) for (const side of [-1, 1]) shell.add(box(0.1, 0.16, 0.02, 0), 'copper', { at: [0.72 + side * 0.48, y, -0.452] });
  shell.add(box(0.5, 0.05, 0.02, 0), 'signal', { at: [0.72, -0.6, -0.452] });

  // Ganci che trattengono la cartuccia: si spalancano con EJECT.
  const latches = ([[-1.47, 0.3, 1], [0.31, 0.42, -1]] as const).map(([x, y, side], i) => {
    const latch = shell.moving(`latch-${i}`, [x, y, 0.42]);
    const hook: Point[] = [[-0.07, -0.08], [0.07, -0.08], [0.07, 0.2], [0.19, 0.24], [0.19, 0.34], [-0.02, 0.34], [-0.07, 0.28]];
    latch.add(extrude(hook.map(([px, py]): Point => [px * side, py]), 0.1, 0.018), 'steel');
    latch.add(cylinder(0.055, 0.055, 0.14, 16, 0.01), 'signal', { rot: FACE_FRONT });
    return latch.group;
  });

  // Ascensore: carrello e due molle vere, compresse quando la cartuccia è dentro.
  const carriage = shell.moving('carriage', [BAY_X, 0, 0.13]);
  carriage.add(box(1.16, 0.09, 0.26, 0.015), 'gunmetal', { at: [0, -0.06, 0] });
  carriage.add(box(0.3, 0.05, 0.02, 0), 'signal', { at: [0, -0.06, 0.135] });
  const coils = shell.moving('coils', [BAY_X, -0.02, 0.13]);
  for (const side of [-1, 1]) {
    const turns = 4;
    const helix = Array.from({ length: turns * 8 + 1 }, (_, i): [number, number, number] => {
      const a = (i / 8) * Math.PI * 2;
      return [side * 0.38 + Math.cos(a) * 0.13, (i / (turns * 8)) * (EJECT_TRAVEL - 0.08), Math.sin(a) * 0.11];
    });
    coils.add(tube(helix, 0.036, turns * 16, 7), 'chalk');
    // Stelo telescopico al centro della molla.
    coils.add(cylinder(0.045, 0.045, EJECT_TRAVEL - 0.1, 12, 0), 'accent', { at: [side * 0.38, (EJECT_TRAVEL - 0.1) / 2, 0] });
  }

  // ---------------------------------------------------------------- schermo
  const screen = kit.part('screen', { at: [BAY_X, -0.5, 0.3], explode: [-1.06, -0.22, 0.62], explodeRot: [0, 0.1, 0.03], anchor: [-0.7, 0.08, 0.16] });
  const displayX = -0.115;
  // La cornice poggia sulla scocca e lo schermo resta incassato: è lì che nasce l'ombra a china.
  const frame = extrude(chamferRect(1.62, 0.72, 0.09), 0.17, 0.025, [rect(displayX - 0.64, -0.31, displayX + 0.64, 0.285), rect(0.555, -0.31, 0.745, 0.285)]);
  screen.add(frame, 'body', { at: [0, 0, 0.145] });
  screen.add(box(1.54, 0.62, 0.23, 0), 'rubber', { at: [0, 0, 0.045] });
  const spectrum = live.bars(BARS, 9, { aspect: 2.24, hot: 'chalk' });
  screen.surface(spectrum.texture, [1.24, 0.555], { at: [displayX, -0.0125, 0.165] });
  // Palpebra parasole, il ciglio dello schermo.
  screen.add(extrude([[-0.83, 0.3], [0.83, 0.3], [0.74, 0.39], [-0.74, 0.39]], 0.24, 0.02), 'accent', { at: [0, 0, 0.18] });
  // Cinque spie, una per membro del roster: si passano il turno a tempo.
  const LAMPS: readonly LabelInk[] = ['gemini', 'chalk', 'accent', 'claude', 'gpt'];
  let turn = 2;
  const paintLamps = (ctx: CanvasRenderingContext2D, textures: LiveTextures): void => {
    ctx.fillStyle = '#0B0D12';
    ctx.fillRect(0, 0, 64, 224);
    // Gira dentro update(): niente array né closure.
    for (let i = 0; i < LAMPS.length; i++) {
      const y = i * 41;
      ctx.globalAlpha = i === turn ? 1 : 0.34;
      ctx.fillStyle = textures.color(LAMPS[i]!);
      ctx.beginPath();
      ctx.moveTo(12, y + 14);
      ctx.lineTo(56, y + 8);
      ctx.lineTo(52, y + 36);
      ctx.lineTo(8, y + 42);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
  const lamps = live.custom(64, 224, paintLamps, true);
  screen.surface(lamps.texture, [0.159, 0.555], { at: [0.65, -0.0125, 0.165] });

  // ---------------------------------------------------------------- tasti
  const controls = kit.part('controls', { at: [0.91, 0.1, 0.36], explode: [1.02, -0.32, 0.6], explodeRot: [0, -0.12, -0.03], anchor: [0.42, 0.24, 0.2] });
  controls.add(box(1.02, 0.92, 0.05, 0.01), 'rubber', { at: [0, 0, -0.15] });
  for (const side of [-1, 1]) for (const y of [-0.28, 0.28]) controls.add(box(0.1, 0.12, 0.09, 0.01), 'steel', { at: [side * 0.38, y, -0.2] });

  // Tasto da mangianastri: smusso in luce, faccia piatta, labbro in ombra. Tre toni per tre facce.
  const makeKey = (id: string, y: number, h: number, slot: 'accent' | 'signal'): SolidGroup => {
    const key = controls.moving(id, [0, y, 0]).asControl(id);
    const profile: Point[] = [[-0.12, -h / 2], [0.11, -h / 2], [KEY_FACE, -h / 2 + 0.085], [KEY_FACE, h / 2 - 0.05], [0.11, h / 2], [-0.12, h / 2]];
    key.add(extrude(profile, 0.98, KEY_BEVEL), slot, { rot: [0, -Math.PI / 2, 0], glow: id === 'play' ? 1 : 0 });
    return key;
  };
  /** Appoggia un dettaglio sulla faccia del tasto. */
  const onKey = (x: number, y: number, lift: number): { at: [number, number, number] } => ({ at: [x, y + 0.0175, KEY_FACE + KEY_BEVEL + lift] });

  /** Centro della fascia colorata tra il bordo del tasto e la targhetta. */
  const ICON_X = -0.327;

  const eject = makeKey('eject', 0.25, 0.36, 'signal');
  eject.add(extrude([[-0.092, -0.015], [0.092, -0.015], [0, 0.085]], 0.05, 0.006), 'rubber', onKey(ICON_X, 0, 0.01));
  eject.add(box(0.196, 0.042, 0.05, 0), 'rubber', onKey(ICON_X, -0.072, 0.01));
  eject.add(box(0.64, 0.235, 0.05, 0.012), 'rubber', onKey(0.13, 0, 0));
  eject.surface(live.label('EJECT', { bg: 'ink', fg: 'chalk', aspect: 2.9, weight: 900, stretch: 125, fill: 0.68 }), [0.59, 0.203], { ...onKey(0.13, 0, 0.027), printed: true });

  const play = makeKey('play', -0.2, 0.43, 'accent');
  play.add(extrude([[-0.08, -0.105], [0.1, 0], [-0.08, 0.105]], 0.05, 0.006), 'rubber', onKey(ICON_X - 0.01, 0, 0.01));
  play.add(box(0.64, 0.3, 0.05, 0.012), 'rubber', onKey(0.13, 0, 0));
  const playText = { aspect: 2.25, weight: 900, stretch: 125, fill: 0.7 } as const;
  const playOff = play.surface(live.label('PLAY', { ...playText, bg: 'ink', fg: 'chalk' }), [0.59, 0.262], { ...onKey(0.13, 0, 0.027), printed: true });
  const playOn = play.surface(live.label('PLAY', { ...playText, bg: 'chalk', fg: 'ink' }), [0.59, 0.262], { ...onKey(0.13, 0, 0.028), boost: 1.2 });

  // ---------------------------------------------------------------- bobina
  const reel = kit.part('reel', { at: [REEL[0], REEL[1], 0.3], explode: [0.42, -0.2, 0.7], anchor: [0.3, -0.3, 0.1] });
  const ringHole = [circlePoints(0.435, 36)];
  reel.add(extrude(circlePoints(0.5, 36), 0.1, 0.015, ringHole), 'body', { at: [0, 0, 0.07] });
  reel.add(cylinder(0.44, 0.44, 0.03, 36, 0), 'rubber', { at: [0, 0, -0.08], rot: FACE_FRONT });
  const halo = reel.moving('halo', [0, 0, 0.09]);
  halo.add(extrude(circlePoints(0.485, 36), 0.08, 0.012, [circlePoints(0.45, 36)]), 'glow', { glow: 1 });
  const platter = reel.moving('platter', [0, 0, 0.03]);
  const openings = [0, 1, 2].map((i) => sector(0.18, 0.32, i * 2.094 + 0.25, i * 2.094 + 1.6));
  platter.add(extrude(circlePoints(0.4, 40), 0.1, 0.015, openings), 'accent');
  platter.add(cylinder(0.15, 0.17, 0.1, 24, 0.02), 'chalk', { at: [0, 0, 0.07], rot: FACE_FRONT });
  platter.add(cylinder(0.05, 0.05, 0.05, 6, 0), 'rubber', { at: [0, 0, 0.12], rot: FACE_FRONT });
  for (let i = 0; i < 3; i++) {
    const a = i * 2.094 + 0.925 - 1.047;
    platter.add(box(0.13, 0.045, 0.03, 0.008), i === 0 ? 'signal' : 'chalk', { at: [Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0.055], rot: [0, 0, a] });
  }

  // ---------------------------------------------------------------- maniglia
  const loop = kit.part('loop', { at: [1.02, 0.72, -0.1], explode: [-0.2, 0.37, 0], explodeRot: [0, 0, -0.12], anchor: [0.3, 0.6, 0.05] });
  const arch: [number, number, number][] = [[-0.36, -0.06, 0], [-0.37, 0.32, 0], [-0.24, 0.64, 0], [0.08, 0.74, 0], [0.38, 0.6, 0], [0.46, 0.26, 0], [0.4, -0.06, 0]];
  loop.add(tube(arch, 0.075, 48, 12), 'rubber');
  loop.add(tube([[-0.3, 0.55, 0], [-0.12, 0.7, 0], [0.12, 0.74, 0], [0.34, 0.64, 0]], 0.1, 20, 12), 'chalk');
  for (const [x, y] of [[-0.36, 0.05], [0.41, 0.05]] as const) loop.add(cylinder(0.12, 0.14, 0.13, 20, 0.02), 'accent', { at: [x, y, 0] });
  // Ciondolo del capitano: oscilla a ogni colpo.
  const charm = loop.moving('charm', [0.04, 0.66, 0.02]);
  charm.add(torus(0.045, 0.014, Math.PI * 2, 14), 'steel', { at: [0, -0.03, 0.02] });
  charm.add(box(0.03, 0.14, 0.03, 0), 'steel', { at: [0, -0.13, 0.02] });
  const star = Array.from({ length: 10 }, (_, i): Point => {
    const a = Math.PI / 2 + (i / 10) * Math.PI * 2;
    const r = i % 2 ? 0.065 : 0.135;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  charm.add(extrude(star, 0.08, 0.02), 'signal', { at: [0, -0.32, 0.02] });

  // ---------------------------------------------------------------- batteria
  const battery = kit.part('battery', { at: [0.72, -0.6, -0.66], explode: [1.12, 1.36, -0.2], explodeRot: [0, -0.1, 0.06], anchor: [0.4, 0.3, 0.2] });
  const packOutline = chamferRect(1.5, 1.06, 0.16);
  battery.add(extrude(packOutline, 0.44, 0.03, [chamferRect(1.34, 0.9, 0.12)]), 'body');
  battery.add(extrude(packOutline, 0.12, 0.03), 'chalk', { at: [0, 0, -0.22] });
  for (let i = 0; i < 3; i++) {
    const y = 0.3 - i * 0.3;
    const flip = i % 2 ? -1 : 1;
    battery.add(cylinder(0.135, 0.135, 0.86, 20, 0.015), i === 1 ? 'chalk' : 'accent', { at: [-0.12 * flip, y, 0.05], rot: [0, 0, Math.PI / 2] });
    battery.add(cylinder(0.137, 0.137, 0.24, 20, 0.015), 'copper', { at: [0.42 * flip, y, 0.05], rot: [0, 0, Math.PI / 2] });
    battery.add(cylinder(0.05, 0.05, 0.08, 12, 0), 'steel', { at: [0.57 * flip, y, 0.05], rot: [0, 0, Math.PI / 2] });
  }
  for (let i = 0; i < 5; i++) battery.add(box(0.05, 0.13, 0.36, 0.01), i === 2 ? 'accent' : 'gunmetal', { at: [0.76, -0.3 + i * 0.15, 0] });
  battery.surface(live.label('9000 mAh', { bg: 'accent', fg: 'ink', aspect: 4, weight: 900, stretch: 125, hazard: true }), [0.96, 0.24], { at: [0, 0.18, -0.2815], rot: [0, Math.PI, 0], printed: true });
  for (let i = 0; i < 4; i++) battery.add(box(1, 0.05, 0.04, 0), 'body', { at: [0, -0.08 - i * 0.1, -0.28] });

  // Un filo più in basso: la cartuccia espulsa deve restare nell'inquadratura anche al rimbalzo.
  kit.root.position.y = -0.05;
  const parts = kit.finish();

  // ---------------------------------------------------------------- comportamento
  const lift = new Spring(SPRINGS.eject);
  const latch = new Spring(SPRINGS.control);
  const ejectKey = new Spring(SPRINGS.control);
  const playKey = new Spring(SPRINGS.control);
  const swing = new Spring({ stiffness: 70, damping: 2.4 });
  const levels = new Float32Array(BARS);
  const peaks = new Float32Array(BARS);
  let ejected = false;
  let playing = false;
  /** Rientro in corso: il colpo e l'eventuale PLAY scattano al contatto, non alla pressione. */
  let landing = false;
  let playOnLanding = false;
  let keyHold = 0;
  let reelSpeed = 0;

  const applyPlay = (): void => {
    playOn.visible = playing;
    playOff.visible = !playing;
    halo.group.visible = playing;
    play.setGlow(playing ? 1 : 0);
    playKey.target = playing || playOnLanding ? 1 : 0;
  };
  applyPlay();

  const startTrack = (): void => {
    playing = true;
    applyPlay();
    swing.kick(3);
    emit({ type: 'sfx', id: 'ui_confirm' });
    emit({ type: 'track', playing: true });
    emit({ type: 'rim', power: 1.1 });
  };

  const stopTrack = (): void => {
    playing = false;
    playOnLanding = false;
    applyPlay();
    emit({ type: 'track', playing: false });
    emit({ type: 'rim', power: 0.75 });
  };

  const popOut = (): void => {
    if (playing) stopTrack();
    ejected = true;
    landing = false;
    playOnLanding = false;
    applyPlay();
    lift.target = 1;
    latch.target = 1;
    swing.kick(9);
    emit({ type: 'sfx', id: interactSfx });
    emit({ type: 'impact', strength: 0.8, partId: 'cartridge' });
  };

  const slamIn = (thenPlay: boolean): void => {
    ejected = false;
    landing = true;
    playOnLanding = thenPlay;
    applyPlay();
    lift.target = 0;
    lift.kick(-11);
  };

  const land = (): void => {
    landing = false;
    latch.target = 0;
    swing.kick(-7);
    emit({ type: 'sfx', id: 'deck_insert' });
    emit({ type: 'impact', strength: 0.5, partId: 'cartridge' });
    if (playOnLanding) {
      playOnLanding = false;
      startTrack();
    }
  };

  return {
    type: 'deck-player',
    root: kit.root,
    parts,
    controls: [
      { id: 'eject', partId: 'controls', label: 'EJECT cartuccia', kind: 'press' },
      { id: 'play', partId: 'controls', label: 'PLAY traccia', kind: 'press' },
    ],
    update({ dt, time, tick12, onTwos, audio, explode, reducedMotion }: ArtifactFrame) {
      if (reducedMotion) lift.snap(lift.target);
      let out = lift.step(dt);
      // Il fondo del vano è un muro: la cartuccia ci sbatte e si ferma.
      if (!ejected && out <= 0) {
        if (landing) land();
        lift.snap(0);
        out = 0;
      }
      const drift = ejected && !reducedMotion ? Math.sin(time * 2.4) * 0.014 * Math.min(out, 1) : 0;
      // Da esploso la cartuccia parte già alta: corsa più corta, così non esce dall'inquadratura.
      const reach = 1 - 0.45 * clamp(explode, 0, 1);
      cart.group.position.set(0.03 * out, EJECT_TRAVEL * reach * out + drift, 0.06 * out);
      cart.group.rotation.set(0.05 * out, 0, -0.1 * out - lift.velocity * 0.008);
      carriage.group.position.y = (EJECT_TRAVEL - 0.05) * out;
      coils.group.scale.y = Math.max(0.03, out);
      const open = latch.step(dt);
      latches[0]!.rotation.z = open * 0.6;
      latches[1]!.rotation.z = open * -0.6;

      keyHold = Math.max(0, keyHold - dt);
      ejectKey.target = keyHold > 0 ? 1 : 0;
      eject.group.position.z = -ejectKey.step(dt) * KEY_TRAVEL;
      play.group.position.z = -playKey.step(dt) * KEY_TRAVEL;
      charm.group.rotation.z = clamp(swing.step(dt) * 0.8 + (reducedMotion ? 0 : Math.sin(time * 1.6) * 0.06), -0.9, 0.9);

      if (!onTwos || dt === 0) return;
      // La bobina prende e perde giri come un motorino vero, ma ruota a scatti.
      reelSpeed += ((playing ? 0.46 : 0) - reelSpeed) * (playing ? 0.3 : 0.16);
      platter.group.rotation.z -= reelSpeed;

      const beat = 1 - (tick12 % 6) / 6;
      for (let i = 0; i < BARS; i++) {
        let want: number;
        if (audio.live) want = audio.spectrum[i] ?? 0;
        else if (playing) {
          const kick = i < 5 ? beat * (0.55 - i * 0.07) : 0;
          const riff = Math.abs(Math.sin(tick12 * 0.37 + i * 0.9)) * Math.abs(Math.sin(tick12 * 0.21 - i * 0.43));
          want = 0.16 + kick + riff * (0.72 - i * 0.014);
        } else if (ejected) want = i === tick12 % BARS || i === (tick12 + 8) % BARS ? 0.34 : 0;
        else want = 0.36 + 0.22 * Math.sin(tick12 * 0.22 - i * 0.55);
        // Salita immediata, caduta a scatti; i picchi restano appesi e scendono piano.
        const level = Math.max(clamp(want, 0, 1), (levels[i] ?? 0) - 0.17);
        levels[i] = level;
        peaks[i] = Math.max(level, (peaks[i] ?? 0) - 0.045);
      }
      if (playing || audio.live) spectrum.draw(levels, peaks);
      else spectrum.draw(levels);

      const next = playing || audio.live ? Math.floor(tick12 / 6) % 5 : Math.floor(tick12 / 18) % 5;
      if (next !== turn) {
        turn = next;
        paintLamps(lamps.ctx, live);
        lamps.commit();
      }
    },
    onControl(id, phase) {
      if (phase === 'up') return;
      if (id === 'eject') {
        keyHold = 0.13;
        if (ejected) slamIn(false);
        else popOut();
      } else if (id === 'play') {
        if (playing) {
          stopTrack();
          emit({ type: 'sfx', id: 'ui_back' });
          emit({ type: 'tap', strength: 0.4 });
        } else if (ejected) slamIn(true);
        else if (landing) {
          playOnLanding = true;
          applyPlay();
        } else {
          startTrack();
          emit({ type: 'tap', strength: 0.7 });
        }
      }
    },
    onPartClick(partId) {
      if (partId === 'cartridge' && ejected) {
        slamIn(false);
        return;
      }
      emit({ type: 'sfx', id: 'part_tap' });
      swing.kick(5);
      if (partId === 'reel') reelSpeed = 0.9;
      if (partId === 'shell' || partId === 'battery') {
        emit({ type: 'impact', strength: 0.5, partId });
        emit({ type: 'spin', yaw: -7 });
      } else emit({ type: 'tap', strength: 0.7 });
    },
    onTrackChange(next) {
      if (next === playing) return;
      playing = next;
      playOnLanding = false;
      applyPlay();
      emit({ type: 'rim', power: playing ? 1.1 : 0.75 });
    },
    onLeave() {
      // Nessun evento 'track': a ogni cambio scena il motore audio riparte già da zero.
      emit({ type: 'rim', power: 0.75 });
      ejected = false;
      playing = false;
      landing = false;
      playOnLanding = false;
      keyHold = 0;
      reelSpeed = 0;
      lift.snap(0);
      latch.snap(0);
      ejectKey.snap(0);
      playKey.snap(0);
      swing.snap(0);
      applyPlay();
    },
    dispose: () => kit.dispose(),
  };
};
