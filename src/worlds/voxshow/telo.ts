import * as THREE from 'three/webgpu';
import { positionWorld, step, uniform, uv, vec4 } from 'three/tsl';
import type { ProjectEntry } from '../../types/project';
import type { FloatNode, Vec2Node, Vec4Node } from '../../engine/worlds/types';
import { ASPECT, Film, type FilmCut, projected } from './film';
import { SCREEN } from './hall';
import { bands, credits, LANES, leader, LOOP, meter, type Picture, PLAYHEAD, PREVIEW, ROWS, signals, stills, tracks } from './programs';
import { GAP, MEASURES, paintCredits, paintLeader, paintMeter, paintTracks } from './prints';
import { paintCutouts } from './cutouts';
import type { Puppets } from './puppets';

/** Il telo: decide che cosa si proietta, come si passa da un programma all'altro e quanta luce ne arriva in sala. */

/** In ordine di lettura: andando avanti la pellicola sale, tornando indietro scende. */
const ORDER = ['film', 'foto', 'aderenza', 'conto', 'montaggio', 'tinte', 'coda'] as const;
export type ProgramName = (typeof ORDER)[number];

/** Tempi del gioco: la barra attraversa, poi il cerchio si chiude. */
export const STREAMER = 0.44;
export const PUNCH = 0.32;
/** Secondi per ogni numero della coda. */
const COUNT = 0.82;
/** Il film montato, dopo la coda: inquadratura, battuta, durata. */
const ACTS: readonly { cut: FilmCut; line: number; seconds: number }[] = [
  { cut: 'marta', line: 0, seconds: 3.3 },
  { cut: 'leo', line: 1, seconds: 3.4 },
  { cut: 'luce', line: 2, seconds: 4.6 },
];
/** Quanto dura lo scatto della pellicola da un programma all'altro. */
const PULL = 0.4;
/** Le parole di «Proiezione»: a che secondo dello spettacolo si salta. Da fermi se ne vede un fotogramma solo, scelto bene. */
const MOMENTS: Readonly<Record<string, { from: number; still: number }>> = {
  conto: { from: 0, still: COUNT * 0.4 },
  barra: { from: COUNT * 3 - STREAMER - 0.12, still: COUNT * 3 - STREAMER * 0.45 },
  sottotitoli: { from: COUNT * 3 + 0.3, still: COUNT * 3 + 1.2 },
};
/** Col movimento ridotto i titoli non scorrono: sono cartelli fermi che si danno il cambio, uno ogni tanti secondi. */
const CARD_TIME = 7;
/** Dove deve stare la linea del tempo perché il cartellino che manca sia in mezzo al quadro. */
const TO_GAP = GAP.x - LANES.span * 0.42;
const onLoop = (x: number): number => ((x % LOOP) + LOOP) % LOOP;
/** Quanto è forte una voce tra due punti del giro (0-1), a memoria di come sono disegnate le onde. */
const talk = (at: number, from: number, to: number, beat: number): number => (at > from && at < to ? 0.55 + 0.35 * beat : 0.06);

/** Colore medio, a sinistra e a destra, delle tre schermate vere. */
const STILL_TINTS = [
  [[0.156, 0.061, 0.025], [0.098, 0.059, 0.038]],
  [[0.217, 0.134, 0.084], [0.137, 0.077, 0.049]],
  [[0.036, 0.034, 0.036], [0.036, 0.028, 0.021]],
].map((pair) => pair.map(([r, g, b]) => new THREE.Color(r, g, b)));

const TEAL = new THREE.Color('#8FB4B8');
const DUSK = new THREE.Color('#F2BE86');
const LAMPLIGHT = new THREE.Color('#FFE9C8');
const NIGHT = new THREE.Color('#48626E');
const BROWN = new THREE.Color('#B98B58');
const SKY = new THREE.Color('#8CC7EE');

interface Program {
  mesh: THREE.Mesh;
  /** Avanza e scrive in `left` e `right` la luce che manda in sala: colore per forza. */
  play(dt: number): void;
  start?(): void;
}

interface TeloOptions {
  project: ProjectEntry;
  puppets: Puppets;
  reducedMotion: boolean;
  /** Le schermate del progetto, nell'ordine della scheda. */
  photos: readonly THREE.Texture[];
}

export class Telo {
  readonly group = new THREE.Group();
  /** Luce che esce dalle due metà del telo, già moltiplicata per la sua forza. */
  readonly left = new THREE.Color();
  readonly right = new THREE.Color();
  /** Secondi di film passati: la bobina, girata a mano, li manda avanti o indietro. */
  reel = 24;
  /** Velocità della pellicola, 1 = normale. */
  speed = 1;
  /** 0 = la macchina è spenta e il telo è buio. */
  power = 1;
  /** Quale schermata vera si sta guardando. */
  still = 0;
  /** Lo spostamento della tua traccia, mentre la mano la tiene. */
  drag: number | null = null;
  /** Il montaggio scorre da solo, e la mano gli dà una spinta. */
  push = 0;

  private readonly film: Film;
  private readonly programs: Record<ProgramName, Program>;
  private readonly signal: ReturnType<typeof signals>;
  private readonly fit: ReturnType<typeof meter>;
  private readonly cutting: ReturnType<typeof tracks>;
  private readonly tints: ReturnType<typeof bands>;
  private readonly preview: THREE.Mesh;
  private readonly shadow: THREE.Mesh;
  private readonly trash: { dispose(): void }[] = [];
  private readonly time = uniform(0);
  private readonly tick = uniform(0);
  private readonly lamp = uniform(1);
  private current: ProgramName = 'film';
  private previous: ProgramName | null = null;
  private pull = 1;
  private direction = 1;
  /** Secondi dall'inizio della proiezione, -1 = il film gira senza coda e senza sottotitoli. */
  private showtime = -1;
  /** Secondi dall'inizio del segnale di registrazione, -1 = nessuno. */
  private cueing = -1;
  private flash = 0;
  private seconds = 0;
  /** La parola della scheda che adesso indica qualcosa sul telo. */
  private word: string | null = null;
  /** Quanto la tua voce combacia: serve alla scheda e ai suoni. */
  private fitness = 0;

  constructor(private readonly options: TeloOptions) {
    const { project, puppets, photos } = options;
    const keep = <T extends { dispose(): void }>(thing: T): T => {
      this.trash.push(thing);
      return thing;
    };
    const atlas = keep(paintCutouts());
    const leaderPrint = keep(paintLeader());
    this.film = new Film(atlas);
    const at = uv() as unknown as Vec2Node;
    const plane = keep(new THREE.PlaneGeometry(SCREEN.w, SCREEN.h));
    /** Un fotogramma sul telo: scorrendo fuori dal riquadro sparisce dietro la maschera. */
    const slide = (picture: Picture, grain: number, order: number): THREE.Mesh => {
      const material = keep(new THREE.MeshBasicNodeMaterial());
      material.colorNode = vec4(projected(picture(at), at, this.tick as unknown as FloatNode, grain).mul(this.lamp), 1);
      const y = positionWorld.y.sub(SCREEN.y).abs();
      material.maskNode = step(y, SCREEN.h / 2 + 0.01).greaterThan(0.5) as unknown as THREE.Node<'bool'>;
      const mesh = new THREE.Mesh(plane, material);
      mesh.renderOrder = order;
      this.group.add(mesh);
      return mesh;
    };

    const picture = this.film.picture();
    this.signal = signals(leaderPrint);
    const count = leader(leaderPrint, this.signal.rec as unknown as FloatNode);
    const fit = (this.fit = keep(meter(keep(paintMeter()))));
    const cutting = (this.cutting = tracks(keep(paintTracks())));
    const tints = (this.tints = bands());
    const titles = paintCredits(project);
    const roll = credits(keep(titles.map), atlas, this.time as unknown as FloatNode);
    const frames = stills(photos);

    this.programs = {
      film: { mesh: slide((q) => picture(q).mul(1.12) as unknown as ReturnType<Picture>, 1, 0), play: () => this.lightOfFilm(1) },
      foto: {
        mesh: slide(frames.picture, 0.4, 0),
        play: (dt) => {
          const { frame } = frames;
          const step = this.options.reducedMotion ? 1 : Math.min(1, dt * 11);
          frame.value += (this.still - frame.value) * step;
          if (Math.abs(this.still - frame.value) < 0.002) frame.value = this.still;
          const i = Math.min(1, Math.floor(frame.value));
          const now = STILL_TINTS[i]!;
          const next = STILL_TINTS[i + 1]!;
          this.left.copy(now[0]!).lerp(next[0]!, frame.value - i).multiplyScalar(4.6);
          this.right.copy(now[1]!).lerp(next[1]!, frame.value - i).multiplyScalar(4.6);
        },
      },
      aderenza: { mesh: slide(fit.picture, 0.5, 0), start: () => (this.seconds = 0), play: (dt) => this.playFit(dt) },
      conto: {
        mesh: slide(count.picture, 0.6, 0),
        play: () => {
          count.count.value = Math.max(0.0001, 3 - Math.max(0, this.showtime) / COUNT);
          const beat = 1 - ((Math.max(0, this.showtime) / COUNT) % 1);
          this.left.copy(BROWN).multiplyScalar(0.2 + beat * 0.07);
          this.right.copy(this.left);
        },
      },
      montaggio: {
        mesh: slide(cutting.picture, 0.45, 0),
        // Si arriva con le voci ancora mescolate: separarle è la prima cosa che si vede.
        start: () => (this.seconds = this.push = cutting.split.value = 0),
        play: (dt) => this.playCutting(dt),
      },
      tinte: {
        mesh: slide(tints.picture, 0.7, 0),
        play: (dt) => {
          if (!this.options.reducedMotion) tints.phase.value += dt * (this.word === 'colore' ? 0.2 : 0.052);
          tints.average(0.24, this.left);
          tints.average(0.76, this.right);
          this.left.multiplyScalar(1.7);
          this.right.multiplyScalar(1.7);
        },
      },
      coda: {
        mesh: slide(roll.picture, 0.5, 0),
        start: () => {
          this.seconds = 0;
          roll.scroll.value = 0.42;
        },
        play: (dt) => {
          const next = roll.scroll.value + dt * 0.075;
          const card = titles.cards[Math.floor(this.seconds / CARD_TIME) % titles.cards.length]!;
          roll.scroll.value = this.options.reducedMotion ? card : next > 2.75 ? 0.3 : next;
          this.left.copy(NIGHT).multiplyScalar(0.34 + 0.12 * Math.abs(Math.sin(this.time.value * 0.5)));
          this.right.copy(NIGHT).lerp(DUSK, 0.35).multiplyScalar(0.32);
        },
      },
    };

    // Nella sala montaggio il film si rivede in piccolo: è lo stesso, su un altro rettangolo.
    this.preview = new THREE.Mesh(plane, this.programs.film.mesh.material);
    this.preview.scale.setScalar(PREVIEW.w);
    this.preview.position.set((PREVIEW.x - 0.5) * SCREEN.w, (PREVIEW.y - 0.5) * SCREEN.h, 0.02);
    this.programs.montaggio.mesh.add(this.preview);

    const front = (node: Vec4Node, order: number): THREE.Mesh => {
      const material = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
      material.colorNode = vec4(node.rgb, 1);
      material.opacityNode = node.a;
      const mesh = new THREE.Mesh(plane, material);
      mesh.position.z = 0.02 * order;
      mesh.renderOrder = order;
      this.group.add(mesh);
      return mesh;
    };
    front(this.signal.node(at), 2);
    this.shadow = front(puppets.shade(at), 3);
    this.group.position.set(0, SCREEN.y, SCREEN.z);
  }

  /** Il programma sul telo adesso. */
  get name(): ProgramName {
    return this.current;
  }

  /** 0-1: quanto la tua traccia sta sull'originale. */
  get match(): number {
    return this.fitness;
  }

  /** Di quanto è fuori posto adesso, in frazioni di battuta. */
  get shift(): number {
    return this.fit.slip.value;
  }

  /** Mette in macchina un programma. `proiezione` = la coda col conto alla rovescia, poi il film con i sottotitoli. */
  show(name: ProgramName | 'proiezione'): boolean {
    const isShow = name === 'proiezione';
    if (isShow === this.showtime >= 0 && (isShow || name === this.current)) return false;
    const wasShow = this.showtime >= 0;
    this.showtime = isShow ? 0 : -1;
    if (!isShow) {
      this.film.show('largo');
      this.signal.caption.value = 0;
      this.signal.bar.value = -1;
    }
    // Finita la proiezione si resta sul film: non c'è niente da cambiare.
    if (wasShow && name === this.current) return false;
    this.load(isShow ? 'conto' : name);
    return true;
  }

  /** Dal conto al film, a tempo con la barra. */
  private load(name: ProgramName, isCut = false): void {
    if (name === this.current) return;
    if (this.previous) this.programs[this.previous].mesh.visible = false;
    this.previous = this.current;
    this.current = name;
    this.direction = ORDER.indexOf(name) > ORDER.indexOf(this.previous) ? 1 : -1;
    this.pull = isCut || this.options.reducedMotion ? 1 : 0;
    this.programs[name].start?.();
    this.settle();
  }

  /** Mostra solo ciò che si vede: gli altri programmi non costano niente. */
  private settle(): void {
    const isMoving = this.pull < 1;
    for (const name of ORDER) this.programs[name].mesh.visible = name === this.current || (isMoving && name === this.previous);
    const t = this.pull;
    // La pellicola arriva, sorpassa di un filo e torna in finestrella.
    const eased = t >= 1 ? 1 : 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
    const height = SCREEN.h * 1.03;
    this.programs[this.current].mesh.position.y = (eased - 1) * height * this.direction;
    if (isMoving && this.previous) this.programs[this.previous].mesh.position.y = eased * height * this.direction;
    if (!isMoving) this.previous = null;
  }

  /** Una parola della scheda indica qualcosa sul telo: si salta lì, si accende quella traccia, si toglie la scala. */
  point(word: string | null): void {
    const { cutting, tints, options } = this;
    this.word = word;
    const moment = word && this.showtime >= 0 ? MOMENTS[word] : undefined;
    if (moment) this.showtime = options.reducedMotion ? moment.still : moment.from;
    const row = word ? ROWS[word] : undefined;
    if (row) {
      cutting.band.value.x = row[0];
      cutting.band.value.y = row[1];
    }
    if (word === 'taglio') cutting.cut.value.set(onLoop(cutting.scroll.value + PLAYHEAD * LANES.span), 0, options.reducedMotion ? 0 : 1);
    else if (word === 'voci') cutting.split.value = 0;
    else if (word === 'claude') cutting.carry.value = 0;
    else if (word === 'colore' && options.reducedMotion) tints.phase.value += 0.25;
  }

  /** La barra e il cerchio di chi sta per registrare. */
  cue(isOn: boolean): void {
    this.cueing = isOn && !this.options.reducedMotion ? 0 : -1;
  }

  /** Il segnale di attacco sta ancora passando. */
  get isCueing(): boolean {
    return this.cueing >= 0;
  }

  reset(): void {
    this.showtime = this.cueing = -1;
    this.flash = this.push = 0;
    this.speed = this.power = 1;
    this.drag = this.word = null;
    this.previous = null;
    this.current = 'film';
    this.pull = 1;
    this.film.show('largo');
    this.signal.caption.value = this.signal.rec.value = this.signal.punch.value = 0;
    this.signal.bar.value = -1;
    this.fit.scale.value = 1;
    this.cutting.cut.value.set(0, 0, 0);
    this.cutting.band.value.z = 0;
    this.settle();
  }

  /** `rec` 0-1 = si registra. */
  update(dt: number, time: number, rec: number): void {
    const { signal, options } = this;
    const { reducedMotion } = options;
    if (!reducedMotion) {
      this.time.value = time;
      this.tick.value = Math.floor(time * 12) % 512;
      this.reel += dt * this.speed;
    }
    this.seconds += dt;
    if (this.pull < 1) {
      this.pull = Math.min(1, this.pull + dt / PULL);
      this.settle();
    }

    // Segnali: prima quello di chi registra, poi quello della proiezione.
    let bar = -1;
    let punch = 0;
    if (this.cueing >= 0) {
      this.cueing += dt;
      if (this.cueing < STREAMER) bar = this.cueing / STREAMER;
      else punch = Math.max(0, 1 - (this.cueing - STREAMER) / PUNCH);
      if (this.cueing > STREAMER + PUNCH) this.cueing = -1;
    }
    let caption = 0;
    let line = 0;
    if (this.showtime >= 0) {
      if (!reducedMotion) this.showtime += dt;
      const attack = this.showtime - COUNT * 3 + STREAMER;
      if (attack < 0) this.load('conto', true);
      else if (attack < STREAMER) bar = attack / STREAMER;
      else {
        const act = this.showtime - COUNT * 3;
        punch = Math.max(punch, 1 - act / PUNCH);
        this.load('film', true);
        let from = 0;
        let isOver = true;
        for (const { cut, line: words, seconds } of ACTS) {
          if (act >= from && act < from + seconds) {
            if (this.film.current !== cut) this.film.show(cut);
            const t = act - from;
            caption = Math.min(1, Math.max(0, t - 0.35) * 8, Math.max(0, seconds - 0.45 - t) * 8);
            line = words;
            isOver = false;
          }
          from += seconds;
        }
        if (isOver) {
          this.showtime = 0;
          this.film.show('largo');
        }
      }
    }
    signal.bar.value = bar;
    signal.punch.value = reducedMotion ? 0 : punch;
    signal.rec.value = rec;
    signal.caption.value = caption;
    signal.line.value = line;
    this.flash = Math.max(punch * 0.4, bar >= 0 ? 0.12 : 0);

    // L'arco prende luce con un guizzo, non in dissolvenza.
    this.lamp.value = this.power * (this.power > 0.97 ? 1 : 0.86 + 0.14 * Math.sin(time * 41));
    this.film.update(dt, this.reel);
    this.shadow.visible = !options.puppets.isGone;
    this.programs[this.current].play(dt);
    // La luce che parte dal telo: registrando si abbassa, col cerchio lampeggia appena.
    const dim = 1 - rec * 0.5;
    this.left.multiplyScalar(dim).lerp(LAMPLIGHT, this.flash * 0.5);
    this.right.multiplyScalar(dim).lerp(LAMPLIGHT, this.flash * 0.5);
  }

  /** Il tramonto sta a sinistra, il mare e il faro a destra. */
  private lightOfFilm(power: number): void {
    const { sweep } = this.film;
    this.left.copy(TEAL).lerp(DUSK, 0.58 + sweep * 0.1);
    this.right.copy(TEAL).lerp(DUSK, 0.3 + sweep * 0.3);
    this.left.multiplyScalar((0.95 + sweep * 0.1) * power);
    this.right.multiplyScalar((0.9 + sweep * 0.22) * power);
  }

  /** Una misura alla volta la tua voce va a posto, e l'indice sale. */
  private playFit(dt: number): void {
    const { fit, slip, score, head, scale } = this.fit;
    const { reducedMotion } = this.options;
    const focus = MEASURES.indexOf(this.word as (typeof MEASURES)[number]);
    const isAlone = focus >= 0;
    const CYCLE = 10.5;
    const t = reducedMotion ? 6 : this.seconds % CYCLE;
    const value = fit.value;
    const isHeld = this.drag !== null;
    const ease = Math.min(1, dt * 7);
    for (let i = 0; i < 4; i++) {
      const goal = isAlone ? (i === focus ? 1 : 0) : isHeld ? 1 : t > 0.9 + i * 1.05 && t < CYCLE - 0.9 ? 1 : 0;
      const now = value.getComponent(i);
      value.setComponent(i, reducedMotion ? goal : now + (goal - now) * ease);
    }
    const drift = isAlone ? 0 : t > 0.9 && t < CYCLE - 0.9 ? 0 : 0.1;
    const wanted = this.drag ?? drift;
    slip.value += (wanted - slip.value) * (reducedMotion ? 1 : Math.min(1, dt * (isHeld ? 18 : 8)));
    const aligned = Math.exp(-((slip.value / 0.045) ** 2));
    const measures = value.x * 0.25 * aligned + (value.y + value.z + value.w) * 0.25 * (0.35 + 0.65 * aligned);
    score.value += (measures - score.value) * Math.min(1, dt * 6);
    this.fitness = score.value;
    const wantsScale = this.word === 'tolto' ? 0 : 1;
    scale.value = reducedMotion ? wantsScale : scale.value + (wantsScale - scale.value) * Math.min(1, dt * 7);
    head.value = 131 / 1024 + (reducedMotion ? 0.5 : (this.seconds * 0.24) % 1) * 0.7;
    this.left.copy(DUSK).lerp(SKY, 0.35).multiplyScalar(0.4);
    this.right.copy(DUSK).lerp(SKY, 0.2).multiplyScalar(0.3 + score.value * 0.16);
  }

  /** Le tracce scorrono sotto la testina; ogni giro arriva Claude col cartellino che mancava. */
  private playCutting(dt: number): void {
    const { scroll, carry, levels, split, cut, band } = this.cutting;
    const { reducedMotion } = this.options;
    const soon = reducedMotion ? 1 : Math.min(1, dt * 9);
    this.push *= Math.exp(-dt * 2.4);
    let isThere = true;
    if (this.word === 'claude') {
      // La linea del tempo corre fino al buco e lì aspetta, così si vede chi lo riempie.
      const left = onLoop(TO_GAP - scroll.value + LOOP / 2) - LOOP / 2;
      scroll.value = onLoop(scroll.value + left * soon);
      isThere = Math.abs(left) < 30;
    } else scroll.value = onLoop(scroll.value + dt * ((reducedMotion ? 0 : 96) + this.push));
    // Il cartellino manca finché il suo posto non è entrato in quadro.
    const isNear = isThere && onLoop(GAP.x - scroll.value) < 860;
    carry.value = reducedMotion ? 1 : isNear ? Math.min(1, carry.value + dt / 1.7) : 0;
    if (this.seconds > 0.5 || reducedMotion) split.value += (1 - split.value) * (soon * 0.6 + 0.4 * Number(reducedMotion));
    cut.value.y += ((this.word === 'taglio' ? 15 : 0) - cut.value.y) * soon;
    cut.value.z *= Math.exp(-dt * 7);
    band.value.z += ((this.word && ROWS[this.word] ? 1 : 0) - band.value.z) * soon;
    // I livelli seguono le onde sotto la testina: due voci che si alternano.
    const at = onLoop(scroll.value + PLAYHEAD * LANES.span) / LOOP;
    const beat = reducedMotion ? 0.5 : Math.abs(Math.sin(this.seconds * 11) * Math.sin(this.seconds * 4.3));
    const marta = Math.max(talk(at, 0.02, 0.13, beat), talk(at, 0.23, 0.355, beat), talk(at, 0.537, 0.625, beat), talk(at, 0.84, 0.97, beat));
    const leo = Math.max(talk(at, 0.146, 0.22, beat), talk(at, 0.37, 0.517, beat), talk(at, 0.635, 0.8, beat));
    levels.value.x += (marta - levels.value.x) * Math.min(1, dt * 14);
    levels.value.y += (leo - levels.value.y) * Math.min(1, dt * 14);
    this.lightOfFilm(0.42);
  }

  dispose(): void {
    for (const thing of this.trash) thing.dispose();
  }
}

/** Da un punto della sala alle coordinate del telo: x con lo zero al centro, y 0-1. Falso se cade fuori. */
export function onTelo(ray: THREE.Ray, offsetX: number, out: { x: number; y: number }): boolean {
  const { origin, direction } = ray;
  if (direction.z >= -0.0001) return false;
  const t = (SCREEN.z - origin.z) / direction.z;
  if (t < 0) return false;
  out.x = (origin.x + direction.x * t - offsetX) / SCREEN.h;
  out.y = (origin.y + direction.y * t - SCREEN.y) / SCREEN.h + 0.5;
  return Math.abs(out.x) < ASPECT / 2 && out.y > 0 && out.y < 1;
}
