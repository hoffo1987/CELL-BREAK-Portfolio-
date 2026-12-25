import * as THREE from 'three/webgpu';
import { GRAIN_SIZE, grainPixels } from './grainPixels';

/** La grana di `grainPixels` come texture del palco. */
export function createGrain(): THREE.DataTexture {
  const texture = new THREE.DataTexture(grainPixels(), GRAIN_SIZE, GRAIN_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = 'grana';
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
