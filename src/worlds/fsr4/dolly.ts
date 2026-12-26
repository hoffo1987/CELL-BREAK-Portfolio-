import { Spring } from '../../engine/physics';
import type { WorldFrame, WorldShot } from '../../engine/worlds/types';
import { glide } from './kit';

/** La posa di riposo, sull'oggetto intero. */
export const HOME = { distance: 1, elevation: 0.05, orbit: 0, yaw: -0.24, pitch: 0.06, roll: 0, fov: 38 } as const;
type Field = keyof typeof HOME;
const FIELDS = Object.keys(HOME) as Field[];

/** Smorzamento critico: parte decisa, arriva in un secondo e non oltrepassa. */
const TRAVEL = { stiffness: 49, damping: 14 };
/**
 * Il motore smorza la lettura con una molla critica da 5,83 al secondo. Sommando la velocità per l'inverso di quel numero
 * si sa prima dove sta andando, e mai più in là di dove arriverà.
 */
const LEAD = 1 / 5.83;
/** Quanto trattiene il posto dove si è: chi si ferma proprio a metà fra due sezioni non vede la camera ripensarci. */
const GRIP = 0.08;

interface Stop {
  name: string;
  take: WorldShot;
  /** Quanto si è qui, 0-1. */
  share: Spring;
  /** Quanto la lettura era qui al passo prima. */
  read: number;
}

/**
 * Il carrello della camera. Il motore mescola le inquadrature con lo scorrimento, e chi si ferma a metà fra due sezioni resta a metà strada:
 * qui i posti sono lontani, e a metà strada c'è il vuoto. Allora la lettura decide solo dove andare, e il viaggio si fa sempre tutto:
 * comunque ci si fermi, l'immagine si ricompone su qualcosa.
 */
export class Dolly {
  /** Le inquadrature da consegnare al motore, riposo compreso: qualunque miscuglio ne faccia, viene la posa decisa qui. */
  readonly shots: Readonly<Record<string, WorldShot>>;
  private readonly stops: readonly Stop[];
  private readonly shares = new Map<string, Spring>();
  private readonly pose: Record<Field, number> & { look: [number, number, number] } = { ...HOME, look: [0, 0, 0] };
  private goal: Stop;
  /** Quanto si legge ogni sezione, dal motore. */
  private reading: WorldFrame['shot'] | null = null;
  /** La posa è già quella da dare al motore in questo fotogramma. */
  private isReady = true;

  constructor(
    takes: Readonly<Record<string, WorldShot>>,
    private readonly isCalm: boolean,
  ) {
    // Il motore chiama il riposo con il nome vuoto.
    this.stops = Object.entries({ '': HOME, ...takes }).map(([name, take]) => ({ name, take, share: new Spring(TRAVEL), read: 0 }));
    for (const { name, share } of this.stops) this.shares.set(name, share);
    this.goal = this.stops[0]!;
    const now = (): typeof this.pose => this.ready();
    const shot: WorldShot = {
      get look() {
        return now().look;
      },
      get distance() {
        return now().distance;
      },
      get elevation() {
        return now().elevation;
      },
      get orbit() {
        return now().orbit;
      },
      get yaw() {
        return now().yaw;
      },
      get pitch() {
        return now().pitch;
      },
      get roll() {
        return now().roll;
      },
      get fov() {
        return now().fov;
      },
    };
    this.shots = Object.fromEntries(this.stops.map(({ name }) => [name, shot]));
    this.reset();
  }

  /** Quanto si è in un posto, 0-1. */
  share = (name: string): number => this.shares.get(name)!.value;

  reset(): void {
    this.goal = this.stops[0]!;
    this.reading = null;
    for (const stop of this.stops) {
      stop.read = stop === this.goal ? 1 : 0;
      stop.share.snap(stop.read);
    }
    this.compose();
  }

  /** Va per ultimo: è la posa del prossimo fotogramma. */
  step(dt: number, reading: WorldFrame['shot']): void {
    this.reading = reading;
    let most = 0;
    let goal = this.goal;
    for (const stop of this.stops) {
      const now = reading(stop.name);
      const soon = now + (dt > 0 ? ((now - stop.read) / dt) * LEAD : 0) + (stop === this.goal ? GRIP : 0);
      stop.read = now;
      if (soon <= most) continue;
      most = soon;
      goal = stop;
    }
    this.goal = goal;
    for (const { share, name } of this.stops) {
      share.target = name === goal.name ? 1 : 0;
      glide(share, dt, this.isCalm);
    }
    this.compose();
  }

  private compose(): void {
    const { pose } = this;
    const { look } = pose;
    look.fill(0);
    for (const field of FIELDS) pose[field] = 0;
    for (const { take, share } of this.stops) {
      const { value } = share;
      if (value === 0) continue;
      const at = take.look;
      if (at) for (let i = 0; i < 3; i++) look[i]! += at[i]! * value;
      for (const field of FIELDS) pose[field] += (take[field] ?? HOME[field]) * value;
    }
    this.isReady = false;
  }

  /** Le molle avanzano a passetti, e insieme fanno 1 solo da ferme: si divide, o la camera tremerebbe a ogni scorrimento. */
  private ready(): typeof this.pose {
    const { pose } = this;
    if (this.isReady) return pose;
    this.isReady = true;
    let read = 0;
    let share = 0;
    for (const stop of this.stops) {
      read += this.reading ? this.reading(stop.name) : stop.read;
      share += stop.share.value;
    }
    const whole = read * share;
    for (let i = 0; i < 3; i++) pose.look[i]! /= whole;
    for (const field of FIELDS) pose[field] /= whole;
    return pose;
  }
}
