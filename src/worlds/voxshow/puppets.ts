import { abs, clamp, dot, float, Fn, length, Loop, max, min, mix, smoothstep, uniform, uniformArray, vec2, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { Vec2Node, Vec4Node } from '../../engine/worlds/types';
import { ASPECT } from './film';

/**
 * Le ombre cinesi. Due mani fatte di ossa: ogni figura è una posa delle stesse ossa, quindi passando da una all'altra le dita si muovono davvero.
 * L'ombra è la distanza dal corpo delle mani: più la mano è vicina al proiettore, più è grande e più il suo bordo sfuma.
 */
type Figure = 'mano' | 'uccello' | 'cane' | 'coniglio' | 'oca';
const FIGURES: readonly Figure[] = ['mano', 'uccello', 'cane', 'coniglio', 'oca'];
/** Che cosa dice il cursore: a toccare arriva la figura dopo. */
export const NEXT_LABEL: Readonly<Record<Figure, string>> = {
  mano: 'Fai un uccello',
  uccello: 'Fai un cane',
  cane: 'Fai un coniglio',
  coniglio: "Fai un'oca",
  oca: 'Apri la mano',
};

/** Ossa di una mano: avambraccio, due per il palmo, due per ogni dito dal pollice al mignolo. */
const PER_HAND = 13;
const BONES = PER_HAND * 2;
/** Grossezza alle due estremità di ogni osso. */
const GIRTH: readonly (readonly [number, number])[] = [
  [0.142, 0.21],
  [0.152, 0.128],
  [0.148, 0.112],
  [0.104, 0.078],
  [0.077, 0.06],
  [0.075, 0.067],
  [0.067, 0.054],
  [0.077, 0.069],
  [0.069, 0.055],
  [0.074, 0.066],
  [0.066, 0.053],
  [0.065, 0.057],
  [0.057, 0.046],
];
/** Dito per dito: dove nasce sul palmo (avanti, verso il pollice) e quanto sono lunghe le due falangi. */
const ROOTS = [
  [0.1, 0.1, 0.25, 0.21],
  [0.45, 0.15, 0.2, 0.22],
  [0.48, 0.05, 0.23, 0.24],
  [0.46, -0.05, 0.21, 0.22],
  [0.41, -0.14, 0.15, 0.16],
] as const;
/** Quanto si toccano le dita vicine: la carne si salda, non si somma. */
const FLESH = 0.034;
/** Quanto è grande una figura, in altezze di telo, e di quanto cresce avvicinandola al proiettore. */
const SIZE = 0.285;
const SWELL = 0.55;
const DEG = Math.PI / 180;

interface Hand {
  /** Polso e gomito. */
  x: number;
  y: number;
  elbow: number;
  /** Direzione del palmo in gradi, 90 = verso l'alto; `side` = da che parte sta il pollice. */
  aim: number;
  side: 1 | -1;
  /** Quanto sembrano lunghe indice e medio, che di taglio o di fronte cambiano. */
  long: number;
  /** Per ogni dito: apertura verso il pollice e piega della seconda falange, in gradi. */
  readonly open: number[];
  readonly bend: number[];
}
/** Le mani sono due e si riscrivono a ogni fotogramma: una posa non crea oggetti. */
const makeHand = (): Hand => ({ x: 0, y: 0, elbow: 0, aim: 90, side: 1, long: 1, open: [0, 0, 0, 0, 0], bend: [0, 0, 0, 0, 0] });

function stand(hand: Hand, x: number, y: number, elbow: number, aim: number, side: 1 | -1, long = 1): void {
  hand.x = x;
  hand.y = y;
  hand.elbow = elbow;
  hand.aim = aim;
  hand.side = side;
  hand.long = long;
}

function fan(fingers: number[], thumb: number, index: number, middle: number, ring: number, little: number): void {
  fingers[0] = thumb;
  fingers[1] = index;
  fingers[2] = middle;
  fingers[3] = ring;
  fingers[4] = little;
}

/** Un'onda che a tratti si ferma: le bestie non si muovono a tempo. */
const fidget = (t: number, pace: number, seed: number): number => Math.max(0, Math.sin(t * pace + seed)) ** 6 * Math.sin(t * pace * 5 + seed);
/** Una mano aperta non sta mai ferma del tutto. */
const ripple = (t: number, finger: number): number => Math.sin(t * 2.1 - finger * 0.55) * 3.5;

function wing(hand: Hand, side: 1 | -1, beat: number, lag: number, talk: number): void {
  stand(hand, side * 0.15, -0.2 - beat * 0.06, side * 0.5, 90 - side * (58 - beat * 30), side);
  fan(hand.open, 78 - beat * 26, 13, 4, -5, -15);
  fan(hand.bend, 22 + talk * 22, -lag * 22 - 8, -lag * 26 - 8, -lag * 28 - 8, -lag * 30 - 8);
}

/**
 * La posa di una figura, scritta nelle due mani. `t` in secondi, `talk` 0-1 = bocca aperta, `lift` = quanto sta salendo.
 * Coordinate: la figura è alta circa due, col centro nell'origine e il muso verso destra.
 */
function pose(figure: Figure, t: number, talk: number, lift: number, first: Hand, second: Hand): void {
  if (figure === 'uccello') {
    // Salendo batte forte, scendendo plana. Le punte restano indietro di un attimo.
    const force = 0.3 + Math.min(1, Math.max(0, 0.45 + lift * 2.2)) * 0.7;
    const beat = Math.sin(t * 9.4) * force;
    const lag = Math.sin(t * 9.4 - 1.1) * force;
    wing(first, 1, beat, lag, talk);
    wing(second, -1, beat, lag, talk);
    return;
  }
  // Le altre figure si fanno con una mano: la seconda aspetta sotto il telo.
  stand(second, 0.5, -4.2, 0.5, 90, -1);
  fan(second.open, 40, 8, 2, -4, -10);
  fan(second.bend, 0, 0, 0, 0, 0);
  if (figure === 'cane') {
    stand(first, -0.42, -0.06, -0.72, 4 + talk * 7, 1);
    fan(first.open, 74 + fidget(t, 0.9, 1) * 16, 1, 0, -1, -12 - talk * 24);
    fan(first.bend, -20, -16, -7, 0, 9);
  } else if (figure === 'coniglio') {
    const left = fidget(t, 0.7, 0) * 20;
    const right = fidget(t, 0.53, 2.4) * 24;
    const nose = Math.sin(t * 13) * Math.max(0, Math.sin(t * 0.8)) * 4 + talk * 16;
    stand(first, -0.08, -0.6, -0.2, 84, 1, 1.42);
    fan(first.open, -46 - nose, 15 + left, -2 + right, -46, -62);
    fan(first.bend, -34, 5 + left, -9 + right * 1.4, -118 + nose, -112 + nose);
  } else if (figure === 'oca') {
    const sway = Math.sin(t * 1.3);
    stand(first, -0.3 + sway * 0.03, 0.34, -0.42 - sway * 0.08, -5 + sway * 4 + talk * 9, -1);
    fan(first.open, 13 + talk * 27, -3, 0, 4, 9);
    fan(first.bend, -7, -4, -2, 0, -4);
  } else {
    stand(first, 0, -0.5, -0.1, 90 + Math.sin(t * 5.2) * Math.max(0, Math.sin(t * 0.62)) * 9, -1);
    fan(first.open, 50 + ripple(t, 0), 15, 4, -8, -22);
    fan(first.bend, -14, ripple(t, 1) + 2, ripple(t, 2), ripple(t, 3), ripple(t, 4) - 2);
  }
}

function put(out: Float32Array, at: number, ax: number, ay: number, bx: number, by: number): void {
  out[at] = ax;
  out[at + 1] = ay;
  out[at + 2] = bx;
  out[at + 3] = by;
}

/** Dal polso alle punte delle dita: scrive 13 ossa in `out`, quattro numeri l'una. */
function flesh(hand: Hand, out: Float32Array, at: number): void {
  const { x, y, elbow, aim, side } = hand;
  const fx = Math.cos(aim * DEG);
  const fy = Math.sin(aim * DEG);
  const lx = -fy * side;
  const ly = fx * side;
  put(out, at, x, y, elbow, y - 2.6);
  put(out, at + 4, x + lx * 0.02, y + ly * 0.02, x + fx * 0.4 + lx * 0.082, y + fy * 0.4 + ly * 0.082);
  put(out, at + 8, x - lx * 0.02, y - ly * 0.02, x + fx * 0.38 - lx * 0.075, y + fy * 0.38 - ly * 0.075);
  for (let i = 0; i < 5; i++) {
    const [forward, across, first, second] = ROOTS[i]!;
    const kx = x + fx * forward + lx * across;
    const ky = y + fy * forward + ly * across;
    const a = (aim + side * hand.open[i]!) * DEG;
    const b = a + side * hand.bend[i]! * DEG;
    const long = i === 1 || i === 2 ? hand.long : 1;
    const mx = kx + Math.cos(a) * first * long;
    const my = ky + Math.sin(a) * first * long;
    put(out, at + 12 + i * 8, kx, ky, mx, my);
    put(out, at + 16 + i * 8, mx, my, mx + Math.cos(b) * second * long, my + Math.sin(b) * second * long);
  }
}

/** Dove sta l'occhio di ogni figura: un buco di luce tra le dita. Raggio zero = non c'è. */
const EYES: Readonly<Record<Figure, readonly [number, number, number]>> = {
  mano: [0, -0.2, 0],
  uccello: [0, 0.2, 0],
  cane: [0.03, 0.05, 0.038],
  coniglio: [0.1, -0.22, 0.042],
  oca: [-0.02, 0.36, 0.036],
};

/** Molla con un filo di rimbalzo, uguale per ogni numero delle ossa. */
const SPRING = { stiffness: 210, damping: 21 };
const DRIFT = { stiffness: 62, damping: 11.5 };

export class Puppets {
  /** Da qui il telo prende l'ombra: quanto è scuro ogni punto, coordinate 0-1. */
  readonly shade: (at: Vec2Node) => Vec4Node;
  figure: Figure = 'mano';
  private readonly bones = Array.from({ length: BONES }, () => new THREE.Vector4());
  /** Le due grossezze di ogni osso, e se è un avambraccio. */
  private readonly girth = Array.from({ length: BONES }, (_, i) => new THREE.Vector4(...GIRTH[i % PER_HAND]!, i % PER_HAND === 0 ? 1 : 0, 0));
  private readonly blur = uniform(0.01);
  private readonly ink = uniform(0);
  private readonly eye = uniform(new THREE.Vector3(0, 0, 0));
  private readonly first = makeHand();
  private readonly second = makeHand();
  /** Ossa nella posa voluta e ossa di adesso, con la loro velocità, prima di essere portate sul telo. */
  private readonly goal = new Float32Array(BONES * 4);
  private readonly now = new Float32Array(BONES * 4);
  private readonly speed = new Float32Array(BONES * 4);
  /** Posizione sul telo: la mano arriva sempre un attimo dopo il puntatore. */
  private readonly at = { x: 0, y: 0.5, vx: 0, vy: 0, tx: 0, ty: 0.5 };
  /** 1 = la mano è nel fascio, 0 = se n'è andata. */
  private presence = 0;
  private wanted = false;
  /** 0 = vicina al telo, 1 = vicina al proiettore. */
  private near = 0;
  private isPressed = false;
  private scale = 1;
  private facing = 1;
  private heading = 1;
  private lean = 0;
  private time = 0;
  private eyeSize = 0;

  constructor(private readonly reducedMotion: boolean) {
    this.strike(this.now, 0, 0);
    this.shade = this.build();
  }

  /** In verticale del telo si vede solo una fetta: una mano grande come in sala non ci starebbe. */
  layout(aspect: number): void {
    this.scale = aspect < 1 ? 0.74 : 1;
  }

  /** La mano entra nel fascio, o ci si sposta. Coordinate del telo: x con lo zero al centro, y 0-1. */
  reach(x: number, y: number): void {
    const { at } = this;
    if (!this.wanted && this.presence < 0.02) {
      // Entra dal basso, già sotto al puntatore.
      at.x = x;
      at.y = y - 0.5;
      at.vx = at.vy = 0;
      this.near = 1.6;
    }
    this.wanted = true;
    if (Math.abs(x - at.tx) > 0.004) this.heading = Math.sign(x - at.tx);
    at.tx = x;
    at.ty = y;
  }

  leave(): void {
    this.wanted = false;
    this.isPressed = false;
  }

  press(isDown: boolean): void {
    this.isPressed = isDown;
  }

  next(): void {
    this.figure = FIGURES[(FIGURES.indexOf(this.figure) + 1) % FIGURES.length]!;
  }

  reset(): void {
    this.presence = 0;
    this.wanted = this.isPressed = false;
    this.figure = 'mano';
    this.ink.value = 0;
  }

  /** Niente da disegnare: il piano dell'ombra si può spegnere. */
  get isGone(): boolean {
    return this.ink.value < 0.004;
  }

  /** Dove sta la mano sul telo, per chi la guarda dalla platea. */
  get place(): Readonly<{ x: number; y: number }> {
    return this.at;
  }

  update(dt: number, talk: number): void {
    const { at, goal, now, speed, reducedMotion } = this;
    this.presence += ((this.wanted ? 1 : 0) - this.presence) * Math.min(1, dt * (this.wanted ? 7 : 3.2));
    this.ink.value = this.presence < 0.01 ? 0 : Math.min(1, this.presence * 1.5);
    if (this.isGone) return;
    this.time += dt;

    this.near += ((this.isPressed ? 1 : 0) - this.near) * Math.min(1, dt * 7);
    const size = SIZE * this.scale * (1 + this.near * SWELL);
    // In alto la mano si ferma prima del puntatore: tagliata dal bordo del telo, una figura non si riconosce più.
    const rest = Math.min(at.ty, 1 - size * 0.62);
    // Uscendo l'uccello vola via, le altre figure calano sotto il bordo.
    const isBird = this.figure === 'uccello';
    const gone = this.wanted ? 0 : 1 - this.presence;
    const ty = rest + gone * (isBird ? 1.5 : -1.5);
    const tx = at.tx + (isBird ? gone * this.heading * 0.7 : 0);
    if (reducedMotion) {
      at.x = at.tx;
      at.y = rest;
    } else {
      at.vx += (DRIFT.stiffness * (tx - at.x) - DRIFT.damping * at.vx) * dt;
      at.vy += (DRIFT.stiffness * (ty - at.y) - DRIFT.damping * at.vy) * dt;
      at.x += at.vx * dt;
      at.y += at.vy * dt;
    }
    // Il muso va dove va la mano: girandosi si assottiglia, come una mano vista di taglio.
    this.facing += (this.heading - this.facing) * Math.min(1, dt * 8);
    this.lean += (THREE.MathUtils.clamp(-at.vx * 0.22, -0.5, 0.5) - this.lean) * Math.min(1, dt * 9);

    this.strike(goal, reducedMotion ? 0.35 : this.time, talk);
    for (let i = 0; i < goal.length; i++) {
      // Ogni dito ha il suo ritmo: nessuna mano si apre tutta insieme.
      const pace = reducedMotion ? 0 : 1 - ((i >> 2) % PER_HAND) * 0.022;
      if (pace === 0) now[i] = goal[i]!;
      else {
        speed[i] = speed[i]! + (SPRING.stiffness * pace * (goal[i]! - now[i]!) - SPRING.damping * speed[i]!) * dt;
        now[i] = now[i]! + speed[i]! * dt;
      }
    }

    const cos = Math.cos(this.lean);
    const sin = Math.sin(this.lean);
    for (let i = 0; i < BONES; i++) {
      const bone = this.bones[i]!;
      const ax = now[i * 4]! * this.facing * size;
      const ay = now[i * 4 + 1]! * size;
      const bx = now[i * 4 + 2]! * this.facing * size;
      const by = now[i * 4 + 3]! * size;
      bone.set(at.x + ax * cos - ay * sin, at.y + ax * sin + ay * cos, at.x + bx * cos - by * sin, at.y + bx * sin + by * cos);
      const [a, b] = GIRTH[i % PER_HAND]!;
      const girth = this.girth[i]!;
      girth.x = a * size;
      girth.y = b * size;
      // Gli avambracci escono sempre dal basso del telo, comunque sia inclinata la mano.
      if (i % PER_HAND === 0) bone.w = Math.min(bone.w, -0.4);
    }
    const [ex, ey, er] = EYES[this.figure];
    this.eyeSize += (er - this.eyeSize) * Math.min(1, dt * 6);
    const eye = this.eye.value;
    const lx = ex * this.facing * size;
    eye.set(at.x + lx * cos - ey * size * sin, at.y + lx * sin + ey * size * cos, this.eyeSize * size);
    this.blur.value = 0.0045 + this.near * 0.016 + (1 - Math.min(1, this.presence)) * 0.03;
  }

  /** Scrive in `out` le ossa della figura di adesso. */
  private strike(out: Float32Array, t: number, talk: number): void {
    pose(this.figure, t, talk, this.at.vy, this.first, this.second);
    flesh(this.first, out, 0);
    flesh(this.second, out, PER_HAND * 4);
  }

  private build(): (at: Vec2Node) => Vec4Node {
    const bones = uniformArray(this.bones, 'vec4');
    const girth = uniformArray(this.girth, 'vec4');
    const { blur, ink, eye } = this;
    return Fn(([at]: [Vec2Node]) => {
      const p = vec2(at.x.sub(0.5).mul(ASPECT), at.y).toVar();
      const d = float(9).toVar();
      const arms = float(0).toVar();
      const round = max(blur.sub(0.006), 0).pow(2).mul(0.8);
      Loop(BONES, ({ i }) => {
        const bone = bones.element(i) as unknown as Vec4Node;
        const size = girth.element(i) as unknown as Vec4Node;
        const pa = p.sub(bone.xy);
        const ba = bone.zw.sub(bone.xy);
        const h = clamp(dot(pa, ba).div(max(dot(ba, ba), 0.000001)), 0, 1);
        // Sotto radice c'è un filo di sfocatura: senza, dove l'ombra è più larga del dito si vedrebbe la riga dell'osso.
        const v = pa.sub(ba.mul(h));
        const k = dot(v, v).add(round).sqrt().sub(mix(size.x, size.y, h));
        // Gli avambracci si perdono verso il basso, dove sono più vicini alla lampada: a farsi leggere deve essere la figura.
        const edge = blur.mul(h.mul(6).add(1));
        const arm = smoothstep(edge.negate(), edge, k).oneMinus().mul(mix(1, 0.26, smoothstep(0.1, 0.55, h)));
        arms.assign(max(arms, arm.mul(size.z)));
        // Al polso si saldano al resto della mano, poi da questa parte del conto si assottigliano e spariscono.
        const hand = k.add(size.z.mul(h).mul(size.x).mul(8));
        const soft = size.x.mul(FLESH / 0.056);
        const m = max(soft.sub(abs(d.sub(hand))), 0).div(soft);
        d.assign(min(d, hand).sub(m.mul(m).mul(soft).mul(0.25)));
      });
      const hole = length(p.sub(eye.xy)).sub(eye.z);
      const body = smoothstep(blur, blur.negate(), max(d, mix(-9, hole.negate(), smoothstep(0, 0.002, eye.z))));
      return vec4(0.006, 0.004, 0.003, max(body, arms).mul(ink).mul(0.94));
    }) as unknown as (at: Vec2Node) => Vec4Node;
  }
}
