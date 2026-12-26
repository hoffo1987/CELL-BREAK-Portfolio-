import * as THREE from 'three/webgpu';
import { HALF } from './sea';

/**
 * La rotta della barca. A riposo naviga come le sagome dei teatrini: chi passa dietro alla medaglia prosegue, esce di
 * lato e rientra dall'altra parte. Va sempre di prua: il vento contrario la fa indietreggiare, mai sparire.
 */

/** Spinta del vento, attrito dell'acqua e molla verso casa: vista da lontano, e da vicino con la camera che la segue. */
const WIDE = { sail: 2.9, drag: 2.2, homing: 2 } as const;
const CLOSE = { sail: 2.3, drag: 1.4, homing: 0.7 } as const;
/** Da vicino, quanto può allontanarsi da casa: oltre si finirebbe a guardare il fianco del teatro. */
const ROAM = { left: 1.6, right: 3 } as const;

/** Mezza lunghezza dello scafo. */
const HULL = 0.78;
/** A questa distanza da casa è tutta dietro alla medaglia: tornare indietro la terrebbe nascosta, quindi fa il giro. */
const BEHIND = 1.25;
/** La velocità del giro. */
const CRUISE = 3.8;
/** Dove aspetta di entrare, dietro alla scheda. */
const OFFSTAGE = 3.6;

const { clamp } = THREE.MathUtils;

export interface Helm {
  /** Distanza da casa, lungo il binario: negativa verso l'isola. */
  readonly away: number;
  readonly speed: number;
  /** `edge` è la mezza larghezza di mare che si vede a riposo, `null` nelle altre inquadrature. Finché `isWaiting` resta fuori scena. */
  steer(dt: number, wind: number, home: number, edge: number | null, isWaiting: boolean): void;
  /** Una spinta con il dito. */
  push(): void;
  reset(isOffstage: boolean): void;
}

export function createHelm(reducedMotion: boolean): Helm {
  let away = 0;
  let speed = 0;
  let canLap = false;
  return {
    get away() {
      return away;
    },
    get speed() {
      return speed;
    },
    steer(dt, wind, home, edge, isWaiting) {
      canLap = edge !== null && !reducedMotion;
      const { sail, drag, homing } = edge === null ? CLOSE : WIDE;
      const out = edge === null ? Infinity : Math.min(HALF - 0.2, edge + HULL);
      let gust = wind * sail;
      // Più è vicina al limite, meno il vento la sposta. Chi può fare il giro a sinistra non ne ha.
      if (away * gust > 0 && !(canLap && away < 0)) {
        const room = edge === null ? (away < 0 ? ROAM.left : ROAM.right) : away < 0 ? BEHIND : clamp(edge - home, 0.5, BEHIND);
        gust *= Math.max(0, 1 - (away / room) ** 2);
      }
      const top = CRUISE * drag;
      let pull = clamp(-away * homing, -top, top);
      if (canLap && away < -BEHIND) pull = -top;
      else if (isWaiting && home + away > out) pull = 0;
      speed += (gust + pull - speed * drag) * dt;
      away += speed * dt;
      if (home + away < -out) away += out * 2;
    },
    push() {
      // A riposo basta un tocco per il giro intero. Da vicino la camera la segue: conta dove la porta già l'abbrivio, circa
      // mezzo secondo di strada, e più è vicino al limite meno il tocco aggiunge.
      speed -= canLap ? 5.2 : 1.9 * clamp(1 + (away + speed / 2) / ROAM.left, 0, 1);
    },
    reset(isOffstage) {
      away = isOffstage ? OFFSTAGE : 0;
      speed = 0;
    },
  };
}
