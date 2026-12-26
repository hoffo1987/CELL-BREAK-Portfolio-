import * as THREE from 'three/webgpu';
import { WINDOW_LIGHT } from './paper';

/** La stanza attorno al tavolo, sempre fuori fuoco: dipinta larga, tutta intorno, perché nessuna camera trovi un bordo. */
export function roomView(): THREE.CanvasTexture {
  const [w, h] = [1024, 512];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  // Dal soffitto al pavimento; l'orizzonte sta a metà.
  const wall = ctx.createLinearGradient(0, 0, 0, h);
  for (const [stop, color] of [[0, '#8d8375'], [0.24, '#a89a84'], [0.43, '#9b8468'], [0.52, '#6d5238'], [0.62, '#4a3422'], [1, '#2a1c12']] as const) {
    wall.addColorStop(stop, color);
  }
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, w, h);

  /** Colonna del foglio per una direzione orizzontale: la stessa formula di `equirectUV`. */
  const across = (x: number, z: number): number => (Math.atan2(z, x) / (Math.PI * 2) + 0.5) * w;
  const blob = (x: number, y: number, bw: number, bh: number, color: string, soft: number): void => {
    ctx.filter = `blur(${soft}px)`;
    ctx.fillStyle = color;
    for (const wrap of [-w, 0, w]) ctx.fillRect(x + wrap - bw / 2, y - bh / 2, bw, bh);
    ctx.filter = 'none';
  };
  // Dietro al teatro: uno scaffale con libri e scatole, una pianta, una lampada spenta.
  const back = across(0, -1);
  blob(back - 40, 214, 250, 132, '#6b4d31', 9);
  for (let i = 0; i < 22; i++) {
    const colors = ['#2f6f8f', '#c98a45', '#e6d6b4', '#8e3b2d', '#d9c08b', '#3f5f4a', '#1f4c73'];
    blob(back - 150 + i * 10.4, 190 + (i % 2) * 58, 7 + (i % 3) * 2.4, 34 + ((i * 7) % 5) * 3, colors[(i * 3) % colors.length]!, 3.4);
  }
  blob(back + 128, 204, 70, 110, '#4f6b45', 13);
  blob(back + 150, 178, 46, 60, '#6d8a56', 11);
  // A destra una porta socchiusa, che dà su un corridoio chiaro.
  blob(across(1, 0.1), 214, 84, 170, '#c9b48e', 12);
  blob(across(1, 0.02), 214, 30, 160, '#e6d5ae', 9);
  // Davanti a sinistra la finestra da cui entra la luce, coi vetri e la tenda.
  const sun = across(WINDOW_LIGHT.x, WINDOW_LIGHT.z);
  const high = (0.5 - Math.asin(WINDOW_LIGHT.y) / Math.PI) * h;
  blob(sun, high + 26, 176, 178, '#e9dcc0', 16);
  for (const col of [-1, 0, 1]) for (const row of [-1, 0, 1]) blob(sun + col * 46, high + 18 + row * 48, 38, 40, '#ffffff', 4);
  blob(sun - 104, high + 40, 34, 210, '#d8c39c', 12);
  blob(sun + 104, high + 40, 34, 210, '#d8c39c', 12);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  return map;
}
