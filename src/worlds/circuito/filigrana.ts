import * as THREE from 'three/webgpu';

/**
 * L'immagine dentro la carta, disegnata come in `src/filigrana/parole.ts`: nel rosso le parole, nel blu la fibra.
 * Solo le sei frasi fisse del sito, mai i titoli di chi scrive.
 */
const WORDS = ['il circuito', 'scrivi senza limiti', 'ogni mese emergono i testi migliori', 'una pagina alla volta', 'carta, rame, corrente', 'chi scrive accende'];
export const ROWS = 8;
/** Quante volte è più larga che alta una riga: serve a non deformare le lettere. */
export const ROW_ASPECT = 32;
const FONT = '"Bricolage Grotesque", "Instrument Sans", sans-serif';

export async function drawWatermark(): Promise<THREE.CanvasTexture> {
  await document.fonts.load(`600 80px ${FONT}`).catch(() => undefined);
  const width = 4096;
  const row = width / ROW_ASPECT;
  const height = row * ROWS;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext('2d')!;
  let seed = 91;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  c.fillStyle = '#000';
  c.fillRect(0, 0, width, height);
  c.globalCompositeOperation = 'lighter';
  c.lineCap = 'round';
  for (let i = 0; i < 9000; i++) {
    const [x, y, a, l, b] = [random() * width, random() * height, (random() - 0.5) * 1.9, 10 + random() * 46, (random() - 0.5) * 16];
    c.strokeStyle = `rgb(0,0,${Math.round(18 + random() * 46)})`;
    c.lineWidth = 0.7 + random() * 1.7;
    for (const dx of x > width - 80 ? [0, -width] : [0]) {
      c.beginPath();
      c.moveTo(x + dx, y);
      c.quadraticCurveTo(x + dx + Math.cos(a) * l * 0.5 - b * Math.sin(a), y + Math.sin(a) * l * 0.5 + b, x + dx + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
  }
  c.textBaseline = 'middle';
  c.fillStyle = c.strokeStyle = '#f00';
  const gap = row * 1.3;
  for (let r = 0; r < ROWS; r++) {
    const y = (r + 0.5) * row;
    const isBig = r % 3 === 0;
    c.font = `${isBig ? 600 : 500} ${Math.round(row * (isBig ? 0.6 : 0.5))}px ${FONT}`;
    const words: string[] = [];
    let wide = 0;
    for (let g = 0; g < 60; g++) {
      const text = WORDS[(r * 5 + g) % WORDS.length]!;
      const w = c.measureText(text).width + gap;
      if (wide + w > width) break;
      words.push(text);
      wide += w;
    }
    const extra = (width - wide) / Math.max(1, words.length);
    let x = gap / 2;
    for (const text of words) {
      c.fillText(text, x, y);
      x += c.measureText(text).width;
      // Tra una frase e l'altra il segno del circuito: un anello aperto col punto.
      const cx = x + (gap + extra) / 2;
      const radius = row * 0.15;
      c.lineWidth = row * 0.055;
      c.beginPath();
      c.arc(cx, y, radius, 0.75, 5.55);
      c.stroke();
      c.beginPath();
      c.arc(cx + radius, y, row * 0.05, 0, 7);
      c.fill();
      x += gap + extra;
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  // Come nel sito, la prima riga del disegno è v = 0: `strisce.ts` conta su questo per il verso delle parole.
  texture.flipY = false;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  return texture;
}
