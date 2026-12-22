import type * as THREE from 'three/webgpu';
import type { ProjectEntry } from '../../types/project';
import type { ArtifactFrame, ArtifactRig } from '../artifacts/types';

/**
 * Un mondo è ciò che il progetto diventa quando lo si apre: stesso oggetto, altra materia,
 * altra luce, altro posto. Qui non valgono le regole del cel shading di base.
 */

export type FloatNode = THREE.Node<'float'>;
export type Vec2Node = THREE.Node<'vec2'>;
export type Vec3Node = THREE.Node<'vec3'>;
export type Vec4Node = THREE.Node<'vec4'>;

export interface WorldFrame extends ArtifactFrame {
  /** 0 = ancora nel cel shading, 1 = dentro il mondo. */
  enter: number;
  /** Puntatore in -1..1, y verso l'alto. */
  pointer: THREE.Vector2;
}

/** I fotogrammi della scena, a disposizione della passata finale. Le coordinate sono 0-1. */
export interface WorldBuffers {
  /** Il colore grezzo come nodo texture, per gli effetti già pronti di three (`bloom(source, …)` e simili). */
  source: THREE.TextureNode;
  uv: Vec2Node;
  /** Un pixel in coordinate 0-1. */
  texel: Vec2Node;
  color(at: Vec2Node): Vec4Node;
  /** Normale in spazio camera, -1..1. */
  normal(at: Vec2Node): Vec3Node;
  /** Colore unico per ogni solido: dove cambia passa un contorno. Nero sull'ambiente, salvo `mrtNode`. */
  partId(at: Vec2Node): Vec3Node;
  /** Distanza dalla camera in unità mondo, positiva. */
  depth(at: Vec2Node): FloatNode;
}

export interface WorldWipe {
  /** 0 = si vede ancora il fotogramma congelato, 1 = si vede il mondo. A `progress` 0 deve valere 0 ovunque, a 1 deve valere 1. */
  mask: FloatNode;
  /** Colore del fronte che avanza (premoltiplicato), sopra a entrambi. */
  front?: Vec4Node;
}

export interface WorldView {
  /** Inclinazione della camera verso il basso, in radianti. */
  elevation?: number;
  /** Moltiplica la distanza di riposo. */
  distance?: number;
  /** Posa dell'oggetto a riposo, in radianti. */
  yaw?: number;
  pitch?: number;
  /** L'oggetto poggia su qualcosa: niente galleggiamento. */
  isGrounded?: boolean;
}

export interface WorldSurface {
  map: THREE.Texture;
  /** true = etichetta stampata, false = schermo acceso. */
  printed: boolean;
  boost: number;
}

export interface World {
  /** Fondale, pavimento, luci, particelle. Le luci di Three qui funzionano davvero. */
  environment: THREE.Group;
  /** Cielo o fondo pieno: riempie tutto lo schermo. */
  background: THREE.Node | THREE.Color;
  /** Ciò che si riflette su metalli, vetri e smalti: una texture equirettangolare, anche disegnata a mano. */
  reflections?: { map: THREE.Texture; intensity?: number };
  /** Nebbia della scena, per i materiali con `fog` attivo: vedi `fog()` in three/tsl. */
  fog?: THREE.Node;
  /** Materia dei solidi dell'oggetto. Legge `aCel`: vedi `slotInputs`. */
  solid: THREE.NodeMaterial;
  /** Materia di schermi ed etichette. Senza, la texture si vede com'è. */
  surface?(surface: WorldSurface): THREE.NodeMaterial;
  /** Passata finale: dal fotogramma grezzo al colore definitivo, lineare. */
  compose?(buffers: WorldBuffers): Vec3Node;
  wipe?(uv: Vec2Node, progress: FloatNode): WorldWipe;
  /** Durata del passaggio, in secondi. */
  wipeSeconds?: number;
  view?: WorldView;
  update(frame: WorldFrame): void;
  /** Il mondo è appena diventato visibile, o sta per sparire. */
  onEnter?(): void;
  onLeave?(): void;
  /** Colpo sull'oggetto: `origin` in coordinate mondo, `strength` 0-1. Ogni mondo ha le sue scintille. */
  onImpact?(origin: THREE.Vector3, strength: number): void;
  dispose(): void;
}

export interface WorldContext {
  project: ProjectEntry;
  rig: ArtifactRig;
  renderer: THREE.WebGPURenderer;
  /** Solo da leggere: la muove il motore. Serve ad allineare lo sfondo all'oggetto. */
  camera: THREE.PerspectiveCamera;
  isWebGPU: boolean;
  reducedMotion: boolean;
  /** Passa un valore alla parte scritta: diventa la proprietà CSS `name` di `#scheda` (es. `--rec`). */
  signal(name: `--${string}`, value: number): void;
}

export type WorldFactory = (context: WorldContext) => World;
