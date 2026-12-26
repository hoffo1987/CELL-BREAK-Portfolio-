import * as THREE from 'three/webgpu';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import type { Door } from './vault/door';

/**
 * La serratura del Caveau 07. Il volantino pesa: segue la mano con ritardo, scatta ogni sesto di giro e a ogni scatto
 * un chiavistello rientra. Dopo il sesto i battenti arretrano, si aprono e la luce della navata entra. Poi si richiude da sola.
 */

const TAU = Math.PI * 2;
const NOTCH = TAU / 6;
/** A riposo il volantino sta storto: la sua spaccatura torna sulla giunzione dei battenti solo dopo il giro intero. */
const REST = 0.26;
/** Corsa dei battenti, in unità della sala: quanto arretrano e quanto si scostano. Entrano nel muro coi perni e tutto: davanti alla navata non resta niente. */
const SINK = 1.54;
const SLIDE = 4.85;
/** Passo del calcolo, in secondi. */
const STEP = 1 / 120;
/** Secondi: rientro, scorrimento, attesa a porta aperta, un chiavistello dopo l'altro quando si richiude. */
const TIMES = { sink: 0.85, slide: 2.1, open: 11, seal: 0.13 } as const;

type Phase = 'shut' | 'opening' | 'open' | 'closing';

const smooth = (t: number): number => t * t * (3 - 2 * t);
/** Una massa che parte piano, corre e si ferma contro il paracolpi. */
const heavy = (t: number): number => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2);
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

export interface Lock {
  readonly phase: Phase;
  /** Quanta luce passa, 0-1. */
  readonly gate: number;
  /** Mezza apertura fra i battenti, in unità della sala. */
  readonly gap: number;
  /** Quanti chiavistelli sono rientrati, 0-6 con la virgola. */
  readonly drawn: number;
  /** Il volantino si può prendere. */
  readonly isFree: boolean;
  grab(angle: number): void;
  drag(angle: number): void;
  /** La mano lascia dopo aver trascinato. */
  release(): void;
  /** La mano ha solo toccato: uno scatto intero. */
  notch(): void;
  /** Gira da solo finché resta vero e la porta non si è aperta: lo chiamano le parole della scheda. */
  drive(isOn: boolean): void;
  /** Un sussulto: dice che il volantino si muove. */
  nudge(): void;
  /** La porta è già aperta e si sta chiudendo: così si entra nel caveau. */
  startOpen(): void;
  reset(): void;
  step(dt: number): void;
}

export function createLock({ door, emit, reducedMotion }: { door: Door; emit: (event: ArtifactEvent) => void; reducedMotion: boolean }): Lock {
  let phase: Phase = 'shut';
  let turn = 0;
  let spin = 0;
  /** Verso del giro: lo decide la mano al primo movimento. */
  let way = -1;
  let isHeld = false;
  let isDriven = false;
  let last = 0;
  let goal = 0;
  /** Fino a quale scatto deve arrivare da solo, dopo i tocchi: 0 se nessuno. */
  let owed = 0;
  let idle = 0;
  /** Secondi dall'inizio della fase. */
  let age = 0;
  let gate = 0;
  let gap = 0;
  /** Secondi in cui un secondo colpo non si sentirebbe: col movimento ridotto i chiavistelli battono tutti insieme. */
  let echo = 0;
  const speed = Array.from({ length: 6 }, () => 0);
  const isIn = Array.from({ length: 6 }, () => false);

  const enter = (next: Phase): void => {
    phase = next;
    age = 0;
  };

  /** Ogni chiavistello è una molla dura con un arresto: arriva, batte, rimbalza appena. */
  const settle = (dt: number): void => {
    for (let i = 0; i < 6; i++) {
      const target = isIn[i] ? 1 : 0;
      if (reducedMotion) {
        door.bolts[i] = target;
        continue;
      }
      speed[i]! += ((target - door.bolts[i]!) * 900 - speed[i]! * 34) * dt;
      const next = door.bolts[i]! + speed[i]! * dt;
      const isPast = target === 1 ? next > 1 : next < 0;
      door.bolts[i] = isPast ? target : next;
      if (isPast) speed[i]! *= -0.28;
    }
  };

  const throwBolt = (i: number, isBack: boolean): void => {
    isIn[i] = isBack;
    if (echo > 0) return;
    echo = 0.05;
    emit({ type: 'sfx', id: 'part_tap', gain: isBack ? 1 : 0.8, rate: isBack ? 0.62 + i * 0.025 : 0.55 });
    emit({ type: 'sfx', id: 'dial_click', gain: 0.7, rate: 0.66 });
    // Il colpo si sente nel pavimento: la consolle trema appena.
    if (isBack) emit({ type: 'tap', strength: 0.14 });
  };

  const open = (): void => {
    turn = way * TAU;
    spin = 0;
    // Una parola la apre una volta sola: col dito resta indicata anche mentre si legge altro.
    isHeld = isDriven = false;
    owed = 0;
    enter('opening');
    emit({ type: 'sfx', id: 'mode_chaos', gain: 0.75, rate: 0.8 });
    emit({ type: 'impact', strength: 0.5 });
  };

  const rotate = (dt: number): void => {
    const amount = turn * way;
    idle = isHeld || isDriven || owed > 0 ? 0 : idle + dt;
    // Lasciato a metà cade nello scatto più vicino; se nessuno lo riprende torna indietro piano.
    const rest = idle < 2.4 ? Math.round(amount / NOTCH) * NOTCH * way : 0;
    if (reducedMotion) {
      // Niente molle: sta dove lo porta la mano, o già a fine corsa.
      turn = isDriven ? way * TAU : isHeld || owed > 0 ? goal : rest;
      owed = 0;
      return;
    }
    let push = 0;
    if (isHeld) push = (goal - turn) * 70 - spin * 13;
    else if (isDriven) push = (way * 2.6 - spin) * 5;
    else if (owed > 0) {
      // Sei tocchi di fila spingono quanto uno: il volantino pesa uguale, gira solo più a lungo.
      push = clamp(goal - turn, -NOTCH, NOTCH) * 46 - spin * 10;
      if (Math.abs(goal - turn) < 0.03 && Math.abs(spin) < 0.4) owed = 0;
    } else if (idle < 2.4) push = (rest - turn) * 9 - spin * 2.6;
    else push = amount > 0.01 ? (-way * 1.5 - spin) * 3 : -turn * 40 - spin * 12;
    // Il dente dello scatto: oppone resistenza prima, tira dentro dopo.
    push -= Math.sin(turn * 6) * (isHeld ? 5 : 3);
    spin += push * dt;
    turn += spin * dt;
    if (turn * way < 0 && !isHeld && idle < 2.4) spin *= 0.9;
  };

  /** Quanto sono arretrati i battenti, 0-1. */
  let sink = 0;
  const advance = (dt: number): void => {
    age += dt;
    echo -= dt;
    let slide = 0;
    sink = 0;
    if (phase === 'shut') {
      rotate(dt);
      const drawn = (turn * way) / NOTCH;
      for (let i = 0; i < 6; i++) {
        // Lo scatto non è allo stesso angolo nei due versi: altrimenti sul filo batterebbe di continuo.
        if (!isIn[i] && drawn > i + 0.8) throwBolt(i, true);
        else if (isIn[i] && drawn < i + 0.6) throwBolt(i, false);
      }
      if (drawn >= 5.98) open();
    }
    if (phase === 'opening') {
      const t = reducedMotion ? 1 : (age - 0.12) / (TIMES.sink + TIMES.slide);
      const apart = clamp((age - 0.12 - TIMES.sink) / TIMES.slide, 0, 1);
      sink = reducedMotion ? 1 : smooth(clamp((age - 0.12) / TIMES.sink, 0, 1));
      slide = reducedMotion ? 1 : heavy(apart);
      if (apart > 0 && gap === 0) emit({ type: 'sfx', id: 'explode_open', gain: 0.8, rate: 0.62 });
      if (t >= 1) enter('open');
    } else if (phase === 'open') {
      sink = slide = 1;
      if (age > TIMES.open) {
        enter('closing');
        emit({ type: 'sfx', id: 'explode_close', gain: 0.7, rate: 0.62 });
      }
    } else if (phase === 'closing') {
      const total = TIMES.slide * 0.8 + TIMES.sink;
      slide = reducedMotion ? 0 : 1 - heavy(clamp(age / (TIMES.slide * 0.8), 0, 1));
      sink = reducedMotion ? 0 : 1 - smooth(clamp((age - TIMES.slide * 0.8) / TIMES.sink, 0, 1));
      const after = age - total;
      if (after > 0 || reducedMotion) {
        // Chiusa: i chiavistelli rientrano nell'anello in fila e il volantino si riavvolge con loro.
        const shot = reducedMotion ? 6 : Math.floor(after / TIMES.seal);
        for (let i = 5; i >= 0; i--) if (isIn[i] && 5 - i < shot) throwBolt(i, false);
        turn = way * TAU * (1 - smooth(clamp(after / (TIMES.seal * 6 + 0.35), 0, 1)));
        if (after > TIMES.seal * 6 + 0.35 || reducedMotion) {
          turn = spin = goal = idle = 0;
          enter('shut');
        }
      }
    }
    gap = slide * SLIDE;
    gate = clamp(slide * 1.6, 0, 1);
    settle(dt);
  };

  return {
    get phase() {
      return phase;
    },
    get gate() {
      return gate;
    },
    get gap() {
      return gap;
    },
    get drawn() {
      return clamp((turn * way) / NOTCH, 0, 6);
    },
    get isFree() {
      // Oltre metà dell'ultimo scatto la porta si apre da sola, anche se la mano ha già lasciato: non c'è più niente da girare.
      return phase === 'shut' && ((owed > 0 ? goal : turn) * way) / NOTCH < 5.5;
    },
    grab(angle) {
      isHeld = true;
      last = angle;
      goal = turn;
    },
    drag(angle) {
      let delta = angle - last;
      if (delta > Math.PI) delta -= TAU;
      if (delta < -Math.PI) delta += TAU;
      last = angle;
      // Da fermo il primo movimento sceglie il verso: si apre girando da tutte e due le parti.
      if (Math.abs(turn) < 0.12 && Math.abs(goal) < 0.12 && Math.abs(delta) > 0.002) way = Math.sign(delta);
      goal = clamp((goal + delta) * way, -0.12, TAU + 0.2) * way;
    },
    release() {
      isHeld = false;
      owed = 0;
    },
    notch() {
      isHeld = false;
      if (phase !== 'shut') return;
      // I tocchi si sommano: chi batte svelto non deve aspettare che il volantino arrivi allo scatto di prima.
      owed = Math.min(6, Math.max(owed, Math.floor((turn * way) / NOTCH + 0.2)) + 1);
      goal = way * owed * NOTCH;
    },
    drive(isOn) {
      if (isOn && !isDriven && phase === 'shut') emit({ type: 'sfx', id: 'mic_switch', gain: 0.4, rate: 0.7 });
      isDriven = isOn;
    },
    nudge() {
      if (!reducedMotion && phase === 'shut' && !isHeld && Math.abs(turn) < 0.05) spin += way * 1.5;
    },
    startOpen() {
      way = -1;
      turn = way * TAU;
      spin = 0;
      isIn.fill(true);
      door.bolts.fill(1);
      enter('open');
      // Resta aperta solo il tempo del passaggio.
      age = TIMES.open - 0.75;
    },
    reset() {
      phase = 'shut';
      turn = spin = goal = owed = idle = age = gate = gap = 0;
      isHeld = isDriven = false;
      isIn.fill(false);
      speed.fill(0);
      door.bolts.fill(0);
      door.pose(0, 0, REST);
    },
    step(dt) {
      // Le molle sono dure: a passi corti si comportano allo stesso modo su ogni schermo.
      for (let left = dt; left > 1e-5; left -= STEP) advance(Math.min(left, STEP));
      door.pose(gap, sink * SINK, turn + REST * (1 - Math.min(1, Math.abs(turn) / TAU)));
    },
  };
}

/** Angolo del punto toccato attorno al mozzo del volantino, e la sua distanza dal centro. */
export function polar(point: THREE.Vector3, centre: THREE.Vector3): { angle: number; radius: number } {
  return { angle: Math.atan2(point.y - centre.y, point.x - centre.x), radius: Math.hypot(point.x - centre.x, point.y - centre.y) };
}
