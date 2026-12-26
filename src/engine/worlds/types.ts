import type * as THREE from 'three/webgpu';
import type { ProjectEntry } from '../../types/project';
import type { ArtifactEvent, ArtifactFrame, ArtifactRig, ControlKind } from '../artifacts/types';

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
  /** Lo stesso puntatore, smorzato: torna al centro quando esce dalla pagina. Col dito resta fermo. */
  gaze: Readonly<{ x: number; y: number }>;
  /** Quanto si è dentro un'inquadratura di `shots`, 0-1 e smorzato: la scena può reagire a ciò che si sta leggendo. */
  shot(name: string): number;
  /** Quanto si è scorsa la scheda: 0 in cima, 1 in fondo, smorzato. */
  progress: number;
  /** Il `data-cue` dell'elemento della scheda sotto il puntatore o col fuoco: le parole indicano le cose. */
  cue: string | null;
  /**
   * La camera sta di lato perché l'oggetto lasci posto alla scheda: tangente di quell'angolo. Dipende solo dall'impaginazione,
   * non dal puntatore né dalle inquadrature. Un fondale lontano `d` resta dietro all'oggetto se si sposta di `-aside.x * d`.
   */
  aside: Readonly<{ x: number; y: number }>;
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
  /** Quanto la camera si sporge col puntatore e respira da sola: 1 = normale, 0 = ferma, per chi ha quinte piatte o accumula fotogrammi. */
  sway?: number;
}

/**
 * Un'inquadratura con un nome. La parte scritta la chiama con `data-shot` sulla sezione che si sta leggendo:
 * mentre la sezione sale, la camera ci arriva. Ciò che manca resta com'è a riposo. Può avere getter, si rilegge a ogni fotogramma.
 */
export interface WorldShot extends Pick<WorldView, 'elevation' | 'distance' | 'yaw' | 'pitch'> {
  /** Il punto al centro dello spazio libero, in unità mondo. A riposo è l'origine, dove sta l'oggetto. */
  look?: readonly [x: number, y: number, z: number];
  /** Giro della camera attorno a quel punto, in radianti: positivo = si sposta a destra. */
  orbit?: number;
  /** Orizzonte storto, in radianti. */
  roll?: number;
  /** Campo visivo in gradi, 38 a riposo. Cambia solo la prospettiva: quanto è grande l'oggetto lo decide `distance`. */
  fov?: number;
}

/** Qualcosa di vivo sotto il puntatore. */
export interface WorldTarget {
  id: string;
  /** Nome accanto al cursore: dice cosa succede a toccarlo. */
  label: string;
  /** Forma del cursore. Di norma `press`. */
  kind?: ControlKind;
}

/** Ciò che la mano può fare nel mondo oltre a prendere l'oggetto, che ha sempre la precedenza. */
export interface WorldHand {
  over(ray: THREE.Raycaster): WorldTarget | null;
  /** La mano scende. Vero se il mondo prende il gesto per sé: `move` e `up` lo seguono anche fuori dal bersaglio. */
  down(ray: THREE.Raycaster): boolean;
  /** Spostamento in altezze di schermo, y verso l'alto. */
  move?(ray: THREE.Raycaster, dx: number, dy: number): void;
  /** `isTap`: la mano non si è mossa. */
  up?(ray: THREE.Raycaster, isTap: boolean): void;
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
  /** Le inquadrature che la parte scritta può chiamare. */
  shots?: Readonly<Record<string, WorldShot>>;
  hand?: WorldHand;
  update(frame: WorldFrame): void;
  /** Il mondo è appena diventato visibile, o sta per sparire. */
  onEnter?(): void;
  onLeave?(): void;
  /**
   * L'oggetto lascia questa scena: qui torna com'è alla base ciò che il mondo gli ha cambiato, tranne i materiali. Succede anche mentre
   * il mondo è a schermo, quando il motore fotografa la base che si scoprirà uscendo: al passo dopo `update` lo risistema.
   */
  release?(): void;
  /** Colpo sull'oggetto: `origin` in coordinate mondo, `strength` 0-1. Ogni mondo ha le sue scintille. */
  onImpact?(origin: THREE.Vector3, strength: number): void;
  /** Un tocco dove non c'è né l'oggetto né un bersaglio di `hand`. */
  onTap?(ray: THREE.Raycaster): void;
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
  /** Suoni, colpi e vibrazioni del mondo: gli stessi eventi dell'oggetto. Mai a ogni fotogramma. */
  emit(event: ArtifactEvent): void;
}

export type WorldFactory = (context: WorldContext) => World;
