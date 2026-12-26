import * as THREE from 'three/webgpu';

/** Mezzo lato della mappa, in unità di mondo attorno alla Luna. */
export const RAGGIO_CREPE = 7;
const LATO = 1024;

/**
 * Le crepe del cielo, disegnate una volta sola: rosso = la linea, verde = quanto è lontana lungo la crepa (0-1),
 * blu = l'alone. Come nella mod partono attorno alla Luna, vanno verso fuori a scatti e gettano rami.
 */
export function crepe(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = LATO;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, LATO, LATO);
  let stato = 0x51f3;
  const caso = (): number => {
    stato = (stato * 1103515245 + 12345) & 0x7fffffff;
    return stato / 0x7fffffff;
  };
  interface Tratto { x0: number; y0: number; x1: number; y1: number; t: number; largo: number }
  const tratti: Tratto[] = [];
  const cammina = (r: number, a: number, fine: number, largo: number, rami: number): void => {
    let x = Math.cos(a) * r;
    let y = Math.sin(a) * r;
    let verso = a + (caso() - 0.5) * 0.5;
    while (r < fine) {
      const passo = 0.08 + caso() * 0.24;
      // Torna sempre verso fuori, ma a spigoli.
      verso += (caso() - 0.5) * 1.3 + (Math.atan2(y, x) - verso) * 0.42;
      const nx = x + Math.cos(verso) * passo;
      const ny = y + Math.sin(verso) * passo;
      const t = Math.min(1, (r - 2) / (RAGGIO_CREPE - 2));
      tratti.push({ x0: x, y0: y, x1: nx, y1: ny, t, largo: largo * (1 - (0.75 * r) / fine) });
      x = nx;
      y = ny;
      r = Math.hypot(x, y);
      if (rami > 0 && caso() < 0.16) cammina(r, Math.atan2(y, x) + (caso() < 0.5 ? -0.05 : 0.05), Math.min(fine, r + 0.7 + caso() * 2), largo * 0.55, rami - 1);
    }
  };
  for (let i = 0; i < 9; i++) cammina(2.02 + caso() * 0.2, (i / 9) * Math.PI * 2 + 0.35 + (caso() - 0.5) * 0.35, 4.6 + caso() * 2.4, 0.05, 2);

  const disegna = (su: CanvasRenderingContext2D, lato: number, spesso: number, minimo: number, tinta: (verde: number) => string): void => {
    const scala = lato / (RAGGIO_CREPE * 2);
    su.lineCap = 'round';
    for (const { x0, y0, x1, y1, t, largo } of tratti) {
      su.strokeStyle = tinta(Math.round(t * 255));
      su.lineWidth = Math.max(minimo, largo * spesso * scala);
      su.beginPath();
      su.moveTo(x0 * scala + lato / 2, y0 * scala + lato / 2);
      su.lineTo(x1 * scala + lato / 2, y1 * scala + lato / 2);
      su.stroke();
    }
  };
  // L'alone nasce piccolo e si sfuma una volta sola, ingrandito; sopra va la linea netta.
  const piccolo = document.createElement('canvas');
  piccolo.width = piccolo.height = LATO / 4;
  disegna(piccolo.getContext('2d')!, LATO / 4, 5, 2, (verde) => `rgb(0,${verde},170)`);
  ctx.filter = 'blur(9px)';
  ctx.drawImage(piccolo, 0, 0, LATO, LATO);
  ctx.filter = 'none';
  disegna(ctx, LATO, 1, 1.4, (verde) => `rgb(255,${verde},255)`);

  const map = new THREE.CanvasTexture(canvas);
  map.flipY = false;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  map.colorSpace = THREE.NoColorSpace;
  return map;
}
