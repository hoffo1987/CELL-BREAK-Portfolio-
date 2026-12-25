import type { ArtifactType } from '../../types/project';
import type { SetFactory } from './types';

/** Un file per set, col nome dell'oggetto. Si scarica insieme al suo progetto; senza, la fascia resta a tinta piatta. */
const FILES = import.meta.glob<{ create: SetFactory }>(['./*.ts', '!./index.ts', '!./kit.ts', '!./types.ts']);

const loading = new Map<ArtifactType, Promise<SetFactory | null>>();

export function loadSet(type: ArtifactType): Promise<SetFactory | null> {
  const known = loading.get(type);
  if (known) return known;
  const promise = FILES[`./${type}.ts`]?.().then((module) => module.create) ?? Promise.resolve(null);
  loading.set(type, promise);
  promise.catch(() => loading.delete(type));
  return promise;
}
