import type * as THREE from 'three/webgpu';
import type { ControlKind } from '../../engine/artifacts/types';
import type { WorldHand } from '../../engine/worlds/types';
import { TABLE, YAW } from './luce';

/** Le mani sul banco: un raggio, un vetro piano, e un elenco di cose in ordine di precedenza. */

const COS = Math.cos(YAW);
const SIN = Math.sin(YAW);

/** Dove la mano incontra il banco, a qualunque altezza dal vetro. In misure del banco. */
export class Mira {
  x = 0;
  /** Quanto sopra il vetro. */
  y = 0;
  z = 0;
  /** Di quanto si può mancare una cosa piccola: il dito è meno preciso del puntatore. */
  readonly slack = matchMedia('(pointer: coarse)').matches ? 0.4 : 0.05;
  private ray: THREE.Ray | null = null;

  aim(ray: THREE.Raycaster): this {
    this.ray = ray.ray;
    return this.at(0);
  }

  at(height: number): this {
    const { origin, direction } = this.ray!;
    // Con lo sguardo a filo del vetro l'incrocio scapperebbe all'infinito.
    const down = Math.min(direction.y, -0.02);
    const t = (TABLE + height - origin.y) / down;
    const wx = origin.x + direction.x * t;
    const wz = origin.z + direction.z * t;
    this.x = wx * COS - wz * SIN;
    this.y = height;
    this.z = wx * SIN + wz * COS;
    return this;
  }

  /** Dove incontra ciò che sta in piedi a quella profondità: a filo del vetro il piano orizzontale sbaglierebbe di molto. */
  upright(depth: number): this {
    const { origin, direction } = this.ray!;
    const t = (depth - origin.x * SIN - origin.z * COS) / (direction.x * SIN + direction.z * COS);
    const wx = origin.x + direction.x * t;
    const wz = origin.z + direction.z * t;
    this.x = wx * COS - wz * SIN;
    this.y = origin.y + direction.y * t - TABLE;
    this.z = depth;
    return this;
  }
}

/** Una cosa che si può prendere o toccare. */
export interface Cosa {
  id: string;
  label: string;
  kind?: ControlKind;
  /** Sta in piedi: si prende anche guardando sopra l'orizzonte del vetro. */
  isUpright?: boolean;
  hit(at: Mira): boolean;
  grab?(at: Mira): void;
  drag?(at: Mira): void;
  /** `isTap`: la mano non si è mossa. */
  drop?(isTap: boolean): void;
  /** Il puntatore ci è arrivato sopra, o se n'è andato. */
  point?(isOver: boolean): void;
}

/** `isOpen` è falso quando il banco non è a portata di mano: smontando, o entrando. */
export function createMani(things: readonly Cosa[], isOpen: () => boolean): WorldHand & { release(): void } {
  const at = new Mira();
  let held: Cosa | null = null;
  let pointed: Cosa | null = null;
  const find = (ray: THREE.Raycaster): Cosa | null => {
    if (!isOpen()) return null;
    at.aim(ray);
    const isLevel = ray.ray.direction.y > -0.02;
    for (const thing of things) if ((!isLevel || thing.isUpright) && thing.hit(at)) return thing;
    return null;
  };
  return {
    over(ray) {
      const thing = held ?? find(ray);
      if (thing !== pointed) {
        pointed?.point?.(false);
        thing?.point?.(true);
        pointed = thing;
      }
      return thing && { id: thing.id, label: thing.label, kind: thing.kind ?? 'press' };
    },
    down(ray) {
      held = find(ray);
      held?.grab?.(at);
      return held !== null;
    },
    move(ray) {
      held?.drag?.(at.aim(ray));
    },
    up(_ray, isTap) {
      const thing = held;
      held = null;
      thing?.drop?.(isTap);
    },
    /** Il mondo si chiude con qualcosa ancora in mano. */
    release() {
      held?.drop?.(false);
      pointed?.point?.(false);
      held = pointed = null;
    },
  };
}
