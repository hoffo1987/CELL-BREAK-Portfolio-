import { clamp, Spring } from '../physics';
import type { World, WorldShot, WorldView } from './types';

/** Una parte della scheda e quanto ci si è dentro: 0 = deve ancora arrivare, 1 = la si sta leggendo. In ordine di lettura. */
export interface ReadingMark {
  shot: string;
  amount: number;
}

/** Le misure di un'inquadratura, tutte da mescolare allo stesso modo. */
const FIELDS = ['x', 'y', 'z', 'distance', 'elevation', 'orbit', 'yaw', 'pitch', 'roll', 'fov'] as const;
export type Pose = Record<(typeof FIELDS)[number], number>;

const REST_FOV = 38;
/** Smorzamento critico: la camera arriva in meno di un secondo e non oltrepassa mai. */
const DOLLY = { stiffness: 34, damping: 11.7 };
const GAZE = { stiffness: 42, damping: 13 };
/** Quanto si sporge col puntatore, in radianti. */
const LEAN = { orbit: 0.055, elevation: 0.032 };
/** Il nome della posa di riposo tra i pesi. */
const REST = '';
/** Col movimento ridotto: per quanti secondi si deve leggere la stessa parte prima dello stacco. Scorrendo in fretta non sfila niente. */
const SETTLE = 0.35;

/**
 * La camera dentro un mondo. Parte dalla posa di riposo e va verso le inquadrature chiamate dalla parte che si legge,
 * mescolandole: chi si ferma a metà tra due sezioni sta a metà strada anche qui.
 */
export class Director {
  /** L'inquadratura di questo fotogramma. */
  readonly pose: Pose = { x: 0, y: 0, z: 0, distance: 1, elevation: 0, orbit: 0, yaw: 0, pitch: 0, roll: 0, fov: REST_FOV };
  /** Puntatore smorzato, -1..1. */
  readonly gaze = { x: 0, y: 0 };
  /** Quanto si è scorsa la scheda, smorzato. */
  progress = 0;
  private readonly scroll = new Spring(DOLLY);
  private readonly gazeX = new Spring(GAZE);
  private readonly gazeY = new Spring(GAZE);
  private readonly weights = new Map<string, Spring>();
  private marks: readonly ReadingMark[] = [];
  private world: World | null = null;
  private time = 0;
  /** La parte che si sta leggendo col movimento ridotto, e da quanti secondi. */
  private reading = REST;
  private readingFor = 0;

  constructor(private readonly reducedMotion: boolean) {}

  read(marks: readonly ReadingMark[], progress: number): void {
    this.marks = marks;
    this.scroll.target = progress;
  }

  /** Si entra adesso: la camera è già dove si comincia a leggere, senza viaggio. */
  arrive(): void {
    this.world = null;
  }

  point(x: number, y: number): void {
    this.gazeX.target = clamp(x, -1, 1);
    this.gazeY.target = clamp(y, -1, 1);
  }

  /** Quanto si è dentro un'inquadratura, 0-1. */
  weight = (name: string): number => this.weights.get(name)?.value ?? 0;

  /** `open` 0-1: con l'oggetto smontato si torna alla posa di riposo, che è quella da cui si vedono tutti i pezzi. */
  update(world: World, rest: Required<WorldView>, dt: number, open: number): void {
    const isNew = this.world !== world;
    if (isNew) {
      this.world = world;
      this.weights.clear();
      this.scroll.snap(this.scroll.target);
    }
    if (this.reducedMotion) this.cut(world, dt, isNew);
    else this.aim(world, dt, isNew);
    this.progress = this.scroll.step(dt);

    const { pose } = this;
    for (const field of FIELDS) pose[field] = 0;
    for (const [name, { value }] of this.weights) if (value !== 0) this.add(world.shots?.[name], rest, value);
    if (open > 0) {
      const kept = 1 - Math.min(1, open);
      for (const field of FIELDS) pose[field] *= kept;
      this.add(undefined, rest, 1 - kept);
    }

    this.gaze.x = this.gazeX.step(dt);
    this.gaze.y = this.gazeY.step(dt);
    if (this.reducedMotion || rest.sway === 0) return;
    this.time += dt;
    const { time, gaze } = this;
    // Una mano ferma non è mai del tutto ferma.
    pose.orbit += (gaze.x * LEAN.orbit + Math.sin(time * 0.23) * 0.007 + Math.sin(time * 0.131 + 1) * 0.005) * rest.sway;
    pose.elevation += (gaze.y * LEAN.elevation + Math.sin(time * 0.17 + 2) * 0.004) * rest.sway;
  }

  /** Dalle parti che si leggono ai pesi: ognuna copre le precedenti in proporzione a quanto è arrivata. La somma fa sempre 1. */
  private aim({ shots }: World, dt: number, isSnap: boolean): void {
    for (const weight of this.weights.values()) weight.target = 0;
    let left = 1;
    const claim = (name: string, amount: number): void => {
      let weight = this.weights.get(name);
      if (!weight) this.weights.set(name, (weight = new Spring(DOLLY)));
      weight.target += amount;
    };
    if (shots) {
      for (let i = this.marks.length - 1; i >= 0; i--) {
        const { shot, amount } = this.marks[i]!;
        if (amount <= 0) continue;
        claim(shot in shots ? shot : REST, left * amount);
        left *= 1 - amount;
      }
    }
    claim(REST, left);
    for (const weight of this.weights.values()) {
      if (isSnap) weight.snap(weight.target);
      else weight.step(dt);
    }
  }

  /** Col movimento ridotto la camera non viaggia: cambia inquadratura di netto, come voltando pagina, quando chi legge si ferma su una parte. */
  private cut({ shots }: World, dt: number, isSnap: boolean): void {
    let reading = REST;
    for (const { shot, amount } of this.marks) if (amount > 0.5) reading = shots && shot in shots ? shot : REST;
    this.readingFor = reading === this.reading ? this.readingFor + dt : 0;
    this.reading = reading;
    if (!isSnap && this.readingFor < SETTLE) return;
    for (const [name, weight] of this.weights) weight.snap(name === reading ? 1 : 0);
    if (this.weights.has(reading)) return;
    const weight = new Spring(DOLLY);
    weight.snap(1);
    this.weights.set(reading, weight);
  }

  private add(shot: WorldShot | undefined, rest: Required<WorldView>, weight: number): void {
    const { pose } = this;
    const [x, y, z] = shot?.look ?? [0, 0, 0];
    pose.x += x * weight;
    pose.y += y * weight;
    pose.z += z * weight;
    pose.distance += (shot?.distance ?? rest.distance) * weight;
    pose.elevation += (shot?.elevation ?? rest.elevation) * weight;
    pose.orbit += (shot?.orbit ?? 0) * weight;
    pose.yaw += (shot?.yaw ?? rest.yaw) * weight;
    pose.pitch += (shot?.pitch ?? rest.pitch) * weight;
    pose.roll += (shot?.roll ?? 0) * weight;
    pose.fov += (shot?.fov ?? REST_FOV) * weight;
  }
}
