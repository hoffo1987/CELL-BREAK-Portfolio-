import * as THREE from 'three/webgpu';
import { abs, length, max, positionLocal, smoothstep as ramp, vec2, vec3 } from 'three/tsl';
import type { FloatNode, WorldFrame } from '../../engine/worlds/types';
import { Cutter, type Workshop } from './cutter';
import { buildFrame, LIP } from './frame';
import { createHelm } from './helm';
import type { Labels } from './labels';
import { buildLamp } from './lamp';
import { buildFish, buildMobile, MOBILE } from './life';
import { buildBoat, buildIsle, buildPinwheel, LANE } from './props';
import { buildSea, FLOOR, HALF, THROW } from './sea';
import { buildSky, DAWN } from './sky';
import { TABLE } from './table';

/** Il teatro montato, e tutto ciò che ci si muove dentro: la macchina del mare, il cambio di scena, il vento. */

/** Il cambio di scena, in secondi: si chiude il sipario, le file si coricano, si riapre e si rialzano una dopo l'altra. */
const CLOSE = 0.5;
const RAISE = 0.92;
const DONE = 3;

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const back = (t: number): number => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

export interface StageMoment {
  /** Fase della macchina del mare, vento compreso. */
  sea: number;
  /** Forza del vento, con segno. */
  wind: number;
  /** 0-1: il sole è sorto. */
  open: number;
  /** Quanto deve scendere ciò che sta a `z` e arriva a `top` per non coprire ciò che si guarda. */
  clearing(z: number, top: number, isBeside?: boolean): number;
  /** Il posto in primo piano a sinistra per una cosa larga `half`, tra il bordo della finestra e il byte. `null` se non c'è. */
  nook(z: number, half: number): number | null;
  /** Mezza larghezza di scena che si vede a riposo, alla profondità `z`. */
  edge(z: number): number;
  /** A metà del mare libero tra la medaglia e quel bordo. */
  berth(z: number): number;
  /** Quanto si è alla posa di riposo, 0-1. */
  rest: number;
  /** La finestra è in piedi, come su un telefono. */
  isTall: boolean;
}

export interface Stage {
  /** Dove sta la barca lungo il binario. */
  readonly boatX: number;
  /** L'isola è aperta. */
  readonly isIsleOpen: boolean;
  /** Inclina la scatola di lato: ogni foglio scivola in proporzione a quanto è lontano. */
  lean(amount: number): void;
  play(frame: WorldFrame, moment: StageMoment): void;
  /** Fa rialzare le file appena si entra. */
  enter(): void;
  leave(): void;
  /** Preme una fila d'onde nel punto `x`: affonda, e il pesce salta fuori. */
  press(row: number, x: number, toward: number): void;
  /** La fila che un raggio incontra per prima, o -1. `at` riceve il punto, nelle misure del teatro. */
  rowAt(ray: THREE.Ray, at: THREE.Vector3): number;
  toggleIsle(): void;
  /** Spinge la barca verso l'isola. */
  push(): void;
  /** Un colpo alla medaglia fa ballare le onde. */
  shake(strength: number): void;
}

/** L'ombra di contatto: dove la scatola tocca il tavolo la luce della stanza non arriva. */
function contact(shop: Workshop, parent: THREE.Object3D): void {
  const [front, rear, edge] = [LIP.z + 0.45, -12.9, 2.2];
  const material = shop.keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
  const middle = (front + rear) / 2;
  const away = length(max(abs(vec2(positionLocal.x, positionLocal.z.sub(middle))).sub(vec2(HALF + 0.4, (front - rear) / 2)), 0));
  material.colorNode = vec3(0.11, 0.06, 0.03);
  material.opacityNode = ramp(edge, 0, away).pow(2.2).mul(0.62) as unknown as FloatNode;
  const plane = shop.keep(new THREE.PlaneGeometry(HALF * 2 + 0.8 + edge * 2, front - rear + edge * 2).rotateX(-Math.PI / 2).translate(0, 0, middle));
  const mesh = new THREE.Mesh(plane, material);
  mesh.position.y = TABLE + 0.012;
  parent.add(mesh);
}

export function buildStage(
  shop: Workshop,
  parent: THREE.Object3D,
  labels: Labels,
  wings: THREE.MeshLambertNodeMaterial,
  bulb: THREE.PointLight,
  reducedMotion: boolean,
): Stage {
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  parent.add(group);
  contact(shop, group);
  const sea = buildSea(shop, group, labels);
  const sky = buildSky(shop, group, labels);
  const frame = buildFrame(shop, group, labels);
  const boat = buildBoat(shop, group, labels);
  const isle = buildIsle(shop, group, labels);
  const mobile = buildMobile(shop, group, wings);
  const fish = buildFish(shop, group);
  const lamp = buildLamp(shop, group, bulb);
  const whirl = buildPinwheel(shop, group, [0, -0.42, 2.78], 0.27, ['#DB4334', '#FFF1CB']);
  const stick = shop.put(new Cutter().rod([0, FLOOR, 0], [0, -0.42, 0], 0.022, '#8A5E38'), group, [0, 0, 2.76]);

  // La medaglia vera ha la sua ombra nitida; sul mare ne cade una semplice, fatta da questa sagoma che non si vede.
  const shape = new Cutter();
  shape.sheet(Array.from({ length: 44 }, (_, i) => {
    const r = i % 4 < 2 ? 1.5 : 1.3;
    return [Math.cos((i / 44) * Math.PI * 2) * r, Math.sin((i / 44) * Math.PI * 2) * r + 0.3];
  }), { top: '#FFFFFF' }, { depth: 0.2, rim: 0 });
  shape.block(3.3, 0.6, 0.9, '#FFFFFF', { at: [0, -1.62, 0] });
  shop.shade(shape, parent);

  const { rows, surf } = sea;
  /** Quanto una fila è premuta, e a che velocità torna su. */
  const dips = new Float32Array(rows.length);
  const dipSpeeds = new Float32Array(rows.length);
  const drifts = new Float32Array(sky.clouds.length);
  const driftSpeeds = new Float32Array(sky.clouds.length);
  const raised = new Float32Array(isle.flags.length);
  /** Le voci della scheda (`data-cue`) che corrispondono a bandierine e isole, nello stesso ordine. */
  const crew = isle.flags.map((_, i) => `chi-${i}`);
  const unexplored = sky.shores.map((_, i) => `mare-${i}`);

  /** Secondi dall'inizio del cambio di scena, e se è quello intero, col sipario. */
  let clock = DONE;
  let isWhole = false;
  let wasSet = false;
  const helm = createHelm(reducedMotion);
  let boatX = 0;
  let cover = 0;
  let coverSpeed = 0;
  let isOpen = false;
  let wasThere = false;
  let pinAngle = 0;
  let mobileAngle = 0.5;
  let beat = 0;
  let vane = 0;
  let nextLeap = 4;
  let leaps = 0;

  const part = (from: number, long: number): number => clamp((clock - from) / long, 0, 1);
  /** Quanto è in piedi ciò che si alza al turno `i`. */
  const standing = (i: number): number => {
    if (clock >= RAISE) return back(part(RAISE + i * 0.085, 0.42));
    return isWhole ? 1 - smoothstep(clock, 0.1 + i * 0.03, 0.4 + i * 0.03) : 0;
  };
  /** Quanto è fuori scena ciò che si toglie e si rimette dall'alto o di lato. */
  const away = (from: number, long: number): number => {
    if (!isWhole) return 0;
    return clock < RAISE ? smoothstep(clock, 0.1, 0.6) : (1 - part(from, long)) ** 3;
  };
  /** Un foglio si corica all'indietro, girando sul suo piede. */
  const fold = (thing: THREE.Object3D, up: number, y: number, z: number, foot: number): void => {
    const a = (up - 1) * Math.PI * 0.5;
    thing.rotation.x = a;
    thing.position.y = y + foot * (1 - Math.cos(a));
    thing.position.z = z - foot * Math.sin(a);
  };

  const local = new THREE.Vector3();
  const slope = new THREE.Vector3();
  let tilt = 0;

  return {
    get boatX() {
      return boatX;
    },
    get isIsleOpen() {
      return isOpen;
    },
    lean(amount) {
      tilt = amount;
      group.matrix.makeShear(0, 0, 0, 0, amount, 0);
      group.matrixWorldNeedsUpdate = true;
    },
    enter() {
      clock = reducedMotion ? DONE : RAISE;
      isWhole = false;
      wasSet = false;
      // La barca aspetta dietro la scheda: la porta in scena la prima raffica.
      helm.reset(!reducedMotion);
    },
    leave() {
      helm.reset(false);
      cover = coverSpeed = 0;
      isOpen = wasThere = false;
      dips.fill(0);
      dipSpeeds.fill(0);
      drifts.fill(0);
      driftSpeeds.fill(0);
      raised.fill(0);
    },
    toggleIsle() {
      isOpen = !isOpen;
    },
    push: helm.push,
    shake(strength) {
      for (let i = 0; i < dipSpeeds.length; i++) dipSpeeds[i]! -= strength * (i % 2 === 0 ? 1.6 : 0.9);
    },
    press(row, x, toward) {
      dipSpeeds[row]! -= 2.4;
      if (row + 1 < rows.length) dipSpeeds[row + 1]! -= 1;
      if (row > 0) dipSpeeds[row - 1]! -= 1;
      if (!reducedMotion) fish.leap(x, rows[row]!.z, toward);
    },
    rowAt({ origin, direction }, at) {
      // Il raggio entra nelle misure del teatro dritto: lì le file sono piani paralleli.
      local.copy(origin);
      local.x -= tilt * origin.z;
      slope.copy(direction);
      slope.x -= tilt * direction.z;
      if (slope.z > -0.05) return -1;
      for (let i = 0; i < rows.length; i++) {
        const { z, y, height } = rows[i]!;
        const t = (z - local.z) / slope.z;
        if (t < 0.4) continue;
        at.copy(local).addScaledVector(slope, t);
        if (at.y < y + height * 0.62 && at.y > FLOOR && Math.abs(at.x) < 7) return i;
      }
      return -1;
    },
    play({ dt, time, explode, shot, progress, cue }, { sea: phase, wind, open, clearing, nook, edge, berth, rest, isTall }) {
      const set = shot('fondali');
      const isSet = set > 0.5;
      if (isSet && !wasSet && !reducedMotion) {
        clock = 0;
        isWhole = true;
      }
      if (isSet || set < 0.05) wasSet = isSet;
      // Chi se ne va prima della fine trova comunque la scena in piedi.
      clock = Math.min(DONE, clock + dt * (isWhole && set < 0.3 ? 3 : 1));

      // ---------------------------------------------------------------- mare
      const turn = phase * 0.85;
      const behind = shot('quinte');
      for (let i = 0; i < rows.length; i++) {
        const { mesh, y, z, height, phase: own } = rows[i]!;
        dipSpeeds[i]! += (-dips[i]! * 90 - dipSpeeds[i]! * 7) * dt;
        dips[i]! += dipSpeeds[i]! * dt;
        const isFront = z > 0;
        const a = turn + own;
        const swing = isFront ? 0.6 : 1;
        mesh.position.x = Math.cos(a) * THROW * swing;
        // Smontando la medaglia le file davanti coprirebbero il byte.
        const sunk = clearing(z, y + height + THROW) + (isFront ? explode * 0.3 : 0);
        // Da dietro le quinte le ultime due file stanno coricate, faccia in su: aprono la vista sulla ruota.
        const up = standing(i) * (i > 5 ? 1 - behind : 1);
        fold(mesh, up, y + Math.sin(a) * THROW * (isFront ? 0.3 : 1) + dips[i]! - sunk, z, FLOOR + 0.16 - y);
      }
      for (const { mesh, y, phase: own } of surf) {
        const a = turn * 1.3 + own;
        mesh.position.x = Math.cos(a) * THROW * 0.8;
        mesh.position.y = y + Math.sin(a) * THROW * 0.25 - explode * 0.6;
      }
      // La sponda è la più vicina di tutte: per uscire dal quadro scende il triplo. Con la medaglia smontata il byte sta più in basso.
      frame.sill.position.y = -3 * clearing(LIP.z, LIP.y) - explode * 0.6;
      const aside = clearing(2.78, -0.06, true) + explode * 1.8;
      const place = nook(2.78, 0.28);
      whirl.visible = stick.visible = place !== null;
      whirl.position.x = stick.position.x = place ?? 0;
      whirl.position.y = -0.42 - aside;
      stick.position.y = -aside;

      // ---------------------------------------------------------------- cielo
      const lift = away(1.0, 0.5);
      sky.plates.position.y = Math.max(lift, behind) * 7.8;
      for (let i = 0; i < sky.clouds.length; i++) {
        const { mesh, x, y, z } = sky.clouds[i]!;
        driftSpeeds[i]! += (wind * (0.9 + (i % 3) * 0.35) - drifts[i]! * 0.5 - driftSpeeds[i]! * 0.9) * dt;
        drifts[i]! += driftSpeeds[i]! * dt;
        const a = phase * 0.32 + i * 1.7;
        // Da dietro le quinte sarebbero in faccia a chi guarda: si tirano su.
        const hoisted = away(1.5 + i * 0.07, 0.55) * 5 + behind * 4.4;
        mesh.position.set(x + Math.sin(a) * 0.12 + drifts[i]!, y + Math.sin(a * 1.6) * 0.02 + hoisted, z);
        mesh.rotation.z = Math.sin(a + 0.6) * 0.012 - driftSpeeds[i]! * 0.09;
      }
      // Il sole aspetta sotto l'orizzonte: sorge quando la medaglia si sblocca, e quasi tutto quando si guarda lontano. Da dietro coprirebbe tutto.
      const dawn = Math.max(open, shot('orizzonte') * 0.84) * (1 - behind);
      const beams = open * (1 - behind);
      sky.sun.position.y = DAWN.y - 3.9 * (1 - dawn) - lift * 3;
      sky.rays.visible = beams > 0.01;
      sky.rays.scale.setScalar(Math.max(0.001, beams));
      sky.rays.rotation.z = phase * 0.03;
      for (let i = 0; i < sky.shores.length; i++) {
        const { mesh, y } = sky.shores[i]!;
        // Dietro all'isola dell'equipaggio ne spunterebbe un pezzo: lì si abbassano.
        const goal = y + (cue === unexplored[i] ? 0.34 : 0) - Math.max(lift, shot('isola')) * 1.5;
        mesh.position.y += (goal - mesh.position.y) * (reducedMotion ? 1 : Math.min(1, dt * 8));
      }

      // ---------------------------------------------------------------- barca
      const dock = berth(LANE.z);
      // In fondo alla scheda si torna a vedere la medaglia: la barca aspetta dall'altra parte, nel mare libero.
      const home = lerp(lerp(dock, LANE.port, smoothstep(progress, 0.04, 0.86)), -dock, smoothstep(progress, 0.94, 1));
      helm.steer(dt, wind, home, rest > 0.98 ? edge(LANE.z) : null, clock < DONE);
      boatX = home + helm.away + Math.sin(phase * 0.13) * 0.16 + away(1.5, 1) * 9;
      const bob = phase * 0.9 + 1.2;
      boat.group.position.set(boatX, LANE.y + Math.sin(bob) * 0.035 + dips[4]! * 0.6, LANE.z);
      boat.wake.position.set(boatX - Math.sin(bob * 0.7) * 0.05, LANE.y - 0.1 - Math.sin(bob) * 0.02 + dips[4]! * 0.6, LANE.z + 0.2);
      boat.group.rotation.z = Math.sin(bob + 0.7) * 0.06 - clamp(helm.speed * 0.11 + wind * 0.05, -0.3, 0.3);
      vane += ((wind < -0.12 ? Math.PI : 0) - vane) * Math.min(1, dt * 4);
      const gale = Math.min(1.4, Math.abs(wind));
      const flutter = reducedMotion ? 0 : Math.sin(time * 9) * (0.12 + gale * 0.3);
      boat.sails.rotation.y = clamp(wind * 0.34, -0.55, 0.55) + flutter * 0.16;
      boat.pennant.rotation.y = vane + flutter;

      // ---------------------------------------------------------------- isola
      const there = shot('isola') > 0.5;
      if (there !== wasThere) isOpen = there;
      wasThere = there;
      if (helm.away < -0.6 && wind < -0.2 && boatX < -2.6) isOpen = true;
      coverSpeed += ((isOpen ? 1 : 0) - cover) * 46 * dt - coverSpeed * 7.5 * dt;
      cover = reducedMotion ? (isOpen ? 1 : 0) : clamp(cover + coverSpeed * dt, 0, 1.06);
      isle.cover.rotation.x = cover * 1.96;
      for (let i = 0; i < isle.flags.length; i++) {
        const flag = isle.flags[i]!;
        const isNamed = cue === crew[i];
        const height = cover > 0.3 + i * 0.13 ? (isNamed ? 1.16 : 1) : 0;
        raised[i]! += (height - raised[i]!) * (reducedMotion ? 1 : Math.min(1, dt * 7));
        flag.position.y = 0.02 - (1 - raised[i]!) * 0.92;
        flag.rotation.y = flutter * (isNamed ? 0.9 : 0.4) + wind * 0.2;
      }
      isle.fronds.rotation.z = -wind * 0.1 + Math.sin(phase * 0.7) * 0.03;
      // All'orizzonte stanno solo quelle da esplorare.
      isle.group.position.y = isle.y - Math.max(1 - Math.min(1, standing(5)), shot('orizzonte')) * 1.7;

      // ---------------------------------------------------------------- girandola e gabbiani
      if (!reducedMotion) {
        pinAngle -= (0.5 + wind * 11) * dt;
        mobileAngle += (0.2 + wind * 1.1) * dt;
        beat += (4.6 + gale * 6) * dt;
      }
      whirl.rotation.z = pinAngle;
      mobile.group.rotation.y = mobileAngle;
      // All'orizzonte la camera sta dentro al loro giro: la giostrina arretra, o un'ala coprirebbe tutto il quadro.
      mobile.group.position.z = MOBILE[2] - shot('orizzonte') * 3.2;
      mobile.beat.value = beat;
      mobile.spread.value = 0.7 + gale * 0.5;
      fish.update(dt);
      nextLeap -= dt;
      const isNear = shot('barca') > 0.6;
      if (nextLeap < 0 && !reducedMotion) {
        nextLeap = 5.5 + (leaps % 3) * 1.6;
        // Ogni tanto salta da solo, dove c'è acqua libera: ai lati della medaglia o accanto alla barca.
        if (isNear) fish.leap(boatX + (leaps % 2 === 0 ? 1.15 : -1.35), LANE.z + 0.9, leaps % 2 === 0 ? 1 : -1);
        else fish.leap(leaps % 2 === 0 ? -2.75 : 2.7, rows[3]!.z, leaps % 2 === 0 ? 1 : -1);
        leaps++;
      }

      // ---------------------------------------------------------------- sipario, fianco e macchina del mare: si vedono solo da fuori
      const outside = set + behind;
      lamp(behind);
      for (const shaft of sea.shafts) {
        shaft.rotation.z = turn;
        shaft.visible = outside > 0.004;
      }
      sea.bench.visible = outside > 0.004;
      const closed = isWhole ? smoothstep(clock, 0, CLOSE) - smoothstep(clock, RAISE - 0.08, RAISE + 0.75) : 0;
      const s = lerp(0.2, 1, closed);
      for (const curtain of frame.curtains) {
        curtain.scale.set(s, 1, Math.sqrt(0.3796 - 0.25 * s * s) / 0.36);
        curtain.position.x = (curtain.userData.side as number) * 6.5 * (1 - s);
      }
      for (const thing of frame.outside) thing.visible = outside > 0.004;
      frame.flap.rotation.z = -Math.min(1, outside * 1.6) * 1.62;
      frame.wall.rotation.z = (1 - Math.min(1, set * 1.6)) * 1.62;
      frame.wall.visible = set > 0.004;
      // Sul telefono i cartellini crescono e scendono sotto ai comandi in alto: a misura vera la matita non si leggerebbe.
      const grown = isTall ? behind : 0;
      frame.tags.scale.setScalar(1 + grown * 0.35);
      frame.tags.position.x = grown * -0.18;
      frame.tags.position.y = grown * -0.44;
      frame.tags.rotation.z = Math.sin(time * 1.1) * 0.012 * (reducedMotion ? 0 : 1) - wind * 0.06;
    },
  };
}
