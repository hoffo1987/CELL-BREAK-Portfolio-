import * as THREE from 'three/webgpu';
import type { WorldFrame, WorldHand, WorldTarget } from '../../engine/worlds/types';
import type { Corda } from './corda';
import { BRIDGE, FLOOR, FRONT, REAR, SEA, WALK } from './ponte';
import type { Corner, Tools, Touch } from './posto';

/** Fin dove arriva la mano, in metri, se il posto non dice altro. */
export const REACH = 13;
/** Raggio minimo di ciò che si tocca, in pixel dello schermo: 24 per il dito, 14 per il puntatore. */
const FINGER = 24;
const POINTER = 14;

/** Ogni quanti secondi qualcosa luccica, e dopo quante cose toccate non serve più dirlo. */
const GLINT = 4.5;
const LEARNED = 4;

const ROPE: WorldTarget = { id: 'corda', label: 'Tira la fune', kind: 'drag-y' };

/** Dove ci sono assi: testata, passerella, ponte. */
const DECKS: readonly (readonly [west: number, east: number, north: number, south: number])[] = [
  [-13, 19.8, REAR - 0.25, FRONT],
  [WALK.x - WALK.side, WALK.x + WALK.side, WALK.north, WALK.south],
  [BRIDGE.x - BRIDGE.half - 1.2, BRIDGE.x + BRIDGE.half + 0.8, BRIDGE.z - BRIDGE.side, BRIDGE.z + BRIDGE.side],
];

/** La mano nel mondo: la fune si afferra e si tira, il resto si tocca. */
export class Mani implements WorldHand {
  /** Lato di un pixel dello schermo a un metro dall'occhio: lo aggiorna la scena. */
  pixel = 0.0005;
  /** Anche questo lo dice la scena: a riposo, sul telefono, la camera sta molto più indietro. */
  reach = REACH;
  private readonly touches: readonly Touch[];
  private readonly finger = window.matchMedia('(pointer: coarse)');
  private readonly to = new THREE.Vector3();
  private readonly floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), -FLOOR);
  private readonly sea = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SEA);
  private held: 'rope' | Touch | null = null;
  private isOverRope = false;
  /** Ciò che è già stato toccato. */
  private readonly used = new Set<string>();
  private clock = 0;
  private turn = 0;

  constructor(
    private readonly tools: Tools,
    corners: readonly Corner[],
    private readonly rope: Corda,
    /** La fune si raggiunge solo stando davanti alla campana. */
    private readonly isAtBell: () => boolean,
  ) {
    this.touches = corners.flatMap(({ touches = [] }) => touches);
  }

  private get least(): number {
    return this.pixel * (this.finger.matches ? FINGER : POINTER);
  }

  private pick({ ray }: THREE.Raycaster): 'rope' | Touch | null {
    const { least, reach, to } = this;
    let best = 1;
    let found: 'rope' | Touch | null = null;
    if (this.isAtBell()) {
      // Già sotto il cursore, vale fino a metà raggio più in là: la fune dondola e non deve sfuggire.
      const away = this.rope.near(ray, least) / (this.isOverRope ? 1.5 : 1);
      if (away < best) {
        best = away;
        found = 'rope';
      }
    }
    for (const touch of this.touches) {
      const ahead = to.subVectors(touch.at, ray.origin).dot(ray.direction);
      if (ahead < 0 || ahead > (touch.reach ?? reach)) continue;
      const away = ray.distanceToPoint(touch.at) / Math.max(touch.radius, ahead * least);
      if (away >= best) continue;
      best = away;
      found = touch;
    }
    return found;
  }

  /** Come gli oggetti da raccogliere nei vecchi giochi di ruolo: ciò che si può toccare, e nessuno ha ancora toccato, ogni tanto luccica. */
  glint({ dt, enter, reducedMotion }: WorldFrame, camera: THREE.PerspectiveCamera): void {
    const { reach, rope, to, touches, used } = this;
    if (reducedMotion || enter < 1 || used.size >= LEARNED) return;
    this.clock += dt;
    if (this.clock < GLINT) return;
    this.clock = 0;
    if (this.isAtBell() && !used.has(ROPE.id)) {
      rope.nudge(2);
      this.sparkle(rope.sally, 0.09);
      return;
    }
    const isTall = camera.aspect < 1;
    for (let i = 0; i < touches.length; i++) {
      const touch = touches[(this.turn + i) % touches.length]!;
      if (used.has(touch.id) || touch.at.distanceTo(camera.position) > (touch.reach ?? reach)) continue;
      to.copy(touch.at).project(camera);
      // Solo dove la scheda non copre.
      if (to.z > 1 || to.x > 0.95 || to.x < (isTall ? -0.95 : -0.18) || to.y > 0.9 || to.y < (isTall ? 0.25 : -0.7)) continue;
      this.turn = (this.turn + i + 1) % touches.length;
      this.sparkle(touch.at, touch.radius * 0.45);
      return;
    }
  }

  private sparkle(at: THREE.Vector3, wide: number): void {
    this.tools.sparks.spray(at, 5, { kind: 'gold', speed: 0.12, lift: 0.45, spread: [wide, wide, wide] });
  }

  /** Dove non c'è niente da prendere: sulle assi un colpo di nocche e un po' di polvere, sul mare una scheggia che suona. */
  knock({ ray }: THREE.Raycaster): void {
    const { floor, sea, to, tools } = this;
    if (ray.intersectPlane(floor, to) && DECKS.some(([west, east, north, south]) => to.x > west && to.x < east && to.z > north && to.z < south)) {
      tools.emit({ type: 'sfx', id: 'wood_block', gain: 0.3, rate: 1.1 + Math.random() * 0.25 });
      tools.sparks.spray(to, 7, { kind: 'dust', speed: 0.45, lift: 0.7, spread: [0.12, 0.01, 0.12] });
    } else if (ray.intersectPlane(sea, to) && to.distanceTo(ray.origin) < 90) {
      tools.emit({ type: 'sfx', id: 'glass_clink', gain: 0.32, rate: 0.75 + Math.random() * 0.5 });
      tools.sparks.spray(to, 9, { kind: 'quartz', speed: 1.1, lift: 3.4, spread: [0.3, 0.05, 0.3] });
    }
  }

  over(ray: THREE.Raycaster): WorldTarget | null {
    const found = this.pick(ray);
    const isRope = found === 'rope';
    // Arrivandoci sopra la fune oscilla appena: è viva.
    if (isRope && !this.isOverRope) this.rope.nudge();
    this.isOverRope = isRope;
    return found === 'rope' ? ROPE : found;
  }

  down(ray: THREE.Raycaster): boolean {
    const held = this.pick(ray);
    this.held = held;
    if (held === null) return false;
    this.used.add(held === 'rope' ? ROPE.id : held.id);
    if (held === 'rope') this.rope.grab(ray.ray);
    return true;
  }

  move(ray: THREE.Raycaster): void {
    if (this.held === 'rope') this.rope.drag(ray.ray);
  }

  up(_: THREE.Raycaster, isTap: boolean): void {
    const { held } = this;
    this.held = null;
    if (held === 'rope') this.rope.release(isTap);
    else if (isTap) held?.act();
  }
}
