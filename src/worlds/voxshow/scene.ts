import { RectAreaLightTexturesLib } from 'three/addons/lights/RectAreaLightTexturesLib.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import { abs, acesFilmicToneMapping, float, length, max, smoothstep, step, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { loadModel, type Model } from '../../engine/models';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { Air } from './air';
import { Booth } from './booth';
import { StudioDoor } from './door';
import { ASPECT } from './film';
import { Gear } from './gear';
import { buildHall, SCREEN, UNIT } from './hall';
import { Lens } from './lens';
import { type LightCues, Lights } from './lights';
import { HEAD, People } from './people';
import { Pieces } from './pieces';
import { Planks } from './planks';
import { DIRECTIONS, NAMES, PASSAGES, PLANS, type ShotName } from './plans';
import { FONTS } from './prints';
import { NEXT_LABEL, Puppets } from './puppets';
import { Seats } from './seats';
import { Crew, hallAxis, shiftLens } from './stations';
import { onTelo, type ProgramName, PUNCH, STREAMER, Telo } from './telo';
import { VoiceRing } from './voice';
import { VOICES } from './voices';

/**
 * VOXSHOW, "Sala buia": la sala lavora mentre si legge. Il telo è la luce principale e cambia programma con la battuta,
 * il copione sta sotto la lampada del leggio, e la mano di chi guarda fa ombra nel fascio del proiettore.
 */

/** Chi passa di corsa sopra una parola non fa scattare niente: ci si deve fermare tanto così, in secondi. */
const DWELL = 0.08;
/** Di quanto la camera a riposo guarda dall'alto, in radianti. */
const TILT = 0.09;
/** Su questi programmi la mano fa ombra; sugli altri due prende le tracce. */
const isShadowPlay = (name: ProgramName): boolean => name !== 'aderenza' && name !== 'montaggio';

/** La sala vera del gioco si scarica insieme alla scena; le schermate del progetto si proiettano sul telo. */
export async function loadScene(): Promise<WorldFactory> {
  const [hall, studio] = await Promise.all([loadModel('voxshow/sala.glb'), loadModel('voxshow/postazione.glb'), ...FONTS.map((font) => document.fonts.load(font).catch(() => undefined))]);
  return (context) => createWorld(context, hall, studio);
}

function createWorld({ project, rig, renderer, camera, reducedMotion, signal, emit }: WorldContext, hallModel: Model, studioModel: Model): World {
  THREE.RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());

  const time = uniform(0);
  /** 0-1: si sta registrando. */
  const rec = uniform(0);

  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  /** Tutta la sala, sul suo asse. */
  const canvas = new THREE.Group();
  environment.add(canvas);

  // ---------------------------------------------------------------- telo e ombre
  const loader = new THREE.TextureLoader();
  const photos = project.shots.map((shot) => {
    const map = keep(loader.load(shot.src));
    map.colorSpace = THREE.SRGBColorSpace;
    return map;
  });
  const puppets = new Puppets(reducedMotion);
  const telo = keep(new Telo({ project, puppets, reducedMotion, photos }));
  canvas.add(telo.group);

  // ---------------------------------------------------------------- sala, porta, cabina, amici
  /** Luci di sala: in proiezione restano accese solo quelle basse, e si spengono quasi del tutto quando si registra. */
  const house = uniform(1);
  const hall = keep(buildHall(hallModel, house as unknown as FloatNode));
  canvas.add(hall.group);
  const door = keep(
    new StudioDoor(studioModel, hall.material, (sound) => {
      if (sound === 'knock') emit({ type: 'sfx', id: 'wood_block', gain: 0.8, rate: 0.72 });
      else if (sound === 'latch') emit({ type: 'sfx', id: 'lantern_door', gain: 0.6, rate: 0.8 });
      else emit({ type: 'sfx', id: 'part_tap', gain: 0.7, rate: 0.6 });
    }),
  );
  const booth = keep(new Booth(hall.material));
  const people = keep(new People());
  const seats = keep(new Seats(people.rim as unknown as Vec3Node));
  canvas.add(door.group, booth.group, people.hall, seats.group);
  environment.add(people.stage);
  const voice = keep(new VoiceRing());
  environment.add(voice.mesh);

  const planks = keep(new Planks(renderer, telo.group, rec as unknown as FloatNode));
  canvas.add(planks.apron);
  environment.add(planks.stage);
  const air = keep(new Air(time as unknown as FloatNode, rec as unknown as FloatNode, booth.arc as unknown as FloatNode, reducedMotion));
  canvas.add(air.beam);
  environment.add(air.dust);

  // ---------------------------------------------------------------- materia dell'oggetto
  const gear = keep(new Gear());
  for (const mesh of meshesOf(rig.root)) {
    // Il velo dell'antipop e la rete del microfono lasciano passare la luce: fanno ombra il cerchio, il telaio e la capsula.
    mesh.castShadow = mesh.parent?.name !== 'velo-vero' && mesh.parent?.name !== 'rete';
    mesh.receiveShadow = true;
  }
  const node = (name: string): THREE.Object3D => {
    const found = rig.root.getObjectByName(name);
    if (!found) throw new Error(`voxshow: manca il gruppo "${name}"`);
    return found;
  };
  const led = node('led:solid');
  const neck = node('collo');
  const head = node('barrel');
  /** Dov'è girato il collo d'oca nell'oggetto: si torna sempre lì. */
  const NECK = neck.rotation.y;
  /** I fogli del copione: il motore segna qui sopra la mano che ci passa. */
  const sheet = meshesOf(node('page-0'))[0]!;

  const lights = keep(new Lights(canvas, environment, { lamp: node('lamp'), paper: node('stack'), sign: node('sign'), studio: door.lamp }));
  const cues: LightCues = {
    left: telo.left, right: telo.right, power: 1, eye: 1, level: 0, bass: 0, atDoor: 0, atBooth: 0, atSheets: 0, atSign: 0, red: 0, desk: 0, dusk: 0, apart: 0, axis: 0,
  };

  // ---------------------------------------------------------------- stato
  const crew = new Crew(PLANS, PASSAGES);
  const view = { elevation: TILT, yaw: 0.16, pitch: 0, isGrounded: true };
  const optics = keep(new Lens());
  const pieces = new Pieces(rig);
  const place = new THREE.Vector3();
  const spot = { x: 0, y: 0.5 };
  /** La parte che si sta leggendo, se la camera ci è già arrivata. */
  let scene: ShotName | null = null;
  /** Secondi da quando ci si è. */
  let since = 0;
  let level = 0;
  let isRecording = false;
  /** Luce del telo: 0 = la macchina è spenta. */
  let power = 1;
  let eye = 1;
  let look = 0;
  /** Che cosa sta tenendo la mano. */
  let held: 'ombra' | 'traccia' | 'montaggio' | 'bobina' | null = null;
  let hasPlayed = false;
  /** Secondi dall'ultima volta che il puntatore era sul telo. */
  let unseen = 99;
  let lastGap = 0;
  let wasMatched = false;
  let voiceAt = 0;
  /** La parola della scheda sotto il puntatore, da quanto ci sta, e quella a cui la sala ha già risposto. */
  let near: string | null = null;
  let nearFor = 0;
  let pointed: string | null = null;
  /** Quello che la scheda già sa: riscriverle una proprietà le fa rifare i conti di tutto il foglio. */
  const said = new Map<string, number>();
  const tell = (name: `--${string}`, value: number): void => {
    if (said.get(name) === value) return;
    said.set(name, value);
    signal(name, value);
  };
  const shine = new THREE.Color();
  /** Secondi da quando si è guardato l'ultima volta di che colore è la luce sulla carta. */
  let shineAt = 0;
  const tellOnce = { page: false, door: false };
  /** Col dito la mano resta un po' dopo averlo alzato, se no un tocco non farebbe in tempo a vedersi. */
  const isTouch = !window.matchMedia('(hover: hover)').matches;
  const LINGER = isTouch || reducedMotion ? 2.8 : 0.4;
  /** Col dito nessun puntatore fa scoprire le ombre: a chi resta fermo davanti al telo un uccello passa da solo, una volta. */
  let isInvited = !isTouch || reducedMotion;
  /** Secondi dall'inizio di quel volo, -1 = non sta volando. */
  let flight = -1;

  /** Mette in macchina il programma di questa battuta. I titoli di coda si chiamano anche da «Proiezione». */
  const load = (): void => {
    const show = pointed === 'titoli' && scene === 'proiezione' ? 'coda' : scene ? DIRECTIONS[scene].show : 'film';
    if (telo.show(show) && !reducedMotion) emit({ type: 'sfx', id: 'dial_click', gain: 0.24, rate: 0.7 });
  };
  const enter = (next: ShotName | null): void => {
    scene = next;
    // Col movimento ridotto ci si arriva con uno stacco, a cose fatte: la porta è già aperta e la macchina gira. La pagina resta dov'è.
    since = reducedMotion ? 9 : 0;
    tellOnce.page = reducedMotion;
    tellOnce.door = false;
    telo.still = (next && DIRECTIONS[next].still) ?? 0;
    telo.drag = null;
    load();
    if (next === 'rullo') power = reducedMotion ? 1 : 0;
  };
  /** Le parole indicano le cose: quello che cambia una volta sola succede qui, il resto lo segue `update`. */
  const point = (word: string | null): void => {
    pointed = word;
    load();
    telo.point(word);
    if (word === 'take') rig.onControl('pagina', 'down');
    else if (scene === 'casa' && word === 'bussa') door.knock();
    else if (scene === 'casa' && word === 'rossa') door.greet(true);
    else if (scene === 'rullo' && word === 'rullo') booth.spin = reducedMotion ? booth.spin : 3.4;
    else if (scene === 'rullo' && word === 'proiettore' && !reducedMotion) {
      // L'arco si spegne e si riaccende: il fascio parte un'altra volta.
      power = 0;
      since = 0.55;
    }
  };

  /** La bobina di sopra. Col movimento ridotto sta ferma: non si prende. */
  const overReel = (ray: THREE.Ray): boolean => scene === 'rullo' && !reducedMotion && ray.intersectsSphere(booth.grip);
  /** La poltrona vuota sotto il puntatore, 0 se non c'è. Nei dettagli la platea è sfocata, dalla cabina sta dietro il muro: lì non si tocca. */
  const overSeat = (ray: THREE.Ray): number => {
    if (scene === 'rullo' || (scene && DIRECTIONS[scene].aperture)) return 0;
    const seat = seats.under(ray, canvas.position.x);
    return seat && !people.isTaken(seat) ? seat : 0;
  };
  /** La mano sul telo: prende le tracce o fa ombra, secondo il programma. */
  const overTelo = (ray: THREE.Ray): boolean => onTelo(ray, canvas.position.x, spot);
  /** L'ombra sta dove si punta; col dito un po' più su, se no ci resterebbe sotto. */
  const cast = (): void => {
    unseen = 0;
    puppets.reach(spot.x, spot.y + (isTouch ? 0.1 : 0));
  };

  // Gli shader si preparano mentre c'è ancora la base, guardando da lì. Fino al primo ingresso non si scarta niente: se no la cabina,
  // che da lì resta fuori quadro, si compilerebbe arrivandoci, e la camera si fermerebbe a metà strada.
  const outside: THREE.Object3D[] = [];
  environment.traverse((object) => {
    if (!object.frustumCulled) return;
    object.frustumCulled = false;
    outside.push(object);
  });

  return {
    environment,
    background: new THREE.Color('#060504'),
    solid: gear.solid,
    surface: (surface) => gear.surface(surface),
    compose(buffers) {
      const { source, uv: at } = buffers;
      const halo = keep(bloom(source, 0.42, 0.55, 0.82)) as unknown as THREE.TextureNode;
      const lit = optics.picture(buffers).add(halo.rgb);
      const q = squareUv(at);
      const vignette = smoothstep(1.25, 0.35, length(q.mul(vec2(0.82, 1.05)))).mul(0.55).add(0.45);
      return acesFilmicToneMapping(lit.mul(vignette), float(1.12)) as unknown as Vec3Node;
    },
    wipeSeconds: STREAMER + PUNCH,
    wipe(at, progress) {
      // Streamer e punch: la barra attraversa e scopre la sala, il cerchio lampeggia e si chiude.
      const cross = STREAMER / (STREAMER + PUNCH);
      const x = progress.div(cross);
      const mask = step(at.x, x.sub(0.001));
      const bar = smoothstep(0.006, 0.003, abs(at.x.sub(x)));
      const close = smoothstep(cross, 1, progress);
      const disc = smoothstep(0.003, -0.003, length(squareUv(at)).sub(close.oneMinus().mul(0.16))).mul(step(cross, progress)).mul(step(close, 0.999));
      const alpha = max(bar, disc);
      return { mask: mask as unknown as FloatNode, front: vec4(vec3(1, 0.95, 0.84).mul(alpha), alpha) as unknown as Vec4Node };
    },
    view,
    shots: crew.shots,
    hand: {
      over({ ray }) {
        if (overReel(ray)) return { id: 'bobina', label: 'Fai girare la bobina', kind: 'hold' };
        if (scene === 'casa' && ray.intersectsBox(door.box)) return { id: 'porta', label: door.label };
        if (scene !== 'rullo' && people.isBlocking(ray)) return { id: 'testa', label: 'Chiedi di abbassarsi' };
        if (overSeat(ray)) return { id: 'poltrona', label: 'Prova la poltrona' };
        if (!overTelo(ray)) return null;
        if (telo.name === 'aderenza') return { id: 'traccia', label: 'Sposta la tua voce', kind: 'hold' };
        if (telo.name === 'montaggio') return { id: 'montaggio', label: 'Scorri le tracce', kind: 'hold' };
        cast();
        return { id: 'ombra', label: NEXT_LABEL[puppets.figure] };
      },
      down({ ray }) {
        const seat = overSeat(ray);
        if (overReel(ray)) held = 'bobina';
        else if (scene === 'casa' && ray.intersectsBox(door.box)) {
          door.touch(reducedMotion);
          return true;
        } else if (scene !== 'rullo' && people.ask(ray)) {
          emit({ type: 'sfx', id: 'part_tap', gain: 0.5, rate: 0.62 });
          return true;
        } else if (seat) {
          seats.press(seat);
          emit({ type: 'sfx', id: 'paper_slide', gain: 0.4, rate: 0.6 });
          return true;
        } else if (!overTelo(ray)) return false;
        else if (isShadowPlay(telo.name)) {
          held = 'ombra';
          cast();
          puppets.press(true);
        } else {
          held = telo.name === 'aderenza' ? 'traccia' : 'montaggio';
          if (held === 'traccia') telo.drag = telo.shift;
          else telo.push = 0;
        }
        return true;
      },
      move({ ray }, dx, dy) {
        if (held === 'bobina') {
          // La bobina sta a sinistra di chi la spinge: trascinando in giù va avanti, in su torna indietro.
          booth.spin = THREE.MathUtils.clamp(booth.spin - (dy - dx * 0.35) * 34, -7, 7);
        } else if (held === 'ombra') {
          if (overTelo(ray)) cast();
        } else if (held && overTelo(ray)) {
          const step = (dx * SCREEN.w) / (SCREEN.h * ASPECT);
          if (held === 'traccia') telo.drag = THREE.MathUtils.clamp((telo.drag ?? 0) + step * 1.1, -0.2, 0.2);
          else telo.push = THREE.MathUtils.clamp(telo.push - step * 32000, -2600, 2600);
        }
      },
      up(_ray, isTap) {
        if (held === 'ombra') {
          puppets.press(false);
          if (isTap) {
            hasPlayed = true;
            puppets.next();
            emit({ type: 'sfx', id: 'paper_slide', gain: 0.35, rate: 1.35 });
          }
        } else if (held === 'traccia') telo.drag = null;
        // Col movimento ridotto le tracce si fermano con la mano.
        else if (held === 'montaggio' && reducedMotion) telo.push = 0;
        held = null;
      },
    },
    onEnter() {
      for (const object of outside.splice(0)) object.frustumCulled = true;
      // In verticale, dalla cabina, l'oggetto che non si disegna sta ancora davanti alla camera: `false` ferma il puntatore prima dei suoi pezzi.
      rig.root.raycast = (): boolean => gear.solid.visible;
      isRecording = false;
      level = 0;
      power = eye = 1;
      scene = near = pointed = null;
      since = 0;
      unseen = 99;
      flight = -1;
      held = null;
      telo.reset();
      puppets.reset();
      door.reset();
      booth.reset();
      booth.arc.value = 1;
      voice.reset();
      people.reset();
      seats.reset();
      cues.desk = cues.dusk = 0;
      said.clear();
    },
    onLeave() {
      // Uscendo dallo studio la take finisce: la spia si spegne col suo scatto.
      if (isRecording) rig.onControl('registra', 'down');
      rig.root.raycast = THREE.Object3D.prototype.raycast;
      pieces.reset();
      tell('--rec', 0);
      tell('--on-air', 0);
      tell('--voce', 0);
      tell('--luce', 0);
    },
    release() {
      neck.rotation.y = NECK;
    },
    update({ dt, time: now, audio, aside, explode, shot, progress, cue, gaze, pointer }) {
      if (!reducedMotion) time.value = now;
      crew.layout(aside.x, aside.y, camera.aspect);
      people.layout(camera.aspect);
      puppets.layout(camera.aspect);
      // Lo schermo resta dietro all'oggetto anche quando la camera si sposta per fare posto alla pagina.
      canvas.position.x = hallAxis(aside.x);

      // ------------------------------------------------ che cosa si legge
      let next: ShotName | null = null;
      let adapt = 1;
      let open = 0;
      let focus = 0;
      let away = 0;
      let inHall = 0;
      let shiftX = 0;
      let shiftY = 0;
      // Con l'oggetto smontato il motore riporta la camera a riposo: obiettivo, diaframma, luci e programma tornano con lei.
      const kept = 1 - THREE.MathUtils.clamp(explode, 0, 1);
      for (const name of NAMES) {
        const weight = shot(name) * kept;
        if (weight < 0.004) continue;
        if (weight > 0.5) next = name;
        const { eye: want, aperture = 0 } = DIRECTIONS[name];
        adapt += (want - 1) * weight;
        open += aperture * weight;
        const { depth, shift } = crew.shots[name];
        focus += depth * weight;
        shiftX += shift.x * weight;
        shiftY += shift.y * weight;
        away += weight;
        if (PLANS[name].inHall) inHall += weight;
      }
      crew.travel(shot, away, kept);
      // In verticale l'oggetto smontato sta in alto e la camera scende a filo della pedana: guardando un po' più dall'alto se ne rivede il piano.
      view.elevation = TILT + (camera.aspect < 1 ? (1 - kept) * 0.05 : 0);
      shiftLens(camera, shiftX, shiftY);
      gear.show(inHall < 0.98);
      seats.stand(away === 0);
      booth.group.visible = shot('rullo') > 0;
      if (next !== scene) enter(next);
      since += dt;
      nearFor = cue === near ? nearFor + dt : 0;
      near = cue;
      if (cue !== pointed && nearFor > DWELL) point(cue);
      eye += (adapt - eye) * (reducedMotion ? 1 : Math.min(1, dt * 2.2));
      optics.update(open, focus + 7 * Math.max(0, 1 - away));

      // ------------------------------------------------ registrazione
      const isOn = Number(led.userData.glow ?? 0) > 0.05;
      if (isOn !== isRecording) {
        isRecording = isOn;
        tell('--on-air', isRecording ? 1 : 0);
        telo.cue(isRecording);
      }
      // La spia si accende quando il cerchio ha finito, come nel gioco.
      const target = isRecording && !telo.isCueing ? 1 : 0;
      level = reducedMotion ? target : level + (target - level) * Math.min(1, dt * 9);
      rec.value = level;
      tell('--rec', Math.round(level * 200) / 200);
      /** Quanto è aperta la bocca di chi parla: la musica vera se suona, se no una cadenza di sillabe. Col movimento ridotto resta a mezza voce. */
      const mouth = reducedMotion ? 0.6 : audio.live ? audio.mid : Math.max(0, 0.5 + 0.5 * Math.sin(now * 11.3) * Math.sin(now * 3.7 + 1));

      // ------------------------------------------------ telo, cabina
      const isShowing = scene !== 'rullo' || since > 1.15;
      power += ((isShowing ? 1 : 0) - power) * (reducedMotion ? 1 : Math.min(1, dt * (isShowing ? 3.4 : 9)));
      telo.power = power;
      // La spinta è quella degli ultimi istanti: se la mano si ferma senza lasciare la presa, finisce lì.
      const grasp = Math.exp(-dt * 24);
      if (held === 'bobina') booth.spin *= grasp;
      else if (held === 'montaggio') telo.push *= grasp;
      const speed = booth.update(dt, isShowing || since < 0.05 ? 1 : 0, held === 'bobina', reducedMotion);
      telo.speed = scene === 'rullo' ? speed : 1;
      telo.update(dt, now, level);
      planks.update(canvas.position.x);
      if (telo.name === 'aderenza') {
        const isMatched = telo.match > 0.94;
        if (isMatched && !wasMatched && held === 'traccia') emit({ type: 'sfx', id: 'dial_click', gain: 0.6 });
        wasMatched = isMatched;
      }

      // ------------------------------------------------ ombre
      unseen += dt;
      if (!isInvited && !hasPlayed && scene === null && since > 3.4 && kept === 1 && !isRecording) {
        isInvited = true;
        flight = 0;
        puppets.figure = 'uccello';
      }
      if (flight >= 0) {
        flight += dt;
        if (hasPlayed || held !== null) flight = -1;
        else if (flight > 2.6 || scene !== null) {
          flight = -1;
          unseen = 99;
        } else {
          // Entra da destra, dove davanti al telo non c'è niente, e se ne va in alto sopra il microfono.
          puppets.reach(0.5 - flight * 0.14, 0.45 + Math.min(1, flight * 0.7) * 0.37);
          unseen = 0;
        }
      }
      // Lo sguardo insegue il puntatore: finché gli si avvicina la mano è ancora lì, se si allontana è andata sulla scheda.
      const gap = Math.hypot(gaze.x - pointer.x, gaze.y - pointer.y);
      const isElsewhere = gap > 0.16 && gap >= lastGap - 0.0002;
      lastGap = gap;
      if (held === 'ombra') unseen = 0;
      if (!isShadowPlay(telo.name) || (unseen > LINGER && (isElsewhere || LINGER > 1))) puppets.leave();
      puppets.update(dt, level * mouth);
      look += ((puppets.isGone ? 0 : THREE.MathUtils.clamp(puppets.place.x, -1, 1)) - look) * Math.min(1, dt * 3);

      // ------------------------------------------------ amici, porta, voce
      people.update(dt, now, progress, look, reducedMotion, explode > 0.02);
      const reading = shot('leggio') * kept;
      people.reader.visible = reading > 0.02;
      if (people.reader.visible) {
        // La testa sta nell'angolo del quadro, dovunque l'impaginazione metta il quadro. Quando si smonta l'oggetto chi legge si toglie di mezzo.
        crew.shots.leggio.inFrame(-0.98 - (1 - reading) * 1.2 - (1 - kept) * 3, -0.34, 1.75, people.reader.position);
        people.reader.position.y -= HEAD.y * UNIT;
        people.reader.userData.look = -0.1 + (reducedMotion ? 0 : Math.sin(now * 0.4) * 0.05);
      }
      if (scene === 'leggio' && since > 0.9 && !tellOnce.page) {
        tellOnce.page = true;
        rig.onControl('pagina', 'down');
      }
      if (scene === 'casa' && since > 1 && !tellOnce.door) {
        tellOnce.door = true;
        door.greet();
      }
      // Accesa perché dentro qualcuno registra. Mentre si bussa no: è il caso della porta chiusa.
      const isLit = scene === 'casa' && since > 0.35 && pointed !== 'bussa';
      door.update(dt, now, isLit ? (pointed === 'rossa' ? 1.7 : 1) : 0, reducedMotion);
      const listening = shot('filtri') * kept;
      gear.haze.value = listening;
      neck.rotation.y = NECK - listening * 0.98;
      head.getWorldPosition(place);
      voice.mesh.position.set(place.x - 0.36, place.y + 1.12, place.z + 0.02);
      const asked = cue?.startsWith('voce-') ? Number(cue.slice(5)) : -1;
      voiceAt += dt;
      if (asked >= 0 && asked < VOICES) {
        voice.show(asked);
        voiceAt = 0;
      } else if (voiceAt > 1.9 && listening > 0.5 && !reducedMotion) {
        voiceAt = 0;
        voice.show((voice.shape + 1) % VOICES);
      }
      voice.update(dt, listening * (0.72 + 0.28 * mouth), reducedMotion);
      tell('--voce', voice.shape);
      pieces.update(dt, pointed, explode, reducedMotion);

      // ------------------------------------------------ luci
      cues.power = power;
      cues.eye = eye;
      cues.level = level;
      cues.bass = reducedMotion ? 0 : audio.bass;
      cues.atDoor = shot('casa') * kept;
      cues.atBooth = shot('rullo') * kept;
      cues.atSheets = reading;
      cues.atSign = shot('insegna') * kept;
      cues.red = door.red.value;
      cues.apart = 1 - kept;
      const soon = reducedMotion ? 1 : Math.min(1, dt * 6);
      // La lampada si alza se la scheda nomina il leggio, o se si mette mano ai fogli.
      cues.desk += ((pointed === 'leggio' || sheet.userData.hover > 0 ? 1 : 0) - cues.desk) * soon;
      cues.dusk += ((pointed === 'platea' ? 1 : 0) - cues.dusk) * soon;
      const { lit } = seats;
      lit.value = reducedMotion ? Number(pointed === 'posti') : THREE.MathUtils.clamp(lit.value + (pointed === 'posti' ? dt : -dt) * 1.6, 0, 1);
      if (seats.update(dt, reducedMotion)) emit({ type: 'sfx', id: 'wood_block', gain: 0.4, rate: 0.55 });
      cues.axis = canvas.position.x;
      lights.update(cues);
      people.rim.value.copy(lights.bounce).multiplyScalar(power * (0.5 + eye * 0.3));
      // Prima del film le luci di sala si abbassano: a chi registra, e a chi guarda dalla cabina.
      house.value = 1 - Math.max(level * 0.7, cues.atBooth * power * 0.45, cues.dusk * 0.94);
      const isInHall = scene !== null && PLANS[scene].inHall === true;
      air.update(dt, cues.atBooth, isInHall ? crew.shots[scene!].inFrame(0, 0.1, scene === 'rullo' ? 3 : 5, place) : null);
      // La sala cambia colore con la scena, e dove lo si racconta lo cambia anche la carta.
      shineAt += dt;
      if (shineAt > 0.1) {
        shineAt = 0;
        // Il foglio sta accanto alla metà destra dello schermo: il colore è il suo, portato a piena luce.
        const { right } = telo;
        const { r, g, b } = shine.copy(right).multiplyScalar(1 / Math.max(0.02, right.r, right.g, right.b)).convertLinearToSRGB();
        if (cues.atSign > 0) {
          tell('--luce-r', Math.round(r * 255));
          tell('--luce-g', Math.round(g * 255));
          tell('--luce-b', Math.round(b * 255));
        }
        tell('--luce', Math.round(cues.atSign * 50) / 50);
      }
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
    },
  };
}

function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) found.push(object);
  });
  return found;
}
