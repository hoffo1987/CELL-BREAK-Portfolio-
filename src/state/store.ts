import { useSyncExternalStore } from 'react';
import type { Telemetry } from '../engine/CellBreakEngine';
import type { AiModelId, MixerLevels, PortfolioMode, RenderQuality, ThemeOverride } from '../types/project';
import { PROJECTS, projectFromUrl } from './projects';

export interface AppState {
  projectId: string;
  mode: PortfolioMode;
  filter: AiModelId | null;
  drawerOpen: boolean;
  overlayOpen: boolean;
  exploded: boolean;
  muted: boolean;
  levels: MixerLevels;
  /** Flat Mode: render loop fermo, sito navigabile in 2D. */
  flat: boolean;
  quality: RenderQuality;
  /** Palette rubata dal contagocce, null = quella del progetto. */
  palette: ThemeOverride | null;
  stage: 'loading' | 'ready' | 'failed';
  telemetry: Telemetry | null;
  notice: string | null;
}

/** Ogni comando del sito passa da qui: HUD, tastiera, gamepad, finestra PiP e regia remota. */
export type Command =
  | { type: 'step'; direction: 1 | -1 }
  | { type: 'open'; id: string }
  | { type: 'mode' }
  | { type: 'filter'; model: AiModelId | null }
  | { type: 'explode'; open?: boolean }
  | { type: 'drawer'; open?: boolean }
  | { type: 'overlay'; open?: boolean }
  | { type: 'control'; id: string; phase: 'down' | 'up' }
  | { type: 'mute' }
  | { type: 'level'; bus: keyof MixerLevels; value: number }
  | { type: 'flat' }
  | { type: 'quality'; value: RenderQuality }
  | { type: 'palette-reset' }
  | { type: 'escape' };

export type Dispatch = (command: Command) => void;

const initialProject = projectFromUrl() ?? PROJECTS[0]!;

let state: AppState = {
  projectId: initialProject.id,
  mode: initialProject.mode,
  filter: null,
  drawerOpen: false,
  overlayOpen: false,
  exploded: false,
  muted: false,
  levels: { master: 0.9, sfx: 0.9, bgm: 0.7 },
  flat: false,
  quality: 'auto',
  palette: null,
  stage: 'loading',
  telemetry: null,
  notice: null,
};

const listeners = new Set<() => void>();

export const store = {
  get: (): AppState => state,
  set(patch: Partial<AppState>): void {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useApp<T>(select: (state: AppState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(state));
}
