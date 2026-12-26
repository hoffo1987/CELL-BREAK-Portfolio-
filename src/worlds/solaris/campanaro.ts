import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, dot, exp, float, floor, max, mix, normalize, normalWorld, positionWorld, pow, smoothstep, step, uniform, uv, vec3, vec4,
} from 'three/tsl';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node, WorldFrame } from '../../engine/worlds/types';
import { dice, Heap, type Triple } from './heap';
import { bayer, HOT, paint, paintRow, row, weave } from './pixel';
import { SEA } from './ponte';
import { Arrival, type Corner, type Tools, type Touch } from './posto';

/**
 * Il Campanaro Sordo. Da lontano è una guglia fra le altre: solo arrivando alla piazzola si capisce che quella ha una testa di campana,
 * un martello e uno scudo in quattro quarti. I colpi gli rimbalzano addosso finché lo scudo tiene.
 */

const AT = new THREE.Vector3(17, SEA, -74);
const SHIELD = new THREE.Vector3(3.4, 10.2, 7.6);
const CHEST = new THREE.Vector3(-1.6, 15, 4);
const QUARTERS = 4;
/** È lontano, ma dalla riva del ponte lo si colpisce. */
const REACH = 56;

export class Campanaro implements Corner {
  readonly group = new THREE.Group();
  readonly touches: readonly Touch[];
  readonly marks = { scudo: [[AT.x + SHIELD.x, AT.y + SHIELD.y + 7.4, AT.z + SHIELD.z] as const] };
  private readonly figure = new THREE.Group();
  /** 0 = una guglia nella foschia, 1 = ci si è davanti. */
  private readonly near = uniform(0);
  private readonly eyes = uniform(0);
  private readonly flash = uniform(0);
  /** Quanti quarti sono già incrinati. */
  private readonly cracks = uniform(0);
  private readonly quarters: { mesh: THREE.Mesh; velocity: THREE.Vector3; spin: THREE.Vector3 }[] = [];
  private readonly shake = new Spring({ stiffness: 300, damping: 9 }, 0);
  private readonly arrival = new Arrival('campanaro');
  private isBroken = false;
  private gaze = 0;
  /** Finché ci si sta davanti. Andandosene torna tutto com'era. */
  private isAwake = false;

  constructor(private readonly tools: Tools) {
    const { keep } = tools;
    this.figure.position.copy(AT);
    const material = keep(this.material());
    this.figure.add(new THREE.Mesh(keep(body()), material));
    for (let i = 0; i < QUARTERS; i++) {
      const mesh = new THREE.Mesh(keep(quarter(i)), material);
      mesh.position.copy(SHIELD);
      this.figure.add(mesh);
      this.quarters.push({ mesh, velocity: new THREE.Vector3(), spin: new THREE.Vector3() });
    }
    this.group.add(this.figure, ...this.mist());

    // Come nel gioco: finché ha lo scudo i colpi al corpo rimbalzano, prima va rotto quello.
    this.touches = [
      { id: 'scudo', label: 'Colpisci lo scudo', at: AT.clone().add(SHIELD), radius: 6.4, reach: REACH, act: () => (this.isBroken ? this.wound() : this.crack()) },
      { id: 'campanaro', label: 'Colpisci il Campanaro', at: AT.clone().add(CHEST), radius: 8.5, reach: REACH, act: () => (this.isBroken ? this.wound() : this.bounce()) },
    ];
  }

  private material(): THREE.MeshBasicNodeMaterial {
    const { light, noise } = this.tools;
    const data = attribute<'vec3'>('aData', 'vec3') as unknown as Vec3Node;
    const part = data.y;
    const N = normalWorld;
    const view = normalize(cameraPosition.sub(positionWorld));
    const is = (n: number): FloatNode => step(abs(part.sub(n)), 0.5) as unknown as FloatNode;
    // È in controluce: si vede solo il bordo che il tramonto gli accende da dietro, a sinistra.
    const back = max(dot(N, normalize(vec3(-0.75, 0.35, -0.55))).add(0.32), 0);
    const rim = pow(max(dot(N, view), 0).oneMinus(), 2.4).mul(back).mul(light.day.mul(0.9).add(0.35));
    const front = pow(max(dot(N, normalize(vec3(-0.5, 0.45, 0.72))), 0), 2).mul(0.3);
    const isMetal = is(3).add(is(8));
    // Le crepe dello scudo, finché non si aprono, sono ferro come il resto.
    const crack = is(9).mul(step(data.z, this.cracks));
    const ramp = mix(floor(data.x.add(0.1)), float(row('ferro')), is(9));
    const shine = exp(abs(N.y.sub(0.35)).mul(-7)).mul(0.24).mul(isMetal);
    const dark = front.add(shine).add(rim.mul(1.15)).add(0.05).mul(mix(data.z, 0.6, is(9)));
    // La foschia sale dal mare: in basso la figura si perde.
    const height = positionWorld.y.sub(SEA);
    const damp = smoothstep(13, 0, height.add(noise(positionWorld.x.mul(0.13) as unknown as FloatNode, height.mul(0.2) as unknown as FloatNode).mul(5)));
    const far = mix(0.36, 0.2, this.near);
    const tone = mix(dark.add(this.flash.mul(is(8)).mul(0.5)), far, mix(0.86, damp.mul(0.75).add(0.06), this.near));
    // Da lontano è una macchia sola, come le guglie: nemmeno una cella del retino lascia passare il ferro.
    const cold = mix(ramp, float(row('viola')), max(step(weave(), mix(1.1, damp, this.near)), step(0.34, rim)));
    const solid = paintRow(cold as unknown as FloatNode, tone as unknown as FloatNode, 0.42);
    // Occhi, e la luce che filtra dalle crepe.
    const ember = max(is(10).mul(step(0.5, this.eyes)), crack).mul(this.near);
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = vec4(mix(solid, paintRow(float(row('brace')) as unknown as FloatNode, float(0.42) as unknown as FloatNode).mul(HOT), step(0.5, ember)), 1);
    return material;
  }

  /** Tre banchi di foschia davanti a lui, a retino: scorrono piano, ognuno col suo passo. */
  private mist(): THREE.Mesh[] {
    const { keep, light, noise, time } = this.tools;
    return ([[-44, 0.05, 11, 0.5], [-58, -0.034, 15, 0.62], [-68, 0.02, 21, 0.7]] as const).map(([z, drift, height, amount], i) => {
      const material = keep(new THREE.MeshBasicNodeMaterial({ depthWrite: false }));
      const at = positionWorld.xy;
      const swell = noise(at.x.mul(0.05).add(time.mul(drift)).add(i * 7) as unknown as FloatNode, at.y.mul(0.16) as unknown as FloatNode)
        .mul(0.7)
        .add(noise(at.x.mul(0.15).sub(time.mul(drift * 1.6)) as unknown as FloatNode, at.y.mul(0.34).add(i * 3) as unknown as FloatNode).mul(0.4));
      const thick = smoothstep(1, 0.12, uv().y.add(swell.mul(0.9))).mul(amount).mul(this.near);
      material.maskNode = step(bayer(), thick).greaterThan(0.5) as unknown as typeof material.maskNode;
      material.colorNode = vec4(paint('nubi', swell.mul(0.3).add(0.22).add(light.day.mul(0.34)).add(uv().y.mul(0.05)) as unknown as FloatNode, 0.42), 1);
      const bank = new THREE.Mesh(keep(new THREE.PlaneGeometry(120, height)), material);
      bank.position.set(16, SEA + height / 2 - 1, z);
      bank.renderOrder = 1 + i;
      return bank;
    });
  }

  private jolt(power: number): void {
    if (!this.tools.reducedMotion) this.shake.kick(power);
  }

  /** Il colpo torna indietro: un cerchio d'aria e qualche scintilla, lui non si muove. */
  private bounce(): void {
    const { emit, ripple, sparks } = this.tools;
    const spot = AT.clone().add(CHEST).setZ(AT.z + CHEST.z + 4);
    ripple(spot, 0.34);
    sparks.spray(spot, 14, { kind: 'gold', speed: 6, lift: 6, spread: [0.8, 0.8, 0.2] });
    emit({ type: 'sfx', id: 'medal_ring', gain: 0.45, rate: 0.36 });
  }

  /** Senza scudo lo si ferisce: la campana che ha in testa suona e per un attimo gli occhi si spengono. */
  private wound(): void {
    this.jolt(5);
    this.tools.emit({ type: 'sfx', id: 'bronze_bell', gain: 0.8, rate: 0.42 });
    this.eyes.value = 0;
    this.gaze = 0.9;
  }

  /** Un colpo, una crepa: al quarto lo scudo va in pezzi. */
  private crack(): void {
    const { emit, reducedMotion, sparks } = this.tools;
    this.jolt(2.4);
    this.flash.value = 1;
    this.cracks.value += 1;
    const spot = AT.clone().add(SHIELD).add(new THREE.Vector3(0, 0, 1.4));
    sparks.spray(spot, 26, { kind: 'gold', speed: 9, lift: 5, spread: [2.4, 2.4, 0.2] });
    if (this.cracks.value < QUARTERS) {
      emit({ type: 'sfx', id: 'medal_ring', gain: 0.7, rate: 0.5 + this.cracks.value * 0.06 });
      return;
    }
    this.isBroken = true;
    this.touches[0]!.label = 'Colpisci il Campanaro';
    emit({ type: 'sfx', id: 'crystal_break', gain: 0.9, rate: 0.7 });
    sparks.spray(spot, 60, { kind: 'quartz', speed: 11, lift: 7, spread: [4, 4, 0.4] });
    this.quarters.forEach(({ mesh, velocity, spin }, i) => {
      // Col movimento ridotto non volano: ci sono, e poi non ci sono più.
      mesh.visible = !reducedMotion;
      const a = (i + 0.5) * (Math.PI / 2);
      velocity.set(Math.cos(a) * 5.5, 3 + Math.sin(a) * 4, 4 + i);
      spin.set(Math.sin(a) * 1.6, Math.cos(a) * 1.3, (i % 2 === 0 ? 1 : -1) * 1.1);
    });
  }

  update(frame: WorldFrame): void {
    const { dt } = frame;
    const near = frame.shot('campanaro');
    this.near.value = near;
    if (this.arrival.check(frame)) this.gaze = frame.reducedMotion ? 0.01 : 0.9;
    if (near < 0.05) {
      if (this.isAwake) this.reset();
      return;
    }
    this.isAwake = true;
    // Prima il buio, poi gli occhi si aprono.
    if (this.gaze > 0) {
      this.gaze -= dt;
      if (this.gaze <= 0) this.eyes.value = 1;
    }
    this.flash.value = Math.max(0, this.flash.value - dt * 4);
    const shake = this.shake.step(dt);
    this.figure.position.x = AT.x + shake * 0.12;
    this.figure.rotation.z = shake * -0.012;
    if (!this.isBroken) return;
    for (const { mesh, velocity, spin } of this.quarters) {
      if (mesh.position.y < -9) continue;
      velocity.y -= 9.8 * dt;
      mesh.position.addScaledVector(velocity, dt);
      mesh.rotation.x += spin.x * dt;
      mesh.rotation.y += spin.y * dt;
      mesh.rotation.z += spin.z * dt;
    }
  }

  /** Lo scudo torna intero, gli occhi si richiudono. */
  reset(): void {
    this.isAwake = this.isBroken = false;
    this.cracks.value = this.eyes.value = this.flash.value = 0;
    this.shake.snap(0);
    this.figure.position.x = AT.x;
    this.figure.rotation.z = 0;
    this.touches[0]!.label = 'Colpisci lo scudo';
    for (const { mesh } of this.quarters) {
      mesh.position.copy(SHIELD);
      mesh.rotation.set(0, 0, 0);
      mesh.visible = true;
    }
  }
}

const SIDES = 44;

/** Le pieghe di un panno, giro giro: le stesse valgono per la stoffa, per il suo orlo e per ciò che vi pende. */
function pleats(folds: number, seed: number): readonly number[] {
  const random = dice(seed);
  return Array.from({ length: SIDES }, (_, i) => Math.cos((i / SIDES) * Math.PI * 2 * folds) * 0.6 + (random() - 0.5) * 0.8);
}

type Ring = readonly [radius: number, y: number, sway: number];

/** Un punto del panno. `sway` è quanto le pieghe muovono quell'anello, `depth` quanto il giro è schiacciato. */
function onCloak([radius, y, sway]: Ring, side: number, wave: readonly number[], depth: number): [number, number, number] {
  const a = (side / SIDES) * Math.PI * 2;
  const swell = radius * (1 + wave[side % SIDES]! * sway);
  return [Math.sin(a) * swell, y, Math.cos(a) * swell * depth];
}

function cloak(rings: readonly Ring[], wave: readonly number[], depth: number): THREE.BufferGeometry {
  const spots: number[] = [];
  const at = (ring: number, side: number): Triple => onCloak(rings[ring]!, side, wave, depth);
  for (let ring = 0; ring < rings.length - 1; ring++) {
    for (let side = 0; side < SIDES; side++) {
      const [b, c] = [at(ring, side + 1), at(ring + 1, side)];
      spots.push(...at(ring, side), ...b, ...c, ...b, ...at(ring + 1, side + 1), ...c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** La rotazione che porta l'asse verticale di un pezzo da un punto verso un altro. */
function toward(from: Triple, to: Triple): Triple {
  const way = new THREE.Vector3(...to).sub(new THREE.Vector3(...from)).normalize();
  const { x, y, z } = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way));
  return [x, y, z];
}

/** I pugni: uno sul manico del martello, l'altro regge lo scudo e si vede solo quando è in pezzi. */
const FISTS = { hammer: [-10.8, 13.4, 4.6], shield: [4.6, 11.2, 5.2] } as const satisfies Record<string, Triple>;
/** Da che altezza partono le braccia, e quanto larghe. */
const SHOULDER = { x: 6.4, y: 16, z: 1 } as const;
/** Piede e cima del manico. */
const SHAFT = { foot: -1.5, top: 23.5 } as const;
/** L'orlo della mantellina, e dove vi sono cucite le campanelle: solo a sinistra, a destra c'è lo scudo. */
const HEM: Ring = [8.75, 11.5, 0.09];
const SEWN = [33, 35, 37, 39, 41, 43] as const;

function body(): THREE.BufferGeometry {
  const heap = new Heap();
  const mantle = pleats(7, 23);
  const gown: readonly Ring[] = [[11.6, -1, 0.17], [10, 2, 0.16], [8.2, 6, 0.14], [7.2, 10, 0.12], [6.6, 14, 0.05], [5.4, 17, 0]];
  const cape: readonly Ring[] = [[8.6, 11.6, 0.09], [8.1, 13.6, 0.08], [7.2, 15.6, 0.06], [5.4, 17.6, 0.04], [3, 18.8, 0.02], [2, 19, 0]];
  heap.add('viola', cloak(gown, pleats(9, 11), 0.72), { part: 1, shade: 0.85 });
  heap.add('viola', cloak(cape, mantle, 0.78), { part: 2, shade: 1.25 });
  heap.add('ottoneScuro', cloak([HEM, [8.75, 12.1, 0.088]], mantle, 0.785), { part: 3, shade: 1.6 });
  // Campanelle cucite all'orlo: le stesse che lui non sente.
  for (const side of SEWN) {
    const [x, y, z] = onCloak(HEM, side, mantle, 0.8);
    heap.lathe('ottoneScuro', [[0, -1.3], [0.62, -1.25], [0.5, -0.8], [0.34, -0.3], [0.18, 0], [0, 0.05]], 10, { at: [x, y, z], part: 3, isSmooth: true, shade: 1.9 });
  }
  // Spallacci a campana: fanno le spalle di un gigante, non la cima di una collina.
  for (const side of [-1, 1]) {
    const place = { at: [side * 7.1, 15.7, 1.7] as const, turn: [0.16, 0, side * -0.4] as const, part: 3 };
    heap.lathe('ferro', [[3.2, -0.7], [3.75, -0.25], [3.3, 0.3]], 16, { ...place, shade: 1.3 });
    heap.lathe('ottoneScuro', [[3.4, 0], [3.25, 1], [2.6, 2.1], [1.5, 2.9], [0, 3.25]], 16, { ...place, isSmooth: true, shade: 1.2 });
    heap.lathe('ferro', [[0.6, 2.95], [0.7, 3.5], [0, 4]], 6, place);
  }
  arm(heap, FISTS.hammer, -1);
  arm(heap, FISTS.shield, 1);
  // La maniglia dello scudo gli resta in pugno, con le cinghie strappate.
  heap.box('ottoneScuro', [FISTS.shield[0], FISTS.shield[1], 5.9], [0.5, 4.4, 0.5], { part: 3, turn: [0, 0, 0.3], shade: 1.4 });
  const strap = [[-0.5, 0], [0.5, 0], [0.3, -1.6], [0.05, -1.2], [-0.25, -1.9]] as const;
  for (const end of [-1, 1]) heap.slab('travi', strap, 0.2, { at: [FISTS.shield[0] - end * 0.62, FISTS.shield[1] + end * 2.1, 5.9], part: 4, shade: 2 });
  // Il martello da campana, più alto di lui.
  const [x, , z] = FISTS.hammer;
  const { foot, top } = SHAFT;
  heap.box('travi', [x, (foot + top) / 2, z], [0.7, top - foot, 0.7], { part: 4, shade: 0.8 });
  heap.box('ferro', [x, 23.2, z], [6.4, 3.4, 3.4], { part: 3 });
  for (const dx of [-2.5, 2.5]) heap.box('ottoneScuro', [x + dx, 23.2, z], [0.7, 3.9, 3.9], { part: 3 });
  heap.box('ottoneScuro', [x, 25.2, z], [1.3, 0.8, 1.3], { part: 3 });
  // La testa è dentro una campana: per questo è sordo.
  const bell = [[0, 26.6], [1.1, 26.4], [1.7, 25.9], [2, 24.8], [2.15, 23.4], [2.5, 21.8], [3.1, 20.4], [3.7, 19.6], [3.8, 19.2], [3.4, 19]] as const;
  heap.lathe('ottoneScuro', bell, 22, { isSmooth: true, part: 3 });
  heap.lathe('ottoneScuro', [[3.45, 20], [3.62, 20.1], [3.3, 20.5], [3.1, 20.45]], 22, { isSmooth: true, part: 3, shade: 1.5 });
  heap.lathe('ferro', [[0.3, 26.4], [0.75, 26.9], [0.8, 27.5], [0.4, 28], [0, 28.1]], 8, { part: 3 });
  // La stessa benda blu della campana muta.
  heap.lathe('cobalto', [[2.3, -0.8], [2.62, -0.7], [2.44, 0.6], [2.1, 0.7]], 18, { at: [0, 23, 0], part: 5, turn: [0.05, 0, 0.09], shade: 2.6 });
  heap.slab('cobalto', [[-0.5, 0.4], [0.5, 0.5], [1.5, -2.2], [0.9, -2], [0.5, -2.7]], 0.2, { at: [2.4, 22.8, 0.9], part: 5, shade: 2.2 });
  heap.box('travi', [0, 18.7, 0], [5.4, 1.2, 4.6], { shade: 0.05 });
  for (const side of [-1, 1]) heap.box('brace', [side * 1.05, 18.62, 2.85], [0.95, 0.3, 0.2], { part: 10, turn: [0, 0, side * -0.16] });
  return heap.merge();
}

/** Un braccio dalla spalla al pugno: manica larga, polso d'ottone, guanto di ferro chiuso. Quella del martello pende. */
function arm(heap: Heap, [x, y, z]: Triple, side: number): void {
  const shoulder: Triple = [side * SHOULDER.x, SHOULDER.y, SHOULDER.z];
  const wrist: Triple = [x + 0.9, y + 0.1, z - 0.7];
  const turn = toward(wrist, shoulder);
  const sleeve: readonly Ring[] = [[2.2, 0.3, 0.12], [2, 1.6, 0.1], [1.9, 3.6, 0.06], [2.2, 5.8, 0]];
  heap.add('viola', cloak(sleeve, pleats(5, 31), 1), { at: wrist, turn, part: 2, shade: 1.35 });
  heap.lathe('ottoneScuro', [[1.45, -0.5], [1.75, -0.35], [1.75, 0.45], [1.45, 0.6]], 10, { at: wrist, turn, part: 3, shade: 1.5 });
  if (side < 0) {
    const hang = [[0.2, 0.8], [5, 2.6], [5, -1], [4, -3], [3.2, -2.4], [2.3, -4.6], [1.4, -3.9], [0.5, -5.6], [-0.5, -4.2], [-0.7, -1]] as const;
    const along = Math.atan2(wrist[2] - shoulder[2], shoulder[0] - wrist[0]);
    heap.slab('viola', hang, 1.2, { at: [wrist[0], wrist[1], wrist[2] - 0.6], turn: [0, along, 0], part: 1, shade: 1.1 });
  }
  heap.box('ferro', [x, y, z - 0.55], [2.2, 2.3, 1.3], { part: 3, shade: 1.1 });
  for (let i = 0; i < 4; i++) heap.box('ferro', [x, y - 0.84 + i * 0.56, z + 0.6], [2.1 - Math.abs(i - 1.5) * 0.2, 0.46, 0.6], { part: 3, shade: 1.5 });
  heap.box('ferro', [x - 1.2, y + 0.5, z + 0.25], [0.5, 1.4, 0.8], { part: 3, turn: [0, 0, -0.25], shade: 1.3 });
}

/** Un quarto dello scudo: piastra, bordo rialzato, borchie, e la crepa che si vede dopo un colpo. Il primo porta anche l'umbone. */
function quarter(index: number): THREE.BufferGeometry {
  const heap = new Heap();
  const turn = [0, 0, (index * Math.PI) / 2] as const;
  const arc = (radius: number, from: number, to: number, steps: number): [number, number][] =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const a = from + ((to - from) * i) / steps;
      return [Math.cos(a) * radius, Math.sin(a) * radius];
    });
  // I quarti combaciano: intero lo scudo è un pezzo solo, e la croce è una scanalatura scura disegnata sopra.
  const gap = 0.002;
  const ring = (inner: number, outer: number): [number, number][] => [...arc(outer, gap, Math.PI / 2 - gap, 9), ...arc(inner, Math.PI / 2 - gap, gap, 9)];
  heap.slab('ferro', ring(1.2, 5.5), 0.6, { turn, part: 8 });
  heap.slab('ottoneScuro', ring(5, 5.8), 1, { turn, part: 8, shade: 1.6 });
  heap.slab('ottoneScuro', ring(1.2, 1.9), 1.1, { turn, part: 8, shade: 1.3 });
  heap.box('ferro', spun(3.45, 0, index, 0.62), [3.1, 0.16, 0.08], { turn, shade: 0.05 });
  const boss = [[1.7, 0.5], [1.6, 1.1], [1.1, 1.7], [0.45, 2.05], [0, 2.1]] as const;
  if (index === 0) heap.lathe('ottoneScuro', boss, 12, { turn: [Math.PI / 2, 0, 0], isSmooth: true, part: 8, shade: 1.5 });
  for (const a of [0.3, 0.78, 1.27]) heap.lathe('acciaio', [[0.42, 0], [0.34, 0.24], [0, 0.4]], 6, { at: spun(3.6, a, index, 0.6), turn: [Math.PI / 2, 0, 0], part: 8 });
  // La crepa: una spezzata di luce, con in `shade` il colpo che la apre.
  const path = [[1.9, 0.5], [2.7, 0.95], [3.4, 0.62], [4.2, 0.98], [5, 0.7]] as const;
  const crack = path.map(([radius, angle]) => spun(radius, angle, index, 0.7));
  for (let i = 0; i < crack.length - 1; i++) heap.bar('brace', crack[i]!, crack[i + 1]!, 0.16, { part: 9, shade: index + 0.6 });
  return heap.merge();
}

/** Un punto del primo quarto, portato nel quarto `index`. */
const spun = (radius: number, angle: number, index: number, z: number): [number, number, number] => {
  const a = angle + (index * Math.PI) / 2;
  return [Math.cos(a) * radius, Math.sin(a) * radius, z];
};
