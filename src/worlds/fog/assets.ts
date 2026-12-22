import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three/webgpu';

/**
 * I GLB della Luna e del Reame portano dati in più per vertice (`_DATO`, `_APRE`): il caricatore comune li scarta,
 * quindi qui se ne usa uno proprio, con gli stessi moduli.
 */
export type Pezzi = ReadonlyMap<string, THREE.BufferGeometry>;

const cache = new Map<string, Promise<Pezzi>>();

export function loadPezzi(file: string): Promise<Pezzi> {
  const known = cache.get(file);
  if (known) return known;
  const loading = read(file);
  cache.set(file, loading);
  loading.catch(() => cache.delete(file));
  return loading;
}

export const assetUrl = (file: string): string => `${import.meta.env.BASE_URL}models/fog/${file}`;

async function read(file: string): Promise<Pezzi> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const { scene }: GLTF = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(assetUrl(file));
  scene.updateMatrixWorld(true);
  const found = new Map<string, THREE.BufferGeometry>();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const source = object.geometry as THREE.BufferGeometry;
    const geometry = new THREE.BufferGeometry();
    for (const [from, to] of [
      ['position', 'position'],
      ['normal', 'normal'],
      ['uv', 'uv'],
      ['_dato', 'dato'],
      ['_apre', 'apre'],
    ] as const) {
      const attribute = source.getAttribute(from);
      if (attribute) geometry.setAttribute(to, plain(attribute));
    }
    geometry.setIndex(source.index);
    geometry.applyMatrix4(object.matrixWorld);
    found.set(object.name, geometry);
  });
  return found;
}

/** Le misure compresse tornano numeri veri: le animazioni le riscrivono a ogni fotogramma. */
function plain(source: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const { count, itemSize } = source;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) for (let k = 0; k < itemSize; k++) out[i * itemSize + k] = source.getComponent(i, k);
  return new THREE.BufferAttribute(out, itemSize);
}
