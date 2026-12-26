import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import * as THREE from 'three/webgpu';
import {
  acesFilmicToneMapping,
  acos,
  atan,
  cos,
  float,
  fract,
  hash,
  instanceIndex,
  length,
  mix,
  mod,
  rtt,
  sin,
  smoothstep,
  step,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node, Vec4Node, World, WorldContext, WorldFactory, WorldFrame } from '../../engine/worlds/types';
import { buildConsolle } from './consolle';
import { createHands } from './hands';
import { fractureOf, type Side, SIDES, SLAB, type VersusState } from './lastra';
import { createLock } from './lock';
import { buildSurfaces, studioReflections, type Textures, TINT, WORK } from './materials';
import { createShots, REST_VIEW, shiftOf } from './shots';
import { buildArchive } from './vault/archive';
import { buildDoor } from './vault/door';
import { createField } from './vault/field';
import { buildFloor, MIRRORED } from './vault/floor';
import { buildHall } from './vault/hall';
import { buildLamp } from './vault/lamp';
import { BACK, FLOOR, GOLD, hallLight, LEAF_Z, Vec } from './vault/light';
import { buildNave, DAWN } from './vault/nave';
import { buildTables } from './vault/tables';
import { createVisit } from './visit';

/**
 * VERSUS // ARCHIVE, "Caveau 07": metallo, vetro e penombra. Un faro sulla consolle, il portale tondo in fondo come
 * un'aureola dietro alle due lastre, il pavimento lucido che raddoppia tutto. Attorno c'è la sala vera: due ali con
 * 640 cassetti, la porta con i sei chiavistelli e, dietro, la navata con le 602 lastre dell'archivio.
 */

const FILES: Readonly<Record<keyof Textures, readonly [file: string, isColour: boolean]>> = {
  colore: ['lastre-colore', true],
  rilievo: ['lastre-rilievo', false],
  materia: ['lastre-materia', false],
  acciaio: ['acciaio', false],
  cemento: ['cemento', false],
  ottone: ['ottone', true],
  rosso: ['vetro-rosso', true],
  blu: ['vetro-blu', true],
};

export async function loadScene(): Promise<WorldFactory> {
  const loader = new THREE.TextureLoader();
  // Le targhette dei cassetti si scrivono su tela una volta sola: il carattere deve esserci già.
  const font = document.fonts.load("700 84px 'JetBrains Mono'").catch(() => undefined);
  const entries = await Promise.all(
    Object.entries(FILES).map(async ([name, [file, isColour]]) => {
      const map = await loader.loadAsync(`${import.meta.env.BASE_URL}models/versus/${file}.webp`);
      map.colorSpace = isColour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      map.wrapS = map.wrapT = THREE.MirroredRepeatWrapping;
      map.anisotropy = name === 'colore' || name === 'cemento' ? 4 : 1;
      return [name, map] as const;
    }),
  );
  await font;
  const maps = Object.fromEntries(entries) as Textures;
  return (context) => createWorld(context, maps);
}

const SPARKS = 110;
/** Polvere nel fascio del faro, e quella che si vede solo quando la porta è aperta. */
const DUST = 150;
const MOTES = 110;
/** Ciò che il pannello legge: punti dei due lati, rincorsa dello scontro, quanto sono rientrati i chiavistelli, sede nominata (da 1, 0 = nessuna). */
const SIGNALS = ['--rossa', '--blu', '--carica', '--porta', '--sede'] as const;
/** Pezzi troppo piccoli per un'ombra che si noti, e pezzi del piano, che dal pavimento non si vedono. */
const UNSHADED = /^(viti|gola)/;
const UNMIRRORED = /^(viti|gola|tasto|disco)/;
/** Apertura del diaframma nel passaggio: metà del tempo per chiudersi, metà per aprirsi. */
const WIPE = 0.8;
/** Fotogrammi disegnati per intero appena si entra: lo specchio compila lì i suoi shader, a diaframma ancora chiuso. */
const WARM_UP = 6;
/** Da questa profondità in poi gli altri tavoli stanno alle spalle di chi guarda. Su un telefono ci si allontana fino a passarci in mezzo, e oltre. */
const PAST_TABLES = 4.5;

function createWorld({ rig, camera, reducedMotion, signal, emit }: WorldContext, maps: Textures): World {
  const state = rig.root.userData.versus as VersusState;
  const environment = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };
  const scalar = (node: unknown): FloatNode => node as FloatNode;

  const time = uniform(0);
  const room = uniform(1);
  const tide = uniform(new THREE.Color(0, 0, 0));
  const charge = uniform(0);
  const ring = uniform(1);
  const gate = uniform(0);
  const gap = uniform(0);
  const shift = uniform(0);
  const iris = uniform(state.iris);
  const ambient = uniform(1);
  /** La sorgente della navata: in fondo e in alto, dalla parte opposta alla consolle, così la lama di luce la colpisce. */
  const source = uniform(new THREE.Vector3(5.6, 5.6, -40));
  const pools = [uniform(0.3), uniform(0.4)] as const;

  // ---------------------------------------------------------------- il caveau
  const reflections = keep(studioReflections());
  const { shots, measure } = createShots(camera, reducedMotion);
  const light = hallLight({
    room: scalar(room),
    tide: tide as unknown as Vec3Node,
    ring: scalar(ring),
    gate: scalar(gate),
    gap: scalar(gap),
    shift: scalar(shift),
    source: source as unknown as Vec3Node,
  });
  const hall = keep(buildHall({ light, room: scalar(room), concrete: maps.cemento, steel: maps.acciaio, reflections }));
  const door = keep(buildDoor({ light, tide: tide as unknown as Vec3Node, steel: maps.acciaio, reflections }));
  const archive = keep(buildArchive({ light, tide: tide as unknown as Vec3Node, steel: maps.acciaio, art: maps.colore, reflections }));
  const nave = keep(buildNave({ light, art: maps.colore, gate: scalar(gate), source: source.value as THREE.Vector3 }));
  const vault = new THREE.Group();
  vault.add(hall.group, door.group, archive.group, nave.group, nave.shaft);
  environment.add(vault);

  const floor = keep(
    buildFloor({
      light,
      concrete: maps.cemento,
      camera,
      gate: scalar(gate),
      source: source as unknown as Vec3Node,
      pools: pools.map(scalar),
      tints: [TINT.rossa, TINT.blu],
      reducedMotion,
    }),
  );
  environment.add(floor.group);
  const tables = keep(buildTables({ cement: hall.cement, concrete: maps.cemento, art: maps.colore, reflections }));
  environment.add(tables.group);
  const lamp = keep(buildLamp({ room: scalar(room), reflections }));
  environment.add(lamp.group);
  const { key } = lamp;
  // Controluce: stacca le lastre dal portale. Con la porta aperta è la luce della navata.
  const rim = new THREE.SpotLight('#FFC988', 110, 0, 0.5, 0.8, 2);
  rim.position.set(0, 6.2, -6.6);
  environment.add(rim, rim.target);

  // ---------------------------------------------------------------- polvere
  const seedOf = (n: number): FloatNode => scalar(hash(float(instanceIndex).mul(7.13).add(n * 91.7)));
  const dustMaterial = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const wander = (n: number): FloatNode => scalar(sin(time.mul(seedOf(n).mul(0.16).add(0.05)).add(seedOf(n + 1).mul(6.28))));
  const isMote = step(DUST - 0.5, float(instanceIndex));
  const inBeam = vec3(seedOf(1).sub(0.5).mul(6.4).add(wander(4).mul(0.4)), fract(seedOf(2).sub(time.mul(0.005))).mul(6).add(FLOOR), seedOf(3).mul(7.5).sub(5));
  // I granelli della porta vengono avanti piano, spinti dall'aria più calda della navata.
  const ahead = fract(seedOf(3).add(time.mul(seedOf(5).mul(0.012).add(0.008))));
  const inShaft = vec3(
    shift.mul(ahead.mul(0.6).oneMinus()).add(seedOf(1).sub(0.5).mul(7)).add(wander(4).mul(0.5)),
    seedOf(2).mul(5.6).add(FLOOR + 0.3).add(wander(6).mul(0.3)),
    ahead.mul(12).add(BACK),
  );
  dustMaterial.positionNode = mix(inBeam, inShaft, isMote) as unknown as Vec3Node;
  dustMaterial.scaleNode = seedOf(8).mul(seedOf(9)).mul(0.022).add(0.007).mul(isMote.mul(0.6).add(1));
  const speck = smoothstep(0.5, 0, length(uv().sub(0.5))).mul(wander(10).mul(0.5).add(0.6));
  dustMaterial.colorNode = vec4(mix(Vec('#FFDDAE').mul(0.42).mul(room), Vec(GOLD).mul(1.7).mul(gate), isMote).mul(speck), 1);
  const dust = new THREE.Sprite(dustMaterial);
  dust.count = reducedMotion ? DUST : DUST + MOTES;
  dust.frustumCulled = false;
  environment.add(dust);

  // ---------------------------------------------------------------- scintille dell'urto
  // Restano sempre in scena, grandi zero: accenderle al momento dell'urto farebbe compilare lo shader proprio lì.
  const burst = uniform(9);
  const from = uniform(new THREE.Vector3());
  const sparkMaterial = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const angle = seedOf(21).mul(Math.PI * 2);
  const speed = seedOf(22).mul(4.2).add(1.4);
  const life = seedOf(23).mul(0.55).add(0.4);
  const age = burst.div(life);
  const flight = vec3(cos(angle).mul(speed), sin(angle).mul(speed).mul(0.8).add(1.3), seedOf(24).mul(3.4));
  sparkMaterial.positionNode = from.add(flight.mul(burst).mul(burst.mul(0.5).oneMinus().max(0.4))).sub(vec3(0, burst.mul(burst).mul(4.6), 0)) as unknown as Vec3Node;
  // Schegge incandescenti: strisce sottili messe nel verso in cui volano.
  sparkMaterial.rotationNode = atan(sin(angle).mul(speed).mul(0.8).add(1.3).sub(burst.mul(9.2)), cos(angle).mul(speed));
  sparkMaterial.scaleNode = vec2(speed.mul(0.045), 0.011).mul(step(age, 1)).mul(age.oneMinus().max(0)) as unknown as FloatNode;
  sparkMaterial.colorNode = vec4(mix(Vec('#FFD08A'), Vec('#FF7A1E'), age.clamp(0, 1)).mul(smoothstep(0.5, 0.05, length(uv().sub(0.5)))).mul(2.4), 1);
  const sparks = new THREE.Sprite(sparkMaterial);
  sparks.count = SPARKS;
  sparks.frustumCulled = false;
  environment.add(sparks);

  // ---------------------------------------------------------------- la consolle
  const surfaces = keep(buildSurfaces({ state, maps, charge: scalar(charge), iris: scalar(iris), ambient: scalar(ambient), reflections }));
  const { slabs } = surfaces;
  const consolle = keep(buildConsolle({ rig, studio: surfaces.studio, steel: maps.acciaio, iris: scalar(iris), room: scalar(room) }));
  environment.add(consolle.group);
  for (const mesh of meshesOf(rig.root)) mesh.userData.work = WORK.flat;
  for (const { id, object } of rig.parts) {
    if (id !== 'quadrante' && id !== 'diaframma') continue;
    for (const mesh of meshesOf(object)) mesh.userData.work = mesh.name.startsWith('lamella') ? WORK.leaf : WORK.turned;
  }
  // Lo specchio e l'ombra ridisegnano ogni pezzo: le facce stampate stanno già nella sagoma del loro solido, e ciò che sta sul piano il pavimento non lo vede.
  for (const mesh of meshesOf(rig.root)) {
    mesh.geometry.computeBoundingSphere();
    const size = mesh.geometry.boundingSphere?.radius ?? 0;
    const isSolid = mesh.name.endsWith(':solid');
    mesh.castShadow = size > 0.3 && isSolid && !UNSHADED.test(mesh.name);
    mesh.receiveShadow = true;
    const isShard = mesh.parent?.parent?.name.endsWith('-schegge');
    if (size > 0.4 && (isSolid || !isShard) && !UNMIRRORED.test(isSolid ? mesh.name : (mesh.parent?.name ?? ''))) mesh.layers.enable(MIRRORED);
  }
  const furniture = [hall, archive, tables, lamp, consolle].flatMap(({ meshes }) => meshes);
  for (const thing of [...furniture, ...meshesOf(door.group), ...meshesOf(nave.group), key, rim]) thing.layers.enable(MIRRORED);

  // ---------------------------------------------------------------- mani
  const lock = createLock({ door, emit, reducedMotion });
  const hands = createHands({ lock, archive, lamp, floor, tables, hall: vault, emit, reducedMotion });
  const visit = createVisit({ camera, rig, state, lock, hands, consolle, tables, floor, emit, reducedMotion });

  // ---------------------------------------------------------------- tempo
  const field = createField();
  const wash = new THREE.Color();
  const red = new THREE.Color(TINT.rossa);
  const blue = new THREE.Color(TINT.blu);
  /** -1 = la sala è rossa, 1 = blu. */
  let lean = 0;
  let glow = 0;
  /** Secondi dall'ultimo duello vinto. */
  let sinceWin = 0;
  let fought = 0;
  /** Fotogrammi passati qui dentro. */
  let seen = 0;
  const values = SIGNALS.map(() => 0);
  const sent = SIGNALS.map(() => -1);
  const follow = (dt: number, rate: number): number => (reducedMotion ? 1 : Math.min(1, dt * rate));

  return {
    environment,
    background: new THREE.Color('#050507'),
    reflections: { map: reflections, intensity: 0.62 },
    solid: surfaces.solid,
    surface: surfaces.surface,
    compose({ source: raw, uv: at, color }) {
      const halo = keep(bloom(raw, 0.26, 0.6, 1));
      const vignette = smoothstep(1.35, 0.3, length(squareUv(at).mul(vec2(0.74, 1.05)))).mul(0.62).add(0.38);
      const graded = acesFilmicToneMapping(color(at).rgb.add(halo.rgb).mul(vignette), float(1.05)) as unknown as Vec3Node;
      // Fili d'ottone e feritoie sono più sottili di un pixel: il filtro lavora su valori vicini a quelli che vede l'occhio.
      const flat = keep(rtt(vec4(graded.clamp(0, 1).sqrt(), 1)));
      const smooth = fxaa(flat) as unknown as Vec4Node;
      return smooth.rgb.mul(smooth.rgb) as unknown as Vec3Node;
    },
    wipeSeconds: WIPE,
    wipe(at, progress) {
      // Il diaframma del piedistallo: otto lamelle si chiudono sulla base e si riaprono dentro il caveau.
      const p = squareUv(at);
      const d = length(p).max(1e-4);
      const closing = smoothstep(0, 0.42, progress);
      const opening = smoothstep(0.5, 1, progress);
      const WIDE = 1.9;
      const aperture = mix(mix(float(WIDE), 0, closing), WIDE, opening);
      const spin = progress.mul(1.5);
      const a = atan(p.y, p.x).add(spin);
      const EIGHTH = Math.PI / 4;
      const inFace = mod(a.add(EIGHTH / 2), EIGHTH).sub(EIGHTH / 2);
      const isHole = step(d.mul(cos(inFace)), aperture);
      // Le lamelle partono tangenti al foro: l'angolo di tangenza dice a quale appartiene il punto.
      const tangent = a.sub(acos(aperture.div(d).clamp(0, 1)));
      const blade = fract(tangent.div(EIGHTH));
      const across = blade.mul(EIGHTH).mul(d);
      const steel = mix(Vec('#4F647E'), Vec('#141B29'), smoothstep(0, 0.32, across)).mul(0.62);
      const shine = smoothstep(0.35, 1, sin(tangent.mul(2).add(0.8))).mul(0.16);
      const hue = steel.add(Vec('#8FA6C4').mul(shine)).add(Vec('#C9D6E2').mul(smoothstep(0.006, 0.001, across)).mul(0.75));
      const cover = isHole.oneMinus();
      return {
        mask: step(0.46, progress) as unknown as FloatNode,
        front: vec4(hue.mul(cover), cover) as unknown as Vec4Node,
      };
    },
    view: { ...REST_VIEW, yaw: 0.06, pitch: 0, isGrounded: true },
    shots,
    hand: hands.hand,
    onTap: hands.onTap,
    onEnter() {
      burst.value = 9;
      seen = 0;
      sent.fill(-1);
      visit.reset();
      hands.reset();
      lock.reset();
      if (!reducedMotion) lock.startOpen();
      nave.wake.value = lock.phase === 'open' ? 1 : 0;
    },
    onLeave() {
      for (const name of SIGNALS) signal(name, 0);
      visit.reset();
      hands.reset();
      lock.reset();
    },
    onImpact(_origin, strength) {
      if (reducedMotion || strength < 0.8 || state.winner === null) return;
      // Le scintille partono dal punto in cui la lastra si crepa.
      const loser: Side = state.winner === 'rossa' ? 'blu' : 'rossa';
      const [x, y] = fractureOf(loser).impact;
      rig.root.getObjectByName(`volo-${loser}`)?.localToWorld(from.value.set(x, y, SLAB.t));
      burst.value = 0;
      // Il colpo arriva fino al soffitto: il faro dondola e con lui le ombre.
      hands.push(loser === 'rossa' ? -0.5 : 0.5, 0.18);
    },
    update(frame: WorldFrame) {
      const { dt, time: now } = frame;
      if (!reducedMotion) time.value = now;
      measure(frame);
      // La sala scivola di lato con l'impaginazione: il portale resta sempre dietro alle lastre.
      const side = shiftOf(frame.aside.x);
      shift.value = side;
      vault.position.x = side;
      (source.value as THREE.Vector3).x = side * 1.6;
      nave.turn(-Math.atan2(side - camera.position.x, Math.max(3, camera.position.z - LEAF_Z)));

      visit.step(frame);
      consolle.follow();
      lock.step(dt);
      hands.step(dt, now);
      floor.update(dt);
      gap.value = lock.gap;
      // La navata si sveglia dalla porta al fondo; quando si apre il suo diaframma la luce arriva davvero.
      nave.wake.value += ((lock.gate > 0 ? 1 : 0) - nave.wake.value) * follow(dt, lock.gate > 0 ? 1.5 : 4);
      const pour = lock.gate * (0.2 + 0.8 * THREE.MathUtils.smoothstep(nave.wake.value, ...DAWN));
      gate.value = pour;
      // Ciò che non si vede non si disegna. I primi fotogrammi sì, tutto: gli shader dello specchio si compilano lì, durante il passaggio.
      seen++;
      const isWarming = seen <= WARM_UP;
      nave.group.visible = nave.shaft.visible = isWarming || lock.gap > 0;
      field.aim(camera);
      tables.group.visible = isWarming || (camera.position.z < PAST_TABLES && tables.isAhead(field));
      archive.look(camera.position, field, isWarming);
      tables.rest(!isWarming && tables.awake.value === 0);
      tables.step(dt, reducedMotion ? 0 : now);

      iris.value += (state.iris - iris.value) * follow(dt, 9);
      ring.value = 1;
      for (let i = 0; i < 6; i++) {
        door.lamps[i] = 0.62 + 0.38 * THREE.MathUtils.smoothstep(iris.value * 7 - i - 1, 0, 1) + hands.flare[i]!;
        ring.value += hands.flare[i]! * 0.22;
      }
      charge.value += (state.charge - charge.value) * follow(dt, 14);
      burst.value += dt;

      const target = state.winner === null ? 0 : state.winner === 'rossa' ? -1 : 1;
      const duels = state.score.rossa + state.score.blu;
      sinceWin = duels === fought ? sinceWin + dt : 0;
      fought = duels;
      lean += (target - lean) * follow(dt, 3.2);
      // Prima dell'urto la sala trattiene il fiato, poi prende il colore di chi ha vinto; passata la festa ne resta un'ombra.
      glow += ((state.winner === null ? 0 : sinceWin < 3.5 ? 1 : 0.25) - glow) * follow(dt, sinceWin < 3.5 ? 3.2 : 0.8);
      room.value = (1 - charge.value * 0.55) * (1 - visit.hush * 0.4);
      wash.copy(red).lerp(blue, lean * 0.5 + 0.5);
      tide.value.copy(wash).multiplyScalar(0.5 * glow * Math.abs(lean));

      // Salendo in cima si attraversa il riflesso del faro sul disco: lì la luce si stringe, come farebbe l'occhio.
      const climb = frame.shot('alto');
      key.intensity = 330 * (1 - charge.value * 0.3) * (1 - visit.hush * 0.72) * (1 - 1.8 * climb * (1 - climb));
      ambient.value = 1 - visit.hush * 0.6;
      // Quando la camera passa dalla parte della porta, il controluce diventa la luce di faccia dei dorsi.
      rim.intensity = 110 + pour * 620 + frame.shot('tavoli') * 130;
      rim.position.set(side * 0.62 * pour, 6.2 - pour * 3.4, -6.6 - pour * 2.6);
      pools[0].value = 0.3 + charge.value * 0.9 + Math.max(0, -lean) * 0.7 + visit.called.rossa * 1.9;
      pools[1].value = 0.4 + charge.value * 1.1 + Math.max(0, lean) * 0.9 + visit.called.blu * 2.4;

      for (const which of SIDES) {
        const slab = slabs[which];
        slab.shown.value = state.shown[which];
        slab.gold.value = state.gold[which];
        slab.broken.value = state.broken[which];
        slab.pulse.value += ((state.winner === which ? 1 : 0) + visit.called[which] * 1.4 - slab.pulse.value) * follow(dt, 5);
      }

      values[0] = state.score.rossa / 7;
      values[1] = state.score.blu / 7;
      values[2] = Math.round(charge.value * 25) / 25;
      values[3] = Math.round(lock.drawn * 4) / 24;
      values[4] = visit.seat;
      for (let i = 0; i < SIGNALS.length; i++) {
        if (values[i] === sent[i]) continue;
        sent[i] = values[i]!;
        signal(SIGNALS[i]!, values[i]!);
      }
    },
    dispose() {
      for (const thing of trash) thing.dispose();
      rim.dispose();
      for (const map of Object.values(maps)) map.dispose();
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
