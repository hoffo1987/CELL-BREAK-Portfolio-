import * as THREE from 'three/webgpu';
import nuovi from './altri.png';
import { assetUrl } from './assets';

/** L'atlante misura 8x16 tasselli da 16 texel: sopra i blocchi del Reame, sotto quelli disegnati per questo posto. */
export const TASSELLO = 16;
export const ATLANTE = { largo: 128, alto: 256 } as const;

export async function loadAtlante(): Promise<THREE.Texture> {
  const [reame, altri] = await Promise.all([assetUrl('reame.png'), nuovi].map((file) => new THREE.ImageLoader().loadAsync(file)));
  const canvas = document.createElement('canvas');
  canvas.width = ATLANTE.largo;
  canvas.height = ATLANTE.alto;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(reame!, 0, 0);
  ctx.drawImage(altri!, 0, ATLANTE.alto / 2);
  const map = new THREE.CanvasTexture(canvas);
  map.magFilter = THREE.NearestFilter;
  map.minFilter = THREE.NearestMipmapLinearFilter;
  map.flipY = false;
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}
