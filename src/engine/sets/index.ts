import type { ArtifactType } from '../../types/project';
import type { SetFactory } from './types';

/** Ogni set si scarica insieme al suo progetto. Senza set, la fascia resta a tinta piatta. */
const LOADERS: Partial<Record<ArtifactType, () => Promise<{ create: SetFactory }>>> = {
  voxshow: () => import('./voxshow'),
};

const loading = new Map<ArtifactType, Promise<SetFactory | null>>();

export function loadSet(type: ArtifactType): Promise<SetFactory | null> {
  const known = loading.get(type);
  if (known) return known;
  const promise = LOADERS[type]?.().then((module) => module.create) ?? Promise.resolve(null);
  loading.set(type, promise);
  promise.catch(() => loading.delete(type));
  return promise;
}
