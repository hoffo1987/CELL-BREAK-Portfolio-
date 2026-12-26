import * as THREE from 'three/webgpu';
import { LAYER, type Workshop } from './cutter';

/**
 * Il vento si disegna con la mano: tre strisce di carta seguono il dito, si arricciano in punta e spingono tutto ciò che
 * nel teatrino può muoversi. La forza ha un segno: positiva verso destra, negativa verso sinistra.
 */

/** Punti ricordati del percorso, sezioni della scia e della voluta: i vertici sono sempre gli stessi, cambia dove stanno. */
const TRAIL = 56;
const BODY = 44;
const CURL = 28;
const SECTIONS = BODY + CURL;
/** Misure in altezze di schermo: mezza larghezza della striscia grande, lunghezza della scia, raggio della voluta. */
const HALF = 0.016;
const LONG = 0.72;
const RADIUS = 0.074;
/** Quanto vive la raffica dopo che la mano la lascia. */
const FADE = 0.95;

interface Strip {
  /** Quanto finisce prima della punta, in altezze di schermo. */
  lag: number;
  /** Scostamento verso l'esterno della curva e larghezza, in mezze larghezze della striscia grande. */
  aside: number;
  width: number;
  /** Raggio della voluta rispetto alla grande; col segno meno gira dall'altra parte. */
  curl: number;
  /** Quanto sta sotto alle altre, in altezze di schermo. */
  under: number;
  face: string;
  back: string;
}

/** Come nel disegno del pulsante: la voluta grande incollata sul blu, e una piccola che gira al contrario. */
const STRIPS: readonly Strip[] = [
  { lag: 0, aside: 0, width: 1, curl: 1, under: 0, face: '#FFFBEC', back: '#7CC6E4' },
  { lag: 0, aside: 0.85, width: 0.85, curl: 1, under: 0.004, face: '#1C7FB8', back: '#1C7FB8' },
  { lag: 0.2, aside: 3.1, width: 0.7, curl: -0.56, under: 0.002, face: '#9BD8EE', back: '#FFFBEC' },
];
/** Vertici per sezione: due bordi, su due facce. */
const WEAVE = 4;

const point = new THREE.Vector3();
const tangent = new THREE.Vector3();
const across = new THREE.Vector3();
const normal = new THREE.Vector3();
const side = new THREE.Vector3();
const offset = new THREE.Vector3();
/** Dove finisce la scia e comincia la voluta, e in che verso ci si arriva. */
const knee = new THREE.Vector3();
const aim = new THREE.Vector3();

class Gust {
  readonly mesh: THREE.Mesh;
  isFree = true;
  private readonly trail = Array.from({ length: TRAIL }, () => new THREE.Vector3());
  private count = 0;
  private readonly heading = new THREE.Vector3();
  private readonly facing = new THREE.Vector3();
  private speed = 0;
  private bend = 1;
  /** Secondi dal rilascio, -1 finché la mano è giù. */
  private age = -1;
  private size = 1;

  constructor(shop: Workshop, parent: THREE.Object3D) {
    this.mesh = shop.lay(strips(), parent);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // L'ombra cade sul mare e anche sulla medaglia.
    this.mesh.layers.enable(LAYER.close);
  }

  start(at: THREE.Vector3, look: THREE.Vector3, size: number): void {
    this.trail[0]!.copy(at);
    this.count = 1;
    this.facing.copy(look).negate();
    this.speed = 0;
    this.age = -1;
    this.size = size;
    this.isFree = false;
  }

  /** Allunga la scia verso il punto nuovo, un po' in ritardo: così gli angoli della mano diventano curve. */
  extend(to: THREE.Vector3, dt: number): void {
    if (this.isFree) return;
    const last = this.trail[this.count - 1]!;
    point.copy(last).lerp(to, 0.6);
    const step = last.distanceTo(point);
    if (step < this.size * 0.007) return;
    offset.copy(point).sub(last).divideScalar(step);
    side.copy(this.facing).cross(this.count === 1 ? offset : this.heading);
    if (this.count === 1) {
      // Una scia dritta si arriccia verso l'alto.
      this.heading.copy(offset);
      this.bend = side.y < 0 ? -1 : 1;
    } else {
      const turn = offset.dot(side);
      if (Math.abs(turn) > 0.09) this.bend = Math.sign(turn);
      this.heading.lerp(offset, 0.4).normalize();
    }
    this.speed = THREE.MathUtils.lerp(this.speed, step / Math.max(dt, 0.008), 0.35);
    if (this.count === TRAIL) {
      this.trail.push(this.trail.shift()!);
      this.count--;
    }
    this.trail[this.count++]!.copy(point);
  }

  release(): void {
    if (this.age < 0) this.age = 0;
  }

  drop(): void {
    this.isFree = true;
    this.mesh.visible = false;
  }

  update(dt: number, time: number): void {
    if (this.isFree) return;
    if (this.age >= 0) {
      this.age += dt;
      if (this.age > FADE || this.count < 4) return this.drop();
      // Lasciata andare, corre ancora un poco e gira dalla parte del ricciolo.
      const run = Math.min(this.speed, this.size * 1.6) * Math.exp(-this.age * 3.4) * dt;
      side.copy(this.facing).cross(this.heading).multiplyScalar((this.bend * run) / (this.size * 0.34));
      this.heading.add(side).normalize();
      this.extend(offset.copy(this.trail[this.count - 1]!).addScaledVector(this.heading, run / 0.6), dt);
    }
    this.mesh.visible = this.count > 3;
    if (this.mesh.visible) this.shape(time);
  }

  private shape(time: number): void {
    const gone = this.age < 0 ? 0 : this.age / FADE;
    let total = 0;
    for (let i = this.count - 1; i > 0; i--) total += this.trail[i]!.distanceTo(this.trail[i - 1]!);
    const long = Math.min(total, this.size * LONG) * (1 - gone ** 1.7);
    const radius = this.size * RADIUS * Math.min(1, total / (this.size * 0.4)) * (1 - gone ** 3);
    const half = this.size * HALF * (1 - gone ** 4);
    for (let s = 0; s < STRIPS.length; s++) this.lay(s, total, long, radius, half, time);
    const { position, normal: normals } = this.mesh.geometry.attributes;
    position!.needsUpdate = true;
    normals!.needsUpdate = true;
  }

  /** Stende una striscia: la scia lungo il percorso, poi la voluta in punta. */
  private lay(s: number, total: number, long: number, radius: number, half: number, time: number): void {
    const { lag, aside, width, curl, under } = STRIPS[s]!;
    const { position, normal: normals } = this.mesh.geometry.attributes as Record<'position' | 'normal', THREE.BufferAttribute>;
    const short = lag * this.size;
    const reach = Math.max(0, long - short);
    const broad = half * width * Math.min(1, reach / (this.size * 0.14));
    const away = -this.bend * aside * half;
    const round = curl < 0 ? -radius * curl * Math.min(1, reach / (this.size * 0.2)) : radius * curl + aside * half;
    const end = this.count - 1;
    // Si cammina lungo il percorso a passi uguali, partendo dalla coda.
    let node = 0;
    let passed = total;
    for (let i = 0; i < SECTIONS; i++) {
      let swell: number;
      let twist = 0;
      if (i < BODY) {
        const t = i / (BODY - 1);
        const left = short + reach * (1 - t);
        let step = this.trail[node]!.distanceTo(this.trail[node + 1]!);
        while (node < end - 1 && passed - step > left) {
          passed -= step;
          node++;
          step = this.trail[node]!.distanceTo(this.trail[node + 1]!);
        }
        const k = step > 0 ? THREE.MathUtils.clamp((passed - left) / step, 0, 1) : 0;
        point.copy(this.trail[node]!).lerp(this.trail[node + 1]!, k);
        tangent.copy(this.trail[Math.min(end, node + 2)]!).sub(this.trail[Math.max(0, node - 1)]!).normalize();
        if (lag === 0) tangent.lerp(this.heading, t ** 4).normalize();
        swell = 0.1 + 0.9 * Math.sin(t * Math.PI * 0.5);
        // La carta si torce lungo la scia: un tratto mostra la faccia, il seguente il rovescio.
        twist = Math.sin(t * 6.5 - time * 3.6 + lag * 9) * 1.9 * (1 - t) ** 1.4;
      } else {
        const t = (i - BODY + 1) / CURL;
        const a = t * Math.PI * 1.9;
        const r = round * (1 - 0.64 * t);
        point.copy(knee).addScaledVector(side, round - Math.cos(a) * r).addScaledVector(aim, Math.sin(a) * r);
        tangent.copy(aim).multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a));
        swell = 1 - t * 0.7;
      }
      offset.copy(this.facing).cross(tangent).normalize();
      normal.copy(this.facing).multiplyScalar(Math.cos(twist)).addScaledVector(offset, Math.sin(twist));
      across.copy(offset).multiplyScalar(Math.cos(twist)).addScaledVector(this.facing, -Math.sin(twist));
      if (i < BODY) point.addScaledVector(across, away * swell).addScaledVector(normal, -under * this.size);
      if (i === BODY - 1) {
        knee.copy(point);
        aim.copy(tangent);
        side.copy(offset).multiplyScalar(this.bend * Math.sign(curl));
      }
      const from = (s * SECTIONS + i) * WEAVE;
      for (let k = 0; k < WEAVE; k++) {
        const face = k < 2 ? 1 : -1;
        offset.copy(point).addScaledVector(across, broad * swell * (k % 2 === 0 ? -1 : 1)).addScaledVector(normal, face * 0.0012 * this.size);
        position.setXYZ(from + k, offset.x, offset.y, offset.z);
        normals.setXYZ(from + k, normal.x * face, normal.y * face, normal.z * face);
      }
    }
  }
}

/** Due nastri per striscia, uno per faccia, con gli attributi che la carta del teatro si aspetta. */
function strips(): THREE.BufferGeometry {
  const total = STRIPS.length * SECTIONS * WEAVE;
  const inks = new Float32Array(total * 4);
  const unders = new Float32Array(total * 4);
  const uvs = new Float32Array(total * 2);
  const index: number[] = [];
  // In coda la carta sfuma nel celeste del cielo.
  const sky = new THREE.Color('#5FB6DB');
  STRIPS.forEach(({ face, back }, s) => {
    const sides = [new THREE.Color(face), new THREE.Color(back)] as const;
    for (let i = 0; i < SECTIONS; i++) {
      const a = (s * SECTIONS + i) * WEAVE;
      for (let k = 0; k < WEAVE; k++) {
        const { r, g, b } = sides[k < 2 ? 0 : 1];
        inks.set([r, g, b, 0.2 + s * 0.25], (a + k) * 4);
        unders.set([sky.r, sky.g, sky.b, Math.min(1, i / 26)], (a + k) * 4);
        uvs.set([i * 0.07, (k % 2) * 0.17], (a + k) * 2);
      }
      if (i === SECTIONS - 1) continue;
      const b = a + WEAVE;
      index.push(a, b, a + 1, a + 1, b, b + 1, a + 2, a + 3, b + 2, b + 2, a + 3, b + 3);
    }
  });
  const geometry = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aInk', new THREE.BufferAttribute(inks, 4));
  geometry.setAttribute('aUnder', new THREE.BufferAttribute(unders, 4));
  geometry.setIndex(index);
  return geometry;
}

export interface Wind {
  /** Forza con segno: attorno a 1 è una raffica normale. */
  readonly force: number;
  /** Quanto ha fatto correre, avanti o indietro, la macchina del mare: secondi di moto. */
  readonly tide: number;
  /** La mano comincia a disegnare: dove, verso dove si guarda e quanto è alto lo schermo a quella distanza. */
  begin(at: THREE.Vector3, look: THREE.Vector3, size: number): void;
  /** `dx` in altezze di schermo. */
  draw(at: THREE.Vector3, dx: number): void;
  end(): void;
  /** Una raffica che si disegna da sola: per l'ingresso, per il pulsante e per chi usa la tastiera. */
  blow(from: THREE.Vector3, to: THREE.Vector3, look: THREE.Vector3, size: number, force: number): void;
  /** Spinta alla sola macchina, senza raffica: la ruota dietro le quinte. */
  crank(seconds: number): void;
  update(dt: number, time: number): void;
  reset(): void;
}

/** Quanto dura una raffica che si disegna da sola, e il massimo a cui arriva la forza. */
const STROKE = 0.6;
const GALE = 2.4;

export function createWind(shop: Workshop, parent: THREE.Object3D, reducedMotion: boolean): Wind {
  const gusts = Array.from({ length: 3 }, () => new Gust(shop, parent));
  const auto = { from: new THREE.Vector3(), to: new THREE.Vector3(), force: 0, t: 1, gust: gusts[0]! };
  const at = new THREE.Vector3();
  let hand: Gust | null = null;
  let force = 0;
  let tide = 0;
  let spin = 0;
  let lastDt = 0.016;
  const take = (): Gust => gusts.find((gust) => gust.isFree) ?? gusts[0]!;
  const push = (amount: number): void => {
    force = THREE.MathUtils.clamp(force + amount, -GALE, GALE);
  };
  return {
    get force() {
      return force;
    },
    get tide() {
      return tide;
    },
    begin(from, look, size) {
      hand = take();
      hand.start(from, look, size);
    },
    draw(to, dx) {
      hand?.extend(to, lastDt);
      push(dx * 5);
    },
    end() {
      hand?.release();
      hand = null;
    },
    blow(from, to, look, size, strength) {
      // Chi ne chiede un'altra a metà strada lascia andare la prima: dimenticata, resterebbe a mezz'aria.
      if (auto.t < 1) auto.gust.release();
      auto.from.copy(from);
      auto.to.copy(to);
      auto.force = strength;
      auto.t = 0;
      auto.gust = take();
      // Senza animazioni la striscia non si disegna da sola: si muovono le cose che spinge.
      if (!reducedMotion) auto.gust.start(from, look, size);
    },
    crank(seconds) {
      spin += seconds;
    },
    update(dt, time) {
      lastDt = dt;
      if (auto.t < 1) {
        const before = auto.t;
        auto.t = Math.min(1, auto.t + dt / STROKE);
        const eased = 1 - (1 - auto.t) ** 2;
        // La traiettoria ondeggia una volta: dritta sembrerebbe una riga.
        at.lerpVectors(auto.from, auto.to, eased);
        at.y += Math.sin(eased * Math.PI * 1.7) * auto.from.distanceTo(auto.to) * 0.075;
        auto.gust.extend(at, dt);
        push((auto.t - before) * auto.force);
        if (auto.t === 1) auto.gust.release();
      }
      force *= Math.exp(-dt * (hand ? 0.3 : 0.62));
      if (Math.abs(force) < 0.004) force = 0;
      const turned = spin * Math.min(1, dt * 3.2);
      spin -= turned;
      // Senza animazioni il vento sposta le cose e basta: la macchina non corre.
      tide += turned + (reducedMotion ? 0 : force * dt * 3.1);
      for (const gust of gusts) gust.update(dt, time);
    },
    reset() {
      force = 0;
      tide = 0;
      spin = 0;
      auto.t = 1;
      hand = null;
      for (const gust of gusts) gust.drop();
    },
  };
}
