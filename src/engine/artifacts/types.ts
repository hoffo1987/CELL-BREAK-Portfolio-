import type * as THREE from 'three/webgpu';
import type { SfxId } from '../../data/audioManifest';
import type { ArtifactType, ProjectEntry } from '../../types/project';
import type { LiveTextures } from '../liveTextures';
import type { ArtifactKit } from './kit';

/** Energia delle bande audio, 0-1. `live` è falso quando nessuna traccia sta suonando. */
export interface AudioBands {
  live: boolean;
  bass: number;
  mid: number;
  high: number;
  /** 16 bande logaritmiche, 0-1. */
  spectrum: Float32Array;
}

/** Tutto ciò che un artefatto può chiedere al resto del sito. */
export type ArtifactEvent =
  | { type: 'sfx'; id: SfxId; gain?: number; rate?: number }
  /** Colpo pesante: hitstop, scintille, FOV kick, vibrazione. `strength` 0-1. */
  | { type: 'impact'; strength: number; partId?: string }
  /** Tocco leggero: solo squash e una vibrazione breve. */
  | { type: 'tap'; strength: number }
  /** Rotazione impressa all'artefatto, in rad/s. */
  | { type: 'spin'; yaw: number; pitch?: number }
  /** Apertura del filtro sulla musica: 1 = cristallino, 0 = chiuso. */
  | { type: 'music-filter'; openness: number }
  | { type: 'music-rate'; rate: number }
  | { type: 'track'; playing: boolean }
  /** Potenza del rim-light HDR, 0-1.4 (0.75 a riposo). */
  | { type: 'rim'; power: number }
  /** Un comando ora fa altro (etichetta) o è acceso/spento: i bottoni del sito si allineano. */
  | { type: 'control'; id: string; label?: string; isOn?: boolean };

export type ControlKind = 'press' | 'hold' | 'drag-y';

/** Un comando fisico dell'artefatto. Il HUD ne crea anche una versione da tastiera. */
export interface ArtifactControl {
  id: string;
  partId: string;
  /** Nome leggibile, usato anche come etichetta accessibile. */
  label: string;
  kind: ControlKind;
  /** Solo per gli interruttori: acceso o spento, letto anche da chi usa un lettore di schermo. */
  isOn?: boolean;
}

export interface ArtifactPart {
  /** Corrisponde a ExplodedCallout.partId in projects.json. */
  id: string;
  /**
   * Nodo mosso SOLO dal motore (exploded view, sobbalzo al click).
   * Le animazioni dell'artefatto muovono i figli, mai questo.
   */
  object: THREE.Group;
  /** Posizione a riposo, letta dal motore alla costruzione. */
  base: THREE.Vector3;
  explodedOffset: THREE.Vector3;
  explodedRotation: THREE.Euler;
  /** Punto (locale al pezzo) a cui si aggancia il callout. */
  anchor: THREE.Vector3;
}

export interface ArtifactFrame {
  /** Secondi, 0 durante l'hitstop. */
  dt: number;
  time: number;
  /** Avanza a 12 fps: per tutto ciò che deve sembrare animato a mano. */
  tick12: number;
  /** true solo nel frame in cui tick12 è cambiato. */
  onTwos: boolean;
  audio: AudioBands;
  /** 0 = chiuso, 1 = esploso. */
  explode: number;
  reducedMotion: boolean;
}

export interface ArtifactRig {
  type: ArtifactType;
  root: THREE.Group;
  parts: ArtifactPart[];
  controls: ArtifactControl[];
  update(frame: ArtifactFrame): void;
  /** Pressione su un controllo (o rilascio, per i controlli `hold`). */
  onControl(controlId: string, phase: 'down' | 'up'): void;
  /** Trascinamento verticale su un controllo `drag-y`; `delta` in unità mondo, positivo verso l'alto. */
  onControlDrag?(controlId: string, delta: number): void;
  /** Click su un pezzo che non è un controllo. `local` è in coordinate dell'artefatto. */
  onPartClick(partId: string, local: THREE.Vector3): void;
  /** La traccia è partita o si è fermata per una causa esterna: allinea tasti e luci senza rimandare `track`. */
  onTrackChange?(playing: boolean): void;
  /** Chiamata quando l'artefatto esce di scena: riporta a zero audio e luci. */
  onLeave?(): void;
  dispose(): void;
}

export interface ArtifactContext {
  kit: ArtifactKit;
  live: LiveTextures;
  project: ProjectEntry;
  /** Il suono del gesto principale, scelto da `audio.interactSfxId` in projects.json. */
  interactSfx: SfxId;
  emit(event: ArtifactEvent): void;
}

export type ArtifactFactory = (context: ArtifactContext) => ArtifactRig;
