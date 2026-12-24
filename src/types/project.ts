export type PortfolioMode = 'main' | 'bsides';

/** Un tipo per progetto: è anche il nome della cartella in `src/worlds/` e del poster. */
export type ArtifactType =
  | 'voxshow'
  | 'versus'
  | 'last-one'
  | 'motivo'
  | 'circuito'
  | 'fog'
  | 'lanternaria'
  | 'fsr4'
  | 'wiiu'
  | 'solaris'
  | 'albero'
  | 'garden'
  | 'plus-ultra'
  | 'today-saver';

export interface ProjectCredit {
  /** Persona, modello o strumento, come risulta dal progetto. */
  who: string;
  did: string;
}

export interface ExplodedCallout {
  /** Corrisponde a una ArtifactPart.id dell'artefatto 3D. */
  partId: string;
  label: string;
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
  /** Tre tinte in più per l'oggetto 3D (slot `tint1`-`tint3`), in OKLCH. */
  tints: [string, string, string];
}

export interface ProjectAudioConfig {
  bgmUrl?: string;
  ambienceUrl?: string;
  /** Suono del gesto principale: ID nel manifest audio. */
  interactSfxId: string;
}

export interface ProjectLink {
  label: string;
  url: string;
}

export interface ProjectShot {
  src: string;
  width: number;
  height: number;
  /** Cosa si vede: è anche la didascalia. */
  alt: string;
}

export interface ProjectFact {
  label: string;
  value: string;
}

export interface ProjectFeature {
  title: string;
  text: string;
}

export interface ProjectEntry {
  id: string;
  slug: string;
  /** Corto: è la tipografia gigante dietro al 3D. */
  title: string;
  /** Come spezzare il titolo gigante su più righe (default: una riga). */
  titleLines?: string[];
  /** Cos'è, in poche parole: "Party game di doppiaggio". */
  kind: string;
  mode: PortfolioMode;
  /** Quando ci si è lavorato, scritto per esteso. */
  period: string;
  /** A che punto è davvero, in una riga. */
  status: string;
  artifact: ArtifactType;
  theme: ProjectTheme;
  audio: ProjectAudioConfig;
  /** Una frase, per il menu. */
  tagline: string;
  summary: string;
  /** La stessa cosa detta senza cravatta, per il lato B. */
  aside: string;
  stack: string[];
  /** Numeri veri, contati nel progetto. Massimo 4. */
  facts: ProjectFact[];
  features: ProjectFeature[];
  /** Come è andata davvero: bocciature, bug, scelte. */
  stories: string[];
  credits: ProjectCredit[];
  /** Cosa manca o non è stato provato. */
  limits: string[];
  links: ProjectLink[];
  /** Schermate vere del progetto, in `public/shots/`. */
  shots: ProjectShot[];
  explodedCallouts: ExplodedCallout[];
  interactiveHint: string;
}

export interface ProjectsFile {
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
export type ThemeOverride = Pick<ProjectTheme, 'accentHex' | 'accentOklch' | 'secondaryOklch' | 'bgOklch' | 'hdrRimRgb'>;
