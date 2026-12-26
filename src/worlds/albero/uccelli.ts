import * as THREE from 'three/webgpu';
import {
  abs, attribute, cos, cross, dot, float, Fn, hash, instanceIndex, max, mix, normalize, positionLocal, select, sin, smoothstep, uniform, varying, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node, WorldTarget } from '../../engine/worlds/types';
import { type Aria, lampLight } from './aria';
import { isTouching, type Prop } from './mano';
import type { Keep } from './posa';

/** Gli uccelli: uno stormo che si alza dal prato nel campo lungo, e il pettirosso che la sera sta sulla sedia del regista. */

const FLOCK = 84;
/** Quanto dura un volo dello stormo, prima che sparisca in fondo alla valle. */
const FLIGHT = 14;
/** Gli stormi sono due: mentre uno si allontana, l'altro si può già far alzare. `APART` è il tempo minimo fra un volo e l'altro. */
const APART = 1.6;
/** Dovunque si alzi, dopo tanti secondi lo stormo passa qui, sopra la chioma: per arrivarci attraversa il sole. */
const RISE = 4.2;
const GATE = vec3(0.45, 1.75, 1.7);
/** La spinta con cui lascia il prato, quella con cui passa sopra l'ulivo, e quanto poi accelera verso la valle. */
const LEAP = vec3(1.7, 0.42, -0.25);
const LEAVE = vec3(0.62, 0.42, -0.85);
const ESCAPE = vec3(0.07, 0.015, -0.3);
/** Mezza apertura d'ali, in unità della scena: una settantina di centimetri da punta a punta. */
const WING = 0.145;

export interface Stormo {
  mesh: THREE.Mesh;
  /** Nel prato ce n'è uno che si può far alzare. */
  readonly isReady: boolean;
  /** Lo fa alzare da un punto del prato. */
  rise(x: number, z: number): void;
  update(dt: number, isSeen: boolean): void;
}

/** Un uccello lontano: corpo, coda e due ali piegate a metà. `aAla` = quanto si è lungo l'ala. */
function farBird(): THREE.BufferGeometry {
  const points: number[] = [];
  const wing: number[] = [];
  const tri = (...corners: (readonly [x: number, y: number, z: number, w: number])[]): void => corners.forEach(([x, y, z, w]) => {
    points.push(x, y, z);
    wing.push(w);
  });
  tri([0, 0, 0.44, 0], [0.085, 0, 0.12, 0], [-0.085, 0, 0.12, 0]);
  tri([0.085, 0, 0.12, 0], [0.05, 0, -0.42, 0], [-0.085, 0, 0.12, 0]);
  tri([0.05, 0, -0.42, 0], [-0.05, 0, -0.42, 0], [-0.085, 0, 0.12, 0]);
  // Di taglio si vede la pancia: senza, a ogni virata il corpo sparirebbe.
  tri([0, 0.07, 0.14, 0], [0, -0.07, 0.1, 0], [0, 0, -0.42, 0]);
  tri([0, 0.07, 0.14, 0], [0, -0.07, 0.1, 0], [0, 0, 0.44, 0]);
  for (const side of [-1, 1]) {
    // Larga al gomito e a punta in fondo, un po' all'indietro: è la sagoma dello storno.
    tri([side * 0.05, 0, 0.26, 0], [side * 0.42, 0, 0.3, 0.42 * side], [side * 0.05, 0, -0.1, 0]);
    tri([side * 0.05, 0, -0.1, 0], [side * 0.42, 0, 0.3, 0.42 * side], [side * 0.42, 0, 0, 0.42 * side]);
    tri([side * 0.42, 0, 0.3, 0.42 * side], [side * 1.04, 0, 0.02, side], [side * 0.42, 0, 0, 0.42 * side]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('aAla', new THREE.Float32BufferAttribute(wing, 1));
  return geometry;
}

export function buildStormo(air: Aria, keep: Keep, isCalm: boolean): Stormo {
  const shape = farBird();
  const geometry = keep(new THREE.InstancedBufferGeometry());
  geometry.setAttribute('position', shape.getAttribute('position'));
  geometry.setAttribute('aAla', shape.getAttribute('aAla'));
  geometry.instanceCount = FLOCK * 2;
  const material = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  const flight = () => ({ start: uniform(new THREE.Vector3()), clock: uniform(99) });
  const [one, two] = [flight(), flight()];
  const isTwo = instanceIndex.greaterThanEqual(FLOCK);
  const time = select(isTwo, two.clock, one.clock) as unknown as FloatNode;
  const from = select(isTwo, two.start, one.start) as unknown as Vec3Node;
  const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(5.13).add(n * 31.7)) as unknown as FloatNode;

  /** Il posto di un uccello nello stormo, a terra. */
  const own = vec3(seed(2).sub(0.5).mul(2.5), seed(3).sub(0.5).mul(1.15), seed(4).sub(0.5).mul(1.9));

  /** Dov'è un uccello `t` secondi dopo essersi alzato: lo stormo segue una curva sola, e intanto gira su sé stesso, si stringe e si allarga. */
  const path = (t: FloatNode): Vec3Node => {
    const s = t.div(RISE).min(1);
    const late = max(t.sub(RISE), 0);
    const [s2, s3] = [s.mul(s), s.mul(s).mul(s)];
    const course = from.mul(s3.mul(2).sub(s2.mul(3)).add(1))
      .add(LEAP.mul(s3.sub(s2.mul(2)).add(s).mul(RISE)))
      .add(GATE.mul(s2.mul(3).sub(s3.mul(2))))
      .add(LEAVE.mul(s3.sub(s2).mul(RISE).add(late)))
      .add(ESCAPE.mul(late.mul(late)));
    const spin = t.mul(0.55);
    const wave = sin(t.mul(1.5).add(own.x.mul(1.4))).mul(0.24).add(0.86).toVar();
    const x = own.x.mul(cos(spin)).add(own.z.mul(sin(spin)));
    const z = own.z.mul(cos(spin)).sub(own.x.mul(sin(spin)));
    const y = own.y.mul(smoothstep(0, 2.2, t)).add(sin(t.mul(2.1).add(seed(5).mul(6.3))).mul(0.07));
    return course.add(vec3(x, y, z).mul(mix(1, wave, smoothstep(0, 1.5, t)))) as unknown as Vec3Node;
  };

  material.positionNode = Fn(() => {
    // Il primo che scatta trascina gli altri: si alzano a onda, da un capo all'altro.
    const t = max(time.sub(own.x.mul(0.22).add(0.28)).sub(seed(6).mul(0.35)), 0).toVar() as unknown as FloatNode;
    const here = path(t).toVar();
    const ahead = normalize(path(t.add(0.08) as unknown as FloatNode).sub(here).add(vec3(1e-4, 1e-4, -1e-4))).toVar();
    const right = normalize(cross(ahead, vec3(0, 1, 0))).toVar();
    const over = cross(right, ahead);
    // Battono forte salendo, poi planano a tratti.
    const effort = mix(1, smoothstep(-0.2, 0.5, sin(t.mul(1.1).add(seed(7).mul(6.3)))).mul(0.75).add(0.25), smoothstep(1.5, 4, t));
    const flap = sin(t.mul(seed(8).mul(8).add(30)).add(seed(9).mul(6.3))).mul(0.85).mul(effort).add(0.12);
    const wing = attribute<'float'>('aAla', 'float');
    const v = positionLocal;
    const lift = abs(wing).mul(flap);
    const local = right.mul(v.x.mul(cos(lift.min(1)))).add(ahead.mul(v.z)).add(over.mul(v.y.add(lift.mul(0.62))));
    const size = smoothstep(0, 0.12, t).mul(smoothstep(FLIGHT - 3, FLIGHT, time).oneMinus()).mul(WING);
    return here.add(local.mul(size));
  })() as unknown as Vec3Node;
  const ray = normalize(air.place.sub(air.eyeNode));
  material.colorNode = vec4(air.color.ambient.mul(0.045).add(air.color.sun.mul(max(dot(ray, air.sunNode), 0).pow(24)).mul(0.1)), 1);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  if (isCalm) {
    // Col movimento ridotto uno stormo solo, fermo a metà della salita, contro la luce.
    one.start.value.set(-3.4, -1.25, 2.6);
    one.clock.value = 3.1;
  }

  return {
    mesh,
    get isReady() {
      const [a, b] = [one.clock.value, two.clock.value];
      return !isCalm && Math.min(a, b) > APART && Math.max(a, b) > FLIGHT * 0.62;
    },
    rise(x, z) {
      const next = one.clock.value > two.clock.value ? one : two;
      next.start.value.set(x, -1.25, z);
      next.clock.value = 0;
    },
    update(dt, isSeen) {
      if (!isCalm) {
        one.clock.value += dt;
        two.clock.value += dt;
      }
      mesh.visible = isSeen && Math.min(one.clock.value, two.clock.value) < FLIGHT;
    },
  };
}

// ------------------------------------------------------------------ pettirosso

export interface Pettirosso {
  group: THREE.Group;
  prop: Prop;
  /** Dov'è mentre va verso l'ulivo: l'obiettivo lo segue. Poi niente. */
  readonly leaving: THREE.Vector3 | null;
  update(dt: number, isSeen: boolean): void;
}

type Rgb = readonly [number, number, number];
const BACK: Rgb = [0.115, 0.075, 0.042];
const BREAST: Rgb = [0.92, 0.24, 0.045];
const BELLY: Rgb = [0.55, 0.5, 0.42];
const DARK: Rgb = [0.02, 0.016, 0.014];

/** Lungo quattordici centimetri: tondo davanti, coda stretta dietro. Guarda +z. In unità della sua lunghezza. */
function robin(): THREE.BufferGeometry {
  const position: number[] = [];
  const tint: number[] = [];
  const index: number[] = [];
  /** Quota e raggio del corpo lungo z: coda, dorso, pancia, collo, testa, becco. */
  const rings: readonly (readonly [z: number, y: number, rx: number, ry: number])[] = [
    [-0.62, 0.02, 0.055, 0.008], [-0.4, 0.045, 0.05, 0.014], [-0.26, 0.07, 0.07, 0.045], [-0.14, 0.09, 0.125, 0.115], [0, 0.11, 0.165, 0.165], [0.12, 0.14, 0.17, 0.175],
    [0.2, 0.2, 0.15, 0.155], [0.25, 0.26, 0.128, 0.13], [0.3, 0.3, 0.112, 0.11], [0.35, 0.315, 0.075, 0.075], [0.385, 0.315, 0.026, 0.026], [0.45, 0.305, 0.002, 0.002],
  ];
  const sides = 14;
  rings.forEach(([z, y, rx, ry], r) => {
    for (let s = 0; s <= sides; s++) {
      const angle = (s / sides) * Math.PI * 2;
      const up = Math.cos(angle);
      position.push(Math.sin(angle) * rx, y + up * ry, z);
      const isBeak = z > 0.37;
      const isEye = z > 0.27 && z < 0.33 && up > 0.25 && up < 0.62;
      const color = isBeak || isEye ? DARK : z > 0.06 && up < 0.42 + (z - 0.2) * 0.9 ? BREAST : up < -0.15 && z > -0.3 ? BELLY : BACK;
      tint.push(...color);
      if (r === rings.length - 1 || s === sides) continue;
      const i = r * (sides + 1) + s;
      index.push(i, i + 1, i + sides + 1, i + 1, i + sides + 2, i + sides + 1);
    }
  });
  // Le zampe, due stecchi.
  for (const x of [-0.05, 0.05]) {
    const i = position.length / 3;
    position.push(x - 0.008, -0.03, 0.02, x + 0.008, -0.03, 0.02, x, -0.17, 0.05);
    for (let k = 0; k < 3; k++) tint.push(...DARK);
    index.push(i, i + 1, i + 2);
  }
  return shell(position, tint, index);
}

/** Un'ala: raccolta sta contro il fianco, aperta batte. */
function robinWing(side: number): THREE.BufferGeometry {
  const position: number[] = [];
  const tint: number[] = [];
  const index: number[] = [];
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const wide = 0.2 * Math.sin(Math.PI * Math.min(0.97, 0.25 + t * 0.72)) + 0.02;
    position.push(side * t * 0.52, 0.02 * Math.sin(t * 3), 0.1 - t * 0.12 + wide * 0.35, side * t * 0.52, 0, 0.1 - t * 0.12 - wide);
    for (const k of [0, 1]) tint.push(...BACK.map((value) => value * (k ? 0.6 : 1)));
    if (i < steps) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  return shell(position, tint, index);
}

function shell(position: number[], tint: number[], index: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('aTinta', new THREE.Float32BufferAttribute(tint, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const LENGTH = 0.07;
/** Guarda la lanterna, di tre quarti verso chi legge. */
const FACING = -1.45;
/** Volo di andata, assenza, ritorno, in secondi. */
const GO = 3;
const GONE = 6;
const BACK_HOME = 2.6;
/** Come tira la curva del volo: su dalla sedia, poi largo davanti al tramonto prima di piegare verso l'ulivo. */
const TAKE_OFF = new THREE.Vector3(-0.5, 0.5, 0.1);
const SWEEP = new THREE.Vector3(-2.6, -0.35, 3.6);
const LABEL: WorldTarget = { id: 'pettirosso', label: 'Fai volare il pettirosso', kind: 'press' };

interface Options {
  isCalm: boolean;
  onFly(): void;
}

export function buildPettirosso(air: Aria, perch: THREE.Vector3, tree: THREE.Vector3, keep: Keep, { isCalm, onFly }: Options): Pettirosso {
  const group = new THREE.Group();
  const material = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  const vNormal = varying(vec3(0), 'vPettoN') as unknown as Vec3Node;
  const spin = uniform(new THREE.Matrix4());
  material.positionNode = Fn(() => {
    vNormal.assign((spin as unknown as THREE.Node<'mat4'>).mul(vec4(attribute<'vec3'>('normal', 'vec3'), 0)).xyz);
    return positionLocal;
  })() as unknown as Vec3Node;
  const tint = varying(attribute<'vec3'>('aTinta', 'vec3')) as unknown as Vec3Node;
  const n = normalize(vNormal) as unknown as Vec3Node;
  const sky = air.color.ambient.mul(n.y.mul(0.5).add(0.9)).mul(1.5);
  const last = air.color.horizonWarm.mul(max(dot(n, normalize(air.sunNode.add(vec3(0, 0.1, 0)))), 0)).mul(0.5);
  material.colorNode = vec4(tint.mul(sky.add(last).add(lampLight(air, n).mul(1.4))), 1) as unknown as Vec4Node;
  const body = new THREE.Mesh(keep(robin()), material);
  const wings = [-1, 1].map((side) => {
    const wing = new THREE.Mesh(keep(robinWing(side)), material);
    wing.position.set(side * 0.12, 0.17, 0.06);
    body.add(wing);
    return { wing, side };
  });
  body.scale.setScalar(LENGTH);
  group.add(body);

  const grip = new THREE.Sphere(perch.clone().add(new THREE.Vector3(0, 0.02, 0)), 0.07);
  const curve = new THREE.CubicBezierCurve3(perch, perch.clone().add(TAKE_OFF), SWEEP, tree);
  const point = new THREE.Vector3();
  const next = new THREE.Vector3();
  let clock = Infinity;
  let isHere = false;
  /** Verso dove guarda da fermo: gira di scatto ogni tanto, come fanno loro. */
  let heading = FACING;
  let wait = 2;

  /** `open` 0-1: quanto sono aperte le ali. */
  const pose = (open: number, beat: number): void => {
    for (const { wing, side } of wings) wing.rotation.set(0.1 * (1 - open), side * (1 - open) * 1.28, side * (open * beat - (1 - open) * 0.95));
  };

  return {
    group,
    get leaving() {
      return isHere && !isCalm && clock < GO ? body.position : null;
    },
    prop: {
      over: (ray, slack) => (isHere && clock > GO + GONE + BACK_HOME && isTouching(ray, grip, slack) ? LABEL : null),
      press() {
        clock = 0;
        onFly();
      },
    },
    update(dt, isSeen) {
      isHere = isSeen;
      group.visible = isSeen;
      if (!isSeen) {
        clock = Infinity;
        return;
      }
      clock += dt;
      const home = clock - GO - GONE;
      if (home >= BACK_HOME) {
        wait -= dt;
        if (wait < 0 && !isCalm) {
          wait = 1.2 + Math.random() * 3.2;
          heading = FACING + (Math.random() - 0.5) * 1.7;
        }
        body.position.copy(perch);
        body.rotation.y += (heading - body.rotation.y) * Math.min(1, dt * 22);
        body.rotation.x = -0.32;
        pose(0, 0);
      } else if (isCalm || (clock > GO && home < 0)) group.visible = false;
      else {
        const t = clock <= GO ? (clock / GO) ** 1.4 : (1 - home / BACK_HOME) ** 1.5;
        curve.getPoint(t, point);
        curve.getPoint(Math.max(0, Math.min(1, t + (clock <= GO ? 0.02 : -0.02))), next);
        body.position.copy(point);
        if (next.distanceToSquared(point) > 1e-8) {
          point.subVectors(next, point);
          body.rotation.set(-Math.atan2(point.y, Math.hypot(point.x, point.z)) - 0.2, Math.atan2(point.x, point.z), 0, 'YXZ');
        }
        // Volano a balzi: qualche battito e su, poi ali chiuse e giù.
        const flaps = THREE.MathUtils.smoothstep(Math.sin(clock * 9.5), -0.75, -0.25);
        body.position.y += Math.sin(clock * 9.5 - 0.9) * 0.022 * Math.sin(Math.PI * t);
        pose(0.3 + 0.7 * flaps, (Math.sin(clock * 62) * 0.95 + 0.15) * flaps);
      }
      body.updateMatrix();
      spin.value.copy(body.matrix);
    },
  };
}
