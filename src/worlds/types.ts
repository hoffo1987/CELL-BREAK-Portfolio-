import type { ReactNode } from 'react';
import type { ArtifactControl } from '../engine/artifacts/types';
import type { Dispatch } from '../state/store';
import type { ProjectEntry } from '../types/project';

/** Cosa riceve la parte scritta di un mondo. Il contenuto arriva tutto da projects.json. */
export interface PanelProps {
  project: ProjectEntry;
  /** Comandi dell'oggetto 3D; vuoto in Flat Mode. */
  controls: readonly ArtifactControl[];
  isExploded: boolean;
  dispatch: Dispatch;
  /** "Ask the Build", solo nei browser che hanno un modello locale. */
  ask: ReactNode;
}
