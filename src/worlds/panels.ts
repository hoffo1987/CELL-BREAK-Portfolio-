import { type ComponentType, useEffect, useReducer } from 'react';
import type { ArtifactType } from '../types/project';
import type { PanelProps } from './types';

/** La parte scritta di ogni mondo, con il suo CSS e i suoi caratteri. */
const PANELS: Record<ArtifactType, () => Promise<{ Panel: ComponentType<PanelProps> }>> = {
  voxshow: () => import('./voxshow/Panel'),
  versus: () => import('./versus/Panel'),
  'last-one': () => import('./last-one/Panel'),
  motivo: () => import('./motivo/Panel'),
  circuito: () => import('./circuito/Panel'),
  fog: () => import('./fog/Panel'),
  lanternaria: () => import('./lanternaria/Panel'),
  fsr4: () => import('./fsr4/Panel'),
  wiiu: () => import('./wiiu/Panel'),
  solaris: () => import('./solaris/Panel'),
  albero: () => import('./albero/Panel'),
  garden: () => import('./garden/Panel'),
  'plus-ultra': () => import('./plus-ultra/Panel'),
  'today-saver': () => import('./today-saver/Panel'),
};

const loaded = new Map<ArtifactType, ComponentType<PanelProps> | 'missing'>();

/** Scarica il pannello prima che serva: all'apertura è già pronto, senza un fotogramma vuoto. */
export async function preloadPanel(type: ArtifactType): Promise<void> {
  if (loaded.has(type) && loaded.get(type) !== 'missing') return;
  try {
    loaded.set(type, (await PANELS[type]()).Panel);
  } catch (error) {
    console.warn(`[cell-break] pannello "${type}" non scaricato`, error);
    loaded.set(type, 'missing');
  }
}

/** null = sta arrivando, 'missing' = non è arrivato: resta la scheda semplice. */
export function usePanel(type: ArtifactType, isNeeded: boolean): ComponentType<PanelProps> | 'missing' | null {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const panel = loaded.get(type) ?? null;
  useEffect(() => {
    if (!isNeeded || panel !== null) return;
    let isStale = false;
    void preloadPanel(type).then(() => {
      if (!isStale) refresh();
    });
    return () => {
      isStale = true;
    };
  }, [type, isNeeded, panel]);
  return panel;
}
