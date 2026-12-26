import * as THREE from 'three/webgpu';
import type { ProjectEntry } from '../../types/project';
import { CUTS, type CutName, type Ink, paintFerry, paintMarta, paintPier, paintTower } from './cutouts';

/** Ciò che sul telo è scritto o stampato: numeri della coda, sottotitoli, tracce del montaggio, titoli. Si disegna una volta sola. */

const PLATE = '"Barlow Semi Condensed", "Bahnschrift", sans-serif';
const COURIER = '"Courier Prime", "Courier New", monospace';
/** I caratteri che servono qui: vanno caricati prima di disegnare. */
export const FONTS = [`600 40px ${PLATE}`, `700 40px ${COURIER}`, `400 40px ${COURIER}`];

export const CREAM = '#E9DDC4';
export const AMBER = '#F0A43A';
export const BLUE = '#35ACF6';
export const RED = '#E3392C';
const INK = '#1C1915';
/** Le battute stampate sui fogli del leggio, nell'ordine dei fogli. */
export const LINES = ['Ci sei ancora?', 'Guarda il molo.', 'Vedi la luce?'] as const;

function sheet(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const spaced = (ctx: CanvasRenderingContext2D, px: number): void => {
  ctx.letterSpacing = `${px}px`;
};

/** Le dieci cifre in fila, per i vetrini col numero del posto. */
export function paintDigits(): THREE.CanvasTexture {
  const texture = sheet(640, 64, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 640, 64);
    ctx.fillStyle = '#fff';
    ctx.font = `600 60px ${PLATE}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let digit = 0; digit < 10; digit++) ctx.fillText(String(digit), digit * 64 + 32, 35);
  });
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

// ------------------------------------------------------------------ coda di testa e sottotitoli

/** Riquadri del foglio della coda, in pixel. */
export const LEADER = {
  /** Tre celle: 3, 2, 1. */
  digits: [0, 0, 1023, 341],
  title: [0, 345, 1024, 200],
  /** Tre righe, una per battuta. */
  lines: [0, 552, 1024, 330],
  rec: [0, 890, 230, 96],
} as const;

export function paintLeader(): THREE.CanvasTexture {
  return sheet(1024, 1024, (ctx) => {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = CREAM;
    ctx.font = `600 390px ${PLATE}`;
    ['3', '2', '1'].forEach((digit, i) => ctx.fillText(digit, 341 * (i + 0.5), 184));
    ctx.font = `600 34px ${PLATE}`;
    ctx.fillStyle = AMBER;
    spaced(ctx, 9);
    ctx.fillText('SI PROIETTA', 516, 378);
    ctx.font = `600 128px ${PLATE}`;
    ctx.fillStyle = CREAM;
    spaced(ctx, 1);
    ctx.fillText('IL TRAGHETTO', 512, 472);
    spaced(ctx, 0);
    ctx.font = `600 78px ${PLATE}`;
    ctx.lineJoin = 'round';
    LINES.forEach((text, i) => {
      const y = 607 + i * 110;
      ctx.strokeStyle = '#0B0806';
      ctx.lineWidth = 11;
      ctx.strokeText(text, 512, y);
      ctx.fillStyle = '#FBEFCF';
      ctx.fillText(text, 512, y);
    });
    ctx.fillStyle = RED;
    ctx.fillRect(4, 894, 222, 88);
    ctx.strokeStyle = '#FF8A78';
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 898, 214, 80);
    ctx.fillStyle = '#FFF6EA';
    ctx.font = `600 58px ${PLATE}`;
    spaced(ctx, 14);
    ctx.fillText('REC', 122, 942);
  });
}

// ------------------------------------------------------------------ aderenza

/** Le quattro cose che contano nel punteggio, nell'ordine in cui le elenca il progetto. */
export const MEASURES = ['ritmo', 'durata', 'melodia', 'impronta'] as const;

/** Le scritte fisse attorno alle due voci. Copre tutto il telo. */
export function paintMeter(): THREE.CanvasTexture {
  return sheet(1024, 576, (ctx) => {
    const text = (value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left'): void => {
      ctx.font = `600 ${size}px ${PLATE}`;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.fillText(value, x, y);
    };
    spaced(ctx, 1.5);
    text('ORIGINALE', 40, 84, 30, CREAM);
    text('TU', 40, 436, 30, BLUE);
    ctx.fillStyle = AMBER;
    ctx.fillRect(131, 96, 112, 34);
    text('ATTACCO', 141, 122, 24, INK);
    spaced(ctx, 0);
    text('100', 978, 113, 27, CREAM);
    text('0', 978, 470, 27, CREAM);
    MEASURES.forEach((name, i) => text(name, 96 + i * 205, 536, 34, CREAM));
  });
}

// ------------------------------------------------------------------ sala montaggio

/** Riquadri del foglio del montaggio. Le due strisce sono una dopo l'altra: insieme fanno un giro di 2048 pixel. */
export const TRACKS = {
  strip: [0, 0, 1024, 470],
  chip: [160, 948, 300, 66],
  claude: [470, 946, 190, 74],
} as const;
/** Dove manca un cartellino sul copione: è quello che arriva portato dal cursore. In pixel sul giro. */
export const GAP = { x: 1236, y: 398 };

/** Rumore sempre uguale: le onde devono combaciare ai due capi del giro. */
const wobble = (i: number, seed: number): number => {
  const v = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

export function paintTracks(): THREE.CanvasTexture {
  const thumbs = (['ferry', 'marta', 'pier', 'tower'] as const).map(thumbnail);
  const print = sheet(1024, 1024, (ctx) => {
    for (const half of [0, 1]) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, half * 470, 1024, 470);
      ctx.clip();
      ctx.translate(-half * 1024, half * 470);
      paintLoop(ctx, thumbs);
      ctx.restore();
    }
    chip(ctx, TRACKS.chip[0], TRACKS.chip[1], TRACKS.chip[2], TRACKS.chip[3], LINES[2]);
    // Il cursore di chi monta insieme a te.
    const [x, y] = TRACKS.claude;
    ctx.fillStyle = AMBER;
    ctx.strokeStyle = '#14100C';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x + 6, y + 5);
    ctx.lineTo(x + 6, y + 43);
    ctx.lineTo(x + 16, y + 34);
    ctx.lineTo(x + 24, y + 50);
    ctx.lineTo(x + 32, y + 46);
    ctx.lineTo(x + 24, y + 31);
    ctx.lineTo(x + 37, y + 30);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(x + 38, y + 32, 146, 40, 6);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.font = `600 31px ${PLATE}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Claude', x + 66, y + 53);
  });
  // Dove il giro ricomincia le coordinate saltano: con le versioni ridotte lì si vedrebbe una riga.
  print.generateMipmaps = false;
  print.minFilter = THREE.LinearFilter;
  return print;
}

/** Un cartellino di carta con la battuta trascritta. */
function chip(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, text: string): void {
  ctx.fillStyle = '#E6D9BD';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 5);
  ctx.fill();
  ctx.fillStyle = '#8E2A1C';
  ctx.fillRect(x + 8, y + 9, 4, h - 18);
  ctx.fillStyle = INK;
  ctx.font = `700 ${h * 0.47}px ${COURIER}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 24, y + h / 2 + 2, w - 36);
}

/** Il giro intero, largo 2048: righello, scena, voci separate, fondo, copione. */
function paintLoop(ctx: CanvasRenderingContext2D, thumbs: readonly HTMLCanvasElement[]): void {
  const W = 2048;
  ctx.fillStyle = '#14100C';
  ctx.fillRect(0, 0, W, 470);
  // Righello.
  for (let x = 0; x < W; x += 16) {
    const isLong = x % 128 === 0;
    ctx.fillStyle = isLong ? '#C9BDA4' : '#6C6253';
    ctx.fillRect(x, isLong ? 8 : 20, 2, isLong ? 26 : 14);
  }
  for (const [y, h] of [[44, 122], [174, 62], [244, 62], [314, 62], [384, 78]] as const) {
    ctx.fillStyle = '#1F1913';
    ctx.fillRect(0, y, W, h);
  }
  // Scena: spezzoni di lunghezze diverse, con i fotogrammi dentro.
  const cuts = [0, 300, 748, 1024, 1420, 1690, W];
  cuts.slice(0, -1).forEach((x, i) => {
    const w = cuts[i + 1]! - x - 6;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + 3, 46, w, 118, 7);
    ctx.clip();
    for (let k = 0; k * 176 < w; k++) ctx.drawImage(thumbs[(i + (k > 1 ? 2 : 0)) % thumbs.length]!, x + 3 + k * 176, 58, 172, 97);
    ctx.fillStyle = '#C78B3B';
    ctx.fillRect(x, 46, w + 6, 10);
    ctx.restore();
    ctx.strokeStyle = '#E8B56A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x + 3, 46, w, 118, 7);
    ctx.stroke();
  });
  // Voci: ognuno sulla sua traccia, il silenzio resta vuoto.
  const voice = (y: number, h: number, back: string, wave: string, clips: readonly (readonly [number, number])[], seed: number, floor: number): void => {
    for (const [x, w] of clips) {
      ctx.fillStyle = back;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 6);
      ctx.fill();
      ctx.fillStyle = wave;
      for (let i = 4; i < w - 4; i += 4) {
        const t = i / w;
        const syllable = Math.abs(Math.sin(t * Math.PI * Math.max(2, Math.round(w / 62)) + seed));
        const size = Math.max(2, (floor + (1 - floor) * syllable * Math.sin(t * Math.PI) ** 0.4) * (0.45 + wobble(i + x, seed) * 0.55) * (h - 12));
        ctx.fillRect(x + i, y + h / 2 - size / 2, 2.6, size);
      }
    }
  };
  voice(176, 58, '#5B2A1B', '#F0A87C', [[40, 230], [470, 260], [1100, 180], [1720, 270]], 1, 0.05);
  voice(246, 58, '#14435E', '#7CCBF7', [[300, 150], [760, 300], [1300, 340]], 2, 0.05);
  voice(316, 58, '#2E352B', '#96A488', [[4, 1012], [1028, 1016]], 3, 0.3);
  // Copione trascritto, con il buco da riempire.
  chip(ctx, 52, 392, 300, 62, LINES[0]);
  chip(ctx, 640, 392, 320, 62, LINES[1]);
  chip(ctx, 1700, 392, 300, 62, LINES[0]);
  ctx.strokeStyle = '#C9BDA4';
  ctx.setLineDash([10, 8]);
  ctx.lineWidth = 2.5;
  ctx.strokeRect(GAP.x, GAP.y - 2, 300, 60);
  ctx.setLineDash([]);
}

/** Un fotogramma del film in piccolo, con le stesse sagome. */
function thumbnail(name: Exclude<CutName, 'gulls'>): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 344;
  canvas.height = 194;
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, 194);
  for (const [at, color] of [[0, '#285867'], [0.34, '#A98362'], [0.62, '#F0BA74'], [0.63, '#547271'], [1, '#13303A']] as const) sky.addColorStop(at, color);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 344, 194);
  const ink: Ink = (shade, light = 0) => (light > 0.5 ? '#FFE1AA' : `rgb(${22 + shade * 120} ${34 + shade * 100} ${38 + shade * 80})`);
  const [, , w] = CUTS[name];
  const [draw, x, y, scale] = (
    { ferry: [paintFerry, 14, 16, 310 / w], marta: [paintMarta, -24, 0, 400 / w], pier: [paintPier, 70, 60, 420 / w], tower: [paintTower, 170, 0, 130 / w] } as const
  )[name];
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  draw(ctx, ink);
  return canvas;
}

// ------------------------------------------------------------------ titoli di coda

/** Vuoto tra un gruppo di titoli e l'altro: da fermi sono cartelli, e del vicino non si deve vedere niente. */
const BETWEEN = 140;
/** Righe di stampa che stanno in altezza sul telo, e a che quota si ferma il centro di un cartello: sopra le teste della platea. */
const VIEW = 576;
const CARD_AT = 0.64;

/** I titoli, e quanto devono salire perché si fermi in mezzo al telo ogni gruppo: il film, chi ci ha lavorato, gli attrezzi. */
export function paintCredits({ title, kind, credits, stack }: ProjectEntry): { map: THREE.CanvasTexture; cards: number[] } {
  const cards: number[] = [];
  const map = sheet(1024, 1024, (ctx) => {
    let top = 17;
    /** La prossima riga. */
    let y = 232;
    const close = (): void => {
      cards.push(CARD_AT + (top + y - 31) / 2 / VIEW);
      y += BETWEEN;
      top = y - 28;
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = CREAM;
    ctx.font = `600 118px ${PLATE}`;
    spaced(ctx, 3);
    ctx.fillText(title.toUpperCase(), 512, 100);
    spaced(ctx, 0);
    ctx.font = `400 34px ${COURIER}`;
    ctx.fillStyle = AMBER;
    ctx.fillText(kind, 512, 152);
    credits.forEach(({ who, did }, i) => {
      ctx.textAlign = 'right';
      ctx.fillStyle = AMBER;
      ctx.font = `600 38px ${PLATE}`;
      ctx.fillText(who, 326, y);
      ctx.textAlign = 'left';
      ctx.fillStyle = CREAM;
      ctx.font = `600 33px ${PLATE}`;
      for (const row of rowsOf(ctx, did.split(' '), ' ', 610)) {
        ctx.fillText(row, 362, y);
        y += 41;
      }
      if (i === 0 || i === credits.length - 1) close();
      else y += 28;
    });
    ctx.textAlign = 'center';
    ctx.font = `600 32px ${PLATE}`;
    ctx.fillStyle = '#C9BDA4';
    for (const row of rowsOf(ctx, stack, '   ·   ', 880)) {
      ctx.fillText(row, 512, y);
      y += 46;
    }
    close();
  });
  return { map, cards };
}

/** Va a capo quando la riga supera `width`; il separatore non resta mai in fondo a una riga. */
function rowsOf(ctx: CanvasRenderingContext2D, items: readonly string[], separator: string, width: number): string[] {
  const rows: string[] = [];
  let row = '';
  for (const item of items) {
    const next = row ? row + separator + item : item;
    if (row && ctx.measureText(next).width > width) {
      rows.push(row);
      row = item;
    } else row = next;
  }
  rows.push(row);
  return rows;
}
