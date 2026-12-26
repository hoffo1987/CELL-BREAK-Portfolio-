import type * as THREE from 'three/webgpu';
import type { ArtifactEvent, ArtifactRig } from '../../../engine/artifacts/types';
import type { WorldContext, WorldTarget } from '../../../engine/worlds/types';
import type { Atlas } from '../atlas';
import type { Inks } from '../ink';
import type { Layout } from '../layout';
import type { WordId } from '../letters';
import type { VialState } from '../powers';
import type { Press } from '../press';

/** I livelli di `THREE.Layers`: la camera vera vede solo `scene`, quelle delle vignette scelgono. */
export const LAYER = { scene: 1, props: 2, bones: 4, kit: 8 } as const;

/** Ciò che un pezzo di scena può usare del teatro. */
export interface Backstage {
  inks: Inks;
  rig: ArtifactRig;
  camera: THREE.PerspectiveCamera;
  press: Press['values'];
  layout: Layout;
  atlas: Atlas;
  emit(event: ArtifactEvent): void;
  signal: WorldContext['signal'];
  /** Stampa una parola della pagina: posto nella tavola, larghezza e giro. Senza `id` la toglie. La 0 sta sotto alla fiala, 1-3 davanti a tutto. */
  stamp(slot: 0 | 1 | 2 | 3, id: WordId | null, u?: number, v?: number, size?: number, tilt?: number): void;
  /** Quanto colore resta nella fiala, 1 piena e 0 grigia, e in quanti secondi ci arriva. */
  flood(amount: number, seconds?: number): void;
}

export interface SetFrame {
  dt: number;
  time: number;
  /** Secondi da quando la tavola è sotto gli occhi. */
  since: number;
  onTwos: boolean;
  tick12: number;
  /** Il `data-cue` acceso nella scheda. */
  cue: string | null;
  isCalm: boolean;
  /** La tavola: uno stesso pezzo può fare da protagonista in una e da comparsa in un'altra. */
  page: string;
  /** Il foglio lasciato a metà è tornato giù: la pagina era già letta, e non rifà la sua entrata. */
  isAgain: boolean;
  state: VialState;
}

/** Dove sta la mano. */
export interface Touch {
  ray: THREE.Raycaster;
  /** Posto nella tavola: 0-1 in larghezza, 0-0.795 in altezza. */
  u: number;
  v: number;
  /** La vignetta sotto la mano, -1 se è carta, e il raggio che parte dalla sua camera. */
  panel: number;
  inner: THREE.Raycaster;
}

/** Ciò che una tavola ha in più della fiala. Si costruisce una volta sola e si accende quando la sua pagina arriva. */
export interface StageSet {
  readonly group: THREE.Group;
  /** La sua pagina arriva: tutto alla posa di partenza. */
  open(frame: SetFrame): void;
  /** Se n'è andata: niente resta acceso. */
  close(): void;
  step(frame: SetFrame): void;
  /** La carta è stata colpita, `power` 0-1: ciò che ci sta disegnato sopra sussulta. */
  jolt?(power: number): void;
  /** In quel punto sta davanti alla fiala: il tocco non è della fiala. */
  covers?(touch: Touch): boolean;
  over?(touch: Touch): WorldTarget | null;
  grab?(touch: Touch): boolean;
  /** Spostamento in altezze di schermo, y verso l'alto. */
  drag?(dx: number, dy: number, touch: Touch): void;
  drop?(isTap: boolean): void;
  dispose(): void;
}
