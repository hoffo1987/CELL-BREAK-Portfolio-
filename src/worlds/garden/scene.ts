import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  acesFilmicToneMapping,
  attribute,
  clamp,
  cos,
  dot,
  float,
  floor,
  fog,
  fract,
  hash,
  instanceIndex,
  int,
  length,
  max,
  mix,
  mod,
  positionLocal,
  positionWorld,
  rotate,
  screenUV,
  select,
  sin,
  smoothstep,
  step,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { cloudPuff, cloudSea, farMountains, SEA } from './clouds';
import { FIREFLIES, FLAKES, LEAVES, PETALS, SEASON_TINT, SKIES } from './colors';
import { createMatter, SWEEP_SECONDS, toBufferGeometry } from './matter';
import { VOXEL } from './plan';
import { getMoment, HOURS, SEASONS } from './state';
import { buildCrane, buildGarden, buildIslet, type Garden } from './voxels';

/**
 * GARDEN ABOVE THE CLOUDS: gli stessi pezzi della base diventano cubi fini sopra un mare di nuvole.
 * Costruzione, tavolozze, cieli e durate sono quelli della pagina originale.
 */

let garden: Promise<Garden> | null = null;

export async function loadScene(): Promise<WorldFactory> {
  garden ??= buildGarden();
  const pieces = await garden;
  return (context) => createWorld(context, pieces);
}

/** Direzione della luce a ogni ora: di lato all'alba e al tramonto, dall'alto di giorno. */
const LIGHT_FROM: readonly (readonly [number, number, number])[] = [
  [2.6, 1.25, 1.5],
  [-1.5, 3, 2],
  [-2.8, 1.05, 1.1],
  [-1.7, 2.7, 1.3],
];
/** Quanto sono accesi sole e luna: quello che sta sotto l'isola quasi non si vede. */
const SUN_GLOW = [1.15, 1.05, 1.5, 0.05] as const;
const MOON_GLOW = [0.25, 0.5, 0.2, 1.7] as const;
const BLOOM = [0.24, 0.02, 0.36, 0.5] as const;

/** Particelle: tinte, misura in cubi, velocità di caduta e quante se ne vedono, stagione per stagione. */
const AIR = [
  { colors: PETALS, size: 0.62, fall: 0.075, share: 1 },
  { colors: FIREFLIES, size: 0.34, fall: 0.012, share: 0.32 },
  { colors: LEAVES, size: 0.8, fall: 0.11, share: 0.72 },
  { colors: FLAKES, size: 0.42, fall: 0.14, share: 1 },
] as const;
const AIR_COUNT = 520;
const ISLETS = [
  { seed: 3, radius: 10, plant: 'pino', at: [2.75, 0.35, -3.1] },
  { seed: 8, radius: 9, plant: 'ciliegio', at: [-3.35, -0.5, -3.8] },
  { seed: 5, radius: 9, plant: 'santuario', at: [-2.9, -0.7, 2.6] },
] as const;
const BURST_COUNT = 36;

const WIPE_CELLS = 7.5;

const asVec3 = (node: unknown): Vec3Node => node as Vec3Node;
const asFloat = (node: unknown): FloatNode => node as FloatNode;

function createWorld({ rig, camera, reducedMotion, signal, project }: WorldContext, pieces: Garden): World {
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  const time = uniform(0);
  const environment = new THREE.Group();
  /** Tutto il paesaggio gira con l'isola: trascinando si cammina intorno, non si rigira un modellino. */
  const around = new THREE.Group();
  environment.add(around);

  // ---------------------------------------------------------------- cielo
  const sky = {
    top: uniform(new THREE.Color()),
    horizon: uniform(new THREE.Color()),
    fog: uniform(new THREE.Color()),
    sun: uniform(new THREE.Color()),
    cloud: uniform(new THREE.Color()),
    cloudGlow: uniform(0),
    exposure: uniform(1.1),
    stars: uniform(0),
    winter: uniform(0),
    /** Luce sulle cose che volano, che non passano dalle luci vere. */
    air: uniform(1),
  };
  /** Riga dell'orizzonte e posizione dell'astro, sullo schermo. */
  const horizon = uniform(0.3);
  const star = uniform(new THREE.Vector2(0.4, 0.2));

  const p = squareUv(screenUV as unknown as Vec2Node);
  const above = clamp(horizon.sub(screenUV.y).div(0.42), 0, 1);
  const gradient = mix(sky.horizon, sky.top, above.mul(float(2).sub(above)));
  const haze = mix(gradient, sky.fog, smoothstep(horizon.sub(0.03), horizon.add(0.16), screenUV.y));
  const halo = smoothstep(0.62, 0, length(p.sub(star)));
  const air = haze.add(sky.sun.mul(halo.mul(halo).mul(0.16)));
  // Stelle quadrate, una ogni tanto, più fitte in alto.
  const cell = floor(p.mul(74));
  const spark = hash(cell.x.add(cell.y.mul(311)).add(20000));
  const speck = fract(p.mul(74)).sub(0.5).abs();
  const twinkle = sin(time.mul(1.3).add(spark.mul(900))).mul(0.25).add(0.75);
  const stars = step(0.976, spark).mul(step(max(speck.x, speck.y), 0.17)).mul(twinkle).mul(smoothstep(0.02, 0.3, above)).mul(sky.stars);
  const background = vec4(asVec3(air).add(stars.mul(0.85)), 1);
  /** Le cose lontane si perdono nell'aria: la distanza si conta dall'isola, così vale anche in verticale. */
  const distance = length(positionWorld.xz);
  const mist = fog(asVec3(air), asFloat(smoothstep(6, SEA.radius - 1, distance)));

  // ---------------------------------------------------------------- luci
  const sun = new THREE.DirectionalLight('#ffffff', 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -2.7, right: 2.7, top: 2.9, bottom: -2.7, near: 0.5, far: 11 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.012;
  sun.shadow.radius = 2.2;
  // L'isola gira insieme alla luce: l'ombra si ridisegna solo quando qualcosa si muove davvero.
  sun.shadow.autoUpdate = false;
  const sky3 = new THREE.HemisphereLight('#ffffff', '#ffffff', 1.2);
  around.add(sun, sun.target, sky3);

  // ---------------------------------------------------------------- l'isola: cubi veri al posto dei granelli
  const matter = createMatter(time as unknown as FloatNode);
  keep(matter.solid);
  for (const [name, geometry] of pieces) {
    const mesh = rig.root.getObjectByName(`${name}-cubi:solid`) as THREE.Mesh | undefined;
    if (!mesh) continue;
    // La geometria resta all'oggetto anche se il mondo viene smontato e rifatto.
    if (!mesh.geometry.getAttribute('cube')) {
      mesh.geometry.dispose();
      mesh.geometry = toBufferGeometry(geometry);
    }
    const isStar = name === 'sole' || name === 'luna';
    mesh.castShadow = !isStar;
    mesh.receiveShadow = !isStar;
  }
  const scenery = (geometry: THREE.BufferGeometry, material: THREE.Material, at: readonly [number, number, number], parent: THREE.Object3D = around): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...at);
    mesh.userData.hover = 0;
    parent.add(mesh);
    return mesh;
  };
  const islets = ISLETS.map(({ seed, radius, plant, at }) => scenery(keep(toBufferGeometry(buildIslet(seed, radius, plant))), matter.solid, at));

  // ---------------------------------------------------------------- nuvole e montagne
  const cloudMatter = keep(new THREE.MeshLambertNodeMaterial());
  // Le facce viste di taglio estrapolano i colori fuori misura e il bagliore ne farebbe un lampo: si tengono fra 0 e 1.
  const tint = clamp(varying(attribute<'vec3'>('tint', 'vec3')), 0, 1);
  const swell = sin(positionLocal.x.mul(0.9).add(time.mul(0.35))).mul(cos(positionLocal.z.mul(0.7).sub(time.mul(0.27))));
  cloudMatter.positionNode = positionLocal.add(vec3(0, swell.mul(0.05), 0)) as unknown as Vec3Node;
  cloudMatter.colorNode = vec4(tint.mul(sky.cloud), 1);
  cloudMatter.emissiveNode = tint.mul(sky.cloud).mul(sky.cloudGlow) as unknown as Vec3Node;
  const sea = scenery(keep(cloudSea()), cloudMatter, [0, 0, 0]);

  const puffs = [11, 12, 13].map((seed) => keep(cloudPuff(seed)));
  const drifters = (
    [
      [0, 3.6, -1.75, 0.4, 0.85],
      [1, 4.4, -1.25, 1.75, 1],
      [2, 3.9, -1.55, 2.9, 0.8],
      [0, 5.4, -0.5, 3.75, 1.1],
      [1, 6.2, 0.1, 4.55, 1.2],
      [2, 5, -1.1, 5.5, 0.9],
    ] as const
  ).map(([kind, radius, y, angle, scale]) => {
    const mesh = scenery(puffs[kind]!, cloudMatter, [0, y, 0]);
    mesh.scale.setScalar(scale);
    return { mesh, radius, angle };
  });

  const rock = keep(new THREE.MeshLambertNodeMaterial());
  // Le montagne si vedono solo negli schermi larghi: metà luce, metà foschia, o sembrerebbero vicine.
  rock.colorNode = vec4(mix(tint, clamp(varying(attribute<'vec3'>('winter', 'vec3')), 0, 1), sky.winter).mul(0.55), 1);
  rock.emissiveNode = sky.fog.mul(0.42) as unknown as Vec3Node;
  scenery(keep(farMountains()), rock, [0, 0, 0]);

  // ---------------------------------------------------------------- gru: volano su un'ellisse attorno all'isola, come nell'originale
  const cranes = (
    [
      { radius: 3, height: 1.25, speed: 0.13, phase: 0.05, start: 3.9 },
      { radius: 3.5, height: 0.75, speed: 0.11, phase: 0.4, start: 4.6 },
      { radius: 2.7, height: -0.35, speed: -0.12, phase: 0.7, start: 0.6 },
    ] as const
  ).map((flight) => {
    const mesh = scenery(keep(toBufferGeometry(buildCrane(flight.phase))), matter.solid, [0, 0, 0]);
    mesh.scale.setScalar(0.92);
    return { mesh, ...flight };
  });

  // ---------------------------------------------------------------- ciò che cade: petali, lucciole, foglie, fiocchi
  const uniformAir = {
    from: uniform(0),
    to: uniform(0),
    change: uniform(1),
    /** Somma delle cadute: cambiando stagione cambia la velocità, non la posizione. */
    fallen: uniform(0),
  };
  const seedOf = (n: number): FloatNode => asFloat(hash(float(instanceIndex).mul(7.13).add(n * 91.7)));
  const season = select(seedOf(1).lessThan(uniformAir.change), uniformAir.to, uniformAir.from);
  const perSeason = (values: readonly number[]): FloatNode => asFloat(uniformArray([...values], 'float').element(int(season.add(0.5))));
  const shades = uniformArray(
    AIR.flatMap(({ colors }) => Array.from({ length: 6 }, (_, i) => new THREE.Color(`#${colors[i % colors.length]!}`))),
    'color',
  );
  const isFirefly = step(0.5, season).mul(step(season, 1.5));
  const lifetime = fract(seedOf(2).add(uniformAir.fallen.mul(seedOf(3).mul(0.6).add(0.7))));
  const swing = (n: number, speed: number): FloatNode => asFloat(sin(time.mul(speed).mul(seedOf(n).mul(0.7).add(0.6)).add(seedOf(n + 1).mul(6.28))));
  const floating = vec3(
    seedOf(4).sub(0.5).mul(7).add(lifetime.sub(0.5).mul(1.2)).add(swing(5, 0.9).mul(0.22)),
    mix(mix(2.9, -2.5, lifetime), lifetime.mul(1.4).sub(1.15).add(swing(7, 0.5).mul(0.12)), isFirefly),
    seedOf(9).sub(0.5).mul(5.6).add(swing(10, 0.7).mul(0.22)),
  );
  // Una lucciola spenta si fa piccola: nera, contro le nuvole chiare, sembrerebbe polvere.
  const blink = mix(float(1), smoothstep(-0.2, 0.9, swing(20, 1.5)), isFirefly);
  const visible = step(seedOf(12), perSeason(AIR.map((air) => air.share))).mul(smoothstep(0, 0.05, lifetime)).mul(smoothstep(1, 0.93, lifetime)).mul(blink);
  const size = perSeason(AIR.map((air) => air.size)).mul(seedOf(13).mul(0.5).add(0.75)).mul(VOXEL).mul(visible);
  // Petali e foglie sono piatti, fiocchi e lucciole no.
  const flat = mix(1, 0.24, step(0.5, abs(season.sub(1).mul(season.sub(3)))));
  const spin = vec3(swing(14, 2.1).mul(1.1), seedOf(16).mul(6.28).add(time.mul(seedOf(17).sub(0.5)).mul(2)), swing(18, 1.6).mul(1.1));
  const petals = keep(new THREE.MeshBasicNodeMaterial());
  petals.positionNode = floating.add(rotate(positionLocal.mul(vec3(1, flat, 1)).mul(size), spin)) as unknown as Vec3Node;
  const paint = shades.element(int(season.add(0.5)).mul(6).add(int(seedOf(22).mul(5.99))));
  petals.colorNode = vec4(varying(asVec3(paint).mul(mix(sky.air, float(2.4), isFirefly))), 1);
  petals.fog = false;
  const drifting = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(1, 1, 1)), petals, reducedMotion ? AIR_COUNT / 4 : AIR_COUNT);
  drifting.frustumCulled = false;
  around.add(drifting);

  // Un colpo sull'isola alza una manciata di cubi del colore della stagione.
  const burst = { origin: uniform(new THREE.Vector3()), age: uniform(9), strength: uniform(0) };
  const chips = keep(new THREE.MeshBasicNodeMaterial());
  const direction = vec3(seedOf(31).sub(0.5).mul(2.2), seedOf(32).mul(1.6).add(0.5), seedOf(33).sub(0.5).mul(2.2)).mul(seedOf(34).mul(0.6).add(0.5));
  const flight = direction.mul(burst.age).mul(burst.strength.mul(0.8).add(0.55)).add(vec3(0, burst.age.mul(burst.age).mul(-2.1), 0));
  const shrink = smoothstep(0.95, 0.3, burst.age).mul(seedOf(35).mul(0.7).add(0.5)).mul(VOXEL * 0.95);
  chips.positionNode = burst.origin.add(flight).add(rotate(positionLocal.mul(shrink), vec3(seedOf(36).mul(6).add(burst.age.mul(5)), burst.age.mul(4), 0))) as unknown as Vec3Node;
  chips.colorNode = vec4(varying(asVec3(shades.element(int(uniformAir.to.add(0.5)).mul(6).add(int(seedOf(37).mul(5.99))))).mul(sky.air)), 1);
  chips.fog = false;
  const chipMesh = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(1, 1, 1)), chips, BURST_COUNT);
  chipMesh.frustumCulled = false;
  chipMesh.visible = false;
  environment.add(chipMesh);

  for (const instanced of [drifting, chipMesh]) {
    const identity = new THREE.Matrix4();
    for (let i = 0; i < instanced.count; i++) instanced.setMatrixAt(i, identity);
  }

  // ---------------------------------------------------------------- dove si sta andando
  const goal = { top: new THREE.Color(), horizon: new THREE.Color(), fog: new THREE.Color(), sun: new THREE.Color(), cloud: new THREE.Color(), above: new THREE.Color(), below: new THREE.Color(), light: new THREE.Vector3() };
  const colorKeys = ['top', 'horizon', 'fog', 'sun', 'cloud'] as const;
  const mixed = new THREE.Color();
  let shown = getMoment();
  let hourIndex = HOURS.indexOf(shown.hour);
  let seasonIndex = SEASONS.indexOf(shown.season);

  const aim = (): void => {
    const target = SKIES[hourIndex]!;
    const { tint: hue, amount } = SEASON_TINT[seasonIndex]!;
    for (const key of colorKeys) goal[key].set(target[key]);
    // Di notte una tinta chiara schiarirebbe il cielo: pesa solo per quanto è chiaro.
    mixed.set(hue).multiplyScalar(hourIndex === 3 ? 0.12 : 1);
    goal.horizon.lerp(mixed, amount);
    goal.fog.lerp(mixed, amount * 1.2);
    goal.above.set(target.above);
    goal.below.set(target.below);
    goal.light.set(...LIGHT_FROM[hourIndex]!);
  };
  const bloomPower = uniform(BLOOM[1] as number);
  /** Porta luci e colori verso l'ora scelta; `k` = 1 ci arriva subito. */
  const approach = (k: number): void => {
    const target = SKIES[hourIndex]!;
    const towards = (node: { value: number }, value: number): void => {
      node.value += (value - node.value) * k;
    };
    for (const key of colorKeys) sky[key].value.lerp(goal[key], k);
    towards(sky.cloudGlow, target.cloudGlow);
    towards(sky.exposure, target.exposure);
    towards(sky.stars, target.stars);
    towards(sky.winter, seasonIndex === 3 ? 1 : 0);
    towards(sky.air, [0.95, 1, 0.85, 0.34][hourIndex]!);
    towards(matter.lamps, target.lamps);
    towards(matter.sunGlow, SUN_GLOW[hourIndex]!);
    towards(matter.moonGlow, MOON_GLOW[hourIndex]!);
    towards(bloomPower, BLOOM[hourIndex]!);
    sun.color.lerp(goal.sun, k);
    sun.intensity += (target.sunPower - sun.intensity) * k;
    sun.position.lerp(goal.light, k).setLength(5.5);
    sky3.color.lerp(goal.above, k);
    sky3.groundColor.lerp(goal.below, k);
    sky3.intensity += (target.fill - sky3.intensity) * k;
  };
  aim();
  sun.position.set(...LIGHT_FROM[hourIndex]!);
  approach(1);
  matter.from.value = matter.to.value = uniformAir.from.value = uniformAir.to.value = seasonIndex;

  const point = new THREE.Vector3();
  const facing = new THREE.Quaternion();
  const turn = new THREE.Euler();
  const sole = rig.root.getObjectByName('sole-cubi');
  const luna = rig.root.getObjectByName('luna-cubi');
  const discs = [sole, luna].filter((disc) => disc !== undefined);
  const callouts = project.explodedCallouts.map(({ partId }) => rig.parts.find((part) => part.id === partId));
  let areLabelsOut = false;
  const floors = [1, 2, 3, 4, 5].map((i) => rig.root.getObjectByName(`piano-${i}`)!.children[0]!);
  let [shadowAge, lastExplode, lastLifted] = [1, -1, -1];
  /** Secondi in cui la luce sta ancora andando al suo posto. */
  let isTurning = 0.5;

  return {
    environment,
    background,
    fog: mist,
    solid: matter.solid,
    view: { elevation: 0.34, yaw: -0.34, pitch: 0, distance: 1.12, isGrounded: true },

    compose({ source, uv, color }) {
      const glow = keep(bloom(source, bloomPower as unknown as number, 0.6, 0.85)) as unknown as THREE.TextureNode;
      return acesFilmicToneMapping(color(uv).rgb.add(glow.rgb), sky.exposure) as unknown as Vec3Node;
    },

    wipeSeconds: 0.8,
    /** Cubi visti di tre quarti che crescono dal basso, coprono la base e si ritirano scoprendo il giardino. */
    wipe(at, progress) {
      const q = squareUv(at).mul(WIPE_CELLS);
      const period = vec2(1, 1.7320508);
      const a = mod(q, period).sub(period.mul(0.5));
      const b = mod(q.sub(period.mul(0.5)), period).sub(period.mul(0.5));
      const inCell = select(dot(a, a).lessThan(dot(b, b)), a, b);
      const id = q.sub(inCell);
      const chance = hash(floor(id.x.mul(2).add(0.5)).mul(12.7).add(floor(id.y.mul(2).add(0.5)).mul(91.3)).add(5000));
      const up = clamp(float(0.5).sub(id.y.div(WIPE_CELLS)), 0, 1);
      const k = clamp(progress.mul(1.95).sub(up.mul(0.65)).sub(chance.mul(0.3)), 0, 1);
      const grown = smoothstep(0, 0.42, k).mul(smoothstep(1, 0.58, k)).mul(1.04);
      const side = max(abs(inCell.x), abs(inCell.x).mul(0.5).add(abs(inCell.y).mul(0.8660254)));
      const covers = step(side, grown.mul(0.5)).mul(step(0.0001, grown));
      const isTop = step(inCell.y, abs(inCell.x).mul(-0.57735));
      const face = select(isTop.greaterThan(0.5), float(1), select(inCell.x.lessThan(0), float(0.74), float(0.5)));
      const white = asVec3(vec3(0.93, 0.95, 1));
      const pink = asVec3(vec3(0.95, 0.36, 0.5));
      const teal = asVec3(vec3(0.04, 0.37, 0.3));
      const paintedCube = select(chance.greaterThan(0.93), teal, select(chance.greaterThan(0.8), pink, white)).mul(face);
      return { mask: asFloat(step(0.5, k)), front: vec4(paintedCube.mul(covers), covers) as unknown as Vec4Node };
    },

    onEnter() {
      burst.age.value = 9;
      isTurning = 0.5;
    },
    onLeave() {
      signal('--smontato', 0);
      areLabelsOut = false;
    },
    onImpact(origin, strength) {
      burst.origin.value.copy(origin);
      burst.strength.value = strength;
      burst.age.value = 0;
      chipMesh.visible = true;
    },

    update({ dt, time: now, explode }) {
      if (!reducedMotion) time.value = now;

      const moment = getMoment();
      if (moment !== shown) {
        const nextSeason = SEASONS.indexOf(moment.season);
        if (nextSeason !== seasonIndex) {
          matter.from.value = uniformAir.from.value = seasonIndex;
          matter.to.value = uniformAir.to.value = nextSeason;
          matter.sweep.value = reducedMotion ? SWEEP_SECONDS : 0;
          uniformAir.change.value = reducedMotion ? 1 : 0;
          seasonIndex = nextSeason;
        }
        hourIndex = HOURS.indexOf(moment.hour);
        shown = moment;
        isTurning = 3;
        aim();
      }
      matter.sweep.value = Math.min(SWEEP_SECONDS, matter.sweep.value + dt);
      uniformAir.change.value = Math.min(1, uniformAir.change.value + dt / 2.2);
      if (!reducedMotion) uniformAir.fallen.value += dt * AIR[seasonIndex]!.fall;
      approach(1 - Math.exp(-dt * 2.1));
      if (chipMesh.visible) {
        burst.age.value += dt;
        chipMesh.visible = burst.age.value < 1;
      }

      rig.root.getWorldQuaternion(facing);
      around.rotation.y = turn.setFromQuaternion(facing, 'YXZ').y;
      sea.rotation.y = time.value * 0.006;
      drifters.forEach(({ mesh, radius, angle }, i) => {
        const a = angle + time.value * (0.012 + i * 0.002);
        mesh.position.x = Math.sin(a) * radius;
        mesh.position.z = Math.cos(a) * radius;
        mesh.rotation.y = a;
      });
      islets.forEach((islet, i) => {
        islet.position.y = ISLETS[i]!.at[1] + Math.cos(time.value * 0.5 + i * 2) * 0.03;
      });
      for (const { mesh, radius, height, speed, phase, start } of cranes) {
        const a = start + time.value * speed;
        mesh.position.set(Math.cos(a) * radius, height + Math.sin(a * 2 + phase * 6) * 0.2, Math.sin(a) * radius * 0.85);
        const way = Math.sign(speed);
        mesh.rotation.set(0, Math.atan2(-Math.sin(a) * way, Math.cos(a) * 0.85 * way), 0);
        mesh.rotateZ(way * 0.3);
      }

      // Neve che cade, piani che si alzano, luce che cambia: ogni fotogramma. Le sole carpe: sei volte al secondo.
      shadowAge += dt;
      let lifted = 0;
      for (const floor of floors) lifted += floor.position.y;
      const isRestless = matter.sweep.value < SWEEP_SECONDS || isTurning > 0 || explode !== lastExplode || lifted !== lastLifted;
      if (isRestless || (shadowAge > 1 / 6 && !reducedMotion)) {
        sun.shadow.needsUpdate = true;
        shadowAge = 0;
      }
      isTurning -= dt;
      lastExplode = explode;
      lastLifted = lifted;

      // Riga dell'orizzonte e alone attorno al sole o alla luna.
      point.set(0, SEA.y + 0.1, -SEA.radius * 0.8).project(camera);
      horizon.value = 0.5 - point.y / 2;
      const body = hourIndex === 3 ? luna : sole;
      for (const disc of discs) {
        disc.getWorldPosition(point);
        // Sotto l'orizzonte non c'è terra che li copra: tramontano rimpicciolendo.
        disc.scale.setScalar(THREE.MathUtils.smoothstep(point.y, -0.6, -0.1) + 0.0001);
        if (disc !== body) continue;
        point.project(camera);
        star.value.set((point.x / 2) * camera.aspect, -point.y / 2);
      }

      // Smontando, la scheda scrive un cartellino accanto a ogni pezzo.
      const isOut = explode > 0.02;
      if (isOut || areLabelsOut) {
        areLabelsOut = isOut;
        signal('--smontato', isOut ? THREE.MathUtils.clamp(explode, 0, 1) : 0);
        callouts.forEach((part, i) => {
          if (!part) return;
          part.object.localToWorld(point.copy(part.anchor)).project(camera);
          signal(`--px${i}`, point.x / 2 + 0.5);
          signal(`--py${i}`, 0.5 - point.y / 2);
        });
      }
    },

    dispose() {
      for (const thing of disposables) thing.dispose();
      drifting.dispose();
      chipMesh.dispose();
      sun.dispose();
    },
  };
}
