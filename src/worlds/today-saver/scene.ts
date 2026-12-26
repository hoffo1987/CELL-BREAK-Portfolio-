import * as THREE from 'three/webgpu';
import { max, mix, smoothstep, step, vec4 } from 'three/tsl';
import type { FloatNode, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { createBanco, GLASS } from './banco';
import { createBarra } from './barra';
import { createBusta } from './busta';
import { createFilo } from './filo';
import { LENTE, Lentino, onGlass } from './lentino';
import { col, FILM, Lume, MINT, PAGE, PETROL, TABLE, YAW } from './luce';
import { Lucido, Pila, type Posa } from './lucidi';
import { type Cosa, createMani, Mira } from './mani';
import { createAttrezzi, createNastro, createPolvere } from './minuteria';
import { createNastri } from './nastri';
import { createMetal } from './officina';
import { createPagina } from './pagina';
import { createSheets } from './pellicole';
import { onErrand } from './posta';
import { DOVE, LUOGHI, POSTI, type Posto, shotsFor } from './posti';
import { createPlexi, createPrint, Pressa } from './pressa';
import { createRegistro } from './registro';
import { createRetino, RETINO } from './retino';
import { loadFonts, Scritte } from './scritte';
import { createStanza } from './stanza';
import { createTelaio } from './telaio';
import { createTorre } from './torre';

/**
 * TODAY SAVER, tavolo luminoso da fotolito: nessuna ombra e nessun contorno, solo luce che passa attraverso.
 * Ogni cosa trasparente moltiplica ciò che ha sotto; gli inchiostri coprono, come i livelli dell'app.
 * Leggendo la scheda si gira attorno al banco: ogni lavorazione dell'app ha il suo gesto da fotolitista.
 */

/** Smontando, il vassoio scende di tanto: il tavolo lo segue, e ciò che sta a sinistra si scansa per far leggere i pezzi. */
const DROP = 0.42;
const ROOM = 1.9;
/** Secondi in cui si guarda la pila aperta prima che la freccia scenda da sola; dopo uno scambio ne bastano meno. */
const LOOK_FIRST = 2.4;
const LOOK_AGAIN = 1.5;
const LOOK_REOPENED = 0.4;
/** Quanto dura una pressata, dalla discesa alla pila ferma. */
const STROKE = 1.2;
/** Quello che la scheda deve sapere quando qui non c'è più nessuno; il resto torna a zero. */
const ASLEEP: Readonly<Record<string, number>> = { '--luce': 1, '--ordine': 123456 };

export async function loadScene(): Promise<WorldFactory> {
  await loadFonts();
  return createWorld;
}

function createWorld({ rig, camera, renderer, reducedMotion, signal, emit }: WorldContext): World {
  const lume = new Lume();
  const words = new Scritte();
  const metal = createMetal(lume);
  const sheets = createSheets(lume, words);
  const banco = createBanco(lume, metal, words);
  const stanza = createStanza(lume);
  const press = new Pressa(rig);
  const solid = createPlexi(lume, words);
  const environment = new THREE.Group();
  const bench = new THREE.Group();
  bench.rotation.y = YAW;
  bench.add(banco.group, stanza.group);
  for (const thing of banco.flat) onGlass(thing);
  environment.add(bench);

  // ---------------------------------------------------------------- pellicole libere
  const retino = createRetino(lume, sheets, words);
  const free = (w: number, h: number, hex: string, seed: number, home: Posa, curl: readonly [number, number, number, number]): Lucido =>
    new Lucido(sheets.make(sheets.film, w, h, hex, { seed, curl: new THREE.Vector4(...curl) }), w, h, home);
  const picture = new Lucido(retino.mesh, RETINO.w, RETINO.h, DOVE.retino);
  const loose = [
    free(5.4, 4.2, FILM.mint, 1, { x: 6.4, z: -5.3, turn: -0.16 }, [-1, 1, 0.16, 1.4]),
    free(4.2, 3.2, FILM.mint, 2, { x: -7.9, z: -4.9, turn: 0.22 }, [1, 1, 0.2, 1.3]),
    picture,
    free(3.9, 3.1, FILM.mint, 4, { x: 9.1, z: 1.4, turn: 0.2 }, [-1, 1, 0.14, 1.2]),
    free(2.5, 1.6, FILM.amber, 6, { x: 2.2, z: -3.35, turn: 0.3 }, [1, -1, 0.16, 0.8]),
  ];
  retino.bind(picture);
  const left = new THREE.Group();
  loose.forEach((sheet, i) => {
    sheet.mesh.renderOrder = 4 + i;
    (sheet.home.x < -2 ? left : bench).add(onGlass(sheet.mesh));
  });
  const pile = new Pila(loose);
  const tape = createNastro(lume, sheets, picture, [{ u: -1.5, v: -2.02, turn: 0.72 }, { u: 1.5, v: -2.02, turn: -0.66 }], emit);
  left.add(retino.rider, onGlass(tape.group));

  // ---------------------------------------------------------------- lavorazioni
  const registro = createRegistro(sheets, metal, DOVE.registro, emit);
  const nastri = createNastri(lume, metal, words, DOVE.nastri, emit);
  const filo = createFilo(lume, words, emit);
  const busta = createBusta(lume, metal, words, DOVE.busta, emit);
  const pagina = createPagina(lume, sheets, words, DOVE.pagina, emit);
  const barra = createBarra(lume, metal, words, banco.edge, emit);
  const torre = createTorre(lume, words, rig.parts.find(({ id }) => id === 'fogli')!.object);
  const telaio = createTelaio(lume, rig);
  for (const thing of [nastri.mesh, ...busta.flat, ...pagina.flat]) onGlass(thing);
  bench.add(registro.group, nastri.group, filo.group, busta.group, pagina.group, barra.group);
  environment.add(telaio.group, torre.group);

  // ---------------------------------------------------------------- attrezzi
  const attrezzi = createAttrezzi(lume, metal);
  attrezzi.square.position.set(-3.7, attrezzi.square.position.y, 1.6);
  attrezzi.square.rotation.y = 0.12;
  attrezzi.knife.position.set(1.95, attrezzi.knife.position.y, -0.55);
  attrezzi.knife.rotation.y = 1.28;
  const polvere = createPolvere(lume, GLASS, [DOVE.pagina, DOVE.busta, DOVE.registro, attrezzi.knife.position]);
  const lentino = new Lentino(lume, metal, renderer, environment);
  lentino.place(DOVE.lentino.x, DOVE.lentino.z, DOVE.lentino.turn);
  left.add(attrezzi.square, lentino.group);
  bench.add(attrezzi.group, onGlass(polvere.mesh), left);

  // ---------------------------------------------------------------- mani
  let held: Lucido | null = null;
  const grip = { x: 0, z: 0 };
  const things: Cosa[] = [
    {
      id: 'lentino',
      label: 'Sposta il lentino',
      hit(at) {
        at.at(LENTE.height);
        if (Math.hypot(at.x - lentino.x, at.z - lentino.z) < 0.68) return true;
        at.at(0);
        return Math.hypot(at.x - lentino.x, at.z - lentino.z) < 0.9;
      },
      grab(at) {
        at.at(0.6);
        grip.x = lentino.x - at.x;
        grip.z = lentino.z - at.z;
        lentino.hold(true);
        emit({ type: 'sfx', id: 'glass_clink', gain: 0.35, rate: 1.5 });
      },
      drag(at) {
        at.at(0.6);
        lentino.goTo(at.x + grip.x, at.z + grip.z);
      },
      drop() {
        lentino.hold(false);
        emit({ type: 'sfx', id: 'wood_block', gain: 0.35, rate: 1.3 });
      },
    },
    filo.thing,
    barra.thing,
    busta.thing,
    ...tape.things,
    retino.thing,
    ...registro.things,
    pagina.thing,
    nastri.thing,
    {
      id: 'pellicola',
      label: 'Sposta la pellicola',
      hit: ({ x, z }) => pile.at(x, z) !== null,
      grab({ x, z }) {
        held = pile.at(x, z);
        if (!held) return;
        // Tirando il foglio il nastro cede.
        if (held === picture) tape.peelAll();
        pile.raise(held);
        held.take(x, z);
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.45, rate: 1.1 });
      },
      drag: ({ x, z }) => held?.drag(x, z),
      drop() {
        held?.drop();
        held = null;
      },
    },
    {
      id: 'tubo',
      label: 'Accendi il tubo',
      hit: ({ x, z }) => banco.isFaulty(x, z),
      grab() {
        banco.tapTube();
        emit({ type: 'sfx', id: 'mic_switch', gain: 0.6, rate: 0.9 });
      },
    },
  ];
  let isApart = false;
  const hand = createMani(things, () => !isApart);
  const touch = new Mira();

  // ---------------------------------------------------------------- lettura
  let { aspect } = camera;
  const shots = shotsFor(aspect);
  const errands = new AbortController();
  let isHere = false;
  /** L'angolo del banco che si sta guardando, `null` a riposo. */
  let reading: Posto | null = null;
  const sharp = new THREE.Vector3();
  const sent = new Map<string, number>();
  /** Alla scheda si parla solo quando un valore è cambiato davvero. */
  const tell = (name: `--${string}`, value: number, grain = 0.01): void => {
    const last = sent.get(name) ?? ASLEEP[name] ?? 0;
    if (value === last || (Math.abs(value - last) < grain && value !== 0 && value !== 1)) return;
    sent.set(name, value);
    signal(name, value);
  };
  /** Una pressata fatta da qui: finché non è finita non si guarda se la pila è aperta o chiusa. */
  let stroke = 0;
  const tread = (): void => {
    stroke = STROKE;
    press.press();
  };
  /**
   * La pila mentre si legge. Ai livelli si guarda aperta, poi la freccia scende; dal filo, a piombo, i fogli combaciano solo se è chiusa.
   * Una pressata per visita, e andandosene si riapre soltanto quella fatta da qui.
   */
  let seat: 'livelli' | 'filo' | null = null;
  let watched = 0;
  let isSpent = false;
  let isOwnPress = false;
  const followPile = (dt: number, open: number, flat: number): void => {
    const next = open > 0.9 ? 'livelli' : flat > 0.5 ? 'filo' : open + flat < 0.4 ? null : seat;
    if (stroke > 0 || (press.register > 0 && press.register < 1)) return;
    if (next !== seat) {
      if (isOwnPress && next !== 'filo') {
        if (press.register === 1) tread();
        isOwnPress = false;
      }
      seat = next;
      watched = 0;
      isSpent = false;
      return;
    }
    if (!seat || isSpent) return;
    watched += dt;
    if (seat === 'livelli' && watched < LOOK_FIRST) return;
    isSpent = true;
    if (press.register === 1) return;
    isOwnPress = true;
    tread();
  };

  /** In fondo alla scheda la pressa timbra il foglio appena letto; tornando su si riapre, se si era chiusa per il timbro. */
  let isStamped = false;
  let isDown = false;
  const stamp = (progress: number): void => {
    if (progress > 0.985 && !isStamped) {
      isStamped = press.register > 0.6;
      if (stroke === 0 && press.register < 0.02) {
        isDown = true;
        tread();
      }
    } else if (progress < 0.9 && isDown && press.register === 1) {
      isDown = false;
      tread();
    }
  };

  onErrand('salva', () => isHere && filo.start(), errands.signal);
  onErrand('ferma', () => isHere && barra.press(), errands.signal);
  onErrand('fotogramma', (frame) => isHere && nastri.seek(frame), errands.signal);
  onErrand('sposta', ({ sheet, by }) => {
    if (!isHere || !press.shift(sheet, by)) return;
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.6, rate: by > 0 ? 1.12 : 0.95 });
    // Una pila pressata che si sta guardando si riapre, e poco dopo la freccia ripassa: così si vede che cosa è cambiato.
    // Altrove, e sempre con il movimento ridotto, nessuno la richiuderebbe: lì resta pressata.
    const isShut = seat !== null && press.register > 0.5;
    if (isShut) tread();
    isSpent = isOwnPress = false;
    watched = LOOK_FIRST - (isShut ? LOOK_REOPENED : LOOK_AGAIN);
  }, errands.signal);

  /** Il pezzo della pressa nominato nella distinta prende luce, come se ci fosse sopra il puntatore. */
  const skins = new Map<string | null, readonly { hover: number }[]>();
  const NONE: readonly { hover: number }[] = [];
  for (const { id, object } of rig.parts) {
    const own: { hover: number }[] = [];
    object.traverse(({ userData }) => {
      if ('hover' in userData) own.push(userData as { hover: number });
    });
    skins.set(id, own);
  }
  let named: string | null = null;
  const name = (cue: string | null): void => {
    if (cue !== named) for (const skin of skins.get(named) ?? NONE) skin.hover = 0;
    named = cue;
    // A ogni fotogramma: lasciando la scena il motore spegne tutti i pezzi, anche questo.
    for (const skin of skins.get(cue) ?? NONE) skin.hover = 1;
  };

  return {
    environment,
    background: new THREE.Color(PAGE),
    solid,
    surface: (surface) => createPrint(surface, lume, banco.register as unknown as FloatNode),
    wipeSeconds: 0.75,
    wipe(p, progress) {
      // Quattro lastre arrivano a registro da quattro lati; l'ultima è il tavolo.
      const plate = (axis: FloatNode, lean: FloatNode, from: number, to: number): FloatNode =>
        step(axis.add(lean.sub(0.5).mul(0.07)), smoothstep(from, to, progress).mul(1.1).sub(0.05)) as unknown as FloatNode;
      const petrol = plate(p.y as unknown as FloatNode, p.x as unknown as FloatNode, 0, 0.45);
      const mint = plate(p.x.oneMinus() as unknown as FloatNode, p.y as unknown as FloatNode, 0.16, 0.62);
      const pale = plate(p.x as unknown as FloatNode, p.y as unknown as FloatNode, 0.34, 0.8);
      const mask = plate(p.y.oneMinus() as unknown as FloatNode, p.x as unknown as FloatNode, 0.52, 1);
      const alpha = max(max(petrol, mint), pale).mul(mask.oneMinus());
      const color = mix(mix(col(PETROL), col(MINT), mint), col(PAGE), pale);
      return { mask, front: vec4(color.mul(alpha), alpha) as unknown as Vec4Node };
    },
    view: { elevation: 0.66, distance: 1.08, yaw: YAW, pitch: 0, isGrounded: true },
    shots,
    hand,
    onTap(ray) {
      if (isApart || ray.ray.direction.y > -0.02) return;
      touch.aim(ray);
      if (touch.x < GLASS.x0 || touch.x > GLASS.x1 || touch.z < GLASS.z0 || touch.z > GLASS.z1) return;
      polvere.puff(touch.x, touch.z);
      emit({ type: 'sfx', id: 'wind_gust', gain: 0.3, rate: 1.6 });
    },
    update({ dt, time, explode, shot, progress, cue }) {
      const whole = 1 - Math.min(1, Math.max(0, explode));
      if (camera.aspect !== aspect) Object.assign(shots, shotsFor((aspect = camera.aspect)));
      bench.position.y = TABLE - DROP * Math.max(0, explode);
      left.position.x = -ROOM * Math.max(0, explode);
      // Smontata la pressa si scansa solo ciò che sta a sinistra: un lentino portato altrove finirebbe in mezzo ai pezzi.
      if (explode > 0.2 && !isApart) lentino.recall();
      isApart = explode > 0.2;
      let level = 1;
      let aperture = 0;
      let weight = 0;
      sharp.set(0, 0, 0);
      let now: Posto | null = null;
      for (const name of POSTI) {
        const amount = shot(name) * whole;
        if (amount === 0) continue;
        if (amount > 0.5) now = name;
        const place = LUOGHI[name];
        level += (place.level - 1) * amount;
        aperture += place.aperture * amount;
        sharp.x += place.sharp[0] * amount;
        sharp.y += place.sharp[1] * amount;
        sharp.z += place.sharp[2] * amount;
        weight += amount;
      }
      // Il file è arrivato e il banco si riaccende; parte il video e la luce si abbassa.
      lume.level.value = Math.min(1, level + filo.dawn * 0.95 * shot('filo') - nastri.dim * 0.62 * shot('nastri'));
      lume.aperture.value = aperture;
      lume.veil.value = Math.max((shot('livelli') + shot('maniglia')) * whole, Math.min(1, explode * 2));
      if (weight > 0) {
        sharp.divideScalar(weight);
        lume.focus.value = Math.max(0.3, -sharp.applyMatrix4(camera.matrixWorldInverse).z);
      }

      if (now !== reading) {
        reading = now;
        // Ciò che le mani hanno spostato torna dove l'inquadratura se lo aspetta.
        if (now) lentino.recall();
        if (now === 'retino') picture.recall();
      }

      stroke = Math.max(0, stroke - dt);
      if (!reducedMotion && !isApart) {
        followPile(dt, shot('livelli'), shot('filo'));
        stamp(progress);
      }
      press.update(dt, shot('livelli') * whole, reducedMotion);
      banco.register.value = press.register;
      torre.update(shot('livelli') * whole, 1 - press.register, press);
      telaio.update(dt, press.tip, reducedMotion);
      banco.update(dt, reducedMotion);
      filo.update(dt, shot('filo') * whole, reducedMotion);
      nastri.update(dt, shot('nastri') > 0.6, reducedMotion);
      busta.update(dt, shot('busta') > 0.6, reducedMotion);
      pagina.update(dt, time, shot('pagina') * whole, reducedMotion);
      barra.update(dt, shot('barra') * whole, reducedMotion);
      // Arrivando il petrolio va a posto da solo; la menta aspetta una mano, o che la si nomini.
      if (shot('crocini') > 0.7) {
        registro.seat(0);
        if (cue === 'android') registro.seat(1);
      } else if (shot('crocini') < 0.05) registro.leave();
      registro.update(dt, reducedMotion);
      name(cue);
      retino.sweep(shot('retino') > 0.6 ? -0.2 : -1);
      for (const sheet of loose) sheet.update(dt, reducedMotion);
      retino.update(dt, reducedMotion);
      tape.update(dt, reducedMotion);
      polvere.update(dt, reducedMotion);
      // Di fianco starebbe dietro la pila, in mezzo ai fogli da contare.
      lentino.stepAside(shot('livelli') > 0.3);
      lentino.update(dt, camera, reducedMotion);

      tell('--banco', 1);
      tell('--registro', press.register, 0.004);
      tell('--luce', lume.level.value, 0.05);
      tell('--ordine', press.code);
      tell('--salva', filo.trips);
      tell('--fotogramma', nastri.isLit ? nastri.frame + 1 : 0);
      tell('--avanzamento', barra.fill);
      tell('--corre', Number(barra.isRunning));
      tell('--timbro', Number(isStamped));
    },
    onEnter() {
      isHere = true;
      banco.strike();
    },
    onLeave() {
      isHere = false;
      hand.release();
      name(null);
      for (const thing of [press, banco, tape, retino, registro, nastri, filo, busta, pagina, barra, polvere, lentino]) thing.reset();
      pile.restack();
      seat = reading = null;
      stroke = 0;
      // Aprendo la tavola indice si esce di netto, senza altri fotogrammi: la pila chiusa da qui si riapre lo stesso.
      if ((isOwnPress || isDown) && press.register > 0.5) press.press();
      isOwnPress = isStamped = isDown = false;
      for (const key of sent.keys()) signal(key as `--${string}`, ASLEEP[key] ?? 0);
      sent.clear();
    },
    dispose() {
      errands.abort();
      for (const thing of [
        words, metal, solid, sheets, banco, stanza, retino, tape, registro, nastri, filo, busta, pagina, barra, torre, telaio, attrezzi, polvere, lentino,
      ]) thing.dispose();
    },
  };
}
