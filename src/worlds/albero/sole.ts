import * as THREE from 'three/webgpu';
import type { WorldTarget } from '../../engine/worlds/types';
import { SUN_RADIUS } from './aria';
import type { Prop } from './mano';
import { Molla } from './molla';
import { SUNSET } from './regia';
import type { Ripresa } from './ripresa';

/** Il sole nella mano: scende con la corsa del suo comando e poi oltre, finché si posa sull'orizzonte. L'ora lo segue: dall'oro al crepuscolo. */

const DEG = Math.PI / 180;
/** Si ferma appoggiato all'orizzonte, in gradi: più giù non lo si potrebbe riprendere. */
const LOWEST = 0.2;
/** Rapidità dietro la mano, pesante come il suo comando, e tornando al suo posto quando cambia l'inquadratura. */
const RATE = { held: 8, back: 2.4 };

const LABEL: WorldTarget = { id: 'sole', label: 'Trascina il sole', kind: 'drag-y' };

export class SunGrip implements Prop {
  /** Quanto è sceso oltre la fine del comando, in corse del comando. */
  readonly beyond = new Molla(RATE.held);
  private goal = 0;
  /** Dove lo vuole la mano, dal punto più alto, in corse del comando. */
  private wanted = 0;

  /** `turn` muove il comando dell'oggetto di una parte della sua corsa, verso l'alto. */
  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly direction: THREE.Vector3,
    private readonly state: Ripresa,
    private readonly isFree: () => boolean,
    private readonly turn: (part: number) => void,
  ) {}

  over(ray: THREE.Ray, slack: number): WorldTarget | null {
    const { direction } = this;
    return this.isFree() && direction.y > -0.01 && ray.direction.dot(direction) > Math.cos(SUN_RADIUS + slack) ? LABEL : null;
  }

  press(): void {
    this.wanted = this.state.sun + this.goal;
  }

  drag(rise: number): void {
    const { camera, direction, state, beyond } = this;
    const lowest = state.sun + beyond.value + (Math.asin(direction.y) / DEG - LOWEST) / SUNSET.drop;
    const before = Math.min(1, this.wanted);
    this.wanted = THREE.MathUtils.clamp(this.wanted - (rise * camera.fov) / SUNSET.drop, 0, Math.max(1, lowest));
    this.turn(before - Math.min(1, this.wanted));
    this.goal = Math.max(0, this.wanted - 1);
    beyond.rate = RATE.held;
  }

  /** Cambia l'inquadratura: il sole torna dove la regia l'aveva messo. */
  release(): void {
    this.goal = 0;
    this.beyond.rate = RATE.back;
  }

  update(dt: number, isCalm: boolean): void {
    if (isCalm) this.beyond.set(this.goal);
    else this.beyond.toward(this.goal, dt);
  }

  reset(): void {
    this.goal = 0;
    this.beyond.set(0);
  }
}
