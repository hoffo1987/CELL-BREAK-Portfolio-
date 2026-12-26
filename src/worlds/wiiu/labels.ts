import * as THREE from 'three/webgpu';
import type { Cell } from './cutter';
import { random } from './paper';
import { curve, type Pt } from './shapes';

/**
 * Tutto ciò che nel teatrino è scritto o disegnato a mano sta su un foglio solo: numeri a matita sul nastro adesivo,
 * appunti, isole e fondali ancora da colorare, bandierine. Ogni cifra viene dal programma o dalla scheda del progetto.
 */

const SIZE = 1024;
const PENCIL = '#4a4742';
const HAND = '"Reenie Beanie", "Segoe Print", cursive';
const CARVED = 'Cinzel, "Trajan Pro", Georgia, serif';

export interface Labels {
  texture: THREE.CanvasTexture;
  /** Pezzetti di nastro numerati da 1 a 8: una fila d'onde ciascuno. */
  rows: Cell[];
  /** I tempi del programma, sui cartellini dietro le quinte. */
  notes: { every: Cell; settle: Cell; reads: Cell; toast: Cell };
  /** Due di quei tempi, scritti sul nastro adesivo. */
  taped: { reads: Cell; every: Cell };
  tape: Cell;
  /** Le tre isole di «Mare ancora da esplorare», solo a matita. */
  shores: Cell[];
  /** Fondali di ricambio: abbozzi, perché il gioco per ora è uno. */
  spares: Cell[];
  /** Una bandierina per ogni voce dell'equipaggio, nello stesso ordine. */
  flags: Cell[];
  /** Due schede del catalogo ancora da sbloccare, per il sipario. */
  entries: Cell[];
  title: Cell;
  ruler: Cell;
  hull: Cell;
}

export function createLabels(): Labels {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.fillStyle = '#fbf6ea';
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const next = random(77);

  /** Riserva un riquadro e ci disegna dentro con l'origine nel suo angolo in alto. */
  const cell = (x: number, y: number, w: number, h: number, draw: (w: number, h: number) => void): Cell => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.translate(x, y);
    draw(w, h);
    ctx.restore();
    return [x / SIZE, 1 - (y + h) / SIZE, w / SIZE, h / SIZE];
  };
  /** Tratto di matita: due passate leggere che non combaciano mai. */
  const pencil = (points: readonly Pt[], width = 2.2, alpha = 0.62): void => {
    ctx.strokeStyle = PENCIL;
    for (const drift of [0, 1]) {
      ctx.globalAlpha = alpha * (drift === 0 ? 1 : 0.5);
      ctx.lineWidth = width * (drift === 0 ? 1 : 0.7);
      ctx.beginPath();
      points.forEach(([x, y], i) => {
        const [px, py] = [x + (next() - 0.5) * 1.3 + drift * 1.1, y + (next() - 0.5) * 1.3 + drift * 0.8];
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
  /** Ombreggiatura a tratti obliqui dentro una sagoma. */
  const hatch = (outline: readonly Pt[], gap = 9): void => {
    ctx.save();
    ctx.beginPath();
    for (const [x, y] of outline) ctx.lineTo(x, y);
    ctx.clip();
    for (let x = -300; x < 700; x += gap) pencil([[x, 320], [x + 150, -20]], 1.4, 0.26);
    ctx.restore();
  };
  const write = (text: string, x: number, y: number, size: number, align: CanvasTextAlign = 'center', color = PENCIL): void => {
    ctx.fillStyle = color;
    ctx.font = `${size}px ${HAND}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = 0.9;
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 0.35;
    ctx.fillText(text, x + 1.1, y + 0.6);
    ctx.globalAlpha = 1;
  };
  /** Nastro di carta giallino, con le pieghe fini di traverso. */
  const tapeGround = (w: number, h: number): void => {
    ctx.fillStyle = '#ead9a6';
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 2.5 + next() * 5) {
      ctx.fillStyle = next() > 0.5 ? '#fff4cf4d' : '#b99a5a3b';
      ctx.fillRect(x, 0, 1 + next() * 1.6, h);
    }
  };
  const note = (text: string, size: number) => (w: number, h: number): void => {
    tapeGround(w, h);
    ctx.translate(w / 2, h / 2);
    ctx.rotate((next() - 0.5) * 0.07);
    write(text, 0, 4, size);
  };
  /** Cartellino di cartoncino con la punta a destra: la scritta sta un po' più a sinistra e dentro al filetto. Calcata, perché lì c'è poca luce. */
  const tag = (text: string) => (w: number, h: number): void => {
    ctx.fillStyle = '#fff6dd';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#0b5e9e';
    ctx.lineWidth = 3;
    ctx.strokeRect(9, 9, w * 0.86, h - 18);
    ctx.translate(w * 0.46, h / 2);
    ctx.rotate((next() - 0.5) * 0.05);
    ctx.font = `60px ${HAND}`;
    const size = Math.min(56, (60 * w * 0.72) / ctx.measureText(text).width);
    write(text, 0, 4, size, 'center', '#2b2622');
    ctx.strokeStyle = '#2b2622';
    ctx.lineWidth = 1.7;
    ctx.strokeText(text, 0, 4);
  };

  const rows = Array.from({ length: 8 }, (_, i) => cell(4 + i * 127, 4, 122, 84, note(String(i + 1), 104)));
  const notes = {
    every: cell(4, 96, 248, 84, tag('ogni 100 ms')),
    settle: cell(260, 96, 248, 84, tag('750 ms fermo')),
    // In lettere: il 3 di questa mano è così basso che sembra una esse.
    reads: cell(516, 96, 248, 84, tag('tre letture')),
    toast: cell(772, 96, 248, 84, tag('5,6 secondi')),
  };
  /** Gli stessi tempi scritti sul nastro: uno sta sul legno accanto alle conferme, l'altro sul manico della lente. */
  const taped = {
    reads: cell(428, 960, 290, 60, note('tre letture', 66)),
    every: cell(726, 960, 294, 60, note('ogni 100 ms', 62)),
  };

  // ---------------------------------------------------------------- isole ancora da esplorare
  const shore = (text: string, peaks: readonly (readonly number[])[]) => (w: number, h: number): void => {
    ctx.fillStyle = '#fbf7ec';
    ctx.fillRect(0, 0, w, h);
    const line = curve([0, h], peaks, 12);
    hatch([[w * 0.55, h], ...line.filter(([x]) => x > w * 0.55), [w, h]]);
    pencil(line.map(([x, y]): Pt => [x, y + 5]), 2.6, 0.75);
    // In alto, dove l'isola è ancora larga abbastanza: il piede sta dietro alle onde.
    write(text, w / 2, h * 0.56, 60);
  };
  const shores = [
    cell(4, 188, 336, 180, shore('93 su 110', [[40, 60, 90, 30, 130, 26], [190, 20, 240, 80, 336, 180]])),
    cell(344, 188, 336, 180, shore('1 gioco', [[60, 130, 80, 60, 150, 40], [230, 16, 280, 100, 336, 180]])),
    cell(684, 188, 336, 180, shore('fork', [[30, 90, 110, 100, 150, 60], [200, 10, 250, 20, 336, 180]])),
  ];

  // ---------------------------------------------------------------- fondali di ricambio
  const spare = (draw: (w: number, h: number) => void) => (w: number, h: number): void => {
    ctx.fillStyle = '#fbf8ef';
    ctx.fillRect(0, 0, w, h);
    draw(w, h);
    // Le crocette di registro agli angoli.
    for (const [x, y] of [[18, 18], [w - 18, 18], [18, h - 18], [w - 18, h - 18]] as const) {
      pencil([[x - 8, y], [x + 8, y]], 1.6);
      pencil([[x, y - 8], [x, y + 8]], 1.6);
    }
  };
  const ring = (x: number, y: number, r: number): Pt[] => Array.from({ length: 41 }, (_, i): Pt => [x + Math.cos(i * 0.157) * r, y + Math.sin(i * 0.157) * r]);
  const spares = [
    cell(4, 376, 506, 212, spare((w, h) => {
      const ridge: Pt[] = [[0, 172], [84, 96], [120, 124], [214, 40], [292, 116], [340, 84], [410, 138], [w, 100]];
      hatch([[214, 40], [292, 116], [340, 84], [410, 138], [w, 100], [w, h], [236, h]]);
      pencil(ridge, 2.8);
      pencil(ring(420, 52, 24), 2.4);
      pencil([[0, 190], [w * 0.5, 178], [w, 188]], 2);
    })),
    cell(514, 376, 506, 212, spare((w) => {
      let x = 14;
      const skyline: Pt[] = [[0, 184]];
      for (const [width, top] of [[60, 108], [44, 58], [78, 126], [52, 34], [66, 92], [84, 134], [46, 74], [50, 112]] as const) {
        skyline.push([x, top], [x + width, top], [x + width, 184]);
        for (let y = top + 16; y < 170; y += 20) pencil([[x + 12, y], [x + width - 14, y]], 1.4, 0.3);
        x += width;
        skyline.push([x, 184]);
      }
      pencil(skyline, 2.6);
      pencil([[0, 184], [w, 184]], 2.4);
    })),
  ];

  // ---------------------------------------------------------------- bandierine dell'equipaggio
  const flag = (ground: string, draw: (w: number, h: number) => void) => (w: number, h: number): void => {
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, w, h);
    draw(w, h);
  };
  const flags = [
    // 52 medaglie su 110 disegnate a mano.
    cell(4, 620, 250, 164, flag('#fff6dd', (w) => {
      for (let i = 0; i < 110; i++) {
        ctx.beginPath();
        ctx.arc(20 + (i % 22) * 10, 24 + Math.floor(i / 22) * 11, 3.7, 0, 7);
        ctx.fillStyle = i < 52 ? '#c9822b' : '#d9cfb4';
        ctx.fill();
      }
      write('52 su 110', w / 2, 118, 70, 'center', '#4c3422');
    })),
    // 15 commit su 26, in fila su un ramo.
    cell(258, 620, 250, 164, flag('#d6edf6', (w) => {
      pencil([[12, 48], [w - 12, 48]], 3, 0.7);
      for (let i = 0; i < 26; i++) {
        ctx.beginPath();
        ctx.arc(14 + i * 8.9, 48, 4.4, 0, 7);
        ctx.fillStyle = i < 15 ? '#0b5e9e' : '#fbf7ec';
        ctx.fill();
        ctx.strokeStyle = '#0b4c86';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      write('15 su 26', w / 2, 112, 70, 'center', '#0b4c86');
    })),
    // Un ramo col suo nome, ma i commit non sono firmati: la riga della firma è vuota.
    cell(512, 620, 250, 164, flag('#e4f1dc', (w) => {
      write('firma', 26, 62, 50, 'left', '#3f6b35');
      ctx.setLineDash([7, 7]);
      ctx.strokeStyle = '#3f6b35';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(22, 114);
      ctx.lineTo(w - 22, 114);
      ctx.stroke();
      ctx.setLineDash([]);
    })),
    // Un commit solo, rotto e ricucito il giorno dopo.
    cell(766, 620, 250, 164, flag('#f7dccf', (w, h) => {
      const tear: Pt[] = [[132, 0], [118, 34], [140, 66], [116, 98], [136, 130], [122, h]];
      ctx.strokeStyle = '#a5402f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [x, y] of tear) ctx.lineTo(x, y);
      ctx.stroke();
      for (let y = 14; y < h - 6; y += 20) pencil([[112, y + 4], [146, y - 4]], 4.4, 0.85);
      write('1', w * 0.24, h / 2 + 6, 110, 'center', '#8e3328');
    })),
  ];

  // ---------------------------------------------------------------- catalogo neutro
  /** Medaglia grigia, titolo, due righe e la targhetta dello stato: grigia come nel programma. Alta e stretta: per stare nella striscia libera è coricata. */
  const entry = (at: number, sign: () => void): Cell => {
    const [u, v, w, h] = cell(at, 960, 180, 60, (long) => {
      ctx.transform(0, 1, -1, 0, long, 0);
      ctx.fillStyle = '#fffdf5';
      ctx.fillRect(0, 0, 60, long);
      ctx.strokeStyle = '#a9a699';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, 56, long - 4);
      ctx.beginPath();
      ctx.arc(30, 38, 19, 0, 7);
      ctx.fillStyle = '#aab1b5';
      ctx.fill();
      ctx.strokeStyle = '#7f888e';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle = '#fffdf5';
      sign();
      for (const [y, wide, thick, tint] of [[76, 40, 8, '#7c7768'], [94, 38, 5, '#b9b4a5'], [105, 30, 5, '#b9b4a5'], [146, 34, 15, '#cdd3d6']] as const) {
        ctx.fillStyle = tint;
        ctx.fillRect(10, y, wide, thick);
      }
    });
    return [u, v, w, h, true];
  };
  const entries = [
    entry(4, () => {
      // Il lucchetto.
      ctx.fillRect(23, 36, 14, 11);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(30, 36, 5, Math.PI, 0);
      ctx.stroke();
    }),
    entry(192, () => {
      // La scintilla a quattro punte.
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const r = i % 2 === 0 ? 13 : 4;
        ctx.lineTo(30 + Math.sin((i * Math.PI) / 4) * r, 38 - Math.cos((i * Math.PI) / 4) * r);
      }
      ctx.fill();
    }),
  ];

  const title = cell(4, 792, 660, 104, (w, h) => {
    ctx.fillStyle = '#0b4c86';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f0c250';
    ctx.lineWidth = 4;
    ctx.strokeRect(9, 9, w - 18, h - 18);
    ctx.fillStyle = '#ffe9ae';
    ctx.font = `700 50px ${CARVED}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('WII U ACHIEVEMENTS', w / 2, h / 2 + 4);
  });
  // Il nome sullo scafo: «sea» scritto sopra un nome più lungo, con le due lettere di troppo cancellate.
  const hull = cell(672, 792, 200, 104, (w, h) => {
    ctx.fillStyle = '#fbefd2';
    ctx.fillRect(0, 0, w, h);
    write('sea', 22, h / 2, 100, 'left', '#0b4c86');
    for (let i = 0; i < 3; i++) pencil(Array.from({ length: 14 }, (_, k): Pt => [122 + k * 4.6, h / 2 + 4 + (k % 2 === 0 ? -20 : 22) + i * 2]), 3.4, 0.8);
  });
  const tape = cell(880, 792, 140, 104, tapeGround);
  const ruler = cell(4, 904, 1016, 52, (w, h) => {
    ctx.fillStyle = '#f3d58e';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#4c3422';
    for (let i = 0; i <= 160; i++) ctx.fillRect(8 + i * 6.25, 0, 1.6, i % 10 === 0 ? 24 : i % 5 === 0 ? 17 : 10);
    for (let i = 0; i < 16; i++) write(String(i), 8 + i * 62.5 + 12, 36, 28, 'center', '#4c3422');
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { texture, rows, notes, taped, tape, shores, spares, flags, entries, title, ruler, hull };
}
