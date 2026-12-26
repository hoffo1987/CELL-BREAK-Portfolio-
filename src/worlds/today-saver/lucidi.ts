import * as THREE from 'three/webgpu';
import { clamp, Spring } from '../../engine/physics';
import type { Foglio } from './pellicole';

/**
 * Un foglio sul vetro: ha un peso, un attrito e un punto in cui lo si tiene. Preso per un angolo gira da solo mentre lo si tira,
 * perché la forza passa da quel punto e non dal centro.
 */

const PULL = 240;
const DAMP = 26;
/** Il vetro è liscio: lasciato andare il foglio scivola ancora un poco. */
const GLIDE = { held: 2.5, loose: 6 };
const STEP = 1 / 120;
const TURN = Math.PI * 2;

/** Il punto appena portato in misure del foglio. */
const LOCAL = { u: 0, v: 0 };

export interface Posa {
  x: number;
  z: number;
  turn: number;
}

export class Lucido {
  x = 0;
  z = 0;
  turn = 0;
  private vx = 0;
  private vz = 0;
  private spin = 0;
  private readonly grip = { x: 0, z: 0 };
  private readonly hand = { x: 0, z: 0 };
  private readonly lift = new Spring({ stiffness: 300, damping: 24 });
  private readonly inertia: number;
  private readonly look: Foglio;
  private readonly rest: number;
  /** Dove sta quando è infilato sui perni, o dove lo si manda. */
  private berth: Posa | null = null;
  /** Sui perni si stende, 0-1: con un angolo alzato, visto di sbieco, il suo crocino non cadrebbe sull'altro. */
  private flat = 0;
  isHeld = false;
  /** Posto nella pila: chi si prende sale in cima. */
  level = 0;
  private high = 0;

  constructor(
    readonly mesh: THREE.Mesh,
    readonly w: number,
    readonly h: number,
    public home: Posa,
  ) {
    this.inertia = ((w * w + h * h) / 12) * 1.4;
    this.look = mesh.userData as unknown as Foglio;
    this.rest = this.look.curl.z;
    this.reset();
  }

  reset(): void {
    Object.assign(this, { x: this.home.x, z: this.home.z, turn: this.home.turn, vx: 0, vz: 0, spin: 0, isHeld: false });
    this.berth = null;
    this.high = this.flat = 0;
    this.lift.snap(0);
    this.pose();
  }

  /** Quanto sta sospeso sopra il vetro. */
  get air(): number {
    return this.high;
  }
  set air(high: number) {
    if (high === this.high) return;
    this.high = high;
    this.pose();
  }

  /** Dal banco al foglio, in `LOCAL`. */
  private toSheet(x: number, z: number): typeof LOCAL {
    const c = Math.cos(this.turn);
    const s = Math.sin(this.turn);
    const dx = x - this.x;
    const dz = z - this.z;
    LOCAL.u = dx * c - dz * s;
    LOCAL.v = dx * s + dz * c;
    return LOCAL;
  }

  covers(x: number, z: number): boolean {
    const { u, v } = this.toSheet(x, z);
    return Math.abs(u) < this.w / 2 && Math.abs(v) < this.h / 2;
  }

  /** Torna da solo dove stava, e lì si ferma. */
  recall(): void {
    if (this.isHeld || this.isHome) return;
    this.unwind();
    this.berth = this.home;
  }

  private get isHome(): boolean {
    return this.away(this.home) < 0.004 && this.twist(this.home) < 0.004;
  }

  /** Girato più volte su sé stesso, un foglio è come se non lo fosse. */
  private unwind(): void {
    this.turn -= Math.round((this.turn - this.home.turn) / TURN) * TURN;
  }

  take(x: number, z: number): void {
    if (this.berth === this.home) this.berth = null;
    this.unwind();
    ({ u: this.grip.x, v: this.grip.z } = this.toSheet(x, z));
    this.hand.x = x;
    this.hand.z = z;
    this.isHeld = true;
    this.lift.target = 1;
    this.look.grip.set(this.grip.x, this.grip.z, 0);
  }

  drag(x: number, z: number): void {
    this.hand.x = clamp(x, -12, 12);
    this.hand.z = clamp(z, -8.6, 6);
  }

  drop(): void {
    this.isHeld = false;
    this.lift.target = 0;
  }

  /** Lo raddrizza a poco a poco verso un angolo. `strength` da 0 a 1. */
  steer(turn: number, strength: number, dt: number): void {
    this.spin += ((turn - this.turn) * 150 - this.spin * 16) * strength * Math.min(dt, 0.05);
  }

  /** Lo porta in un posto preciso e ce lo tiene, finché non lo si toglie. `null` = libero. */
  park(berth: Posa | null): void {
    this.berth = berth;
  }

  get isParked(): boolean {
    return this.berth !== null;
  }

  private get isPinned(): boolean {
    return this.berth !== null && this.berth !== this.home;
  }

  /** Distanza della mano dal posto in cui il foglio è infilato: oltre un certo tiro si sfila. */
  strain(): number {
    const c = Math.cos(this.turn);
    const s = Math.sin(this.turn);
    return Math.hypot(this.hand.x - (this.x + this.grip.x * c + this.grip.z * s), this.hand.z - (this.z - this.grip.x * s + this.grip.z * c));
  }

  /** Quanto manca a un posto: in distanza e in angolo. */
  away(posa: Posa): number {
    return Math.hypot(this.x - posa.x, this.z - posa.z);
  }
  twist(posa: Posa): number {
    return Math.abs(this.turn - posa.turn);
  }

  get isStill(): boolean {
    const isSlow = Math.abs(this.vx) + Math.abs(this.vz) + Math.abs(this.spin) < 0.002;
    return isSlow && !this.isHeld && this.lift.settled && this.berth === null && this.flat < 0.01;
  }

  update(dt: number, isCalm: boolean): void {
    if (isCalm && this.berth) {
      ({ x: this.x, z: this.z, turn: this.turn } = this.berth);
      this.vx = this.vz = this.spin = 0;
      this.lift.snap(this.lift.target);
      this.flat = Number(this.isPinned);
      this.pose();
      if (this.berth === this.home) this.berth = null;
      return;
    }
    if (this.isStill) return;
    for (let left = Math.min(dt, 0.05); left > 0; left -= STEP) this.advance(Math.min(left, STEP));
    if (this.berth === this.home && this.isHome && Math.abs(this.vx) + Math.abs(this.vz) + Math.abs(this.spin) < 0.02) this.berth = null;
    this.lift.step(dt);
    this.flat += (Number(this.isPinned) - this.flat) * (isCalm ? 1 : Math.min(1, dt * 14));
    this.pose();
  }

  private advance(dt: number): void {
    const c = Math.cos(this.turn);
    const s = Math.sin(this.turn);
    if (this.berth) {
      const { x, z, turn } = this.berth;
      this.vx += ((x - this.x) * 320 - this.vx * 30) * dt;
      this.vz += ((z - this.z) * 320 - this.vz * 30) * dt;
      this.spin += ((turn - this.turn) * 320 - this.spin * 30) * dt;
    } else if (this.isHeld) {
      const rx = this.grip.x * c + this.grip.z * s;
      const rz = this.grip.z * c - this.grip.x * s;
      const fx = (this.hand.x - this.x - rx) * PULL - (this.vx + this.spin * rz) * DAMP;
      const fz = (this.hand.z - this.z - rz) * PULL - (this.vz - this.spin * rx) * DAMP;
      this.vx += fx * dt;
      this.vz += fz * dt;
      this.spin += ((rz * fx - rx * fz) / this.inertia) * dt;
    }
    if (!this.berth) {
      const slow = Math.exp(-(this.isHeld ? GLIDE.held : GLIDE.loose) * dt);
      this.vx *= slow;
      this.vz *= slow;
      this.spin *= slow;
    }
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.turn += this.spin * dt;
    if (this.berth) return;
    // Il bordo del banco ferma il foglio, non lo inghiotte.
    const inX = clamp(this.x, -11.6, 11.6);
    const inZ = clamp(this.z, -8.2, 5.6);
    if (inX !== this.x) this.vx = 0;
    if (inZ !== this.z) this.vz = 0;
    this.x = inX;
    this.z = inZ;
  }

  private pose(): void {
    const lift = this.lift.value;
    this.mesh.position.set(this.x, 0.006 + this.level * 0.004 + lift * 0.02 + this.high, this.z);
    this.mesh.rotation.y = this.turn;
    this.look.grip.z = lift * 0.16;
    // Tirando in fretta l'aria entra sotto e gli angoli si alzano di più.
    this.look.curl.z = this.rest * (1 - this.flat) * (1 + Math.min(1.2, (Math.hypot(this.vx, this.vz) + Math.abs(this.spin)) * 0.16));
  }
}

/** La pila dei fogli liberi: chi si prende va sopra agli altri. */
export class Pila {
  constructor(readonly sheets: readonly Lucido[]) {
    this.restack();
  }

  /** Il foglio più in alto sotto quel punto. */
  at(x: number, z: number): Lucido | null {
    let top: Lucido | null = null;
    for (const sheet of this.sheets) if (sheet.covers(x, z) && (!top || sheet.level > top.level)) top = sheet;
    return top;
  }

  raise(sheet: Lucido): void {
    for (const other of this.sheets) if (other.level > sheet.level) other.level -= 1;
    sheet.level = this.sheets.length - 1;
  }

  restack(): void {
    this.sheets.forEach((sheet, i) => {
      sheet.level = i;
      sheet.reset();
    });
  }
}
