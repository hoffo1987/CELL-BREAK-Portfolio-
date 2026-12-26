import * as THREE from 'three/webgpu';
import { CYCLE } from '../../engine/artifacts/createCircuito';
import { Spring } from '../../engine/physics';
import type { WorldContext, WorldHand, WorldTarget } from '../../engine/worlds/types';
import { FLASH_SPEED, Strings } from './corde';
import type { Sheet } from './foglio';
import { isWire, PER_WAVE } from './forme';
import { K } from './luce';
import type { Delivery, Ignition } from './momenti';
import type { PlaceName } from './posta';
import type { Strips } from './strisce';

/**
 * Le mani, posto per posto. Dovunque ci sia carta la si pizzica e la si pettina; in certi posti c'è di meglio da fare:
 * disegnare sul foglio, far girare le coccarde, voltare le pagine, rispedire la consegna, accendere.
 */

const HINTS = {
  accendi: 'Accendi',
  disegna: 'Disegna',
  gira: 'Gira la coccarda',
  sfoglia: 'Sfoglia',
  rispedisci: 'Rispedisci',
  scintilla: 'Manda una scintilla',
  filo: 'Scarica il filo',
  carta: 'Pizzica la carta',
} as const;
type Gesture = keyof typeof HINTS;

/** Le note della cascata: strisce vicine, note diverse. */
const SCALE = [0.7, 0.79, 0.88, 1.05, 1.18, 1.4, 1.58] as const;
const AXES = ['x', 'y', 'z'] as const;
/** Quanto è più forte una scintilla del riflesso di una striscia pizzicata. */
const SPARK = 5;
/** Pagine voltate spostando la mano di un'altezza di schermo. */
const PAGES = 22;
/** Un nome già letto resta qualche istante anche tra una striscia e l'altra: se no lampeggia. */
const LINGER = 0.35;
/** Il libro aperto, in unità del sito. */
const BOOK = new THREE.Box3(new THREE.Vector3(-6.9, -5.3, -3.6), new THREE.Vector3(6.9, 1.4, 5.4));
BOOK.min.multiplyScalar(K);
BOOK.max.multiplyScalar(K);

/** Una cosa che si gira con la mano e, lasciata, va avanti da sola finché l'attrito non la ferma. */
class Wheel {
  turn = 0;
  isHeld = false;
  private speed = 0;
  private moved = 0;
  private last = 0;

  constructor(
    private readonly friction: number,
    /** Ogni quanto si sente una tacca. */
    private readonly notch: number,
    private readonly onNotch: (speed: number) => void,
  ) {}

  push(by: number): void {
    this.turn += by;
    this.moved += by;
  }

  /** Una spinta data da altri, in radianti al secondo. */
  spin(speed: number): void {
    this.speed = speed;
  }

  reset(): void {
    this.turn = this.speed = this.moved = this.last = 0;
    this.isHeld = false;
  }

  update(dt: number, isCalm: boolean): void {
    if (this.isHeld) {
      if (dt > 0) this.speed += (this.moved / dt - this.speed) * Math.min(1, dt * 16);
      this.moved = 0;
    } else {
      if (isCalm) this.speed = 0;
      this.turn += this.speed * dt;
      this.speed *= Math.exp(-this.friction * dt);
    }
    const at = Math.floor(this.turn / this.notch);
    if (at === this.last) return;
    this.last = at;
    this.onNotch(Math.abs(this.speed));
  }
}

interface HandsSetup {
  camera: THREE.PerspectiveCamera;
  isCalm: boolean;
  strips: Strips;
  sheet: Sheet;
  delivery: Delivery;
  ignition: Ignition;
  share: Readonly<Record<PlaceName, number>>;
  emit: WorldContext['emit'];
  /** Una scarica è arrivata al marchio: l'impulso riparte dalla C. */
  onDischarge(): void;
  /** Una scintilla è partita sull'onda `wave`. */
  onSpark(wave: number): void;
}

export function createHands({ camera, isCalm, strips, sheet, delivery, ignition, share, emit, onDischarge, onSpark }: HandsSetup) {
  // Il dito copre ciò che tocca: gli serve più margine del puntatore.
  const margin = matchMedia('(pointer: coarse)').matches ? 34 : 18;
  const known = new Set<Gesture>();
  let gesture: Gesture | null = null;
  let shown: WorldTarget | null = null;
  let sinceShown = 9;
  /** La striscia sotto al puntatore, o −1. */
  let under = -1;

  // ---- i suoni: le corde battute di fila suonano una dopo l'altra, mai tutte insieme
  const queue: number[] = [];
  let sinceNote = 9;
  let sinceNotch = 9;
  const strings = new Strings(strips, camera, isCalm, (i, force) => {
    if (gesture === 'carta' && queue.length < 6 && force > 0.12) queue.push(i);
  });
  const play = (): void => {
    if (queue.length === 0 || sinceNote < 0.075) return;
    const i = queue.shift()!;
    sinceNote = 0;
    emit({ type: 'sfx', id: 'wire_spark', gain: isWire(i) ? 0.34 : 0.2, rate: SCALE[i % SCALE.length]! });
  };
  /** Tacche di una cosa che gira: al massimo una dozzina al secondo, più forti se va svelta. */
  const tick = (id: 'crown_tick' | 'paper_slide', gain: number, rate: number) => (speed: number) => {
    if (sinceNotch < 0.085 || speed < 0.05) return;
    sinceNotch = 0;
    emit({ type: 'sfx', id, gain: gain * Math.min(1, 0.35 + speed * 0.1), rate });
  };

  // ---- le cose che girano
  const medals = [0.9, 1.05, 1.2].map((rate) => new Wheel(0.62, Math.PI / 9, tick('crown_tick', 0.34, rate)));
  const pages = new Wheel(1.9, 2, tick('paper_slide', 0.5, 1.3));
  /** Il marchio tira con le strisce che gli stanno attaccate. */
  const lean = AXES.map(() => new Spring({ stiffness: 130, damping: 7 }));
  /** Secondi perché la scarica arrivi al marchio, e secondi di corrente che gli restano. */
  let fuse = -1;
  let charge = 0;
  let wheel: Wheel | null = null;
  let angle = 0;

  const isIn = (place: PlaceName): boolean => share[place] > 0.5;
  /** Il buio comincia prima di arrivare al tasto: fino ad allora la mano fa ciò che si fa nel posto di prima. */
  const canIgnite = (): boolean => isIn('accensione') && ignition.phase === 'buio';
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1));
  const hit = new THREE.Vector3();
  /** La coccarda sotto alla mano, o −1. In `hit` resta il punto, a partire dal suo centro. */
  const medalAt = (ray: THREE.Raycaster): number => {
    for (let k = 0; k < medals.length; k++) if (onMedal(ray, k) < strips.uniforms.medals[k]!.value.w * K) return k;
    return -1;
  };
  const onMedal = (ray: THREE.Raycaster, k: number): number => {
    const { x, y, z } = strips.uniforms.medals[k]!.value;
    plane.constant = -z * K;
    if (!ray.ray.intersectPlane(plane, hit)) return Infinity;
    hit.x -= x * K;
    hit.y -= y * K;
    return Math.hypot(hit.x, hit.y);
  };

  /** Che cosa farebbe la mano qui. Intanto le strisce sotto al puntatore si scostano. */
  const aim = (ray: THREE.Raycaster): Gesture | null => {
    if (isIn('foglio')) {
      const at = sheet.under(ray);
      sheet.point(at);
      return at ? 'disegna' : null;
    }
    if (isIn('podio')) return medalAt(ray) >= 0 ? 'gira' : null;
    if (isIn('libro')) return ray.ray.intersectsBox(BOOK) ? 'sfoglia' : null;
    if (canIgnite()) return 'accendi';
    under = strings.over(ray, margin);
    if (isIn('consegna') && delivery.isOut) return 'rispedisci';
    if (under < 0) return null;
    if (isIn('onde')) return 'scintilla';
    return isWire(under) && !isIn('retro') ? 'filo' : 'carta';
  };

  const resend = (): void => {
    if (!isIn('consegna') || !delivery.isOut) return;
    delivery.again();
    known.add('rispedisci');
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.8, rate: 0.85 });
  };
  /** Una scintilla corre lungo l'onda `wave`, da parte a parte, partendo da `s`. */
  const spark = (wave: number, s = 0): void => {
    for (let j = 0; j < PER_WAVE; j++) strings.flash(wave * PER_WAVE + j, s, SPARK);
    onSpark(wave);
    emit({ type: 'sfx', id: 'wire_spark', gain: 0.5, rate: SCALE[wave * 2]! });
  };
  /** Le coccarde partono tutte e tre, ognuna per conto suo. */
  const whirl = (): void => {
    for (let k = 0; k < medals.length; k++) medals[k]!.spin((k === 1 ? -1 : 1) * (5.5 - k));
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.6, rate: 0.7 });
  };

  /** Un tocco sulla striscia `i`: di solito vibra e basta. */
  const touch = (i: number): void => {
    if (i < 0) return;
    if (isIn('consegna') && delivery.isOut) {
      resend();
      return;
    }
    if (isIn('onde')) {
      spark(Math.floor(i / PER_WAVE), strips.pulls[i]!.w);
      known.add('scintilla');
      return;
    }
    if (isWire(i) && !isIn('retro')) {
      // La scarica corre lungo il filo fino al marchio, che sta alla radice.
      strings.flash(i, strips.pulls[i]!.w, SPARK / 2);
      fuse = strips.pulls[i]!.w / FLASH_SPEED;
      known.add('filo');
    }
    emit({ type: 'sfx', id: 'wire_spark', gain: isWire(i) ? 0.75 : 0.3, rate: isWire(i) ? 1.2 : SCALE[i % SCALE.length]! });
  };

  const hand: WorldHand = {
    over(ray) {
      const next = aim(ray);
      if (next) {
        shown = { id: next, label: known.has(next) ? '' : HINTS[next], kind: next === 'gira' || next === 'sfoglia' ? 'hold' : 'press' };
        sinceShown = 0;
      } else if (sinceShown > LINGER) shown = null;
      return shown;
    },
    down(ray) {
      if (isIn('foglio')) {
        const at = sheet.under(ray);
        if (!at) return false;
        sheet.press(at);
        gesture = 'disegna';
      } else if (isIn('podio')) {
        const k = medalAt(ray);
        if (k < 0) return false;
        wheel = medals[k]!;
        angle = Math.atan2(hit.y, hit.x);
        gesture = 'gira';
      } else if (isIn('libro')) {
        if (!ray.ray.intersectsBox(BOOK)) return false;
        wheel = pages;
        gesture = 'sfoglia';
      } else if (canIgnite()) gesture = 'accendi';
      else {
        if (!strings.grab(ray, margin)) return false;
        gesture = 'carta';
      }
      if (wheel) wheel.isHeld = true;
      return true;
    },
    move(ray, dx) {
      if (gesture === 'carta') strings.pull(ray);
      else if (gesture === 'sfoglia') pages.push(-dx * PAGES);
      else if (gesture === 'gira') {
        if (onMedal(ray, medals.indexOf(wheel!)) === Infinity) return;
        const now = Math.atan2(hit.y, hit.x);
        wheel!.push(Math.atan2(Math.sin(now - angle), Math.cos(now - angle)));
        angle = now;
      } else if (gesture === 'disegna') {
        const at = sheet.under(ray);
        if (at) sheet.draw(at);
        else sheet.lift();
      }
    },
    up(_ray, isTap) {
      if (gesture === 'carta') {
        if (isTap) touch(strings.tap());
        else strings.release();
      } else if (gesture === 'disegna') sheet.lift();
      else if (gesture === 'accendi' && isTap) ignition.press();
      if (gesture) known.add(gesture);
      if (wheel) wheel.isHeld = false;
      gesture = wheel = null;
    },
  };

  return {
    hand,
    resend,
    spark,
    whirl,
    /** Quanto le mani hanno girato le tre coccarde, in radianti, e quante pagine hanno voltato. */
    medals,
    pages,
    /** Lo strappo che il marchio sente, in unità mondo. */
    lean,
    /** L'onda che la mano sta toccando, o −1. */
    get wave(): number {
      return isIn('onde') && under >= 0 && sinceShown < 1.6 ? Math.floor(under / PER_WAVE) : -1;
    },
    /** Nel marchio passa ancora la corrente di una scarica. */
    get isCharged(): boolean {
      return charge > 0;
    },
    onTap(): void {
      resend();
      ignition.press();
    },
    reset(): void {
      strings.reset();
      for (const thing of [...medals, pages]) thing.reset();
      for (const spring of lean) spring.snap(0);
      queue.length = 0;
      fuse = under = -1;
      charge = 0;
      gesture = wheel = shown = null;
    },
    update(dt: number): void {
      sinceShown += dt;
      sinceNote += dt;
      sinceNotch += dt;
      strings.update(dt);
      play();
      for (const medal of medals) medal.update(dt, isCalm);
      pages.update(dt, isCalm);
      const { tug } = strings;
      for (let k = 0; k < AXES.length; k++) {
        lean[k]!.target = tug ? tug[AXES[k]!] * 0.05 : 0;
        if (isCalm) lean[k]!.snap(lean[k]!.target);
        lean[k]!.step(dt);
      }
      if (fuse >= 0) {
        fuse -= dt;
        if (fuse < 0) {
          charge = CYCLE;
          onDischarge();
        }
      }
      charge = Math.max(0, charge - dt);
    },
  };
}
