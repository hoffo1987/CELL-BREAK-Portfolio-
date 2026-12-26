import * as THREE from 'three/webgpu';
import type { ProjectEntry } from '../../types/project';
import { PAGE, PAGE_HALF } from './forme';

/** Le pagine scritte: gli stessi testi della scheda, impaginati davvero. Quattro in un'immagine sola, due per due: le leggono il libro e il rullo. */

const SIDE = 512;
/** Righe di una pagina. Tutto sta su questa griglia, titoli compresi: sul rullo ogni striscia di carta ne porta una. */
export const PAGE_ROWS = 28;
const COLUMNS = (PAGE_ROWS * PAGE * 1.1) / (PAGE_HALF * 2);
const MARGIN = 2;
const FONT = '"Bricolage Grotesque", "Instrument Sans", sans-serif';

export function drawPages({ stories, aside, features, credits }: ProjectEntry): THREE.CanvasTexture {
  const parts = features.map(({ title, text }) => [title, text] as const);
  const pages = [
    [["Com'è andata", stories.join(' ')], ['', aside]],
    parts.slice(0, 3),
    parts.slice(3, 6),
    [...parts.slice(6), ...credits.slice(0, 3).map(({ who, did }) => [who, did] as const)],
  ] as const;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE * 2;
  const c = canvas.getContext('2d')!;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = '#fff';
  c.textBaseline = 'alphabetic';
  pages.forEach((blocks, page) => {
    c.setTransform(SIDE / COLUMNS, 0, 0, SIDE / PAGE_ROWS, (page % 2) * SIDE, Math.floor(page / 2) * SIDE);
    let row = 1;
    const write = (text: string, weight: number, size: number, rows: number): void => {
      c.font = `${weight} ${size}px ${FONT}`;
      let line = '';
      const put = (): void => {
        row += rows;
        if (row < PAGE_ROWS) c.fillText(line, MARGIN, row - 0.24);
      };
      for (const word of text.split(' ')) {
        const longer = line ? `${line} ${word}` : word;
        if (c.measureText(longer).width > COLUMNS - MARGIN * 2) {
          put();
          line = word;
        } else line = longer;
      }
      put();
    };
    for (const [title, text] of blocks) {
      if (title) write(title, 700, 0.98, 1);
      write(text, 500, 0.82, 1);
      row += 1;
    }
  });
  const texture = new THREE.CanvasTexture(canvas);
  // Come per la filigrana, la prima riga del disegno è v = 0.
  texture.flipY = false;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  return texture;
}
