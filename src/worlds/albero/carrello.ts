import * as THREE from 'three/webgpu';
import { FRAME_HALF_H, FRAME_HALF_W, REST_DISTANCE, REST_TAN } from '../../engine/rest';
import type { WorldShot } from '../../engine/worlds/types';
import { freeArea } from '../freeArea';
import { Molla } from './molla';

/**
 * Il carrello della macchina da presa. Ogni posto si descrive come sul set: dove sta l'occhio, che cosa guarda, quanto se ne deve vedere.
 * Da qui escono i numeri del contratto (`look`, `distance`, `orbit`, `elevation`, `fov`) per qualunque impaginazione: l'occhio resta dov'è,
 * si allarga il campo. L'obiettivo è decentrabile: la camera guarda dritta il soggetto e il fotogramma scivola di lato per fare posto alla scheda.
 */

export type Point = readonly [x: number, y: number, z: number];
/** Quanto si è dentro un'inquadratura, 0-1. */
export type Weigh = (name: string) => number;

export interface Station {
  eye: Point;
  target: Point;
  /** Mezza larghezza e mezza altezza, alla distanza del bersaglio, che devono stare nello spazio libero. */
  half: readonly [w: number, h: number];
  /** Dove cade il bersaglio nello spazio libero, in mezzi spazi dal centro. */
  at?: readonly [u: number, v: number];
  roll?: number;
  /** Attorno a che distanza ondeggia la camera col puntatore. Di norma attorno al bersaglio. */
  pivot?: number;
  /** Il movimento di macchina: da quale scostamento parte, e in quanti secondi fa due terzi della strada fino al suo posto. */
  from?: { by: Point; seconds: number };
}

/** Tra questi due posti la linea retta passerebbe dentro qualcosa: a metà strada ci si scosta di `by`. */
export interface Passage<Name extends string> {
  /** `null` = la posa di riposo. */
  between: readonly [Name | null, Name];
  by: Point;
}

/** Distanza minima a cui si vede qualcosa: i fili d'erba stanno a pochi centimetri dall'obiettivo. Quella del motore è 0,1. */
export const NEAR = 0.02;
/** Trascinando in un'inquadratura ci si sposta al massimo di tanto attorno al soggetto, in radianti: di più si finirebbe sottoterra. */
const SWING = 0.3;
/** Rapidità con cui la macchina va da un posto all'altro, e con cui il motore insegue lo scorrimento, 1/s. */
const RATE = 6.6;
const CHASE = 5.8;
/** Di quanto una sezione deve prevalere per prendersi la macchina. Più di metà: sul confine non si va avanti e indietro. */
const CLAIM = 0.55;
/** Campo visivo del motore nella posa di riposo, in gradi. */
const REST_FOV = 38;
/** Il nome della posa di riposo tra i posti. */
const REST = '';

const turn = new THREE.Euler(0, 0, 0, 'YXZ');
const basis = new THREE.Matrix4();
const arm = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

interface Layout {
  asideX: number;
  asideY: number;
  aspect: number;
  /** Spazio libero, in frazioni di schermo. */
  width: number;
  height: number;
  /** Distanza della camera a riposo, scelta dal motore, prima di `view.distance`. */
  rest: number;
}

/** Una posa della camera, nei termini del motore. */
interface Pose {
  readonly look: THREE.Vector3;
  distance: number;
  elevation: number;
  orbit: number;
  roll: number;
  fov: number;
}
const blank = (): Pose => ({ look: new THREE.Vector3(), distance: 0, elevation: 0, orbit: 0, roll: 0, fov: 0 });

/** Un posto della macchina. */
interface Take {
  readonly name: string;
  /** Quanto ci si è dentro, 0-1. */
  readonly held: Molla;
  /** Quanto chi legge è nella sua sezione, e a che velocità ci sta entrando. */
  read: number;
  speed: number;
}

class Placed implements WorldShot {
  readonly look: [number, number, number] = [0, 0, 0];
  distance = 1;
  elevation = 0;
  orbit = 0;
  fov = 38;
  roll = 0;
  /** Decentramento, in mezzi schermi. */
  readonly shift = { x: 0, y: 0 };
  /** Il punto attorno a cui gira la camera del motore. */
  private readonly aim = new THREE.Vector3();
  private bearing = 0;
  /** L'occhio e l'asse ottico sul set, a macchina ferma. */
  private readonly eye = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly start = new THREE.Vector3();
  private seconds = 1;
  /** Quanta strada resta da fare, 0-1. */
  private left = 1;

  solve({ eye, target, half, at = [0, 0], roll = 0, pivot, from }: Station, { asideX, asideY, aspect, width, height, rest }: Layout): void {
    this.start.set(...(from?.by ?? [0, 0, 0]));
    this.seconds = from?.seconds ?? 1;
    arm.set(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
    const depth = arm.length();
    this.eye.set(...eye);
    this.axis.copy(arm).divideScalar(-depth);
    this.bearing = Math.atan2(arm.x, arm.z);
    this.elevation = Math.asin(arm.y / depth);
    this.roll = roll;
    const tan = Math.max(half[0] / (aspect * width), half[1] / height) / depth;
    this.fov = (Math.atan(tan) * 360) / Math.PI;
    this.shift.x = -asideX / (REST_TAN * aspect) + at[0] * width;
    this.shift.y = -asideY / REST_TAN + at[1] * height;
    // Il motore mette la camera a `look` più il braccio: il punto da guardare si ricava all'indietro dall'occhio.
    const reach = pivot ?? depth;
    this.distance = (reach * tan) / (REST_TAN * rest);
    basis.makeRotationFromEuler(turn.set(-this.elevation, this.bearing, roll));
    arm.set(asideX * rest * this.distance, asideY * rest * this.distance, reach).applyMatrix4(basis);
    this.aim.set(...eye).sub(arm);
  }

  /** Quanto dista un punto del set lungo l'asse ottico, dal posto di questa inquadratura: anche quando la camera è ancora altrove. */
  depthOf(point: Point): number {
    return Math.max(0.08, arm.set(...point).sub(this.eye).dot(this.axis));
  }

  /** Il carrello scorre finché si è qui, e riparte da capo ogni volta che si torna. `isCalm`: è già arrivato. */
  dolly(dt: number, isHere: boolean, isCalm: boolean): void {
    if (isCalm) this.left = 0;
    else if (isHere) this.left *= Math.exp(-dt / this.seconds);
    else this.left = 1;
  }

  /** Mette il posto sul set girato di `yaw`, scostato di `lean`. */
  place(yaw: number, lean: THREE.Vector3): void {
    // Il set gira con la mano; la camera lo segue quasi del tutto, così l'occhio resta sopra il terreno.
    const swing = SWING * Math.tanh(yaw / SWING);
    this.orbit = this.bearing + yaw - swing;
    arm.copy(this.aim).add(lean).addScaledVector(this.start, this.left).applyAxisAngle(UP, yaw).toArray(this.look);
  }
}

export class Crew<Name extends string> {
  readonly shots: Readonly<Record<Name, Placed>>;
  /** La distanza di riposo del motore e lo spazio libero, dell'ultima impaginazione. */
  readonly frame: Layout = { asideX: Infinity, asideY: 0, aspect: 0, width: 1, height: 1, rest: REST_DISTANCE };
  private readonly names: readonly Name[];
  private readonly lean = new THREE.Vector3();
  /** La posa di riposo e poi tutti gli altri. */
  private readonly takes: readonly Take[];
  private readonly named: ReadonlyMap<string, Take>;
  /** Il posto in cui la macchina sta, o a cui sta andando. */
  private goal = REST;
  private isNew = true;
  /** Il motore e il piano non sono d'accordo su dove stare. */
  private isAstray = false;
  /** La posa del motore, e quella che si vuole. */
  private readonly motor = blank();
  private readonly plan = blank();
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();

  constructor(
    private readonly plans: (isUpright: boolean) => Readonly<Record<Name, Station>>,
    private readonly passages: readonly Passage<Name>[],
    private readonly isCalm: boolean,
  ) {
    this.names = Object.keys(plans(false)) as Name[];
    this.shots = Object.fromEntries(this.names.map((name) => [name, new Placed()])) as unknown as Record<Name, Placed>;
    this.takes = [REST, ...this.names].map((name) => ({ name, held: new Molla(RATE, 1e-4), read: 0, speed: 0 }));
    this.named = new Map(this.takes.map((take) => [take.name, take]));
  }

  /** Quanto la macchina è dentro un'inquadratura. Con la posa di riposo fa sempre 1. */
  readonly weight: Weigh = (name) => this.named.get(name)?.held.value ?? 0;

  /** La prossima visita comincia già al suo posto. */
  reset(): void {
    this.isNew = true;
    this.goal = REST;
  }

  /**
   * Il motore mescola le inquadrature secondo lo scorrimento, e chi si ferma tra due sezioni resta a metà strada: qui vorrebbe dire
   * un teleobiettivo puntato su niente. La macchina invece aspetta al suo posto finché la sezione dopo non prevale, poi ci va fino in fondo.
   */
  settle(dt: number, read: Weigh): void {
    const isCut = this.isNew || this.isCalm;
    this.isNew = false;
    let resting = 1;
    for (const name of this.names) resting -= read(name);
    let most = CLAIM;
    for (const take of this.takes) {
      const now = take.name === REST ? resting : read(take.name);
      if (isCut) take.speed = 0;
      else if (dt > 0) take.speed += ((now - take.read) / dt - take.speed) * (1 - Math.exp(-30 * dt));
      take.read = now;
      // Chi scorre in fretta è diretto più in là di dove si trova: si parte subito, senza aspettare che ci arrivi.
      const bound = now + (2 * take.speed) / CHASE;
      if (bound <= most) continue;
      most = bound;
      this.goal = take.name;
    }
    this.isAstray = false;
    for (const take of this.takes) {
      const share = take.name === this.goal ? 1 : 0;
      if (isCut) take.held.set(share);
      else take.held.toward(share, dt);
      if (Math.abs(take.held.value - take.read) > 1e-5) this.isAstray = true;
    }
  }

  /**
   * Porta la camera del motore dove dice `weight`: le somma la differenza tra le due pose, così il puntatore, il respiro e lo smontaggio
   * restano i suoi. Va prima di `travel`, che prepara i posti per il fotogramma dopo. `distance` ed `elevation` sono quelle di riposo.
   */
  film(camera: THREE.PerspectiveCamera, read: Weigh, kept: number, distance: number, elevation: number): void {
    if (!this.isAstray || kept === 0) return;
    const { motor, plan, from, to } = this;
    this.mix(motor, read, distance, elevation);
    this.mix(plan, this.weight, distance, elevation);
    const { rotation, position } = camera;
    // Quanto ci si è sporti col puntatore: ciò che avanza dagli angoli del motore tolta la sua posa.
    const swayX = rotation.y - motor.orbit * kept;
    const swayY = -rotation.x - motor.elevation * kept - elevation * (1 - kept);
    position.addScaledVector(this.eyeOf(plan, swayX, swayY, to).sub(this.eyeOf(motor, swayX, swayY, from)), kept);
    rotation.set(rotation.x - (plan.elevation - motor.elevation) * kept, rotation.y + (plan.orbit - motor.orbit) * kept, rotation.z + (plan.roll - motor.roll) * kept);
    camera.fov += (plan.fov - motor.fov) * kept;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  /** La media dei posti, pesata: gli stessi conti del motore. */
  private mix(out: Pose, weigh: Weigh, distance: number, elevation: number): void {
    let left = 1;
    out.look.set(0, 0, 0);
    out.distance = out.elevation = out.orbit = out.roll = out.fov = 0;
    for (const name of this.names) {
      const w = weigh(name);
      if (w === 0) continue;
      left -= w;
      const place = this.shots[name];
      const [x, y, z] = place.look;
      out.look.x += x * w;
      out.look.y += y * w;
      out.look.z += z * w;
      out.distance += place.distance * w;
      out.elevation += place.elevation * w;
      out.orbit += place.orbit * w;
      out.roll += place.roll * w;
      out.fov += place.fov * w;
    }
    out.distance += distance * left;
    out.elevation += elevation * left;
    out.fov += REST_FOV * left;
  }

  /** Dove il motore mette l'occhio con questa posa. */
  private eyeOf({ look, distance, elevation, orbit, roll, fov }: Pose, swayX: number, swayY: number, out: THREE.Vector3): THREE.Vector3 {
    const { rest, asideX, asideY } = this.frame;
    const far = rest * distance;
    const lens = REST_TAN / Math.tan((fov * Math.PI) / 360);
    return out.set(asideX * far, asideY * far, far * lens).applyEuler(turn.set(-(elevation + swayY), orbit + swayX, roll)).add(look);
  }

  /** Rifà i conti solo quando cambia l'impaginazione. Vero se li ha rifatti. */
  layout(asideX: number, asideY: number, aspect: number): boolean {
    const { frame } = this;
    if (Math.abs(frame.asideX - asideX) + Math.abs(frame.asideY - asideY) < 0.0005 && frame.aspect === aspect) return false;
    const { left, top, right, bottom } = freeArea();
    const width = Math.max(0.15, right - left);
    const height = Math.max(0.15, bottom - top);
    const rest = Math.max(REST_DISTANCE, FRAME_HALF_W / (REST_TAN * aspect * width), FRAME_HALF_H / (REST_TAN * height));
    Object.assign(frame, { asideX, asideY, aspect, width, height, rest });
    const plans = this.plans(aspect < 1);
    for (const name of this.names) this.shots[name].solve(plans[name], frame);
    return true;
  }

  /**
   * Posa tutti i posti per il fotogramma dopo. `weight`: quanto si è dentro ogni inquadratura; `away`: quanto, in tutto, si è lontani dal riposo;
   * `kept`: quanto di tutto questo resta mentre l'oggetto si smonta e il motore torna a riposo da dovunque sia.
   */
  travel(dt: number, weight: Weigh, away: number, kept: number, yaw: number): void {
    const { lean } = this;
    lean.set(0, 0, 0);
    for (const { between, by } of this.passages) {
      const [from, to] = between;
      // Sfuma prima della fine: vicino all'arrivo anche una spanna di scarto porterebbe il soggetto fuori quadro.
      const bend = Math.max(0, 4 * (from ? weight(from) : 1 - away) * weight(to)) ** 1.5 * kept;
      lean.x += by[0] * bend;
      lean.y += by[1] * bend;
      lean.z += by[2] * bend;
    }
    // Il motore pesa ogni inquadratura per quanto ci si è dentro: qui si divide per il totale, così lo scarto arriva intero.
    lean.divideScalar(Math.max(0.05, away));
    for (const name of this.names) {
      const place = this.shots[name];
      place.dolly(dt, weight(name) > 0, this.isCalm);
      place.place(yaw, lean);
    }
  }

  /** Dove finisce l'asse ottico adesso, in mezzi schermi: la media dei posti, pesata. */
  shift(weight: Weigh, kept: number, out: THREE.Vector2): THREE.Vector2 {
    out.set(0, 0);
    for (const name of this.names) {
      const w = weight(name) * kept;
      if (w === 0) continue;
      out.x += this.shots[name].shift.x * w;
      out.y += this.shots[name].shift.y * w;
    }
    return out;
  }
}

/**
 * Decentra l'obiettivo e avvicina il piano di taglio per questo fotogramma. Il motore rifà la proiezione a ogni passo, quindi non resta niente
 * da rimettere a posto. `breath`: di quanto cambia il campo mentre gira la ghiera del fuoco.
 */
export function mountLens(camera: THREE.PerspectiveCamera, shift: THREE.Vector2, breath = 1): void {
  const { elements } = camera.projectionMatrix;
  const { far } = camera;
  elements[0]! *= breath;
  elements[5]! *= breath;
  elements[8] = -shift.x;
  elements[9] = -shift.y;
  const isWebGPU = camera.coordinateSystem === THREE.WebGPUCoordinateSystem;
  elements[10] = isWebGPU ? -far / (far - NEAR) : -(far + NEAR) / (far - NEAR);
  elements[14] = isWebGPU ? (-far * NEAR) / (far - NEAR) : (-2 * far * NEAR) / (far - NEAR);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
