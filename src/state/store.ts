import { useSyncExternalStore } from 'react';
import type { AudioReport, TrackInfo } from '../audio/RealAudioEngine';
import type { DualSenseStatus } from '../capabilities/dualsenseHid';
import type { ArtifactControl } from '../engine/artifacts/types';
import type { Telemetry } from '../engine/CellBreakEngine';
import type { MixerLevels, PortfolioMode, RenderQuality, ThemeOverride } from '../types/project';
import { PROJECTS, projectFromUrl } from './projects';

export interface AppState {
  projectId: string;
  mode: PortfolioMode;
  /** Dentro il mondo del progetto. */
  drawerOpen: boolean;
  /** Cosa si vede sullo sfondo: la base, l'immagine ferma del mondo o il mondo in 3D. */
  scene: 'hub' | 'still' | 'live';
  overlayOpen: boolean;
  /** La tavola con tutti i progetti copre il palco. */
  indexOpen: boolean;
  exploded: boolean;
  muted: boolean;
  /** Spenta finché qualcuno non la chiede. */
  music: boolean;
  levels: MixerLevels;
  /** Lettere e numeri comandano il palco. Chi detta a voce le spegne: ogni parola sarebbe una raffica di comandi. */
  hotkeys: boolean;
  /** Ha già cambiato progetto con un taglio: la nota che insegna il gesto non serve più. Finché le preferenze non si sono lette si dà per vero. */
  hasCut: boolean;
  /** Flat Mode: render loop fermo, sito navigabile in 2D. */
  flat: boolean;
  /** Flat Mode si è accesa da sola perché l'oggetto non si è scaricato: dura fino al prossimo progetto. */
  isMissing: boolean;
  quality: RenderQuality;
  /** Palette rubata dal contagocce, null = quella del progetto. */
  palette: ThemeOverride | null;
  stage: 'loading' | 'ready' | 'failed';
  /** L'oggetto del progetto scelto si sta ancora scaricando: sul palco c'è il suo schizzo. */
  isAwaiting: boolean;
  /** Il palco 3D dipinge da sé sfondo e titolo: quelli della pagina restano solo per chi legge senza vederli. */
  isPainted: boolean;
  telemetry: Telemetry | null;
  notice: string | null;
  /** Comandi fisici dell'artefatto in scena. */
  controls: readonly ArtifactControl[];
  audio: AudioReport;
  track: TrackInfo | null;
  /** Nome del gamepad collegato. */
  pad: string | null;
  dualsense: DualSenseStatus;
  /** Carico della macchina, null se il browser non lo espone. */
  pressure: PressureState | null;
  /** Cosa mostra la finestra in primo piano, null se è chiusa. */
  popout: PopoutView | null;
  /** Una regia su un'altra finestra sta comandando il palco. */
  regia: boolean;
}

export type PopoutView = 'deck' | 'player';

/** Ogni comando del sito passa da qui: HUD, tastiera, gamepad, finestra PiP e regia remota. */
export type Command =
  | { type: 'step'; direction: 1 | -1 }
  | { type: 'open'; id: string }
  | { type: 'mode' }
  /** `amount` 0-1 per l'apertura analogica del grilletto. */
  | { type: 'explode'; open?: boolean; amount?: number }
  | { type: 'drawer'; open?: boolean }
  | { type: 'overlay'; open?: boolean }
  | { type: 'index'; open?: boolean }
  /** Un passo nella griglia della tavola indice. */
  | { type: 'browse'; dx: -1 | 0 | 1; dy: -1 | 0 | 1 }
  | { type: 'control'; id: string; phase: 'down' | 'up' }
  | { type: 'mute' }
  | { type: 'level'; bus: keyof MixerLevels; value: number }
  | { type: 'hotkeys' }
  | { type: 'flat' }
  | { type: 'quality'; value: RenderQuality }
  /** null = torna ai colori del progetto. */
  | { type: 'palette'; hex: string | null }
  /** Accende o spegne la musica. */
  | { type: 'playback' }
  | { type: 'popout'; view: PopoutView }
  | { type: 'regia' }
  | { type: 'dualsense' }
  | { type: 'escape' };

export type Dispatch = (command: Command) => void;

const initialProject = projectFromUrl() ?? PROJECTS[0]!;
/** La pagina si è ricaricata dentro un mondo: ci si ritrova lì. Lo ricorda la voce della cronologia (backButton.ts). */
const isInside = (history.state as { isInside?: boolean } | null)?.isInside === true;

let state: AppState = {
  projectId: initialProject.id,
  mode: initialProject.mode,
  drawerOpen: isInside,
  scene: isInside ? 'still' : 'hub',
  overlayOpen: false,
  indexOpen: false,
  exploded: false,
  muted: false,
  music: false,
  levels: { master: 0.9, sfx: 0.9, bgm: 0.7 },
  hotkeys: true,
  hasCut: true,
  flat: false,
  isMissing: false,
  quality: 'auto',
  palette: null,
  stage: 'loading',
  isAwaiting: false,
  isPainted: false,
  telemetry: null,
  notice: null,
  controls: [],
  audio: { found: 0, total: 0, hasMusic: false, isReadable: true },
  track: null,
  pad: null,
  dualsense: 'off',
  pressure: null,
  popout: null,
  regia: false,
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
