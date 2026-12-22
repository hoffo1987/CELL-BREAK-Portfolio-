import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  dot,
  exp,
  float,
  floor,
  fract,
  hash,
  instanceIndex,
  length,
  max,
  min,
  mix,
  mrt,
  normalize,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  screenCoordinate,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  userData,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { SolarisState } from '../../engine/artifacts/createSolaris';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory, WorldView } from '../../engine/worlds/types';
import { bayer, HOT, hot, noiseMap, paint, paintRow, RAMPS, row, type RowName, v2, v3 } from './pixel';
import { CLOUDS, FAR_LAMPS, farBridge, FLOOR, FRONT, landing, NEAR_LAMPS, quartz, REAR, X_LAMPS } from './ponte';

/**
 * SOLARIS FRACTA, "Il ponte di notte": il gioco è un diorama di sprite in pixel, e qui il mondo si disegna davvero
 * a circa 270 righe, con le sue tinte e il suo retino. Quando la campana ritrova il La, le otto lanterne si accendono
 * una dopo l'altra e il cielo torna quello della schermata del titolo.
 */

const PALETTE: WorldPalette = {
  body: '#210E0D',
  chalk: '#F7F4EA',
  accent: '#E8606A',
  secondary: '#B98E2E',
  steel: '#A5B3C7',
  gunmetal: '#3B475C',
  rubber: '#151A26',
  copper: '#8A611C',
  tint1: '#AC5636',
  tint2: '#1D3170',
  tint3: '#2A4A9C',
  glow: '#F3E08E',
  signal: '#C22B3A',
  glass: '#8AE8D8',
  cream: '#F3E08E',
  board: '#5A3C12',
};

/** Righe verticali dell'immagine piccola: quelle di uno schermo di allora. */
const LINES = 270;
const INK = '#0A0A10';

interface Textures {
  planks: THREE.Texture;
  stone: THREE.Texture;
  parapet: THREE.Texture;
  lamp: THREE.Texture;
  lampGlass: THREE.Texture;
}

export async function loadScene(): Promise<WorldFactory> {
  const loader = new THREE.TextureLoader();
  const load = async (name: string): Promise<THREE.Texture> => {
    const map = await loader.loadAsync(`${import.meta.env.BASE_URL}models/solaris/${name}.png`);
    map.magFilter = map.minFilter = THREE.NearestFilter;
    map.generateMipmaps = false;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    return map;
  };
  const [planks, stone, parapet, lamp, lampGlass] = await Promise.all([load('assi'), load('pietra'), load('parapetto'), load('lanterna'), load('lanterna_luce')]);
  lamp.colorSpace = THREE.SRGBColorSpace;
  return (context) => createWorld(context, { planks, stone, parapet, lamp, lampGlass });
}

const Hex = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return v3(c.r, c.g, c.b);
};
/** La riga scritta da `Heap` in ogni vertice del ponte. */
const rowAt = attribute<'float'>('aRow', 'float') as unknown as FloatNode;
const isRow = (name: RowName): FloatNode => step(abs(rowAt.sub(row(name))), 0.5) as unknown as FloatNode;
/** Quanto è chiaro un pixel della texture, con il suo massimo portato a 1. */
const shadeOf = (texel: Vec4Node, peak: number): FloatNode => dot(texel.rgb, vec3(0.299, 0.587, 0.114)).div(peak) as unknown as FloatNode;

function createWorld({ rig, renderer, camera, reducedMotion, signal }: WorldContext, maps: Textures): World {
  const state = rig.root.userData.solaris as SolarisState;

  const time = uniform(0);
  /** 0 = notte, 1 = il cielo della schermata del titolo. */
  const dawn = uniform(0);
  const voice = uniform(0);
  /** Raggio dell'anello di luce che parte dalla campana, e quanto se ne vede ancora. */
  const wave = uniform(0);
  const waveLight = uniform(0);
  const flash = uniform(0);
  const lampLight = uniform(0.8);
  const lanternAt = uniform(new THREE.Vector3(-1.5, -1.25, 0.4));
  const lanternLight = uniform(1);
  /** Direzione del sole, sempre dietro l'oggetto comunque sia messa la scheda. */
  const sun = uniform(new THREE.Vector3(0, 0, -1));
  const farLevels = new Array<number>(FAR_LAMPS.length).fill(0);
  const farLit = uniformArray(farLevels, 'float');
  const farLamp = (i: number): FloatNode => farLit.element(i) as unknown as FloatNode;
  const burst = uniform(9);
  const burstAt = uniform(new THREE.Vector3());

  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  // ---------------------------------------------------------------- luce
  const P = positionWorld;
  const N = normalWorld;
  const MOON = vec3(-0.42, 0.72, 0.55);
  const moon = max(dot(N, MOON), 0) as unknown as FloatNode;
  const sky = N.y.mul(0.5).add(0.5) as unknown as FloatNode;

  /** Una fiamma: si spegne in fretta con la distanza e gira un poco attorno alle superfici. */
  const glowFrom = (at: Vec3Node, power: FloatNode, normal: Vec3Node, falloff: number, wrap: number): FloatNode => {
    const to = at.sub(P);
    const square = dot(to, to);
    const facing = max(dot(normal, to).div(square.sqrt()), 0).mul(1 - wrap).add(wrap);
    return facing.mul(power).div(square.mul(falloff).add(1)) as unknown as FloatNode;
  };
  const sum = (terms: FloatNode[]): FloatNode => terms.reduce((a, b) => a.add(b) as unknown as FloatNode);
  const warm = (normal: Vec3Node = N as unknown as Vec3Node, wrap = 0.2): FloatNode =>
    sum([
      ...NEAR_LAMPS.map((at) => glowFrom(v3(...at), lampLight as unknown as FloatNode, normal, 0.16, wrap)),
      glowFrom(lanternAt as unknown as Vec3Node, lanternLight.mul(0.75) as unknown as FloatNode, normal, 0.9, wrap),
      glowFrom(v3(0, 0.1, 0.9), flash as unknown as FloatNode, normal, 0.2, wrap),
    ]);
  const near = warm();
  /** L'anello che si allarga: vale sulle assi e sulle nubi. */
  const ring = (at: Vec2Node, width: number): FloatNode =>
    smoothstep(width, 0, abs(length(at).sub(wave)))
      .mul(waveLight) as unknown as FloatNode;

  // ---------------------------------------------------------------- mare di nubi e cielo
  const drift = time.mul(0.012);
  const noiseTexture = keep(noiseMap());
  /** Rumore già pronto in una texture: calcolarlo per ogni pixel peserebbe troppo su una GPU da portatile. */
  const noise = (x: FloatNode, y: FloatNode): FloatNode => texture(noiseTexture, vec2(x, y).div(32)).level(float(0)).r as unknown as FloatNode;
  const cloud = (at: Vec2Node, distance: FloatNode): Vec3Node => {
    const relief = (p: Vec2Node): FloatNode =>
      noise(p.x.mul(0.075).add(drift) as unknown as FloatNode, p.y.mul(0.11).add(drift.mul(0.7)) as unknown as FloatNode)
        .mul(0.62)
        .add(noise(p.x.mul(0.21).sub(drift).add(11) as unknown as FloatNode, p.y.mul(0.3).add(7) as unknown as FloatNode).mul(0.38)) as unknown as FloatNode;
    const here = relief(at);
    // La luce arriva radente dall'orizzonte: conta la pendenza verso il sole.
    const slope = here.sub(relief(at.add(v2(0.9, -2.4)) as unknown as Vec2Node));
    const far = smoothstep(12, 105, distance);
    const tone = mix(0.13, 0.6, far.mul(far.mul(0.35).add(0.65)))
      .add(slope.mul(mix(0.62, 0.42, far)))
      .add(here.mul(0.12))
      .add(dawn.mul(0.16))
      .add(ring(at, 5).mul(0.42));
    return paint('nubi', tone as unknown as FloatNode, 0.42);
  };
  const dome = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false }));
  const ray = normalize(positionLocal);
  const rise = max(ray.y, 0);
  const toSun = pow(max(dot(normalize(ray.xz), normalize(sun.xz)), 0), 5);
  const warmth = exp(rise.mul(mix(-15, -4.4, dawn))).mul(mix(mix(0.6, 0.72, dawn), 0.92, toSun.mul(mix(0.75, 1, dawn))));
  // Velature lunghe e sottili, come quelle del titolo.
  const streak = smoothstep(0.1, 0.5, noise(ray.x.div(ray.z).mul(2.3).add(drift.mul(0.6)) as unknown as FloatNode, ray.y.mul(34).add(3) as unknown as FloatNode)).mul(smoothstep(0.015, 0.09, rise));
  const skyTone = warmth.add(0.05).add(streak.mul(mix(0.14, 0.26, dawn)).mul(toSun.mul(0.5).add(0.5)));
  const starSeed = hash(floor(screenCoordinate.x).add(floor(screenCoordinate.y).mul(1009)));
  const twinkle = sin(time.mul(1.3).add(starSeed.mul(90000))).mul(0.5).add(0.5);
  const star = step(0.9975, starSeed).mul(step(skyTone, 0.26)).mul(step(0.18, twinkle)).mul(step(0.05, rise));
  const above = mix(paint('cielo', skyTone as unknown as FloatNode, 0.45), mix(Hex('#7A8AA3'), Hex('#F7F4EA'), step(0.9989, starSeed)), star);
  const reach = float(CLOUDS).sub(cameraPosition.y).div(min(ray.y, -0.004));
  const below = cloud(cameraPosition.xz.add(ray.xz.mul(reach)) as unknown as Vec2Node, reach as unknown as FloatNode);
  dome.colorNode = vec4(mix(below, above, step(0, ray.y)), 1);
  const heavens = new THREE.Mesh(keep(new THREE.SphereGeometry(96, 48, 24)), dome);
  heavens.renderOrder = -1;
  heavens.frustumCulled = false;
  environment.add(heavens);

  const seaMaterial = keep(new THREE.MeshBasicNodeMaterial());
  seaMaterial.colorNode = vec4(cloud(P.xz as unknown as Vec2Node, length(P.sub(cameraPosition)) as unknown as FloatNode), 1);
  const sea = new THREE.Mesh(keep(new THREE.PlaneGeometry(190, 80).rotateX(-Math.PI / 2)), seaMaterial);
  sea.position.set(0, CLOUDS, -30);
  environment.add(sea);

  // ---------------------------------------------------------------- quarzo
  const crystal = keep(new THREE.MeshBasicNodeMaterial());
  const lowSun = max(dot(N, vec3(0.62, 0.4, -0.2)), 0);
  const hazeFar = smoothstep(28, 100, length(P.sub(cameraPosition)));
  const crystalTone = lowSun.mul(mix(0.6, 0.8, dawn)).add(moon.mul(0.24)).add(0.1).add(ring(P.xz as unknown as Vec2Node, 4).mul(0.5));
  crystal.colorNode = vec4(paint('viola', mix(crystalTone, mix(0.42, 0.62, dawn), hazeFar.mul(0.55)) as unknown as FloatNode, 0.35), 1);
  environment.add(new THREE.Mesh(keep(quartz()), crystal));

  // ---------------------------------------------------------------- il ponte lontano
  const { heap, matrix } = farBridge();
  const farWarm = sum(FAR_LAMPS.map((at, i) => glowFrom(v3(at.x, at.y, at.z), farLamp(i), N as unknown as Vec3Node, 0.5, 0.35)));
  /** Conci sfalsati: a questa distanza le righe della texture vera sparirebbero. */
  const course = floor(positionLocal.y.div(1.15));
  const along = mix(positionLocal.x, positionLocal.z, step(0.5, abs(N.x))).div(2.1).add(course.mul(0.5));
  const joint = max(step(fract(positionLocal.y.div(1.15)), 0.14), step(fract(along), 0.09));
  const block = hash(floor(along).add(course.mul(57)).add(900)).sub(0.5);
  const farStone = block.sub(joint).mul(0.13).mul(isRow('pietra'));
  const farTone = moon.mul(0.42).add(sky.mul(0.1)).add(0.1).add(farStone).add(farWarm.mul(0.75)).add(dawn.mul(0.05));
  const farFlame = sum(X_LAMPS.map((x, i) => step(abs(positionLocal.x.sub(x)), 0.5).mul(farLamp(i)) as unknown as FloatNode));
  const isFlame = isRow('brace');
  const farColor = paintRow(rowAt, mix(farTone, farFlame.mul(0.6), isFlame) as unknown as FloatNode);
  const farMaterial = keep(new THREE.MeshBasicNodeMaterial());
  farMaterial.colorNode = vec4(mix(farColor, mix(Hex('#2E1F0A'), hot(farColor), step(0.08, farFlame)), isFlame), 1);
  const farMesh = new THREE.Mesh(keep(heap.merge()), farMaterial);
  farMesh.applyMatrix4(matrix);
  environment.add(farMesh);

  // ---------------------------------------------------------------- la testata del ponte
  // Smontando, la pedana scende: la testata scende con lei, così resta appoggiata.
  const landingGroup = new THREE.Group();
  environment.add(landingGroup);
  const DECK_DEPTH = FRONT - REAR + 0.4;
  const boards = keep(new THREE.MeshBasicNodeMaterial());
  // Sotto la pedana dell'oggetto le assi restano in ombra.
  const under = smoothstep(0.5, 0, length(max(abs(P.xz.sub(vec2(0.12, -0.1))).sub(vec2(1.72, 0.62)), 0)));
  const grain = shadeOf(texture(maps.planks, P.xz.div(4)) as unknown as Vec4Node, 0.53);
  const boardLight = warm(v3(0, 1, 0), 0.12).mul(1.25).add(0.3).add(dawn.mul(0.1)).add(ring(P.xz as unknown as Vec2Node, 0.8).mul(0.35));
  boards.colorNode = vec4(paint('assi', grain.mul(0.62).mul(boardLight.min(1.5)).mul(under.mul(0.62).oneMinus()).add(0.02) as unknown as FloatNode), 1);
  const floorMesh = new THREE.Mesh(keep(new THREE.PlaneGeometry(64, DECK_DEPTH).rotateX(-Math.PI / 2)), boards);
  floorMesh.position.set(0, FLOOR, FRONT - DECK_DEPTH / 2);
  landingGroup.add(floorMesh);

  const isStone = isRow('pietra');
  const base = near.mul(mix(0.5, 0.7, isStone)).add(moon.mul(mix(0.62, 0.36, isStone))).add(sky.mul(0.08)).add(mix(0.1, 0.12, isStone));
  const spot = vec2(positionLocal.x, positionLocal.y.add(positionLocal.z));
  const timber = shadeOf(texture(maps.planks, spot.div(vec2(4, 2.6))) as unknown as Vec4Node, 0.53);
  const ashlar = shadeOf(texture(maps.stone, spot.div(1.7)) as unknown as Vec4Node, 0.786);
  const frame = keep(new THREE.MeshBasicNodeMaterial());
  frame.colorNode = vec4(paintRow(rowAt, base.mul(mix(timber.mul(0.8), ashlar.mul(1.05), isStone).add(0.3)) as unknown as FloatNode), 1);
  // Solo i pilastrini hanno il contorno, come gli sprite del gioco.
  frame.mrtNode = mrt({ partId: vec4(vec3(0.31, 0.77, 0.13).mul(isStone), 1) });
  landingGroup.add(new THREE.Mesh(keep(landing().merge()), frame));

  const railing = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  const rail = texture(maps.parapet, uv().mul(vec2(16, 1))) as unknown as Vec4Node;
  railing.maskNode = rail.a.greaterThan(0.5) as unknown as typeof railing.maskNode;
  railing.colorNode = vec4(paint('pietra', shadeOf(rail, 0.786).mul(warm(v3(0, 0.5, 0.86), 0.42).mul(0.95).add(0.42).add(dawn.mul(0.08))) as unknown as FloatNode), 1);
  const railMesh = new THREE.Mesh(keep(new THREE.PlaneGeometry(64, 1.25)), railing);
  railMesh.position.set(0, FLOOR + 0.625, REAR);
  landingGroup.add(railMesh);

  const post = keep(new THREE.MeshBasicNodeMaterial());
  const drawn = texture(maps.lamp, uv()) as unknown as Vec4Node;
  const pane = (texture(maps.lampGlass, uv()) as unknown as Vec4Node).a.mul(step(0.1, (texture(maps.lampGlass, uv()) as unknown as Vec4Node).r));
  post.maskNode = drawn.a.greaterThan(0.5) as unknown as typeof post.maskNode;
  post.colorNode = vec4(mix(drawn.rgb, hot(paint('brace', lampLight.mul(0.42).min(0.56).add(shadeOf(drawn, 0.86).mul(0.2)) as unknown as FloatNode)), step(0.5, pane)), 1);
  const postGeometry = keep(new THREE.PlaneGeometry(0.625, 3));
  for (const [x, , z] of NEAR_LAMPS) {
    const lamp = new THREE.Mesh(postGeometry, post);
    lamp.position.set(x, FLOOR + 1.5, z);
    landingGroup.add(lamp);
  }

  // ---------------------------------------------------------------- materia dell'oggetto
  const slots = slotInputs(PALETTE);
  const is = (names: readonly (keyof WorldPalette)[]): FloatNode => slotValue(Object.fromEntries(names.map((name) => [name, 1])), 0);
  const metal = is(['secondary', 'board', 'steel']);
  const wood = is(['tint1']);
  const view = normalize(cameraPosition.sub(P));
  const half = normalize(MOON.add(view));
  const shine = pow(max(dot(N, half), 0), 26).mul(0.62);
  const mirrored = reflect(view.negate(), N);
  /** Il filo dell'orizzonte che si specchia nell'ottone. */
  const horizon = exp(abs(mirrored.y.sub(0.04)).mul(-9)).mul(smoothstep(0.1, -0.7, mirrored.z)).mul(mix(0.26, 0.5, dawn));
  const edge = pow(max(dot(N, view), 0).oneMinus(), 3).mul(max(dot(N, normalize(vec3(sun.x, 0.25, sun.z))), 0).add(0.12));
  const upright = step(0.95, abs(positionLocal.x)).mul(step(-1.55, positionLocal.y));
  const woodUv = mix(vec2(positionLocal.x, positionLocal.y.add(positionLocal.z)), vec2(positionLocal.y, positionLocal.x.add(positionLocal.z)), upright).add(slots.seed.mul(0.37));
  const fibre = shadeOf(texture(maps.planks, woodUv.div(2.8)) as unknown as Vec4Node, 0.53);
  const matte = moon.mul(0.42).add(sky.mul(0.13)).add(0.12).add(near.mul(0.52)).add(edge.mul(0.5));
  const polished = moon.mul(0.34).add(sky.mul(0.08)).add(0.14).add(shine).add(horizon).add(near.mul(0.42)).add(edge.mul(0.45));
  const light = mix(matte.mul(mix(1, fibre.mul(0.75).add(0.42), wood)), polished, metal).add(slots.hover.mul(0.14));

  // La campana grande è verde di rame finché tace; quando ritrova la voce l'ottone risale dal labbro.
  const isMute = userData('patina', 'float') as unknown as FloatNode;
  const climb = positionLocal.y.add(2.32).div(2.2);
  const spots = noise(floor(positionLocal.x.mul(22)).mul(0.21) as unknown as FloatNode, floor(positionLocal.y.mul(22)).mul(0.21) as unknown as FloatNode).mul(0.3);
  const patina = isMute.mul(step(voice.mul(1.5).sub(0.2), climb.add(spots))).mul(is(['secondary', 'board', 'tint2']));
  const rowOf = slotValue(
    {
      body: row('travi'),
      secondary: row('ottone'),
      board: row('ottoneScuro'),
      steel: row('acciaio'),
      gunmetal: row('ferro'),
      tint1: row('assi'),
      tint2: row('cobalto'),
      tint3: row('cobalto'),
      cream: row('brace'),
    },
    row('pietra'),
  );
  const glass = is(['cream']);
  const lantern = glass.mul(step(0.05, slots.glow));
  const ringing = is(['board']).mul(slots.glow);
  const tone = mix(light.mul(patina.mul(0.12).oneMinus()), slots.glow.mul(0.62), lantern).add(ringing.mul(0.9));
  const solid = keep(new THREE.MeshBasicNodeMaterial());
  const color = paintRow(mix(rowOf, float(row('verderame')), patina) as unknown as FloatNode, tone as unknown as FloatNode);
  const isHot = max(lantern.mul(step(0.3, slots.glow)), step(0.42, ringing));
  solid.colorNode = vec4(color.mul(mix(1, HOT, isHot)), 1);
  solid.mrtNode = mrt({ partId: slots.partId });
  rig.root.traverse((object) => {
    if (object instanceof THREE.Mesh) object.userData.patina = object.name === 'grande:solid' ? 1 : 0;
  });

  // ---------------------------------------------------------------- polvere di quarzo e schegge
  const MOTES = 96;
  const SHARDS = 44;
  const seedOf = (n: number): FloatNode => hash(float(instanceIndex).mul(5.31).add(n * 77.3)) as unknown as FloatNode;
  const isShard = step(MOTES - 0.5, float(instanceIndex));
  const height = fract(seedOf(1).add(time.mul(seedOf(2).mul(0.02).add(0.012))));
  const mote = vec3(seedOf(3).sub(0.5).mul(24), height.mul(9).sub(4.6), seedOf(4).mul(-17).add(1.2));
  const swayX = sin(time.mul(0.35).add(seedOf(5).mul(6.28))).mul(0.35);
  const turn = seedOf(6).mul(6.283);
  const speed = seedOf(7).mul(2.6).add(1.2);
  const flight = vec3(sin(turn).mul(speed), seedOf(8).mul(3).add(0.6), sin(turn.add(1.571)).mul(speed).mul(0.7));
  const shardAt = burstAt.add(flight.mul(burst)).add(vec3(0, burst.mul(burst).mul(-2.1), 0));
  const dust = keep(new THREE.SpriteNodeMaterial());
  dust.positionNode = mix(mote.add(vec3(swayX, 0, 0)), shardAt, isShard) as unknown as Vec3Node;
  const moteSize = step(seedOf(9), dawn.mul(0.55).add(0.3)).mul(seedOf(10).mul(0.025).add(0.034));
  const shardSize = max(float(1.7).sub(burst), 0).div(1.7).mul(seedOf(10).mul(0.13).add(0.09)).mul(step(burst, 1.7));
  dust.scaleNode = mix(moteSize, shardSize, isShard);
  const rhombus = abs(uv().x.sub(0.5)).mul(1.5).add(abs(uv().y.sub(0.5)));
  dust.maskNode = max(step(rhombus, 0.5), isShard.oneMinus()).greaterThan(0.5) as unknown as typeof dust.maskNode;
  const pick = seedOf(11);
  dust.colorNode = vec4(mix(mix(Hex('#3DBFB0'), Hex('#DCB94E'), step(pick, dawn.mul(0.75))), mix(Hex('#F3E08E'), Hex('#8AE8D8'), step(0.62, pick)), isShard), 1);
  const motes = new THREE.Sprite(dust);
  motes.count = MOTES + SHARDS;
  motes.frustumCulled = false;
  environment.add(motes);

  // ---------------------------------------------------------------- pixel
  /** Lato di un pixel piccolo, in pixel veri; e quanti ce ne stanno nello schermo. */
  let side = 0;
  const cells = uniform(new THREE.Vector2(480, LINES));
  /** Entrando i pixel sono quattro volte più grossi, poi si affinano. */
  const coarse = uniform(1);
  const buffer = new THREE.Vector2();
  let shrink: (scale: number) => void = () => {};
  const fitPixels = (): void => {
    renderer.getDrawingBufferSize(buffer);
    const next = Math.max(2, Math.round(Math.min(buffer.y / LINES, buffer.x / 200)));
    cells.value.set(buffer.x / next, buffer.y / next);
    if (next === side) return;
    side = next;
    shrink(1 / next + 1e-7);
  };

  const view3: WorldView = { elevation: 0.1, distance: 1.28, yaw: 0, pitch: 0, isGrounded: true };
  let sequence = 0;
  let strikes = 0;
  let level = -1;

  return {
    environment,
    background: new THREE.Color(RAMPS.cielo[0]),
    solid,
    view: view3,
    compose({ source, uv: at, color: colorAt, partId, depth }) {
      // Il motore non ha un'impostazione per la risoluzione della scena: si passa dal nodo che la disegna.
      const { passNode } = source as unknown as { passNode: { setResolutionScale(scale: number): void; options: { samples?: number } } };
      passNode.options.samples = 0;
      shrink = (scale) => passNode.setResolutionScale(scale);
      side = 0;
      fitPixels();

      const grid = floor(cells);
      const cell = floor(floor(at.mul(cells)).div(coarse)).mul(coarse).add(floor(coarse.mul(0.5))).add(0.5);
      const here = min(cell, grid.sub(0.5)).div(grid) as unknown as Vec2Node;
      const raw = colorAt(here).rgb;
      const isSource = step(1.02, max(raw.r, max(raw.g, raw.b)));
      const flat = raw.mul(mix(1, 1 / HOT, isSource));

      // Contorno di un pixel attorno agli sprite, come nel gioco: sta sul pixel che resta dietro.
      const mine = partId(here);
      const myDepth = depth(here);
      const order = (id: Vec3Node): FloatNode => dot(id, vec3(1, 2.3, 5.1)) as unknown as FloatNode;
      const lines = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dy]) => {
        const next = here.add(vec2(dx, dy).mul(coarse).div(grid)) as unknown as Vec2Node;
        const other = partId(next);
        const isOther = step(0.02, dot(abs(other.sub(mine)), vec3(1))).mul(step(0.02, dot(other, vec3(1))));
        const gap = myDepth.sub(depth(next));
        const isBehind = step(0.06, gap);
        const isLevel = step(abs(gap), 0.06).mul(step(order(mine), order(other)));
        return isOther.mul(max(isBehind, isLevel)) as unknown as FloatNode;
      });
      const line = max(max(lines[0]!, lines[1]!), max(lines[2]!, lines[3]!)).mul(isSource.oneMinus());
      const drawnPixel = mix(flat, Hex(INK), line);

      // L'alone è l'unica cosa liscia: nel gioco sta solo sulle fonti calde.
      const halo = keep(bloom(vec4(flat.mul(isSource).mul(1.4), 1) as unknown as THREE.Node<'vec4'>, 0.85, 0.62, 0.02));
      halo.setResolutionScale(0.5);
      return drawnPixel.add((halo as unknown as Vec4Node).rgb.mul(vec3(1, 0.74, 0.42))) as unknown as Vec3Node;
    },
    wipeSeconds: 0.75,
    wipe(at, progress) {
      // Dissolvenza a retino ordinato: i blocchi scendono al corallo, poi alla notte, poi si aprono sul mondo.
      const block = floor(at.mul(cells).div(5));
      const centre = block.add(0.5).mul(5).div(cells).sub(vec2(0.62, 0.45));
      const order = bayer(block as unknown as Vec2Node).mul(0.4).add(length(centre.mul(vec2(1.2, 0.9))).clamp(0, 1).mul(0.58)).add(0.01);
      const front = progress.mul(1.34);
      const mask = step(order.add(0.33), front);
      const covered = step(order, front).mul(mask.oneMinus());
      const tint = mix(Hex(RAMPS.cielo[0]), Hex('#E8606A'), step(front, order.add(0.1)));
      return { mask: mask as unknown as FloatNode, front: vec4(tint.mul(covered), covered) as unknown as Vec4Node };
    },
    onEnter() {
      // Il mondo resta in memoria fra una visita e l'altra: se intanto la campana è tornata muta, si riparte dalla notte.
      if (!state.isLit) {
        sequence = 0;
        dawn.value = 0;
        farLevels.fill(0);
      }
      strikes = state.strikes;
      burst.value = 9;
      waveLight.value = 0;
      flash.value = 0;
      level = -1;
    },
    onLeave() {
      signal('--voce', 0);
      signal('--luce', 0);
    },
    onImpact(origin) {
      if (reducedMotion) return;
      burstAt.value.copy(origin);
      burst.value = 0;
    },
    update({ dt, time: now, enter, explode }) {
      fitPixels();
      coarse.value = enter > 0.86 || reducedMotion ? 1 : enter > 0.6 ? 2 : 4;
      if (!reducedMotion) time.value = now;
      const isTall = camera.aspect < 1;
      view3.elevation = isTall ? 0.21 : 0.1;
      landingGroup.position.y = -0.4 * explode;
      heavens.position.copy(camera.position);
      sun.value.set(-camera.position.x, 0, -camera.position.z).normalize();

      if (state.strikes !== strikes) {
        strikes = state.strikes;
        wave.value = 0;
        waveLight.value = reducedMotion ? 0 : 1;
        flash.value = reducedMotion ? 0 : 0.9;
      }
      wave.value += dt * (7 + wave.value * 0.75);
      waveLight.value = Math.max(0, waveLight.value - dt / 3.4);
      flash.value = Math.max(0, flash.value - dt / 1.6);
      burst.value += dt;

      // Le lanterne si accendono una dopo l'altra, da ovest a est; se la campana torna muta si spengono insieme.
      sequence = state.isLit ? sequence + dt : 0;
      for (let i = 0; i < FAR_LAMPS.length; i++) {
        const target = state.isLit && (reducedMotion || sequence > 0.35 + i * 0.2) ? 1 : 0;
        const current = farLevels[i]!;
        farLevels[i] = reducedMotion ? target : current + (target - current) * Math.min(1, dt * 7);
      }
      const ease = reducedMotion ? 1 : Math.min(1, dt * 0.9);
      const morning = state.isLit ? 1 : 0;
      dawn.value += (morning - dawn.value) * ease;
      if (Math.abs(morning - dawn.value) < 0.004) dawn.value = morning;
      voice.value = state.voice;
      lampLight.value = 0.95 + dawn.value * 0.4;
      lanternLight.value = state.lantern;
      const lanternObject = rig.root.getObjectByName('fiamma');
      if (lanternObject) lanternObject.localToWorld(lanternAt.value.set(0, 0.35, 0));

      const next = state.voice + dawn.value;
      if (Math.abs(next - level) > 0.004) {
        level = next;
        signal('--voce', state.voice);
        signal('--luce', dawn.value);
      }
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      for (const map of Object.values(maps)) (map as THREE.Texture).dispose();
    },
  };
}
