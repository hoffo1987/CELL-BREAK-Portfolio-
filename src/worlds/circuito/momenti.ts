import * as THREE from 'three/webgpu';
import { Spring } from '../../engine/physics';

/** I due posti che hanno un prima e un dopo: la pagina che si spedisce e il buio che si accende. */

const { smoothstep: ease } = THREE.MathUtils;

/** La consegna: la pagina si arrotola attorno a chi guarda, si stringe, e parte in stelle filanti. */
export class Delivery {
  /** Quanto è stretto il rullo. */
  roll = 0;
  /** Le strisce sono già stelle filanti. */
  isOut = false;
  /** La camera che arretra con lo scoppio. */
  readonly recoil = new Spring({ stiffness: 46, damping: 9 });
  private clock = 0;
  /** Da quando si comincia ad arrotolare allo scoppio, in secondi. */
  private static readonly FUSE = 2.1;

  constructor(
    /** Col movimento ridotto si arriva a cose fatte: le stelle filanti sono già partite. */
    private readonly isCalm: boolean,
    private readonly onBurst: () => void,
  ) {}

  reset(): void {
    this.clock = 0;
    this.roll = 0;
    this.isOut = false;
    this.recoil.snap(0);
  }

  /** Un'altra pagina: le stelle filanti tornano rullo e si riparte. */
  again(): void {
    this.clock = 0;
    this.isOut = false;
    this.recoil.target = 0;
  }

  update(presence: number, dt: number): void {
    if (presence < 0.03) {
      if (this.clock > 0) this.reset();
      return;
    }
    if (presence > 0.5) this.clock += this.isCalm ? Delivery.FUSE + dt : dt;
    // Rispedendo, il rullo si riapre in meno di un secondo: la camera si inclina con lui, e di colpo farebbe uno scatto.
    this.roll = Math.max(ease(this.clock, 0.15, 1.7), this.roll - dt * 1.2);
    if (!this.isOut && this.clock > Delivery.FUSE) {
      this.isOut = true;
      this.recoil.target = 1;
      this.onBurst();
    }
    if (this.isCalm) this.recoil.snap(this.recoil.target);
    this.recoil.step(dt);
  }
}

/** Il tasto d'accensione: tutto si spegne, il nodo ambra resta come una brace, poi la corrente riparte da lì. */
export class Ignition {
  /** Quanto è buio, 0-1, e fin dove è arrivata la corrente, in unità mondo. */
  blackout = 0;
  dawn = 0;
  /** Qui è notte qualunque ora sia nel resto della visita. */
  isNight = false;
  phase: (typeof Ignition.PHASES)[number] = 'fuori';
  static readonly PHASES = ['fuori', 'buio', 'acceso'] as const;
  private clock = 0;
  /** Se nessuno preme, dopo un po' si accende da sé: chi sta solo leggendo deve vederlo. */
  private static readonly PATIENCE = 4.2;
  /** Fin qui la corrente ha riempito tutto quello che si vede, in unità mondo. */
  private static readonly FULL = 30;

  constructor(
    /** Col movimento ridotto si arriva che è già acceso, e il tasto passa da buio a luce di colpo. */
    private readonly isCalm: boolean,
    private readonly onIgnite: () => void,
  ) {}

  /** Vero se c'era da accendere. */
  press(): boolean {
    if (this.phase !== 'buio' || this.blackout < 0.6) return false;
    this.phase = 'acceso';
    this.dawn = 0;
    this.onIgnite();
    return true;
  }

  /** Il tasto della scheda e il nodo ambra: se è buio accende, se è acceso rifà il buio e aspetta chi lo ha chiesto. */
  toggle(): void {
    if (this.press() || this.phase !== 'acceso') return;
    this.phase = 'buio';
    this.dawn = 0;
    this.blackout = 1;
    this.clock = -Infinity;
  }

  reset(): void {
    this.phase = 'fuori';
    this.blackout = this.dawn = this.clock = 0;
    this.isNight = false;
  }

  update(presence: number, dt: number): void {
    if (presence < 0.03) {
      if (this.phase !== 'fuori') this.reset();
      return;
    }
    if (this.phase === 'fuori') this.phase = this.isCalm ? 'acceso' : 'buio';
    if (this.phase === 'buio') {
      this.blackout = ease(presence, 0.12, 0.8);
      this.isNight = this.blackout > 0.97;
      if (this.isNight) this.clock += dt;
      if (this.clock > Ignition.PATIENCE) this.press();
      return;
    }
    // Parte piano, dentro il marchio, e poi corre lungo la carta.
    this.dawn = this.isCalm ? Ignition.FULL : this.dawn + dt * (0.9 + this.dawn * 2.1);
    if (this.dawn >= Ignition.FULL) this.blackout = 0;
    this.isNight = presence > 0.4;
  }
}
