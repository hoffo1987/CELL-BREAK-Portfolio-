import * as THREE from 'three/webgpu';
import type { WorldFrame, WorldShot } from '../../engine/worlds/types';
import { ISLE, LANE } from './props';
import { HOOK } from './slip';
import { CHART, TABLE } from './table';

/**
 * Le inquadrature. Il teatro è inclinato di lato quanto basta perché, da davanti, tutto cada dietro alla medaglia:
 * i punti qui sotto sono nel teatro dritto e `Eye` li porta dove stanno davvero.
 */

type Point = readonly [x: number, y: number, z: number];

interface Take {
  /** Il punto da guardare; `free` se sta fuori dalla scatola inclinata: il tavolo, l'oggetto. */
  look: Point | (() => Point);
  free?: boolean;
  distance: number;
  /** Sul telefono la finestra è una striscia larga e bassa: quanto stringere o allargare rispetto a `distance`, e dove guardare. */
  tall?: number;
  tallLook?: Point;
  /** Distanza vera della camera in unità mondo: decide la prospettiva, che così è la stessa su ogni schermo. */
  reach: number;
  elevation: number;
  orbit: number;
  roll?: number;
  yaw?: number;
  pitch?: number;
  /** Il punto a fuoco, se non è quello guardato. */
  focus?: Point;
  /** La quota più bassa da vedere, là dove si guarda: ciò che sta in mezzo si abbassa quanto serve. */
  low?: number;
  blur: number;
  sharp: number;
  /** Mezzo lato del campo delle ombre. */
  shade: number;
  /** Dove si appende il cartiglio dello sblocco, in frazioni della distanza a fuoco: davanti a tutto ciò che sporge. */
  notice?: number;
}

export type Place = 'carta' | 'strati' | 'bit' | 'conferme' | 'notifica' | 'fondali' | 'quinte' | 'barca' | 'isola' | 'orizzonte';

/** `low` è il byte: sul telefono la camera sta più in basso e la sponda lo coprirebbe. */
const REST: Take = { look: [0, 0, 0.47], distance: 1, reach: 8.16, elevation: 0.13, orbit: 0, focus: [0, 0.2, 0.1], low: -1.56, blur: 0.9, sharp: 1.3, shade: 11 };
/** Senza scena da stringere: dal centro del palco. */
const REST_SHADE: Point = [0, 0.4, -4.8];

export interface Eye {
  shots: Readonly<Record<Place, Required<WorldShot>>>;
  /** Punto a fuoco, sfocatura, zona nitida, campo dell'ombra e posto del cartiglio per questo fotogramma. */
  readonly view: { focus: Point; blur: number; sharp: number; shade: Point; half: number; notice: number };
  read(frame: Pick<WorldFrame, 'dt' | 'shot' | 'aside' | 'explode' | 'cue' | 'reducedMotion'>, camera: THREE.PerspectiveCamera): void;
  /**
   * Quanto deve scendere una cosa che sta a `z` e arriva alla quota `top` per non coprire ciò che si è venuti a guardare.
   * `isBeside`: a riposo sta di lato e non copre niente.
   */
  clearing(z: number, top: number, isBeside?: boolean): number;
  /**
   * Ascissa, nel teatro dritto, per una cosa larga `half` che a riposo sta in primo piano: a metà tra il bordo della
   * finestra e il byte. `null` se lì in mezzo non ci sta tutta.
   */
  nook(z: number, half: number): number | null;
  /** Mezza larghezza di scena che si vede a riposo accanto alla scheda, alla profondità `z`. */
  edge(z: number): number;
  /** A metà del mare libero tra la medaglia e il bordo, alla profondità `z`: lì si vede per intero ciò che ci sta. */
  berth(z: number): number;
  /** Inclinazione del teatro in questo momento: tangente dello spostamento laterale per unità di profondità. */
  readonly lean: number;
  /** Quanto si è alla posa di riposo, 0-1. */
  readonly rest: number;
}

/** Campo visivo a riposo, in gradi: lo decide il motore. */
const REST_FOV = 38;
const TAN_REST = Math.tan((REST_FOV * Math.PI) / 360);
/** Per quanti secondi, dopo che la finestra è cambiata, l'impaginazione si sta ancora muovendo. */
const SETTLE = 2;
/** Su una finestra molto bassa l'oggetto è piccolo e la camera parte da lontano. Oltre non si arretra: si uscirebbe dal fianco del teatro. */
const FAR = 11.4;
/** Mezza larghezza del posto accanto alla scheda in 16:9, alla distanza dell'oggetto. Dove è più stretto si arretra, o la scheda taglierebbe i bordi. */
const ROOM = 2.44;
/** Raggio della medaglia, onde comprese. */
const CROWN = 1.5;
/** Il legno che porta il byte: mezza larghezza, faccia davanti e ultima casella. */
const BYTE = { half: 1.67, z: 0.47, last: 0.245 } as const;

export function createEye(boat: () => number, bit: () => number): Eye {
  const deck: [number, number, number] = [0, LANE.y + 0.78, LANE.z];
  const atBoat = (): Point => {
    deck[0] = boat() - 0.05;
    return deck;
  };
  /** Dal bit alle conferme. Il bit cambia casella con l'obiettivo: più è lontano, più si arretra e ci si mette di fronte, o si vedrebbe fuori dal teatro. */
  const span: [number, number, number] = [0, -1.52, 0.52];
  const followBit = (): void => {
    const far = BYTE.last - bit();
    span[0] = 0.9 - far * 0.6;
    takes.conferme.distance = 0.33 * (1 + far * 0.53);
    takes.conferme.orbit = 0.34 - far * 0.22;
  };
  /** Tra i pezzi della medaglia: dove si guarda e che cosa è a fuoco. Quando la scheda nomina il bit si scende fino al byte. */
  const piece: [number, number, number] = [0, 0, 0];
  const crisp: [number, number, number] = [0, 0, 0];
  let down = 0;
  const lookDown = (): void => {
    piece[0] = -0.25 + down * 0.25;
    piece[1] = (isTall ? 0.1 : 0.3) - down * (isTall ? 1 : 1.12);
    piece[2] = 0.05 + down * 0.35;
    crisp[0] = -0.4 + down * 0.2;
    crisp[1] = 0.3 - down * 1.4;
    crisp[2] = 0.2 + down * 0.6;
    takes.strati.orbit = -1.02 + down * 0.3;
    takes.strati.sharp = 0.45 + down * 0.5;
    // La girandola passerebbe davanti al byte: si abbassa mentre si scende.
    takes.strati.low = down > 0.001 ? -1.95 * down : undefined;
  };
  /** Per ognuna: che cosa si guarda, da dove, con che obiettivo. */
  const takes: Record<Place, Take> = {
    carta: {
      look: [CHART.x, TABLE, CHART.z - 0.1], free: true,
      distance: 1.36, reach: 10, elevation: 1.18, orbit: -0.16, roll: 0.05,
      blur: 1.2, sharp: 0.5, shade: 6,
    },
    strati: {
      look: () => piece, free: true, focus: crisp,
      distance: 0.46, tall: 1.18, reach: 4.4, elevation: 0.2, orbit: -1.02,
      blur: 2.4, sharp: 0.45, shade: 9, notice: 0.72,
    },
    bit: {
      look: [-0.5, -1.36, 0.5], free: true, low: -2.35,
      distance: 0.53, reach: 4.2, elevation: 0.17, orbit: -0.2, yaw: 0.02, pitch: 0,
      blur: 1.9, sharp: 0.4, shade: 5,
    },
    conferme: {
      look: () => span, free: true, low: -1.95,
      distance: 0.33, reach: 2.7, elevation: 0.14, orbit: 0.34, yaw: 0.04, pitch: 0,
      blur: 2.2, sharp: 0.3, shade: 4,
    },
    notifica: {
      look: [HOOK.x, HOOK.y - 0.55, HOOK.z], focus: [HOOK.x, HOOK.y, HOOK.z],
      distance: 0.8, tall: 0.72, reach: 4.4, elevation: -0.4, orbit: 0.2,
      blur: 1.5, sharp: 0.7, shade: 8,
    },
    fondali: {
      look: [-0.9, 1.9, -2.2],
      distance: 4.8, reach: 32, elevation: 0.32, orbit: 0.42,
      blur: 1.3, sharp: 6, shade: 15, notice: 0.76,
    },
    quinte: {
      look: [1.2, -0.95, -4.4], tallLook: [1.7, -1.2, -5.6], focus: [1.7, -1.5, -5.6],
      distance: 1.15, tall: 0.72, reach: 7.4, elevation: 0.36, orbit: 2.42,
      // `notice`: ben lontano dalla lampadina, che gli sta alle spalle e da vicino lo brucerebbe.
      blur: 1.2, sharp: 2.2, shade: 9, notice: 0.28,
    },
    barca: {
      // `reach`: la camera segue la barca passando dietro alla medaglia, e il suo sostegno arriva a -0,85.
      look: atBoat, low: -1.2,
      distance: 0.47, reach: 3.55, elevation: 0.07, orbit: 0.14,
      blur: 2, sharp: 0.4, shade: 5, notice: 0.66,
    },
    isola: {
      look: [ISLE.x + 0.06, ISLE.y + 0.3, ISLE.z], low: -1.3,
      distance: 0.43, tall: 0.88, reach: 3.1, elevation: 0.3, orbit: 0.14,
      blur: 1.9, sharp: 0.35, shade: 4, notice: 0.62,
    },
    orizzonte: {
      look: [0.1, 0.5, -10],
      distance: 1.6, tall: 0.72, reach: 9, elevation: 0.05, orbit: 0,
      // `notice`: davanti anche ai gabbiani, che qui girano a un passo dalla camera coi loro fili.
      blur: 1.1, sharp: 3.2, shade: 9, notice: 0.18,
    },
  };
  const names = Object.keys(takes) as Place[];
  let lean = 0;
  let side = 0;
  let rest = 1;
  /** Distanza della camera a riposo: la decide l'impaginazione, qui la si misura. */
  let near = REST.reach;
  /** Mezza larghezza del posto accanto alla scheda, per unità di distanza. */
  let wide = ROOM / REST.reach;
  /** Quanto allargare le inquadrature in questa finestra. */
  let fit = 1;
  /** Di quanto l'impaginazione alza l'oggetto sullo schermo, per unità di distanza: sul telefono è molto. */
  let raised = 0;
  let isTall = false;
  let aspect = 0;
  let settling = 0;
  const weights = Object.fromEntries(names.map((name) => [name, 0])) as Record<Place, number>;
  const stand = new THREE.Vector3();

  const spanOf = ({ distance, tall = 1 }: Take): number => distance * (isTall ? tall : fit);
  const pointOf = ({ look, tallLook }: Take): Point => (isTall && tallLook ? tallLook : typeof look === 'function' ? look() : look);
  /** Il teatro si raddrizza quando lo si guarda da fuori: lì gli angoli devono essere retti. */
  const leanOf = (name: Place): number => (takes[name].free || name === 'fondali' ? 0 : side);

  const shots = Object.fromEntries(
    names.map((name) => {
      const take = takes[name];
      const at: [number, number, number] = [0, 0, 0];
      const shot: Required<WorldShot> = {
        get look() {
          const [x, y, z] = pointOf(take);
          at[0] = x + leanOf(name) * z;
          at[1] = y;
          at[2] = z;
          return at;
        },
        get fov() {
          return (Math.atan((TAN_REST * near * spanOf(take)) / take.reach) * 360) / Math.PI;
        },
        get distance() {
          return spanOf(take);
        },
        // Con la scheda sotto, la camera scende per lasciare la scena in alto: si inclina di quanto basta a guardarla dallo stesso punto.
        get elevation() {
          return take.elevation + Math.atan((raised * near * spanOf(take)) / take.reach);
        },
        get orbit() {
          return take.orbit;
        },
        roll: take.roll ?? 0,
        yaw: take.yaw ?? 0.1,
        pitch: take.pitch ?? 0.02,
      };
      return [name, shot];
    }),
  ) as Record<Place, Required<WorldShot>>;

  const forward = new THREE.Vector3();
  const centre = new THREE.Vector3();
  /**
   * La distanza di riposo, ricavata da dove sta la camera adesso: è il conto del motore, al contrario. Vale in ogni
   * inquadratura, così chi gira il telefono a metà lettura ritrova tutto in misura.
   */
  const measure = (camera: THREE.PerspectiveCamera, weightOf: WorldFrame['shot']): number => {
    let left = 1;
    let span = 0;
    let fov = 0;
    centre.set(0, 0, 0);
    for (const name of names) {
      const weight = weightOf(name);
      if (weight === 0) continue;
      const shot = shots[name];
      const [x, y, z] = shot.look;
      centre.x += x * weight;
      centre.y += y * weight;
      centre.z += z * weight;
      span += shot.distance * weight;
      fov += shot.fov * weight;
      left -= weight;
    }
    const away = camera.getWorldDirection(forward).dot(centre.sub(camera.position));
    return (away * Math.tan(((fov + left * REST_FOV) * Math.PI) / 360)) / (TAN_REST * (span + left));
  };
  const focus: [number, number, number] = [0, 0, 0];
  const shade: [number, number, number] = [0, 0, 0];
  const view = { focus: focus as Point, blur: 1, sharp: 1, shade: shade as Point, half: REST.shade, notice: 1 };
  const blend = (take: Take, weight: number, tilt: number, centre: Point): void => {
    const [x, y, z] = take.focus ?? pointOf(take);
    focus[0] += (x + tilt * z) * weight;
    focus[1] += y * weight;
    focus[2] += z * weight;
    const [sx, sy, sz] = centre;
    shade[0] += (sx + tilt * sz) * weight;
    shade[1] += sy * weight;
    shade[2] += sz * weight;
    view.blur += take.blur * weight;
    view.sharp += take.sharp * weight;
    view.half += take.shade * weight;
    view.notice += (take.notice ?? 0.93) * weight;
  };
  /** Di quanto ciò che sta a `z` e arriva a `top` spunta sopra alla linea che va dall'occhio alla quota `low`. */
  const over = (take: Take, weight: number, z: number, top: number): number => {
    const { low } = take;
    if (low === undefined || weight < 0.001) return 0;
    const far = pointOf(take)[2];
    if (z <= far) return 0;
    // Chi è già alle spalle della camera resta giù come se le stesse davanti: rialzandosi farebbe ombra di colpo. Lo stesso
    // vale per ciò che si guarda: tornando da dietro le quinte lo si attraversa, e il rapporto andrebbe all'infinito.
    const t = Math.max(0.3, stand.z - z) / Math.max(0.3, stand.z - far);
    return weight * Math.max(0, top - THREE.MathUtils.lerp(stand.y, low, t) + 0.2);
  };
  const edge = (z: number): number => wide * (near - z);
  return {
    shots,
    view,
    get lean() {
      return lean;
    },
    get rest() {
      return rest;
    },
    read({ dt, shot, aside, explode, cue, reducedMotion }, camera) {
      if (camera.aspect !== aspect) settling = SETTLE;
      aspect = camera.aspect;
      const isMeasuring = explode === 0 && (rest > 0.999 || settling > 0);
      if (isMeasuring) {
        // Prima di ogni altra cosa: la camera è stata messa con le inquadrature com'erano fin qui.
        near = measure(camera, shot);
        settling -= dt;
      }
      side = aside.x;
      raised = -aside.y;
      isTall = aspect < 1;
      if (isMeasuring) {
        wide = TAN_REST * aspect - side;
        fit = Math.max(Math.min(1, FAR / near), ROOM / (wide * near));
      }
      const goal = cue === 'bit' ? 1 : 0;
      down = reducedMotion ? goal : THREE.MathUtils.damp(down, goal, 4.5, dt);
      lookDown();
      followBit();
      stand.copy(camera.position);
      const kept = 1 - Math.min(1, Math.max(0, explode));
      focus.fill(0);
      shade.fill(0);
      view.blur = view.sharp = view.half = view.notice = 0;
      rest = 1;
      let straight = 0;
      for (const name of names) {
        const weight = shot(name) * kept;
        weights[name] = weight;
        if (weight === 0) continue;
        rest -= weight;
        if (name === 'fondali') straight = weight;
        blend(takes[name], weight, leanOf(name), pointOf(takes[name]));
      }
      blend(REST, rest, side, REST_SHADE);
      lean = side * (1 - straight);
    },
    clearing(z, top, isBeside = false) {
      let need = isBeside ? 0 : over(REST, rest, z, top);
      for (const name of names) need += over(takes[name], weights[name], z, top);
      return need;
    },
    nook(z, half) {
      const left = -edge(z);
      const byte = (-BYTE.half * (near - z)) / (near - BYTE.z);
      return left + half > byte - 0.1 ? null : Math.max(left + half, (left + byte) / 2);
    },
    edge,
    berth: (z) => ((CROWN * (near - z)) / near + edge(z)) / 2,
  };
}
