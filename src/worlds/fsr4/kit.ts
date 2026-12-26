import type * as THREE from 'three/webgpu';
import type { ArtifactEvent, ArtifactRig } from '../../engine/artifacts/types';
import type { Spring } from '../../engine/physics';
import type { WorldFrame, WorldShot, WorldTarget } from '../../engine/worlds/types';
import type { Frames } from './frames';
import type { Motion } from './motion';
import type { Tone } from './tone';
import type { Upscaler } from './upscaler';

/** Lo spazio libero dalla scheda, in pixel dell'immagine finale: vale per le scritte attaccate allo schermo. */
export interface Pane {
  w: number;
  h: number;
  /** Quanto è alto un pixel a una unità dalla camera, in unità mondo. */
  pixel: number;
  /** 0-1: quanto lo schermo è basso. I comandi in alto a sinistra arrivano più giù, in proporzione: ciò che sta in mezzo scende con loro. */
  low: number;
  /** Quanto ne prendono i comandi sul lato sinistro, dove stanno accanto alla scena: ciò che è grande si centra in quello che resta. */
  keys: number;
  /** Quanto schermo c'è a sinistra e sopra lo spazio libero, e quanto è grande tutto: per ciò che esce dal quadro. */
  left: number;
  top: number;
  screen: { w: number; h: number };
}

/** Ciò che serve a ogni pezzo di questo mondo. */
export interface Kit {
  rig: ArtifactRig;
  sim: Upscaler;
  frames: Frames;
  camera: THREE.PerspectiveCamera;
  motion: Motion;
  tone: Tone;
  pane: Pane;
  /** Il punto guardato in questo passo. */
  aim: THREE.Vector3;
  /** Quanto la camera sta di lato: vedi `WorldFrame.aside`. */
  aside: { x: number; y: number };
  /** La distanza di riposo della camera con questa impaginazione: le inquadrature la moltiplicano. */
  base: number;
  /** La modalità indicata da una riga della scheda, o -1. */
  cued: number;
  /** Chi ha chiesto meno movimento: niente gira da solo, ogni posto si fa trovare come in una foto riuscita. */
  isCalm: boolean;
  emit(event: ArtifactEvent): void;
  /** Scrive una proprietà sulla scheda, solo se è cambiata. */
  send(name: `--${string}`, value: number): void;
  /** Da liberare insieme al mondo. */
  keep<T extends { dispose(): void }>(thing: T): T;
}

/** Quanto si deve essere in un posto perché ci cominci qualcosa. I posti sono lontani: prima di così davanti alla camera c'è ancora il nero. */
export const ARRIVED = 0.97;

/** Un passo di una molla; per chi ha chiesto meno movimento è già arrivata. */
export function glide(spring: Spring, dt: number, isCalm: boolean): number {
  if (isCalm) spring.snap(spring.target);
  return spring.step(dt);
}

/** Un'inquadratura, e ciò che chiede alla scena oltre alla posa. */
export interface Take extends WorldShot {
  /** Quanto prima e quanto dopo il punto guardato arriva la scala dei grigi, in unità mondo. */
  window: readonly [before: number, after: number];
  /** Dove riposa la linea di confronto nello spazio libero, 0-1. Senza: accostata al bordo dello schermo, da tirare fuori. */
  split?: number;
  /** Guarda in faccia qualcosa di piatto, o lungo un asse: non si rifà per le altre impaginazioni (`framed`), o verrebbe storta. */
  isSquare?: boolean;
}

/** Un posto lontano dall'oggetto: esiste solo mentre lo si guarda. */
export interface Place {
  readonly group: THREE.Group;
  /** Le inquadrature che finiscono qui. */
  readonly takes: Readonly<Record<string, Take>>;
  /** `presence` 0-1: quanto si è dentro una delle sue inquadrature. Non viene chiamata quando è zero. */
  update(frame: WorldFrame, presence: number): void;
  /** Il mondo è stato lasciato, o qui non guarda più nessuno: si torna all'inizio. */
  reset?(): void;
  /** Il mondo è stato lasciato: se ne va anche ciò che chi guarda ci ha messo. */
  clear?(): void;
  over?(ray: THREE.Raycaster): WorldTarget | null;
  /** Il puntatore è uscito dalla scena: niente resta acceso. */
  out?(): void;
  /** Vero se il gesto è suo: da lì in poi riceve `move` e `up`. */
  down?(ray: THREE.Raycaster): boolean;
  move?(dx: number, dy: number): void;
  up?(ray: THREE.Raycaster, isTap: boolean): void;
}
