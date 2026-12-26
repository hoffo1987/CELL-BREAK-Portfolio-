import type { WorldShot } from '../../engine/worlds/types';
import { FORM, type Form, PAGE_Y, PAPER, SUN_SIDE } from './forme';
import { TABLE } from './legatura';
import { K, WALL_Z } from './luce';
import { HALL_FLOOR } from './podio';
import { PLACE_NAMES, type PlaceName } from './posta';
import { NO_FLOOR } from './sfondo';

/**
 * I posti della visita: a ogni sezione della scheda la sua forma, la sua inquadratura e il suo pezzo di stanza.
 * Misure in unità mondo, con il marchio nell'origine. Tra un posto e l'altro ogni numero scorre.
 */

/** La stanza attorno. Tutto ciò che cambia da un posto all'altro oltre alla forma della carta e alla camera. */
export interface Room {
  /** Il fondale: parete, pavimento e curva tra i due. */
  back: number;
  floor: number;
  bend: number;
  /** Il chiarore: dov'è, quanto è largo, quanto è forte. */
  haloX: number;
  haloY: number;
  haloZ: number;
  spread: number;
  glow: number;
  /** Dove cade la finestra, quanto è forte, quanto è chiara la stanza. */
  aimX: number;
  aimY: number;
  aimZ: number;
  beam: number;
  light: number;
  /** Il punto a fuoco, quanto sfoca il resto, quanta foschia c'è in fondo. */
  sharpX: number;
  sharpY: number;
  sharpZ: number;
  aperture: number;
  haze: number;
  /** Il marchio: spostamento, grandezza, e quanto i suoi cerchi stanno distesi sul piano della piastra. */
  markX: number;
  markY: number;
  markZ: number;
  markSize: number;
  flat: number;
}

export const REST_ROOM: Room = {
  back: WALL_Z, floor: NO_FLOOR, bend: 1.5,
  haloX: -1.2, haloY: 0.1, haloZ: WALL_Z + 0.1, spread: 1, glow: 1,
  aimX: 0, aimY: 0, aimZ: 0, beam: 1, light: 1,
  sharpX: 0, sharpY: 0, sharpZ: 0, aperture: 1, haze: 0,
  markX: 0, markY: 0, markZ: 0, markSize: 1, flat: 0,
};
export const ROOM_FIELDS = Object.keys(REST_ROOM) as (keyof Room)[];

interface Place {
  form: Form;
  room: Room;
  shot: Required<WorldShot>;
}
/** La posa di riposo: la stessa di `view` in `scene.ts`. */
export const REST_SHOT: Required<WorldShot> = { look: [0, 0, 0], distance: 1, elevation: 0.05, orbit: 0, yaw: 0.24, pitch: 0.02, roll: 0, fov: 38 };

const place = (form: Form, shot: WorldShot, room: Partial<Room> = {}): Place => ({ form, shot: { ...REST_SHOT, ...shot }, room: { ...REST_ROOM, ...room } });

/** Il piano del foglio, e il suo centro. */
const SHEET = PAGE_Y * K;
const SHEET_Z = PAPER.z * K;

type Places = Readonly<Record<PlaceName, Place>>;
type Changes = Partial<Record<PlaceName, readonly [shot: WorldShot, room?: Partial<Room>]>>;
function withChanges(changes: Changes): Places {
  const entries = PLACE_NAMES.map((name) => {
    const { form, shot, room } = PLACES[name];
    const [shotChange, roomChange] = changes[name] ?? [];
    return [name, { form, shot: { ...shot, ...shotChange }, room: { ...room, ...roomChange } }];
  });
  return Object.fromEntries(entries) as Places;
}

const PLACES: Places = {
  // Una pianura di righe fino all'orizzonte, con il marchio al posto del sole.
  righe: place(
    FORM.righe,
    { look: [0, -1, 0], distance: 1, elevation: -0.015, orbit: -0.12, fov: 58, yaw: 0.1, pitch: -0.04 },
    {
      back: -52, floor: -2.75, bend: 14, haloX: -8, haloY: -2, haloZ: -51, spread: 13, glow: 2.3, aimX: 0.4, aimY: -2, aimZ: 1.6, beam: 2, light: 0.52,
      haze: 0.012, aperture: 0.5, sharpY: -0.4, sharpZ: -1, markX: -0.2, markY: -0.42, markZ: -2.6,
    },
  ),
  // Dietro la carta, con la finestra davanti: le parole si leggono solo da qui. Il marchio guarda il sole, così la sua ombra è proprio la sua sagoma.
  filigrana: place(
    FORM.controluce,
    { look: [1.2, -0.55, -1.95], distance: 0.95, elevation: -0.05, orbit: SUN_SIDE + Math.PI, fov: 42, yaw: SUN_SIDE, pitch: 0 },
    {
      back: -14, floor: -5, bend: 2, haloX: 0.3, haloY: -0.2, haloZ: -0.2, glow: 0.45, light: 0.27, beam: 4.3, aimX: 1.2, aimY: -0.5, aimZ: -1.9,
      sharpX: 1.2, sharpY: -0.55, sharpZ: -1.95, aperture: 0.7, markX: -0.03, markY: 0.43, flat: 1,
    },
  ),
  // Le quattro onde di taglio, che passano sotto al marchio e vengono incontro.
  onde: place(
    FORM.onde,
    { look: [0.35, -1.06, 0], distance: 1.34, elevation: 0.16, orbit: 0.72, fov: 38 },
    { floor: -7, haloX: 0, haloY: 0.4, spread: 1.4, aimY: -1.8, sharpX: 0.6, sharpY: -2, sharpZ: 0.3, aperture: 0.8 },
  ),
  // Il foglio sul tavolo, visto da chi ci scrive. Il marchio fa da fermacarte.
  foglio: place(
    FORM.quadretti,
    { look: [-0.22, SHEET, SHEET_Z - 0.66], distance: 1.14, elevation: 0.96, orbit: 0.2, fov: 34, yaw: 0.35, pitch: -1.42 },
    {
      back: -9, floor: SHEET - 0.09, bend: 3, haloX: 0, haloY: 0, haloZ: -8, glow: 0.3, aimX: -0.1, aimY: SHEET, aimZ: SHEET_Z + 0.4, beam: 1.9, light: 0.66,
      sharpY: SHEET, sharpZ: SHEET_Z, aperture: 0.8, markX: 0.82, markY: SHEET + 0.17, markZ: SHEET_Z - 3.5, markSize: 0.4, flat: 1,
    },
  ),
  podio: place(
    FORM.coccarde,
    { look: [0.03, -0.52, 0], distance: 1.27, elevation: 0.05, orbit: 0.07, fov: 27, yaw: 0.06, pitch: 0 },
    {
      back: -3.1, floor: HALL_FLOOR, bend: 0.12, haloX: 0.2, haloY: 1, haloZ: -3, spread: 1.2, glow: 0.6, aimX: 0.3, aimY: 0.35, aimZ: -3, beam: 2, light: 0.56,
      sharpY: -0.6, sharpZ: -0.3, aperture: 0.6, markX: 0, markY: 0.2, markZ: -0.35, markSize: 0.43, flat: 0.95,
    },
  ),
  consegna: place(
    FORM.rullo,
    { distance: 0.86, elevation: 0, orbit: 0.08, fov: 70, roll: 0.14 },
    { back: -9, aperture: 0.7, haloZ: -8.9, spread: 1.5, glow: 1.4, light: 0.62, beam: 1.7, markZ: -1.3, markSize: 0.72, sharpZ: -1.2 },
  ),
  accensione: place(
    FORM.vortice,
    { look: [0.5, -0.3, 0.3], distance: 0.4, elevation: -0.1, orbit: 0.42, fov: 30, roll: 0.05 },
    // I cerchi si distendono: il nodo da premere resta scoperto.
    { sharpX: 0.46, sharpY: -0.35, sharpZ: 0.4, aperture: 1.3, flat: 0.9 },
  ),
  // Di tre quarti, coi pezzi appena staccati uno dall'altro e i cerchi distesi: davanti alla C non passa niente.
  pezzi: place(FORM.vortice, { distance: 0.94, elevation: 0.2, orbit: -0.62, fov: 32 }, { flat: 0.86 }),
  // Il libro aperto dall'alto, con il marchio in testa al tavolo.
  libro: place(
    FORM.libro,
    { look: [0.06, -1.08, 0], distance: 1.84, elevation: 0.64, orbit: -0.26, fov: 34, yaw: 0.05, pitch: -0.5 },
    {
      back: -7, floor: TABLE, bend: 2, haloZ: -6.9, glow: 0.35, aimY: -1.6, aimZ: 0.8, light: 0.56, beam: 1.9, sharpY: -1.5, sharpZ: 0.6, aperture: 0.8,
      markX: 0.12, markY: 1.42, markZ: -1.1, markSize: 0.44, flat: 0.6,
    },
  ),
  // Il retro del marchio: le piste, il fascio che ci entra come un cavo piatto, e la finestra da cui viene la luce.
  retro: place(
    FORM.piattina,
    { look: [0.02, -0.36, 0.14], distance: 1.12, elevation: 0.05, orbit: 2.5, fov: 60 },
    { back: -9, floor: -40, haloX: -2, haloY: 2, haloZ: 8, glow: 0.5, beam: 1.6, aperture: 0.8, flat: 0.9 },
  ),
};

/**
 * Lo stesso giro in verticale. Lì la scena sta in alto, e il motore per alzarla abbassa la camera e la allontana: nelle stanze finirebbe
 * sotto al pavimento o dietro alla parete. Così invece si avvicina, e a scendere è lo sguardo.
 */
const TALL_PLACES = withChanges({
  righe: [{ look: [0, -0.8, 0], distance: 0.66, elevation: 0.29, orbit: -0.06 }, { markX: -0.1, markY: -0.3, markSize: 0.7 }],
  filigrana: [{ distance: 0.58, elevation: 0.1 }],
  foglio: [{}, { markX: -0.42, markZ: SHEET_Z - 3.5 }],
  podio: [{ look: [0, -0.5, 0], distance: 1.06, elevation: 0.225, fov: 34 }],
  consegna: [{ distance: 0.44, elevation: 0.386 }],
  libro: [{ look: [0, -0.75, 0], distance: 1.2, orbit: 0.2, fov: 44 }, { markX: 0, markY: 1, markSize: 0.44 }],
  // Da dietro in pieno: di sbieco il cavo si vedrebbe di taglio.
  retro: [{ look: [-0.7, -0.5, -0.6], distance: 0.6, elevation: 0.37, orbit: 3.35 }],
});
/** Col telefono sdraiato la camera è lontana una volta e mezza: dove si sta dentro alla carta uscirebbe dalla stanza. */
const LOW_PLACES = withChanges({
  righe: [{ distance: 0.66 }],
  filigrana: [{ distance: 0.62 }],
  // Da più lontano si vedrebbero i capi delle strisce e la parete della finestra.
  onde: [{ look: [0.15, -0.94, 0], distance: 0.92, orbit: 0.52 }, { markY: -0.14, markSize: 0.66 }],
  foglio: [{ look: [-0.22, SHEET, SHEET_Z - 1.05] }],
  retro: [{ distance: 0.68 }],
});

/** Il giro adatto a uno schermo: la sua larghezza divisa per l'altezza, e se è un telefono sdraiato. */
export function placesFor(aspect: number, isLying: boolean): Places {
  // La stessa soglia di `panel.css`: da qui in giù la scheda sta sotto alla scena.
  if (aspect <= 1) return TALL_PLACES;
  if (isLying) return LOW_PLACES;
  // Più lo schermo è largo, più le onde si guardano di fronte e la carta in controluce da vicino: se no si vede dove cominciano.
  const more = Math.min(0.64, Math.max(0, aspect - 1.78));
  const { onde, filigrana } = PLACES;
  return more > 0 ? withChanges({ onde: [{ orbit: onde.shot.orbit - more * 0.47 }], filigrana: [{ distance: filigrana.shot.distance - more * 0.3 }] }) : PLACES;
}
