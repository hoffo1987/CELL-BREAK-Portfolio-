import * as THREE from 'three/webgpu';
import { float, texture, uniform, vec2 } from 'three/tsl';
import type { SolarisState } from '../../engine/artifacts/createSolaris';
import type { FloatNode, World, WorldContext, WorldFactory, WorldView } from '../../engine/worlds/types';
import { Asse } from './asse';
import { Campanaro } from './campanaro';
import { Campane } from './campane';
import { Cursore, Metro } from './cenni';
import { createSky } from './cielo';
import { Screen } from './compose';
import { Contorni } from './contorni';
import { Corda } from './corda';
import { Corvo } from './corvo';
import { Faville } from './faville';
import { Lanterne } from './lanterne';
import { Leggio } from './leggio';
import { Light } from './luce';
import { Mani, REACH } from './mani';
import { bellMaterial, type Noise, stageMaterial, type Textures } from './materia';
import { noiseMap, RAMPS } from './pixel';
import { bridgeTop, bridgeUnder, landing, rigging, walkway } from './ponte';
import type { Corner, Tools } from './posto';
import { type Plan, Regia } from './regia';
import { Ricordi } from './ricordi';
import { Sotto } from './sotto';
import { Quadrante, Stele } from './tappe';
import { Telaio } from './telaio';

/**
 * SOLARIS FRACTA, "Il ponte di notte": il gioco è un diorama di sprite in pixel, e qui il mondo si disegna davvero
 * a circa 270 righe, con le sue tinte e il suo retino. Il Ponte dei Rintocchi c'è tutto, in grandezza vera: leggendo lo si percorre
 * fino in fondo, e quando la campana ritrova il La le otto lanterne si accendono una dopo l'altra.
 */

const PLANS = {
  note: { eye: [-3.5, -0.62, 2.1], target: [-0.95, 0.3, 0], half: [1.12, 0.95], day: 0.55 },
  libro: { eye: [7.6, 1.5, 1.15], target: [7.56, -0.82, -0.72], half: [0.72, 0.56], day: 0.5, detour: { note: [0, 0.6, 4] } },
  ordito: { eye: [14.8, -0.1, 6.4], target: [14.8, 0.95, -1.75], half: [4.6, 3.3], facing: 0, day: 0.95 },
  // Dall'alto della passerella, di sbieco: il ponte corre via tutto intero, dalla porta vicina a quella in fondo.
  ponte: { eye: [15.5, 7, -6], target: [-10.5, 2.3, -29.3], half: [21, 17], facing: 0.84, day: 0.6, detour: { ordito: [0, 1.5, 0] } },
  campanaro: { eye: [15.6, 0.2, -21.6], target: [16.6, 4.6, -74], half: [13, 12.4], facing: 0, day: 0.85 },
  // Si scende di fianco alla passerella e si entra dalla prima arcata.
  sotto: { eye: [9.2, -9.6, -24], target: [-6, -7.6, -24], half: [7.4, 5.6], facing: Math.PI / 2, day: 0.95, detour: { campanaro: [-4, 1.7, 8.5] } },
  minuti: {
    eye: [-11, -0.8, -17],
    target: [-11, 5, -27.7],
    half: [3.8, 3.75],
    facing: 0,
    day: 0.32,
    detour: { sotto: [0, -1, 7.5] },
    upright: { target: [-11, 6.4, -27.7], half: [2.6, 2.35] },
  },
  riga: { eye: [-19.1, 0, -23.65], target: [-23.2, -1.25, -23.65], half: [2.4, 2.05], facing: Math.PI / 2, day: 0.25 },
  parole: { eye: [-27.55, -0.6, -20.3], target: [-27.55, -0.05, -26.3], half: [2.45, 2.15], facing: 0, day: 0.15 },
  voltati: { eye: [-36.5, 1.1, -25.7], target: [-29, 1.3, -25.2], half: [3.2, 2.9], facing: -Math.PI / 2, day: 0.02, moonrise: 1 },
  manca: { eye: [-26.6, 0.5, -23.2], target: [-33.6, 1.6, -23.8], half: [3.5, 3], facing: Math.PI / 2, day: 0.05, detour: { '': [0, 3, 0] } },
} satisfies Record<string, Plan>;

export async function loadScene(): Promise<WorldFactory> {
  const loader = new THREE.TextureLoader();
  const load = async (name: string): Promise<THREE.Texture> => {
    const map = await loader.loadAsync(`${import.meta.env.BASE_URL}models/solaris/${name}.png`);
    map.magFilter = THREE.NearestFilter;
    // Da lontano un pixel piccolo copre più pixel della texture: senza medie il ponte brulicherebbe a ogni passo.
    map.minFilter = THREE.NearestMipmapLinearFilter;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    return map;
  };
  const [planks, stone] = await Promise.all([load('assi'), load('pietra')]);
  return (context) => createWorld(context, { planks, stone });
}

function createWorld({ rig, renderer, camera, reducedMotion, signal, emit }: WorldContext, maps: Textures): World {
  const state = rig.root.userData.solaris as SolarisState;
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  const time = uniform(0);
  const voice = uniform(0);
  const light = new Light();
  const noiseTexture = keep(noiseMap());
  const noise: Noise = (x, y) => texture(noiseTexture, vec2(x, y).div(32)).level(float(0)).r as unknown as FloatNode;
  const screen = new Screen(renderer, keep);
  const regia = new Regia(PLANS);
  const stage = keep(stageMaterial(maps, light));
  const sparks = new Faville(light, time, keep, reducedMotion);
  const tools: Tools = {
    light,
    noise,
    time,
    stage,
    shaped: (position) => stageMaterial(maps, light, position),
    sparks,
    reducedMotion,
    emit,
    keep,
    ripple: (at, power) => {
      if (!reducedMotion) screen.blow(at, power, camera);
    },
  };

  const environment = new THREE.Group();
  const sky = createSky(light, noise, time, keep);
  const solidOf = (geometry: THREE.BufferGeometry): THREE.Mesh => new THREE.Mesh(keep(geometry), stage);
  // Smontando, la pedana scende: la testata scende con lei, così resta appoggiata.
  const front = solidOf(landing());
  environment.add(sky.group, front, solidOf(rigging()), solidOf(walkway()), solidOf(bridgeTop()), solidOf(bridgeUnder()), sparks.sprite);

  const lamps = new Lanterne(tools);
  const bells = new Campane(tools);
  const crow = new Corvo(tools, camera, rig.root.getObjectByName('trave')!);
  const corners: Corner[] = [
    lamps,
    bells,
    crow,
    new Leggio(tools),
    new Telaio(tools),
    new Campanaro(tools),
    new Sotto(tools),
    new Quadrante(tools),
    new Asse(tools),
    new Stele(tools),
    new Contorni(tools),
    new Metro(tools),
    new Ricordi(tools, camera),
  ];
  corners.push(new Cursore(tools, corners, rig, screen.cells));
  /** Il punto da cui parte il suono: il labbro della campana. */
  const mouth = new THREE.Vector3(0, -0.3, 0.6);
  /** I cordini del Mi e del Sol. */
  const cords = [new THREE.Vector3(-1.5, -0.45, 0.1), new THREE.Vector3(1.5, -0.1, 0.1)];
  const rope = new Corda(tools, rig, state, (power, hasVoice) => {
    if (hasVoice) return;
    // Muta: solo aria e polvere, e il panno che si gonfia. Un luccichio sui due cordini dice da dove cominciare.
    tools.ripple(mouth, 0.22 + power * 0.2);
    sparks.spray(mouth, 10, { kind: 'dust', speed: 0.8, lift: 0.3, spread: [0.8, 0.1, 0.4] });
    for (const cord of cords) sparks.spray(cord, 6, { kind: 'gold', speed: 0.35, lift: 0.5, spread: [0.04, 0.16, 0.04] });
  });
  environment.add(rope.group, ...corners.map((corner) => corner.group));

  const solid = keep(bellMaterial(maps, light, noise, voice));
  rig.root.traverse((object) => {
    if (object instanceof THREE.Mesh) object.userData.patina = object.name === 'grande:solid' ? 1 : 0;
  });
  const lantern = rig.root.getObjectByName('fiamma')!;

  const view: WorldView = { elevation: 0.1, distance: 1.28, yaw: 0, pitch: 0, isGrounded: true, sway: 0 };
  /** Quanto si è davanti alla campana, a riposo. */
  let home = 1;
  const hand = new Mani(tools, corners, rope, () => home > 0.7);
  let strikes = 0;
  /** Le note giuste sentite finora, contate come fa l'oggetto: il Mi, e il Sol solo se viene subito dopo. Accendono i comandi della scheda. */
  let heard = 0;
  let shownNotes = -1;
  const loud = { mi: 0, sol: 0 };
  const listen = (): void => {
    if (state.mi > loud.mi) heard = 1;
    if (state.sol > loud.sol) heard = heard === 1 ? 2 : 0;
    if (state.voice > 0.5) heard = 2;
    else if (heard === 2 && state.voice === 0 && state.sol === 0) heard = 0;
    loud.mi = state.mi;
    loud.sol = state.sol;
    if (heard === shownNotes) return;
    shownNotes = heard;
    signal('--note', heard);
  };
  let level = -1;
  /** Ritrovato il La si fa giorno. */
  let dawn = 0;

  /** La campana ha la sua voce: il cerchio d'aria, il lampo, le altre che rispondono, le lanterne in fila. */
  const ring = (): void => {
    lamps.ring();
    bells.answer();
    crow.scare();
    light.wave.value = 0;
    if (reducedMotion) return;
    light.waveLight.value = 1;
    light.flash.value = 0.9;
    tools.ripple(mouth, 1);
    sparks.spray(mouth, 46, { kind: 'gold', speed: 2.6, lift: 1.8, spread: [0.9, 0.05, 0.6] });
  };

  return {
    environment,
    background: new THREE.Color(RAMPS.cielo[0]),
    solid,
    view,
    shots: regia.shots,
    hand,
    onTap: (ray) => hand.knock(ray),
    compose: screen.compose,
    wipeSeconds: 0.75,
    wipe: screen.wipe,
    onEnter() {
      // Il mondo resta in memoria fra una visita e l'altra: se intanto la campana è tornata muta, si riparte dalla sera.
      if (!state.isLit) dawn = 0;
      strikes = state.strikes;
      sparks.clear();
      rope.reset();
      for (const corner of corners) corner.reset?.();
      light.waveLight.value = 0;
      light.flash.value = 0;
      level = shownNotes = -1;
      heard = 0;
      regia.reset();
    },
    onLeave() {
      signal('--voce', 0);
      signal('--note', 0);
    },
    onImpact(origin) {
      sparks.spray(origin, 14, { kind: 'gold', speed: 1.8, lift: 1.6, spread: [0.1, 0.1, 0.1] });
    },
    update(frame) {
      const { dt, time: now, enter, explode } = frame;
      screen.fit();
      screen.step(dt);
      regia.aim(camera, frame, screen.rows);
      screen.coarse.value = enter > 0.86 || reducedMotion ? 1 : enter > 0.6 ? 2 : 4;
      if (!reducedMotion) time.value = now;
      view.elevation = camera.aspect < 1 ? 0.21 : 0.1;
      home = regia.atHome;
      front.position.y = -0.4 * explode;
      for (const object of sky.follow) object.position.copy(camera.position);
      sparks.pixel.value = regia.pixel(screen.rows);
      hand.pixel = regia.pixel(screen.height);
      hand.reach = home > 0.7 ? Math.max(REACH, camera.position.z + 4) : REACH;

      if (state.strikes !== strikes) {
        strikes = state.strikes;
        ring();
      }
      if (light.waveLight.value > 0) light.wave.value += dt * (7 + light.wave.value * 0.75);
      light.waveLight.value = Math.max(0, light.waveLight.value - dt / 3.4);
      light.flash.value = Math.max(0, light.flash.value - dt / 1.6);
      sparks.step(dt);
      rope.update(frame);
      // Il corvo sta sul giogo: quando si inclina se ne va.
      if (rope.strain > 0.3 && home > 0.7) crow.scare();
      for (const corner of corners) corner.update?.(frame);
      hand.glint(frame, camera);

      const morning = state.isLit ? 1 : 0;
      dawn += (morning - dawn) * (reducedMotion ? 1 : Math.min(1, dt * 0.9));
      if (Math.abs(morning - dawn) < 0.004) dawn = morning;
      lamps.light(frame, state.isLit, dawn);
      light.day.value = Math.max(regia.hour.day, dawn);
      // Al mattino la luna piena è ancora lì, dalla parte opposta al sole, ma non fa più quasi luce.
      light.setMoonrise(regia.hour.moonrise * (1 - dawn * 0.55));
      voice.value = state.voice;
      light.lanternLight.value = state.lantern;
      lantern.localToWorld(light.lantern.value.set(0, 0.35, 0));

      listen();
      // La scheda si indora in quattro scatti: a ogni valore nuovo il browser ricalcola lo stile di tutta la pagina.
      const next = Math.ceil(state.voice * 4) / 4;
      if (next !== level) {
        level = next;
        signal('--voce', next);
      }
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      for (const map of Object.values(maps)) (map as THREE.Texture).dispose();
    },
  };
}
