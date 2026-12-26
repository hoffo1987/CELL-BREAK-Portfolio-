import * as THREE from 'three/webgpu';
import type { WorldFrame, WorldShot } from '../../engine/worlds/types';
import { freeArea } from '../freeArea';
import type { Triple } from './heap';

/**
 * Dove sta l'occhio per ogni parte della scheda. Il direttore del motore decide solo quanto si è dentro ogni inquadratura:
 * la posa si compone qui, perché in un mondo di pixel la camera deve stare in bolla e il fotogramma scivolare di lato.
 * Così i pali restano colonne di pixel e l'immagine, quando la camera è arrivata, non si muove più di niente.
 */

const REST_TAN = Math.tan((19 * Math.PI) / 180);

export interface Plan {
  eye: Triple;
  target: Triple;
  /** Mezza larghezza e mezza altezza, alla distanza del bersaglio, che devono stare nello spazio libero. */
  half: readonly [w: number, h: number];
  /** Camera in bolla rivolta da questa parte: 0 = al tramonto, positivo = verso ponente. Senza, punta dritta al bersaglio. */
  facing?: number;
  /** Quanto ci si sporge col puntatore, in metri. */
  lean?: number;
  /** Che ora è: 0 = notte, 0.5 = il tramonto di quando si arriva, 1 = sole. Leggendo si fa sera. */
  day: number;
  /** Se da qui si vede la luna che sorge. */
  moonrise?: number;
  /** Venendo da un'altra inquadratura (`''` è il riposo) la strada fa una curva: di quanto si allarga a metà, in metri. Così non si attraversano muri e assi. */
  detour?: Readonly<Record<string, Triple>>;
  /** In verticale la fascia è larga e bassa: a volte serve un altro punto di vista. */
  upright?: Partial<Pick<Plan, 'eye' | 'target' | 'half'>>;
}

/** Tutto ciò che serve a mettere la camera, da mescolare allo stesso modo. `lx` e `ly` sono dove finisce l'asse ottico, in mezzi schermi. */
const FIELDS = ['x', 'y', 'z', 'yaw', 'pitch', 'tan', 'lx', 'ly', 'depth', 'lean', 'day', 'moonrise'] as const;
type Pose = Record<(typeof FIELDS)[number], number>;
const blank = (): Pose => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, tan: REST_TAN, lx: 0, ly: 0, depth: 9, lean: 0, day: 0.5, moonrise: 0 });

const turn = new THREE.Euler(0, 0, 0, 'YXZ');
const spin = new THREE.Quaternion();
const arm = new THREE.Vector3();
/** Sotto questa differenza, in pixel piccoli, la camera non si aggiorna: si muove a pixel interi e poi sta ferma. */
const HOLD = 0.9;

export class Regia<Name extends string> {
  /** Per il direttore bastano i nomi: la posa la mette `aim`. */
  readonly shots: Readonly<Record<Name, WorldShot>>;
  private readonly stations: { name: Name; plan: Plan; pose: Pose; weight: number }[];
  private readonly bends: { a: { weight: number }; b: { weight: number }; by: Triple }[] = [];
  /** Quanto resta del riposo. */
  private readonly home = { weight: 1 };
  private readonly rest = blank();
  private readonly pose = blank();
  private readonly shown = blank();
  private readonly key = { x: Infinity, y: 0, aspect: 0 };

  constructor(plans: Readonly<Record<Name, Plan>>) {
    this.stations = Object.entries<Plan>(plans).map(([name, plan]) => ({ name: name as Name, plan, pose: blank(), weight: 0 }));
    for (const a of this.stations) {
      for (const [from, by] of Object.entries(a.plan.detour ?? {})) this.bends.push({ a, b: this.stations.find(({ name }) => name === from) ?? this.home, by });
    }
    this.shots = Object.fromEntries(this.stations.map(({ name }) => [name, {}])) as Record<Name, WorldShot>;
    this.shown.x = Infinity;
  }

  /** L'ora e la luna del punto in cui ci si trova. */
  get hour(): Readonly<Pick<Pose, 'day' | 'moonrise'>> {
    return this.pose;
  }

  /** Quanto si è a riposo, davanti alla campana. */
  get atHome(): number {
    return this.home.weight;
  }

  /** Rifà i conti solo quando cambia l'impaginazione. */
  private layout({ aside }: WorldFrame, aspect: number): void {
    const { key } = this;
    if (Math.abs(key.x - aside.x) + Math.abs(key.y - aside.y) < 0.0005 && key.aspect === aspect) return;
    Object.assign(key, { x: aside.x, y: aside.y, aspect });
    const { left, top, right, bottom } = freeArea();
    const free = { w: Math.max(0.15, right - left), h: Math.max(0.15, bottom - top), x: left + right - 1, y: 1 - top - bottom };
    for (const { plan, pose } of this.stations) {
      const { eye, target, half, facing, lean = 0.12, day, moonrise = 0 } = aspect < 1 ? { ...plan, ...plan.upright } : plan;
      arm.set(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]);
      pose.yaw = facing ?? Math.atan2(-arm.x, -arm.z);
      pose.pitch = facing === undefined ? Math.atan2(arm.y, Math.hypot(arm.x, arm.z)) : 0;
      arm.applyQuaternion(spin.setFromEuler(turn.set(pose.pitch, pose.yaw, 0)).invert());
      pose.depth = -arm.z;
      pose.tan = Math.max(half[0] / (aspect * free.w), half[1] / free.h) / pose.depth;
      [pose.x, pose.y, pose.z] = eye;
      pose.lx = arm.x / (pose.depth * pose.tan * aspect) - free.x;
      pose.ly = arm.y / (pose.depth * pose.tan) - free.y;
      pose.lean = lean;
      pose.day = day;
      pose.moonrise = moonrise;
    }
  }

  /** La posa di riposo è quella del motore, raddrizzata: stessa grandezza e stesso posto sullo schermo, ma di fronte e in bolla. */
  private readRest(camera: THREE.PerspectiveCamera, progress: number): void {
    const { rest } = this;
    arm.copy(camera.position).applyQuaternion(spin.copy(camera.quaternion).invert());
    const { x, y, z } = arm;
    const tilt = -camera.rotation.x;
    rest.tan = REST_TAN;
    rest.x = 0;
    rest.y = Math.sin(tilt) * z + Math.cos(tilt) * y;
    rest.z = Math.cos(tilt) * z - Math.sin(tilt) * y;
    rest.depth = rest.z;
    rest.lx = x / (z * REST_TAN * camera.aspect);
    rest.ly = y / (z * REST_TAN) - rest.y / (rest.z * REST_TAN);
    rest.lean = 0.34;
    // Tornando alla campana, in fondo alla scheda, è già notte.
    rest.day = 0.5 - 0.28 * THREE.MathUtils.smoothstep(progress, 0.5, 0.95);
  }

  /** Va chiamata a ogni fotogramma, prima di leggere la camera. `rows` sono le righe dell'immagine piccola. */
  aim(camera: THREE.PerspectiveCamera, frame: WorldFrame, rows: number): void {
    const { pose, rest, shown } = this;
    this.layout(frame, camera.aspect);
    this.readRest(camera, frame.progress);
    // Il colpo della campana allarga appena il campo: è la molla del motore.
    const kick = camera.fov / 38;
    const kept = 1 - Math.min(1, Math.max(0, frame.explode));
    let left = 1;
    for (const field of FIELDS) pose[field] = 0;
    for (const station of this.stations) {
      const weight = frame.shot(station.name) * kept;
      station.weight = weight;
      if (weight === 0) continue;
      left -= weight;
      for (const field of FIELDS) pose[field] += station.pose[field] * weight;
    }
    for (const field of FIELDS) pose[field] += rest[field] * left;
    this.home.weight = left;
    for (const { a, b, by } of this.bends) {
      const middle = 4 * a.weight * b.weight;
      pose.x += by[0] * middle;
      pose.y += by[1] * middle;
      pose.z += by[2] * middle;
    }

    // Chi guarda si sporge: l'occhio scivola, il bersaglio resta al suo posto e il resto scorre a strati.
    const lean = frame.reducedMotion ? 0 : pose.lean;
    const gx = frame.gaze.x * lean;
    const gy = frame.gaze.y * lean * 0.5;
    pose.x += Math.cos(pose.yaw) * gx;
    pose.z -= Math.sin(pose.yaw) * gx;
    pose.y += gy;
    pose.lx -= gx / (pose.depth * pose.tan * camera.aspect);
    pose.ly -= gy / (pose.depth * pose.tan);

    const focal = rows / 2 / pose.tan;
    const moved =
      (Math.abs(pose.x - shown.x) + Math.abs(pose.y - shown.y) + Math.abs(pose.z - shown.z)) / Math.max(1, Math.min(pose.depth, 12)) +
      Math.abs(pose.yaw - shown.yaw) +
      Math.abs(pose.pitch - shown.pitch) +
      Math.abs(pose.tan / shown.tan - 1) * 0.4 +
      (Math.abs(pose.lx - shown.lx) * camera.aspect + Math.abs(pose.ly - shown.ly)) * pose.tan;
    if (!(moved * focal < HOLD)) Object.assign(shown, pose);

    camera.position.set(shown.x, shown.y, shown.z);
    camera.rotation.set(shown.pitch, shown.yaw, 0, 'YXZ');
    camera.fov = (Math.atan(shown.tan * kick) * 360) / Math.PI;
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] = shown.lx;
    camera.projectionMatrix.elements[9] = shown.ly;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
  }

  /** Lato di un pixel piccolo a un metro dall'occhio. */
  pixel(rows: number): number {
    return (this.shown.tan * 2) / rows;
  }

  /** Si rientra: la prima posa vale subito. */
  reset(): void {
    this.shown.x = Infinity;
  }
}
