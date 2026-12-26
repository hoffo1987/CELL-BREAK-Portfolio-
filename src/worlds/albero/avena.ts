import * as THREE from 'three/webgpu';
import type { WorldTarget } from '../../engine/worlds/types';
import type { Aria } from './aria';
import type { Prop } from './mano';
import { Molla } from './molla';
import { SPOT } from './piani';
import { type Ripresa, SCALE, STALK } from './ripresa';
import type { Semi } from './semi';
import { GRIP_ENDS } from './spiga';

/** La spiga in primo piano: sta a 85 centimetri dall'obiettivo, dondola quando la mano la sfiora e perde i semi. */

/** Il centro della pannocchia nelle misure del pezzo, e la sua distanza vera dall'obiettivo. */
const PANICLE = new THREE.Vector3(STALK.x + 0.4, STALK.y + 1.85, STALK.z);
export const OAT_AWAY = 0.85 * SCALE;
/** Da più lontano di così è una spiga come le altre: la mano non la prende. */
const NEARBY = 1.2;
const LABEL: WorldTarget = { id: 'spiga', label: 'Sposta il fuoco', kind: 'press' };

interface Scene {
  air: Aria;
  state: Ripresa;
  seeds: Semi;
  camera: THREE.PerspectiveCamera;
  /** Il pezzo dell'oggetto, e la spiga fine che si guarda al suo posto. */
  oat: THREE.Object3D;
  spiga: THREE.Object3D;
  isCalm: boolean;
  onTap(): void;
}

export class Avena {
  /** Di quanto la mano l'ha piegata: una molla che oscilla qualche volta e si ferma. */
  nudge = 0;
  /** 0-1: la mano ci sta passando sopra. */
  readonly glow = new Molla(9);
  /** Il pezzo da toccare è fatto di fili, e tra un filo e l'altro la mano non lo troverebbe: qui vale tutta la pianta. */
  readonly prop: Prop = {
    over: (ray) => (this.isUnder(ray) ? LABEL : null),
    // Solo lasciandola: chi trascina la sta pettinando, e deve restare a fuoco.
    tap: () => this.scene.onTap(),
  };
  private speed = 0;
  private still = 0;
  /** Quanta strada ha fatto il puntatore sulla spiga dall'ultimo seme caduto. */
  private brushed = 0;
  private isHeld = false;
  /** Coseno fra l'asse dell'obiettivo e la spiga, a riposo: i metri della ghiera si contano lungo l'asse. */
  private slant = 1;
  private readonly last = new THREE.Vector2();
  private readonly point = new THREE.Vector3();
  private readonly push = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private readonly inverse = new THREE.Matrix4();
  private readonly caster = new THREE.Raycaster();

  constructor(private readonly scene: Scene) {}

  /** Quanto dista lungo l'asse dell'obiettivo, che guarda verso `forward`. */
  depth(forward: THREE.Vector3, resting: number): number {
    const { point, scene } = this;
    point.copy(PANICLE).sub(STALK).applyMatrix4(scene.oat.matrixWorld).sub(scene.camera.position);
    const near = Math.max(0.1, point.dot(forward));
    if (resting > 0.999) this.slant = THREE.MathUtils.clamp(near / point.length(), 0.8, 1);
    return near;
  }

  /**
   * L'avena è disegnata grande e lontana; qui torna a grandezza vera, a 85 centimetri dall'occhio di riposo. Da lì l'immagine è la stessa,
   * da ogni altro posto è una spiga come le altre. Smontando ricresce, così i pezzi hanno tutti la stessa scala.
   */
  place(restEye: THREE.Vector3, resting: number, explode: number): void {
    const { oat, spiga } = this.scene;
    // Fuori dal riposo il posto è quello della macchina da presa sul set.
    const eye = this.point.copy(restEye).applyMatrix4(this.inverse.copy(oat.parent!.matrixWorld).invert()).lerp(this.spot.set(...SPOT), 1 - resting);
    const small = OAT_AWAY / (1 + (this.slant - 1) * resting) / eye.distanceTo(PANICLE);
    const k = small + (1 - small) * THREE.MathUtils.smoothstep(explode, 0, 1);
    oat.scale.setScalar(k);
    oat.position.copy(STALK).sub(eye).multiplyScalar(k).add(eye);
    oat.updateMatrixWorld();
    spiga.matrixWorld.copy(oat.matrixWorld);
  }

  /** Sfiorarla la fa dondolare e ne fa saltare i semi, dalla parte in cui va la mano; toccarla ne fa saltare di più. */
  brush(dt: number, pointer: THREE.Vector2): void {
    const { state, seeds, oat, air, camera, isCalm } = this.scene;
    this.caster.setFromCamera(pointer, camera);
    const isOver = this.isUnder(this.caster.ray.applyMatrix4(air.toSet.value));
    const dx = pointer.x - this.last.x;
    const dy = pointer.y - this.last.y;
    const moved = Math.hypot(dx, dy);
    this.last.copy(pointer);
    // Alzato il dito, il puntatore resta dov'era: si spegne quando smette di muoversi.
    this.still = moved > 0 ? 0 : this.still + dt;
    this.glow.toward(isOver && this.still < 0.7 ? 1 : 0, dt);
    const isPulled = state.focus > 0.02 && state.focus < 0.98;
    const isStruck = isOver && isPulled && !this.isHeld;
    this.isHeld = isOver && isPulled;
    if (isOver) this.brushed += moved;
    if (isCalm) return;
    this.speed += (isOver ? THREE.MathUtils.clamp(dx, -0.12, 0.12) * 13 : 0) + (isStruck ? 3 : 0) - (this.nudge * 95 + this.speed * 2.6) * dt;
    this.nudge = THREE.MathUtils.clamp(this.nudge + this.speed * dt, -0.9, 0.9);
    if (this.brushed < 0.05 && !isStruck) return;
    this.brushed = 0;
    this.point.copy(PANICLE).sub(STALK).applyMatrix4(oat.matrixWorld).applyMatrix4(air.toSet.value);
    seeds.spill(this.point, 0.055, this.push.set(dx * 5, dy * 3, -0.04).clampLength(0, 0.4), isStruck ? 26 : 8);
  }

  reset(): void {
    this.nudge = this.speed = this.brushed = 0;
    this.glow.set(0);
    this.isHeld = false;
  }

  /** Vero se il raggio, già sul set, passa vicino alla spiga. */
  private isUnder(ray: THREE.Ray): boolean {
    const { oat, air } = this.scene;
    const low = this.point.copy(GRIP_ENDS[0]).applyMatrix4(oat.matrixWorld).applyMatrix4(air.toSet.value);
    const high = this.spot.copy(GRIP_ENDS[1]).applyMatrix4(oat.matrixWorld).applyMatrix4(air.toSet.value);
    return ray.origin.distanceTo(high) < NEARBY && ray.distanceSqToSegment(low, high) < 0.043 * low.distanceToSquared(high);
  }
}
