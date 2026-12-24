import type { ArtifactType } from '../../types/project';
import type { ArtifactFactory } from './types';

/** Ogni oggetto si scarica quando serve, insieme ai suoi modelli se ne ha. */
const LOADERS: Record<ArtifactType, () => Promise<ArtifactFactory>> = {
  voxshow: async () => (await import('./createVoxShow')).load(),
  versus: async () => (await import('./createVersus')).load(),
  'last-one': async () => (await import('./createLastOne')).load(),
  motivo: async () => (await import('./createMotivo')).load(),
  circuito: async () => (await import('./createCircuito')).load(),
  fog: async () => (await import('./createFog')).load(),
  lanternaria: async () => (await import('./createLanternaria')).load(),
  fsr4: async () => (await import('./createFsr4')).load(),
  wiiu: async () => (await import('./createWiiU')).load(),
  solaris: async () => (await import('./createSolaris')).load(),
  albero: async () => (await import('./createAlbero')).load(),
  garden: async () => (await import('./createGarden')).load(),
  'plus-ultra': async () => (await import('./createPlusUltra')).load(),
  'today-saver': async () => (await import('./createTodaySaver')).load(),
};

const loading = new Map<ArtifactType, Promise<ArtifactFactory>>();

export function loadArtifact(type: ArtifactType): Promise<ArtifactFactory> {
  const known = loading.get(type);
  if (known) return known;
  const promise = LOADERS[type]();
  loading.set(type, promise);
  promise.catch(() => loading.delete(type));
  return promise;
}
