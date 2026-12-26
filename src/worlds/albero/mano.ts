import * as THREE from 'three/webgpu';
import type { WorldContext, WorldHand, WorldTarget } from '../../engine/worlds/types';
import type { Carezza } from './carezza';
import type { Ground } from './prato';

/** La mano nell'erba: segue il puntatore sul terreno, piega gli steli, li fa frusciare. */

/** Oltre questa distanza la mano non arriva. */
const REACH = 13;
/** Il puntatore tocca l'erba a mezza altezza, non per terra: raso al prato sono metri di differenza. */
const MIDDLE = 0.12;
/** Toccando il cielo, o troppo in là, vale il prato in quella direzione: a tanta distanza. */
const YONDER = 8;
/** Raggio di un polpastrello, in altezze d'immagine: da lontano o col grandangolo le cose piccole si prendono lo stesso. */
const FINGERTIP = 0.028;
/** Ogni quanta strada l'erba fruscia. */
const RUSTLE = 1.6;
/** Quanto deve pettinare prima che il fuoco la segua (attraversare il prato non basta), quanto dura una pausa, e quando il fuoco la lascia. In secondi. */
const COMBING = { after: 0.45, pause: 0.12, until: 1.6 };
const LABEL: WorldTarget = { id: 'erba', label: "Accarezza l'erba", kind: 'hold' };

/** Un oggetto del set che si lascia toccare. Il raggio arriva già nelle coordinate del set. */
export interface Prop {
  /** `slack`: quanto si allarga il polpastrello, per unità di distanza. */
  over(ray: THREE.Ray, slack: number): WorldTarget | null;
  /** `spot`: il punto del prato sotto la mano. */
  press?(spot: THREE.Vector3): void;
  /** Trascinato, in altezze di schermo verso l'alto. */
  drag?(rise: number): void;
  /** Toccato e lasciato, senza trascinare. */
  tap?(): void;
  /** Sta nel prato: toccandolo si accarezza anche l'erba, e ciò che gli sta davanti ha la precedenza. */
  isField?: boolean;
}

/** Vero se il raggio passa dentro la palla, o almeno a un polpastrello dal suo centro. */
export const isTouching = (ray: THREE.Ray, { center, radius }: THREE.Sphere, slack: number): boolean =>
  ray.distanceToPoint(center) < Math.max(radius, ray.origin.distanceTo(center) * slack);

export class Hand implements WorldHand {
  /** Dalla scena al set. */
  readonly toSet = new THREE.Matrix4();
  /** Con la camera in mezzo agli steli non c'è terreno da puntare: la mano sta a questa distanza dall'occhio. 0 = si punta il prato. */
  arm = 0;
  private slack = 0;
  /** Il punto del prato sotto la mano. */
  readonly spot = new THREE.Vector3();
  private readonly origin = new THREE.Vector3();
  private readonly ray = new THREE.Vector3();
  private readonly onSet = new THREE.Ray();
  private isOver = false;
  private isHolding = false;
  /** L'oggetto che si sta trascinando. */
  private held: Prop | null = null;
  /** Da quanto pettina, e da quanto è ferma. */
  private busy = 0;
  private still = COMBING.until;
  /** Strada fatta dall'ultimo fruscio. */
  private path = 0;
  private total = 0;

  constructor(
    private readonly field: Carezza,
    private readonly ground: Ground,
    private readonly emit: WorldContext['emit'],
    private readonly props: readonly Prop[],
  ) {}

  /** Con che obiettivo si guarda, in gradi: dice quanto è largo un polpastrello laggiù. */
  set lens(fov: number) {
    this.slack = 2 * FINGERTIP * Math.tan((fov * Math.PI) / 360);
  }

  /** Vero mentre la mano passa sull'erba, e per un momento dopo. */
  get isCombing(): boolean {
    return this.busy > COMBING.after;
  }

  /** Vero se il raggio trova un oggetto del set che sta davanti all'albero. */
  isCovering(ray: THREE.Ray): boolean {
    this.onSet.copy(ray).applyMatrix4(this.toSet);
    return this.props.some((prop) => !prop.isField && prop.over(this.onSet, this.slack) !== null);
  }

  over(ray: THREE.Raycaster): WorldTarget | null {
    this.isOver = this.aim(ray);
    for (const prop of this.props) {
      const target = prop.over(this.onSet, this.slack);
      if (target) return target;
    }
    // Il nome serve finché non si è capito il gesto.
    return this.isOver && this.total < 1.2 ? LABEL : null;
  }

  down(ray: THREE.Raycaster): boolean {
    this.isHolding = this.aim(ray);
    const prop = this.props.find((one) => one.over(this.onSet, this.slack));
    if (!prop) return this.isHolding;
    this.isHolding &&= prop.isField === true;
    if (!prop.isField) this.release();
    this.held = prop.drag || prop.tap ? prop : null;
    prop.press?.(this.spot);
    return true;
  }

  move(ray: THREE.Raycaster, _dx: number, dy: number): void {
    if (this.held) this.held.drag?.(dy);
    else this.isOver = this.aim(ray);
  }

  up(_ray?: THREE.Raycaster, isTap = false): void {
    if (isTap) this.held?.tap?.();
    this.held = null;
    this.isHolding = false;
    this.isOver = false;
  }

  /** Il fuoco smette di seguirla: ha preso altro, o è cambiata l'inquadratura. */
  release(): void {
    this.busy = 0;
  }

  update(dt: number): void {
    this.still += dt;
    if (this.still > COMBING.until) this.busy = 0;
    if (this.isOver) {
      const moved = this.field.stroke(this.spot.x, this.spot.z);
      if (moved > 0.004) {
        // Una carezza nuova si sente subito.
        if (this.still > COMBING.until) this.path = RUSTLE * 0.85;
        this.still = 0;
      }
      this.path += moved;
      this.total += moved;
      if (this.path > RUSTLE) {
        this.path = 0;
        this.emit({ type: 'sfx', id: 'wind_gust', gain: 0.1, rate: 1.7 });
      }
    } else this.field.lift();
    if (this.still < COMBING.pause) this.busy += dt;
    // Col dito fermo non arriva nessun movimento: la mano resta dov'è finché non si alza.
    if (!this.isHolding) this.isOver = false;
    this.field.step(dt);
  }

  reset(): void {
    this.up();
    this.total = 0;
    this.path = 0;
    this.busy = 0;
    this.still = COMBING.until;
  }

  /** Il punto del prato sotto il puntatore, camminando lungo il raggio. Falso se la mano non ci arriva. */
  private aim({ ray }: THREE.Raycaster): boolean {
    const { origin, spot, ground, arm } = this;
    this.onSet.copy(ray).applyMatrix4(this.toSet);
    origin.copy(this.onSet.origin);
    this.ray.copy(this.onSet.direction);
    let far = arm;
    if (arm === 0) {
      let level = -1.24 + MIDDLE;
      for (let i = 0; i < 4 && this.ray.y < -0.01; i++) {
        far = Math.max(0, (level - origin.y) / this.ray.y);
        spot.copy(this.ray).multiplyScalar(far).add(origin);
        level = ground.heightAt(spot.x, spot.z) + MIDDLE;
      }
      if (far === 0 || far > REACH) {
        spot.copy(this.ray).setY(0).setLength(YONDER).add(origin);
        return false;
      }
    }
    spot.copy(this.ray).multiplyScalar(far).add(origin);
    return true;
  }
}
