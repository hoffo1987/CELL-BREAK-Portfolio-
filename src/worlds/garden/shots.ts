import * as THREE from 'three/webgpu';
import type { WorldShot } from '../../engine/worlds/types';
import { CELL, MID } from './grid';
import { ISLETS, type IsletName } from './islets';

/**
 * Le inquadrature, dette come le direbbe un fotografo: dove sta l'occhio, che cosa guarda, che obiettivo monta. Tutto in cubi fini.
 * Il motore ragiona invece per distanze e angoli attorno a un punto, e tiene la camera di lato per lasciare posto alla scheda:
 * `solve` traduce, così l'occhio resta dove l'ho messo anche sul telefono e non finisce mai dentro a un muro.
 */

export type Point = readonly [x: number, y: number, z: number];
export interface Framing {
  eye: Point;
  look: Point;
  /** Campo visivo sulla finestra larga, in gradi. */
  fov: number;
  /** Tiene dritta la verticale che passa per il punto guardato: vista dall'alto e di lato, penderebbe. */
  upright?: boolean;
  /** Quanto la camera si sporge col puntatore: 1 come a riposo, poco dove ha un pilastro o un ramo proprio accanto. */
  sway?: number;
  /** La stessa cosa nella finestra alta del telefono, se è larga e non ci starebbe: l'occhio fa qualche passo indietro. */
  tall?: { eye: Point; look: Point };
}

/** Posa a riposo dell'isola: gira appena, così si vedono due lati. */
export const REST = { elevation: 0.34, yaw: -0.34, distance: 1.12 };
/** Distanza di riposo del motore nella finestra larga: sugli schermi piccoli è maggiore e lì si allarga l'obiettivo. */
const WIDE_REACH = 7.99;
const REST_TAN = Math.tan((19 * Math.PI) / 180);
const WIDEST = 92;

/** Che cosa dice il motore dell'impaginazione: quanto la camera sta di lato (tangenti) e quanto sta lontana a riposo. */
export interface Layout {
  x: number;
  y: number;
  reach: number;
}

/** Sul telefono la scheda sta sotto e non di fianco: la camera non si sposta di lato. */
export const isTall = ({ x }: Layout): boolean => Math.abs(x) < 0.02;

export type Solved = Required<Pick<WorldShot, 'look' | 'orbit' | 'elevation' | 'distance' | 'fov' | 'roll'>>;
type Angles = Pick<Solved, 'orbit' | 'elevation' | 'roll'>;

/** Lo sguardo con l'orizzonte in piano. `toEye` va dal punto guardato all'occhio, `a` e `b` dicono quanto la camera sta di lato e in alto. */
function level({ x, y, z }: THREE.Vector3, a: number, b: number): Angles {
  const depth = Math.hypot(x, y, z) / Math.hypot(a, b, 1);
  const elevation = Math.asin(Math.max(-1, Math.min(1, y / (depth * Math.hypot(b, 1))))) - Math.atan(b);
  const orbit = Math.atan2(x, z) - Math.atan2(a, Math.cos(elevation) - b * Math.sin(elevation));
  return { elevation, orbit: Math.atan2(Math.sin(orbit), Math.cos(orbit)), roll: 0 };
}

/** Lo stesso sguardo con la verticale in piedi: due terne, lo sguardo e il piano verticale che lo contiene, combaciano nel mondo e sullo schermo. */
function plumb(toEye: THREE.Vector3, a: number, b: number): Angles {
  const triad = (gaze: THREE.Vector3, side: THREE.Vector3): THREE.Matrix4 =>
    new THREE.Matrix4().makeBasis(gaze.normalize(), side.normalize(), new THREE.Vector3().crossVectors(gaze, side));
  const world = triad(toEye.clone(), new THREE.Vector3(toEye.z, 0, -toEye.x));
  const screen = triad(new THREE.Vector3(a, b, 1), new THREE.Vector3(1, 0, -a));
  const { x, y, z } = new THREE.Euler().setFromRotationMatrix(world.multiply(screen.transpose()), 'YXZ');
  return { elevation: -x, orbit: y, roll: z };
}

export function solve(framing: Framing, layout: Layout): Solved {
  const { fov, upright = false } = framing;
  const { eye, look } = (isTall(layout) && framing.tall) || framing;
  const wide = Math.tan((fov * Math.PI) / 360) * Math.max(1, layout.reach / WIDE_REACH);
  const tan = Math.min(wide, Math.tan((WIDEST * Math.PI) / 360));
  const lens = REST_TAN / tan;
  const [a, b] = [layout.x / lens, layout.y / lens];
  const [cos, sin] = [Math.cos(REST.yaw), Math.sin(REST.yaw)];
  const turned = (x: number, z: number): [number, number] => [x * cos + z * sin, z * cos - x * sin];
  const [x, z] = turned((eye[0] - look[0]) * CELL, (eye[2] - look[2]) * CELL);
  const toEye = new THREE.Vector3(x, (eye[1] - look[1]) * CELL, z);
  const [lx, lz] = turned(look[0] * CELL, look[2] * CELL);
  return {
    ...(upright ? plumb : level)(toEye, a, b),
    look: [lx, (look[1] - MID) * CELL, lz],
    distance: ((toEye.length() / Math.hypot(a, b, 1) / lens) * REST.distance) / layout.reach,
    fov: (Math.atan(tan) * 360) / Math.PI,
  };
}

export const FRAMINGS = {
  /** Sotto i rami bassi del ciliegio: la chioma sopra la testa, il tronco a portata di mano, in fondo il torii e l'altro ciliegio. */
  chioma: { eye: [56, 20, 74], look: [-6, 38, 24], fov: 66, sway: 0.4 },
  /** Dalla cima della scalinata della pagoda, verso fuori: il torii in controluce, il sole o la luna sotto la corda. */
  torii: { eye: [4.4, 15.4, 12.4], look: [-7.2, 18, 37], fov: 76, sway: 0.25, tall: { eye: [6.3, 15.6, 7.8], look: [-3, 19.5, 37] } },
  /** Dal tetto del torii in su: le cinque gronde si aprono a ventaglio, la pagoda piccola accanto. */
  pagoda: { eye: [6, 36, 92], look: [-9, 64, -12], fov: 63, upright: true, sway: 0.6 },
  /** Dall'aria, fra il ciliegio e la pagoda: l'acqua si affaccia in cima e cade nello stagno, sopra il glicine. */
  cascata: { eye: [-26, 62, 31], look: [-37, 18, -6], fov: 57, upright: true, sway: 0.6 },
  /** Accanto al palo: le carpe di stoffa in fila nel vento, e sopra i nastri il cielo per le gru. */
  carpe: { eye: [61, 43, 90], look: [47, 58, 14], fov: 50, sway: 0.6 },
  /** Dall'isolotto del santuario, alle spalle della volpe: davanti a lei i tre portali in fila e l'isola grande intera. */
  isolotto: { eye: [167, 53, 139.6], look: [62, 38, 30], fov: 56, sway: 0.6 },
  /** Sotto: radici, cristalli e lo spicchio di terra che si sfila. */
  sotto: { eye: [6, -20, 140], look: [4, -14, 14], fov: 50, sway: 0.6 },
  /** Il giardino zen a pelo di ghiaia, la casa da tè aperta in fondo. */
  zen: { eye: [56, 25, 62], look: [51, 11, 12], fov: 44, sway: 0.6 },
  /** A pelo di nuvola: l'isola vista da chi arriva. */
  nuvole: { eye: [-70, -54, 250], look: [0, 22, 0], fov: 46 },
} as const satisfies Record<string, Framing>;

/** L'isola dall'alto a tre quarti: il motore la conosce già nelle sue misure. */
export const WHOLE_ISLE: Solved = { look: [0.04, -0.29, 0.26], distance: 1, elevation: 0.8, orbit: 0.3, fov: 38, roll: 0 };

/** Il ritratto di un isolotto: da fuori, con l'isola grande che gli spunta dietro. `home` in unità, il resto in cubi. */
const portrait = ([hx, hy, hz]: readonly [number, number, number], far: number, up: number, rise: number): Framing => {
  const [x, y, z] = [hx / CELL, hy / CELL + MID, hz / CELL];
  const outwards = Math.atan2(z, x);
  const from = outwards + 0.44;
  return { eye: [x + Math.cos(from) * far, y + up, z + Math.sin(from) * far], look: [x - Math.cos(outwards) * 12, y + rise, z - Math.sin(outwards) * 12], fov: 52 };
};
const homeOf = (name: IsletName): readonly [number, number, number] => ISLETS.find((islet) => islet.name === name)!.home;

/** Dove va la camera quando la scheda indica una cosa che dall'inquadratura in cui si è non si vede, o si vede piccola. */
export const DETOURS = {
  ciliegio: portrait(homeOf('ciliegio'), 88, 20, 9),
  pino: portrait(homeOf('pino'), 88, 20, 10),
  acero: portrait(homeOf('acero'), 98, 26, 24),
  /** Il santuario è l'unico che ha un davanti, e guarda l'isola: da lì si vedono i tre portali in fila, le volpi e la porta accesa. */
  santuario: { eye: [83.4, 41.8, 61.4], look: [148.1, 36.4, 88], fov: 46 },
  /** Da fuori, a ponente: la pagoda di ardesia sulla sua rupe, e quella grande che le spunta dietro. */
  piccola: { eye: [-116, 40, 6], look: [-48, 51, -24], fov: 54 },
  /** Dal posto delle carpe, alzando gli occhi: la V delle gru contro il cielo, sotto di loro i nastri e la girandola. */
  gru: { eye: [61, 43, 90], look: [44, 118, -92], fov: 31 },
} satisfies Record<string, Framing>;
