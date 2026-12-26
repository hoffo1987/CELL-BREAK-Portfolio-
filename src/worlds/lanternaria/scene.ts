import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import {
  acesFilmicToneMapping, attribute, exp, float, fog, length, max, mix, mx_noise_float, normalViewGeometry, positionLocal, positionView, positionWorld, sin,
  smoothstep, step, transformNormalToView, uniform, userData, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { loadModel, type Model } from '../../engine/models';
import { slotInputs, slotValue, squareUv, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { buildWater } from './acqua';
import { buildAir, buildVillageAir } from './aria';
import { buildDark } from './buio';
import { buildOwl } from './civetta';
import { buildCompany, HEMS, PARTY } from './compagnia';
import { buildFrontier } from './confine';
import { CALL, MOODS, PLANS } from './copione';
import { buildCrypt } from './cripta';
import { buildFlames } from './fiamme';
import { buildForest, unpackColor, Vec } from './forest';
import { intesa } from './intesa';
import { Lens } from './lens';
import { buildLights } from './luci';
import { buildHand, type Target } from './mano';
import { advance, metalOf, paintedMaterial, smooth } from './materia';
import { buildShades, SHADOW_LAYER } from './ombre';
import { Crew } from './stations';
import { CRYPT, FIRE, outOf, POLE } from './pianta';
import { buildGlade } from './radura';
import { buildSecrets } from './segreti';
import { surfaceOf } from './superfici';
import { buildTable } from './tavolo';
import { buildTouches } from './tocchi';
import { buildTray } from './vassoio';
import { buildVillage, CANDLES } from './villaggio';

/**
 * LANTERNARIA, la notte del gioco: una luna fredda, il bosco nella nebbia e una sola luce calda.
 * Colori, vignettatura e soglia del bagliore sono quelli dell'app; il tremolio è quello delle sue torce.
 */

const PALETTE: WorldPalette = {
  body: '#3B2A1E',
  chalk: '#F4F0E6',
  accent: '#52755A',
  secondary: '#C49A57',
  steel: '#C3CAD4',
  gunmetal: '#4A4F58',
  rubber: '#211C15',
  copper: '#B8863F',
  tint1: '#8E8C88',
  tint2: '#3D6D59',
  tint3: '#8B6B4A',
  glow: '#FFCC78',
  signal: '#D9484A',
  glass: '#2A2F45',
  cream: '#ECE3CC',
  board: '#5A3D27',
};

const FOG = '#16223A';
const HAZE = '#2A3B57';
/** Il borgo compare alla luce della brace, e dopo questi secondi la lanterna si accende da sola. */
const WELCOME = 1.1;

/** Chi porta una miniatura la tiene alla luce: nel bosco, se no, sarebbe una sagoma nera. */
const HAND_LIGHT = new THREE.Color('#FFD9A8');

/** A tavolo smontato, il pezzo che la scheda nomina: quanto si alza, quanta luce prende rispetto a quello sotto al puntatore, quanto si apre l'obiettivo. */
const RISE = 0.2;
const BEAM = { pointed: 0.08, named: 0.34 } as const;
const WIDE = 0.05;

/** Le parole della scheda che indicano una miniatura, nell'ordine di `PARTY`. */
const CREDITS = ['io', 'claude', 'codex'];
/** Dove va il lume di casa quando la scheda nomina un mobile. Coordinate mondo. */
const ROOM_SPOTS: Readonly<Record<string, readonly [x: number, y: number, z: number]>> = {
  letto: [-0.68, -0.84, -0.6],
  tavolo: [CANDLES[0]![0], -0.86, CANDLES[0]![2]],
  focolare: [-0.96, -0.86, -0.58],
};

export async function loadScene(): Promise<WorldFactory> {
  const model = await loadModel('lanternaria/borgo.glb');
  return (context) => createWorld(context, model);
}

function createWorld(context: WorldContext, model: Model): World {
  const { rig, camera, reducedMotion, signal, emit } = context;
  const time = uniform(0);
  /** 0 = brace, 1 = lanterna accesa. */
  const lit = uniform(0);
  const lampAt = uniform(new THREE.Vector3(0, 0.6, 0));

  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  const forest = keep(buildForest(model, time as unknown as FloatNode, lit as unknown as FloatNode));
  const lights = keep(buildLights(MOODS));
  const shades = keep(buildShades(model, rig.root));
  const air = keep(buildAir(time as unknown as FloatNode, lit as unknown as FloatNode, lampAt as unknown as Vec3Node, reducedMotion));
  const table = keep(buildTable());
  const crypt = keep(buildCrypt(time as unknown as FloatNode));
  /** Falò: 0 = brace, 1 = la compagnia ci si siede attorno. */
  const blaze = uniform(0);
  const smoke = uniform(0.3);
  const props = keep(paintedMaterial());
  const village = new THREE.Mesh(keep(buildVillage()), props);
  village.castShadow = village.receiveShadow = true;
  village.layers.enable(SHADOW_LAYER);
  const nodes = { time: time as unknown as FloatNode, lit: lit as unknown as FloatNode, lampAt: lampAt as unknown as Vec3Node, blaze: blaze as unknown as FloatNode };
  const water = keep(buildWater(nodes.time, nodes.lit, nodes.lampAt, nodes.blaze));
  const breath = keep(buildVillageAir(nodes.time, nodes.lit, nodes.lampAt, nodes.blaze, smoke as unknown as FloatNode, reducedMotion));
  const campfire = keep(buildFlames([{ at: [FIRE.x, 0.03, FIRE.z], size: 0.13 }], nodes.time, float(1) as unknown as FloatNode, nodes.blaze));
  const braziers = keep(buildFlames(
    [
      ...[-1, 1].map((side) => outOf(CRYPT, side * 0.225, 0.15)).map(([x, z]) => ({ at: [x, 0.085, z] as const, size: 0.055 })),
      ...CANDLES.map((at) => ({ at, size: 0.02 })),
    ],
    nodes.time,
    float(1) as unknown as FloatNode,
  ));
  const company = keep(buildCompany(rig.root, props));
  const secrets = keep(buildSecrets(nodes.time));
  const glade = keep(buildGlade(nodes.time));
  const dark = keep(buildDark(nodes.time, nodes.lit, nodes.lampAt));
  const owl = keep(buildOwl(props, () => emit({ type: 'sfx', id: 'wood_block', rate: 0.8, gain: 0.5 })));
  const frontier = keep(buildFrontier(model, nodes.time, () => emit({ type: 'sfx', id: 'wood_block', rate: 0.5 + Math.random() * 0.12, gain: 0.34 })));
  const onGround = new THREE.Group().add(village, water.group, breath.group, campfire.sprite, braziers.sprite, company.group, secrets.group, glade.group, dark.group);
  /** Ciò che è attaccato al tavolo lo segue quando lo si gira o si smonta: il mobile va col disco, il resto col borgo. */
  const tray = keep(buildTray(model));
  const onDisc = new THREE.Group().add(table.group, crypt.group, tray.group, dark.inlay, owl.group);
  onDisc.matrixAutoUpdate = onGround.matrixAutoUpdate = false;
  environment.add(forest.group, lights.group, shades.group, air.group, frontier.group, onDisc, onGround);
  const crew = new Crew(PLANS);
  const lens = keep(new Lens());
  /** Quanto si accendono finestre e focolari anche a lanterna spenta. */
  const evening = uniform(0);
  const exposure = uniform(1.22);
  /** Quanto è fitta la nebbia lontana: oltre il tavolo nasconde dove i pezzi finiscono. */
  const thick = uniform(0.062);

  // ---------------------------------------------------------------- materia
  const slots = slotInputs(PALETTE);
  const cel = attribute<'vec4'>('aCel', 'vec4');
  const unpacked = unpackColor(max(cel.w.sub(1), 0) as unknown as FloatNode);
  const { metal, steel } = metalOf(unpacked);
  // WebGPU porta dal vertice al pixel al massimo sedici valori, e un vec4 conta come uno: qui si viaggia insieme.
  const skin = varying(vec4(unpacked, step(0.5, cel.w))) as unknown as Vec4Node;
  const trait = varying(vec3(metal, steel, cel.z)) as unknown as Vec3Node;
  const paint = skin.xyz as unknown as Vec3Node;
  /** 1 = pezzo del borgo con il colore dipinto dal generatore. */
  const painted = skin.w as unknown as FloatNode;
  /** Le armature delle miniature sono di metallo, il resto è smalto satinato. */
  const isFigure = userData('figure', 'float') as unknown as FloatNode;
  const armour = trait.x.mul(isFigure) as unknown as FloatNode;
  const plate = trait.y.mul(isFigure);
  const isPane = slotValue({ glow: 1 }, 0);
  const isBrass = slotValue({ secondary: 1 }, 0);
  const solid = keep(new THREE.MeshStandardNodeMaterial());
  const grain = sin(positionWorld.y.mul(70).add(sin(positionWorld.x.mul(4)).mul(2.4)).add(sin(positionWorld.z.mul(5)).mul(1.7))).mul(0.1).add(1);
  const worked = slots.color.mul(mix(1, grain, slotValue({ body: 1, tint3: 1 }, 0)));
  /** Quanto è acceso ogni punto: finestre e focolari rispondono anche all'ora e alla mano, non solo alla lanterna. */
  const pane = trait.z.mul(isPane);
  const lamp = userData('lamp', 'float') as unknown as FloatNode;
  const glowing = mix(max(slots.glow, pane.mul(evening)), pane.mul(lamp.max(0)), step(-0.5, lamp).mul(isPane)) as unknown as FloatNode;
  // Sotto l'orlo di una veste non arriva luce, ma quelle senza ombre ci passerebbero.
  const hem = userData('hem', 'float') as unknown as FloatNode;
  const shelter = smoothstep(hem.sub(0.003), hem, positionLocal.y).mul(0.75).add(0.25);
  // A luce spenta i vetri delle case sono blu notte, e la fiamma non è ottone.
  const base = mix(mix(worked, Vec('#141C2E'), isPane), paint.mul(plate.mul(0.4).add(1)).mul(shelter), painted);
  solid.colorNode = vec4(base.mul(glowing.mul(0.85).oneMinus()), 1);
  const roughness = slotValue({ steel: 0.3, secondary: 0.34, gunmetal: 0.55, copper: 0.3, body: 0.5, cream: 0.38, rubber: 0.8, glow: 0.2, tint3: 0.95 }, 0.7);
  solid.roughnessNode = mix(roughness, float(0.9).sub(isFigure.mul(0.24)).sub(armour.mul(0.28)), painted) as unknown as FloatNode;
  // I fili d'erba prendono la luce come il prato su cui stanno: con le loro facce, quasi tutte di taglio, sarebbero neri.
  const lawn = userData('lawn', 'float') as unknown as FloatNode;
  solid.normalNode = mix(normalViewGeometry, transformNormalToView(vec3(0, 1, 0)), lawn).normalize() as unknown as Vec3Node;
  solid.metalnessNode = mix(slotValue({ steel: 0.95, secondary: 0.92, gunmetal: 0.7, copper: 0.92 }, 0), armour, painted) as unknown as FloatNode;
  const fire = mix(slots.color, Vec('#FF9A36'), isBrass);
  // Una casa si apre dal colmo in giù: tetto e pareti alte si consumano come carta sulla brace.
  const gone = userData('gone', 'float') as unknown as FloatNode;
  const from = positionLocal.y.sub(0.09).div(0.42).add(mx_noise_float(positionLocal.mul(19)).mul(0.13));
  const line = float(1.18).sub(gone.mul(1.45));
  solid.maskNode = gone.lessThan(0.001).or(from.lessThan(line)) as unknown as THREE.Node<'bool'>;
  const singe = smoothstep(0.09, 0, line.sub(from)).mul(step(0.001, gone)).mul(smoothstep(1, 0.9, gone));
  /** Quanto splende ciò che è acceso: un velo sotto al puntatore, di più quando è la scheda a nominarlo. */
  const beam = uniform(BEAM.pointed);
  const pointed = mix(slots.color, paint, painted).mul(slots.hover).mul(beam);
  solid.emissiveNode = fire.mul(glowing).mul(mix(3.2, 2.6, isPane)).add(pointed).add(Vec('#FF8A32').mul(singe).mul(2.4)) as unknown as Vec3Node;

  const meshes = meshesOf(rig.root);
  /** Tetto, pareti alte e finestre di ogni casa. */
  const lids: THREE.Mesh[][] = [[], [], [], []];
  for (const mesh of meshes) {
    mesh.userData.gone = 0;
    mesh.userData.lamp = -1;
    mesh.userData.lawn = Number(isInside(mesh, 'erba'));
    const hero = PARTY.find((id) => isInside(mesh, `${id}-vera`));
    mesh.userData.figure = hero ? 1 : 0;
    mesh.userData.hem = hero ? HEMS[hero] : 0;
    lids.forEach((list, i) => {
      if (isInside(mesh, `tetto${i}`)) list.push(mesh);
    });
    // La gabbia sta attorno alla fiamma: se facesse ombra, il fondo della lanterna spegnerebbe il borgo.
    mesh.castShadow = !['appesa', 'braccio', 'erba', 'segnalino', 'meta'].some((name) => isInside(mesh, name));
    mesh.receiveShadow = true;
    // Fanno ombra di persona solo le cose che si muovono: il resto ha una sagoma in `ombre.ts`.
    if (['guerriera', 'mago', 'chierica', 'ladro', 'dado', 'gancio'].some((name) => isInside(mesh, name))) mesh.layers.enable(SHADOW_LAYER);
  }
  const flame = rig.root.getObjectByName('fiamma')!;
  const flameMesh = rig.root.getObjectByName('fiamma:solid');
  const cage = rig.root.getObjectByName('appesa')!;
  const die = rig.root.getObjectByName('dado')!;
  const marker = rig.root.getObjectByName('segnalino')!;
  const boom = rig.root.getObjectByName('braccio')!;
  const disc = rig.root.getObjectByName('disco')!;
  const ground = rig.root.getObjectByName('borgo')!;

  const reflections = keep(new THREE.CanvasTexture(paintNight()));
  reflections.mapping = THREE.EquirectangularReflectionMapping;
  reflections.colorSpace = THREE.SRGBColorSpace;

  // ---------------------------------------------------------------- nebbia: cresce con la distanza e ristagna in basso
  const depth = positionView.z.negate();
  const far = exp(depth.sub(8).max(0).mul(thick.negate())).oneMinus();
  const swell = sin(positionWorld.x.mul(0.55).add(time.mul(0.09))).mul(sin(positionWorld.z.mul(0.42).sub(time.mul(0.06))));
  const pool = swell.mul(0.6).add(positionWorld.y);
  const low = smoothstep(-2.6, -6, pool).mul(0.72);
  const fogTone = mix(Vec(FOG), Vec(HAZE), smoothstep(14, 46, depth));

  const point = new THREE.Vector3();
  const down = new THREE.Vector3();
  /** Quanto è aperta ogni casa. */
  const opened = [0, 0, 0, 0];
  let level = 0;
  let shown = -1;
  let rolled = -1;
  let aside = -1;
  let close = -1;
  /** Secondi da quando si è entrati, -1 = la lanterna ha già avuto la sua accensione. */
  let arrival = -1;

  const isOpen = (house: number): boolean => opened[house]! > 0.5;

  // ---------------------------------------------------------------- mani
  /** Cosa si può toccare dipende da dove si è: a riposo il tavolo, col cassetto aperto le miniature grezze. */
  const view = { isTable: false, isLow: false, isTray: false };
  const touches = keep(buildTouches(lids, props, context, () => level > 0.5));
  const fireAt = new THREE.Vector3();
  let poke = 0;
  const targets: Target[] = [
    ...company.figures.map((figure): Target => ({
      id: figure.id,
      get label() {
        return view.isLow ? 'Gira la miniatura' : 'Prendi la miniatura';
      },
      at: new THREE.Vector3(),
      radius: 0.085,
      isOn: () => view.isTable || view.isLow,
      tap() {
        // Se sta già girando finisce il giro: ripartire da capo sarebbe uno scatto.
        if (figure.whirl === 0) figure.whirl = 1;
        emit({ type: 'sfx', id: 'dial_click' });
      },
      get figure() {
        return view.isLow ? null : figure;
      },
    })),
    ...tray.figurines.map((figurine, i): Target => ({
      id: `grezza${i}`,
      get label() {
        return figurine.isFinished ? 'Gira la miniatura' : 'Dipingi la miniatura';
      },
      at: figurine.at,
      radius: 0.075,
      isOn: () => view.isTray,
      tap() {
        emit({ type: 'sfx', id: figurine.isFinished ? 'dial_click' : 'paper_slide', rate: 1.3 });
        figurine.touch();
      },
    })),
    {
      id: 'falo',
      label: 'Attizza il fuoco',
      at: fireAt,
      radius: 0.07,
      isOn: () => view.isTable || view.isLow,
      tap() {
        poke = 1;
        air.spark(fireAt);
        emit({ type: 'sfx', id: 'wire_spark', rate: 0.6, gain: 0.5 });
      },
    },
    {
      id: 'civetta',
      label: 'Chiama la civetta',
      at: owl.at,
      radius: 0.2,
      isOn: () => view.isTable && !owl.isFlying,
      tap() {
        owl.call();
        emit({ type: 'sfx', id: 'wind_gust', rate: 1.25, gain: 0.6 });
      },
    },
    ...touches.targets,
  ];
  const hold = keep(buildHand({ context, ground, die, meshes, company, targets }));
  onGround.add(hold.group, touches.group);
  /** 0 = la radura come la vede un giocatore, 1 = come la vede il master. */
  let mask = 0;
  /** Messa a fuoco spostata su chi la scheda nomina: distanza e quanto. */
  const pull = { depth: 0, amount: 0, wide: 0 };
  /** I pezzi dell'oggetto: `rise` è quanto si è alzato quello nominato, 0-1. */
  const pieces = rig.parts.map(({ id, object, anchor }) => ({ id, object, anchor, meshes: meshesOf(object), rise: 0, isLit: false }));
  /** Il lume di casa si sposta sul mobile nominato. */
  const lume = new THREE.Vector3().fromArray(ROOM_SPOTS.focolare!);
  const restWeight = (weight: (name: string) => number): number => {
    let rest = 1;
    for (const name in PLANS) rest -= weight(name);
    return Math.max(0, rest);
  };

  return {
    environment,
    // Lo stesso tono della nebbia lontana: dove finisce il suolo non si deve vedere una riga.
    background: Vec(HAZE) as unknown as THREE.Node,
    fog: fog(fogTone, max(far, low)),
    reflections: { map: reflections, intensity: 0.9 },
    solid,
    surface: surfaceOf,
    compose({ source, uv: at, texel, color, depth: distance }) {
      const glare = keep(bloom(source, 0.34, 0.6, 0.82)) as unknown as THREE.TextureNode;
      const q = squareUv(at);
      const shade = smoothstep(0.55, 1.25, length(q.mul(vec2(0.72, 1)))).mul(0.62);
      const image = mix(lens.picture({ color, depth: distance, uv: at, texel }).add(glare.rgb), Vec('#04070C'), shade);
      return acesFilmicToneMapping(image, exposure) as unknown as Vec3Node;
    },
    wipeSeconds: 0.75,
    wipe(at, progress) {
      // Si spegne tutto, resta una brace, e dalla brace si allarga il borgo.
      // La brace sta dove nella base c'è la fiamma, un po' sopra il centro.
      const r = length(squareUv(at).add(vec2(0, 0.16))).add(mx_noise_float(vec3(at.mul(9), progress.mul(3))).mul(0.03));
      const dark = smoothstep(0, 0.3, progress);
      const open = smoothstep(0.3, 1, progress);
      const radius = open.mul(open).mul(2.1).sub(0.05);
      const mask = smoothstep(radius.add(0.004), radius.sub(0.03), r);
      const ember = smoothstep(0.1, 0, r.sub(radius.max(0.012))).mul(step(radius, r)).mul(dark).mul(open.oneMinus());
      const alpha = dark.mul(mask.oneMinus());
      const glow = Vec('#FFA94D').mul(ember.mul(ember)).mul(alpha).mul(1.1);
      return { mask: max(mask, step(0.999, progress)).mul(step(0.0001, progress)) as unknown as FloatNode, front: vec4(glow, alpha) as unknown as Vec4Node };
    },
    view: { elevation: 0.45, distance: 1.06, yaw: -0.1, pitch: 0, isGrounded: true },
    shots: crew.shots,
    hand: hold.hand,
    onEnter() {
      hold.enter();
      arrival = 0;
    },
    onLeave() {
      arrival = -1;
      hold.leave();
      touches.reset();
      tray.reset();
      owl.reset();
      opened.fill(0);
      // Il raggio attraversa i tetti aperti anche nella base, dove invece sono chiusi.
      for (const mesh of lids.flat()) mesh.userData.gone = 0;
      poke = mask = pull.amount = pull.wide = 0;
      intesa.isMaster = false;
      signal('--luce', 0);
      signal('--tiro', 0);
      signal('--scosta', 0);
      signal('--vicino', 0);
      shown = rolled = aside = close = -1;
    },
    /** Il pezzo nominato si spegne: alla base la luce la decide solo il puntatore. */
    release() {
      hold.release();
      marker.scale.setScalar(1);
      for (const item of pieces) {
        if (item.isLit) for (const mesh of item.meshes) mesh.userData.hover = 0;
        item.rise = 0;
        item.isLit = false;
      }
    },
    onImpact: (origin) => air.spark(origin),
    update(frame) {
      const { dt, time: now, aside: { x: asideX, y: asideY }, shot, gaze, explode, cue } = frame;
      if (!reducedMotion) time.value = now;
      crew.layout(asideX, asideY, camera.aspect);
      crew.shoot(camera, shot, hold.lean, explode);
      // Chi è nominato viene a fuoco, come quando chi filma gira la ghiera.
      const named = shot('gruppo') > 0.5 && cue ? CREDITS.indexOf(cue) : -1;
      const ease = reducedMotion ? 1 : 1 - Math.exp(-dt * 5);
      // A tavolo smontato la scheda nomina i pezzi: quello si alza e prende luce, e va a fuoco anche lui.
      const piece = explode > 0.5 ? pieces.find(({ id }) => id === cue) : undefined;
      for (const item of pieces) {
        item.rise += ((item === piece ? 1 : 0) - item.rise) * ease;
        if (item.rise < 0.002) item.rise = 0;
        item.object.position.y += item.rise * RISE;
        if (item.rise > 0 || item.isLit) for (const mesh of item.meshes) mesh.userData.hover = item.rise;
        item.isLit = item.rise > 0;
      }
      if (pull.amount < 0.01) pull.depth = crew.lens.focus;
      if (named >= 0) point.copy(company.figures[named]!.at).setY(0.1).applyMatrix4(ground.matrixWorld);
      else if (piece) piece.object.localToWorld(point.copy(piece.anchor));
      const isNamed = named >= 0 || piece !== undefined;
      if (isNamed) pull.depth += (-point.applyMatrix4(camera.matrixWorldInverse).z - pull.depth) * ease;
      pull.amount += ((isNamed ? 1 : 0) - pull.amount) * ease;
      pull.wide += ((piece ? WIDE : 0) - pull.wide) * ease;
      beam.value += ((piece ? BEAM.named : BEAM.pointed) - beam.value) * ease;
      // Sotto al decimo di pixel l'obiettivo è già chiuso: la copia sfocata non serve più.
      lens.set(crew.lens.aperture + (pull.wide > 0.001 ? pull.wide : 0), crew.lens.focus + (pull.depth - crew.lens.focus) * pull.amount);
      // Da master si guarda a piombo: braccio e lanterna si tolgono di mezzo.
      const map = shot('master');
      if (map > 0) {
        const turn = boom.rotation.y + smooth(map) * 2.3;
        boom.rotation.y = turn;
        cage.position.set(Math.sin(turn) * POLE.reach, 0, (Math.cos(turn) - 1) * POLE.reach);
        cage.rotation.y = turn * 0.7;
      }
      const glow = Number(flameMesh?.userData.glow ?? 0);
      // Da brace (0,42) a fiamma piena (1): la stessa scala della geometria.
      level = Math.min(1, Math.max(0, (glow - 0.43) / 0.57));
      if (arrival >= 0) {
        arrival += dt;
        // Se chi è entrato l'ha già accesa, qui la si spegnerebbe.
        if (level > 0.02) arrival = -1;
        else if (reducedMotion || arrival > WELCOME) {
          arrival = -1;
          rig.onControl('accendi', 'down');
        }
      }
      lit.value = level;
      flame.getWorldPosition(point);
      point.y += 0.12;
      lampAt.value.copy(point);
      // Il tremolio di torce e bracieri del gioco, a due frequenze: lì le lanterne stanno ferme. Con meno movimento sta ferma anche questa.
      const flicker = reducedMotion ? 0.94 : 0.88 + Math.sin(now * 11.1 + point.x * 3) * 0.06 + Math.sin(now * 27 + point.z) * 0.04;
      down.set(0, -1, 0).transformDirection(cage.matrixWorld);
      lights.update(point, down, level, flicker, dt, shot);
      // Nella radura la luce arriva solo per il master; in casa va sul mobile di cui si parla.
      const lair = shot('segreto');
      mask += ((intesa.isMaster && lair > 0.5 ? 1 : 0) - mask) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 4.2));
      if (mask < 0.004) mask = 0;
      if (lair > 0.5) lights.guest.intensity *= mask;
      const inside = shot('casa');
      if (inside > 0.5) {
        const spot = ROOM_SPOTS[cue ?? ''] ?? ROOM_SPOTS.focolare!;
        lume.x += (spot[0] - lume.x) * ease;
        lume.y += (spot[1] - lume.y) * ease;
        lume.z += (spot[2] - lume.z) * ease;
        lights.guest.position.copy(lume);
      }
      if (hold.lume.power > 0.01 && lights.guest.intensity === 0) {
        lights.guest.position.copy(hold.lume.at).applyMatrix4(ground.matrixWorld);
        lights.guest.color.copy(HAND_LIGHT);
        lights.guest.intensity = hold.lume.power * 0.16;
      }
      evening.value = lights.now.panes;
      exposure.value = lights.now.exposure;
      air.update(dt, point, lights.now.halo);
      for (let i = 0; i < 4; i++) {
        opened[i] = advance(opened[i]!, hold.wantsOpen[i]! || (i === 3 && inside > CALL), reducedMotion ? 1 : dt / 0.55);
        for (const mesh of lids[i]!) mesh.userData.gone = opened[i];
      }
      shades.follow(isOpen);
      onDisc.matrix.copy(disc.matrixWorld);
      onGround.matrix.copy(ground.matrixWorld);
      onDisc.matrixWorldNeedsUpdate = onGround.matrixWorldNeedsUpdate = true;
      const camp = shot('fuoco');
      const drawer = shot('vassoio');
      const rest = restWeight(shot);
      poke = Math.max(0, poke - dt / 1.6);
      blaze.value = Math.min(1.25, 0.3 + camp * 0.7 + poke * poke * 0.8);
      smoke.value = 0.3 + shot('strada') * 0.45;
      const isWhole = explode < 0.02 && camp < 0.05 && inside < 0.05;
      view.isTable = isWhole && (rest > 0.55 || shot('dado') > 0.6 || map > 0.6);
      view.isLow = explode < 0.02 && (shot('gruppo') > 0.6 || shot('strada') > 0.6 || camp > 0.9);
      view.isTray = drawer > 0.6;
      hold.update(frame, shot('dado'));
      company.update(dt, shot, hold.wantsOpen[3]!, reducedMotion);
      for (let i = 0; i < company.figures.length; i++) {
        const { at } = company.figures[i]!;
        targets[i]!.at.copy(at).setY(at.y + 0.1).applyMatrix4(ground.matrixWorld);
      }
      fireAt.set(FIRE.x, 0.05, FIRE.z).applyMatrix4(ground.matrixWorld);
      touches.update(dt, ground, view.isTable);
      tray.update(dt, smooth(drawer / 0.85), reducedMotion);
      secrets.update(now, map, mask, reducedMotion);
      glade.update(lair);
      // Oltre il tavolo il bosco gigante affonda, in fretta perché le sue cime non buchino il mare, e al suo posto sale il mondo.
      const beyond = shot('confine');
      frontier.update(dt, beyond, intesa.order, cue === 'bordi', reducedMotion);
      forest.group.position.y = -3 * smooth(beyond / 0.4);
      thick.value = 0.062 + beyond * 0.03;
      owl.update(dt, now, gaze, reducedMotion);
      // Da vicino l'anello sopra chi è di turno sarebbe un faro.
      marker.scale.setScalar(Math.max(0.001, 1 - smooth((1 - rest) * 2)));
      const below = shot('cripta');
      table.open(smooth(below / 0.7));
      crypt.update(dt, now, below, reducedMotion);
      if (Math.abs(level - shown) > 0.01 || (level === 0 && shown !== 0)) {
        shown = level;
        signal('--luce', level);
      }
      // Tirata a sinistra, la lanterna passa dietro al titolo: finché è lì il titolo sparisce. Lo stesso quando la camera va altrove o si china.
      const near = Math.round(Math.max(Math.min(1, Math.max(0, (-0.28 - point.x) / 0.25)), Math.min(1, (1 - rest) * 1.6), hold.lean.amount) * 20) / 20;
      if (near !== aside) {
        aside = near;
        signal('--scosta', near);
      }
      // Tirata a destra scalda il bordo della scheda. In verticale la scheda sta sotto, e da lì la luce non le si avvicina.
      const warmth = camera.aspect < 1 ? 0 : Math.round(rest * Math.min(1, Math.max(0, (point.x - 0.05) / 0.9)) * 20) / 20;
      if (warmth !== close) {
        close = warmth;
        signal('--vicino', warmth);
      }
      const value = Number(die.userData.value ?? 0) / 20;
      if (value !== rolled) {
        rolled = value;
        signal('--tiro', value);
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

function isInside(object: THREE.Object3D, name: string): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) if (node.name === name) return true;
  return false;
}

/** Ciò che si specchia nell'argento: notte, luna, e il caldo del borgo dal basso. */
function paintNight(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#1A2A4C');
  sky.addColorStop(0.42, '#3C547F');
  sky.addColorStop(0.52, '#0E1726');
  sky.addColorStop(1, '#2B1C10');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 512, 256);
  const spot = (x: number, y: number, r: number, color: string): void => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);
  };
  spot(120, 60, 60, 'rgba(222,232,255,0.95)');
  spot(400, 92, 90, 'rgba(120,150,210,0.7)');
  spot(256, 214, 130, 'rgba(255,170,84,0.75)');
  return canvas;
}
