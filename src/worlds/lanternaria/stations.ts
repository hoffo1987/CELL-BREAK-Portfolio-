import * as THREE from 'three/webgpu';
import type { WorldShot } from '../../engine/worlds/types';
import { freeArea } from '../freeArea';
import { smooth } from './materia';

/**
 * I posti della cinepresa, detti come si dicono sul set: dove sta l'occhio, che cosa guarda, quanto se ne deve vedere.
 * I numeri del contratto si ricavano per qualunque impaginazione, tenendo fermo l'occhio: a livello della strada
 * indietreggiare per far posto alla scheda vorrebbe dire entrare in una casa.
 * Il soggetto resta sull'asse dell'obiettivo e il fotogramma scivola di lato: decentrato non si deforma.
 */

/** Tangente di metà campo visivo a riposo, e le misure con cui il motore sceglie la distanza di riposo. */
const REST_TAN = Math.tan((19 * Math.PI) / 180);
const REST_DISTANCE = 7.1;
const FRAME_HALF = 1.95;
/** Quanto ci si avvicina portando una miniatura. In verticale di più: lì è alta come un'unghia. */
const LEAN = 0.38;
const UPRIGHT_LEAN = 0.62;
/**
 * Con le barre del browser aperte, su un telefono la scena è una fascia bassa: per farci stare anche il gancio e il fusto
 * il motore rimpicciolisce il tavolo. Lì ci si stringe un po' sul prato, attorno a questa quota della fascia.
 */
const SHORT = { below: 0.39, full: 0.32, zoom: 0.2, at: 0.9 } as const;

type Point = readonly [x: number, y: number, z: number];

interface Plan {
  eye: Point;
  target: Point;
  /** Mezza larghezza e mezza altezza, alla distanza del bersaglio, che devono stare nello spazio libero. */
  half: readonly [w: number, h: number];
  /** Quanto è lontano il punto attorno a cui la camera ondeggia col puntatore. Vicino = si muove poco, per i posti stretti. */
  pivot?: number;
  roll?: number;
}

export interface StationPlan extends Plan {
  /** Diaframma: 0 = tutto a fuoco. */
  aperture: number;
  /** Di quanto si alza la camera a metà viaggio, in radianti: serve dove la strada diritta raserebbe qualcosa. */
  arc?: number;
  /** Di quanto indietreggia a metà viaggio: chi si ferma a leggere fra due pagine vede il borgo, non un pezzo di prato. */
  back?: number;
  /** In verticale lo spazio libero è una fascia larga e bassa: a volte serve un altro punto di vista. */
  upright?: Partial<Plan>;
}

const turn = new THREE.Euler(0, 0, 0, 'YXZ');
const arm = new THREE.Vector3();
const aim = new THREE.Vector3();
const ahead = new THREE.Vector3();
const spin = new THREE.Quaternion();

/** Stringe il fotogramma attorno a un punto dello schermo, che resta dov'è. */
function squeeze({ elements }: THREE.Matrix4, zoom: number, x: number, y: number): void {
  elements[0]! *= zoom;
  elements[5]! *= zoom;
  elements[8] = elements[8]! * zoom - x * (1 - zoom);
  elements[9] = elements[9]! * zoom - y * (1 - zoom);
}

interface Layout {
  asideX: number;
  asideY: number;
  aspect: number;
  /** Spazio libero, in frazioni di schermo. */
  width: number;
  height: number;
  /** Distanza della camera a riposo, scelta dal motore. */
  rest: number;
}

class Station implements WorldShot {
  readonly look: [number, number, number] = [0, 0, 0];
  distance = 1;
  elevation = 0;
  orbit = 0;
  fov = 38;
  roll = 0;
  readonly yaw = 0;
  readonly aperture: number;
  readonly arc: number;
  readonly back: number;
  /** Decentramento, in mezzi schermi: dove finisce l'asse ottico. */
  readonly shift = { x: 0, y: 0 };
  /** Che cosa si guarda, con l'impaginazione di adesso: è lì che si mette a fuoco. */
  readonly subject = new THREE.Vector3();

  constructor(private readonly plan: StationPlan) {
    this.aperture = plan.aperture;
    this.arc = plan.arc ?? 0;
    this.back = plan.back ?? 0;
  }

  solve({ asideX, asideY, aspect, width, height, rest }: Layout): void {
    const { eye, target, half, pivot = 1.4, roll = 0 } = aspect < 1 ? { ...this.plan, ...this.plan.upright } : this.plan;
    arm.set(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
    this.subject.fromArray(target);
    const depth = arm.length();
    this.orbit = Math.atan2(arm.x, arm.z);
    this.elevation = Math.atan2(arm.y, Math.hypot(arm.x, arm.z));
    this.roll = roll;
    const tan = Math.max(half[0] / (aspect * width), half[1] / height) / depth;
    this.fov = (Math.atan(tan) * 360) / Math.PI;
    this.shift.x = -asideX / (REST_TAN * aspect);
    this.shift.y = -asideY / REST_TAN;
    // Il motore mette la camera a `look` più il braccio: il punto da guardare si ricava all'indietro dall'occhio.
    const reach = Math.min(depth, pivot);
    this.distance = (reach * tan) / (REST_TAN * rest);
    arm.set(asideX * rest * this.distance, asideY * rest * this.distance, reach).applyEuler(turn.set(-this.elevation, this.orbit, roll));
    for (let i = 0; i < 3; i++) this.look[i] = eye[i]! - arm.getComponent(i);
  }
}

export class Crew<Name extends string> {
  readonly shots: Readonly<Record<Name, Station>>;
  /** Decentramento, fuoco e diaframma di questo fotogramma. */
  readonly lens = { x: 0, y: 0, focus: 7, aperture: 0 };
  private readonly all: readonly (readonly [Name, Station])[];
  private readonly key = { x: Infinity, y: 0, aspect: 0 };
  /** Quanto ci si stringe a riposo, e attorno a che altezza dello schermo. */
  private readonly rest = { zoom: 0, y: 0 };

  constructor(plans: Readonly<Record<Name, StationPlan>>) {
    this.all = Object.entries<StationPlan>(plans).map(([name, plan]) => [name as Name, new Station(plan)] as const);
    this.shots = Object.fromEntries(this.all) as unknown as Readonly<Record<Name, Station>>;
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
    this.rest.zoom = aspect < 1 ? smooth((SHORT.below - height) / (SHORT.below - SHORT.full)) * SHORT.zoom : 0;
    this.rest.y = 1 - 2 * (top + height * SHORT.at);
    const layout: Layout = { asideX, asideY, aspect, width, height, rest };
    for (const [, station] of this.all) station.solve(layout);
  }

  /**
   * Mescola gli obiettivi come il motore mescola le pose, poi decentra la camera per questo fotogramma.
   * `lean` è la mano che si china su ciò che porta, `explode` quanto il tavolo è smontato: lì deve starci tutto.
   */
  shoot(camera: THREE.PerspectiveCamera, weight: (name: string) => number, lean: Readonly<{ amount: number; x: number; y: number }>, explode: number): void {
    const { lens } = this;
    let sum = 0;
    let arc = 0;
    let back = 0;
    lens.x = lens.y = lens.focus = lens.aperture = 0;
    ahead.set(0, 0, -1).applyQuaternion(camera.quaternion);
    for (const [name, station] of this.all) {
      const w = weight(name);
      if (w === 0) continue;
      sum += w;
      lens.x += station.shift.x * w;
      lens.y += station.shift.y * w;
      // Dal posto vero della camera: chi si ferma a leggere fra due pagine non deve trovare tutto sfocato.
      lens.focus += Math.max(0.3, arm.copy(station.subject).sub(camera.position).dot(ahead)) * w;
      // Il diaframma si apre solo all'arrivo: in viaggio è tutto nitido.
      lens.aperture += station.aperture * Math.max(0, 2 * w - 1) ** 2;
      const midway = w * (1 - w) * 4;
      arc += station.arc * midway;
      back += station.back * midway;
    }
    lens.focus = sum > 0.001 ? lens.focus / sum : 7;
    const close = this.rest.zoom * Math.max(0, 1 - sum) * (1 - explode);
    if (sum === 0 && lean.amount === 0 && close === 0) return;
    if (arc + back > 0.001) {
      // Come una gru: sale girando attorno a ciò che si guarda, e intanto si allontana.
      aim.set(0, 0, -lens.focus).applyQuaternion(camera.quaternion).add(camera.position);
      spin.setFromAxisAngle(arm.set(1, 0, 0).applyQuaternion(camera.quaternion), -arc);
      camera.position.sub(aim).applyQuaternion(spin).add(aim);
      camera.quaternion.premultiply(spin);
      camera.position.add(arm.set(0, 0, back).applyQuaternion(camera.quaternion));
      camera.updateMatrixWorld();
      lens.focus += back;
    }
    // Il motore rifà la proiezione a ogni passo: non resta niente da rimettere a posto.
    const { projectionMatrix } = camera;
    projectionMatrix.elements[8] = -lens.x;
    projectionMatrix.elements[9] = -lens.y;
    squeeze(projectionMatrix, 1 + close, 0, this.rest.y);
    squeeze(projectionMatrix, 1 + lean.amount * (camera.aspect < 1 ? UPRIGHT_LEAN : LEAN), lean.x, lean.y);
    camera.projectionMatrixInverse.copy(projectionMatrix).invert();
  }
}
