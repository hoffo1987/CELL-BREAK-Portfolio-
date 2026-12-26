import * as THREE from 'three/webgpu';
import { abs, cameraPosition, distance, float, floor, fract, instancedBufferAttribute, length, max, mix, smoothstep, step, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec4Node, WorldFrame } from '../../engine/worlds/types';
import { dice, Heap } from './heap';
import { bayer, hex, HOT, paint } from './pixel';
import { BRIDGE, FLOOR, onBridge, PLANK, RAIL } from './ponte';
import { Arrival, type Corner, type Tools, type Touch } from './posto';

/**
 * Secondo racconto: un'asse del ponte che si poteva togliere senza che nessuno se ne accorgesse. Adesso appena si alza corre l'allarme:
 * si accendono 47 chiodi, uno per ogni errore messo apposta, e suona la campanella sul lampione. L'asse resta fuori finché non la si rimette.
 */

const MIDDLE = new THREE.Vector3((PLANK.west + PLANK.east) / 2, FLOOR, (PLANK.north + PLANK.south) / 2);
const LONG = PLANK.east - PLANK.west;
const WIDE = PLANK.south - PLANK.north;
/** Spessore dell'asse, e quanto si alza girando attorno al suo capo di ponente. */
const THICK = 0.08;
const RAISED = 1.12;
const MOTES = 14;

/** Dove sono i chiodi disegnati nella texture delle assi, che si ripete ogni quattro metri: riga e colonne, in pixel. */
const NAILS: readonly (readonly [rows: readonly [number, number], columns: readonly number[]])[] = [
  [[2, 11], [14, 19, 52, 57, 101, 106]],
  [[18, 25], [11, 16, 61, 66, 106, 111]],
  [[32, 43], [13, 18, 65, 70, 108, 113]],
  [[50, 57], [13, 18, 64, 69, 100, 105]],
  [[64, 73], [0, 45, 50, 87, 92, 123]],
  [[80, 85], [37, 42, 75, 80, 117, 122]],
  [[92, 103], [2, 7, 50, 55, 88, 93]],
  [[110, 123], [17, 22, 67, 72, 93, 98]],
];
/** Gli errori messi apposta: i test li hanno presi tutti. */
const CAUGHT = 47;
/** Da dove si guarda, in piano. Si devono poter contare tutti: valgono solo i chiodi che cadono nel campo, né sotto i piedi né dietro la scheda. */
const EYE = [-19.1, -23.65] as const;
const FEET = -21.5;
const VIEW = 0.46;

/** Quanta luce prendono i bordi dell'asse, dal perno alla punta. */
const EDGE = [5, 3.4, 2.4, 1.7, 1.3] as const;
/** Le punte di quarzo che si vedono nel buco: posto, quota sotto le assi, grossezza, pendenza. */
const TIPS: readonly (readonly [dx: number, dz: number, top: number, radius: number, lean: number])[] = [
  [-0.42, -0.1, -0.62, 0.2, 0.08],
  [-0.12, 0.16, -0.95, 0.16, -0.14],
  [-0.66, 0.2, -1.05, 0.15, 0.2],
  [0.18, -0.2, -1.25, 0.17, -0.1],
];

/** La campanella d'allarme, appesa al lampione verso cui si cammina. */
const [POST_X, , POST_Z] = onBridge(-15, 0, RAIL);
const BELL = new THREE.Vector3(POST_X + 0.34, FLOOR + 1.62, POST_Z + 0.62);
/** Metri che l'allarme fa in un secondo, dove trova la campanella, dove finisce. */
const SPEED = 5.5;
const AT_BELL = Math.hypot(BELL.x - MIDDLE.x, BELL.z - MIDDLE.z);
const FAR = AT_BELL + 1;

/** I 47 chiodi più vicini all'asse: posto e distanza dal buco. Sono quelli già disegnati, qui si accendono. */
function nearestNails(): Float32Array {
  const all: [x: number, z: number, away: number][] = [];
  for (let tx = -8; tx <= -4; tx++) {
    for (let tz = -7; tz <= -5; tz++) {
      for (const [rows, columns] of NAILS) {
        for (const r of rows) {
          for (const c of columns) {
            const [x, z] = [tx * 4 + (c + 1) / 32, tz * 4 + 4 - (r + 1) / 32];
            const isOnPlank = x > PLANK.west && x < PLANK.east && z > PLANK.north && z < PLANK.south;
            const isInView = x < FEET && Math.abs(z - EYE[1]) < (EYE[0] - x) * VIEW && Math.abs(z - BRIDGE.z) < 2.3;
            if (!isOnPlank && isInView) all.push([x, z, Math.hypot(x - MIDDLE.x, z - MIDDLE.z)]);
          }
        }
      }
    }
  }
  all.sort((a, b) => a[2] - b[2]);
  return Float32Array.from(all.slice(0, CAUGHT).flatMap(([x, z, away]) => [x, FLOOR + 0.03, z, away]));
}

export class Asse implements Corner {
  readonly group = new THREE.Group();
  readonly touches: readonly Touch[];
  readonly marks = { riga: [[MIDDLE.x - 0.2, FLOOR + 1.95, MIDDLE.z] as const] };
  private readonly plank: THREE.Mesh;
  private readonly bell: THREE.Mesh;
  /** Ciò che esiste solo mentre l'asse è alzata. */
  private readonly below = new THREE.Group();
  private readonly lift = new Spring({ stiffness: 130, damping: 10 }, 0);
  private readonly swing = new Spring({ stiffness: 70, damping: 1.1 }, 0);
  /** Quanta luce sale dal buco, 0-1. */
  private readonly open = uniform(0);
  /** Metri a cui è arrivato l'allarme: ogni chiodo che incontra si accende. */
  private readonly alarm = uniform(-1);
  private readonly arrival = new Arrival('riga');
  private isOut = false;
  /** Ricadendo rimbalza una volta sola. */
  private hasBounced = false;

  constructor(private readonly tools: Tools) {
    const { keep, reducedMotion, stage } = tools;
    this.plank = new THREE.Mesh(keep(board()), stage);
    this.plank.position.set(PLANK.west, FLOOR, MIDDLE.z);

    const bracket = new Heap();
    bracket.bar('ferro', [POST_X, BELL.y + 0.05, POST_Z], [BELL.x, BELL.y + 0.05, BELL.z], 0.05, { part: 3 });
    bracket.bar('ferro', [POST_X, BELL.y - 0.4, POST_Z], [POST_X + 0.2, BELL.y + 0.02, POST_Z + 0.38], 0.04, { part: 3 });
    const small = new Heap();
    small.lathe('ottone', [[0.3, -0.52], [0.325, -0.48], [0.26, -0.34], [0.2, -0.16], [0.15, -0.03], [0, 0.02]], 12, { isSmooth: true, part: 7 });
    small.lathe('ferro', [[0, -0.66], [0.07, -0.6], [0.04, -0.46], [0.03, -0.1]], 6, { part: 3 });
    this.bell = new THREE.Mesh(keep(small.merge()), stage);
    this.bell.position.copy(BELL);

    // La luce è forte vicino al perno e si perde verso la punta; attorno al buco sborda appena sulle assi.
    const under = this.lit(new THREE.PlaneGeometry(LONG, WIDE - 0.08).rotateX(Math.PI / 2), uv().x.oneMinus().pow(1.6).mul(0.8).add(0.06) as unknown as FloatNode);
    under.position.set(LONG / 2, -THICK - 0.006, 0);
    this.plank.add(under);
    const spill = 0.42;
    const past = length(max(abs(uv().sub(0.5)).mul(vec2(LONG + spill * 2, WIDE + spill * 2)).sub(vec2(LONG / 2, WIDE / 2)), 0));
    const around = this.lit(
      new THREE.PlaneGeometry(LONG + spill * 2, WIDE + spill * 2).rotateX(-Math.PI / 2),
      smoothstep(spill, 0, past).pow(2).mul(0.5).mul(step(0.004, past)) as unknown as FloatNode,
    );
    around.position.set(MIDDLE.x, FLOOR + 0.012, MIDDLE.z);
    this.below.add(new THREE.Mesh(keep(depths()), stage), around);
    if (!reducedMotion) this.below.add(this.motes());
    this.group.add(this.plank, new THREE.Mesh(keep(bracket.merge()), stage), this.bell, this.studs(), this.below);
    this.below.visible = false;
    const at = new THREE.Vector3(MIDDLE.x - 0.2, FLOOR + 0.5, MIDDLE.z);
    this.touches = [{ id: 'asse', label: "Togli l'asse", at, radius: 0.95, act: () => this.turn(!this.isOut) }];
  }

  /** Ogni chiodo acceso è un punto di almeno due pixel, anche in fondo: devono essere 47 davvero. */
  private studs(): THREE.Sprite {
    const { keep, sparks } = this.tools;
    const nail = instancedBufferAttribute(new THREE.InstancedBufferAttribute(nearestNails(), 4), 'vec4') as unknown as Vec4Node;
    const near = distance(nail.xyz, cameraPosition);
    const material = keep(new THREE.SpriteNodeMaterial());
    material.positionNode = nail.xyz;
    material.scaleNode = max(float(0.075), near.mul(sparks.pixel).mul(2.3));
    material.maskNode = step(nail.w, this.alarm).greaterThan(0.5) as unknown as typeof material.maskNode;
    // L'allarme è appena passato: il chiodo è bianco, poi resta d'oro.
    const isFresh = step(this.alarm, nail.w.add(0.9));
    material.colorNode = vec4(mix(hex('#F3E08E'), hex('#FFFFFF'), isFresh).mul(HOT), 1);
    const studs = new THREE.Sprite(material);
    studs.count = CAUGHT;
    studs.frustumCulled = false;
    return studs;
  }

  /** Una superficie accesa dal quarzo: il retino la copre dove `strength` lo dice, e il verde schiarisce con la luce. */
  private lit(geometry: THREE.BufferGeometry, strength: FloatNode): THREE.Mesh {
    const { keep } = this.tools;
    const material = keep(new THREE.MeshBasicNodeMaterial());
    material.maskNode = step(bayer(), strength.mul(this.open)).greaterThan(0.5) as unknown as typeof material.maskNode;
    material.colorNode = vec4(paint('verderame', strength.mul(0.5).add(0.45) as unknown as FloatNode), 1);
    return new THREE.Mesh(keep(geometry), material);
  }

  /** Il pulviscolo che sale dal buco nella luce, a scatti. */
  private motes(): THREE.Sprite {
    const { keep, sparks, time } = this.tools;
    const random = dice(47);
    const seeds = Array.from({ length: MOTES }, () => [PLANK.west + random() * LONG, PLANK.north + random() * WIDE, random(), 0.16 + random() * 0.2]);
    const seed = instancedBufferAttribute(new THREE.InstancedBufferAttribute(Float32Array.from(seeds.flat()), 4), 'vec4') as unknown as Vec4Node;
    const rise = fract(floor(time.mul(12)).div(12).mul(seed.w).add(seed.z));
    const at = vec3(seed.x, rise.mul(1.7).add(FLOOR - 0.3), seed.y);
    const material = keep(new THREE.SpriteNodeMaterial());
    material.positionNode = at;
    material.scaleNode = distance(at, cameraPosition).mul(sparks.pixel).mul(step(rise, this.open)).mul(step(rise, 0.55).add(1));
    material.colorNode = vec4(mix(hex('#8AE8D8'), hex('#1F8A85'), step(0.6, rise)), 1);
    const motes = new THREE.Sprite(material);
    motes.count = MOTES;
    motes.frustumCulled = false;
    return motes;
  }

  private turn(isOut: boolean): void {
    const { emit, reducedMotion } = this.tools;
    this.isOut = isOut;
    this.hasBounced = false;
    this.lift.target = isOut ? 1 : 0;
    this.touches[0]!.label = isOut ? "Rimetti l'asse" : "Togli l'asse";
    emit({ type: 'sfx', id: 'plate_slide', gain: 0.6, rate: isOut ? 0.8 : 1.05 });
    if (!reducedMotion) return;
    // Col movimento ridotto sono due fermi immagine: l'asse tolta con i chiodi accesi, o tutto al suo posto.
    this.lift.snap(this.lift.target);
    this.alarm.value = isOut ? FAR : -1;
  }

  /** L'allarme cammina sulle assi; quando arriva al lampione suona la campanella. */
  private spread(dt: number): void {
    const { alarm } = this;
    const before = alarm.value;
    alarm.value = this.isOut ? Math.min(FAR, before + dt * SPEED) : Math.max(-1, before - dt * SPEED * 4);
    if (before >= AT_BELL || alarm.value < AT_BELL) return;
    this.swing.kick(6.5);
    this.tools.emit({ type: 'sfx', id: 'medal_ring', gain: 0.6, rate: 1.35 });
  }

  /** Ricade al suo posto: un colpo secco, un po' di polvere e un rimbalzo piccolo. */
  private land(): void {
    const { lift, tools } = this;
    lift.snap(0);
    if (this.hasBounced) return;
    this.hasBounced = true;
    lift.kick(1.6);
    tools.emit({ type: 'sfx', id: 'wood_block', gain: 0.7, rate: 0.8 });
    tools.sparks.spray(MIDDLE, 16, { kind: 'dust', speed: 0.5, lift: 0.7, spread: [0.8, 0.02, 0.3] });
  }

  update(frame: WorldFrame): void {
    const { dt, reducedMotion } = frame;
    const weight = frame.shot('riga');
    if (this.arrival.check(frame) && !this.isOut) this.turn(true);
    // Chi se ne va lascia il ponte intero.
    if (weight < 0.02 && (this.isOut || this.lift.value !== 0)) this.close();
    if (!reducedMotion) this.spread(dt);
    this.lift.step(dt);
    if (!this.isOut && this.lift.value < 0 && this.lift.velocity < 0) this.land();
    this.swing.step(dt);
    this.open.value = Math.min(1, Math.max(0, this.lift.value * 1.3));
    this.below.visible = this.lift.value > 0;
    this.plank.rotation.z = Math.max(0, this.lift.value) * RAISED;
    this.bell.rotation.x = this.swing.value * 0.5;
  }

  private close(): void {
    this.isOut = false;
    this.alarm.value = -1;
    this.lift.snap(0);
    this.swing.snap(0);
    this.touches[0]!.label = "Togli l'asse";
  }

  reset(): void {
    this.close();
  }
}

/** L'asse, con il perno nel suo capo di ponente. Le coordinate della venatura restano quelle dell'impalcato: chiusa, non si distingue dalle altre. */
function board(): THREE.BufferGeometry {
  const heap = new Heap();
  const { x, z } = MIDDLE;
  heap.box('assi', [x, FLOOR - THICK / 2, z], [LONG, THICK, WIDE], { grain: 'x' });
  // Sotto: i bordi presi dalla luce, sempre meno verso la punta, e i chiodi strappati con la punta fuori.
  const under = FLOOR - THICK - 0.006;
  EDGE.forEach((shade, i) => {
    const middle = PLANK.west + (LONG * (i + 0.5)) / EDGE.length;
    for (const side of [-1, 1]) heap.box('verderame', [middle, under, z + side * (WIDE / 2 - 0.018)], [LONG / EDGE.length, 0.02, 0.036], { shade });
  });
  heap.box('verderame', [PLANK.east - 0.018, under, z], [0.036, 0.02, WIDE], { shade: EDGE.at(-1) });
  for (const dx of [0.12, LONG - 0.14]) for (const dz of [-0.15, 0.15]) heap.box('acciaio', [PLANK.west + dx, under - 0.07, z + dz], [0.035, 0.15, 0.035]);
  return heap.merge().translate(-PLANK.west, -FLOOR, -z);
}

/** Dentro il buco: il taglio illuminato da sotto e le punte del quarzo cresciuto fra le pile. */
function depths(): THREE.BufferGeometry {
  const heap = new Heap();
  const { x, z } = MIDDLE;
  for (const side of [-1, 1]) heap.box('verderame', [x, FLOOR - 0.07, z + side * (WIDE / 2 - 0.012)], [LONG, 0.06, 0.024], { shade: 3.4 });
  heap.box('verderame', [PLANK.west + 0.012, FLOOR - 0.07, z], [0.024, 0.06, WIDE], { shade: 4 });
  TIPS.forEach(([dx, dz, top, radius, lean], i) => {
    const tip = [[radius * 0.8, top - 4], [radius, top - 0.55], [0, top]] as const;
    heap.lathe('verderame', tip, 6, { at: [x + dx, FLOOR, z + dz], turn: [lean, i, lean * 0.6], part: 1 + i, shade: 3.4 });
  });
  return heap.merge();
}
