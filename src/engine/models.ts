import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three/webgpu';

/** Un modello diviso per materiale: il nome del materiale decide poi lo slot di colore. */
export type ModelPart = ReadonlyMap<string, THREE.BufferGeometry>;
export type Model = ReadonlyMap<string, ModelPart>;

const cache = new Map<string, Promise<Model>>();
let loader: Promise<GLTFLoader> | null = null;

/** Loader e decompressore si scaricano con il primo modello, non con il sito. */
function getLoader(): Promise<GLTFLoader> {
  loader ??= Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/libs/meshopt_decoder.module.js')])
    .then(([gltf, meshopt]) => new gltf.GLTFLoader().setMeshoptDecoder(meshopt.MeshoptDecoder))
    .catch((error: unknown) => {
      // Come per i modelli: un download fallito non resta in memoria.
      loader = null;
      throw error;
    });
  return loader;
}

/** Le misure compresse tornano numeri veri, così pezzi diversi si possono fondere. */
function plain(source: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const { count, itemSize } = source;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) for (let k = 0; k < itemSize; k++) out[i * itemSize + k] = source.getComponent(i, k);
  return new THREE.BufferAttribute(out, itemSize);
}

/** Carica un GLB una volta sola. Le geometrie sono condivise: chi le modifica ne fa una copia. */
export function loadModel(path: string): Promise<Model> {
  const known = cache.get(path);
  if (known) return known;
  const loading = getLoader()
    .then((gltf) => gltf.loadAsync(`${import.meta.env.BASE_URL}models/${path}`))
    .then(({ scene }) => {
      const model = new Map<string, Map<string, THREE.BufferGeometry>>();
      scene.updateMatrixWorld(true);
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const geometry = new THREE.BufferGeometry();
        for (const name of ['position', 'normal', 'uv']) {
          const attribute = object.geometry.getAttribute(name);
          if (attribute) geometry.setAttribute(name, plain(attribute));
        }
        geometry.setIndex(object.geometry.index);
        geometry.applyMatrix4(object.matrixWorld);
        // Un nodo con più materiali diventa un gruppo di mesh: il nome del pezzo è quello del gruppo.
        const owner = object.parent && object.parent !== scene ? object.parent : object;
        const part = model.get(owner.name) ?? new Map<string, THREE.BufferGeometry>();
        part.set((object.material as THREE.Material).name.replace(/^MI_/, ''), geometry);
        model.set(owner.name, part);
      });
      return model;
    });
  cache.set(path, loading);
  // Un download fallito non resta in memoria: al prossimo tentativo si riprova.
  loading.catch(() => cache.delete(path));
  return loading;
}

/** Accorcia una colonna: tutto ciò che sta sopra `above` scende di `by`. Il tratto tagliato dev'essere liscio. */
export function shorten(part: ModelPart, above: number, by: number): ModelPart {
  return mapPart(part, (position) => {
    for (let i = 0; i < position.count; i++) if (position.getY(i) > above) position.setY(i, position.getY(i) - by);
  });
}

export function mapPart(part: ModelPart, edit: (position: THREE.BufferAttribute) => void): ModelPart {
  return new Map(
    [...part].map(([name, source]) => {
      const geometry = source.clone();
      edit(geometry.getAttribute('position') as THREE.BufferAttribute);
      return [name, geometry];
    }),
  );
}

/** Tiene solo i triangoli che stanno tutti sopra `y`. */
export function keepAbove(part: ModelPart, y: number): ModelPart {
  return new Map(
    [...part].flatMap(([name, source]) => {
      const position = source.getAttribute('position');
      const index = source.index!;
      const kept: number[] = [];
      for (let i = 0; i < index.count; i += 3) {
        const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
        if (corners.every((v) => position.getY(v) >= y)) kept.push(...corners);
      }
      if (kept.length === 0) return [];
      const geometry = source.clone();
      geometry.setIndex(kept);
      return [[name, geometry] as const];
    }),
  );
}
