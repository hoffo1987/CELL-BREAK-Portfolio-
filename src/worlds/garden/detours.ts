import type { WorldFrame } from '../../engine/worlds/types';
import { DETOURS, FRAMINGS, type Layout, type Solved, solve, WHOLE_ISLE } from './shots';
import { CUBE_CUE } from './wire';

/**
 * Le deviazioni: finché la scheda indica una cosa che da lì non si vede bene, la camera esce dall'inquadratura e va a prenderla;
 * quando si smette torna indietro. Si muove come fra due sezioni, girando attorno all'isola: non passa mai dentro ai muri.
 */

export type DetourName = keyof typeof DETOURS | 'cubi';
interface Detour {
  name: DetourName;
  /** L'inquadratura da cui si parte. */
  from: keyof typeof FRAMINGS;
}
export const ROUTES: readonly Detour[] = [
  { name: 'cubi', from: 'chioma' },
  { name: 'piccola', from: 'pagoda' },
  { name: 'gru', from: 'carpe' },
  { name: 'ciliegio', from: 'isolotto' },
  { name: 'pino', from: 'isolotto' },
  { name: 'acero', from: 'isolotto' },
  { name: 'santuario', from: 'isolotto' },
];
const STARTS = ['chioma', 'pagoda', 'carpe', 'isolotto'] as const;

/** Secondi in cui bisogna restare su una parola perché la camera parta: chi scorre ci passa sopra senza volerlo. */
const DWELL = 0.22;
/** Col movimento ridotto la camera non viaggia, stacca: uno stacco non voluto disturba di più, e ci si resta sopra più a lungo. */
const DWELL_STILL = 0.5;
/** Una molla appena smorzata: arriva in poco più di un secondo, senza strappi. */
const [STIFFNESS, DAMPING] = [15, 7.6];

const TURN = Math.PI * 2;
const routeOf = (cue: string | null): number => (cue === null ? -1 : cue.startsWith(CUBE_CUE) ? 0 : ROUTES.findIndex(({ name }) => name === cue));

export class Detours {
  /** Quanto si è dentro a ogni deviazione, e a che velocità. */
  readonly weights = ROUTES.map(() => 0);
  private readonly speeds = ROUTES.map(() => 0);
  private readonly ends: Solved[] = [];
  private readonly starts = new Map<string, Solved>();
  private wanted = -1;
  private held = 0;
  /** La camera è fuori strada, o ci sta tornando. */
  isAway = false;

  constructor(private readonly framed: Readonly<Record<string, Solved>>) {}

  /** Le inquadrature cambiano con l'impaginazione: si rifanno i conti da capo. */
  frame(layout: Layout): void {
    for (const name of STARTS) this.starts.set(name, solve(FRAMINGS[name], layout));
    ROUTES.forEach(({ name, from }, i) => {
      const end = name === 'cubi' ? { ...WHOLE_ISLE } : solve(DETOURS[name], layout);
      // Per la via più corta attorno all'isola.
      const { orbit } = this.starts.get(from)!;
      end.orbit += Math.round((orbit - end.orbit) / TURN) * TURN;
      this.ends[i] = end;
    });
    this.isAway = true;
  }

  update(dt: number, cue: string | null, shot: WorldFrame['shot'], isStill: boolean): void {
    const goal = routeOf(cue);
    this.held = goal === this.wanted ? this.held + dt : 0;
    this.wanted = goal;
    // Si parte solo dall'inquadratura giusta.
    const go = this.held >= (isStill ? DWELL_STILL : DWELL) && goal >= 0 && shot(ROUTES[goal]!.from) > 0.6 ? goal : -1;
    let most = 0;
    for (let i = 0; i < ROUTES.length; i++) {
      const end = i === go ? 1 : 0;
      this.speeds[i]! += ((end - this.weights[i]!) * STIFFNESS - this.speeds[i]! * DAMPING) * dt;
      this.weights[i]! = isStill ? end : Math.max(0, this.weights[i]! + this.speeds[i]! * dt);
      most = Math.max(most, this.weights[i]!);
    }
    if (most < 0.0005 && !this.isAway) return;
    this.isAway = most >= 0.0005;
    for (const name of STARTS) this.steer(name);
  }

  /** Quanto si è usciti da un'inquadratura, da 0 a 1. */
  away(name: string): number {
    let sum = 0;
    for (let i = 0; i < ROUTES.length; i++) if (ROUTES[i]!.from === name) sum += this.weights[i]!;
    return Math.min(1, sum);
  }

  reset(): void {
    this.weights.fill(0);
    this.speeds.fill(0);
    this.isAway = true;
    this.wanted = -1;
  }

  /** Scrive la media pesata nell'inquadratura che si sta già usando. */
  private steer(name: (typeof STARTS)[number]): void {
    const to = this.framed[name]!;
    let rest = 1;
    for (let i = 0; i < ROUTES.length; i++) if (ROUTES[i]!.from === name) rest -= this.weights[i]!;
    const look = to.look as [number, number, number];
    look[0] = look[1] = look[2] = to.orbit = to.elevation = to.distance = to.fov = to.roll = 0;
    add(to, this.starts.get(name)!, rest);
    for (let i = 0; i < ROUTES.length; i++) if (ROUTES[i]!.from === name) add(to, this.ends[i]!, this.weights[i]!);
  }
}

function add(to: Solved, from: Solved, weight: number): void {
  const look = to.look as [number, number, number];
  for (let i = 0; i < 3; i++) look[i]! += from.look[i]! * weight;
  to.orbit += from.orbit * weight;
  to.elevation += from.elevation * weight;
  to.distance += from.distance * weight;
  to.fov += from.fov * weight;
  to.roll += from.roll * weight;
}
