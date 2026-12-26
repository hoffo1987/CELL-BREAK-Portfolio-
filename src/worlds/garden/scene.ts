import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { FloatNode, Vec3Node, World, WorldContext, WorldFactory, WorldFrame } from '../../engine/worlds/types';
import { createAir } from './air';
import { createBanners } from './banners';
import { arrivalAt, Calendar, getFlowing } from './calendar';
import { createClouds } from './clouds';
import { SKIES } from './colors';
import { createCranes } from './cranes';
import { Cues } from './cues';
import { cumulusMap, SEA } from './cumulus';
import { Detours } from './detours';
import { createFalls } from './falls';
import { Flights } from './flights';
import { createFlows } from './flows';
import { buildGarden, type Garden } from './forge';
import { CELL, Grid, MID } from './grid';
import { Hands } from './hands';
import { createHouse } from './house';
import { ISLETS } from './islets';
import { chipTone, K } from './kinds';
import { watchLayout } from './layout';
import { createLens } from './lens';
import { createMatter, SWEEP_SECONDS, toBufferGeometry } from './matter';
import { meshGrid, type MeshData } from './mesher';
import { cubeWipe } from './passage';
import { createPond } from './pond';
import { FRAMINGS, type Layout, REST, type Solved, solve, WHOLE_ISLE } from './shots';
import { createSky } from './sky';
import { SHOT_NAMES, Staging } from './staging';
import { getMoment, HOURS, SEASONS, setMoment } from './state';
import { createTurf } from './turf';
import { setPointed, windRequest, wordPress } from './wire';
import { createZen } from './zen';

/**
 * GARDEN ABOVE THE CLOUDS: gli stessi pezzi della base diventano cubi fini sopra un mare di nuvole.
 * Qui si montano i pezzi e si decide che cosa succede in ogni inquadratura; ogni cosa viva sta nel suo file.
 */

type Star = 'sole' | 'luna';
interface Pieces extends Garden {
  stars: Record<Star, MeshData>;
}

let pieces: Promise<Pieces> | null = null;

export async function loadScene(): Promise<WorldFactory> {
  pieces ??= buildGarden().then(async (garden) => ({ ...garden, stars: { sole: await starMesh(9), luna: await starMesh(7) } }));
  const garden = await pieces;
  return (context) => createWorld(context, garden);
}

/** Un astro a gradoni attorno all'origine: tre scatole incrociate, come lo si disegna con i cubi. */
function starMesh(r: number): Promise<MeshData> {
  const g = new Grid(-r - 1, MID - r - 1, -r - 1, r * 2 + 2, r * 2 + 2, r * 2 + 2);
  const [long, short] = [r - 1, Math.round(r * 0.62) - 1];
  for (const [x, y, z] of [[long, short, short], [short, long, short], [short, short, long]] as const) g.box(-x - 1, MID - y - 1, -z - 1, x, MID + y, z, K.oro);
  return meshGrid(g, () => Promise.resolve());
}

/** Quanto sono accesi i due astri a ogni ora: quello che sta sotto l'isola quasi non si vede. */
const SUN_GLOW = [1.7, 2.3, 2, 0.05] as const;
const MOON_GLOW = [0.25, 0.5, 0.2, 1.7] as const;
/** Quanto conta la luce delle lanterne contro quella del cielo. */
const LAMP_POWER = [0.62, 0.36, 0.9, 1] as const;
/**
 * Il giro del sole e della luna, in unità. Quello dell'oggetto è pensato per un'isola più piccola e qui passerebbe davanti alle case:
 * se ne tiene l'angolo, ma il cerchio sta dietro, si alza sopra le nuvole e ci tramonta dentro. Nella finestra stretta è raccolto.
 */
const ORBIT = { y: -1.61, tall: 4.18, z: -3.2, broad: { x: 1.02, wide: 3.22 }, narrow: { x: 0.18, wide: 1.8 } };
/** Lo spicchio di terra si sfila di tanto, in cubi. */
const PULLED = [-31, -34, 30] as const;
/** Quanto dura una folata, in secondi. */
const GUST = 3.2;

function createWorld({ rig, camera, reducedMotion, signal, emit, project }: WorldContext, garden: Pieces): World {
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  const clock = uniform(0);
  const time = clock as unknown as FloatNode;
  const environment = new THREE.Group();
  /** Tutto il paesaggio gira con l'isola: trascinando si cammina intorno, non si rigira un modellino. */
  const around = new THREE.Group();
  /** Ciò che sta sull'isola ma non è un pezzo dell'oggetto: la segue anche quando si smonta. */
  const aboard = new THREE.Group();
  aboard.matrixAutoUpdate = false;
  environment.add(around, aboard);

  const cumulus = keep(cumulusMap());
  const sky = createSky(time);
  around.add(sky.sun, sky.sun.target, sky.dome);
  const matter = createMatter(garden, sky, time, keep);
  const { u } = matter;
  const lens = createLens(sky.u.exposure as unknown as FloatNode, sky.u.bloom as unknown as FloatNode, sky.u.sun as unknown as Vec3Node, keep);
  const clouds = createClouds(sky, cumulus, keep);
  const air = createAir(sky, time, reducedMotion ? 240 : camera.aspect < 0.95 ? 750 : 1500, keep);
  const cranes = createCranes(sky, time, keep);
  around.add(clouds.group, air.flying, cranes.mesh);
  environment.add(air.chips);

  const flows = createFlows(matter, sky, time, garden.spill, keep);
  const falls = createFalls(matter, sky, garden.spill, flows.thaw as unknown as FloatNode & { value: number }, keep);
  const pond = createPond(garden, matter, sky, time, keep);
  const banners = createBanners(time, matter.veilOf(), keep);
  const zen = createZen(garden, matter, sky, time, flows.thaw as unknown as FloatNode, reducedMotion, keep);
  const house = createHouse(matter, time, u.wind as unknown as FloatNode, keep);
  const turf = createTurf(garden, matter, keep);
  aboard.add(pond.group, flows.mesh, falls.mesh, banners.mesh, zen.group, house.mesh, turf.group);

  // ---------------------------------------------------------------- i pezzi dell'oggetto diventano cubi fini
  const fine = (name: string): THREE.Mesh | undefined => rig.root.getObjectByName(`${name}-cubi:solid`) as THREE.Mesh | undefined;
  const dress = (name: string, data: MeshData): THREE.Mesh | undefined => {
    const mesh = fine(name);
    if (!mesh) return undefined;
    // La geometria resta all'oggetto anche se il mondo viene smontato e rifatto.
    if (!mesh.geometry.getAttribute('corner')) {
      mesh.geometry.dispose();
      mesh.geometry = toBufferGeometry(data);
    }
    mesh.userData.star = 0;
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };
  const dressed = new Map(
    ['isola', 'ciliegi', 'piano-1', 'piano-2', 'piano-3', 'piano-4', 'piano-5', 'guglia'].map((name) => [name, dress(name, garden.pieces.get(name)!)!]),
  );
  const [isola, ciliegi, ...others] = [...dressed.values()] as [THREE.Mesh, THREE.Mesh, ...THREE.Mesh[]];
  /** Ciò che si smonta insieme: la guglia va col quinto piano, i ciliegi con l'isola. */
  const partOf = new Map<THREE.Object3D, string>();
  const bundles = new Map<string, THREE.Mesh[]>();
  for (const mesh of dressed.values()) {
    let holder: THREE.Object3D = mesh;
    while (!holder.userData.partId && holder.parent) holder = holder.parent;
    const part = holder.userData.partId as string;
    partOf.set(mesh, part);
    bundles.set(part, [...(bundles.get(part) ?? []), mesh]);
  }
  const discs = (['sole', 'luna'] as const).map((name, i) => {
    const mesh = dress(name, garden.stars[name])!;
    mesh.userData.star = i + 1;
    mesh.castShadow = mesh.receiveShadow = false;
    return { mesh, holder: rig.root.getObjectByName(name)!, opposite: i * Math.PI };
  });
  // Due segnaposto dell'oggetto che qui non servono: acqua e carpe hanno una materia loro.
  const idle = (['gocce', 'carpe'] as const).map((name) => dress(name, SPECK)!);

  const scenery = (data: MeshData, parent: THREE.Object3D): THREE.Mesh => {
    const mesh = new THREE.Mesh(keep(toBufferGeometry(data)), matter.solid);
    mesh.userData.hover = mesh.userData.star = 0;
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const wedge = scenery(garden.pieces.get('spicchio')!, aboard);
  const islets = ISLETS.map(({ name, at, home, turn }) => {
    const holder = new THREE.Group();
    // I cubi restano dove li trova lo shader: è il gruppo che li porta al loro posto nel cielo.
    scenery(garden.pieces.get(name)!, holder).position.set(-at[0] * CELL, (MID - at[1]) * CELL, -at[2] * CELL);
    holder.rotation.y = turn;
    holder.position.fromArray(home);
    around.add(holder);
    return holder;
  });

  // ---------------------------------------------------------------- inquadrature
  const layout: Layout = { x: -0.263, y: -0.023, reach: 7.99 };
  const framed: Record<string, Solved> = { isola: WHOLE_ISLE };
  const detours = new Detours(framed);
  const frameShots = (next: Layout): void => {
    Object.assign(layout, next);
    for (const name of SHOT_NAMES) framed[name] = Object.assign(framed[name] ?? {}, solve(FRAMINGS[name], layout));
    detours.frame(layout);
  };
  frameShots(layout);
  const flights = new Flights(framed, layout);
  const { start: startLayout, stop: stopLayout } = watchLayout(frameShots);

  // ---------------------------------------------------------------- stato
  const calendar = new Calendar();
  const staging = new Staging(lens);
  const cues = new Cues(u, bundles);
  let shown = getMoment();
  let hour = HOURS.indexOf(shown.hour);
  let season = SEASONS.indexOf(shown.season);
  const isle = rig.parts.find((part) => part.id === 'isola')!.object;
  /** I cartellini dello smontato: il pezzo, e i due segnali con cui la scheda sa dov'è sullo schermo. */
  const tags = project.explodedCallouts.flatMap(({ partId }, i) => {
    const part = rig.parts.find(({ id }) => id === partId);
    return part ? [{ part, x: `--px${i}` as const, y: `--py${i}` as const }] : [];
  });
  const floors = [1, 2, 3, 4, 5].map((i) => rig.root.getObjectByName(`piano-${i}`)!.children[0]!);
  const [point, ahead, eye] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const [facing, turned] = [new THREE.Quaternion(), new THREE.Quaternion()];
  const turn = new THREE.Euler();
  let areLabelsOut = false;
  let [lastExplode, lastLifted, lastHalf] = [-1, -1, 0];
  const lastSun = new THREE.Vector3();
  /** Secondi in cui la luce sta ancora andando al suo posto. */
  let isTurning = 0.5;
  /** Secondi rimasti alla folata, e lanterne accese o spente a mano. */
  let gust = 0;
  let lampsByHand: number | null = null;
  let isGardenStill = true;
  /** Se la scheda sa che tira vento. */
  let isGusty = false;

  const settle = (k: number): void => {
    const { lamps, stars } = SKIES[hour]!;
    sky.approach(k, staging, season);
    u.lamps.value += ((lampsByHand ?? lamps) - u.lamps.value) * k;
    u.lampPower.value += (LAMP_POWER[hour]! - u.lampPower.value) * k;
    u.indoors.value += (staging.indoors - u.indoors.value) * k;
    u.dark.value += (stars - u.dark.value) * k;
    u.sunGlow.value += (SUN_GLOW[hour]! - u.sunGlow.value) * k;
    u.moonGlow.value += (MOON_GLOW[hour]! - u.moonGlow.value) * k;
  };
  sky.aim(hour, season);
  settle(1);
  u.from.value = u.to.value = season;
  air.turn(season, season, true);

  /** Il vento si alza: tutto si piega, le nuvole corrono, la ghiaia torna liscia. */
  const blow = (gain: number): void => {
    gust = GUST;
    if (!isGardenStill) zen.smooth(clock.value);
    isGardenStill = true;
    emit({ type: 'sfx', id: 'wind_gust', gain, rate: 0.95 });
  };

  /** Il giardino segue la stagione e l'ora scelte: con un'onda, o di colpo se si sta entrando o se non deve muoversi niente. */
  const follow = (isEntering = false): void => {
    const moment = getMoment();
    if (moment === shown) return;
    const isInstant = isEntering || reducedMotion;
    const next = SEASONS.indexOf(moment.season);
    if (next !== season) {
      u.from.value = season;
      u.to.value = next;
      u.sweep.value = isInstant ? SWEEP_SECONDS : 0;
      air.turn(season, next, isInstant);
      season = next;
      if (!isEntering) {
        gust = GUST;
        if (getFlowing()) emit({ type: 'sfx', id: 'wind_gust', gain: 0.16, rate: next === 3 ? 0.8 : 1.1 });
      }
    }
    hour = HOURS.indexOf(moment.hour);
    shown = moment;
    lampsByHand = null;
    isTurning = 3;
    sky.aim(hour, season);
    if (isInstant) settle(1);
  };

  /** Una manciata di petali davanti a chi guarda: li porta la folata. */
  const shower = (): void => {
    if (reducedMotion) return;
    const { right, up, ahead: forward } = sky.u;
    point.copy(camera.position).addScaledVector(forward.value, 1.3).addScaledVector(right.value, 0.35).addScaledVector(up.value, 0.9);
    air.throwChips(point, 0.35, 1.5);
  };

  /** Le parole che si indicano nella scheda e, da smontato, i pezzi: chi si accende di qua si accende anche di là. */
  const answer = (dt: number, frame: WorldFrame): void => {
    const isApart = frame.explode > 0.5;
    const isPressed = wordPress.take();
    if (isPressed) hands.forget();
    const under = hands.pieceUnder(dt, isApart);
    // Ricomponendo, l'elenco dei piani se ne va, ma col dito l'ultima parola toccata resterebbe accesa.
    const asked = !isApart && frame.cue && bundles.has(frame.cue) ? null : frame.cue;
    const isNew = cues.update(dt, asked, under && partOf.get(under)!, isPressed);
    const cue = cues.current;
    setPointed(cue);
    detours.update(dt, cue, frame.shot, reducedMotion);
    if ((isNew && cue === 'volo') || windRequest.take()) {
      blow(0.3);
      shower();
    }
    // Finché si indica la stoffa il vento sale e resta su.
    if (cue === 'stoffa') {
      if (isNew) emit({ type: 'sfx', id: 'wind_gust', gain: 0.26, rate: 1.05 });
      gust = gust < GUST / 2 ? GUST - gust : Math.max(GUST / 2 + dt, gust);
    }
  };

  const hands = new Hands(garden, aboard, { isola, ciliegi, others }, sky, {
    rake: {
      hover: zen.hover,
      grab(x, z) {
        zen.grab(x, z);
        isGardenStill = false;
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.3, rate: 0.7 });
      },
      pull: zen.pull,
      drop: zen.drop,
    },
    feed(x, z) {
      pond.feed(x, z);
      emit({ type: 'sfx', id: 'glass_clink', gain: 0.28, rate: 0.62 });
    },
    areLampsLit: () => u.lamps.value > 0.5,
    toggleLamps() {
      lampsByHand = u.lamps.value > 0.5 ? 0 : 1;
      emit({ type: 'sfx', id: 'lantern_door', gain: 0.6, rate: lampsByHand ? 1.1 : 0.9 });
    },
    shake(x, z) {
      let tree = garden.trees[0]!;
      for (const other of garden.trees) if (Math.hypot(other.x - x, other.z - z) < Math.hypot(tree.x - x, tree.z - z)) tree = other;
      if (!reducedMotion) {
        u.shake.value.set(tree.x, tree.z, tree.reach * 1.5, 1);
        air.throwChips(point.set(tree.x * CELL, (tree.y - 2 - MID) * CELL, tree.z * CELL).applyMatrix4(aboard.matrix), 0.5, tree.reach * CELL * 2);
      }
      emit({ type: 'sfx', id: 'wood_block', gain: 0.45, rate: 0.7 });
      emit({ type: 'tap', strength: 0.35 });
    },
    ring() {
      house.ring();
      emit({ type: 'sfx', id: 'glass_clink', gain: 0.7, rate: 1.35 });
      blow(0.3);
    },
    pet: house.pet,
    nextHour: () => rig.onControl('ora', 'down'),
  });

  /** L'ombra copre solo ciò che si guarda: da vicino è nitida, da lontano prende tutta l'isola. */
  const aimShadow = (): void => {
    const { sun } = sky;
    sun.target.position.copy(staging.shade);
    sun.position.add(staging.shade);
    // Ridisegnarla costa quanto tutta l'isola: finché la luce sta ferma, anche in un'inquadratura con la sua luce, quella di prima va bene.
    if (sun.position.distanceToSquared(lastSun) > 0.00002) {
      lastSun.copy(sun.position);
      sun.shadow.needsUpdate = true;
    }
    if (Math.abs(staging.half - lastHalf) < 0.004) return;
    lastHalf = staging.half;
    Object.assign(sun.shadow.camera, { left: -lastHalf, right: lastHalf, top: lastHalf, bottom: -lastHalf, near: 0.5, far: 11.5 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.needsUpdate = true;
  };

  /** Dove passa lo sguardo il mare di nuvole si apre, e si richiude piano. */
  const partClouds = (dt: number, x: number, y: number): void => {
    const { right, up, ahead: forward } = sky.u;
    point.copy(forward.value).addScaledVector(right.value, x).addScaledVector(up.value, y);
    const wake = clouds.wake.value;
    const reach = point.y < -0.05 ? (SEA.y + 0.8 - camera.position.y) / point.y : 99;
    let goal = 0;
    if (reach < 16 && (x !== 0 || y !== 0)) {
      point.multiplyScalar(reach).add(camera.position).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -around.rotation.y);
      const moved = Math.hypot(point.x - wake.x, point.z - wake.y);
      goal = Math.min(1, moved * 1.6);
      const k = Math.min(1, dt * 3.4);
      wake.x += (point.x - wake.x) * k;
      wake.y += (point.z - wake.y) * k;
    }
    wake.z += (goal - wake.z) * Math.min(1, dt * (goal > wake.z ? 6 : 0.9));
  };

  return {
    environment,
    background: sky.background,
    fog: sky.mist,
    solid: matter.solid,
    view: {
      elevation: REST.elevation,
      yaw: REST.yaw,
      pitch: 0,
      distance: REST.distance,
      isGrounded: true,
      get sway() {
        return flights.sway;
      },
    },
    shots: flights.shots,
    hand: hands,
    compose: lens.compose,
    wipeSeconds: 0.8,
    wipe: cubeWipe,

    onEnter() {
      startLayout();
      hands.attach();
      calendar.reset();
      // Chi era uscito d'inverno, o l'aveva scelto sul palco, trova subito il giardino da cui comincia la visita.
      setMoment(arrivalAt(''));
      follow(true);
      flows.thaw.value = 1;
      air.reset();
      pond.reset();
      pond.update(1 / 60);
      zen.restore();
      house.reset();
      turf.reset();
      cues.reset();
      detours.reset();
      cranes.update(0, clock.value, 0, 0, 0);
      windRequest.take();
      wordPress.take();
      u.pointed.value.w = u.shake.value.w = gust = 0;
      lampsByHand = null;
      isGardenStill = true;
      isTurning = 0.5;
      for (const mesh of idle) mesh.visible = false;
    },
    onLeave() {
      stopLayout();
      hands.detach();
      calendar.reset();
      cues.reset();
      setPointed(null);
      signal('--smontato', 0);
      signal('--gd-gust', 0);
      areLabelsOut = isGusty = false;
    },
    onImpact(origin, strength) {
      if (reducedMotion) return;
      // Un colpo sull'isola fa saltare fuori proprio il blocco toccato, con le schegge del suo colore.
      const isLand = origin.distanceToSquared(hands.touched) < 0.0004;
      const { x, y, z, kind } = hands.land;
      if (isLand) turf.pop(x, y, z, strength);
      air.throwChips(origin, strength, 0, isLand ? chipTone(kind, season) : undefined);
    },
    onTap({ ray }) {
      if (reducedMotion || ray.direction.y > -0.05) return;
      ray.at((SEA.y + 0.8 - ray.origin.y) / ray.direction.y, point).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -around.rotation.y);
      clouds.drop(point.x, point.z);
      emit({ type: 'sfx', id: 'wind_gust', gain: 0.2, rate: 1.3 });
    },

    update(frame) {
      const { dt, time: now, explode, shot, gaze } = frame;
      if (!reducedMotion) clock.value = now;
      flights.weight = shot;
      // Se non si deve muovere niente il tempo cambia solo arrivando in un posto nuovo.
      calendar.update(reducedMotion ? 0 : dt, shot, frame.enter);
      follow();
      answer(dt, frame);
      u.sweep.value = Math.min(SWEEP_SECONDS, u.sweep.value + dt);

      rig.root.getWorldQuaternion(facing);
      around.rotation.y = turn.setFromQuaternion(facing, 'YXZ').y;
      isle.updateWorldMatrix(true, false);
      aboard.matrix.copy(isle.matrixWorld);
      aboard.matrixWorldNeedsUpdate = true;

      staging.update(shot, detours, camera.aspect > 1);
      settle(1 - Math.exp(-dt * 2.1));
      aimShadow();
      sky.look(camera, around.rotation.y, staging.star);
      lens.u.aspect.value = camera.aspect;
      point.copy(sky.u.star.value).multiplyScalar(50).add(camera.position).project(camera);
      lens.u.star.value.set(point.x * 0.5 + 0.5, 0.5 - point.y * 0.5);
      lens.u.rays.value = staging.rays * sky.u.rays.value;

      eye.copy(camera.position).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -around.rotation.y);
      camera.getWorldDirection(ahead).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -around.rotation.y);
      clouds.eye.value.copy(eye);

      // Il vento: una brezza sempre, e ogni tanto una folata che si alza e si spegne.
      gust = Math.max(0, gust - dt);
      const swell = Math.sin((gust / GUST) * Math.PI);
      if (!reducedMotion && swell > 0.3 !== isGusty) {
        isGusty = !isGusty;
        signal('--gd-gust', isGusty ? 1 : 0);
      }
      const wind = 1 + swell * 2.4;
      u.wind.value = reducedMotion ? 0 : wind;
      air.update(dt, eye, ahead, wind, reducedMotion);
      clouds.update(reducedMotion ? 0 : dt, clock.value, wind);
      if (!reducedMotion) {
        partClouds(dt, gaze.x, gaze.y);
        pond.update(dt);
        falls.update(dt);
        banners.wind.value = 0.94 + Math.sin(now * 0.37) * 0.12 + swell * 0.5;
        banners.update(dt);
        u.shake.value.w = Math.max(0, u.shake.value.w - dt * 0.9);
      }
      cranes.update(reducedMotion ? 0 : dt, clock.value, shot('carpe'), cues.call, reducedMotion ? 0 : swell);
      const thaw = season === 3 ? 0 : 1;
      flows.thaw.value += (thaw - flows.thaw.value) * (reducedMotion ? 1 : Math.min(1, dt * 1.2));
      pond.thaw.value = flows.thaw.value;
      const news = zen.update(dt, clock.value);
      if (news === 'graffia') emit({ type: 'sfx', id: 'paper_slide', gain: 0.2, rate: 0.6 + Math.random() * 0.15 });
      else if (news === 'posato') emit({ type: 'sfx', id: 'wood_block', gain: 0.18, rate: 1.25 });
      else if (news === 'vento') blow(0.22);
      if (house.update(dt, now, shot('zen'), wind, reducedMotion) && shot('zen') > 0.6) emit({ type: 'sfx', id: 'wood_block', gain: 0.3, rate: 0.85 });
      if (turf.update(dt)) emit({ type: 'sfx', id: 'part_tap', gain: 0.5, rate: 0.8 });

      // Il blocco sotto il puntatore si accende finché il puntatore ci resta.
      hands.idle += dt;
      const { x, y, z } = hands.land;
      const pointed = u.pointed.value;
      if (hands.idle < 0.4) turf.corner(x, y, z, pointed);
      else pointed.w = Math.max(0, pointed.w - dt * 5);

      for (let i = 0; i < islets.length; i++) islets[i]!.position.y = ISLETS[i]!.home[1] + Math.cos(clock.value * 0.5 + i * 2) * 0.03;

      // Dal posto della camera si vede sfilarsi lo spicchio di terra.
      const open = shot('sotto');
      wedge.position.set(open * PULLED[0] * CELL, open * PULLED[1] * CELL, open * PULLED[2] * CELL);
      u.xray.value = open;

      const isAtHouse = shot('zen') > 0.004;
      zen.look(isAtHouse);
      // Dopo il vento, appena si guarda altrove, qualcuno lo rastrella di nuovo: chi torna ritrova i cerchi attorno alle pietre.
      if (!isAtHouse && zen.isBare) zen.restore();
      // Le carpe di stoffa stanno sopra la testa e la loro ombra cade dietro la casa: il posto più ricco di cubi ne fa a meno.
      banners.mesh.visible = shot('zen') < 0.96;
      if (house.mesh.castShadow !== isAtHouse) {
        house.mesh.castShadow = isAtHouse;
        sky.sun.shadow.needsUpdate = true;
      }

      let lifted = open;
      for (let i = 0; i < floors.length; i++) lifted += floors[i]!.position.y;
      const isRestless =
        u.sweep.value < SWEEP_SECONDS ||
        isTurning > 0 ||
        explode !== lastExplode ||
        lifted !== lastLifted ||
        zen.isMoving ||
        house.isMoving ||
        turf.isOut;
      if (isRestless) sky.sun.shadow.needsUpdate = true;
      isTurning -= dt;
      lastExplode = explode;
      lastLifted = lifted;

      const { x: middle, wide: broad } = camera.aspect > 1 ? ORBIT.broad : ORBIT.narrow;
      for (let i = 0; i < discs.length; i++) {
        const { mesh, holder, opposite } = discs[i]!;
        const angle = opposite - holder.rotation.z;
        point.set(middle + Math.cos(angle) * broad, ORBIT.y + Math.sin(angle) * ORBIT.tall, ORBIT.z);
        // Dalle inquadrature ravvicinate sarebbero enormi: si vedono solo guardando l'isola intera. Sotto le nuvole si chiudono.
        mesh.scale.setScalar(THREE.MathUtils.smoothstep(point.y, -2.6, -1.4) * staging.wide * 1.35 + 0.0001);
        const parent = mesh.parent!;
        parent.updateWorldMatrix(true, false);
        mesh.position.copy(parent.worldToLocal(point));
        mesh.quaternion.copy(parent.getWorldQuaternion(turned).invert().multiply(facing));
      }

      // Smontando, la scheda scrive un cartellino accanto a ogni pezzo.
      const isOut = explode > 0.02;
      if (isOut || areLabelsOut) {
        areLabelsOut = isOut;
        signal('--smontato', isOut ? THREE.MathUtils.clamp(explode, 0, 1) : 0);
        for (const { part, x, y } of tags) {
          part.object.localToWorld(point.copy(part.anchor)).project(camera);
          signal(x, point.x / 2 + 0.5);
          signal(y, 0.5 - point.y / 2);
        }
      }
    },

    dispose() {
      stopLayout();
      hands.detach();
      setPointed(null);
      for (const thing of disposables) thing.dispose();
      sky.sun.dispose();
    },
  };
}

/** Un triangolo senza area, con tutti gli attributi che lo shader si aspetta. */
const SPECK: MeshData = { position: new Float32Array(9), normal: new Int8Array(12), corner: new Int8Array(12), index: new Uint32Array([0, 1, 2]) };
