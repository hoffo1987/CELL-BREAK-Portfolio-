import * as THREE from 'three/webgpu';
import type { WorldFrame } from '../../engine/worlds/types';
import { freeArea } from '../freeArea';
import { Heap, type Triple } from './heap';
import { BRIDGE, FLOOR, onBridge, RAIL } from './ponte';
import type { Corner, Tools, Touch } from './posto';

/**
 * Il corvo. Sta appollaiato sulla campana muta; quando si legge accompagna chi cammina, posandosi un attimo dopo che ci si è fermati,
 * e se lo si tocca vola via e torna. Si muove a dodici pose al secondo, come uno sprite.
 */

/** Dove si posa, da che parte guarda (0 = verso sud, positivo = a levante) e, se conta, da dove arriva. `''` è il riposo. */
const PERCHES: Readonly<Record<string, readonly [at: Triple, facing: number, from?: Triple]>> = {
  '': [[0.3, 1.86, 0], -1.15],
  libro: [[8.42, -0.63, -2.32], -0.5],
  ordito: [[13.7, FLOOR + 0.66, 1.5], 1.2],
  // Arriva di fianco: dall'alto passerebbe davanti alla faccia del Campanaro.
  campanaro: [[16.68, FLOOR + 1.25, BRIDGE.z - 3], -2.1, [20, 0.4, -25]],
  minuti: [onBridge(3.4, 3.04, RAIL), -0.7],
  // Fuori dal cono dei chiodi: si devono poter contare tutti.
  riga: [[-22.35, FLOOR, -21.97], 3.15],
  parole: [[-27.3, FLOOR + 3.13, -26.32], -0.6],
  // Sulla trave dell'ultima campana, sopra il disco della luna: prima di posarsi le passa davanti.
  voltati: [onBridge(-18, 5.52, -1), 0.15, [-20, 4.6, -18.6]],
  manca: [[-35.25, FLOOR, -22.9], -1.5],
};
/**
 * Il giro di quando si spaventa, misurato sull'inquadratura perché si veda per intero: quanto di lato dal posatoio e a che altezza, in parti
 * dello spazio libero, e quante volte più lontano.
 */
const LAP: readonly Triple[] = [[0.3, 0.72, 1.12], [0.05, 0.86, 1.5], [-0.28, 0.8, 1.22]];
const LAP_TIME = 3.2;
/** Il posto sul giogo, dall'asse di oscillazione. */
const ON_YOKE: Triple = [0.3, 0.56, 0];
/** Quanto si tiene lontano dai bordi. */
const EDGE = 0.1;
const FRAMES = 12;

export class Corvo implements Corner {
  readonly group = new THREE.Group();
  readonly touches: readonly Touch[];
  private readonly body = new THREE.Group();
  private readonly head: THREE.Mesh;
  private readonly wings: { inner: THREE.Group; outer: THREE.Group; side: number }[];
  private readonly folded: THREE.Mesh;
  private readonly at = new THREE.Vector3();
  private readonly from = new THREE.Vector3();
  private readonly over = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly next = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private perch = '';
  private facing = PERCHES['']![1];
  /** Avanzamento del volo, 0-1; -1 = posato. */
  private flight = -1;
  private span = 1;
  private clock = 0;
  private isFrightened = false;
  /** Il giro parte e torna al posatoio. */
  private readonly lap = new THREE.CatmullRomCurve3([this.to, ...LAP.map(() => new THREE.Vector3())], true);
  /** In curva si inclina da questa parte. */
  private bank = 0;
  private hop = 0;
  /** L'ultima posa cambiata, contando a dodici al secondo. */
  private last = 0;

  constructor(
    private readonly tools: Tools,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly yoke: THREE.Object3D,
  ) {
    const { keep, stage, emit } = tools;
    const mesh = (build: (heap: Heap) => void): THREE.Mesh => {
      const heap = new Heap();
      build(heap);
      return new THREE.Mesh(keep(heap.merge()), stage);
    };
    // Becco verso +z. Alto trentacinque centimetri: a riposo sono una quindicina di pixel.
    const trunk = mesh((heap) => {
      const place = { part: 1, isSmooth: true, turn: [1.02, 0, 0] as const };
      heap.lathe('ferro', [[0, -0.2], [0.05, -0.17], [0.1, -0.06], [0.105, 0.04], [0.07, 0.15], [0, 0.21]], 8, { ...place, at: [0, 0.17, 0], shade: 0.7 });
      const tail = [[-0.03, 0], [0.03, 0], [0.06, 0.2], [0.035, 0.235], [0, 0.215], [-0.035, 0.235], [-0.06, 0.2]] as const;
      heap.slab('ferro', tail, 0.024, { at: [0, 0.15, -0.14], turn: [-Math.PI / 2 - 0.3, 0, 0], part: 1, shade: 0.5 });
      for (const x of [-0.035, 0.035]) heap.box('ottoneScuro', [x, 0.03, 0.02], [0.018, 0.08, 0.018], { shade: 1.2 });
    });
    this.folded = mesh((heap) => {
      // Le ali chiuse scendono a punta verso la coda, con le copritrici più chiare sopra.
      const wing = [[0.09, 0.24], [0.05, 0.29], [-0.05, 0.27], [-0.2, 0.17], [-0.34, 0.06], [-0.2, 0.085], [-0.1, 0.1], [0, 0.13], [0.07, 0.18]] as const;
      const covert = [[0.085, 0.235], [0.045, 0.28], [-0.05, 0.262], [-0.13, 0.19], [-0.03, 0.165], [0.06, 0.19]] as const;
      for (const side of [-1, 1]) {
        const place = { turn: [0, -Math.PI / 2, 0] as const, part: 2 };
        heap.slab('ferro', wing, 0.02, { ...place, at: [side * 0.1 + 0.01, 0, 0], shade: 0.62 });
        heap.slab('ferro', covert, 0.02, { ...place, at: [side * 0.112 + 0.01, 0, 0], shade: 0.95 });
      }
    });
    this.head = mesh((heap) => {
      heap.lathe('ferro', [[0, -0.08], [0.06, -0.05], [0.072, 0.01], [0.05, 0.06], [0, 0.08]], 8, { part: 1, isSmooth: true, shade: 0.85 });
      heap.box('ottoneScuro', [0, -0.005, 0.1], [0.032, 0.035, 0.11], { part: 3, shade: 1.3 });
      for (const x of [-0.055, 0.055]) heap.box('brace', [x, 0.02, 0.038], [0.02, 0.024, 0.024], { shade: 0 });
    });
    this.head.position.set(0, 0.31, 0.1);
    this.wings = [-1, 1].map((side) => {
      const inner = new THREE.Group();
      const outer = new THREE.Group();
      inner.position.set(side * 0.07, 0.22, 0.02);
      outer.position.set(side * 0.26, 0, 0);
      const feathers = (outline: readonly (readonly [out: number, back: number])[], shade: number): THREE.Mesh =>
        mesh((heap) => heap.slab('ferro', outline.map(([out, back]) => [side * out, back] as const), 0.02, { turn: [-Math.PI / 2, 0, 0], part: 2, shade }));
      inner.add(feathers([[0, 0.09], [0.27, 0.11], [0.27, -0.13], [0, -0.1]], 0.75), outer);
      outer.add(feathers([[0, 0.11], [0.2, 0.05], [0.34, -0.06], [0.22, -0.06], [0.2, -0.13], [0.1, -0.1], [0.08, -0.17], [0, -0.13]], 0.9));
      return { inner, outer, side };
    });
    this.body.add(trunk, this.folded, this.head, ...this.wings.map(({ inner }) => inner));
    this.body.rotation.order = 'YXZ';
    this.group.add(this.body);
    this.land('');
    this.touches = [
      {
        id: 'corvo',
        label: 'Spaventa il corvo',
        at: this.spot,
        radius: 0.3,
        reach: 26,
        act: () => {
          if (this.flight >= 0) return;
          this.scare();
          emit({ type: 'sfx', id: 'wind_gust', gain: 0.5, rate: 1.7 });
        },
      },
    ];
  }

  /** Vola via e fa un giro largo prima di tornare. Col movimento ridotto il posatoio resta vuoto finché non si cambia posto. */
  scare(): void {
    if (this.flight >= 0) return;
    if (this.tools.reducedMotion) {
      this.body.visible = false;
      return;
    }
    this.isFrightened = true;
    this.take(this.at, LAP_TIME);
    this.plot();
    this.tools.sparks.spray(this.at, 5, { kind: 'dust', speed: 0.5, lift: 0.2, spread: [0.1, 0.1, 0.1] });
  }

  /** Traccia il giro nell'inquadratura di adesso. Comincia verso destra, che di solito è cielo aperto, se lì c'è posto. */
  private plot(): void {
    const { camera, at, next, lap } = this;
    const { left, top, right, bottom } = freeArea();
    const away = at.distanceTo(camera.position);
    const perch = (next.copy(at).project(camera).x + 1) / 2;
    const side = perch < left + (right - left) * 0.6 ? 1 : -1;
    this.bank = -0.4 * side;
    LAP.forEach(([along, height, far], i) => {
      const x = THREE.MathUtils.clamp(perch + side * along * (right - left), left + EDGE, right - EDGE);
      const y = THREE.MathUtils.lerp(bottom, top, height);
      lap.points[i + 1]!.set(x * 2 - 1, 1 - y * 2, 0.5).unproject(camera).sub(camera.position).setLength(away * far).add(camera.position);
    });
  }

  private take(to: THREE.Vector3, span: number): void {
    this.from.copy(this.at);
    this.to.copy(to);
    this.span = span;
    this.flight = 0;
  }

  private land(name: string): void {
    const [at, facing] = PERCHES[name]!;
    this.perch = name;
    this.at.set(...at);
    this.facing = facing;
    this.flight = -1;
    this.isFrightened = false;
    this.body.visible = true;
  }

  /** Si parte per il posto dove si è fermato chi legge. Se è lontano si arriva dall'alto, da fuori campo. */
  private follow(name: string): void {
    const [at, , from] = PERCHES[name]!;
    this.perch = name;
    this.next.set(...at);
    if (from) this.at.set(...from);
    else if (this.at.distanceTo(this.next) > 9) this.at.copy(this.next).add(this.over.set(5, 5.5, -3));
    this.take(this.next, 0.6 + this.at.distanceTo(this.next) * 0.16);
    this.over.lerpVectors(this.at, this.next, 0.5);
    this.over.y += 1.4;
    this.isFrightened = false;
  }

  /** Il giogo gira con l'oggetto e smontandolo sale: chi ci sta sopra, o ci sta tornando, va con lui. */
  private ride(): void {
    const { matrixWorld } = this.yoke;
    (this.flight < 0 ? this.at : this.to).set(...ON_YOKE).applyMatrix4(matrixWorld);
    this.facing = PERCHES['']![1] + Math.atan2(matrixWorld.elements[8]!, matrixWorld.elements[10]!);
  }

  update(frame: WorldFrame): void {
    const { dt, time, reducedMotion } = frame;
    let here = '';
    for (const name in PERCHES) if (name !== '' && frame.shot(name) > 0.7) here = name;
    let left = 1;
    for (const name in PERCHES) if (name !== '') left -= frame.shot(name);
    if (here === '' && left < 0.7) here = this.perch;
    if (here !== this.perch && !(this.isFrightened && this.flight < 0.4)) {
      if (reducedMotion) this.land(here);
      else this.follow(here);
    }
    if (this.perch === '') this.ride();
    this.clock += dt;
    const beat = Math.floor(this.clock * FRAMES);
    if (this.flight >= 0) this.fly(dt, beat);
    else this.sit(reducedMotion ? 0 : beat, reducedMotion ? 0 : time);
    this.spot.copy(this.body.position);
    // Dove non c'è, non lo si può nemmeno toccare.
    this.spot.y += this.body.visible ? 0.18 : -99;
  }

  /** Una curva fra due posatoi: ali che battono in salita, planata in discesa. */
  private fly(dt: number, beat: number): void {
    const { body, from, over, to, at, wings } = this;
    this.flight = Math.min(1, this.flight + dt / this.span);
    // La posa cambia dodici volte al secondo, il posto anche.
    const t = Math.floor(this.flight * this.span * FRAMES * 2) / (this.span * FRAMES * 2);
    const s = 1 - t;
    this.next.copy(at);
    if (this.isFrightened) this.lap.getPoint(t, at);
    else at.set(0, 0, 0).addScaledVector(from, s * s).addScaledVector(over, 2 * s * t).addScaledVector(to, t * t);
    this.next.subVectors(at, this.next);
    if (this.next.lengthSq() > 1e-6) {
      body.rotation.y = Math.atan2(this.next.x, this.next.z);
      body.rotation.x = THREE.MathUtils.clamp(-this.next.y * 4, -0.7, 0.5);
      body.rotation.z = this.isFrightened ? this.bank : 0;
    }
    body.position.copy(at);
    const isGliding = t > 0.62 && t < 0.9;
    const stroke = isGliding ? 0.18 : [0.95, 0.35, -0.5, -0.1][beat % 4]!;
    for (const { inner, outer, side } of wings) {
      inner.visible = true;
      inner.rotation.z = side * stroke;
      outer.rotation.z = side * (isGliding ? 0.1 : [0.2, -0.5, -0.35, 0.7][beat % 4]!);
    }
    this.folded.visible = false;
    this.head.rotation.y = 0;
    if (this.flight < 1) return;
    this.land(this.perch);
    this.hop = 3;
  }

  /** Fermo: gira la testa a scatti, ogni tanto un saltello. */
  private sit(beat: number, time: number): void {
    const { body, head, at } = this;
    for (const { inner } of this.wings) inner.visible = false;
    this.folded.visible = true;
    const mood = Math.floor(time * 0.7);
    head.rotation.y = [0, 0.7, 0.7, -0.5, 0, 0.35, -0.9, -0.2][mood % 8]!;
    head.rotation.z = mood % 5 === 2 ? 0.35 : 0;
    if (this.hop === 0 && beat % 97 === 0 && beat > 0) this.hop = 4;
    const lift = this.hop > 0 ? [0, 0.03, 0.05, 0.03][this.hop % 4]! : 0;
    if (this.hop > 0 && beat !== this.last) this.hop--;
    this.last = beat;
    body.position.set(at.x, at.y + lift, at.z);
    body.rotation.set(0, this.facing, 0);
  }

  reset(): void {
    this.land('');
    this.hop = 0;
  }
}
