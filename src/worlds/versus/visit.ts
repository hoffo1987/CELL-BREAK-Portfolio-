import type * as THREE from 'three/webgpu';
import type { ArtifactEvent, ArtifactRig } from '../../engine/artifacts/types';
import type { WorldFrame } from '../../engine/worlds/types';
import { type Consolle, KEYS } from './consolle';
import type { Hands } from './hands';
import { type Side, SIDES, type VersusState } from './lastra';
import type { Lock } from './lock';
import { isTallView, SHOT_NAMES, type ShotName } from './shots';
import type { DrawerId } from './vault/archive';
import type { Floor } from './vault/floor';
import { ALL_AWAKE, type Tables } from './vault/tables';

/**
 * La visita: il caveau fa la cosa di cui si sta leggendo. Il diaframma si apre, i tasti si accendono, le lastre si scontrano,
 * i tavoli si svegliano, i cassetti escono, la targa gira. Le parole della scheda (`data-cue`) azionano lo stesso meccanismo.
 */

/** Quanto si apre il diaframma mentre si legge del draft, oltre alla posa di riposo. */
const OPENING = 0.66;
/**
 * Cassetti che escono a turno mentre si legge del tabellone: nel tratto che la camera ha davanti, che su un telefono è un altro.
 * Mai due nella stessa colonna a meno di tre file: la lastra che sale da quello sotto passerebbe dentro all'altro.
 */
const OFFERED: Readonly<Record<'wide' | 'tall', readonly DrawerId[]>> = {
  wide: [
    { bank: 1, col: 13, row: 12 },
    { bank: 1, col: 12, row: 10 },
    { bank: 1, col: 11, row: 13 },
    { bank: 1, col: 14, row: 13 },
  ],
  tall: [
    { bank: 1, col: 9, row: 12 },
    { bank: 1, col: 7, row: 10 },
    { bank: 1, col: 5, row: 12 },
    { bank: 1, col: 8, row: 14 },
  ],
};
/** Ogni quanti secondi ne esce uno, e quanto resta fuori: se ne vedono due o tre per volta, e chi rientra ha il tempo di chiudersi. */
const TURN = { every: 1.9, stay: 5.4 } as const;
const turnAt = (seconds: number): number => Math.floor((seconds - 0.4) / TURN.every);
/** E l'onda che percorre l'ala quando si nomina il muro. */
const WAVE: readonly DrawerId[] = Array.from({ length: 7 }, (_, i) => ({ bank: 1, col: 4 + i * 2, row: 7 + (i % 3) }));

/** File di tavoli che si accendono al secondo. */
const PACE = 3.2;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Da quanti secondi si sta davanti a un'inquadratura. */
interface Stay {
  now: number;
  before: number;
}

export interface Visit {
  /** Quanto una lastra è chiamata in causa dalla scheda, 0-1. */
  called: Record<Side, number>;
  /** Quanto la luce di sala si abbassa per lasciar vedere ciò che è acceso di suo, 0-1. */
  readonly hush: number;
  /** La sede nominata dalla scheda, da 1 a 7; 0 = nessuna. */
  readonly seat: number;
  step(frame: WorldFrame): void;
  reset(): void;
}

interface VisitInputs {
  camera: THREE.PerspectiveCamera;
  rig: ArtifactRig;
  state: VersusState;
  lock: Lock;
  hands: Hands;
  consolle: Consolle;
  tables: Tables;
  floor: Floor;
  emit: (event: ArtifactEvent) => void;
  reducedMotion: boolean;
}

export function createVisit({ camera, rig, state, lock, hands, consolle, tables, floor, emit, reducedMotion }: VisitInputs): Visit {
  const stays = Object.fromEntries(SHOT_NAMES.map((name) => [name, { now: 0, before: 0 }])) as Record<ShotName, Stay>;
  const drum = rig.root.getObjectByName('cartiglio')!;
  /** Apertura data da qui al diaframma, e quanta ne serve per aprirlo tutto: andando via si rende, e resta quella scelta con la mano. */
  let given = 0;
  let reach = OPENING;
  /** Da quanti secondi la visita non lo muove: passato il tempo della molla, deve stare dove lo si è lasciato. */
  let still = 0;
  let cue: string | null = null;
  let held = 0;
  /** La sede nominata dalla scheda, da 0 a 6, o -1. */
  let named = -1;
  /** La targa: se deve mostrare il retro, a quanti mezzi giri è chiesta e dove è arrivata. */
  let isBack = false;
  let turns = 0;
  let turned = 0;
  let spin = 0;
  let row = 0;
  /** Qualcuno ha già fatto scontrare le lastre, in questa visita. */
  let isFought = false;
  const lit = new Float32Array(KEYS * 2);
  const called: Record<Side, number> = { rossa: 0, blu: 0 };
  let hush = 0;

  const passed = (name: ShotName, seconds: number): boolean => stays[name].before < seconds && stays[name].now >= seconds;
  /** Ciò che accade un pezzo dopo l'altro. Col movimento ridotto si stacca su una sala dove è già accaduto. */
  const inTurn = (seconds: number): number => (reducedMotion ? 1e-3 : seconds);
  const glow = (partId: string | null, amount: number): void => {
    const part = partId && rig.parts.find(({ id }) => id === partId);
    if (!part) return;
    part.object.traverse((child: THREE.Object3D) => {
      if ('hover' in child.userData) child.userData.hover = amount;
    });
  };

  const readCue = (next: string | null, dt: number): void => {
    if (next !== cue) {
      if (cue === 'serratura') lock.drive(false);
      glow(cue, 0);
      cue = next;
      held = 0;
      named = cue?.startsWith('sede-') ? Number(cue.slice(5)) : -1;
      if (cue === 'serratura') lock.drive(true);
      glow(cue, 1);
      return;
    }
    const before = held;
    held += dt;
    if (cue !== 'muro') return;
    for (let i = 0; i < WAVE.length; i++) if (before < inTurn(i * 0.16 + 1e-3) && held >= inTurn(i * 0.16 + 1e-3)) hands.offer(WAVE[i]!, 1.5);
  };

  const openIris = (dt: number, shot: number): void => {
    const target = cue === 'diaframma' ? 1 : smooth(clamp(shot * 1.25 - 0.15, 0, 1));
    still += dt;
    // Durante la rincorsa dello scontro si apre per conto suo: lì non dice niente.
    if (still > 0.7 && state.charge === 0) {
      // Il respiro lo sposta di meno di mezza tacca: arrotondando alle dodici dell'oggetto si legge l'apertura chiesta.
      if (target === 0 && given === 0) reach = 1 - Math.round(state.iris * 12) / 12;
      // Più chiuso di come lo si è lasciato: l'ha girato una mano. Da lì è suo, e andando via non gli si toglie niente.
      else if (1 - reach + given - state.iris > 0.15) given = reach = 0;
    }
    // A piccoli passi: ogni tacca dell'oggetto fa il suo scatto.
    const want = target * reach;
    if (want === given || (Math.abs(want - given) < 0.02 && target > 0 && target < 1)) return;
    rig.onControlDrag?.('ghiera', (want - given) / 0.8);
    given = want;
    still = 0;
  };

  const lightKeys = (dt: number): void => {
    const stay = stays.sedi;
    for (let i = 0; i < lit.length; i++) {
      const seat = i % KEYS;
      // Leggendo si accendono i blu, uno dopo l'altro, e restano accesi; il tasto nominato si accende da tutti e due i lati.
      const isTold = i >= KEYS && stay.now > inTurn(0.12 + seat * 0.17);
      const target = named === seat ? 1 : isTold && named < 0 ? 0.72 : 0;
      lit[i]! += (target - lit[i]!) * (reducedMotion ? 1 : Math.min(1, dt * (target > lit[i]! ? 16 : 7)));
      consolle.lit[i] = lit[i]!;
    }
    if (reducedMotion) return;
    for (let seat = 0; seat < KEYS; seat++) if (passed('sedi', 0.12 + seat * 0.17)) emit({ type: 'sfx', id: 'dial_click', gain: 0.22, rate: 1.1 + seat * 0.05 });
  };

  const wakeTables = (dt: number, shot: number): void => {
    const stay = stays.tavoli;
    // Appena si va via si spengono, in fretta: la camera gira proprio da quella parte.
    const target = stay.now > inTurn(0.25) && shot > 0.6 ? ALL_AWAKE : 0;
    const speed = target > 0 ? PACE : -12;
    row = reducedMotion ? target : clamp(row + speed * dt, 0, ALL_AWAKE);
    tables.awake.value = row;
    if (reducedMotion) return;
    for (let i = 0; i < 4; i++) if (passed('tavoli', 0.3 + i / PACE)) emit({ type: 'sfx', id: 'mic_switch', gain: 0.5 - i * 0.07, rate: 0.62 - i * 0.03 });
  };

  const turnPlaque = (dt: number): void => {
    // Mentre si legge il registro si gira da sola, mostra il suo retro e torna; la stessa cosa fa sotto il puntatore, e col movimento ridotto solo lì.
    const told = reducedMotion ? 0 : stays.targa.now;
    const wants = (cue === 'targa') !== (told > 0.4 && told < 2.8);
    if (wants !== isBack) {
      isBack = wants;
      turns++;
      emit({ type: 'sfx', id: 'wood_block', gain: 0.35, rate: 0.7 });
    }
    // Un pannello su due perni: arriva, passa oltre di poco e si ferma in battuta.
    if (reducedMotion) turned = turns;
    spin += ((turns - turned) * 62 - spin * 10.5) * dt;
    turned += spin * dt;
    if (Math.abs(turns - turned) + Math.abs(spin) < 1e-3) {
      turns = turned = turns % 2;
      spin = 0;
      if (turned === 0) return;
    }
    drum.rotation.x += turned * Math.PI;
    drum.position.z = Math.abs(Math.sin(drum.rotation.x)) * 0.2;
  };

  return {
    called,
    get hush() {
      return hush;
    },
    get seat() {
      return named + 1;
    },
    step(frame) {
      const { dt, shot, explode } = frame;
      for (const name of SHOT_NAMES) {
        const stay = stays[name];
        const weight = shot(name);
        stay.before = stay.now;
        if (weight > 0.82) stay.now += dt;
        else if (weight < 0.12) stay.now = stay.before = 0;
      }
      readCue(frame.cue, dt);
      openIris(dt, shot('quadrante'));
      lightKeys(dt);
      wakeTables(dt, shot('tavoli'));
      turnPlaque(dt);

      // Uno scontro da solo, se nessuno ha ancora giocato: è la frase che si sta leggendo. Col movimento ridotto parte solo dal tasto.
      if (state.charge > 0) isFought = true;
      if (!reducedMotion && passed('scontro', 0.5) && !isFought && explode < 0.02) rig.onControl('scontro', 'down');
      const offered = OFFERED[isTallView(camera) ? 'tall' : 'wide'];
      const turn = turnAt(stays.muro.now);
      if (!reducedMotion && turn >= 0 && turn !== turnAt(stays.muro.before)) hands.offer(offered[turn % offered.length]!, TURN.stay);
      // Col movimento ridotto restano fuori: un'immagine ferma, finché qualcuno non li chiude.
      if (reducedMotion && passed('muro', 1e-3)) for (const id of offered) hands.offer(id, Infinity);
      if (passed('porta', 0.7) || passed('porta', 5)) lock.nudge();
      if (passed('alto', 0.35)) hands.push(0.34, 0.16);
      const drawn = reducedMotion ? 1 : smooth(clamp((stays.alto.now - 0.2) / 1.5, 0, 1));
      floor.trace(Math.max(clamp((state.iris - 0.42) / 0.5, 0, 1), stays.alto.now > 0 ? drawn : 0));

      const pace = reducedMotion ? 1 : Math.min(1, dt * 8);
      for (const side of SIDES) called[side] += ((cue === side || cue === `lastra-${side}` ? 1 : 0) - called[side]) * pace;
      hush = Math.max(shot('quadrante') * 0.8, shot('sedi') * 0.5);
    },
    reset() {
      for (const name of SHOT_NAMES) stays[name].now = stays[name].before = 0;
      if (cue === 'serratura') lock.drive(false);
      glow(cue, 0);
      cue = null;
      named = -1;
      // L'oggetto è lo stesso anche fuori dal caveau: gli si restituisce il diaframma com'era.
      if (given > 0) rig.onControlDrag?.('ghiera', -given / 0.8);
      given = held = turns = turned = spin = row = 0;
      isFought = isBack = false;
      lit.fill(0);
      consolle.lit.fill(0);
      tables.awake.value = 0;
      called.rossa = called.blu = 0;
      floor.trace(0);
    },
  };
}
