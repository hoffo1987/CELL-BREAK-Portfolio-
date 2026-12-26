import * as THREE from 'three/webgpu';
import { attribute, float, floor, fract, max, mix, mrt, positionLocal, sin, step, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node, Vec4Node, WorldFrame } from '../../engine/worlds/types';
import { Sheet, type Texel } from './disegno';
import { Heap } from './heap';
import { HOT, paintRow, row, weave } from './pixel';
import { FLOOR, REAR, WALK } from './ponte';
import { Arrival, type Corner, type Tools, type Touch } from './posto';

/**
 * L'Ordito, la fila dei turni, qui è un telaio vero messo di traverso all'imbocco della passerella: otto teli, uno per casella.
 * Il primo a sinistra è di turno. Scegliendo un'azione la fila si riordina davanti agli occhi, prima di confermare.
 */

const CELLS = 8;
const PITCH = 0.98;
const Z = REAR + 0.62;
/** Quota della trave da cui pendono i teli, e di quella che tiene i fili. */
const BEAM = FLOOR + 4.15;
const HEAD = BEAM + 1.05;
const CARD = { w: 0.9, h: 1.75 };
const TILE = { w: 29, h: 56 };
const slotX = (slot: number): number => WALK.x + (slot - (CELLS - 1) / 2) * PITCH;

/** Chi tocca, casella per casella: tre insegne, nell'ordine in cui passano. */
const QUEUE = [0, 1, 2, 0, 1, 0, 2, 1] as const;
/** Con un'azione lenta chi è di turno (e il suo prossimo turno, alla quarta casella) scivola più indietro. */
const DELAYED = [0, 1, 2, 5, 3, 4, 6, 7] as const;

/** Un'insegna disegnata a caratteri, un pixel per segno. */
const drawn = (drawing: string): readonly string[] => drawing.trim().split(/\s+/);
const EMBLEMS = [
  // Il rombo del cursore.
  drawn(`
    .......#.......
    ......###......
    .....##.##.....
    ....##...##....
    ...##..#..##...
    ..##..###..##..
    .##..#####..##.
    ##..#######..##
    .##..#####..##.
    ..##..###..##..
    ...##..#..##...
    ....##...##....
    .....##.##.....
    ......###......
    .......#.......
  `),
  // La campana.
  drawn(`
    ......###......
    ......#.#......
    ......###......
    ....#######....
    ...#########...
    ...#########...
    ...#########...
    ...#########...
    ..###########..
    ..###########..
    .#############.
    ...............
    ###############
    ......###......
    .......#.......
  `),
  // Lo scudo in quattro quarti.
  drawn(`
    ###############
    #######.#######
    ##...##.##...##
    ##...##.##...##
    #######.#######
    #######.#######
    ...............
    #######.#######
    #######.#######
    .######.######.
    .######.######.
    ..#####.#####..
    ...####.####...
    ....###.###....
    ......#.#......
  `),
];

/** rosso = 0 stoffa, 0,5 orlo, 1 insegna; verde = ombra del tessuto; alfa = sagoma. */
function drawCards(): THREE.DataTexture {
  const sheet = new Sheet(TILE.w * EMBLEMS.length, TILE.h);
  EMBLEMS.forEach((emblem, n) => {
    const left = n * TILE.w;
    for (let y = 0; y < TILE.h; y++) {
      for (let x = 0; x < TILE.w; x++) {
        // In basso il telo finisce a punta di lancia e ha la frangia.
        const tail = 9 - Math.abs(x - 14) * 0.62;
        const isFringe = y < tail + 4;
        if (y < tail || (isFringe && x % 2 === 0)) continue;
        const isHem = x < 2 || x > TILE.w - 3 || y > TILE.h - 5 || (y >= tail + 5 && y < tail + 7);
        const weft = (y % 2 === 0 ? 0.55 : 0.45) + ((x * 7 + y * 13) % 11 === 0 ? 0.12 : 0);
        sheet.dot(left + x, y, [isHem || isFringe ? 0.5 : 0, weft, 0, 1]);
      }
    }
    const gold: Texel = [1, 0.6, 0, 1];
    sheet.stamp(left + 7, 24, emblem, { '#': gold });
  });
  return sheet.texture();
}

export class Telaio implements Corner {
  readonly group = new THREE.Group();
  readonly touches: readonly Touch[];
  private readonly slots = QUEUE.map((_, i) => new Spring({ stiffness: 90, damping: 15 }, i));
  private readonly lifts = QUEUE.map(() => new Spring({ stiffness: 120, damping: 17 }, 0));
  /** x, y, insegna, acceso. */
  private readonly cards: THREE.InstancedBufferAttribute;
  private readonly arrival = new Arrival('ordito');
  private readonly shuttle: THREE.Mesh;
  private isDelayed = false;
  /** Secondi di anteprima che restano. */
  private preview = 0;
  private wait = 0;

  constructor(private readonly tools: Tools) {
    const { keep, stage } = tools;
    this.group.add(new THREE.Mesh(keep(frame()), stage));

    const boat = new Heap();
    boat.lathe('assi', [[0, -0.32], [0.07, -0.18], [0.085, 0], [0.07, 0.18], [0, 0.32]], 6, { turn: [0, 0, Math.PI / 2], part: 5, isPlain: true });
    boat.box('cobalto', [0, 0.02, 0.06], [0.22, 0.07, 0.05]);
    this.shuttle = new THREE.Mesh(keep(boat.merge()), stage);
    this.shuttle.position.set(WALK.x, HEAD - 0.52, Z + 0.1);
    this.group.add(this.shuttle);

    const cloth = keep(new THREE.PlaneGeometry(CARD.w, CARD.h, 4, 8).translate(0, -CARD.h / 2, 0));
    this.cards = new THREE.InstancedBufferAttribute(new Float32Array(CELLS * 4), 4);
    this.cards.setUsage(THREE.DynamicDrawUsage);
    cloth.setAttribute('aCard', this.cards);
    const teli = new THREE.InstancedMesh(cloth, keep(this.material()), CELLS);
    const still = new THREE.Matrix4();
    for (let i = 0; i < CELLS; i++) teli.setMatrixAt(i, still);
    teli.frustumCulled = false;
    this.group.add(teli);
    this.write();

    this.touches = [{ id: 'telaio', label: 'Passa il turno', at: new THREE.Vector3(WALK.x, BEAM - 0.8, Z), radius: 3.6, act: () => this.confirm() }];
  }

  private material(): THREE.MeshBasicNodeMaterial {
    const { keep, light, time } = this.tools;
    const card = attribute<'vec4'>('aCard', 'vec4') as unknown as Vec4Node;
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    // Il vento lo si vede a scatti, dodici volte al secondo, come tutto ciò che qui è disegnato a mano.
    const beat = floor(time.mul(12)).div(12);
    const fall = positionLocal.y.negate().div(CARD.h);
    const phase = beat.mul(1.7).add(card.x.mul(1.1)).sub(fall.mul(2.6));
    const swell = sin(phase).mul(0.6).add(sin(phase.mul(1.9).add(positionLocal.x.mul(4))).mul(0.4));
    material.positionNode = positionLocal.add(vec3(card.x, card.y, swell.mul(fall).mul(0.16).add(Z))) as unknown as Vec3Node;

    const map = keep(drawCards());
    const kind = card.z;
    const texel = texture(map, vec2(uv().x.add(kind).div(EMBLEMS.length), uv().y)) as unknown as Vec4Node;
    material.maskNode = texel.a.greaterThan(0.5) as unknown as typeof material.maskNode;
    const isGold = step(0.75, texel.r);
    const isHem = step(0.25, texel.r).mul(isGold.oneMinus());
    const fold = sin(phase.add(0.9)).mul(0.5).add(0.5);
    // In controluce la stoffa si accende da dietro: il sole basso la attraversa.
    const through = light.sun.mul(0.3).add(light.warm(vec3(0, 0, 1) as unknown as Vec3Node, 0.5).mul(0.35));
    const ramp = mix(mix(float(row('cobalto')), float(row('verderame')), step(0.5, kind)), float(row('viola')), step(1.5, kind));
    const tone = texel.g.sub(0.5).mul(0.4).add(0.34).add(mix(0, 0.1, step(1.5, kind))).add(through).add(fold.mul(0.14)).sub(isHem.mul(0.16));
    const gold = float(0.74).add(through.mul(0.4)).add(fold.mul(0.1)).add(card.w.mul(0.3));
    // Chi è di turno ha d'oro anche l'orlo.
    const isGilt = max(isGold, isHem.mul(card.w));
    const base = paintRow(mix(ramp, float(row('ottone')), isGilt) as unknown as FloatNode, mix(tone, gold, isGilt) as unknown as FloatNode);
    material.colorNode = vec4(base.mul(mix(1, HOT, isGold.mul(step(0.5, card.w)).mul(step(weave(), 0.6)))), 1);
    material.mrtNode = mrt({ partId: vec4(fract(kind.mul(0.31).add(0.2)), 0.4, fract(card.x.mul(0.77)), 1) });
    return material;
  }

  /** Si conferma: chi era di turno esce a sinistra e rientra in coda. */
  private confirm(): void {
    this.preview = 0;
    this.setOrder(false);
    const first = this.slots.reduce((a, b) => (a.target < b.target ? a : b));
    for (const slot of this.slots) slot.target = slot === first ? CELLS - 1 : slot.target - 1;
    this.lifts[this.slots.indexOf(first)]!.kick(9);
    this.tools.emit({ type: 'sfx', id: 'wood_block', gain: 0.5, rate: 0.9 });
    if (this.tools.reducedMotion) for (const slot of this.slots) slot.snap(slot.target);
  }

  private setOrder(isDelayed: boolean): void {
    if (isDelayed === this.isDelayed) return;
    this.isDelayed = isDelayed;
    const back = DELAYED.map((_, i) => DELAYED.indexOf(i as (typeof DELAYED)[number]));
    this.slots.forEach((slot, i) => {
      const now = Math.round(slot.target);
      const next = (isDelayed ? DELAYED : back)[now]!;
      slot.target = next;
      if (Math.abs(next - now) > 1) this.lifts[i]!.kick(8);
      if (this.tools.reducedMotion) slot.snap(next);
    });
  }

  /** Scrive le caselle solo se qualcosa si è mosso. */
  private write(): void {
    this.slots.forEach((slot, i) => {
      const isMoved = this.isDelayed && DELAYED.indexOf(Math.round(slot.target) as (typeof DELAYED)[number]) !== Math.round(slot.target);
      const isFirst = slot.target === 0;
      this.cards.setXYZW(i, slotX(slot.value), BEAM - 0.12 + Math.max(0, this.lifts[i]!.value) + (isFirst ? -0.16 : 0), QUEUE[i]!, isFirst ? 1 : isMoved ? 0.4 : 0);
    });
    this.cards.needsUpdate = true;
  }

  update(frame: WorldFrame): void {
    const { dt, time, cue } = frame;
    if (frame.shot('ordito') < 0.02) return;
    // La navetta va e viene fra i fili.
    if (!frame.reducedMotion) this.shuttle.position.x = WALK.x + Math.sin(time * 0.55) * 3.4;
    if (this.arrival.check(frame)) this.wait = 0.7;
    if (this.wait > 0) {
      this.wait -= dt;
      if (this.wait <= 0) this.preview = 2.6;
    }
    this.preview = Math.max(0, this.preview - dt);
    this.setOrder(cue === 'fila' || this.preview > 0);
    let isMoving = false;
    for (const spring of this.slots) isMoving = !spring.settled || isMoving;
    for (const spring of this.lifts) isMoving = !spring.settled || isMoving;
    for (const spring of this.slots) spring.step(dt);
    for (const spring of this.lifts) spring.step(dt);
    if (isMoving) this.write();
  }

  reset(): void {
    this.isDelayed = false;
    this.preview = 0;
    this.wait = 0;
    this.slots.forEach((slot, i) => slot.snap(i));
    for (const lift of this.lifts) lift.snap(0);
    this.write();
  }
}

/** Due montanti, la trave dei teli, quella dei fili e il pettine in mezzo. */
function frame(): THREE.BufferGeometry {
  const heap = new Heap();
  const half = (CELLS * PITCH) / 2 + 0.28;
  const { x } = WALK;
  for (const side of [-1, 1]) {
    heap.box('travi', [x + side * half, (FLOOR + HEAD) / 2 + 0.2, Z - 0.1], [0.3, HEAD - FLOOR + 0.6, 0.3], { part: 5 });
    heap.box('pietra', [x + side * half, FLOOR + 0.18, Z - 0.1], [0.62, 0.36, 0.62], { part: 4, isPlain: true });
    for (const up of [BEAM, HEAD]) heap.box('ferro', [x + side * half, up, Z - 0.1], [0.38, 0.12, 0.38], { part: 3 });
    heap.bar('travi', [x + side * half, BEAM - 1.1, Z - 0.1], [x + side * (half - 0.8), BEAM - 0.1, Z - 0.1], 0.14, { part: 5 });
    // Le teste della trave sporgono e sono tagliate a gola.
    heap.box('travi', [x + side * (half + 0.45), HEAD + 0.02, Z - 0.1], [0.6, 0.2, 0.26], { part: 5 });
  }
  heap.box('travi', [x, BEAM, Z - 0.1], [half * 2, 0.22, 0.24], { part: 5 });
  heap.box('travi', [x, HEAD, Z - 0.1], [half * 2 + 0.6, 0.28, 0.3], { part: 5 });
  heap.box('ottoneScuro', [x, HEAD - 0.5, Z - 0.02], [half * 2 - 0.3, 0.05, 0.05], { part: 3 });
  const threads = 62;
  for (let i = 0; i <= threads; i++) {
    const at = x - half + 0.25 + ((half * 2 - 0.5) * i) / threads;
    // I fili pari davanti al pettine, i dispari dietro: è così che si apre il passaggio alla navetta.
    const lean = i % 2 === 0 ? 0.07 : -0.07;
    heap.bar(i % 9 === 4 ? 'ottone' : 'acciaio', [at, BEAM + 0.1, Z - 0.1], [at, HEAD - 0.5, Z - 0.1 + lean], 0.028, { shade: 0.8 });
    heap.bar(i % 9 === 4 ? 'ottone' : 'acciaio', [at, HEAD - 0.5, Z - 0.1 + lean], [at, HEAD - 0.12, Z - 0.1], 0.028, { shade: 0.8 });
  }
  return heap.merge();
}
