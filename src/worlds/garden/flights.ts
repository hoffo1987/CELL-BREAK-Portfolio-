import * as THREE from 'three/webgpu';
import type { WorldFrame, WorldShot } from '../../engine/worlds/types';
import { CELL } from './grid';
import { FRAMINGS, isTall, type Layout, type Point, REST, type Solved } from './shots';

/**
 * Le rotte fra un'inquadratura e la successiva. Di suo la camera gira attorno all'isola, ed è quasi sempre la strada più bella; dove però
 * passerebbe dentro a un pilastro la rotta è scritta qui. Chi smette di scorrere a metà resta lì a guardare: ogni punto della strada
 * dev'essere un posto in cui ci si può fermare.
 */

type ShotName = keyof typeof FRAMINGS;
interface Flight {
  from: ShotName;
  to: ShotName;
  /** L'occhio va dritto da un posto all'altro e intanto gira la testa, invece di fare il giro. */
  isStraight?: boolean;
  /** Di quanto si scosta a metà strada, in cubi; e sul telefono, se lì si arriva in un altro posto. */
  aside?: Point;
  tall?: Point;
}

const FLIGHTS: readonly Flight[] = [
  /** Accanto al ciliegio piccolo, dietro alla lanterna, fino in cima alla scalinata: il torii resta sempre in vista e finisce in controluce. */
  { from: 'chioma', to: 'torii', isStraight: true, aside: [10, 2, -8], tall: [2, 6, -11] },
  /** Si esce all'indietro passando sotto il torii, e la pagoda si alza dietro al suo tetto. */
  { from: 'torii', to: 'pagoda', isStraight: true, aside: [-14, -10, 6] },
  /** Si sale accanto ai tetti, e dietro l'ultima gronda c'è l'acqua. */
  { from: 'pagoda', to: 'cascata', isStraight: true },
];

/** Quanto toglie allo sporgersi col puntatore ognuna delle inquadrature strette. */
const TIGHT = Object.entries(FRAMINGS).flatMap(([name, framing]) => ('sway' in framing ? [{ name, less: 1 - framing.sway }] : []));

const REST_TAN = Math.tan((19 * Math.PI) / 180);
/** L'isola è girata: gli scostamenti sono detti nelle sue misure, la camera ragiona in quelle del mondo. */
const [COS, SIN] = [Math.cos(REST.yaw), Math.sin(REST.yaw)];
const { smoothstep } = THREE.MathUtils;

const lean = new THREE.Euler(0, 0, 0, 'YXZ');
/** Dove sta l'occhio: gli stessi conti che fa il motore quando mette la camera. */
function eyeOf(out: THREE.Vector3, { look, distance, elevation, orbit, roll, fov }: Solved, { x, y, reach }: Layout): THREE.Vector3 {
  const far = (reach / REST.distance) * distance;
  out.set(x * far, y * far, (far * REST_TAN) / Math.tan((fov * Math.PI) / 360)).applyEuler(lean.set(-elevation, orbit, roll));
  out.x += look[0];
  out.y += look[1];
  out.z += look[2];
  return out;
}

/** Lo scostamento a quel punto della strada: niente alle due estremità, tutto a metà. */
function swerve(out: THREE.Vector3, aside: Point, t: number): THREE.Vector3 {
  const swell = Math.sin(Math.PI * t) * CELL;
  out.x += (aside[0] * COS + aside[2] * SIN) * swell;
  out.y += aside[1] * swell;
  out.z += (aside[2] * COS - aside[0] * SIN) * swell;
  return out;
}

const [start, end, now] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const middle = { look: [0, 0, 0] as [number, number, number], distance: 1, elevation: 0, orbit: 0, roll: 0, fov: 38 };
const ANGLES = ['distance', 'elevation', 'orbit', 'roll', 'fov'] as const;

/** Quanto spostare la camera perché in quel punto della strada, da 0 a 1, l'occhio sia sulla rotta. */
function bend(out: THREE.Vector3, { isStraight, aside, tall }: Flight, from: Solved, to: Solved, t: number, layout: Layout): THREE.Vector3 {
  out.set(0, 0, 0);
  if (isStraight) {
    for (let i = 0; i < 3; i++) middle.look[i] = from.look[i]! + (to.look[i]! - from.look[i]!) * t;
    for (const key of ANGLES) middle[key] = from[key] + (to[key] - from[key]) * t;
    out.lerpVectors(eyeOf(start, from, layout), eyeOf(end, to, layout), t).sub(eyeOf(now, middle, layout));
  }
  const way = (isTall(layout) && tall) || aside;
  return way ? swerve(out, way, t) : out;
}

/** Le inquadrature come le legge il motore: quelle composte dal mondo, più la piega della rotta che si sta facendo. */
export class Flights {
  readonly shots: Record<string, WorldShot> = {};
  /** Quanto si è dentro ogni inquadratura. È quello del motore: letto da qui dà già i pesi del fotogramma che si sta componendo. */
  weight: WorldFrame['shot'] = () => 0;
  private readonly push = new THREE.Vector3();
  private readonly part = new THREE.Vector3();

  constructor(
    private readonly framed: Readonly<Record<string, Solved>>,
    private readonly layout: Layout,
  ) {
    for (const name in framed) this.shots[name] = this.follow(framed[name]!);
  }

  /** Quanto ci si può sporgere col puntatore in questo punto del viaggio, da 0 a 1. */
  get sway(): number {
    let sway = 1;
    for (const { name, less } of TIGHT) sway -= this.weight(name) * less;
    return THREE.MathUtils.clamp(sway, 0, 1);
  }

  /** La stessa inquadratura, viva: cambia con lei. Solo il punto guardato si calcola ogni volta che il motore lo chiede. */
  private follow(shot: Solved): WorldShot {
    const look: [number, number, number] = [0, 0, 0];
    return Object.create(shot, {
      look: {
        get: () => {
          const { x, y, z } = this.bent();
          look[0] = shot.look[0] + x;
          look[1] = shot.look[1] + y;
          look[2] = shot.look[2] + z;
          return look;
        },
      },
    }) as WorldShot;
  }

  private bent(): THREE.Vector3 {
    const { push, part, framed, layout, weight } = this;
    push.set(0, 0, 0);
    for (const flight of FLIGHTS) {
      const a = weight(flight.from);
      const b = weight(flight.to);
      // Se ne stanno passando anche altre si sta saltando da un capo all'altro della scheda, e nessuna rotta è quella giusta.
      if (a < 0.0005 || b < 0.0005 || a + b < 0.7) continue;
      push.addScaledVector(bend(part, flight, framed[flight.from]!, framed[flight.to]!, b / (a + b), layout), smoothstep(a + b, 0.7, 1));
    }
    return push;
  }
}
