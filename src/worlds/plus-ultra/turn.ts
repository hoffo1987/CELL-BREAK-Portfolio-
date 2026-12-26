import * as THREE from 'three/webgpu';
import type { Paper } from './paper';
import type { Plates } from './plates';

/** Come se ne va una pagina: si gira, si strappa, la taglia una lama, va in schegge. `secco` = cambia e basta. */
export type Leaving = 'gira' | 'strappa' | 'taglia' | 'rompe' | 'secco';

const SECONDS: Record<Leaving, number> = { gira: 0.86, strappa: 0.66, taglia: 0.5, rompe: 0.6, secco: 0 };
const KIND: Record<Leaving, number> = { secco: 0, gira: 1, strappa: 2, taglia: 2, rompe: 3 };
/** Raggio della piega, in altezze di pagina. */
const ROLL = 0.075;
/** Passato questo punto la pagina vecchia non copre più niente di utile: se chi legge corre, si può già cominciare la prossima. */
export const ENOUGH = 0.5;

/** Il voltapagina: porta il foglio da fermo a sparito, da solo o seguendo il dito. */
export class Turn {
  /** 0 = il foglio è fermo sopra, 1 = se n'è andato. */
  amount = 1;
  private way: Leaving = 'secco';
  /** Tornando indietro il foglio è la pagina che arriva: il gesto va al contrario. */
  private isBack = false;
  /** Il dito che tiene l'angolo, in coordinate di pagina. */
  private readonly held = new THREE.Vector2();
  private isHeld = false;
  /** Il dito tiene ancora il foglio: il tempo sta fermo. */
  private isGripped = false;
  /** Il foglio torna da dove veniva: alla fine la pagina di prima va riaperta. */
  isUndone = false;

  constructor(
    private readonly paper: Paper['values'],
    private readonly plates: Plates,
  ) {}

  get isMoving(): boolean {
    return this.way !== 'secco';
  }

  /** Quanto del gesto è già passato, 0-1. */
  get done(): number {
    return this.isBack ? 1 - this.amount : this.amount;
  }

  /** La pagina di adesso si ferma sulla sua lastra; da qui in poi si disegna quella nuova. */
  start(way: Leaving, isBack: boolean): void {
    this.plates.swap(isBack && way !== 'secco');
    this.way = way;
    this.isBack = isBack;
    this.isHeld = false;
    this.isGripped = false;
    this.isUndone = false;
    this.amount = isBack ? 1 : 0;
    this.paper.kind.value = KIND[way];
    if (way === 'secco') this.finish();
    else this.pose();
  }

  finish(): void {
    this.way = 'secco';
    this.paper.kind.value = 0;
    this.plates.settle();
  }

  /** L'angolo del foglio segue il dito. */
  hold(x: number, y: number): void {
    this.isHeld = true;
    this.isGripped = true;
    this.held.set(x, y);
    const { x: left, z: right } = this.paper.leaf.value;
    this.amount = THREE.MathUtils.clamp((right - x) / Math.max(0.01, (right - left) * 2), 0, 1);
    this.pose();
  }

  /** Il dito lascia: il foglio finisce il suo giro, oppure torna da dove veniva. */
  release(isUndone: boolean): void {
    this.isGripped = false;
    this.isUndone = isUndone;
    if (isUndone) this.isBack = !this.isBack;
  }

  /** Vero nel fotogramma in cui il foglio si ferma. Se è tornato indietro resta com'è: chi lo guarda deve riaprire la pagina di prima. */
  step(dt: number): boolean {
    if (this.way === 'secco' || this.isGripped) return false;
    const speed = dt / SECONDS[this.way];
    this.amount = THREE.MathUtils.clamp(this.amount + (this.isBack ? -speed : speed), 0, 1);
    if (!this.isHeld && (this.isBack ? this.amount <= 0 : this.amount >= 1)) return this.end();
    if (this.isHeld) {
      // Dal punto in cui il dito ha lasciato la carta riprende il suo giro.
      const { x: left, w: bottom, z: right } = this.paper.leaf.value;
      const goal = this.isBack ? right : left * 2 - right;
      this.held.x += (goal - this.held.x) * Math.min(1, dt * 9);
      this.held.y += (bottom - this.held.y) * Math.min(1, dt * 9);
      if (Math.abs(this.held.x - goal) < 0.03) return this.end();
    }
    this.pose();
    return false;
  }

  private end(): true {
    if (!this.isUndone) this.finish();
    return true;
  }

  private pose(): void {
    const { leaf, curl, rip, jag, upper, lower, blast } = this.paper;
    const { x: left, y: top, z: right, w: bottom } = leaf.value;
    const [w, h] = [right - left, bottom - top];
    const t = this.amount;
    if (this.way === 'gira') {
      const e = 0.5 - 0.5 * Math.cos(Math.PI * t);
      const x = this.isHeld ? this.held.x : right - e * w * 2;
      const y = this.isHeld ? Math.min(this.held.y, bottom - 0.001) : bottom - Math.sin(Math.PI * e) * h * 0.34;
      const [dx, dy] = [right - x, bottom - y];
      const far = Math.max(0.0001, Math.hypot(dx, dy));
      const r = Math.min(ROLL, far / Math.PI);
      const [nx, ny] = [dx / far, dy / far];
      curl.value.set(nx, ny, ((x + right) * nx + (y + bottom) * ny - Math.PI * r) / 2, r);
      return;
    }
    if (this.way === 'strappa') {
      // Si apre dall'alto, girando attorno al fondo dello strappo; poi i due pezzi cadono.
      const open = 0.09 * Math.min(1, t / 0.3) + 0.62 * Math.max(0, t - 0.22) ** 1.6;
      const fall = Math.max(0, t - 0.3) ** 2 * 2.3;
      rip.value.set(left + w * 0.44, bottom + h * 0.04, 0.208, -0.978);
      jag.value = 0.045;
      upper.value.set(0.24 * fall, fall * h, Math.cos(open), Math.sin(open));
      lower.value.set(-0.3 * fall, fall * h * 0.8, Math.cos(open * 1.15), -Math.sin(open * 1.15));
      return;
    }
    if (this.way === 'taglia') {
      const e = t * t * (3 - 2 * t);
      rip.value.set(left + w * 0.5, top + h * 0.44, 0.9945, -0.1045);
      jag.value = 0;
      const [sx, sy] = [0.35 * e * w, e * h * 0.72];
      upper.value.set(sx, -sy, Math.cos(e * 0.05), -Math.sin(e * 0.05));
      lower.value.set(-sx, sy * 1.1, Math.cos(e * 0.04), -Math.sin(e * 0.04));
      return;
    }
    blast.value.z = t;
  }
}
