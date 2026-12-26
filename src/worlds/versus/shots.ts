import * as THREE from 'three/webgpu';
import type { WorldFrame, WorldShot } from '../../engine/worlds/types';
import { DOOR, WING } from './vault/light';

/**
 * Le tappe della visita. Le misure sono metri della sala, non multipli della distanza di riposo: così la camera
 * sta nello stesso punto del caveau su uno schermo largo e su un telefono, e non finisce mai dietro a un muro.
 */

const REST_TAN = Math.tan((19 * Math.PI) / 180);
const REST_FOV = 38;
/** Quanto conta `view.distance` del mondo: le distanze delle inquadrature partono da lì. */
export const REST_VIEW = { elevation: 0.1, distance: 1.02 } as const;

const tanHalf = (fov: number): number => Math.tan((fov * Math.PI) / 360);

/** Fin dove ci si alza, in radianti, per scavalcare le lastre: quasi a piombo. */
const OVERHEAD = 1.42;

export const SHOT_NAMES = ['quadrante', 'sedi', 'scontro', 'tavoli', 'sala', 'muro', 'porta', 'targa', 'alto'] as const;
export type ShotName = (typeof SHOT_NAMES)[number];

/** Un'inquadratura scritta in metri: `metres` è quanto dista la camera dal punto guardato, lungo il suo asse. */
interface Stop {
  look: [x: number, y: number, z: number];
  metres: number;
  fov: number;
  elevation: number;
  orbit: number;
  roll?: number;
}

type Framed = { -readonly [K in keyof Omit<WorldShot, 'pitch'>]-?: WorldShot[K] };

export interface Shots {
  shots: Readonly<Record<ShotName, WorldShot>>;
  /** Da chiamare a ogni fotogramma: tiene le inquadrature in metri qualunque sia l'impaginazione. */
  measure(frame: WorldFrame): void;
}

/** Schermo in piedi: la scena sta in alto, in una finestra quasi quadrata. */
export const isTallView = (camera: THREE.PerspectiveCamera): boolean => camera.aspect < 0.9;

/** Di quanto la sala si scosta di lato perché il portale resti dietro alle lastre. */
export const shiftOf = (asideX: number): number => -asideX * 12.6;

function plan(isTall: boolean, asideX: number): Record<ShotName, Stop> {
  const shift = shiftOf(asideX);
  /** Un punto dell'ala destra: metri lungo la fila, altezza, metri verso il centro della sala. */
  const wing = (along: number, y: number, out: number): [number, number, number] => {
    const [sin, cos] = [Math.sin(WING.turn), Math.cos(WING.turn)];
    return [shift + WING.x + along * cos - out * sin, y, WING.z + along * sin + out * cos];
  };
  /** Il giro che mette il punto di fuga al centro dello spazio libero, che non è il centro dello schermo. */
  const lean = (fov: number): number => Math.atan((-asideX * tanHalf(fov)) / REST_TAN);
  const wide: Record<ShotName, Stop> = {
    // Fuori asse di mezzo radiante: visto dritto, l'acciaio del disco rimanderebbe il faro in macchina.
    quadrante: { look: [0, -0.6, 0], metres: 2.6, fov: 32, elevation: 0.5, orbit: 0.62, roll: -0.06 },
    sedi: { look: [1.12, -0.78, 0.14], metres: 2.1, fov: 36, elevation: 0.3, orbit: 0.86, roll: 0.05 },
    scontro: { look: [0.38, 0.84, -0.7], metres: 5.05, fov: 56, elevation: -0.18, orbit: lean(56) - Math.atan(shift / 13.3) },
    // Dalla porta verso la sala: la camera passa dietro alle lastre e trova gli altri tavoli.
    tavoli: { look: [0, 1.15, 3], metres: 10.6, fov: 58, elevation: 0.2, orbit: lean(58) - Math.PI },
    sala: { look: [shift * 0.24 + 0.6, -0.3, -3.97], metres: 13.4, fov: 56, elevation: 0.25, orbit: -0.5 },
    // Rasente all'ala destra: i cassetti che escono sono fra la scala e il bordo dello schermo.
    muro: { look: wing(5.6, 0.9, 0.74), metres: 10, fov: 50, elevation: 0, orbit: 1.02 },
    // Un grandangolo da vicino: fra la camera e il retro delle lastre restano due metri, che servono per alzarsi quando si va via.
    porta: { look: [shift, DOOR.y - 0.05, -12.7], metres: 9.2, fov: 64, elevation: 0, orbit: 0 },
    targa: { look: [0.02, -1.4, 0.92], metres: 4, fov: 34, elevation: 0.16, orbit: 0.4, roll: 0.03 },
    alto: { look: [0.2, -1.2, 0.1], metres: 11.6, fov: 50, elevation: 1.32, orbit: 0.5, roll: 0.12 },
  };
  if (!isTall) return wide;
  // Sul telefono la scena è una finestra quasi quadrata in alto, larga meno di trenta gradi: la camera si allontana, o cambia posto.
  return {
    ...wide,
    quadrante: { ...wide.quadrante, metres: 5.2 },
    sedi: { ...wide.sedi, metres: 3.8 },
    // Quasi in piano: la finestra è in alto, la camera sta già bassa, e di più finirebbe sotto al pavimento. A destra resta posto per il rinculo.
    scontro: { look: [0.2, 0.95, -0.7], metres: 8.2, fov: 62, elevation: -0.015, orbit: 0 },
    // Di fianco alla consolle, non sopra: in mezzo il corridoio, a destra il primo tavolo intero, e le due barre fra i tasti in cima.
    tavoli: { look: [-2.54, 1.84, 3.82], metres: 12, fov: 72, elevation: 0.55, orbit: 0.117 - Math.PI },
    // Dall'alto e da in fondo: porta, ali e consolle ci stanno tutte solo da qui.
    sala: { look: [-0.1, 2.5, -1.29], metres: 14, fov: 80, elevation: 0.68, orbit: -0.2 },
    // Di tre quarti e dal basso: rasente, in una finestra così stretta, i cassetti sarebbero solo spigoli.
    muro: { look: wing(6.1, 1.45, -0.24), metres: 8.9, fov: 78, elevation: 0.18, orbit: 0.19 },
    porta: { ...wide.porta, metres: 10.2, fov: 72, elevation: 0.3 },
    targa: { ...wide.targa, metres: 7.4 },
    // Sopra c'è il soffitto: per far stare tutta la bussola d'ottone si allarga l'obiettivo, e la consolle scende sotto ai tasti in cima.
    alto: { ...wide.alto, look: [-0.05, -1.2, -0.45], metres: 12, fov: 67 },
  };
}

export function createShots(camera: THREE.PerspectiveCamera, reducedMotion: boolean): Shots {
  const blank = (): Framed => ({ look: [0, 0, 0], distance: 1, elevation: 0, orbit: 0, yaw: 0, roll: 0, fov: REST_FOV });
  const shots = Object.fromEntries(SHOT_NAMES.map((name) => [name, blank()])) as Record<ShotName, Framed>;
  /** Distanza di riposo della camera: dipende dall'impaginazione, la si ricava dalla posa che si vede. */
  let reach = 8.16;
  let isTall = isTallView(camera);
  let asideX = -0.28;
  let stops = plan(isTall, asideX);

  const lay = (): void => {
    stops = plan(isTall, asideX);
    for (const name of SHOT_NAMES) {
      const { look, fov, elevation, orbit, roll = 0 } = stops[name];
      Object.assign(shots[name], { look, fov, elevation, orbit, roll });
    }
  };
  const scale = (): void => {
    for (const name of SHOT_NAMES) shots[name].distance = (REST_VIEW.distance * stops[name].metres * tanHalf(shots[name].fov)) / (reach * REST_TAN);
  };
  /**
   * I viaggi in linea retta che attraverserebbero qualcosa fanno un giro: a metà strada la posa si scosta, agli estremi è quella scritta sopra.
   * Col movimento ridotto non si viaggia: allo stacco la posa dev'essere già quella d'arrivo.
   */
  const detour = (shot: WorldFrame['shot']): void => {
    // Dai tavoli alla sala o alla porta si gira stretti attorno alla consolle: a distanza piena si passerebbe dentro all'ala sinistra.
    const close = 1 - 4 * shot('tavoli') * (shot('sala') + shot('porta')) * 0.48;
    shots.tavoli.distance *= close;
    shots.sala.distance *= close;
    shots.porta.distance *= close;
    // Dalla porta a ciò che sta davanti alla consolle si passa sopra alle lastre: prima si sale, poi si va.
    // Sul telefono la camera è più vicina alla consolle, e deve salire più in fretta.
    const front = Math.max(0, 1 - shot('porta') - shot('muro') - shot('tavoli'));
    const climb = OVERHEAD - stops.porta.elevation;
    shots.porta.elevation = stops.porta.elevation + climb * Math.min(1, front * (isTall ? 5 : 3)) * (1 - front);
    // Si sale in cima a spirale: salendo dritti il disco d'acciaio rimanderebbe il faro in macchina. Dal muro no, il giro largo uscirebbe dalla sala.
    shots.alto.orbit = stops.alto.orbit + 3.2 * (1 - shot('alto')) * (1 - shot('muro'));
  };
  lay();
  scale();

  const point = new THREE.Vector3();
  return {
    shots,
    measure({ aside, shot, explode }) {
      if (explode === 0) {
        // La posa di questo fotogramma è una media nota: all'indietro se ne ricava la distanza di riposo.
        let rest = 1;
        let distance = 0;
        let fov = 0;
        point.set(0, 0, 0);
        for (const name of SHOT_NAMES) {
          const weight = shot(name);
          if (weight === 0) continue;
          const at = shots[name];
          rest -= weight;
          distance += weight * at.distance;
          fov += weight * at.fov;
          point.x += at.look[0] * weight;
          point.y += at.look[1] * weight;
          point.z += at.look[2] * weight;
        }
        const zoom = (distance + rest * REST_VIEW.distance) / REST_VIEW.distance;
        const lens = REST_TAN / tanHalf(fov + rest * REST_FOV);
        const measured = camera.position.distanceTo(point) / (zoom * Math.hypot(aside.x, aside.y, lens));
        if (Number.isFinite(measured) && measured > 1) reach = measured;
      }
      const wasTall = isTall;
      isTall = isTallView(camera);
      if (Math.abs(aside.x - asideX) > 1e-4 || isTall !== wasTall) {
        asideX = aside.x;
        lay();
      }
      scale();
      if (!reducedMotion) detour(shot);
    },
  };
}
