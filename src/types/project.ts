export type AiModelId = 'claude' | 'gemini' | 'gpt';
export type PortfolioMode = 'main' | 'bsides';
export type ArtifactType = 'voxshow-mic' | 'crt-monitor' | 'deck-player' | 'tape-synth' | 'modchip-board';
export type ProjectStatus = 'SHIPPED' | 'IN_DEV' | 'PROTOTYPE' | 'EXPERIMENT';

export interface AiContribution {
  model: AiModelId;
  /** 0-100, la somma dei contributi del progetto fa 100. */
  share: number;
  role: string;
  /** Una frase concreta su cosa ha risolto quel modello. */
  highlight: string;
}

export interface ExplodedCallout {
  /** Corrisponde a una ArtifactPart.id dell'artefatto 3D. */
  partId: string;
  label: string;
  /** Colora il badge del pezzo esploso. */
  owner: AiModelId;
  /** Nota tecnica, max 80 caratteri. */
  detail: string;
}

export interface ProjectTheme {
  /** Fallback sRGB + LED del DualSense. */
  accentHex: string;
  accentOklch: string;
  secondaryOklch: string;
  bgOklch: string;
  inkHex: string;
  /** Valori > 1.0 per HDR Extended. */
  hdrRimRgb: [number, number, number];
}

export interface ProjectAudioConfig {
  bgmUrl?: string;
  ambienceUrl?: string;
  /** ID nel manifest audio (es. "crt_switch", "mic_switch", "deck_eject"). */
  interactSfxId: string;
}

export interface ProjectMedia {
  /** Se presente sostituisce il feed procedurale via VideoTexture. */
  videoUrl?: string;
  repoUrl?: string;
  liveUrl?: string;
}

export interface ProjectMetric {
  label: string;
  value: string;
}

export interface ProjectEntry {
  id: string;
  slug: string;
  /** Corto: è la tipografia gigante dietro al 3D. */
  title: string;
  /** Come spezzare il titolo gigante su più righe (default: una riga). */
  titleLines?: string[];
  subtitle: string;
  mode: PortfolioMode;
  yearMonth: string;
  status: ProjectStatus;
  artifact: ArtifactType;
  theme: ProjectTheme;
  audio: ProjectAudioConfig;
  stack: string[];
  summary: string;
  /** Commento autoironico mostrato in Chaos Mode / Ask the Build. */
  chaosComment: string;
  /** Max 4 metriche stile benchmark. */
  metrics: ProjectMetric[];
  aiSquad: AiContribution[];
  explodedCallouts: ExplodedCallout[];
  interactiveHint: string;
  media?: ProjectMedia;
}

export interface AiModelInfo {
  id: AiModelId;
  name: string;
  /** Tasto rapido (1/2/3). */
  key: string;
  hex: string;
  oklch: string;
}

export interface ProjectsFile {
  squad: AiModelInfo[];
  projects: ProjectEntry[];
}

/** Volumi del mixer, 0-1. */
export interface MixerLevels {
  master: number;
  sfx: number;
  bgm: number;
}

export type RenderQuality = 'auto' | 'sharp' | 'performance';

/** Palette sostituita al volo dal contagocce (EyeDropper). */
export type ThemeOverride = Pick<
  ProjectTheme,
  'accentHex' | 'accentOklch' | 'secondaryOklch' | 'bgOklch' | 'hdrRimRgb'
>;
