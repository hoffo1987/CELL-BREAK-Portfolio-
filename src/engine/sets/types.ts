import type * as THREE from 'three/webgpu';
import type { ProjectEntry } from '../../types/project';
import type { ArtifactEvent, ArtifactFrame, ArtifactRig } from '../artifacts/types';
import type { CelMaterials } from '../celPipeline';
import type { SlotName } from '../palette';
import type { SetKit } from './kit';

/**
 * Un set è il posto in cui l'oggetto sta nella base: la versione dipinta del suo mondo.
 * Usa solo i colori del progetto (gli slot della palette), così il contagocce ricolora anche lui.
 */

export interface SetFrame extends ArtifactFrame {
  /** Secondi da quando il set è entrato in scena. */
  since: number;
  /** Il puntatore sul piano dell'oggetto (z = 0), in unità mondo, già ammorbidito. */
  pointer: THREE.Vector3;
  /** Dove guarda chi guarda, -1..1 sui due assi, y verso l'alto: ammorbidito, vale 0 a riposo. */
  gaze: { readonly x: number; readonly y: number };
  /** 0-1: quanto il puntatore è presente. Scende a zero quando esce o resta fermo a lungo. */
  presence: number;
}

/** L'aria del set: colore verso cui sfuma ciò che è lontano. */
export interface SetAir {
  slot: SlotName;
  tone?: number;
  /** Distanza dalla camera a cui comincia e a cui è piena. La camera sta a 7,1 unità dall'oggetto. */
  from: number;
  to: number;
  /** Quanto copre al massimo, 0-1. */
  max: number;
}

/** Una luce dentro il set: fa salire di banda ciò che le sta vicino. */
export interface SetLamp {
  at: readonly [number, number, number];
  radius: number;
  slot: SlotName;
  tone?: number;
}

export interface HubSet {
  air: SetAir;
  lamp?: SetLamp;
  /** Quanto scurisce l'ombra dell'oggetto, 0-1. Senza valore: 1. Un set senza superfici sotto l'oggetto mette 0. */
  shadow?: number;
  /** Forza del vento, 1 = brezza. */
  wind?: number;
  update?(frame: SetFrame): void;
  /** L'oggetto ha fatto qualcosa: un tasto, un colpo, una luce accesa. */
  onEvent?(event: ArtifactEvent): void;
  /** Colpo sull'oggetto: `origin` in unità mondo, `strength` 0-1. I pezzi del kit sobbalzano già da soli. */
  onImpact?(origin: THREE.Vector3, strength: number): void;
  /** Si è toccato un pezzo creato con `tap`. Il pezzo sobbalza già da solo. */
  onTap?(name: string, point: THREE.Vector3): void;
  onEnter?(): void;
  onLeave?(): void;
  dispose?(): void;
}

export interface SetContext {
  kit: SetKit;
  project: ProjectEntry;
  /** L'oggetto in scena, solo da leggere: per seguire una luce o una rotella. */
  rig: ArtifactRig;
  materials: CelMaterials;
  /** Suoni e colpi, gli stessi eventi dell'oggetto. Solo campioni veri: gli id sono in `audioManifest.ts`. */
  emit(event: ArtifactEvent): void;
  isWebGPU: boolean;
  reducedMotion: boolean;
}

export type SetFactory = (context: SetContext) => HubSet;
