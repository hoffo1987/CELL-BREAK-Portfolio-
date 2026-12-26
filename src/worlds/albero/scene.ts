import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { SfxId } from '../../data/audioManifest';
import type { World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { buildBeds } from './aiuole';
import { buildAir, SUN_RADIUS } from './aria';
import { Avena, OAT_AWAY } from './avena';
import { Carezza } from './carezza';
import { Crew, mountLens, type Point } from './carrello';
import { leafMaterial, leafShare, loadLeaves, type Sway, thin } from './chioma';
import { carve, combGrain, plainGrain } from './corteccia';
import { Esposimetro } from './esposimetro';
import { buildFogliame, findSaddle } from './foglie';
import { Indizi } from './indizi';
import { shellMaterial, solidMaterial } from './legno';
import { Hand, type Prop } from './mano';
import { CASA, MANOPOLE, manopole } from './manopole';
import { Molla } from './molla';
import { blurOf, buildLens, develop, diaphragm, focalOf, openTo } from './ottica';
import { rigMatrix } from './macchina';
import { DIRECTIONS, DRAUGHTS, PASSAGES, plansFor, regionOf, restFor, type ShotName, SHOTS, SPOT } from './piani';
import { type Keep, meshesOf, Set3D } from './posa';
import { buildGrass, type Ground, groundMaterial, loadGround } from './prato';
import { Pula } from './pula';
import { PULL_RATE, Regia } from './regia';
import { FOOT, type Ripresa, SCALE, SUN_GAP, SUN_HIGH } from './ripresa';
import { Schermo } from './schermo';
import { Semi } from './semi';
import { SunGrip } from './sole';
import { GUST_LENGTH } from './presa';
import { buildSpiga } from './spiga';
import { buildTrame } from './trame';
import { buildTroupe } from './troupe';
import { buildPettirosso, buildStormo } from './uccelli';
import { motes } from './vita';

/**
 * L'ALBERO AL TRAMONTO: una ripresa vera, controluce. L'ulivo, il terreno, i colori del cielo e i tempi del vento sono quelli del progetto.
 * Leggendo si gira il film: ogni parte della scheda è un'inquadratura con la sua ottica, la sua ora e il suo fuoco.
 */

/** Zolle da cinquanta ciuffi. */
const CLUMPS = 162;
/** Altezza a cui è stato campionato il terreno: a riposo l'occhio sul set sta sempre qui. */
const EYE = SPOT[1];
const ELEVATION = -0.125;
const DEG = Math.PI / 180;
/** Dove si misura la distanza dell'ulivo. */
const TREE: Point = [FOOT.x, -0.6, FOOT.z];
/** Da dove si guarda la forca da vicino. */
const CLOSE_EYES = (['ulivo', 'foglie', 'pellicola'] as const).map((name) => new THREE.Vector3(...plansFor(false)[name].eye));

export async function loadScene(): Promise<WorldFactory> {
  const [ground, leaves] = await Promise.all([loadGround(), loadLeaves()]);
  return (context) => createWorld(context, ground, leaves);
}

/** L'età a cui il fronte, visto di fianco, sta fra il bordo del quadro e l'albero. */
const FRONT_HALFWAY = 2.2;
/** Dopo quanti secondi nel campo lungo lo stormo si alza da solo, e quanto lontano almeno dall'obiettivo. */
const FLOCK_AFTER = 1.4;
const FLOCK_AWAY = 5.4;
/** Il pettirosso vola fin qui, sull'ulivo. */
const BRANCH = new THREE.Vector3(-0.42, 0.35, -0.3);

function createWorld({ rig, project, renderer, camera, reducedMotion, signal, emit }: WorldContext, ground: Ground, leafGeometry: THREE.BufferGeometry): World {
  const trame = buildTrame();
  const field = new Carezza(renderer, reducedMotion);
  const air = buildAir(trame, (at) => field.at(at));
  const lens = buildLens(new THREE.Vector2(0.5, 0.5), new THREE.Vector2(0.5, 0.5));
  const sway: Sway = { tree: uniform(0), hover: uniform(0) };
  const oatSway = uniform(0);
  /** Quanto la scheda accende il legno e gonfia il pulviscolo, mentre ne parla. */
  const lit = { wood: uniform(0), motes: uniform(0) };
  const state = rig.root.userData.ripresa as Ripresa;
  const crew = new Crew<ShotName>(plansFor, PASSAGES, reducedMotion);
  const disposables: { dispose(): void }[] = [];
  const play = (id: SfxId, gain: number, rate = 1): void => emit({ type: 'sfx', id, gain, rate });
  const pullFocus = (): void => rig.onControl('fuoco', 'down');
  const keep: Keep = (thing) => {
    disposables.push(thing);
    return thing;
  };
  keep(trame);
  keep(field);

  // ---------------------------------------------------------------- set
  const environment = new THREE.Group();
  const stage = new Set3D(follow);
  environment.add(stage);
  const soil = keep(groundMaterial(air));
  const land = ground.slices.map((slice) => new THREE.Mesh(keep(slice), soil));
  for (const slice of land) slice.receiveShadow = true;
  const grass = keep(buildGrass(air, ground, CLUMPS));
  const [meadow, camp] = buildBeds(air, ground, keep);
  const screen = keep(new Schermo(renderer, 0.47));
  const meter = keep(new Esposimetro(renderer));
  const troupe = buildTroupe(air, ground, screen, project, keep, {
    isCalm: reducedMotion,
    onClap() {
      play('wood_block', 0.7);
      action = 0.45;
      // Si batte il ciak guardandolo.
      direction.recall();
    },
    onFocus: pullFocus,
  });

  // ---------------------------------------------------------------- vita
  const [trunk, limbs] = ['tronco-vero', 'rami-veri'].map((name) => rig.root.getObjectByName(`${name}:solid`) as THREE.Mesh) as [THREE.Mesh, THREE.Mesh];
  const fogliame = buildFogliame(air, findSaddle(trunk, limbs), keep, { isCalm: reducedMotion, onBlow: () => play('wind_gust', 0.35, 1.6) });
  const seeds = new Semi(air, keep);
  const chaff = new Pula(air, ground, keep);
  const flock = buildStormo(air, keep, reducedMotion);
  const robin = buildPettirosso(air, troupe.perch, BRANCH, keep, {
    isCalm: reducedMotion,
    onFly() {
      play('paper_slide', 0.4, 1.5);
      // Il pettirosso porta il fuoco con sé: dal ciak all'ulivo.
      direction.hurry();
    },
  });
  stage.add(...land, ...grass.meshes, meadow, camp, troupe.group, ...fogliame.meshes, seeds.mesh, chaff.mesh, flock.mesh, robin.group, motes(air, lit.motes, keep));

  // Le foglie stanno attaccate al pezzo «chioma»: smontando l'albero salgono con lui.
  const crownPart = rig.parts.find((part) => part.id === 'chioma')?.object;
  const bulk = uniform(1);
  let share = 1;
  const leaves = new THREE.Mesh(keep(leafGeometry), keep(leafMaterial(air, sway, bulk)));
  leaves.frustumCulled = false;
  leaves.castShadow = true;
  leaves.matrixAutoUpdate = false;
  leaves.matrixWorldAutoUpdate = false;
  // Per fare ombra a terra basta un terzo delle foglie.
  leaves.onBeforeShadow = () => thin(leafGeometry, 0.34);
  leaves.onAfterShadow = () => thin(leafGeometry, share);
  environment.add(leaves);

  // ---------------------------------------------------------------- luce
  const sun = new THREE.DirectionalLight('#FFFFFF', 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -3.4, right: 3.4, top: 2.9, bottom: -2.2, near: 1, far: 34 });
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 3;
  const sky = new THREE.HemisphereLight('#FFFFFF', '#FFFFFF', 1);
  sky.color.setRGB(0.15, 0.18, 0.49);
  sky.groundColor.setRGB(0.06, 0.05, 0.11);
  environment.add(sun, sun.target, sky);

  const carved = uniform(0);
  const solid = keep(solidMaterial(air, sway, carved, lit.wood));
  // L'ombra a terra la fanno tronco e foglie: quella dei rami ci cadrebbe dentro, e costa il doppio.
  for (const mesh of meshesOf(rig.root)) {
    mesh.castShadow = mesh.name.startsWith('tronco');
    mesh.receiveShadow = !mesh.name.includes('da-toccare');
  }
  // La venatura serve alla materia di tutto l'oggetto: chi non è legno la riceve vuota.
  const wood = [trunk.geometry, limbs.geometry];
  if (!trunk.geometry.hasAttribute('aGrain')) {
    combGrain(wood);
    for (const { geometry } of meshesOf(rig.root)) if (!geometry.hasAttribute('aGrain')) plainGrain(geometry);
  }
  const shell = new THREE.Mesh(keep(carve(wood, CLOSE_EYES)), keep(shellMaterial(air, sway, lit.wood)));
  shell.frustumCulled = false;
  shell.matrixAutoUpdate = false;
  shell.matrixWorldAutoUpdate = false;
  shell.receiveShadow = true;
  environment.add(shell);
  const sunPart = rig.parts.find((part) => part.id === 'sole')?.object;
  const oat = rig.root.getObjectByName('avena-vera')!;
  /** Le forme semplici che il raggio della mano trova al posto di foglie, disco e spiga. */
  const handles = ['masse-da-toccare', 'sole-da-toccare', 'avena-vera'].map((name) => rig.root.getObjectByName(`${name}:solid`) as THREE.Mesh);
  const [crownHandle, sunHandle, oatHandle] = handles as [THREE.Mesh, THREE.Mesh, THREE.Mesh];
  const oatHover = uniform(0);
  const spiga = buildSpiga(air, oatSway, oatHover, keep);
  environment.add(spiga);
  const avena = new Avena({ air, state, seeds, camera, oat, spiga, isCalm: reducedMotion, onTap: pullFocus });

  // ---------------------------------------------------------------- mani
  /** Direzione del sole sul set, e nel mondo. */
  const sunDir = new THREE.Vector3(0, 0.1, -1);
  const sunWorld = new THREE.Vector3();
  /** Si prende in ogni inquadratura in cui si vede; a riposo c'è già la presa dell'oggetto. */
  const sunGrip = new SunGrip(camera, sunDir, state, () => resting < 0.5, (part) => rig.onControlDrag?.('sole', 0.55 * part));
  const flockProp: Prop = {
    isField: true,
    over: () => (direction.closest === 'campo' && flock.isReady ? { id: 'stormo', label: 'Fai alzare uno stormo', kind: 'press' } : null),
    press(spot) {
      // Vicino all'obiettivo sarebbero ombre enormi: si alzano un po' più in là, dalla stessa parte.
      const { x, z } = air.eye.value;
      const far = Math.max(1, FLOCK_AWAY / Math.hypot(spot.x - x, spot.z - z));
      flock.rise(x + (spot.x - x) * far, z + (spot.z - z) * far);
      play('paper_slide', 0.5, 0.9);
    },
  };
  const hand = new Hand(field, ground, emit, [...troupe.props, robin.prop, fogliame.leaf, sunGrip, avena.prop, flockProp]);
  // Il motore cerca prima sull'oggetto: ciò che sul set gli sta davanti ha la precedenza.
  for (const mesh of meshesOf(rig.root)) {
    mesh.raycast = (ray, hits) => {
      if (!isInside || !hand.isCovering(ray.ray)) THREE.Mesh.prototype.raycast.call(mesh, ray, hits);
    };
  }

  // ---------------------------------------------------------------- tempo e posa
  const turn = new THREE.Matrix4();
  const lean = new THREE.Matrix4();
  const inverse = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const point = new THREE.Vector3();
  const foot = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const clip = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const slide = new THREE.Vector2();
  /** L'occhio della posa di riposo, dovunque sia adesso la camera: da lì si vede la spiga a 85 centimetri. */
  const restEye = new THREE.Vector3(...SPOT);
  const tilt = new THREE.Euler(0, 0, 0, 'YXZ');
  /** Quanto si è nella posa di riposo: il resto se lo dividono le inquadrature. */
  let resting = 1;
  let isPosed = false;
  /** Vero mentre disegna il monitor: la camera è quella della macchina da presa. */
  let isFeeding = false;
  let isInside = false;
  /** Di quanto si allarga lo sfocato per ogni unità di distanza dal punto a fuoco, misurato sulle cose e non sullo schermo. */
  let melting = 0;
  /** Il raggio dello sfocato a una certa distanza: dove si mangia il dettaglio se ne disegna meno. Sul monitor, così piccolo, non si vede mai. */
  const meltAt = (away: number): number => (isFeeding ? Infinity : melting * Math.abs(away - lens.focus.value));
  /** Secondi che mancano alla raffica chiamata dal ciak. */
  let action = 0;
  let grainClock = 0;
  /** Gli ultimi valori mandati alla scheda, e quanto manca ai prossimi. */
  const told = new Map<string, number>();
  let untilNews = 0;
  /** L'età della raffica un fotogramma fa: quando torna indietro ne è partita un'altra, chiunque l'abbia chiamata. */
  let lastAge = state.age;
  /** Il fuoco che segue la mano sull'erba, o il pettirosso in volo: quanto comandano loro, e dove sta puntato, in diottrie. */
  const follows = { grip: new Molla(PULL_RATE), at: new Molla(7) };
  /** I cursori del monitor: di quanto si scostano dal loro posto, seguiti con calma. Valgono solo lì. */
  const turned = { vento: new Molla(5), sole: new Molla(5), raggi: new Molla(8), apertura: new Molla(8) };
  let isStill = true;
  /** Lo stormo si è già alzato da solo, in questa visita al campo lungo. */
  let hasRisen = false;
  const direction = new Regia(crew.shots, state, reducedMotion, {
    cut() {
      hand.release();
      sunGrip.release();
    },
    gust: () => launchGust(0.5),
    pull: () => play('dial_click', 0.5, 1.05),
  });

  const cues = new Indizi(reducedMotion, (cue) => {
    if (cue === 'raffica' && !reducedMotion && state.age > 2.5) launchGust(0.6);
  });

  /**
   * Il set gira con l'oggetto: trascinando si sposta la camera, non l'albero. A riposo si inclina quanto basta perché l'occhio
   * resti ad altezza d'erba in ogni impaginazione, anche in verticale dove la camera scende per lasciare posto al testo.
   */
  function follow(): void {
    rig.root.matrixWorld.decompose(point, quaternion, scale);
    turn.makeRotationFromQuaternion(quaternion);
    foot.copy(FOOT).applyMatrix4(turn);
    if (!isPosed) restEye.copy(camera.position);
    const slope = (resting * (restEye.y - EYE)) / Math.max(1, restEye.z - foot.z);
    lean.set(1, 0, 0, 0, 0, 1, slope, -slope * foot.z, 0, 0, 1, 0, 0, 0, 0, 1);
    stage.matrix.multiplyMatrices(lean, turn);
    stage.matrixWorldNeedsUpdate = true;
    inverse.copy(stage.matrix).invert();
    air.toSet.value.copy(inverse);
    const view = isFeeding ? screen.camera : camera;
    if (isFeeding) air.eye.value.setFromMatrixPosition(view.matrixWorld);
    else air.eye.value.copy(camera.position);
    air.eye.value.applyMatrix4(inverse);
    clip.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse).multiply(stage.matrix);
    grass.cull(frustum.setFromProjectionMatrix(clip, view.coordinateSystem, view.reversedDepth), air.eye.value, meltAt);
    // I fiori attorno al treppiede stanno sotto l'asse dell'obiettivo: da lì non si vedono, e sono tanti.
    camp.visible = air.eye.value.distanceTo(point.set(...SPOT)) > 0.3;
    if (crownPart) leaves.matrixWorld.copy(crownPart.matrixWorld);
    const away = point.set(...TREE).setY(0.7).distanceTo(air.eye.value);
    share = leafShare(away, meltAt(away));
    bulk.value = 1 / Math.sqrt(share);
    thin(leafGeometry, share);
    shell.matrixWorld.copy(trunk.matrixWorld);
    if (isFeeding) return;
    screen.learn();
    air.sunDir.value.copy(sunDir);
    sunWorld.copy(sunDir).applyMatrix4(turn);
    sun.target.position.set(0, 0.2, 0).addScaledVector(foot, 0.6);
    sun.position.copy(sun.target.position).addScaledVector(sunWorld, 14);
    // Il sole è all'infinito; alle spalle dell'obiettivo non deve lasciare tracce.
    camera.getWorldDirection(forward);
    if (forward.dot(sunWorld) > 0.05) {
      point.copy(camera.position).addScaledVector(sunWorld, 60).project(camera);
      lens.sunAt.value.set(point.x * 0.5 + 0.5, 0.5 - point.y * 0.5);
    } else lens.sunAt.value.set(0.5, -4);
  }

  /** Una nuova immagine sul monitor: la stessa scena, dal posto della macchina da presa. */
  function shootFeed(): void {
    let scene: THREE.Object3D = environment;
    while (scene.parent) scene = scene.parent;
    screen.focus.value = 1 / ((1 - direction.focus) / OAT_AWAY + direction.focus / 6);
    isFeeding = true;
    const isShown = troupe.group.visible;
    troupe.group.visible = meadow.visible = false;
    ground.coarsen(true);
    screen.shoot(scene as THREE.Scene, clip.multiplyMatrices(stage.matrix, rigMatrix));
    ground.coarsen(false);
    troupe.group.visible = isShown;
    meadow.visible = true;
    isFeeding = false;
    follow();
  }

  /** Distanza lungo l'asse dell'obiettivo di un punto del set. */
  const depthAt = (x: number, y: number, z: number): number => Math.max(0.08, point.set(x, y, z).applyMatrix4(stage.matrix).sub(camera.position).dot(forward));
  const depthOf = ([x, y, z]: Point): number => depthAt(x, y, z);

  /** Manda un numero alla scheda, arrotondato a come verrà scritto e solo se cambia. */
  function tell(name: `--${string}`, value: number, grain: number): void {
    const written = Math.round(value / grain) * grain;
    if (told.get(name) === written) return;
    told.set(name, written);
    signal(name, written);
  }

  return {
    environment,
    background: air.sky,
    fog: air.fog,
    solid,
    compose: (buffers) => develop(buffers, lens, keep, (image) => meter.watch(image)),
    wipe: (at, progress) => diaphragm(at, progress, lens),
    wipeSeconds: 0.78,
    view: {
      elevation: ELEVATION,
      yaw: 0,
      pitch: 0,
      isGrounded: true,
      get distance() {
        return restFor(camera.aspect <= 1).reach;
      },
    },
    shots: crew.shots,
    hand,
    onEnter() {
      isInside = true;
      told.clear();
      // Nel mondo non si disegnano, ma il raggio le trova lo stesso.
      for (const handle of handles) handle.count = 0;
    },
    update({ dt, time, shot: read, aside, explode, progress, pointer, cue }) {
      const kept = 1 - Math.min(1, Math.max(0, explode));
      const { reach, drawn, at, apart } = restFor(camera.aspect <= 1);
      // Da qui in poi conta dov'è la macchina da presa, non a che punto è lo scorrimento.
      const shot = crew.weight;
      crew.layout(aside.x, aside.y, camera.aspect);
      crew.settle(dt, read);
      crew.film(camera, read, kept, reach, ELEVATION);
      cues.update(dt, cue);
      const { level } = cues;
      direction.wish = cue === 'spiga' ? 0 : cue === 'ulivo' ? 1 : null;
      direction.dip = level.sole;
      const atMonitor = shot('monitor') * kept;
      for (const name of MANOPOLE) {
        const goal = (manopole[name] - CASA[name]) * atMonitor;
        if (reducedMotion) turned[name].set(goal);
        else turned[name].toward(goal, dt);
      }
      sunGrip.update(dt, reducedMotion);
      // Giù fino all'orizzonte, e l'ora arriva al crepuscolo.
      direction.lower = sunGrip.beyond.value + turned.sole.value * (turned.sole.value < 0 ? -3.9 : -2);
      direction.read(dt, shot, kept, camera);
      const { closest, away, sway: gaze } = direction;
      let { hour, stops, focus } = direction;
      // Per far vedere lo sfocato si apre il diaframma e, davanti al sole, si mette a fuoco l'erba.
      stops -= level.apertura * 0.6 + turned.apertura.value * 2.1;
      focus += (1 - focus) * level.apertura * shot('pellicola');
      let dioptres = 0;
      air.scatter.value = direction.scatter;
      air.bounce.value.copy(direction.bounce);
      sunDir.copy(direction.sun);
      resting = Math.max(0, 1 - away);
      gaze.y -= ELEVATION * resting;

      // L'occhio di riposo: quello vero quando ci si è, ricalcolato quando si è altrove.
      if (resting > 0.999) restEye.copy(camera.position);
      else {
        const far = crew.frame.rest * reach;
        restEye.set(aside.x * far, aside.y * far, far).applyEuler(tilt.set(-(ELEVATION + gaze.y), gaze.x, 0));
      }
      isPosed = true;

      rig.root.matrixWorld.decompose(point, quaternion, scale);
      const yaw = 2 * Math.atan2(quaternion.y, quaternion.w);
      crew.travel(dt, shot, away / Math.max(kept, 0.001), kept, yaw);
      const open = 1 - kept;
      const widen = (1 + (reach / drawn - 1) * resting) * (1 + (apart.zoom - 1) * open);
      crew.shift(shot, kept, slide);
      slide.x += (at[0] * kept + apart.at[0] * open) * crew.frame.width * resting;
      slide.y += (at[1] * kept + apart.at[1] * open) * crew.frame.height * resting;
      mountLens(camera, slide, widen);

      // A riposo il sole sta sempre dietro al punto giusto dell'albero.
      if (sunPart && resting > 0) {
        point.lerpVectors(SUN_HIGH, SUN_GAP, state.sun).applyMatrix4(sunPart.matrixWorld).sub(restEye).normalize();
        point.applyMatrix4(turn.makeRotationFromQuaternion(quaternion.invert()));
        sunDir.addScaledVector(point, resting);
      }
      sunDir.normalize();
      hour += state.sun * resting;
      air.setHour(hour);
      // Sotto l'orizzonte il sole non fa più luce: resta il cielo.
      const shine = THREE.MathUtils.smoothstep(sunDir.y, -0.01, 0.035);
      sun.color.copy(air.sunColor);
      sun.intensity = (4.9 - Math.min(1, hour) * 0.9) * shine;
      sky.intensity = 1 - Math.max(0, hour - 1) * 0.36;
      air.stars.value = THREE.MathUtils.smoothstep(hour, 1.9, 3);
      follow();

      // Il fuoco corre in diottrie, come la ghiera: a metà giro i due soggetti sono sfocati uguale.
      const near = avena.depth(forward, resting);
      const tree = depthOf(TREE);
      if (resting > 0) dioptres += (resting * (1 - focus)) / near + (resting * focus) / tree;
      for (const name of SHOTS) {
        const w = shot(name) * kept;
        if (w === 0) continue;
        // Finché si arriva valgono i metri del posto a cui si va: da qui il soggetto può essere ancora alle spalle.
        for (let i = 0; i < 2; i++) {
          const subject = DIRECTIONS[name].focus[i]!;
          const planned = 1 / crew.shots[name].depthOf(subject);
          dioptres += w * (i === 0 ? 1 - focus : focus) * (planned + (1 / depthOf(subject) - planned) * w * w);
        }
      }
      // Dove passa la mano, lì va il fuoco: sennò dal riposo si pettinerebbe un prato sfocato. Ferma la mano, torna al soggetto.
      const lead = kept < 0.9 ? null : (closest === 'crepuscolo' && robin.leaving) || (hand.isCombing ? hand.spot : null);
      const isLed = lead !== null;
      if (isLed || follows.grip.value > 0) {
        const wanted = lead ? 1 / depthAt(lead.x, lead.y, lead.z) : follows.at.value;
        if (reducedMotion || follows.grip.value === 0) follows.at.set(wanted);
        else follows.at.toward(wanted, dt);
        if (reducedMotion) follows.grip.set(isLed ? 1 : 0);
        else follows.grip.toward(isLed ? 1 : 0, dt);
        dioptres += (follows.at.value - dioptres) * follows.grip.value;
      }
      stops += Math.log(2 + open * 14) * resting;
      const tall = Math.tan((camera.fov * DEG) / 2) / widen;
      const focal = focalOf(tall * camera.aspect * crew.frame.width);
      lens.focus.value = 1 / dioptres;
      openTo(lens, blurOf(focal, Math.exp(stops), lens.focus.value), camera.aspect * crew.frame.width);
      melting = 2 * tall * Math.min(lens.open.value, lens.limit.value);
      lens.sunSize.value = Math.tan(SUN_RADIUS) / (2 * tall);
      lens.near.value = Math.min(near, tree - 0.6);
      lens.far.value = tree;
      lens.gain.value = direction.gain;
      lens.excess.value.set(level.alone, level.strisce, level.grana, level.bordi);
      lit.wood.value = level.legno;
      lit.motes.value = level.stelle;
      // Stanno attorno all'albero: il fuoco ci va subito.
      if (level.stelle > 0.3) direction.hurry();
      lens.flare.value = Math.min(1, hour);
      lens.beams.value = Math.min(2, 1 + level.raggi + turned.raggi.value / (turned.raggi.value > 0 ? 1 - CASA.raggi : CASA.raggi));
      lens.squeeze.value = shot('pellicola') * kept;
      const { width, height } = crew.frame;
      const axis = lens.axis.value.set(0.5 - aside.x / (2 * Math.tan(19 * DEG) * camera.aspect), 0.5 + aside.y / (2 * Math.tan(19 * DEG)));
      meter.window.value.set(axis.x - width / 2, axis.y - height / 2, width, height);
      meter.update(dt);

      avena.place(restEye, resting, explode);
      avena.brush(dt, pointer);
      field.place(regionOf(closest));
      hand.arm = closest === 'erba' ? 0.42 : 0;
      hand.toSet.copy(air.toSet.value);
      hand.lens = camera.fov;
      hand.update(dt);
      sunHandle.visible = resting > 0.5;
      // Il guscio si disegna solo dove la camera arriva abbastanza vicino da vederne il rilievo.
      const close = shot('foglie') + shot('pellicola') + shot('ulivo');
      shell.visible = close > 0.02;
      carved.value = close * kept > 0.4 ? 1 : 0;

      if (!reducedMotion) {
        air.time.value = time;
        grainClock += dt * 24;
        lens.tick.value = Math.floor(grainClock) % 61;
      }
      if (action > 0) {
        action -= dt;
        if (action <= 0) launchGust(1);
      }
      if (state.age < lastAge) {
        air.upstream.value = -direction.lead;
        state.age -= direction.lead;
      }
      air.age.value = lastAge = state.age;
      // Senza movimento il fronte si trova già a metà del campo: è ciò di cui parla la scheda.
      if (reducedMotion && closest === 'raffica' && state.age > GUST_LENGTH) {
        air.upstream.value = -direction.lead;
        air.age.value = FRONT_HALFWAY;
      }
      const slid = Math.max(0, turned.vento.value);
      // Il soffio si sente una volta sola, quando il cursore passa la metà.
      if (slid > 0.55 && isStill) play('wind_gust', 0.4);
      if (slid > 0.55 || slid < 0.3) isStill = slid < 0.3;
      const wind = Math.max(slid, direction.breeze);
      air.breeze.value = wind;
      sway.tree.value = state.tree + wind * (0.5 + Math.sin(time * 1.9) * 0.16);
      oatSway.value = state.oat + avena.nudge + wind * (0.6 + Math.sin(time * 2.6) * 0.22);
      oatHover.value = Math.max(Number(oatHandle.userData.hover ?? 0), avena.glow.value, level.spiga);
      sway.hover.value = Math.max(Number(crownHandle.userData.hover ?? 0), level.foglie);

      const isOnSet = closest !== 'campo' && (shot('monitor') + shot('vento') + shot('crepuscolo') + shot('coda') + shot('pellicola')) * kept > 0;
      troupe.update(dt, air.eye.value, isOnSet, focus, hour, time);
      robin.update(dt, isOnSet && shot('crepuscolo') + shot('monitor') > 0.05);
      flock.update(dt, shot('campo') * kept > 0.05);
      if (closest === 'campo' && direction.stay > FLOCK_AFTER && !hasRisen) {
        hasRisen = true;
        if (flock.isReady) flock.rise(-3.4, 2.6);
      } else if (closest !== 'campo') hasRisen = false;
      fogliame.update(dt, (kept > 0.5 && closest && DRAUGHTS[closest]) || null, (shot('foglie') + shot('pellicola')) * kept > 0.3);
      seeds.update();
      chaff.update();
      screen.setClock(Math.min(29.99, progress * 30));
      // Al crepuscolo le riprese sono finite, e il monitor è spento.
      screen.power.value = 1 - shot('crepuscolo');
      // Quando si rifà l'immagine del monitor le ombre restano quelle di prima: non si pagano due scene e un'ombra insieme. E si comincia solo
      // quando il monitor sta per entrare in quadro, lasciata la corteccia.
      const isShooting = screen.isDue(dt, isOnSet && shot('monitor') > 0.5 && !shell.visible);
      sun.shadow.autoUpdate = !isShooting;
      if (isShooting) shootFeed();

      untilNews -= dt;
      if (untilNews > 0) return;
      untilNews = 0.1;
      const metres = lens.focus.value / SCALE;
      tell('--fuoco', focus, 0.01);
      tell('--sole', Math.min(1, state.sun + direction.dip), 0.01);
      tell('--raffica', Math.min(GUST_LENGTH, state.age), 0.1);
      tell('--focale', focal, 1);
      tell('--diaframma', Math.exp(stops), 0.1);
      tell('--metri', metres, metres < 10 ? 0.01 : 0.1);
    },
    onLeave() {
      isInside = false;
      for (const handle of handles) handle.count = 1;
      hand.reset();
      sunGrip.reset();
      avena.reset();
      direction.reset();
      crew.reset();
      follows.grip.set(0);
      for (const name of MANOPOLE) turned[name].set(0);
      action = 0;
      hasRisen = false;
      signal('--fuoco', 0);
      signal('--sole', 0);
      signal('--raffica', GUST_LENGTH);
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      for (const mesh of meshesOf(rig.root)) mesh.raycast = THREE.Mesh.prototype.raycast;
      sun.dispose();
      sky.dispose();
    },
  };

  function launchGust(gain: number): void {
    state.age = 0;
    play('wind_gust', gain);
  }
}
