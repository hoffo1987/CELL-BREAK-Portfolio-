import * as THREE from 'three/webgpu';
import { vec4 } from 'three/tsl';
import type { SfxId } from '../../data/audioManifest';
import { REST_TAN } from '../../engine/rest';
import type { World, WorldContext, WorldFactory, WorldFrame, WorldShot } from '../../engine/worlds/types';
import { freeArea } from '../freeArea';
import { Atlas } from './atlas';
import { type HandHost, PaperHand } from './hand';
import { Hits, wordCut } from './hits';
import { createInks } from './ink';
import { Layout } from './layout';
import { paintPower, paintWords, SHEET, type WordId } from './letters';
import { easeOutExpo, FLOOR, PANELS, SHAPE } from './page';
import { bands, ORDER, type Page, type PageId, PAGES, REHEARSAL, strips } from './pages';
import { createPaper } from './paper';
import { Plates } from './plates';
import { BURST_HOLD, BURST_OPEN, POWERS, type VialState } from './powers';
import { createPress, WORDS_UNDER } from './press';
import { Boxes } from './sets/boxes';
import { Deal } from './sets/deal';
import { Foot } from './sets/foot';
import { Gauges } from './sets/gauges';
import { Layers } from './sets/layers';
import { Punch } from './sets/punch';
import { Ring } from './sets/ring';
import { Rows } from './sets/rows';
import type { Backstage, SetFrame, StageSet } from './sets/set';
import { Sparks } from './sets/sparks';
import { COMMIT, readSection } from './sheet';
import { createTones, grainTexture } from './tones';
import { ENOUGH, type Leaving, Turn } from './turn';
import { diagnosis } from './wipe';

/**
 * PLUS ULTRA, "La tavola": un fumetto stampato in nero e in un solo colore, quello del potere nella fiala. Leggendo si voltano le pagine.
 * Il giro è quello di una tipografia: la scena scrive dati (`ink.ts`), le vignette piccole sono riprese da altre camere (`atlas.ts`),
 * la composizione ne fa tre lastre (`press.ts`) e la stampa le mette su carta vera, che si gira, si strappa e si crepa (`paper.ts`).
 */

export async function loadScene(): Promise<WorldFactory> {
  // Le lettere si disegnano su tela: senza il carattere già in memoria uscirebbero con quello di sistema.
  await document.fonts.load("80px 'Reggae One'").catch(() => undefined);
  return createWorld;
}

/** Il tempo di una pagina già letta: tutte le sue entrate sono finite. */
const SEEN = 9;
/** Dove si stampano i rumori della carica: posizione nella tavola, larghezza e giro. */
const HUMS = [
  [0.83, 0.17, 0.21, -0.2],
  [0.24, 0.63, 0.19, -0.32],
  [0.76, 0.74, 0.27, -0.12],
] as const;

function createWorld({ rig, camera, reducedMotion, signal, emit }: WorldContext): World {
  const state = rig.root.userData.plus as VialState;
  const environment = new THREE.Group();
  /** L'impatto stampato dietro alla fiala. Per spegnerlo non basta il gruppo: chi cerca che cosa si tocca guarda le singole maglie. */
  const star = rig.root.getObjectByName('stella')!;
  const starPieces: THREE.Object3D[] = [];
  rig.root.traverse((piece) => (piece.userData.printed = 0));
  star.traverse((piece) => {
    piece.userData.printed = 1;
    starPieces.push(piece);
  });
  /** I tre anelli di saette e i tre di fiamme che escono dalla fiala, dal più stretto. */
  const [bolts, flames] = [0, 2].map((power) => [0, 1, 2].map((i) => rig.root.getObjectByName(`energia-${power}-${i}`)!)) as [THREE.Object3D[], THREE.Object3D[]];
  /** L'oggetto li cambia a ogni disegno: in bianco e nero sarebbe un lampeggio. Qui ogni anello salta tre volte al secondo, al suo turno. */
  function slowEnergy(tick12: number): void {
    for (let i = 0; i < 3; i++) {
      const jump = Math.floor((tick12 + i) / 4);
      const bolt = bolts[i]!;
      bolt.rotation.z = ((jump * 7 + i * 5) % 9) * 0.7;
      bolt.scale.x = (jump + i) % 2 === 0 ? bolt.scale.z : -bolt.scale.z;
      const flame = flames[i]!;
      flame.scale.y = flame.scale.z * (0.86 + ((jump * 5 + i * 3) % 7) * 0.05);
    }
  }

  // ---------------------------------------------------------------- tipografia
  const canvas = document.createElement('canvas');
  canvas.width = SHEET;
  canvas.height = SHEET;
  const pen = canvas.getContext('2d', { willReadFrequently: false })!;
  paintWords(pen);
  const letters = new THREE.CanvasTexture(canvas);
  letters.generateMipmaps = true;
  letters.minFilter = THREE.LinearMipmapLinearFilter;
  letters.anisotropy = 4;
  const grain = grainTexture();
  const tones = createTones(grain);
  const inks = createInks();
  const boxes = Array.from({ length: PANELS }, () => new THREE.Vector4(0, 0, 1, 1));
  const atlas = new Atlas(rig, environment, boxes);
  const press = createPress(tones, letters, atlas, boxes);
  const paper = createPaper(tones, letters);
  let plates: Plates | null = null;
  let turn: Turn | null = null;
  const layout = new Layout(press.values, boxes, atlas, reducedMotion);
  const hits = new Hits(paper.values, reducedMotion);
  for (const [i, id] of (['hum', 'hum', 'hum'] as const).entries()) wordCut(id, press.values.cuts[i]!);
  const BANG = press.values.words.length - 1;
  wordCut('bang', press.values.cuts[BANG]!);

  // ---------------------------------------------------------------- segnali verso la scheda
  const sent = new Map<string, number>();
  function send(name: `--${string}`, value: number): void {
    if (Math.abs((sent.get(name) ?? Number.NaN) - value) < 0.0008) return;
    sent.set(name, value);
    signal(name, value);
  }

  // ---------------------------------------------------------------- i pezzi di scena
  /** Fin dove il liquido ha il suo colore: 0 = grigio, 1 = pieno. Senza potere la fiala si svuota di tinta. */
  const flood = { now: 1, to: 1, speed: 3 };
  const stage: Backstage = {
    inks,
    rig,
    camera,
    press: press.values,
    layout,
    atlas,
    emit,
    signal: send,
    stamp(slot, id, u = 0, v = 0, size = 0, tilt = 0) {
      const { words, cuts } = press.values;
      const i = WORDS_UNDER - 1 + slot;
      words[i]!.z = 0;
      if (!id) return;
      wordCut(id, cuts[i]!);
      const { x, y, w, h } = layout.area;
      words[i]!.set(x + u * w, y + (v / FLOOR) * h, size * w, tilt);
    },
    flood(amount, seconds = 0.4) {
      flood.to = amount;
      flood.speed = seconds > 0 ? 1 / seconds : 0;
      if (seconds === 0) flood.now = amount;
    },
  };
  const ring = new Ring(stage, 'ruota');
  const reel = new Ring(stage, 'rullo');
  const gauges = new Gauges(stage);
  const punch = new Punch(stage, (u, v, strength, isKept, hollow) => {
    const { x, y, w, h } = layout.area;
    blow(x + u * w, y + (v / FLOOR) * h, strength, isKept, hollow);
    // Contro un altro giocatore nessun colpo toglie più del 60% della vita.
    life = Math.min(life, 1 - strength * 0.6);
  });
  const casts: Partial<Record<PageId, readonly StageSet[]>> = {
    sorteggio: [ring],
    diagnosi: [new Foot(stage)],
    fiala: [new Boxes(stage)],
    patto: [new Deal(stage, reel), reel],
    costo: [gauges],
    interfaccia: [new Layers(stage)],
    colpo: [punch],
    materiale: [
      gauges,
      new Sparks(stage),
      new Rows(stage, () => panelsOf(PAGES.materiale), { foto1: bands(0.42, 0.62), foto2: bands(0.12, 0.6), foto3: bands(0.12, 0.33) }),
    ],
    storie: [
      new Rows(stage, () => panelsOf(PAGES.storie), { storia1: strips(0.38, 0.58), storia2: strips(0.14, 0.55), storia3: strips(0.14, 0.34) }),
    ],
  };
  const NOBODY: readonly StageSet[] = [];
  const allSets = new Set(Object.values(casts).flat());
  for (const { group } of allSets) environment.add(group);
  atlas.anchors.ruota = ring.group;
  atlas.anchors.rullo = reel.group;
  const tick: SetFrame = { dt: 0, time: 0, since: 0, onTwos: false, tick12: 0, cue: null, isCalm: reducedMotion, page: '', isAgain: false, state };
  let isApart = false;
  /** Quanta vita resta a chi si prende i colpi, 0-1, e quella che se ne sta andando: la barra della scheda. */
  let life = 1;
  let lost = 1;

  // ---------------------------------------------------------------- quale pagina
  let page: Page = PAGES[''];
  /** La pagina che entra al prossimo fotogramma: la camera ci va subito, così la prima immagine è già giusta. */
  let pending: Page | null = null;
  /** Il punto dell'ordine di lettura a cui si è: la copertina è sia la prima pagina sia l'ultima. */
  let place = 0;
  /** Secondi da quando la pagina è sotto gli occhi. */
  let since = 0;
  const look: [number, number, number] = [0, 0, 0];
  const pose = (): Page['pose'] => (pending ?? page).pose;
  /** Sul telefono, in piedi o di traverso, i tasti sono grandi rispetto alla tavola. */
  let isSmall = false;
  const panelsOf = ({ panels, small }: Page): Page['panels'] => (isSmall && small) || panels;
  /** Al quadrato: con la tavola del telefono la camera è già lontana, e i pezzi in fila verso chi guarda si aprono di più. */
  const distanceOf = ({ pose: { distance = 1 }, isWide }: Page): number => distance * (isWide ? atlas.widen ** 2 : 1);
  /** Una sola inquadratura per tutte le sezioni: a cambiare è la pagina, e la camera stacca mentre il foglio si gira. */
  const shot: WorldShot = {
    get look() {
      return look;
    },
    get distance() {
      return distanceOf(pending ?? page);
    },
    get elevation() {
      return pose().elevation;
    },
    get orbit() {
      return pose().orbit;
    },
    get yaw() {
      return pose().yaw;
    },
    get pitch() {
      return pose().pitch;
    },
    get roll() {
      return pose().roll;
    },
    get fov() {
      return pose().fov;
    },
  };

  /** Dove deve guardare la camera perché la fiala cada in `seat`. */
  function aim(target: Page): void {
    const { seat, pose: { elevation = 0, orbit = 0 } } = target;
    const { w, h } = layout.area;
    // La distanza di riposo la decide il motore: quella che fa stare 3,9 unità nello spazio libero.
    const reach = Math.max(7.1, 1.95 / (REST_TAN * w), 1.95 / (REST_TAN * h)) * distanceOf(target) * 2 * REST_TAN;
    const dx = (0.5 - seat[0]) * w * reach;
    const dy = (seat[1] / FLOOR - 0.5) * h * reach;
    const [so, co, se, ce] = [Math.sin(orbit), Math.cos(orbit), Math.sin(elevation), Math.cos(elevation)];
    look[0] = dx * co - dy * se * so;
    look[1] = dy * ce;
    look[2] = -dx * so - dy * se * co;
  }

  function open(next: Page, way: Leaving, isBack: boolean): void {
    const isSwap = turn !== null && plates !== null;
    const isAgain = turn?.isUndone === true;
    if (isSwap) {
      // Le schegge partono da dove la carta è stata colpita, o dalla fiala.
      const { x: fx, y: fy } = press.values.focus.value;
      paper.values.blast.value.set(fx, fy, 0, (paper.values.blast.value.w + 3.7) % 29);
      turn!.start(reducedMotion ? 'secco' : way, isBack);
      if (isAgain) hits.stay();
      else hits.leave(!isBack);
      // Senza un foglio che gira la pagina di prima è già andata.
      if (!turn!.isMoving) hits.forget();
    }
    for (const set of casts[page.id] ?? NOBODY) set.close();
    for (const slot of [0, 1, 2, 3] as const) stage.stamp(slot, null);
    page = next;
    since = isAgain ? SEEN : 0;
    life = lost = 1;
    Object.assign(tick, { since, page: next.id, isAgain });
    if (next.id !== 'scoppio') send('--pu-page', place);
    stage.flood(1);
    const cast = casts[next.id] ?? NOBODY;
    for (const set of allSets) set.group.visible = cast.includes(set);
    hand.release();
    const { x, y, w, h } = layout.area;
    const { focus, keep } = press.values;
    focus.value.set(x + next.seat[0] * w, y + (next.seat[1] / FLOOR) * h);
    keep.value = next.isTight ? 1 : 0;
    layout.open(panelsOf(next), next.id === 'scoppio' ? 0 : null);
    layout.step(0);
    for (const set of cast) set.open(tick);
    lastShot = -1;
    if (isSwap && SOUND_OF[way]) emit({ type: 'sfx', ...SOUND_OF[way] });
  }

  // ---------------------------------------------------------------- la mano
  /** Il posto nell'ordine a cui la mano sta portando, finché la lettura non ci arriva; -1 = si segue la lettura. */
  let pulled = -1;
  let pulledFrom = 0;
  let pulledFor = 0;
  let isHeld = false;
  const idAt = (index: number): PageId => ORDER[index % ORDER.length]!;
  /** La carta si rompe in un punto: crepa, scossa, parola e rumore. */
  function blow(x: number, y: number, strength: number, isKept = false, hollow = 0): void {
    const word: WordId = strength > 0.8 ? 'skraak' : strength > 0.45 ? 'krak' : 'tum';
    hits.strike(x, y, strength, word, isKept, hollow);
    layout.kick(x, y, strength);
    if (!reducedMotion) for (const set of host.sets) set.jolt?.(strength);
    jolt.set((Math.random() - 0.5) * 0.03, -0.02).multiplyScalar(strength);
    if (strength > 0.45) emit({ type: 'impact', strength: strength * 0.8 });
    else emit({ type: 'tap', strength: 0.5 });
    emit({ type: 'sfx', id: 'impact_cut', gain: 0.35 + strength * 0.5, rate: 1.35 - strength * 0.55 });
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.5, rate: 0.8 });
  }

  const host: HandHost = {
    get sets() {
      return casts[page.id] ?? NOBODY;
    },
    get isFree() {
      return !isApart && page.id !== 'scoppio' && !isHeld;
    },
    get isTight() {
      return page.isTight === true;
    },
    strike(x, y, strength, { ray }) {
      const { area } = layout;
      if (page.id === 'colpo') punch.answer((x - area.x) / area.w, ((y - area.y) / area.h) * FLOOR, strength);
      else blow(x, y, strength);
      // Colpita con la carta, la stella fa anche ciò che ha sempre fatto: gira di uno scatto.
      if (page.id === '' && ray.intersectObjects(star.children).length > 0) rig.onPartClick('stella', star.position);
    },
    pull(step) {
      const next = place + step;
      if (next < 0 || next > ORDER.length || turn?.isMoving) return false;
      pulledFrom = place;
      pulled = next;
      pulledFor = 0;
      isHeld = true;
      pending = PAGES[idAt(next)];
      aim(pending);
      emit({ type: 'sfx', id: 'paper_slide', gain: 0.7 });
      return true;
    },
    follow(x, y) {
      corner.set(x, y);
      if (!pending) turn?.hold(x, y);
    },
    letGo(isDone) {
      isHeld = false;
      if (isDone) readSection(pulled, reducedMotion);
      else if (pending) {
        // Ha lasciato prima ancora che la pagina si muovesse.
        pending = null;
        pulled = -1;
        aim(page);
      }
      turn?.release(!isDone);
      if (!isDone && !turn?.isMoving && pulled >= 0) back();
    },
  };
  /** L'angolo del foglio tenuto dal dito. */
  const corner = new THREE.Vector2();
  /** Il foglio è tornato giù: si riapre la pagina di prima. */
  function back(): void {
    pulled = pulledFrom;
    pending = PAGES[idAt(pulled)];
    aim(pending);
  }
  const hand = new PaperHand(host, layout, atlas, paper.values, camera);
  const jolt = new THREE.Vector2();
  // Arriva prima del motore, che di un gesto interrotto dice soltanto che è finito.
  const onCancel = (): void => hand.cancel();

  /** La pagina che chi legge ha davanti. */
  function wanted({ shot: weight, explode, progress }: WorldFrame): PageId {
    if (state.burst >= 0 && state.burst < BURST_HOLD && !reducedMotion) return 'scoppio';
    if (explode > 0.02) return '';
    if (pulled >= 0) return idAt(pulled);
    for (const id of ORDER) if (weight(id) > COMMIT) return id;
    return page.id === 'scoppio' ? (progress > 0.5 ? 'avviso' : '') : page.id;
  }

  // ---------------------------------------------------------------- misure
  const spot = new THREE.Color();
  let layoutKey = '';
  /** Rileggere lo spazio libero fa rifare i conti a tutta la scheda: si fa mentre entra, poi solo se la finestra cambia. */
  let nextCheck = 0;
  const onResize = (): void => {
    nextCheck = 0;
  };
  let power = -1;
  let lastShot = -1;
  let aspect = 1.78;
  const point = new THREE.Vector3();
  const tagNames = rig.parts.map((_, i) => [`--pu-x${i}`, `--pu-y${i}`] as const);

  function measure(): void {
    const { left, top, right, bottom } = freeArea();
    aspect = camera.aspect;
    const key = [left, top, right, bottom, aspect].map((v) => v.toFixed(3)).join();
    if (key === layoutKey) return;
    layoutKey = key;
    const { area } = layout;
    area.x = left * aspect;
    area.y = top;
    area.w = (right - left) * aspect;
    area.h = bottom - top;
    isSmall = area.h * innerHeight < 420;
    atlas.widen = Math.max(1, (SHAPE * area.h) / area.w);
    const reach = Math.min(area.w, area.h) * 0.5;
    tones.reach.value = reach;
    press.values.focus.value.set(area.x + page.seat[0] * area.w, area.y + (page.seat[1] / FLOOR) * area.h);
    tones.point720.value = THREE.MathUtils.clamp(reach * 2.7, 0.68, 1) / 720;
    // Il foglio che si volta: di fianco alla scheda è alto quanto lo schermo, sul telefono è la fascia in alto.
    paper.values.leaf.value.set(area.x, 0, area.x + area.w, aspect > 1 ? 1 : area.y + area.h + 0.004);
    if (page.small) layout.open(panelsOf(page), null);
    else layout.measure();
    layout.step(0);
    aim(pending ?? page);
  }

  measure();
  open(page, 'secco', false);
  // Prima dell'ingresso il motore disegna un fotogramma fuori schermo: se ci sono tutti, voltando pagina non c'è più niente da preparare.
  layout.open(REHEARSAL, null);
  layout.step(0);
  for (const { group } of allSets) group.visible = true;

  return {
    environment,
    background: vec4(0, 0, 0, 1),
    solid: inks.vial,
    compose(buffers) {
      plates = new Plates(buffers.source, press.layout(buffers));
      turn = new Turn(paper.values, plates);
      return paper.print(plates, buffers.uv);
    },
    wipeSeconds: 0.8,
    wipe: diagnosis,
    view: { elevation: COVER_VIEW.elevation, yaw: COVER_VIEW.yaw, pitch: COVER_VIEW.pitch, sway: 0.55 },
    shots: Object.fromEntries(ORDER.map((id) => [id, shot])),
    hand,
    onEnter() {
      layoutKey = '';
      nextCheck = 0;
      sent.clear();
      hits.clear();
      pending = null;
      pulled = -1;
      isHeld = false;
      place = 0;
      turn?.finish();
      open(PAGES[''], 'secco', false);
      measure();
      layout.open(page.panels, 0.42);
      layout.step(0);
      // Chi cerca che cosa c'è sotto il puntatore parte da qui: se la fiala è coperta non va oltre.
      rig.root.raycast = (ray) => !hand.covers(ray);
      // La stella è inchiostro sulla pagina: chi la tocca colpisce la carta. Smontando la fiala torna a essere un suo pezzo.
      star.raycast = () => !host.isFree;
      window.addEventListener('pointercancel', onCancel, true);
      window.addEventListener('resize', onResize);
    },
    // Alla base la stella c'è sempre.
    release() {
      for (const piece of starPieces) piece.visible = true;
    },
    onLeave() {
      for (const set of casts[page.id] ?? NOBODY) set.close();
      for (const veto of [rig.root, star]) delete (veto as { raycast?: unknown }).raycast;
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('resize', onResize);
      sent.clear();
      hits.clear();
    },
    update(frame) {
      const { dt, time, tick12, onTwos, explode } = frame;
      if (time > nextCheck || camera.aspect !== aspect) {
        nextCheck = frame.enter < 1 ? time + 0.3 : Infinity;
        measure();
      }
      if (state.power !== power) {
        const isFirst = power < 0;
        power = state.power;
        paintPower(pen, POWERS[power]!.bang, POWERS[power]!.hum);
        letters.needsUpdate = true;
        spot.set(POWERS[power]!.hex);
        const { before, spot: ink, pour } = paper.values;
        before.value.copy(isFirst ? spot : ink.value);
        ink.value.copy(spot);
        // Il colore nuovo parte da dove si è toccato, altrimenti dalla fiala.
        const { x, y } = hand.quiet < 0.25 ? hand.at : press.values.focus.value;
        pour.value.set(x, y, isFirst || reducedMotion ? 9 : 0);
        lastShot = -1;
      }
      // La tinta nuova si allarga dalla fiala su tutta la pagina.
      const { pour } = paper.values;
      if (pour.value.z < 9) pour.value.z = pour.value.z > 2.4 ? 9 : pour.value.z + dt * (0.6 + pour.value.z * 5);

      // ------------------------------------------------ la pagina
      if (pending) {
        const next = pending;
        pending = null;
        const index = pulled >= 0 ? pulled : next.id === 'scoppio' ? place : next.id === '' ? (frame.progress > 0.5 ? ORDER.length : 0) : ORDER.indexOf(next.id);
        const isBack = index < place;
        const isCut = next.id === 'scoppio' || page.id === 'scoppio' || explode > 0 || turn?.isUndone === true;
        const way = isCut ? 'secco' : pulled >= 0 ? 'gira' : isBack ? (page.id === '' ? 'gira' : page.turn) : next.turn;
        place = index;
        open(next, way, isBack);
        if (isHeld) turn?.hold(corner.x, corner.y);
      } else if (!isHeld) {
        const id = wanted(frame);
        if (id !== page.id && (!turn?.isMoving || turn.done > ENOUGH || id === 'scoppio')) {
          pending = PAGES[id];
          aim(pending);
        }
      }
      if (pulled >= 0 && !isHeld) {
        pulledFor += dt;
        if (frame.shot(idAt(pulled)) > COMMIT || pulledFor > 2.5) pulled = -1;
      }
      since += dt;
      if (turn?.step(dt)) {
        if (turn.isUndone) back();
        else hits.forget();
      }
      layout.step(dt);
      hits.step(dt);
      hand.update(dt);
      isApart = explode > 0.02;
      Object.assign(tick, { dt, time, since, onTwos, tick12, cue: frame.cue });
      press.values.freeze.value = page.id === 'scoppio' ? 1 : 0;
      for (const set of casts[page.id] ?? NOBODY) set.step(tick);
      // La tavola trema sotto al colpo e si ferma subito.
      jolt.multiplyScalar(Math.exp(-dt * 16));
      paper.values.shake.value.set(jolt.x * Math.cos(time * 71), jolt.y * Math.cos(time * 83));
      if (jolt.lengthSq() < 1e-8) jolt.set(0, 0);
      const rise = reducedMotion || flood.speed === 0 ? 9 : flood.speed * dt;
      flood.now += THREE.MathUtils.clamp(flood.to - flood.now, -rise, rise);
      inks.state.pour.value = flood.now > 0.995 ? 99 : -2 + flood.now * 4.2;
      if (onTwos && !reducedMotion && tick12 % (state.charge > 0.05 ? 2 : 4) === 0) inks.state.rise.value = (inks.state.rise.value + 1) % 5;
      if (page.id === 'colpo') {
        // Ogni pugno trova la barra piena; dopo il colpo la barra resta dov'è scesa, così il limite si legge.
        if (punch.isComing) life = Math.min(1, life + dt * 9);
        lost = Math.max(life, reducedMotion ? 0 : lost - dt * 0.8);
        send('--pu-life', life);
        send('--pu-lost', lost);
      }

      // ------------------------------------------------ la carica e lo scoppio
      const isOut = state.burst >= 0 && state.burst < BURST_HOLD;
      const isTurned = page.id === 'scoppio';
      const isStill = reducedMotion || (isOut && state.burst > BURST_OPEN);
      // La stella appartiene alla copertina: altrove sarebbe una macchia nera dietro alla scena.
      for (const piece of starPieces) piece.visible = page.id === '';
      if (state.charge > 0 && !isOut && !isStill) slowEnergy(tick12);
      const { charge, beat, words } = press.values;
      charge.value = isOut ? 1 : state.charge * (1 - explode);
      // Le linee si ridisegnano a scatti: piano a riposo, a ogni disegno quando si carica la fiala o la carta.
      const isTense = state.charge > 0.05 || paper.values.grip.value.z > 0.05;
      if (onTwos && !isStill && (isTense || tick12 % 5 === 0)) {
        beat.value = (beat.value + 1) % 100;
        paper.values.beat.value = beat.value;
      }
      const { area } = layout;
      const bang = words[BANG]!;
      if (isOut) {
        const t = reducedMotion ? 1 : easeOutExpo(Math.min(1, Math.max(0, state.burst - 0.12) / 0.2));
        bang.set(area.x + area.w * 0.47, area.y + area.h * 0.83, t > 0 ? area.w * 0.9 * (1.5 - t * 0.5) : 0, -0.13);
      } else bang.z = 0;
      // I rumori piccoli compaiono uno per volta mentre la carica sale.
      for (let i = 0; i < 3; i++) {
        const swell = isOut ? 0 : easeOutExpo(Math.min(1, Math.max(0, charge.value - 0.12 - i * 0.26) / 0.1));
        // Tremano tre volte al secondo, ognuna al suo turno: a ogni disegno sfarfallerebbero.
        const shiver = isStill ? 0 : ((Math.floor((tick12 + i) / 4) * 7 + i * 5) % 5) * 0.002 - 0.004;
        const [u, v, size, tilt] = HUMS[i]!;
        words[i]!.set(area.x + area.w * u + shiver, area.y + area.h * v - shiver, swell * area.w * size * (1 + state.charge * 0.25), tilt);
      }
      // Le vignette piccole si rifanno a dodici disegni al secondo, a tutti se una mano ci sta lavorando; nel fermo immagine dello scoppio, mai.
      if (lastShot < 0 || hand.isBusy || (isTurned ? state.burst < BURST_OPEN : onTwos)) {
        lastShot = tick12;
        atlas.isStale = true;
      }

      // Voltando pagina la fiala si scuote appena: quel filo di carica nella barra sarebbe una macchia.
      send('--pu-charge', state.charge > 0.02 ? state.charge : 0);
      send('--pu-ghost', state.ghost > 0.02 ? state.ghost : 0);
      send('--pu-power', state.power);
      send('--pu-burst', isOut ? 1 : 0);
      if (explode > 0.02) {
        for (let i = 0; i < rig.parts.length; i++) {
          const { anchor, object } = rig.parts[i]!;
          object.localToWorld(point.copy(anchor)).project(camera);
          send(tagNames[i]![0], point.x * 0.5 + 0.5);
          send(tagNames[i]![1], 0.5 - point.y * 0.5);
        }
      }
    },
    dispose() {
      for (const set of allSets) set.dispose();
      inks.dispose();
      atlas.dispose();
      plates?.dispose();
      letters.dispose();
      grain.dispose();
    },
  };
}

const COVER_VIEW = PAGES[''].pose;

/** Il rumore della pagina che se ne va. */
const SOUND_OF: Record<Leaving, { id: SfxId; gain: number; rate: number } | null> = {
  gira: { id: 'paper_slide', gain: 0.55, rate: 0.9 },
  strappa: { id: 'bone_crack', gain: 0.35, rate: 0.7 },
  taglia: { id: 'impact_cut', gain: 0.5, rate: 1.2 },
  rompe: { id: 'crystal_break', gain: 0.5, rate: 0.7 },
  secco: null,
};
