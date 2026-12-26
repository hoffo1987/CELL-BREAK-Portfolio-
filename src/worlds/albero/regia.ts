import * as THREE from 'three/webgpu';
import type { WorldShot } from '../../engine/worlds/types';
import { Molla } from './molla';
import { DIRECTIONS, type ShotName, SHOTS } from './piani';
import type { Ripresa } from './ripresa';

/** La regia: mescola le inquadrature in cui ci si trova e, arrivati in certi posti, fa partire da sola ciò che la scheda sta raccontando. */

const DEG = Math.PI / 180;
/** Verso dove si vede il sole, da gradi a direzione sul set. */
const heading = (azimuth: number, elevation: number, out: THREE.Vector3): THREE.Vector3 =>
  out.set(Math.sin(azimuth * DEG) * Math.cos(elevation * DEG), Math.sin(elevation * DEG), -Math.cos(azimuth * DEG) * Math.cos(elevation * DEG));

/** Lo scambio dei due soggetti, anche a metà strada. */
const flip = (focus: number, by: number): number => focus + by - 2 * focus * by;

/** Di quanti gradi scende il sole col suo comando, e di quanto avanza l'ora: da 5,4 a 3,1 gradi, come nella ripresa. */
export const SUNSET = { drop: 2.3, hour: 0.5 };
/** Dove il fuoco corre da solo dal primo soggetto al secondo, e dopo quanti secondi: il tempo di leggere la prima frase, o di guardare il ciak. */
const PULL_AFTER: Partial<Record<ShotName, number>> = { fuoco: 1.5, crepuscolo: 6 };
/** Rapidità della mano sulla ghiera, 1/s. */
export const PULL_RATE = 3.7;
/** Quella del ritorno sul ciak: al colpo il fuoco dev'essere già lì. */
const SNAP_RATE = 11;
/** Quanto si aspetta, arrivati, prima della raffica. */
const GUST_AFTER = 0.7;
/** Dove il vento torna da solo, ogni tanti secondi. */
const GUST_EVERY: Partial<Record<ShotName, number>> = { raffica: 12, foglie: 9, vento: 11 };
/** Dove si vede il campo intero il fronte parte da più lontano, tanti secondi prima: entra dal bordo del quadro invece di nascerci in mezzo. */
const GUST_LEAD: Partial<Record<ShotName, number>> = { raffica: 1.4, vento: 1 };

export class Regia {
  /** L'inquadratura in cui si è per più di metà. */
  closest: ShotName | null = null;
  /** Quanto si è lontani dal riposo, 0-1. */
  away = 0;
  hour = 0;
  /** Logaritmo del diaframma, già pesato. */
  stops = 0;
  scatter = 0;
  /** Quanto tira il vento tra una raffica e l'altra. */
  breeze = 0;
  /** Esposizione, già pesata: a riposo vale 1. */
  gain = 1;
  /** Quanto la camera si è sporta col puntatore: ciò che avanza dai suoi angoli tolte le pose. */
  readonly sway = { x: 0, y: 0 };
  /** Direzione del sole, da normalizzare. */
  readonly sun = new THREE.Vector3();
  readonly bounce = new THREE.Vector4();
  /** 0 = primo soggetto, 1 = secondo: il comando dell'oggetto, contato da quando si è arrivati qui, e girato quando il fuoco corre da solo. */
  focus = 0;
  /** Il soggetto nominato dalla scheda o toccato dalla mano: vince lui. */
  wish: 0 | 1 | null = null;
  /** Quanto far scendere il sole oltre al suo comando, 0-1. */
  dip = 0;
  /** Di quanto lo abbassano la mano oltre la fine del comando e il cursore del monitor, in corse del comando: fino all'orizzonte. */
  lower = 0;
  private readonly pull = new Molla(PULL_RATE);
  /** Com'era il comando arrivando: ogni inquadratura si apre sul suo primo soggetto, qualunque cosa si sia toccata prima. */
  private found = 0;
  private readonly undo = new Molla(PULL_RATE);
  /** Secondi da quando si è arrivati nell'inquadratura di adesso. */
  stay = 0;
  private lastGust = -99;
  private last: ShotName | null = null;
  private readonly point = new THREE.Vector3();

  constructor(
    private readonly shots: Readonly<Record<ShotName, WorldShot>>,
    private readonly state: Ripresa,
    private readonly isCalm: boolean,
    private readonly on: { cut(): void; gust(): void; pull(): void },
  ) {}

  read(dt: number, shot: (name: string) => number, kept: number, camera: THREE.Camera): void {
    const { sun, bounce, sway, point } = this;
    const sunk = Math.min(1, this.state.sun + this.dip) + this.lower;
    this.closest = null;
    this.away = this.hour = this.stops = this.scatter = this.breeze = 0;
    this.gain = 1;
    sway.x = camera.rotation.y;
    sway.y = -camera.rotation.x;
    sun.set(0, 0, 0);
    bounce.set(0, 0, 0, 0);
    let full = 0;
    for (const name of SHOTS) {
      const w = shot(name) * kept;
      if (w === 0) continue;
      if (w > 0.5) this.closest = name;
      full = Math.max(full, w);
      const plan = this.shots[name];
      const take = DIRECTIONS[name];
      this.away += w;
      sway.x -= (plan.orbit ?? 0) * w;
      sway.y -= (plan.elevation ?? 0) * w;
      this.hour += Math.min(3, take.hour + sunk * SUNSET.hour) * w;
      this.stops += Math.log(take.stop) * w;
      this.scatter += (take.scatter ?? 0) * w;
      this.breeze += (take.breeze ?? 0) * w;
      this.gain += ((take.gain ?? 1) - 1) * w;
      sun.addScaledVector(heading(take.sun[0], take.sun[1] - sunk * SUNSET.drop, point), w);
      if (!take.bounce) continue;
      const strength = take.bounce[2] * w;
      heading(take.bounce[0], take.bounce[1], point);
      bounce.x += point.x * strength;
      bounce.y += point.y * strength;
      bounce.z += point.z * strength;
      bounce.w += strength;
    }
    this.act(dt, full);
  }

  /** Il fuoco parte adesso verso il secondo soggetto, senza aspettare il suo momento. */
  hurry(): void {
    this.stay = Math.max(this.stay, (this.closest && PULL_AFTER[this.closest]) ?? 0);
  }

  /** Con quanti secondi di anticipo parte il fronte, visto da qui. */
  get lead(): number {
    return (this.closest && GUST_LEAD[this.closest]) ?? 0;
  }

  /** Il mondo si chiude: la prossima visita comincia da capo. */
  reset(): void {
    this.last = null;
    this.stay = 0;
    this.found = 0;
    this.pull.set(0);
    this.undo.set(0);
  }

  /** Il fuoco torna di scatto sul primo soggetto, e il suo tempo ricomincia. */
  recall(): void {
    this.stay = 0;
    this.pull.rate = SNAP_RATE;
  }

  /** Le azioni che partono da sole. Ferme per chi ha chiesto meno movimento: lì il fuoco è già sull'ulivo. */
  private act(dt: number, full: number): void {
    const { closest, state, isCalm, on } = this;
    if (closest !== this.last) {
      this.last = closest;
      this.found = closest && state.focus > 0.5 ? 1 : 0;
      this.stay = 0;
      this.lastGust = -99;
      this.pull.rate = PULL_RATE;
      on.cut();
    }
    if (full > 0.9) this.stay += dt;
    const after = closest ? PULL_AFTER[closest] : Infinity;
    let isPulled = after !== undefined && (isCalm ? closest === 'fuoco' : this.stay > after);
    const { pull, undo } = this;
    if (after !== undefined && this.wish !== null) isPulled = (this.wish === 1) !== flip(state.focus, this.found) > 0.5;
    if (isPulled) pull.rate = PULL_RATE;
    if (isPulled && pull.value === 0 && !isCalm) on.pull();
    if (isCalm) {
      pull.set(isPulled ? 1 : 0);
      undo.set(this.found);
    } else {
      pull.toward(isPulled ? 1 : 0, dt);
      undo.toward(this.found, dt);
    }
    this.focus = flip(flip(state.focus, undo.value), pull.value);

    const every = closest && GUST_EVERY[closest];
    if (!every || isCalm || this.stay < GUST_AFTER || this.stay - this.lastGust < every || state.age < 5) return;
    this.lastGust = this.stay;
    on.gust();
  }
}
