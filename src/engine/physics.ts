/**
 * Game feel in TypeScript puro: molle smorzate, hitstop, squash & stretch, FOV kick, exploded view.
 * Integrazione semi-implicita a passo fisso (1/240 s): stesso comportamento a 60, 120 e 144 Hz.
 */

export interface SpringConfig {
  stiffness: number;
  damping: number;
}

export const SPRINGS = {
  rotation: { stiffness: 180, damping: 18 },
  squash: { stiffness: 320, damping: 16 },
  explode: { stiffness: 140, damping: 19 },
  fov: { stiffness: 420, damping: 26 },
  framing: { stiffness: 150, damping: 22 },
  control: { stiffness: 520, damping: 26 },
  eject: { stiffness: 210, damping: 13 },
} as const satisfies Record<string, SpringConfig>;

const STEP = 1 / 240;
const MAX_FRAME = 1 / 15;
const REST = 1e-4;

export class Spring {
  value: number;
  target: number;
  velocity = 0;
  private carry = 0;

  constructor(
    readonly config: SpringConfig,
    initial = 0,
  ) {
    this.value = initial;
    this.target = initial;
  }

  /** Aggiunge velocità istantanea (unità al secondo). */
  kick(velocity: number): void {
    this.velocity += velocity;
  }

  /** Porta subito valore e target nel punto indicato, da fermo. */
  snap(value: number): void {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  step(dt: number): number {
    if (this.settled) {
      this.value = this.target;
      this.velocity = 0;
      this.carry = 0;
      return this.value;
    }
    this.carry += Math.min(dt, MAX_FRAME);
    while (this.carry >= STEP) {
      const force = (this.target - this.value) * this.config.stiffness - this.velocity * this.config.damping;
      this.velocity += force * STEP;
      this.value += this.velocity * STEP;
      this.carry -= STEP;
    }
    return this.value;
  }

  get settled(): boolean {
    return Math.abs(this.target - this.value) < REST && Math.abs(this.velocity) < REST;
  }
}

export interface FeelFrame {
  /** Delta utilizzabile dalle animazioni: 0 durante l'hitstop. */
  dt: number;
  frozen: boolean;
}

export const HITSTOP_MS = 40;
const FOV_REST = 38;
const FOV_KICK = 42.5;
const PITCH_LIMIT = 0.62;
/** Rotazione per pixel trascinato. */
const DRAG_GAIN = 0.0085;

/** Stato fisico dell'artefatto in scena. Un'istanza per motore. */
export class GameFeel {
  readonly yaw = new Spring(SPRINGS.rotation);
  readonly pitch = new Spring(SPRINGS.rotation);
  readonly squash = new Spring(SPRINGS.squash);
  readonly explode = new Spring(SPRINGS.explode);
  readonly fov = new Spring(SPRINGS.fov, FOV_REST);
  readonly entrance = new Spring(SPRINGS.squash, 1);
  readonly shiftX = new Spring(SPRINGS.framing);
  readonly shiftY = new Spring(SPRINGS.framing);
  readonly distance = new Spring(SPRINGS.framing, 7);

  private freezeLeft = 0;
  private readonly onRelease: (() => void)[] = [];
  private dragging = false;
  /** Si esce da un mondo e l'oggetto è già nella foto della base: finché non arriva lei niente lo muove, e i colpi aspettano. */
  private isStill = false;

  /** Congela la fisica per `ms`; `release` parte nel frame in cui il tempo riprende. */
  hitstop(release?: () => void, ms = HITSTOP_MS): void {
    this.freezeLeft = Math.max(this.freezeLeft, ms / 1000);
    if (release) this.onRelease.push(release);
  }

  /** Accorcia il fermo in corso: ciò che si aspettava è arrivato. */
  thaw(ms: number): void {
    // Mai a zero: è la fine del fermo a far partire i `release`.
    if (this.freezeLeft > 0) this.freezeLeft = Math.min(this.freezeLeft, Math.max(ms, 1) / 1000);
  }

  /** Il fermo in corso finisce adesso: ciò che aspettava succede subito. */
  flush(): void {
    this.freezeLeft = 0;
    for (const release of this.onRelease.splice(0)) release();
  }

  /** Schiaccia lungo Y e allarga lungo XZ: 0.92x / 1.08x a forza 1. */
  punch(strength = 1): void {
    this.squash.value = -0.08 * strength;
    this.squash.velocity = 0;
  }

  /** Scatto 38° -> 42.5° -> 38°. */
  fovKick(strength = 1): void {
    this.fov.value = FOV_REST + (FOV_KICK - FOV_REST) * strength;
    this.fov.velocity = 0;
  }

  beginDrag(): void {
    this.dragging = true;
    this.yaw.velocity = 0;
    this.pitch.velocity = 0;
  }

  drag(dx: number, dy: number): void {
    if (!this.dragging || this.isStill) return;
    this.yaw.value += dx * DRAG_GAIN;
    this.pitch.value = clamp(this.pitch.value + dy * DRAG_GAIN, -PITCH_LIMIT, PITCH_LIMIT);
  }

  /** Rilascio con velocità del puntatore in px/s: l'oggetto tira dritto, poi la molla lo riporta. */
  endDrag(vx = 0, vy = 0): void {
    if (!this.dragging) return;
    this.dragging = false;
    if (this.isStill) return;
    // Un giro intero equivale a zero: si torna sempre per la via più corta.
    this.yaw.value = wrapAngle(this.yaw.value);
    this.yaw.velocity = clamp(vx * DRAG_GAIN, -26, 26);
    this.pitch.velocity = clamp(vy * DRAG_GAIN, -9, 9);
  }

  /** Rotazione continua dallo stick destro del gamepad (-1..1). */
  steer(x: number, y: number, dt: number): void {
    if (this.isStill || (x === 0 && y === 0)) return;
    this.yaw.value = wrapAngle(this.yaw.value + x * dt * 5);
    this.pitch.value = clamp(this.pitch.value + y * dt * 3.2, -PITCH_LIMIT, PITCH_LIMIT);
    this.yaw.velocity = x * 5;
    this.pitch.velocity = 0;
  }

  /** L'artefatto entra in scena con una frustata di rotazione. */
  enter(direction: number): void {
    this.entrance.snap(1);
    this.entrance.value = 0.72;
    this.yaw.snap(0);
    this.yaw.value = -direction * 1.1;
    this.yaw.velocity = direction * 9;
    this.pitch.snap(0);
  }

  /** L'artefatto cade dritto al suo posto, come un timbro. */
  land(): void {
    this.entrance.snap(1);
    this.entrance.value = 1.26;
    this.yaw.snap(0);
    this.pitch.snap(0);
    this.punch(1.4);
  }

  /** `isStill`: l'oggetto resta com'è, solo l'inquadratura va avanti. */
  update(realDt: number, isStill = false): FeelFrame {
    this.isStill = isStill;
    if (!isStill && this.freezeLeft > 0) {
      this.freezeLeft -= realDt;
      if (this.freezeLeft > 0) return { dt: 0, frozen: true };
      this.flush();
    }
    const dt = Math.min(realDt, MAX_FRAME);
    if (!isStill) {
      if (!this.dragging) {
        this.yaw.step(dt);
        this.pitch.step(dt);
      }
      this.squash.step(dt);
      this.explode.step(dt);
      this.fov.step(dt);
      this.entrance.step(dt);
    }
    this.shiftX.step(dt);
    this.shiftY.step(dt);
    this.distance.step(dt);
    return { dt, frozen: false };
  }

  get isDragging(): boolean {
    return this.dragging;
  }
}

/** Apertura sfalsata: ogni pezzo parte un attimo dopo il precedente, ma tutti arrivano a 1. */
export function staggeredExplode(progress: number, index: number, count: number): number {
  if (count <= 1) return progress;
  const lag = (index / (count - 1)) * 0.28;
  // Oltre 1 (overshoot della molla) si passa lineare, così il rimbalzo resta visibile.
  if (progress >= 1) return progress;
  return clamp((progress - lag) / (1 - lag), 0, 1);
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function wrapAngle(angle: number): number {
  const tau = Math.PI * 2;
  return angle - Math.round(angle / tau) * tau;
}
