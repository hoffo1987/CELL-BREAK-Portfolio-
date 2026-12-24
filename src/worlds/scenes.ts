import type { WorldFactory } from '../engine/worlds/types';
import type { ArtifactType } from '../types/project';

/** La parte 3D di ogni mondo: codice e modelli a parte, scaricati quando il suo progetto è in scena. */
const SCENES: Record<ArtifactType, () => Promise<WorldFactory>> = {
  voxshow: async () => (await import('./voxshow/scene')).loadScene(),
  versus: async () => (await import('./versus/scene')).loadScene(),
  'last-one': async () => (await import('./last-one/scene')).loadScene(),
  motivo: async () => (await import('./motivo/scene')).loadScene(),
  circuito: async () => (await import('./circuito/scene')).loadScene(),
  fog: async () => (await import('./fog/scene')).loadScene(),
  lanternaria: async () => (await import('./lanternaria/scene')).loadScene(),
  fsr4: async () => (await import('./fsr4/scene')).loadScene(),
  wiiu: async () => (await import('./wiiu/scene')).loadScene(),
  solaris: async () => (await import('./solaris/scene')).loadScene(),
  albero: async () => (await import('./albero/scene')).loadScene(),
  garden: async () => (await import('./garden/scene')).loadScene(),
  'plus-ultra': async () => (await import('./plus-ultra/scene')).loadScene(),
  'today-saver': async () => (await import('./today-saver/scene')).loadScene(),
};

export function loadWorld(type: ArtifactType): Promise<WorldFactory> {
  return SCENES[type]();
}
