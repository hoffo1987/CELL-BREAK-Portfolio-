import * as THREE from 'three/webgpu';
import { attribute, cross, floor, fract, min, mix, normalize, positionLocal, uniformArray, vec3 } from 'three/tsl';
import type { SolarisState } from '../../engine/artifacts/createSolaris';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { FloatNode, Vec3Node, WorldFrame } from '../../engine/worlds/types';
import { Heap } from './heap';
import type { RowName } from './pixel';
import type { Tools } from './posto';

/**
 * La fune della campana. Un braccio di legno imbullonato al giogo, una corda di nodi con il suo peso, la presa di lana a righe.
 * La campana è una massa: la mano scende e lei arriva dopo; lasciandola torna indietro e batte passando dal centro, tanto più forte quanto si è tirato.
 */

const NODES = 16;
const LENGTH = 2.85;
const LINK = LENGTH / (NODES - 1);
/** Dove comincia e finisce la presa, in nodi. */
const GRIP = [8.6, 12] as const;
/** Capo del braccio, dall'asse di oscillazione. */
const END = new THREE.Vector3(2.2, 0.06, 0.32);
/** Di quanto si scosta verso destra nella vista smontata, in metri. */
const ASIDE = 0.8;
/** La stessa molla con cui oscilla la campana nell'oggetto: i due moti si sommano come se fossero uno solo. */
const STIFFNESS = 24;
const DAMPING = 0.85;
/** Spinta che l'oggetto dà alla campana quando suona, e quando è ancora muta: qui si conta solo ciò che avanza. */
const KICK = { voiced: 1.9, mute: 0.9 };
/** Quanto si riesce a tirare per ogni metro di fune, e fin dove arriva il braccio. */
const TUG = 20;
const LIMIT = -0.42;
const STEP = 1 / 240;
/** Per ogni passo: quanto resta della velocità e quanto si cade. */
const AIR = 0.9965;
const FALL = 11 * STEP * STEP;

export class Corda {
  readonly group = new THREE.Group();
  /** Quanto la mano ha già portato giù il braccio, 0-1. */
  strain = 0;
  private readonly arm: THREE.Mesh;
  private readonly nodes = Array.from({ length: NODES }, () => new THREE.Vector4(0, 0, END.z, 0));
  /** x e y di ogni nodo adesso e un passo fa: la corda sta in un piano, alla profondità del capo del braccio. */
  private readonly now = new Float32Array(NODES * 2);
  private readonly past = new Float32Array(NODES * 2);
  /** Capo del braccio adesso. */
  private readonly anchor = new THREE.Vector3();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly hand = new THREE.Vector3();
  private readonly hit = new THREE.Vector3();
  private readonly offset = new THREE.Vector2();
  private readonly wraps: readonly THREE.Object3D[];
  private readonly beam: THREE.Object3D;
  private readonly bell: THREE.Object3D;
  private readonly tongue: THREE.Object3D;
  private nearest = 0;
  /** Dove sta davvero la mano sulla fune tesa: quella del puntatore può scappare più in basso. */
  private readonly grip = new THREE.Vector2();
  private angle = 0;
  private spin = 0;
  private held = -1;
  private armed = 0;
  private carry = 0;
  private isLaid = false;
  /** Un tocco senza tirare: ci pensa la fune, per un attimo. */
  private tug = 0;
  private hasCreaked = false;

  constructor(
    private readonly tools: Tools,
    private readonly rig: ArtifactRig,
    private readonly state: SolarisState,
    /** La campana ha battuto: quanto forte, 0-1, e se ha una voce. */
    private readonly onStrike: (power: number, hasVoice: boolean) => void,
  ) {
    const { keep, stage, shaped } = tools;
    const find = (name: string): THREE.Object3D => rig.root.getObjectByName(name)!;
    this.beam = find('trave');
    this.tongue = find('lingua');
    this.bell = find('grande');
    this.wraps = [find('giro-1'), find('giro-2'), find('giro-3')];

    const arm = new Heap();
    const part = 5;
    arm.box('assi', [1.32, 0.17, END.z], [2, 0.15, 0.13], { part });
    for (const x of [0.46, 0.8]) arm.box('ferro', [x, 0.17, END.z - 0.02], [0.1, 0.24, 0.2], { part: 3 });
    arm.box('ferro', [END.x, 0.17, END.z], [0.09, 0.21, 0.18], { part: 3 });
    arm.lathe('ottone', [[0, -0.05], [0.055, -0.03], [0.055, 0.03], [0, 0.05]], 8, { at: [END.x + 0.13, 0.17, END.z], turn: [0, 0, Math.PI / 2], part: 7 });
    this.arm = new THREE.Mesh(keep(arm.merge()), stage);
    this.arm.matrixAutoUpdate = false;

    const spots = uniformArray(this.nodes, 'vec4');
    const along = attribute<'float'>('aAlong', 'float') as unknown as FloatNode;
    const node = (i: FloatNode): Vec3Node => (spots.element(min(i, NODES - 1).toInt()) as unknown as THREE.Node<'vec4'>).xyz as unknown as Vec3Node;
    const from = node(floor(along) as unknown as FloatNode);
    const to = node(floor(along).add(1) as unknown as FloatNode);
    const run = normalize(to.sub(from).add(vec3(0, -0.0001, 0)));
    const across = normalize(cross(run, vec3(0, 0, 1)));
    const shape = mix(from, to, fract(along)).add(across.mul(positionLocal.x)).add(vec3(0, 0, positionLocal.z)).add(run.mul(positionLocal.y));
    const rope = new THREE.Mesh(keep(braid()), keep(shaped(shape as unknown as Vec3Node)));
    rope.frustumCulled = false;
    this.group.add(this.arm, rope);
  }

  /** Il nodo più vicino al raggio e la sua distanza, in quote del raggio di presa: sotto 1 la si afferra. */
  near(ray: THREE.Ray, finger: number): number {
    let best = Infinity;
    for (let i = 3; i < NODES; i++) {
      this.hit.set(this.now[i * 2]!, this.now[i * 2 + 1]!, this.anchor.z);
      const isGrip = i >= GRIP[0] && i <= GRIP[1] + 0.5;
      const size = Math.max(isGrip ? 0.3 : 0.17, ray.origin.distanceTo(this.hit) * finger);
      const away = ray.distanceToPoint(this.hit) / size;
      if (away >= best) continue;
      best = away;
      this.nearest = i;
    }
    return best;
  }

  grab(ray: THREE.Ray): void {
    if (!this.reach(ray)) return;
    this.held = Math.max(4, this.nearest);
    this.offset.set(this.now[this.held * 2]! - this.hit.x, this.now[this.held * 2 + 1]! - this.hit.y);
    this.hand.copy(this.hit);
    this.hasCreaked = false;
    this.tug = 0;
    this.tools.emit({ type: 'sfx', id: 'paper_slide', gain: 0.28, rate: 1.5 });
  }

  drag(ray: THREE.Ray): void {
    if (this.held >= 0 && this.reach(ray)) this.hand.copy(this.hit);
  }

  release(isTap: boolean): void {
    if (this.held < 0) return;
    this.held = -1;
    if (this.tools.reducedMotion) {
      if (isTap || this.strain > 0.2) this.rig.onControl('la', 'down');
      return;
    }
    if (isTap) this.tug = 0.34;
    else this.letGo();
  }

  /** Lasciata andare: se si è tirato abbastanza, al passaggio dal centro batte. */
  private letGo(): void {
    this.armed = -this.angle > 0.07 ? -this.angle : 0;
  }

  /** Una mano le è passata addosso, o un filo di vento. */
  nudge(power = 1): void {
    if (this.held >= 0 || this.tools.reducedMotion) return;
    for (let i = 5; i < NODES; i++) this.past[i * 2] = this.past[i * 2]! - 0.0012 * power * (i / NODES);
  }

  /** Dov'è adesso la presa di lana. */
  get sally(): THREE.Vector3 {
    const i = Math.round((GRIP[0] + GRIP[1]) / 2) * 2;
    return this.hit.set(this.now[i]!, this.now[i + 1]!, this.anchor.z);
  }

  private reach(ray: THREE.Ray): boolean {
    this.plane.constant = -this.anchor.z;
    return ray.intersectPlane(this.plane, this.hit) !== null;
  }

  /** Va chiamata dopo l'oggetto: aggiunge la spinta della mano ai pezzi che lui ha appena messo in posa. */
  update({ dt, explode, reducedMotion }: WorldFrame): void {
    const { anchor, arm, beam, nodes, now } = this;
    this.carry = Math.min(0.1, this.carry + dt);
    // Smontando, il braccio si stacca dal giogo e porta la fune di lato: se no passerebbe davanti al Sol e in mezzo al panno.
    const aside = Math.max(0, explode) * ASIDE;
    beam.updateWorldMatrix(true, false);
    this.findAnchor(aside);
    // Col movimento ridotto la fune si muove solo in mano: per il resto pende dritta e ferma.
    if (!this.isLaid || (reducedMotion && this.held < 0)) this.lay();
    while (this.carry >= STEP) {
      this.carry -= STEP;
      this.swing();
      this.findAnchor(aside);
      this.pull();
    }
    if (!reducedMotion) this.pose();
    beam.updateWorldMatrix(true, false);
    arm.matrix.copy(beam.matrixWorld);
    arm.matrix.elements[12]! += aside;
    for (let i = 0; i < NODES; i++) nodes[i]!.set(now[i * 2]!, now[i * 2 + 1]!, anchor.z, 0);
  }

  /** Dove la mano ha portato il capo del braccio. Col movimento ridotto il braccio non si china, e la fune gli resta attaccata. */
  private findAnchor(aside: number): void {
    const { anchor, beam, tools } = this;
    const angle = tools.reducedMotion ? 0 : this.angle;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    anchor.set(END.x * cos - END.y * sin, END.x * sin + END.y * cos, END.z).applyMatrix4(beam.matrixWorld);
    anchor.x += aside;
  }

  /** Quanto la mano tira la fune oltre la sua lunghezza, in metri. */
  private taut(): number {
    const { grip, hand, held, offset, anchor } = this;
    if (held < 0) return 0;
    grip.set(hand.x + offset.x, hand.y + offset.y);
    const dx = grip.x - anchor.x;
    const dy = grip.y - anchor.y;
    const away = Math.hypot(dx, dy);
    const rest = held * LINK;
    // La mano può scappare avanti: la fune no.
    if (away > rest) grip.set(anchor.x + (dx / away) * rest, anchor.y + (dy / away) * rest);
    return Math.max(0, away - rest);
  }

  private swing(): void {
    const isHeld = this.held >= 0;
    let force = TUG * Math.min(1.6, this.taut());
    if (this.tug > 0) {
      this.tug -= STEP;
      force = 11;
      if (this.tug <= 0) this.letGo();
    }
    const before = this.angle;
    this.spin += (-STIFFNESS * this.angle - (DAMPING + (isHeld ? 5 : 0)) * this.spin - force) * STEP;
    this.angle += this.spin * STEP;
    if (this.angle < LIMIT) {
      this.angle = LIMIT;
      this.spin = Math.max(0, this.spin);
    }
    this.strain = Math.max(0, this.angle / LIMIT);
    if (!this.hasCreaked && this.angle < -0.1) {
      this.hasCreaked = true;
      this.tools.emit({ type: 'sfx', id: 'wood_block', gain: 0.26, rate: 0.42 });
    }
    if (this.armed > 0 && before < 0 && this.angle >= 0) this.strike();
    if (Math.abs(this.angle) + Math.abs(this.spin) < 1e-4 && force === 0) this.angle = this.spin = 0;
  }

  private strike(): void {
    const power = Math.min(1, this.armed / 0.32);
    this.armed = 0;
    this.hasCreaked = false;
    const { strikes } = this.state;
    this.rig.onControl('la', 'down');
    const hasVoice = this.state.strikes !== strikes;
    this.spin -= hasVoice ? KICK.voiced : KICK.mute;
    this.onStrike(power, hasVoice);
  }

  /** Verlet: gravità, attrito dell'aria, lunghezza fissa fra un nodo e l'altro. */
  private pull(): void {
    const { now, past, anchor, held, grip } = this;
    const isPinned = held >= 0;
    if (isPinned) this.taut();
    for (let k = 2; k < now.length; k++) {
      const moved = (now[k]! - past[k]!) * AIR;
      past[k] = now[k]!;
      now[k] = now[k]! + moved - (k % 2 === 1 ? FALL : 0);
    }
    for (let pass = 0; pass < 10; pass++) {
      now[0] = anchor.x;
      now[1] = anchor.y;
      if (isPinned) {
        now[held * 2] = grip.x;
        now[held * 2 + 1] = grip.y;
      }
      for (let i = 0; i < NODES - 1; i++) {
        const a = i * 2;
        const b = a + 2;
        const dx = now[b]! - now[a]!;
        const dy = now[b + 1]! - now[a + 1]!;
        const away = Math.hypot(dx, dy) || 1e-5;
        // Un nodo tenuto fermo non si sposta: la correzione va tutta all'altro.
        const isFirst = i === 0 || (isPinned && i === held);
        const isSecond = isPinned && i + 1 === held;
        const off = (away - LINK) / away / (isFirst || isSecond ? 1 : 2);
        if (!isFirst) {
          now[a] = now[a]! + dx * off;
          now[a + 1] = now[a + 1]! + dy * off;
        }
        if (isSecond) continue;
        now[b] = now[b]! - dx * off;
        now[b + 1] = now[b + 1]! - dy * off;
      }
    }
  }

  private lay(): void {
    for (let i = 0; i < NODES; i++) {
      this.now[i * 2] = this.past[i * 2] = this.anchor.x;
      this.now[i * 2 + 1] = this.past[i * 2 + 1] = this.anchor.y - i * LINK;
    }
    this.isLaid = true;
  }

  private pose(): void {
    const { angle, beam, bell, tongue, wraps } = this;
    if (angle === 0) return;
    beam.rotation.z += angle;
    bell.rotation.z += angle;
    // Il panno segue finché è ancora attorno alla campana: cadendo si schiaccia, e da lì si capisce a che punto è.
    for (const band of wraps) turnBy(band, angle * Math.max(0, 1 - ((1 - band.scale.y) / 0.6) * 2.5), 0);
    turnBy(tongue, angle * THREE.MathUtils.clamp((tongue.position.y + 1.3) / 1.5, 0, 1), 1.3);
  }

  reset(): void {
    this.held = -1;
    this.angle = this.spin = this.armed = this.tug = this.strain = 0;
    this.isLaid = false;
  }
}

/** Gira un pezzo attorno all'asse di oscillazione, che nel suo gruppo sta a quota `pivot`. */
function turnBy(object: THREE.Object3D, angle: number, pivot: number): void {
  if (angle === 0) return;
  const { x, y } = object.position;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  object.position.x = x * cos - (y - pivot) * sin;
  object.position.y = pivot + x * sin + (y - pivot) * cos;
  object.rotation.z += angle;
}

/** Un giro di trefolo. */
interface Ply {
  radius: number;
  ramp: RowName;
  shade: number;
  part: number;
}

/** La corda come tubo: ogni anello sa a che nodo sta. Canapa ritorta, presa a righe blu, nodo in fondo. */
function braid(): THREE.BufferGeometry {
  const heap = new Heap();
  const along: number[] = [];
  const last = NODES - 1.02;
  const [top, foot] = GRIP;
  const tube = (from: number, to: number, count: number, look: (t: number, i: number) => Ply): void => {
    for (let i = 0; i < count; i++) {
      const [a, b] = [from + ((to - from) * i) / count, from + ((to - from) * (i + 1)) / count];
      const { ramp, shade, part } = look((a + b) / 2, i);
      const [ra, rb] = [look(a, i).radius, look(b, i).radius];
      const spots: number[] = [];
      for (let side = 0; side < 6; side++) {
        const [p, q] = [(side / 6) * Math.PI * 2, ((side + 1) / 6) * Math.PI * 2];
        const corner = (angle: number, radius: number): [number, number, number] => [Math.cos(angle) * radius, 0, Math.sin(angle) * radius];
        spots.push(...corner(p, ra), ...corner(q, ra), ...corner(p, rb), ...corner(q, ra), ...corner(q, rb), ...corner(p, rb));
        along.push(a, a, b, a, b, b);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
      // Le facce guardano in fuori: la normale è quella dell'anello, la corda quasi non si piega.
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(spots.map((v, k) => (k % 3 === 1 ? 0 : v / Math.hypot(spots[k - (k % 3)]!, spots[k - (k % 3) + 2]!))), 3));
      heap.add(ramp, geometry, { part, shade });
    }
  };
  const hemp = (_: number, i: number): Ply => ({ radius: 0.03, ramp: 'carta', shade: i % 2 === 0 ? 0.62 : 0.88, part: 3 });
  tube(0, top, 34, hemp);
  tube(top, foot, 10, (t, i) => {
    const middle = Math.min(1, Math.max(0, (t - top) / (foot - top)));
    const isBlue = i % 2 === 0;
    return { radius: 0.05 + 0.034 * Math.sin(middle * Math.PI) ** 0.5, ramp: isBlue ? 'cobalto' : 'carta', shade: isBlue ? 1.5 : 1.25, part: 6 };
  });
  tube(foot, last - 0.5, 10, hemp);
  tube(last - 0.5, last, 3, (t) => ({ radius: t < last - 0.45 || t > last - 0.05 ? 0.03 : 0.062, ramp: 'carta', shade: 0.8, part: 7 }));
  const merged = heap.merge();
  merged.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
  return merged;
}
