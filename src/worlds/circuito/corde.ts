import * as THREE from 'three/webgpu';
import { withNumbers } from './calcolo';
import { CHANCES, isWire, SHAPES, type Stage, type Strand, type StripCalc, STRIPS, VEIL } from './forme';
import { K } from './luce';
import type { Strips } from './strisce';
import { legOf, LIFT } from './viaggio';

/**
 * Le strisce come corde. La mano rifà coi numeri la formula con cui la scheda video le disegna, quindi tocca proprio quelle che si vedono.
 * Passandoci sopra le scosta come un plettro; premendo ne prende una, e le vicine vengono dietro. Lasciata, ognuna vibra con la sua frequenza.
 * Le misure sono in unità del sito, salvo dove è scritto.
 */

/** Punti con cui la mano conosce una striscia. */
const POINTS = 22;
/** Quanto si lascia portare una striscia prima di scivolare via: sfiorata, battuta al volo, tenuta tra le dita. */
const SLIP = { brush: 0.85, strum: 1.5, hold: 4.2 } as const;
/** Oltre questa misura la carta resiste. */
const STRETCH = 4.2;
/** Quanto brilla una striscia nel punto in cui la mano la tocca: da lì, lasciata, parte il riflesso. */
const SHINE = 0.75;
/** Mezza altezza dello schermo sul piano del marchio, a riposo e in orizzontale. */
const HALF_SCREEN = 5;
/** Il riflesso corre così svelto: lunghezze di striscia al secondo. */
export const FLASH_SPEED = 1.25;
/** Dopo tanti secondi senza che il puntatore si muova, ciò che era scostato torna a posto. */
const IDLE = 0.7;
const [STILL, CARRIED, LOOSE] = [0, 1, 2] as const;
const AXES = ['x', 'y', 'z'] as const;
/** Ciò che le forme leggono dalla scena: numeri soli, e terne. */
const SCALARS = ['time', 'flow', 'wide', 'core', 'age', 'roll', 'leaf'] as const;
const TRIPLES = ['plug', 'side', 'back'] as const;

const calc: StripCalc<number> = { ...withNumbers, chance: (i, channel) => CHANCES[i]![channel], veil: (i, channel) => VEIL[i]![channel] };
const { clamp } = THREE.MathUtils;

export class Strings {
  /** La striscia tra le dita, o −1. */
  held = -1;

  private readonly stage = {
    time: 0, flow: 0, eyeX: 0, eyeY: 0, eyeZ: 1, wide: 9, core: 4, age: 9, roll: 0, leaf: 0,
    bore: [0, 0, 0, 0],
    loud: [0, 0, 0, 0],
    bare: [0, 0],
    medals: [0, 1, 2].map(() => ({ x: 0, y: 0, z: 0, r: 1, turn: 0 })),
    plug: [0, 0, 0], side: [1, 0, 0], back: [0, 0, -1],
  } satisfies Stage<number>;
  private readonly from = {} as Strand<number>;
  private readonly to = {} as Strand<number>;

  /** Ogni punto come lo vede la camera: tangenti verso destra e verso l'alto, profondità e mezza larghezza in unità mondo. */
  private readonly sight = new Float32Array(STRIPS * POINTS * 4);
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  /** Il punto trovato su una striscia: lungo, posto e verso nelle tangenti, profondità, distanza dal puntatore. */
  private readonly spot = { s: 0, x: 0, y: 0, tx: 0, ty: 0, deep: 1, off: 0 };

  private readonly state = new Uint8Array(STRIPS);
  /** Da che parte della striscia stava il puntatore quando l'ha presa. */
  private readonly side = new Int8Array(STRIPS);
  /** Quanto segue quella tenuta, 0-1. */
  private readonly share = new Float32Array(STRIPS);
  private readonly speed = Array.from({ length: STRIPS }, () => new THREE.Vector3());
  private readonly goal = Array.from({ length: STRIPS }, () => new THREE.Vector3());

  /** Il puntatore nelle tangenti: adesso, l'ultima volta, e dove ha preso la striscia. */
  private x = 0;
  private y = 0;
  private lastX = 0;
  private lastY = 0;
  private grabX = 0;
  private grabY = 0;
  private next = 0;
  private quiet = 9;

  constructor(
    private readonly strips: Strips,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly isCalm: boolean,
    /** Una striscia è scappata alla mano: quale, e quanto era tirata, 0-1. */
    private readonly onPluck: (i: number, force: number) => void,
  ) {}

  /** Tutto a posto, ferme. */
  reset(): void {
    this.held = -1;
    this.quiet = 9;
    this.share.fill(0);
    for (let i = 0; i < STRIPS; i++) this.calm(i);
  }

  /** Lo spostamento della striscia tenuta: tirandola forte si porta dietro anche il marchio. */
  get tug(): THREE.Vector4 | null {
    return this.held < 0 ? null : this.strips.pulls[this.held]!;
  }

  // ---------------------------------------------------------------- dove passano

  private measure(i: number): void {
    const { uniforms, strings } = this.strips;
    const { stage, from, to, p, eye, right, up, ahead, sight } = this;
    for (let j = 0; j < POINTS; j++) {
      const s = j / (POINTS - 1);
      const k = legOf(calc, uniforms.morph.value, strings[i]!.z, s);
      const only = k < 0.001 ? uniforms.from.value : k > 0.999 ? uniforms.to.value : -1;
      SHAPES[only < 0 ? uniforms.from.value : only]!(calc, stage, i, s, from);
      let hw = from.hw as number;
      p.set(from.x as number, from.y as number, from.z as number);
      if (only < 0) {
        SHAPES[uniforms.to.value]!(calc, stage, i, s, to);
        hw += ((to.hw as number) - hw) * k;
        p.x += ((to.x as number) - p.x) * k;
        p.y += ((to.y as number) - p.y) * k;
        p.z += ((to.z as number) - p.z) * k + Math.sin(k * Math.PI) * LIFT;
      }
      p.multiplyScalar(K).sub(eye);
      const deep = p.dot(ahead);
      const o = (i * POINTS + j) * 4;
      // Dietro alla camera non c'è niente da toccare.
      sight[o] = deep > 0.15 ? p.dot(right) / deep : 1e3;
      sight[o + 1] = deep > 0.15 ? p.dot(up) / deep : 1e3;
      sight[o + 2] = deep;
      sight[o + 3] = isWire(i) ? Math.min(hw * 0.2, 0.036) * K : hw * K * 0.7;
    }
  }

  /** Il puntatore si è mosso: da che parte guarda, e dove passano adesso le strisce. Se ne misura un pezzo per volta. */
  private look(ray: THREE.Raycaster, count: number): void {
    const { matrixWorld } = this.camera;
    this.right.setFromMatrixColumn(matrixWorld, 0);
    this.up.setFromMatrixColumn(matrixWorld, 1);
    this.ahead.setFromMatrixColumn(matrixWorld, 2).negate();
    this.eye.setFromMatrixPosition(matrixWorld);
    const { direction } = ray.ray;
    const deep = direction.dot(this.ahead);
    this.lastX = this.x;
    this.lastY = this.y;
    this.x = direction.dot(this.right) / deep;
    this.y = direction.dot(this.up) / deep;
    this.quiet = 0;

    const { uniforms } = this.strips;
    const { stage } = this;
    for (const name of SCALARS) stage[name] = uniforms[name].value;
    const { x, y, z } = uniforms.eye.value;
    stage.eyeX = x;
    stage.eyeY = y;
    stage.eyeZ = z;
    uniforms.bore.value.toArray(stage.bore);
    uniforms.loud.value.toArray(stage.loud);
    uniforms.bare.value.toArray(stage.bare);
    for (const name of TRIPLES) uniforms[name].value.toArray(stage[name]);
    for (let k = 0; k < stage.medals.length; k++) {
      const medal = stage.medals[k]!;
      const { value } = uniforms.medals[k]!;
      medal.x = value.x;
      medal.y = value.y;
      medal.z = value.z;
      medal.r = value.w;
      medal.turn = uniforms.turns.value.getComponent(k);
    }
    for (let n = 0; n < count; n++) {
      this.measure(this.next);
      this.next = (this.next + 1) % STRIPS;
    }
  }

  /** Il punto della striscia più vicino al puntatore: finisce in `spot`. */
  private reach(i: number): void {
    const { sight, spot, x, y } = this;
    spot.off = 1e3;
    for (let j = 0; j < POINTS - 1; j++) {
      const a = (i * POINTS + j) * 4;
      const ax = sight[a]!;
      const ay = sight[a + 1]!;
      const dx = sight[a + 4]! - ax;
      const dy = sight[a + 5]! - ay;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / Math.max(1e-9, dx * dx + dy * dy), 0, 1);
      const off = Math.hypot(ax + dx * t - x, ay + dy * t - y);
      if (off < spot.off) this.settle(j, t, a, dx, dy, off);
    }
  }

  /** Vero se il puntatore l'ha appena attraversata; il punto finisce in `spot`. */
  private crosses(i: number): boolean {
    const { sight, lastX, lastY } = this;
    const mx = this.x - lastX;
    const my = this.y - lastY;
    for (let j = 0; j < POINTS - 1; j++) {
      const a = (i * POINTS + j) * 4;
      const ax = sight[a]!;
      const ay = sight[a + 1]!;
      const dx = sight[a + 4]! - ax;
      const dy = sight[a + 5]! - ay;
      const cross = mx * dy - my * dx;
      if (Math.abs(cross) < 1e-12) continue;
      const along = ((ax - lastX) * dy - (ay - lastY) * dx) / cross;
      const t = ((ax - lastX) * my - (ay - lastY) * mx) / cross;
      if (along < 0 || along > 1 || t < 0 || t > 1) continue;
      this.settle(j, t, a, dx, dy, 0);
      return true;
    }
    return false;
  }

  private settle(j: number, t: number, a: number, dx: number, dy: number, off: number): void {
    const { sight, spot } = this;
    spot.s = (j + t) / (POINTS - 1);
    spot.x = sight[a]! + dx * t;
    spot.y = sight[a + 1]! + dy * t;
    spot.tx = dx;
    spot.ty = dy;
    spot.deep = sight[a + 2]! + (sight[a + 6]! - sight[a + 2]!) * t;
    spot.off = off;
  }

  /** La striscia sotto al puntatore, entro `margin` pixel, o −1. */
  private find(margin: number): number {
    const pixel = (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / innerHeight;
    let best = -1;
    let least = Infinity;
    for (let i = 0; i < STRIPS; i++) {
      this.reach(i);
      const { s, deep, off } = this.spot;
      const half = this.sight[(i * POINTS + Math.round(s * (POINTS - 1))) * 4 + 3]! / deep;
      const gap = Math.max(0, off - half);
      if (gap > margin * pixel) continue;
      // A parità di distanza vince quella davanti; un filo sottile si lascia prendere più volentieri della carta che ha attorno.
      const score = gap + off * 0.1 + deep * 0.002 - (isWire(i) ? 7 * pixel : 0);
      if (score < least) [best, least] = [i, score];
    }
    return best;
  }

  // ---------------------------------------------------------------- ciò che fa la mano

  /** Il puntatore passa: restituisce la striscia che ha sotto, o −1. */
  over(ray: THREE.Raycaster, margin: number): number {
    const isBack = this.quiet > 0.25;
    this.look(ray, isBack ? STRIPS : STRIPS / 3);
    if (isBack) [this.lastX, this.lastY] = [this.x, this.y];
    this.brush(SLIP.brush);
    return this.find(margin);
  }

  /** Prende la striscia sotto alla mano. Vero se ce n'era una. */
  grab(ray: THREE.Raycaster, margin: number): boolean {
    this.look(ray, STRIPS);
    const i = this.find(margin);
    if (i < 0) return false;
    this.held = i;
    this.reach(i);
    const { s, x, y, deep } = this.spot;
    [this.grabX, this.grabY] = [this.x, this.y];
    const [hx, hy] = [x * deep, y * deep];
    for (let j = 0; j < STRIPS; j++) {
      const o = (j * POINTS + Math.round(s * (POINTS - 1))) * 4;
      const far = this.sight[o + 2]!;
      const gap = Math.hypot(this.sight[o]! * far - hx, this.sight[o + 1]! * far - hy, far - deep) / K;
      const share = j === i ? 1 : 0.62 * Math.exp(-((gap / 1.15) ** 2));
      if (share < 0.05) continue;
      this.share[j] = share;
      this.state[j] = CARRIED;
      this.goal[j]!.setScalar(0);
      this.strips.pulls[j]!.w = s;
    }
    return true;
  }

  /** Da lontano, come sul telefono, un tratto di dito vale più carta: la presa si allunga in proporzione. */
  private reachAt(deep: number): number {
    return clamp((deep * Math.tan((this.camera.fov * Math.PI) / 360)) / (HALF_SCREEN * K), 1, 2);
  }

  /** La mano si sposta col dito giù: tira la striscia che tiene, oppure batte quelle che incontra. */
  pull(ray: THREE.Raycaster): void {
    this.look(ray, STRIPS / 3);
    if (this.held < 0) {
      this.brush(SLIP.strum);
      return;
    }
    const { deep } = this.spotOf(this.held);
    const [dx, dy] = [((this.x - this.grabX) * deep) / K, ((this.y - this.grabY) * deep) / K];
    const length = Math.hypot(dx, dy);
    const reach = this.reachAt(deep);
    if (length > SLIP.hold * reach) {
      this.release();
      return;
    }
    const most = STRETCH * reach;
    const k = length > 0 ? (most * (1 - Math.exp(-length / most))) / length : 0;
    const goal = this.goal[this.held]!;
    // Tirata, viene anche un po' verso chi guarda: così non attraversa le altre.
    goal.copy(this.right).multiplyScalar(dx * k).addScaledVector(this.up, dy * k).addScaledVector(this.ahead, -0.32 * Math.min(1.6, length));
    for (let j = 0; j < STRIPS; j++) if (j !== this.held && this.share[j]! > 0) this.goal[j]!.copy(goal).multiplyScalar(this.share[j]!);
  }

  /** Profondità e posto del punto in cui è presa. */
  private spotOf(i: number): typeof this.spot {
    const at = this.strips.pulls[i]!.w * (POINTS - 1);
    const j = Math.min(POINTS - 2, Math.floor(at));
    const a = (i * POINTS + j) * 4;
    this.settle(j, at - j, a, this.sight[a + 4]! - this.sight[a]!, this.sight[a + 5]! - this.sight[a + 1]!, 0);
    return this.spot;
  }

  /** Le dita si aprono: la striscia parte e le vicine con lei. */
  release(): void {
    if (this.held < 0) return;
    const { x, y, z } = this.strips.pulls[this.held]!;
    const force = Math.min(1, Math.hypot(x, y, z) / 1.6);
    for (let j = 0; j < STRIPS; j++) {
      if (this.share[j]! > 0 && j !== this.held) this.free(j, force * this.share[j]!);
      if (j !== this.held) this.share[j] = 0;
    }
    const { held } = this;
    this.share[held] = 0;
    this.held = -1;
    this.free(held, force);
    this.onPluck(held, force);
  }

  /** Un colpetto senza tirare: la striscia sotto al dito vibra. Restituisce quale, o −1. */
  tap(): number {
    const { held } = this;
    if (held < 0) return -1;
    this.release();
    // Verso chi guarda e un po' in su, come se l'unghia l'avesse sollevata.
    this.kick(held, this.p.copy(this.up).multiplyScalar(0.4).addScaledVector(this.ahead, -0.5));
    if (!this.isCalm) this.strips.strings[held]!.y = 1;
    return held;
  }

  /** Un riflesso parte da `s` senza che nessuno tiri: la striscia non si sposta, trema dove passa. */
  flash(i: number, s: number, force: number): void {
    this.strips.pulls[i]!.w = s;
    this.free(i, force);
  }

  /** Il plettro: le strisce incontrate tra un punto e l'altro si lasciano portare finché non scivolano. */
  private brush(slip: number): void {
    for (let i = 0; i < STRIPS; i++) {
      if (this.share[i]! > 0) continue;
      const isCarried = this.state[i] === CARRIED;
      if (isCarried) this.reach(i);
      else if (!this.crosses(i)) continue;
      const { x, y, tx, ty, deep, s } = this.spot;
      const limit = slip * this.reachAt(deep);
      const dx = ((this.x - x) * deep) / K;
      const dy = ((this.y - y) * deep) / K;
      const side = Math.sign(tx * dy - ty * dx) || 1;
      const length = Math.hypot(dx, dy);
      const pull = this.strips.pulls[i]!;
      if (!isCarried) {
        this.side[i] = side;
        pull.w = s;
        if (length > limit) {
          // Colpita al volo: non fa in tempo a seguire la mano, prende la spinta e basta.
          this.kick(i, this.p.copy(this.right).multiplyScalar((dx / length) * limit).addScaledVector(this.up, (dy / length) * limit));
          this.onPluck(i, limit);
          continue;
        }
        this.state[i] = CARRIED;
      }
      if (length > limit || side !== this.side[i]) {
        this.free(i, Math.min(1, length / limit) * limit * 0.8);
        if (length > limit) this.onPluck(i, limit);
        continue;
      }
      // La mano può scorrere lungo la striscia senza lasciarla.
      pull.w += (s - pull.w) * 0.5;
      this.goal[i]!.copy(this.right).multiplyScalar(dx).addScaledVector(this.up, dy);
    }
  }

  // ---------------------------------------------------------------- la carta da sola

  /** Pulsazione, in radianti al secondo: ogni striscia ha la sua, i fili sono più svelti. */
  private pace(i: number): number {
    return Math.PI * 2 * (2.1 + CHANCES[i]![2] * 2 + (isWire(i) ? 2 : 0));
  }

  private kick(i: number, by: THREE.Vector3): void {
    this.speed[i]!.addScaledVector(by, this.pace(i));
    this.free(i, by.length() * 0.8);
  }

  private free(i: number, flash: number): void {
    this.state[i] = LOOSE;
    const string = this.strips.strings[i]!;
    string.x = 0;
    string.y = this.isCalm ? 0 : Math.max(string.y, flash);
  }

  private calm(i: number): void {
    this.state[i] = STILL;
    this.speed[i]!.setScalar(0);
    const pull = this.strips.pulls[i]!;
    const string = this.strips.strings[i]!;
    pull.x = pull.y = pull.z = 0;
    string.x = string.y = 0;
  }

  update(dt: number): void {
    this.quiet += dt;
    const isIdle = this.quiet > IDLE && this.held < 0;
    for (let i = 0; i < STRIPS; i++) {
      if (this.state[i] === STILL) continue;
      if (this.state[i] === CARRIED) {
        if (isIdle) this.free(i, 0);
        else this.follow(i, dt);
      }
      if (this.state[i] === LOOSE) this.vibrate(i, dt);
    }
  }

  private follow(i: number, dt: number): void {
    const pull = this.strips.pulls[i]!;
    const string = this.strips.strings[i]!;
    const goal = this.goal[i]!;
    const k = this.isCalm ? 1 : 1 - Math.exp(-dt * 26);
    for (const axis of AXES) pull[axis] += (goal[axis] - pull[axis]) * k;
    string.x -= string.x * k;
    string.y += (SHINE - string.y) * k;
    this.speed[i]!.setScalar(0);
  }

  /** Molla smorzata risolta in forma chiusa: regge qualunque passo di tempo. */
  private vibrate(i: number, dt: number): void {
    const pull = this.strips.pulls[i]!;
    const string = this.strips.strings[i]!;
    const v = this.speed[i]!;
    const w = this.pace(i);
    const loss = this.isCalm ? 16 : 1.5 + CHANCES[i]![3];
    const c = this.isCalm ? 1 : Math.cos(w * dt);
    const n = this.isCalm ? 0 : Math.sin(w * dt);
    const fade = Math.exp(-loss * dt);
    for (const axis of AXES) {
      const at = pull[axis];
      const speed = v[axis];
      pull[axis] = fade * (at * c + ((speed + loss * at) / w) * n);
      v[axis] = this.isCalm ? 0 : fade * (speed * c - ((loss * speed + (w * w + loss * loss) * at) / w) * n);
    }
    string.x += dt * FLASH_SPEED;
    string.y *= Math.exp(-dt * 1.7);
    if (Math.abs(pull.x) + Math.abs(pull.y) + Math.abs(pull.z) + v.length() / w < 0.004 && string.y < 0.02) this.calm(i);
  }
}
