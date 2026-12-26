import * as THREE from 'three/webgpu';
import type { WorldShot } from '../../engine/worlds/types';
import { freeArea } from '../freeArea';
import { SCREEN } from './hall';

/**
 * I posti della cinepresa. Ognuno si descrive come sul set: dove sta l'occhio, che cosa guarda, quanto se ne deve vedere.
 * Da qui escono i numeri del contratto (`look`, `distance`, `orbit`, `elevation`, `fov`) per qualunque impaginazione:
 * l'occhio resta dov'è e si allarga il campo, invece di indietreggiare attraverso le pareti.
 *
 * L'obiettivo è decentrabile, come quelli per l'architettura: la camera guarda dritta il soggetto e il fotogramma scivola di lato
 * per lasciare posto alla scheda. Il telo resta un rettangolo, le linee verticali restano verticali.
 */

/** Tangente di metà campo visivo a riposo, e misure con cui il motore sceglie la distanza di riposo. */
const REST_TAN = Math.tan((19 * Math.PI) / 180);
const REST_DISTANCE = 7.1;
const FRAME_HALF = 1.95;
/** Punto attorno a cui la camera ondeggia col puntatore: se fosse sul telo, dalla platea si attraverserebbero le poltrone. */
const PIVOT = 11;

type Point = readonly [x: number, y: number, z: number];

export interface StationPlan {
  eye: Point;
  target: Point;
  /** Mezza larghezza e mezza altezza, alla distanza del bersaglio, che devono stare nello spazio libero. */
  half: readonly [w: number, h: number];
  /** Le coordinate partono dall'asse della sala, che si sposta con l'impaginazione. Falso = dal leggio. */
  inHall?: boolean;
  /** Camera in bolla e parallela alla sala: prospettiva centrale, il bersaglio si raggiunge solo decentrando. */
  isLevel?: boolean;
}

/** Tra questi due posti la linea retta passerebbe dentro qualcosa. */
export interface Passage<Name extends string> {
  /** `null` = la posa di riposo. */
  between: readonly [Name | null, Name];
  /** Di quanto si scosta la camera a metà strada, di lato e in alto. */
  by: readonly [x: number, y: number];
  /** Lo stesso in verticale: lì l'asse della sala passa per il leggio, e in mezzo ci sono altre cose. */
  upright?: readonly [x: number, y: number];
}

const turn = new THREE.Euler(0, 0, 0, 'YXZ');
const basis = new THREE.Matrix4();
const inverse = new THREE.Matrix4();
const arm = new THREE.Vector3();

class Station implements WorldShot {
  readonly look: [number, number, number] = [0, 0, 0];
  distance = 1;
  elevation = 0;
  orbit = 0;
  fov = 38;
  /** Decentramento, in mezzi schermi: dove finisce l'asse ottico. */
  readonly shift = { x: 0, y: 0 };
  /** Quanto dista il bersaglio lungo l'asse dell'obiettivo: è dove si mette a fuoco. */
  depth = 7;
  private readonly eye = new THREE.Vector3();
  /** Metà dello spazio libero, a un'unità di distanza. */
  private readonly half = { w: 1, h: 1 };
  /** Il punto guardato quando la camera è ferma qui. */
  private readonly aim = { x: 0, y: 0 };

  constructor(private readonly plan: StationPlan) {}

  /** Un punto davanti all'obiettivo: `u` e `v` in mezzi spazi liberi dal centro, `d` la distanza. Per appoggiare un primo piano. */
  inFrame(u: number, v: number, d: number, out: THREE.Vector3): THREE.Vector3 {
    basis.makeRotationFromEuler(turn.set(-this.elevation, this.orbit, 0));
    return out.set(u * this.half.w * d, v * this.half.h * d, -d).applyMatrix4(basis).add(this.eye);
  }

  /** Scosta la camera da dove starebbe. */
  lean(x: number, y: number): void {
    this.look[0] = this.aim.x + x;
    this.look[1] = this.aim.y + y;
  }

  solve({ axis, asideX, asideY, aspect, width, height, rest }: Layout): void {
    const { eye, target, half, inHall = false, isLevel = false } = this.plan;
    this.eye.set(eye[0] + (inHall ? axis : 0), eye[1], eye[2]);
    arm.set(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
    this.orbit = isLevel ? 0 : Math.atan2(arm.x, arm.z);
    this.elevation = isLevel ? 0 : Math.atan2(arm.y, Math.hypot(arm.x, arm.z));
    basis.makeRotationFromEuler(turn.set(-this.elevation, this.orbit, 0));
    // Il bersaglio visto dalla camera, prima di decentrare.
    arm.negate().applyMatrix4(inverse.copy(basis).invert());
    this.depth = -arm.z;
    const tan = Math.max(half[0] / (aspect * width), half[1] / height) / this.depth;
    this.fov = (Math.atan(tan) * 360) / Math.PI;
    this.half.w = tan * aspect * width;
    this.half.h = tan * height;
    this.shift.x = -asideX / (REST_TAN * aspect) - arm.x / (this.depth * tan * aspect);
    this.shift.y = -asideY / REST_TAN - arm.y / (this.depth * tan);
    // Il motore mette la camera a `look` più il braccio: il punto da guardare si ricava all'indietro dall'occhio.
    const pivot = Math.min(this.depth, PIVOT);
    this.distance = (pivot * tan) / (REST_TAN * rest);
    arm.set(asideX * rest * this.distance, asideY * rest * this.distance, pivot).applyMatrix4(basis);
    arm.subVectors(this.eye, arm).toArray(this.look);
    this.aim.x = this.look[0];
    this.aim.y = this.look[1];
  }
}

interface Layout {
  /** Dove passa l'asse della sala, in unità della scena. */
  axis: number;
  asideX: number;
  asideY: number;
  aspect: number;
  /** Spazio libero, in frazioni di schermo. */
  width: number;
  height: number;
  /** Distanza della camera a riposo, scelta dal motore. */
  rest: number;
}

type Stations<Name extends string> = Readonly<Record<Name, Station>>;

/** La sala resta dietro al leggio anche se la camera sta di lato per fare posto alla scheda. */
export const hallAxis = (asideX: number): number => asideX * SCREEN.z * 0.86;

export class Crew<Name extends string> {
  readonly shots: Stations<Name>;
  private readonly all: readonly Station[];
  private readonly key = { x: Infinity, y: 0, aspect: 0 };

  constructor(plans: Readonly<Record<Name, StationPlan>>, private readonly passages: readonly Passage<Name>[]) {
    const stations = Object.entries<StationPlan>(plans).map(([name, plan]) => [name, new Station(plan)] as const);
    this.all = stations.map(([, station]) => station);
    this.shots = Object.fromEntries(stations) as unknown as Stations<Name>;
  }

  /** Rifà i conti solo quando cambia l'impaginazione. */
  layout(asideX: number, asideY: number, aspect: number): void {
    const { key } = this;
    if (Math.abs(key.x - asideX) + Math.abs(key.y - asideY) < 0.0005 && key.aspect === aspect) return;
    key.x = asideX;
    key.y = asideY;
    key.aspect = aspect;
    const { left, top, right, bottom } = freeArea();
    const width = Math.max(0.15, right - left);
    const height = Math.max(0.15, bottom - top);
    const rest = Math.max(REST_DISTANCE, FRAME_HALF / (REST_TAN * aspect * width), FRAME_HALF / (REST_TAN * height));
    const layout: Layout = { axis: hallAxis(asideX), asideX, asideY, aspect, width, height, rest };
    for (const station of this.all) station.solve(layout);
  }

  /**
   * Fa girare la camera attorno a quello che incontra. `weight`: quanto si è dentro ogni inquadratura; `away`: quanto, in tutto, si è lontani
   * dal riposo; `kept`: quanto di tutto questo resta mentre l'oggetto si smonta e il motore torna a riposo da dovunque sia.
   */
  travel(weight: (name: string) => number, away: number, kept: number): void {
    const isUpright = this.key.aspect < 1;
    let x = 0;
    let y = 0;
    for (const { between, by, upright } of this.passages) {
      const [from, to] = between;
      const bend = 4 * (from ? weight(from) : 1 - away) * weight(to) * kept;
      const side = isUpright && upright ? upright : by;
      x += side[0] * bend;
      y += side[1] * bend;
    }
    // Il motore pesa ogni inquadratura per quanto ci si è dentro: qui si divide per il totale, così lo scarto arriva intero.
    const share = Math.max(0.05, away);
    for (const station of this.all) station.lean(x / share, y / share);
  }
}

/**
 * Decentra l'obiettivo per questo fotogramma. Il motore rifà la proiezione a ogni passo, quindi non resta niente da rimettere a posto.
 * `x` e `y` sono dove finisce l'asse ottico, in mezzi schermi dal centro.
 */
export function shiftLens(camera: THREE.PerspectiveCamera, x: number, y: number): void {
  const { elements } = camera.projectionMatrix;
  elements[8] = -x;
  elements[9] = -y;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
