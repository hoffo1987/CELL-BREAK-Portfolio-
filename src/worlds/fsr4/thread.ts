import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { Spring } from '../../engine/physics';
import type { FreeArea } from '../../engine/rest';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { glide } from './kit';

/**
 * La linea di confronto: un filo teso su tutto lo schermo. A sinistra il fotogramma piccolo com'è entrato, a destra quello ricostruito.
 * Si afferra ovunque; la maniglia, tirata, si apre in una lente. Tutte le misure sono in pixel dell'immagine finale (`unit`).
 */

/** Quanto resta indietro il filo mentre lo si tira, e come trema quando lo si lascia. */
const STRING = { stiffness: 420, damping: 9 };
const HOME = { stiffness: 70, damping: 16 };
const OPEN = { stiffness: 260, damping: 26 };
/** Quanto si gonfia la maniglia sotto il puntatore: la lente si apre solo tirandola, o coprirebbe la scena a ogni passaggio. */
const NUDGE = 0.06;
/** Mezza larghezza della presa, in pixel CSS: sul filo e sulla maniglia, col mouse e col dito. */
const GRIP = { thread: { mouse: 11, finger: 24 }, knob: { mouse: 26, finger: 34 }, tab: { mouse: 28, finger: 46 } };
/** Ogni quanti quadretti si sente uno scatto, e non più spesso di così. */
const RATCHET = { cells: 5, rest: 0.05 };
/** Quanto resta lontano dal bordo destro dello schermo, in pixel CSS: più in là la maniglia non si riprenderebbe. */
const MARGIN = 11;
/** Lasciato a meno di così dal bordo sinistro, ci si accosta. */
const MAGNET = 44;
/** Lasciato in corsa prosegue, ma mai più di così: parte dello spazio libero. */
const COAST = { seconds: 0.16, most: 0.12 };
/**
 * Altezza della maniglia nello spazio libero, 0-1: a riposo, e dove torna se la si lascia più su o più giù. Oltre ci sono scritte e comandi.
 * `clear` = quanti pixel dell'immagine finale restano comunque sotto di lei: su uno schermo basso, in basso ci sono già le scritte della scena.
 */
const RISE = { home: 0.7, least: 0.16, most: 0.76, clear: 82 };
/** Quanto sono lunghe «disegnato» e «ricostruito», in pixel dell'immagine finale: dove non ci stanno intere non si scrivono. */
const WORDS = { left: 94, right: 112, gap: 6 };
/** La lente aperta, mezzo lato. */
const LENS = 88;
export const KNOB = 13;
/** Accostato non resta un filo, ma una linguetta attaccata al bordo: di lei si vede solo mezza, quindi è più grande. */
const TAB = 17;
/** Mezzo lato da cui la maniglia è già una lente. */
export const LENS_FROM = 25;
/** Col dito la lente, aprendosi, sale fin qui sopra: sotto la mano non si vedrebbe. Lasciata, torna giù. */
const LIFT = LENS + 34;

export class Thread {
  /** Dove sta il filo, e a che altezza la maniglia: pixel dello schermo, y verso il basso. */
  readonly x = uniform(0);
  readonly y = uniform(0);
  /** Quanto il filo, lontano dalla mano, resta indietro. */
  readonly lag = uniform(0);
  /** Mezzo lato di maniglia o lente. */
  readonly half = uniform(KNOB);
  /** 1 = si legge la parola di quel lato: sinistra e destra. */
  readonly words = uniform(new THREE.Vector2());
  isHeld = false;
  /** Lo spazio libero dalla scheda, in pixel: sinistra, alto, destra, basso. */
  private readonly free = new THREE.Vector4(0, 0, 1, 1);
  /** Larghezza e altezza dello schermo, in pixel. */
  private wide = 1;
  private tall = 1;
  /** Pixel del disegno per ogni pixel CSS. */
  private ratio = 1;
  private unit = 1;
  private readonly place = new Spring(HOME, 0.3);
  private readonly string = new Spring(STRING);
  private readonly opening = new Spring(OPEN);
  private readonly spot = new THREE.Vector3();
  /** Quanto la presa è lontana dal filo, in pixel: resta uguale per tutto il gesto. */
  private grab = 0;
  private rise = RISE.home;
  private home = 0.3;
  private isMoved = false;
  private isOver = false;
  private speed = 0;
  private lastX = 0;
  private notch = 0;
  private quiet = 0;
  private block = 4.5;
  private readonly isFinger = matchMedia('(pointer: coarse)').matches;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly isCalm: boolean,
    private readonly emit: (event: ArtifactEvent) => void,
  ) {}

  /** Dove si fermerà, 0-1 nello spazio libero: lo legge il cursore della scheda. */
  get goal(): number {
    return THREE.MathUtils.clamp(this.place.target, 0, 1);
  }

  /** Ce lo porta il cursore della scheda: a zero è tutto ricostruito, quindi si accosta. */
  setAt(value: number): void {
    this.isMoved = true;
    this.place.target = value > 0 ? value : this.parked;
  }

  layout(area: FreeArea, drawing: THREE.Vector2, ratio: number, unit: number, block: number): void {
    this.free.set(area.left * drawing.x, area.top * drawing.y, area.right * drawing.x, area.bottom * drawing.y);
    this.wide = drawing.x;
    this.tall = drawing.y;
    this.ratio = ratio;
    this.unit = unit;
    this.block = block;
  }

  /** Il posto accostato al bordo dello schermo, nelle misure dello spazio libero. */
  private get parked(): number {
    const { x: left, z: right } = this.free;
    return -left / (right - left);
  }

  /** Il filo è tutto sul bordo: se ne vede solo la linguetta. */
  private get isParked(): boolean {
    return this.x.value < this.unit;
  }

  /** Fin dove si tira: il bordo dello spazio libero, o dove la maniglia si vede ancora. */
  private get end(): number {
    const { x: left, z: right } = this.free;
    return Math.min(1, (this.wide - MARGIN * this.ratio - left) / (right - left));
  }

  /** A riposo sta almeno fin qui: su un telefono piccolo, più a sinistra non entrerebbe «disegnato», e il confronto direbbe solo metà. */
  private get least(): number {
    const { x: left, z: right } = this.free;
    return Math.min(0.45, ((KNOB + WORDS.gap + WORDS.left + 2) * this.unit - left) / (right - left));
  }

  /** Un'altra inquadratura: il filo torna dove serve a quella, qualunque cosa ne avesse fatto la mano. Vero se è cambiata. */
  rest(home: number): boolean {
    if (home === this.home) return false;
    this.home = home;
    if (!this.isHeld) {
      this.isMoved = false;
      // Se ne va da sotto al puntatore, che stando fermo non lo dice: la sua parola resterebbe accesa.
      this.isOver = false;
    }
    return true;
  }

  /** Il filo è lontano dal bordo: c'è qualcosa da confrontare. */
  private get isOut(): boolean {
    return this.isHeld || this.isOver || this.place.value > 0.06;
  }

  /** Il puntatore è sul filo? */
  hits(ray: THREE.Raycaster): boolean {
    const [px, py] = this.toScreen(ray);
    const { x: left, y: top, z: right, w: bottom } = this.free;
    const margin = 30 * this.ratio;
    if (px < Math.min(left, this.x.value) - margin || px > right + margin || py < top || py > bottom) return false;
    const dx = Math.abs(px - this.x.value) / this.ratio;
    const dy = Math.abs(py - this.y.value) / this.ratio;
    const by = this.isFinger ? 'finger' : 'mouse';
    if (this.isParked) return dx < GRIP.tab[by] && dy < GRIP.tab[by];
    const knob = Math.max(GRIP.knob[by], (this.half.value * this.unit) / this.ratio);
    return dx < GRIP.thread[by] || (dx < knob && dy < knob);
  }

  /** Un dito tocca o non c'è: contato come puntatore, dopo averlo tolto resterebbe «sopra» fino al tocco seguente. */
  over(isOver: boolean): void {
    this.isOver = isOver && !this.isFinger;
  }

  take(ray: THREE.Raycaster): void {
    const [px, py] = this.toScreen(ray);
    this.isHeld = true;
    this.isMoved = true;
    this.grab = this.x.value - px;
    this.reach(px, py);
    this.speed = 0;
    this.lastX = this.x.value;
    this.emit({ type: 'sfx', id: 'plate_slide', gain: 0.35, rate: 1.5 });
  }

  drag(ray: THREE.Raycaster): void {
    this.reach(...this.toScreen(ray));
  }

  drop(): void {
    if (!this.isHeld) return;
    this.isHeld = false;
    // Lasciato in corsa, il filo prosegue e si pizzica.
    const { x: left, z: right } = this.free;
    const speed = this.speed / (right - left);
    const on = THREE.MathUtils.clamp(speed * COAST.seconds, -COAST.most, COAST.most);
    const goal = this.place.value + on;
    this.place.target = left + goal * (right - left) < MAGNET * this.ratio ? this.parked : Math.min(goal, this.end);
    this.place.velocity = (on / COAST.seconds) * 0.7;
    this.string.target = 0;
    this.string.kick(-this.speed * 1.4);
    this.emit({ type: 'sfx', id: 'dial_click', gain: 0.4, rate: 0.8 });
  }

  step(dt: number, time: number): void {
    const { x: left, y: top, z: right, w: bottom } = this.free;
    const width = right - left;
    if (!this.isHeld) {
      if (!this.isMoved) this.place.target = this.home < 0 ? this.parked : Math.max(this.home, this.least);
      glide(this.place, dt, this.isCalm);
      const most = Math.min(RISE.most, 1 - (RISE.clear * this.unit) / (bottom - top));
      const level = THREE.MathUtils.clamp(this.isMoved ? this.rise : RISE.home, RISE.least, most);
      this.rise += (level - this.rise) * (this.isCalm ? 1 : Math.min(1, dt * 12));
    }
    // Si ferma sempre su un pixel intero dell'immagine: un filo a metà tra due pixel si vedrebbe sfocato.
    const x = Math.round((left + THREE.MathUtils.clamp(this.place.value, this.parked, this.end) * width) / this.unit) * this.unit;
    this.x.value = x;
    if (dt > 0) this.speed += ((x - this.lastX) / dt - this.speed) * Math.min(1, dt * 18);
    this.lastX = x;
    if (this.isHeld) this.string.target = THREE.MathUtils.clamp(this.speed * 0.045, -46 * this.unit, 46 * this.unit);
    if (this.isCalm) this.string.snap(0);
    this.lag.value = this.string.step(dt);

    this.opening.target = this.isHeld ? 1 : this.isOver ? NUDGE : 0;
    const open = glide(this.opening, dt, this.isCalm);
    // A scatti di quattro pixel, come tutto il resto.
    const small = this.isParked ? TAB : KNOB;
    this.half.value = Math.round((small + (LENS - small) * open) / 4) * 4 + 1;
    const lift = this.isFinger ? Math.round((LIFT * open) / 4) * 4 * this.unit : 0;
    // Maniglia o lente, sta sempre tutta nello spazio libero: sopra ci sono le scritte.
    const half = this.half.value * this.unit;
    this.y.value = Math.round(THREE.MathUtils.clamp(top + this.rise * (bottom - top) - lift, top + half, bottom - half));
    const side = this.half.value + WORDS.gap;
    this.words.value.set(this.isOut && x / this.unit > side + WORDS.left ? 1 : 0, this.isOut && (right - x) / this.unit > side + WORDS.right ? 1 : 0);

    const notch = Math.floor(x / (this.block * RATCHET.cells));
    if (notch !== this.notch) {
      if (this.isHeld && time > this.quiet) {
        this.quiet = time + RATCHET.rest;
        this.emit({ type: 'sfx', id: 'dial_click', gain: 0.16, rate: 1.5 + (this.place.value - 0.5) * 0.5 });
      }
      this.notch = notch;
    }
  }

  reset(): void {
    this.isHeld = false;
    this.isMoved = false;
    this.isOver = false;
    this.string.snap(0);
    this.opening.snap(0);
    this.place.snap(Math.max(0, this.home));
    this.rise = RISE.home;
  }

  private reach(px: number, py: number): void {
    const { x: left, y: top, z: right, w: bottom } = this.free;
    this.place.snap(THREE.MathUtils.clamp((px + this.grab - left) / (right - left), this.parked, this.end));
    this.rise = (py - top) / (bottom - top);
  }

  /** Dal raggio del puntatore ai pixel dello schermo. */
  private toScreen(ray: THREE.Raycaster): [number, number] {
    const { x, y } = ray.ray.at(5, this.spot).project(this.camera);
    return [(x * 0.5 + 0.5) * this.wide, (0.5 - y * 0.5) * this.tall];
  }
}
