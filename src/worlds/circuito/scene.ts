import * as THREE from 'three/webgpu';
import { exp, fog, mix, positionView, uniform, vec3 } from 'three/tsl';
import type { CircuitState } from '../../engine/artifacts/createCircuito';
import { Spring } from '../../engine/physics';
import type { FloatNode, World, WorldContext, WorldFactory, WorldShot } from '../../engine/worlds/types';
import { drawWatermark } from './filigrana';
import { createSheet } from './foglio';
import { EMOTIONS, FORM, STRIPS } from './forme';
import { createCover } from './legatura';
import { createLight, K, KEY, WALL_Z } from './luce';
import { createHands } from './mani';
import { createEnamel } from './marchio';
import { Delivery, Ignition } from './momenti';
import { createLens, paperBlind } from './obiettivo';
import { createHall, createStuds, STANDS, STANDS_Z } from './podio';
import { detourCue, DETOURS, ERRANDS, onErrand, pieceCue, PLACE_NAMES, type PlaceName, waveCue } from './posta';
import { placesFor, REST_ROOM, REST_SHOT, type Room, ROOM_FIELDS } from './posti';
import { createBackdrop, createWindow } from './sfondo';
import { createSeal } from './sigillo';
import { drawPages } from './stampa';
import { createStrips, type Pulse } from './strisce';
import { Journey, lagOf, strongest, TRIP } from './viaggio';

/**
 * IL CIRCUITO, «Filigrana»: il fascio di strisce di carta che nel sito cambia forma a ogni sezione.
 * Di giorno una finestra lo attraversa, di notte ci corre dentro la corrente. Leggendo la scheda le stesse strisce
 * diventano le cose di cui si parla: dove e come lo dice `posti.ts`.
 */

const REST_TAN = Math.tan((19 * Math.PI) / 180);
const { lerp, clamp, smoothstep: ease } = THREE.MathUtils;
/** Le tre forme del comando «Cambia forma», nell'ordine dell'oggetto. */
const REST_FORMS = [FORM.vortice, FORM.coccarde, FORM.festa] as const;
const DETOUR_CUES = DETOURS.map(detourCue);
const WAVE_CUES = EMOTIONS.map((_, i) => waveCue(i));
/** I comandi dell'oggetto che nei posti cambiano mestiere: il nodo ambra e i cerchi di carta. */
const SWITCH = 'luce';
const RINGS = 'forma';
/** Un campo di un'inquadratura; del punto guardato, una coordinata sola. */
type Axis = 0 | 1 | 2;
const read = (shot: Required<WorldShot>, field: keyof WorldShot, axis: Axis): number => (field === 'look' ? shot.look[axis] : shot[field]);
/** Quanto ci mettono le strisce di un verso ad affondare nel foglio, in secondi. */
const SINK = 1.1;
/** Raggio oltre il quale la notte ha coperto tutto, fino all'orizzonte delle righe; e quello che di solito si vede. */
const NIGHT_REACH = { far: 150, room: 24 } as const;
/** Di quanto si alza ogni pezzo quando la scheda lo nomina: a strati, il primo resta sotto. */
const LAYERS: Readonly<Record<string, number>> = { piastra: -0.24, c: 0.2, stanghetta: 0.3, ambra: 0.34, carta: 0 };
/** I cerchi del marchio distesi sul piano della piastra. */
const FLAT = new THREE.Quaternion();
/** Il connettore di rame sul retro della piastra, nelle misure della piastra. */
const PLUG = new THREE.Vector3(0.324, -0.405, -0.3);

export async function loadScene(): Promise<WorldFactory> {
  const words = await drawWatermark();
  return (context) => createWorld(context, words);
}

function createWorld({ project, rig, camera, reducedMotion, signal, emit }: WorldContext, words: THREE.Texture): World {
  const state = rig.root.userData.circuito as CircuitState;
  const light = createLight();
  const enamel = createEnamel(light);
  const seal = createSeal(light, enamel.uniforms.beat as unknown as FloatNode);
  const pages = drawPages(project);
  const strips = createStrips(light, { words, pages, seal });
  const backdrop = createBackdrop(light, words);
  const skylight = createWindow(light);
  const sheet = createSheet(light, enamel, words, project, reducedMotion);
  const hall = createHall(light, enamel, words);
  const studs = createStuds(light, enamel);
  const cover = createCover(light, enamel, words);
  const lens = createLens();
  const { uniforms, pulses } = strips;
  const environment = new THREE.Group();
  environment.add(strips.mesh, backdrop.mesh, skylight.group, sheet.group, hall.group, studs.mesh, cover.group, light.sun, light.sun.target);
  /** La lampada segue il puntatore: davanti alla carta, o dietro dove si guarda in controluce. */
  const lamp = new THREE.PointLight('#FFFFFF', 0, 0, 2);
  environment.add(lamp);
  const lampDay = new THREE.Color(1, 0.86, 0.62);
  const lampNight = new THREE.Color(1, 0.66, 0.3);

  rig.root.traverse((object) => {
    if (object instanceof THREE.Mesh) object.castShadow = object.receiveShadow = true;
  });
  const hoops = ['anello', 'anello-interno', 'filo'].map((name) => rig.root.getObjectByName(name)).filter((hoop) => hoop !== undefined);
  const switchNode = rig.root.getObjectByName('lampada');
  // Il motore muove i pezzi, l'oggetto fa girare ciò che c'è dentro: `body`.
  const pieces = rig.parts.map((part) => ({ part, body: part.object.children[0]!, cue: pieceCue(part.id), lift: new Spring({ stiffness: 90, damping: 13 }) }));
  const plate = pieces.find(({ part }) => part.id === 'piastra')!.body;

  /** Porta una molla verso `to` e dice a che punto è. Col movimento ridotto c'è già: si vedono solo pose d'arrivo. */
  const drive = (spring: Spring, to: number, dt: number): number => {
    if (reducedMotion) spring.snap(to);
    else spring.target = to;
    return spring.step(dt);
  };
  /** Da quanti secondi sono scoppiate le stelle filanti quando compaiono: col movimento ridotto sono già aperte. */
  const burstAge = reducedMotion ? 9 : 0;

  // ---------------------------------------------------------------- dove si è
  /** Quanto si è in ogni posto, dopo le deviazioni. */
  const share = Object.fromEntries(PLACE_NAMES.map((name) => [name, 0])) as Record<PlaceName, number>;
  const detours = DETOURS.map((name) => new Spring({ stiffness: 34, damping: 11.7 }, name === 'righe' ? 1 : 0));
  /** Con «Cambia forma» si torna a guardare il fascio intero, finché non si passa a un'altra sezione o si preme un tasto della scheda. */
  const free = new Spring({ stiffness: 34, damping: 11.7 });
  let section: PlaceName | null = null;
  /** La forma di cui si è premuto il nome: resta finché non se ne preme un altro o si passa oltre. */
  let chosen: (typeof DETOURS)[number] = 'righe';
  const presence = new Float32Array(Object.keys(FORM).length);
  const journey = new Journey(FORM.vortice, (from, to) => {
    for (let i = 0; i < STRIPS; i++) strips.strings[i]!.z = lagOf(to, i, uniforms.leaf.value);
    strips.dye(from, to);
    if (to === FORM.festa) uniforms.age.value = burstAge;
  });
  /** La carta del foglio, in `PAPERS`. La scheda può sceglierla anche prima che si entri: si azzera uscendo. */
  let paper = 0;
  /** Secondi da quando si è premuto «Cambia forma». */
  let sinceCommand = 9;
  /** Telefono sdraiato: la stessa soglia di `panel.css`. */
  const lying = matchMedia('(max-height: 520px)');
  let { aspect } = camera;
  let places = placesFor(aspect, lying.matches);
  const room: Room = { ...REST_ROOM };
  const restRoom: Room = { ...REST_ROOM };
  /** Da dove si guarda la posa di riposo: il vortice resta in asse con lei anche mentre la camera è altrove. */
  const stageEye = new THREE.Vector3(2, -0.2, 7.1);
  const seen = stageEye.clone();
  const spot = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const upright = new THREE.Quaternion();
  const haze = uniform(0);

  const delivery = new Delivery(reducedMotion, () => {
    uniforms.age.value = burstAge;
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.9, rate: 1.25 });
    emit({ type: 'tap', strength: 0.6 });
  });
  const ignition = new Ignition(reducedMotion, () => {
    // L'impulso del marchio riparte da capo insieme alla corrente.
    state.beat = 0;
    emit({ type: 'sfx', id: 'wire_spark', gain: 0.8, rate: 0.8 });
    emit({ type: 'tap', strength: 0.4 });
  });

  /** Le inquadrature: quelle di `posti.ts`, con le deviazioni e i due posti che cambiano da soli. */
  const shots = Object.fromEntries(
    PLACE_NAMES.map((name) => {
      const look: [number, number, number] = [0, 0, 0];
      const mixed = (field: keyof WorldShot, axis: Axis = 0): number => {
        let value = 0;
        if (name !== 'righe') value = read(places[name].shot, field, axis);
        else {
          for (let i = 0; i < DETOURS.length; i++) {
            const other = DETOURS[i]!;
            value += read(other === 'riposo' ? REST_SHOT : places[other].shot, field, axis) * detours[i]!.value;
          }
        }
        return lerp(value, read(REST_SHOT, field, axis), free.value);
      };
      const out = (value: number, burst: number): number => (name === 'consegna' ? value + burst * delivery.recoil.value * (1 - free.value) : value);
      const shot: WorldShot = {
        get look() {
          look[0] = mixed('look', 0);
          look[1] = mixed('look', 1);
          look[2] = mixed('look', 2);
          return look;
        },
        get distance() { return out(mixed('distance'), 0.2); },
        get elevation() { return mixed('elevation'); },
        get orbit() { return out(mixed('orbit'), -0.1); },
        get yaw() { return mixed('yaw'); },
        get pitch() { return mixed('pitch'); },
        get roll() { return out(mixed('roll'), -0.2) + (name === 'consegna' ? delivery.roll * 0.1 : 0); },
        get fov() { return out(mixed('fov'), -24); },
      };
      return [name, shot];
    }),
  );

  // ---------------------------------------------------------------- tempo
  // Con il movimento ridotto la corrente c'è lo stesso, ferma in sette punti della carta.
  const running: Pulse[] = pulses.map((_, i) =>
    reducedMotion ? { u: -0.9 + i * 0.29, s: 0.3 + ((i * 0.37) % 0.5), energy: 1, tone: i % 3 === 1 ? 1 : 0, age: 1 } : { u: 0, s: 9, energy: 0, tone: 0, age: 0 },
  );
  const target = new THREE.Vector3();
  const lampTint = new THREE.Color();
  const loud = EMOTIONS.map(() => new Spring({ stiffness: 60, damping: 11 }));
  let clock = 0;
  let nextPulse = 0;
  let cursor = 0;
  let front = 0;
  let level = 0;
  let pushes = 0;
  let form = 0;
  /** L'ora della visita e l'ultima posizione vista del nodo ambra: vanno insieme, tranne al tasto d'accensione. */
  let isNight = false;
  let node = false;
  let seed = 7;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const spawn = (): void => {
    Object.assign(running[cursor]!, { u: random() * 2 - 1, s: -0.06, energy: 1, tone: random() < 0.62 ? 0 : 1, age: 0 });
    cursor = (cursor + 1) % running.length;
  };

  const hands = createHands({
    camera, strips, sheet, delivery, ignition, share, emit,
    isCalm: reducedMotion,
    onDischarge() {
      state.beat = 0;
      emit({ type: 'tap', strength: 0.5 });
    },
    onSpark: (wave) => loud[wave]!.kick(9),
  });

  // Ciò che la scheda chiede coi suoi tasti.
  const line = new AbortController();
  onErrand('forma', (i) => void (chosen = DETOURS[i]!), line.signal);
  onErrand('carta', (i) => {
    paper = i;
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.5, rate: 1.5 });
  }, line.signal);
  onErrand('accendi', () => ignition.toggle(), line.signal);
  onErrand('manda', hands.resend, line.signal);
  onErrand('telo', hands.whirl, line.signal);
  onErrand('scintilla', hands.spark, line.signal);
  // Dopo «Cambia forma» si guarda il fascio intero: qualunque tasto della scheda riporta al posto, dove la risposta si vede.
  for (const errand of ERRANDS) onErrand(errand, () => void (free.target = 0), line.signal);

  /** Un valore si dice alla scheda solo quando cambia: ogni volta il browser rifà i conti dello stile. */
  const said = new Map<`--${string}`, number>();
  const tell = (name: `--${string}`, value: number): void => {
    if (said.get(name) === value) return;
    said.set(name, value);
    signal(name, value);
  };

  /** Il nodo ambra accende la corrente e non la notte: cambia nome, sul suo comando e accanto al puntatore. */
  const hourName = rig.controls.find(({ id }) => id === SWITCH)?.label ?? '';
  let switchName = hourName;
  const nameSwitch = (next: string): void => {
    if (switchName === next) return;
    switchName = next;
    emit({ type: 'control', id: SWITCH, label: next });
  };

  /**
   * In ogni posto i cerchi di carta sono solo una cornice: se si lasciassero toccare come a riposo, un dito che cerca ciò che hanno dietro
   * cambierebbe forma al fascio e perderebbe il posto.
   */
  const rings: THREE.Object3D[] = [];
  rig.root.traverse((object) => {
    if (object.userData.controlId === RINGS) object.traverse((child) => void rings.push(child));
  });
  let canTouchRings = true;
  const letTouchRings = (next: boolean): void => {
    if (canTouchRings === next) return;
    canTouchRings = next;
    for (const ring of rings) ring.raycast = next ? (Object.getPrototypeOf(ring) as THREE.Object3D).raycast : () => undefined;
  };

  const reset = (): void => {
    said.clear();
    uniforms.bare.value.setScalar(0);
    front = state.night ? NIGHT_REACH.far : 0;
    level = state.night ? 1 : 0;
    form = state.form;
    isNight = node = state.night;
    pushes = state.pushes;
    sinceCommand = 9;
    section = null;
    chosen = 'righe';
    free.snap(0);
    detours.forEach((spring, i) => spring.snap(DETOURS[i] === 'righe' ? 1 : 0));
    pieces.forEach(({ lift }) => lift.snap(0));
    delivery.reset();
    ignition.reset();
    sheet.reset();
    hands.reset();
    journey.snap(REST_FORMS[form]!);
    tell('--notte', level);
    tell('--forma', journey.to);
    tell('--piega', form);
    tell('--spinte', pushes);
    tell('--posto', 0);
    tell('--tasto', 0);
    tell('--foglio', paper + 1);
  };
  /** Alla scheda non si dice più niente: ogni valore torna a zero, com'è quando la stanza non c'è. */
  const letGo = (): void => {
    paper = 0;
    for (const name of said.keys()) tell(name, 0);
    nameSwitch(hourName);
    letTouchRings(true);
  };

  /**
   * Le coccarde della sala stanno dietro alle coppe e al marchio per chi guarda dal posto del podio, che è di lato: messe in fila davvero,
   * la parallasse le porterebbe fuori posto. La camera che si sporge col puntatore non conta, se no le coccarde le correrebbero dietro.
   */
  const inHall = new THREE.Vector3();
  const behind = (stand: number, y: number, depth: number, aside: { x: number; y: number }): THREE.Vector3 => {
    const { look, orbit, elevation, fov } = places.podio.shot;
    const lens = REST_TAN / Math.tan((fov * Math.PI) / 360);
    const { x } = STANDS[stand]!;
    const away = depth / Math.max(1, camera.position.z - STANDS_Z);
    const right = Math.tan(orbit + Math.atan(aside.x / lens));
    const up = Math.tan(elevation + Math.atan(aside.y / lens));
    return inHall.set(x + (x - look[0]) * away - depth * right, y + (y - look[1]) * away - depth * up, STANDS_Z - depth).divideScalar(K);
  };
  /** A riposo la coccarda grande è dietro al marchio e le piccole ai lati; nella sala ognuna sta dietro al suo piedistallo. */
  const setMedals = (hallShare: number, aside: { x: number; y: number }): void => {
    const { eye, core, wide, medals, turns, time, flow } = uniforms;
    const side = clamp(wide.value * 0.72, 3.4, 6.6);
    const lean = -2.6 / eye.value.z;
    const large = medals[0]!.value;
    const left = medals[1]!.value;
    const right = medals[2]!.value;
    large.set(eye.value.x * lean, eye.value.y * lean, -2.6, Math.max(core.value * 1.62, 6.6));
    left.set(-side, -3.5, -1.6, 2.7);
    right.set(side, 3.5, -4.2, 3.6);
    if (hallShare > 0) {
      mingle(large, behind(0, 0.36, 2.1, aside), 3.5, hallShare);
      mingle(left, behind(1, -0.3, 1.6, aside), 2.3, hallShare);
      mingle(right, behind(2, -0.72, 1.6, aside), 2.1, hallShare);
    }
    const turn = time.value * 0.03 + flow.value * 0.6;
    turns.value.set(turn + hands.medals[0]!.turn, hands.medals[1]!.turn - turn, turn + hands.medals[2]!.turn);
  };

  const mingle = (medal: THREE.Vector4, to: THREE.Vector3, radius: number, amount: number): void => {
    medal.set(lerp(medal.x, to.x, amount), lerp(medal.y, to.y, amount), lerp(medal.z, to.z, amount), lerp(medal.w, radius, amount));
  };

  /** Mette nella stanza ciò che chiedono i posti, ognuno per la sua parte. */
  const furnish = (rest: number): void => {
    restRoom.haloX = stageEye.x * (WALL_Z / stageEye.z);
    restRoom.haloY = stageEye.y * (WALL_Z / stageEye.z);
    for (const field of ROOM_FIELDS) {
      let value = restRoom[field] * rest;
      for (const name of PLACE_NAMES) value += places[name].room[field] * share[name];
      room[field] = value;
    }
    const wall = backdrop.uniforms;
    // Passando dietro al marchio la camera attraverserebbe la parete, che da lì non si vede: le sta sempre alle spalle.
    wall.back.value = Math.min(room.back, camera.position.z - 1.5);
    wall.floor.value = Math.min(room.floor, camera.position.y - 0.3);
    wall.bend.value = room.bend;
    wall.spread.value = room.spread;
    light.halo.value.set(room.haloX, room.haloY, room.haloZ);
    light.power.value = room.glow;
    light.room.value = room.light;
    light.beam.value = room.beam;
    light.aim.value.set(room.aimX, room.aimY, room.aimZ);
    light.sun.target.position.copy(light.aim.value);
    light.sun.position.copy(KEY).multiplyScalar(16).add(light.aim.value);
    haze.value = room.haze;
    lens.uniforms.aperture.value = room.aperture;
    camera.getWorldDirection(forward);
    lens.uniforms.focus.value = Math.max(0.3, spot.set(room.sharpX, room.sharpY, room.sharpZ).sub(camera.position).dot(forward));

    // Il marchio va dove serve: sole, fermacarte, trofeo. L'imbardata del motore gira attorno a lui, quindi lo spostamento va tolto dal giro.
    const pivot = rig.root.parent!;
    pivot.getWorldQuaternion(upright).invert();
    const { lean } = hands;
    rig.root.position.set(room.markX + lean[0]!.value, room.markY + lean[1]!.value, room.markZ + lean[2]!.value).applyQuaternion(upright);
    rig.root.scale.setScalar(room.markSize);
    if (room.flat > 0.001) for (const hoop of hoops) hoop.quaternion.slerp(FLAT, room.flat);
    seal.amount.value = ease(share.filigrana, 0.55, 1);
    // In controluce l'ombra del marchio è piena: il chiaro che ci cadrebbe dentro la farebbe marrone.
    light.sun.shadow.intensity = lerp(0.8, 0.95, share.filigrana);
    if (share.filigrana > 0) seal.follow(rig.root.getWorldPosition(spot), room.markSize);

    // Il cavo resta attaccato alla piastra comunque la si giri.
    plate.updateWorldMatrix(true, false);
    uniforms.plug.value.copy(PLUG).applyMatrix4(plate.matrixWorld).divideScalar(K);
    uniforms.side.value.setFromMatrixColumn(plate.matrixWorld, 0).normalize();
    uniforms.back.value.setFromMatrixColumn(plate.matrixWorld, 2).normalize().negate();
  };

  const mist = mix(vec3(0.74, 0.77, 0.67), vec3(0.012, 0.035, 0.034), light.night);
  const density = exp(positionView.z.mul(haze).pow2().negate()).oneMinus() as unknown as FloatNode;
  return {
    environment,
    background: new THREE.Color('#DCE2D5'),
    fog: fog(mist, density) as unknown as THREE.Node,
    solid: enamel.solid,
    view: { elevation: REST_SHOT.elevation, yaw: REST_SHOT.yaw, pitch: REST_SHOT.pitch },
    shots,
    wipeSeconds: 0.8,
    wipe: paperBlind,
    compose: lens.compose,
    hand: hands.hand,
    onTap: hands.onTap,
    onEnter: reset,
    onLeave: letGo,
    release() {
      // Fuori da questa scena il marchio sta al centro e intero.
      rig.root.position.setScalar(0);
      rig.root.scale.setScalar(1);
    },
    update({ dt, explode, pointer, shot, cue, aside }) {
      const moving = reducedMotion ? 0 : dt;
      clock += moving;
      uniforms.time.value = clock;
      uniforms.age.value += dt;
      // Si accumula: moltiplicando il tempo totale, a fine spinta la corrente tornerebbe indietro.
      enamel.uniforms.turn.value += moving * (1 + state.boost * 2.2);
      enamel.uniforms.beat.value = state.beat;
      uniforms.flow.value += moving * state.boost * 1.4;
      hands.update(dt);
      uniforms.leaf.value = clock * 0.22 + hands.pages.turn;

      // ---- dove si è: smontando l'oggetto si torna alla posa di riposo
      if (camera.aspect !== aspect) {
        aspect = camera.aspect;
        places = placesFor(aspect, lying.matches);
      }
      if (state.form !== form) {
        form = state.form;
        sinceCommand = 0;
        if (section) free.target = 1;
        tell('--piega', form);
      }
      sinceCommand += dt;
      let now: PlaceName | null = null;
      for (const name of PLACE_NAMES) if (shot(name) > 0.5) now = name;
      if (now !== section) {
        section = now;
        chosen = 'righe';
        free.target = 0;
      }
      drive(free, free.target, dt);
      const kept = (1 - clamp(explode, 0, 1)) * (1 - free.value);
      const detour = (cue && DETOURS[DETOUR_CUES.indexOf(cue)]) || chosen;
      for (let i = 0; i < DETOURS.length; i++) drive(detours[i]!, DETOURS[i] === detour ? 1 : 0, dt);
      // Il posto da dire è quello che si vede: a riposo, e guardando il fascio intero, nessuno.
      const here = section === 'righe' ? detour : section;
      const isAway = here !== null && here !== 'riposo' && free.target === 0;
      tell('--posto', isAway ? PLACE_NAMES.indexOf(here) + 1 : 0);
      letTouchRings(!isAway);
      let rest = 1;
      for (const name of PLACE_NAMES) share[name] = shot(name) * kept;
      const lines = share.righe;
      for (let i = 0; i < DETOURS.length; i++) {
        const name = DETOURS[i]!;
        if (name === 'righe') share.righe += lines * (detours[i]!.value - 1);
        else if (name !== 'riposo') share[name] += lines * detours[i]!.value;
      }
      delivery.update(share.consegna, dt);
      ignition.update(share.accensione, dt);
      // Il buio comincia prima di arrivare al tasto e finisce dopo: il nodo ambra cambia mestiere solo quando si è lì.
      const isAtKey = share.accensione > 0.5;
      nameSwitch(!isAtKey ? hourName : ignition.phase === 'buio' ? 'Accendi' : 'Spegni');
      presence.fill(0);
      for (const name of PLACE_NAMES) {
        rest -= share[name];
        presence[name === 'consegna' && delivery.isOut ? FORM.festa : places[name].form]! += share[name];
      }
      rest = Math.max(0, rest);
      // Chi preme il nome del vortice vuole il vortice, anche se a riposo la carta ha cambiato forma.
      const vortex = Math.min(rest, lines * detours[DETOURS.indexOf('riposo')]!.value);
      presence[FORM.vortice]! += vortex;
      presence[REST_FORMS[form]!]! += rest - vortex;
      if (reducedMotion) journey.snap(strongest(presence));
      else journey.update(presence, dt, sinceCommand < TRIP + 0.1 ? 1 : 1.35);
      uniforms.from.value = journey.from;
      uniforms.to.value = journey.to;
      uniforms.morph.value = journey.amount * TRIP;
      uniforms.roll.value = delivery.roll;
      if (delivery.roll > 0) {
        const { markX, markY, markZ } = places.consegna.room;
        const away = camera.position.z - markZ;
        const dx = (camera.position.x - markX) / away;
        const dy = (camera.position.y - markY) / away;
        uniforms.bore.value.set((markX - dx * markZ) / K, (markY - dy * markZ) / K, dx, dy);
      }
      tell('--forma', journey.amount < 0.5 ? journey.from : journey.to);
      // La scheda si scurisce insieme alla stanza: scorrendo in fretta non ci si arriva nemmeno.
      tell('--tasto', ignition.phase === 'buio' && ignition.blackout < 0.4 ? 0 : Ignition.PHASES.indexOf(ignition.phase));

      // ---- le parole indicano le cose
      for (let i = 0; i < loud.length; i++) uniforms.loud.value.setComponent(i, drive(loud[i]!, cue === WAVE_CUES[i] || hands.wave === i ? 1 : 0, dt));
      // Da vicino, e attaccata al cavo, la spinta è solo un sussulto: coi suoi giri la piastra nasconderebbe la corrente.
      const tie = share.accensione + share.retro;
      for (const { part, body, cue: name, lift } of pieces) {
        const up = drive(lift, cue === name ? 1 : 0, dt) * 0.7 + share.pezzi * 0.75;
        if (Math.abs(up) > 0.001) part.object.position.z += up * LAYERS[part.id]!;
        if (part.id !== 'carta') body.rotation.y = lerp(body.rotation.y, Math.sin(body.rotation.y) * 0.12, tie);
      }

      // ---- l'occhio del vortice segue la camera solo quando è a riposo
      if (rest > 0.995) seen.copy(camera.position);
      stageEye.copy(seen).lerp(camera.position, ease(rest, 0.9, 1));
      uniforms.eye.value.copy(stageEye).divideScalar(K);
      uniforms.wide.value = (REST_TAN * stageEye.z * camera.aspect) / K + Math.abs(uniforms.eye.value.x) * 0.5;
      uniforms.core.value += (4.15 + explode * 1.7 - uniforms.core.value) * Math.min(1, dt * 5);
      setMedals(share.podio, aside);
      const { from, to, amount } = journey;
      const inBloom = (to === FORM.coccarde ? amount : 0) + (from === FORM.coccarde && from !== to ? 1 - amount : 0);
      studs.update(uniforms.medals, ease(inBloom, 0.6, 1));
      furnish(rest);
      cover.update(share.libro);
      sheet.update(share.foglio, dt);
      const { bare } = uniforms;
      const sink = reducedMotion ? 1 : dt / SINK;
      bare.value.x += clamp((paper > 0 ? 1 : 0) - bare.value.x, -sink, sink);
      bare.value.y += clamp((paper > 1 ? 1 : 0) - bare.value.y, -sink, sink);
      tell('--foglio', paper + 1);
      hall.update(share.podio);

      // ---- giorno e notte. La notte si allarga dal nodo ambra, che è l'interruttore
      if (state.night !== node) {
        node = state.night;
        // Al buio lo stesso nodo accende la corrente, e l'ora del resto della visita rimane quella di prima.
        if (!isAtKey) isNight = !isNight;
        else ignition.toggle();
      }
      const goal = isNight || ignition.isNight ? NIGHT_REACH.far : 0;
      if (switchNode) switchNode.getWorldPosition(light.origin.value);
      if (reducedMotion || (ignition.isNight && ignition.phase === 'buio')) front = goal;
      else if (front < goal) front = Math.min(goal, front + dt * (5 + front * 3.2));
      // Tornando giorno il buio lontano se ne va più in fretta: chi ha premuto aspetterebbe mezzo secondo prima di vedere qualcosa.
      else if (front > goal) front = Math.max(0, front - dt * (8 + front * 3.2 + Math.max(0, front - NIGHT_REACH.room) * 12));
      light.front.value = front;
      light.blackout.value = ignition.blackout;
      light.dawn.value = ignition.dawn;
      const isDark = ignition.phase === 'buio';
      const { spark, ember } = enamel.uniforms;
      spark.value += ((ignition.phase === 'acceso' || hands.isCharged ? 1 : isNight ? 0.5 : 0) - spark.value) * Math.min(1, dt * 6);
      ember.value += ((isDark ? ignition.blackout * (0.42 + 0.16 * Math.sin(clock * 2.6)) : goal > 0 ? 1 : 0) - ember.value) * Math.min(1, dt * 8);
      const aim = goal > 0 ? 1 : 0;
      level = reducedMotion ? aim : level + (aim - level) * Math.min(1, dt * 4.5);
      if (Math.abs(level - aim) < 0.004) level = aim;
      tell('--notte', level);
      lens.uniforms.dark.value = level;
      lens.uniforms.glow.value = 0.05 + level * 0.4;

      // ---- la corrente
      if (state.pushes !== pushes) {
        pushes = state.pushes;
        tell('--spinte', pushes);
        // Un colpo al marchio, dovunque lo si prenda, accende il buio e rispedisce la pagina già consegnata.
        hands.onTap();
        if (!reducedMotion) for (let i = 0; i < 3; i++) spawn();
      }
      nextPulse -= moving * (1 + state.boost * 3);
      if (nextPulse <= 0 && !reducedMotion) {
        spawn();
        nextPulse = 1.1 + random() * 0.8;
      }
      for (let i = 0; i < running.length; i++) {
        const pulse = running[i]!;
        pulse.s += moving * 0.16 * (1 + state.boost * 1.2);
        pulse.age += moving;
        const envelope = ease(pulse.age, 0, 0.35) * ease(8 - pulse.age, 0, 0.7);
        pulses[i]!.set(pulse.u, pulse.s, pulse.energy * envelope, pulse.tone);
      }

      // ---- la lampada
      const behind = share.filigrana;
      // Finché nessuno ha indicato niente sta da un lato di ciò che è a fuoco, e di giorno è spenta: di fronte si specchierebbe in mezzo alla piastra.
      const isIdle = pointer.x === 0 && pointer.y === 0;
      if (isIdle) target.set(room.sharpX - 1.7, room.sharpY + 1.5, room.sharpZ);
      else target.set(pointer.x, pointer.y, 0.5).unproject(camera);
      target.sub(camera.position).normalize();
      target.multiplyScalar((lens.uniforms.focus.value / Math.max(0.2, target.dot(forward))) * lerp(0.84, 1.07, behind)).add(camera.position);
      if (isDark || ignition.blackout > 0.5) target.copy(light.origin.value).addScaledVector(forward, -0.32);
      lamp.position.lerp(target, Math.min(1, dt * (isDark ? 20 : 6)));
      lamp.color.copy(lampTint.copy(lampDay).lerp(lampNight, level));
      // Con la camera vicina la lampada è vicina alle cose: la stessa luce la fa una fiamma più piccola.
      const near = Math.min(1, (lens.uniforms.focus.value / 7.1) ** 2);
      const inFront = isIdle ? level * 1.5 * (1 - share.retro) : 0.5 + level * 2.6;
      const flame = isDark ? 0.4 + 0.12 * Math.sin(clock * 2.6) : ignition.blackout > 0.5 ? 0.45 : 1;
      lamp.intensity = lerp(inFront, 2.4 + level * 2, behind) * near * flame;
    },
    dispose() {
      line.abort();
      for (const thing of [strips, backdrop, skylight, enamel, sheet, hall, studs, cover, lens, words, pages]) thing.dispose();
      light.sun.dispose();
    },
  };
}

