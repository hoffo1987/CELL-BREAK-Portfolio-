import { clamp } from '../../engine/physics';
import type { Calc } from './calcolo';
import { FORM, type Form, PER_STREAMER, PER_WAVE, STREAMERS, STRIPS } from './forme';

/** Durata piena di un cambio di forma, in secondi: i ritardi qui sotto sono tarati su questa. */
export const TRIP = 1.6;
const FEW = 0.004;
/** Chi scorre in fretta ha già passato la forma verso cui si va: la si finisce più svelti, per raggiungerlo. */
const CATCH_UP = 1.8;
/** Quanto si gonfia il fascio a metà strada, in unità del sito. */
export const LIFT = 1.1;

/** A che punto della strada è il punto `s` di una striscia, 0-1: ognuna parte quando tocca a lei, prima la radice e poi la punta. */
export function legOf<N>(m: Calc<N>, seconds: N, lag: N, s: N): N {
  const x = m.once(m.max(m.min(m.div(m.sub(m.sub(seconds, lag), m.mul(s, 0.42)), 0.95), 1), 0));
  return m.once(m.mul(m.mul(x, x, x), m.add(m.mul(x, m.sub(m.mul(x, 6), 15)), 10)));
}

/** La forma più chiamata. */
export function strongest(presence: Float32Array): Form {
  let first = 0;
  for (let form = 1; form < presence.length; form++) if (presence[form]! > presence[first]!) first = form;
  return first as Form;
}

/**
 * Porta il fascio da una forma all'altra. Il fascio conosce due forme per volta: chi scorre sta a metà strada tra due sezioni,
 * e torna indietro se si torna indietro. Se la coppia cambia, prima si arriva alla forma in comune: così non c'è mai uno stacco.
 */
export class Journey {
  from: Form;
  to: Form;
  /** 0 = tutto in `from`, 1 = tutto in `to`. */
  amount = 1;

  constructor(
    start: Form,
    /** Cambia la coppia: qui si preparano le tinte e l'ordine in cui partono le strisce. */
    private readonly onPair: (from: Form, to: Form) => void,
  ) {
    this.from = this.to = start;
    onPair(start, start);
  }

  snap(form: Form): void {
    if (this.from !== form || this.to !== form) this.pair(form, form);
    this.amount = 1;
  }

  private pair(from: Form, to: Form): void {
    this.from = from;
    this.to = to;
    this.onPair(from, to);
  }

  /** `presence[forma]` = quanto quella forma è chiamata adesso: la somma fa 1. `pace` = quante volte più svelto del passo pieno. */
  update(presence: Float32Array, dt: number, pace: number): void {
    const first = strongest(presence);
    let second = first === 0 ? 1 : 0;
    for (let form = 0; form < presence.length; form++) if (form !== first && presence[form]! > presence[second]!) second = form;
    const other = presence[second]! > FEW ? second : first;

    const has = (form: number): boolean => form === this.from || form === this.to;
    let goal: number;
    if (has(first) && has(other)) goal = this.from === this.to ? 1 : presence[this.to]! / (presence[this.from]! + presence[this.to]!);
    else goal = (has(first) ? first : has(other) ? other : this.amount > 0.5 ? this.to : this.from) === this.to ? 1 : 0;
    const step = (dt / TRIP) * pace * (has(first) ? 1 : CATCH_UP);
    this.amount = clamp(goal, this.amount - step, this.amount + step);
    if (goal > 0.999 && this.amount > 0.999) this.amount = 1;
    if (goal < 0.001 && this.amount < 0.001) this.amount = 0;

    // Arrivati a un capo, da lì si riparte verso chi manca.
    const here = this.amount === 1 ? this.to : this.amount === 0 ? this.from : null;
    if (here === null) return;
    const next = first !== here ? first : other;
    if (next === here || (has(next) && this.from !== this.to)) return;
    this.pair(here, next as Form);
    this.amount = 0;
  }
}

/**
 * Ritardo di partenza di ogni striscia, 0-0,22 s. Le vicine partono vicine: a caso, a metà strada il fascio sarebbe un groviglio.
 * `leaf` = pagine già voltate del libro: le strisce che fanno la prima e l'ultima pagina cambiano con quelle.
 */
export function lagOf(form: Form, i: number, leaf: number): number {
  const order =
    form === FORM.righe ? 1 - i / (STRIPS - 1)
    // Un'onda alla volta, tutta intera: sfalsando le strisce di una stessa onda si incrocerebbero le creste.
    : form === FORM.onde ? (Math.floor(i / PER_WAVE) + (i % PER_WAVE) / PER_WAVE / 4) / 4
    // Le sei strisce di una stella filante restano insieme, e ogni stella parte per conto suo.
    : form === FORM.festa ? ((Math.floor(i / PER_STREAMER) * 5) % STREAMERS) / STREAMERS
    : form === FORM.libro ? (((i + leaf) % STRIPS) + STRIPS) % STRIPS / STRIPS
    : i / (STRIPS - 1);
  return order * 0.22;
}
