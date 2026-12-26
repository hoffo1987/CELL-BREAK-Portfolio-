import type { ArtifactType } from '../types/project';
import { clamp } from './physics';
import silhouettes from './silhouettes.json';
import type { WorldView } from './worlds/types';

/**
 * La base a riposo: in che posa sta l'oggetto, dove si mette la camera e che posto gli resta sullo schermo.
 * Non sa niente di 3D: gli stessi conti li fanno il motore, l'immagine ferma e il titolo.
 */

export const REST_DISTANCE = 7.1;
/** Metà campo visivo a riposo: su questo sono tarate tutte le distanze. */
export const REST_TAN = Math.tan((19 * Math.PI) / 180);
/** Posa dell'oggetto nel cel shading di base. */
export const HUB_VIEW: Required<WorldView> = { elevation: 0, distance: 1, yaw: -0.3, pitch: 0.1, isGrounded: false, sway: 1 };
/** Metà larghezza e metà altezza che devono sempre stare nell'inquadratura. */
export const FRAME_HALF_W = 1.95;
export const FRAME_HALF_H = 1.95;

/** Aperto, l'oggetto si allarga: la camera arretra per tenerlo tutto nello schermo. In verticale sopra e sotto servono anche le schede. */
export const EXPLODED_ZOOM = { landscape: 0.17, portrait: 0.6 };
/** Metà ingombro dell'oggetto aperto, in unità mondo. */
const EXPLODED_HALF_W = 2.9;
const EXPLODED_HALF_H = 2.45;
/** In verticale, i rem occupati in alto dalla testata e in basso da menu, presentazione e bottoni. Seguono `.rail` e `.brief`. */
const PHONE_HUD = { top: 4.7, bottom: 16 };
/** In verticale l'oggetto copre il titolo al massimo da qui in giù, in frazione di schermo: sui tablet se lo mangerebbe tutto. Segue `.hero-title`. */
const PHONE_TITLE = 0.2;
/** Fino a quest'altezza in pixel un telefono è sdraiato: menu e pulsanti stanno su una riga sola, alta tanti rem. */
const LOW_HUD = { height: 520, bottom: 4.2 };
/** Aria tra l'oggetto e i testi accanto, in rem: comprende il suo bordo bianco e il suo dondolio. */
const ELBOW_ROOM = 1.5;
/** Se non basta spostarsi, la camera arretra al massimo di tanto. */
const STEP_BACK = 1.2;
/** In quante fasce si legge il profilo dell'oggetto, e quale altezza coprono: 1 = metà schermo. */
const FEET = { bands: 40, from: -1.3, to: 0.7 };

/** Quanto è grande un oggetto nella posa della base. Viene dal modello, con scripts/build-sketches.mjs. */
export interface Silhouette {
  center: number;
  /** Mezza larghezza: un pezzo più vicino alla camera ne occupa di più, e qui se ne tiene conto. */
  half: number;
  /** Quanto sporge a sinistra e a destra tutto ciò che sta sotto ogni fascia, dal basso in su, visto dalla distanza di riposo. */
  feet: readonly (readonly [left: number, right: number])[];
  /** Dove c'è lui e dove si vede attraverso: `MASK` righe di `MASK` caselle nel quadrato della sua immagine, quattro per cifra esadecimale. */
  mask: string;
}
export const MASK = 64;
export const silhouetteOf = (type: ArtifactType): Silhouette => (silhouettes as unknown as Record<ArtifactType, Silhouette>)[type];

/** La fascia di `Silhouette.feet` a cui appartiene un'altezza dello schermo. */
export const bandOf = (height: number): number => clamp(Math.floor(((height - FEET.from) / (FEET.to - FEET.from)) * FEET.bands), 0, FEET.bands - 1);

/** Il palco in pixel, e quanto vale un rem. */
export interface Screen {
  width: number;
  height: number;
  rem: number;
}

/** I due blocchi di testo ai lati dell'oggetto, nella base: `edge` è il bordo che guarda verso di lui, `top` dove cominciano. */
export interface HubGap {
  menu: { edge: number; top: number } | null;
  brief: { edge: number; top: number };
}

export interface Framing {
  x: number;
  y: number;
  distance: number;
}

/** La parte di schermo che il pannello di un mondo lascia all'oggetto, in frazioni 0-1 dall'angolo in alto a sinistra. */
export interface FreeArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** In verticale l'oggetto deve stare nella larghezza, in orizzontale nell'altezza. */
export const restDistance = (aspect: number): number => Math.max(REST_DISTANCE, FRAME_HALF_W / (REST_TAN * aspect));

/** Quanto arretrare e di quanto spostarsi perché l'oggetto stia tutto nello spazio che gli lascia un mondo. `open`: 1 = smontato. */
export function frameInArea({ width, height }: Screen, area: FreeArea, distance: number, open: number): Framing {
  const reach = (REST_TAN * width) / height;
  const freeW = clamp(area.right - area.left, 0.15, 1);
  const freeH = clamp(area.bottom - area.top, 0.15, 1);
  // Aperto l'oggetto è più largo e la camera arretra: contano entrambi per centrarlo nello spazio libero.
  const pull = 1 + open * (width < height ? EXPLODED_ZOOM.portrait : EXPLODED_ZOOM.landscape);
  const halfW = FRAME_HALF_W + (EXPLODED_HALF_W * 1.1 - FRAME_HALF_W) * open;
  const halfH = FRAME_HALF_H + (EXPLODED_HALF_H - FRAME_HALF_H) * open;
  const far = Math.max(REST_DISTANCE, halfW / (reach * freeW * pull), halfH / (REST_TAN * freeH * pull)) * distance;
  return {
    x: (1 - area.left - area.right) * far * pull * reach,
    y: (area.top + area.bottom - 1) * far * pull * REST_TAN,
    distance: far,
  };
}

/** Pixel che le schede occupano a sinistra e a destra, o sopra e sotto in verticale. Seguono le misure di `.callout`. */
function calloutMargin({ width, height, rem }: Screen): number {
  if (width < height) return (height > 720 ? 17.3 : 14) * rem;
  return Math.max(12.3 * rem, width * 0.2 + 1.4 * rem);
}

/** Un oggetto qualsiasi, dritto in mezzo: per quando conta solo quanto è grande il palco. */
const ANYONE: Silhouette = { center: 0, half: 0, feet: Array.from({ length: FEET.bands }, () => [0, 0] as const), mask: '' };

/** Lo stesso nella base, tra titolo, menu e presentazione. */
export function frameInHub(screen: Screen, object: Silhouette | null, gap: HubGap | null, open = 0): Framing {
  const silhouette = object ?? ANYONE;
  const { width, height, rem } = screen;
  const aspect = width / height;
  const isPhone = aspect < 0.95;
  const head = Math.max(PHONE_HUD.top * rem, PHONE_TITLE * height);
  const between = Math.max(0.3, 1 - (head + PHONE_HUD.bottom * rem) / height);
  const rest = restDistance(aspect);
  const base = isPhone ? Math.max(rest, silhouette.half / (REST_TAN * aspect), FRAME_HALF_H / (REST_TAN * between)) : rest;
  // Chiuso, l'oggetto sta un po' più in alto del centro, quanto basta per non finire sotto il menu; aperto scende e lascia sopra il posto alle schede.
  const clearing = (foot: number): number => FRAME_HALF_H / (base * REST_TAN) + (2 * foot * rem) / height - 1;
  const lift = isPhone ? Math.max(0.1, clearing(PHONE_HUD.bottom)) : height <= LOW_HUD.height ? Math.max(0, clearing(LOW_HUD.bottom)) : 0;
  const y = -base * REST_TAN * lift * (1 - open);
  // Aperto, l'oggetto deve stare in mezzo alle schede: dove lo spazio è poco la camera arretra ancora.
  const isUpright = aspect < 1;
  const free = 1 - (2 * calloutMargin(screen)) / (isUpright ? height : width);
  const need = isUpright ? EXPLODED_HALF_H / (1 + EXPLODED_ZOOM.portrait) : EXPLODED_HALF_W / aspect / (1 + EXPLODED_ZOOM.landscape);
  const fit = Math.max(1, need / (REST_TAN * base * Math.max(0.25, free)));
  if (isPhone) return { x: silhouette.center * (1 - open), y, distance: base * (1 + (fit - 1) * open) };
  const { x, stepBack } = elbow(screen, silhouette, gap, base);
  return { x: x * (1 - open), y, distance: base * (stepBack + (fit - stepBack) * open) };
}

/** Sugli schermi larghi i testi stanno ai lati: se la base dell'oggetto ci finirebbe sotto, la camera si sposta quanto basta. */
function elbow({ width, height, rem }: Screen, { feet }: Silhouette, gap: HubGap | null, base: number): { x: number; stepBack: number } {
  if (!gap) return { x: 0, stepBack: 1 };
  const reach = (REST_TAN * width) / height;
  const below = (top: number): Silhouette['feet'][number] => feet[bandOf(1 - (2 * top) / height)]!;
  const near = REST_DISTANCE / base;
  const side = (px: number): number => ((2 * px) / width - 1) * reach;
  const [from, to] = [gap.menu ? side(gap.menu.edge + ELBOW_ROOM * rem) : -reach, side(gap.brief.edge - ELBOW_ROOM * rem)];
  const [left, right] = [gap.menu ? below(gap.menu.top)[0] * near : 0, below(gap.brief.top)[1] * near];
  const stepBack = clamp((right - left) / Math.max(to - from, 0.01), 1, STEP_BACK);
  const over = right / stepBack - to;
  const under = from - left / stepBack;
  // Se non ci sta comunque, si divide il fastidio a metà.
  const shift = over > 0 && under > 0 ? (over - under) / 2 : over > 0 ? over : under > 0 ? -under : 0;
  return { x: shift * base * stepBack, stepBack };
}

/** Il quadrato in cui cade l'immagine dell'oggetto (public/posters): angolo in alto a sinistra e lato, in pixel del palco. */
export interface Square {
  left: number;
  top: number;
  side: number;
}
export function squareOf({ width, height }: Screen, { x, y, distance }: Framing): Square {
  const unit = height / (2 * distance * REST_TAN);
  const side = 2 * REST_DISTANCE * REST_TAN * unit;
  return { left: width / 2 - x * unit - side / 2, top: height / 2 + y * unit - side / 2, side };
}
