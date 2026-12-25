import * as THREE from 'three/webgpu';
import {
  atan,
  attribute,
  cos,
  exp,
  float,
  Fn,
  fract,
  int,
  length,
  log,
  max,
  mix,
  mod,
  mrt,
  normalGeometry,
  packNormalToRGB,
  positionGeometry,
  positionLocal,
  positionWorld,
  screenUV,
  sin,
  smoothstep,
  step,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Ripresa } from '../../worlds/albero/ripresa';
import { box, circlePoints, cylinder, extrude, FACE_FRONT, softLathe, torus, tube } from '../artifacts/kit';
import { type CelMaterials, type FloatNode, LAYER, type Vec2Node, type Vec3Node, type Vec4Node } from '../celPipeline';
import { clamp, random, type SetKit, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * L'ALBERO AL TRAMONTO, "Il set della raffica": un oceano d'erba in sei creste, sempre più chiare verso un sole enorme a fasce.
 * Il protagonista è il vento che si vede: un fronte che piega il campo e trascina foglie, nastri d'aria e attrezzi.
 * In mezzo all'erba c'è una troupe senza persone: carrello, ciak, uno spaventapasseri che regge il pannello, la pellicola che si srotola.
 */

type Vec3 = readonly [number, number, number];
type Point = readonly [number, number];

const { smoothstep: ramp } = THREE.MathUtils;
const { PI, abs, cos: cosine, floor, hypot, max: most, min: least, sin: sine } = Math;
const TAU = PI * 2;

/** I nodi di TSL perdono il tipo a ogni passaggio: qui si dichiara cosa ne esce. */
const asFloat = (node: unknown): FloatNode => node as FloatNode;
const asVec2 = (node: unknown): Vec2Node => node as Vec2Node;
const asVec3 = (node: unknown): Vec3Node => node as Vec3Node;
const asVec4 = (node: unknown): Vec4Node => node as Vec4Node;

// ------------------------------------------------------------------ inquadratura

/** La camera a riposo. Il paesaggio si disegna in frazioni di schermo, da qui, e poi si porta in scena. */
const EYE = 7.1;
/** Altezza e larghezza inquadrate a un'unità di distanza, in 16:9. */
const TALL = 2 * Math.tan((19 * PI) / 180);
const WIDE = (TALL * 16) / 9;

const worldX = (fx: number, z: number): number => (fx - 0.5) * WIDE * (EYE - z);
const worldY = (fy: number, z: number): number => (0.5 - fy) * TALL * (EYE - z);

// ------------------------------------------------------------------ terreno

interface Ridge {
  z: number;
  /** Quanto scende verso chi guarda, e in quanta profondità. */
  drop: number;
  deep: number;
  /** Il profilo, in frazioni di schermo: x da sinistra, y dall'alto. */
  line: readonly Point[];
  /** Posto nella scala dei valori: 0 luce piena, 8 prugna scura. */
  value: number;
  /** Ciuffi: file (distanza dalla cresta), passo e altezza. */
  rows: readonly number[];
  step: number;
  size: number;
}

/** Dal primo piano al sole. I dossi si alternano, uno a sinistra e uno a destra: è questo che li fa sembrare onde. */
const RIDGES: readonly Ridge[] = [
  {
    z: -3.3, drop: 0.3, deep: 12.6, value: 6.45, rows: [0, 0.5, 1.2, 2.2, 3.4], step: 0.36, size: 0.7,
    line: [[-0.3, 0.79], [0, 0.806], [0.14, 0.832], [0.3, 0.86], [0.48, 0.868], [0.66, 0.856], [0.82, 0.832], [1, 0.81], [1.3, 0.8]],
  },
  {
    z: -5.7, drop: 1.05, deep: 2.3, value: 5.75, rows: [0, 0.3, 0.75, 1.3], step: 0.32, size: 0.62,
    line: [[-0.3, 0.73], [0, 0.745], [0.13, 0.765], [0.27, 0.78], [0.42, 0.782], [0.56, 0.764], [0.7, 0.73], [0.82, 0.713], [1, 0.728], [1.3, 0.76]],
  },
  {
    z: -9.6, drop: 1.3, deep: 3.4, value: 4.8, rows: [0, 0.4, 1, 1.7], step: 0.34, size: 0.62,
    line: [[-0.3, 0.7], [0, 0.664], [0.11, 0.648], [0.24, 0.655], [0.38, 0.685], [0.52, 0.71], [0.66, 0.716], [0.8, 0.703], [1, 0.672], [1.3, 0.65]],
  },
  {
    z: -15, drop: 1.5, deep: 4.4, value: 4.1, rows: [0, 0.6, 1.5], step: 0.44, size: 0.72,
    line: [[-0.3, 0.57], [0, 0.6], [0.12, 0.632], [0.25, 0.66], [0.4, 0.672], [0.53, 0.667], [0.65, 0.645], [0.77, 0.615], [0.88, 0.6], [1, 0.604], [1.3, 0.62]],
  },
  {
    z: -20.5, drop: 1.8, deep: 4.8, value: 3.5, rows: [0, 1], step: 0.52, size: 0.8,
    line: [[-0.3, 0.6], [0, 0.575], [0.1, 0.549], [0.19, 0.545], [0.31, 0.585], [0.45, 0.632], [0.57, 0.634], [0.69, 0.608], [0.8, 0.58], [0.9, 0.552], [1, 0.53], [1.3, 0.5]],
  },
  {
    z: -26.5, drop: 2.1, deep: 5.4, value: 3.2, rows: [0, 1.3], step: 0.62, size: 0.9,
    line: [[-0.3, 0.46], [0, 0.49], [0.14, 0.522], [0.28, 0.578], [0.42, 0.604], [0.55, 0.596], [0.67, 0.56], [0.78, 0.518], [0.88, 0.496], [1, 0.49], [1.3, 0.46]],
  },
];
/** Quanto conta un passo giù dalla cresta: le colline lontane sono più lunghe, l'ombra deve arrivare alla stessa altezza. */
const slopeOf = (index: number): number => 3.4 / least(RIDGES[index]!.deep, 5.4);

/** Curva morbida per punti non equidistanti (Catmull-Rom sulle ordinate). */
function along(line: readonly Point[], x: number): number {
  let i = 0;
  while (i < line.length - 2 && x > line[i + 1]![0]) i++;
  const [x0, y0] = line[i]!;
  const [x1, y1] = line[i + 1]!;
  const before = line[most(0, i - 1)]!;
  const after = line[least(line.length - 1, i + 2)]!;
  const m0 = (y1 - before[1]) / (x1 - before[0] || 1);
  const m1 = (after[1] - y0) / (after[0] - x0 || 1);
  const span = x1 - x0;
  const t = clamp((x - x0) / span, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * span * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * span * m1;
}

/** Quota del campo su una cresta: tonda in cima, poi in discesa verso chi guarda. */
function groundY(index: number, x: number, z: number): number {
  const ridge = RIDGES[index]!;
  const q = (z - ridge.z) / ridge.deep;
  const round = 0.12;
  const fall = q < 0 ? -q * 1.6 + q * q * 9 : (Math.sqrt(q * q + round * round) - round) / (Math.sqrt(1 + round * round) - round);
  return worldY(along(ridge.line, x / (WIDE * (EYE - ridge.z)) + 0.5), ridge.z) - ridge.drop * fall;
}

/**
 * Il punto del campo che si vede sotto il puntatore (dato sul piano dell'oggetto, z = 0): la prima cresta che copre quella
 * riga dello schermo, poi lungo la sua discesa fino allo sguardo. Falso se lì c'è il cielo.
 */
function fieldUnder(px: number, py: number, out: THREE.Vector3): boolean {
  const fx = px / (WIDE * EYE) + 0.5;
  const fy = 0.5 - py / (TALL * EYE);
  let index = 0;
  while (index < RIDGES.length && fy < along(RIDGES[index]!.line, fx)) index++;
  if (index === RIDGES.length) return false;
  let back = RIDGES[index]!.z;
  let front = back + RIDGES[index]!.deep;
  for (let i = 0; i < 9; i++) {
    const z = (back + front) / 2;
    const far = (EYE - z) / EYE;
    if (groundY(index, px * far, z) > py * far) back = z;
    else front = z;
  }
  out.x = (px * (EYE - back)) / EYE;
  out.y = back;
  return true;
}

/** La collina: una striscia di campo dal rovescio della cresta fino a dove la nasconde la collina davanti. */
function hillGeometry(index: number): THREE.BufferGeometry {
  const ridge = RIDGES[index]!;
  const columns = 72;
  const steps = [-0.12, -0.03, 0, 0.03, 0.08, 0.16, 0.28, 0.46, 0.7, 1];
  const half = (WIDE / 2) * (EYE - ridge.z) * 1.5;
  const position: number[] = [];
  const field: number[] = [];
  const faces: number[] = [];
  steps.forEach((s, row) => {
    for (let c = 0; c <= columns; c++) {
      const x = -half + (c / columns) * half * 2;
      const z = ridge.z + s * ridge.deep;
      position.push(x, groundY(index, x, z), z);
      field.push(ridge.value, z - ridge.z, index, (z - ridge.z) * slopeOf(index));
      if (row === 0 || c === columns) continue;
      const a = row * (columns + 1) + c;
      const b = a - columns - 1;
      faces.push(a, a + 1, b, a + 1, b + 1, b);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('aField', new THREE.Float32BufferAttribute(field, 4));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  return geometry;
}

type Blade = readonly [at: number, lean: number, height: number, width: number, depth: number];

/** Un ciuffo di lame curve, alto 1, già pettinato dal vento verso destra. `uv` = lato e quota lungo la lama. */
function tuftGeometry(blades: readonly Blade[], rows: number): THREE.BufferGeometry {
  const position: number[] = [];
  const at: number[] = [];
  const faces: number[] = [];
  for (const [x0, lean, height, width, z0] of blades) {
    const first = position.length / 3;
    for (let r = 0; r < rows; r++) {
      const t = r / rows;
      const half = width * (0.6 + 1.5 * t * (1 - t)) * (1 - t * t * 0.7);
      const x = x0 + lean * t ** 1.8;
      const y = height * (t - 0.16 * abs(lean) * t * t);
      position.push(x - half, y, z0, x + half, y, z0);
      at.push(0, t, 1, t);
      if (r > 0) {
        const k = first + r * 2;
        faces.push(k - 2, k - 1, k, k - 1, k + 1, k);
      }
    }
    const tip = position.length / 3;
    position.push(x0 + lean, height * (1 - 0.16 * abs(lean)), z0);
    at.push(0.5, 1);
    faces.push(tip - 2, tip - 1, tip);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(at, 2));
  geometry.setIndex(faces);
  return geometry;
}

/** Una spiga d'avena alta 1: uno stelo curvo e i chicchi che pendono dalla parte del vento. */
function oatGeometry(): THREE.BufferGeometry {
  const stalk = tuftGeometry([[0, 0.34, 1, 0.026, 0]], 5);
  const position = Array.from(stalk.getAttribute('position').array);
  const at = Array.from(stalk.getAttribute('uv').array);
  const faces = Array.from(stalk.index!.array);
  stalk.dispose();
  for (let i = 0; i < 8; i++) {
    const t = 0.52 + (i / 7) * 0.5;
    const side = i % 2 ? 1 : -1;
    const x = 0.34 * least(1, t) ** 1.8 + side * 0.03;
    const y = t * 0.97 - 0.02;
    const long = 0.2 - i * 0.008;
    // Pendono dalla parte dove va il vento, un po' aperti.
    const lean = PI * 0.62 - side * 0.5;
    const k = position.length / 3;
    const [dx, dy] = [sine(lean) * long, cosine(lean) * long];
    position.push(x, y, 0.01, x + dx * 0.55 - dy * 0.17, y + dy * 0.55 + dx * 0.17, 0.02, x + dx, y + dy, 0.01, x + dx * 0.55 + dy * 0.17, y + dy * 0.55 - dx * 0.17, 0.02);
    at.push(0.5, t, 0, t, 0.5, t, 1, t);
    faces.push(k, k + 2, k + 1, k, k + 3, k + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(at, 2));
  geometry.setIndex(faces);
  return geometry;
}

// ------------------------------------------------------------------ vento

const RINGS = 3;
/** Secondi del fronte da un lato all'altro dello schermo, e in più dal primo piano all'ultima cresta. */
const SWEEP = 1.2;
const DEEP = 1.15;
/** Unità al secondo delle onde tonde. */
const RING_SPEED = 9;

/** Il vento del campo, uguale per gli shader e per gli attrezzi: brezza continua, un fronte da sinistra, onde tonde dai tocchi. */
class Wind {
  /** Orologio del set: il ciak lo ferma. */
  readonly clock = uniform(0);
  /** Strada fatta da nuvole, foglie e rondini: nelle raffiche corrono. */
  readonly drift = uniform(0);
  /** Età e forza delle ultime due raffiche: la nuova non deve cancellare di colpo quella che sta ancora passando. */
  readonly front = uniform(new THREE.Vector4(99, 0, 99, 0));
  /** La mano di chi guarda: punto del campo e presenza. */
  readonly touch = uniform(new THREE.Vector3(0, 0, 0));
  private readonly rings = Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, 99, 0));
  private readonly ringNodes = uniformArray(this.rings, 'vec4');
  private next = 0;

  constructor(private readonly calm: boolean) {}

  blow(power: number): void {
    const { value } = this.front;
    value.set(0, this.calm ? power * 0.3 : power, value.x, value.y);
  }

  ring(x: number, z: number, power: number): void {
    this.rings[this.next]!.set(x, z, 0, this.calm ? power * 0.3 : power);
    this.next = (this.next + 1) % RINGS;
  }

  step(dt: number): void {
    const { clock, drift } = this;
    const front = this.front.value;
    if (!this.calm) {
      clock.value += dt;
      drift.value += dt * (1 + 5 * least(1.2, gust(front.x - 0.4) * front.y + gust(front.z - 0.4) * front.w));
    }
    front.x += dt;
    front.z += dt;
    for (const ring of this.rings) ring.z += dt;
  }

  /** Secondi passati da quando un fronte, partito `age` secondi fa, ha raggiunto un punto. */
  private since(age: number, x: number, z: number): number {
    return age - clamp(x / (most(EYE - z, 4) * WIDE) + 0.5, -0.5, 1.5) * SWEEP - most(0, -z) * (DEEP / 26.5);
  }

  /** Il più forte dei due fronti in un punto: sommati, coprirebbero la base dell'oggetto. */
  private strongest(shape: (since: number) => number, x: number, z: number): number {
    const front = this.front.value;
    return most(shape(this.since(front.x, x, z)) * front.y, shape(this.since(front.z, x, z)) * front.w);
  }

  /** Quanto il campo si alza sotto un attrezzo: chi sta nell'erba galleggia sull'onda, se no ne sarebbe sepolto. */
  rise(x: number, z: number): number {
    let up = this.strongest(hump, x, z);
    let down = this.strongest(gust, x, z);
    for (const ring of this.rings) {
      const far = hypot(x - ring.x, z - ring.y);
      const power = ring.w * (1 - ramp(far, 10, 26));
      up = most(up, hump(ring.z - far / RING_SPEED) * power);
      down = most(down, gust(ring.z - far / RING_SPEED) * power);
    }
    return up * 0.51 - down * 0.132;
  }

  /** Spinta verso destra in un punto, da -1 a 1 circa: per gli attrezzi. */
  push(x: number, z: number): number {
    let total = this.strongest(gust, x, z);
    for (const ring of this.rings) {
      const far = hypot(x - ring.x, z - ring.y);
      total += (gust(ring.z - far / RING_SPEED) * ring.w * (x - ring.x)) / (far + 0.4);
    }
    return total + (this.calm ? 0 : 0.08 + 0.07 * sine(x * 0.9 - this.clock.value * 1.9));
  }

  /** Per gli shader: piega (x, z) in radianti, luce della cresta d'onda 0-1, quanto l'erba è schiacciata 0-1. */
  field(x: FloatNode, z: FloatNode): Vec4Node {
    return asVec4(
      Fn(() => {
        const t = this.clock;
        // Tre scale: l'onda lunga che attraversa la collina, quella corta che la increspa, il tremolio delle punte.
        const a = x.mul(0.93).sub(z.mul(0.36)).toVar();
        const b = x.mul(0.36).add(z.mul(0.93)).toVar();
        const warp = sin(b.mul(0.31).add(t.mul(0.21))).mul(1.7).add(sin(b.mul(0.83).sub(t.mul(0.3)).add(1.9)).mul(0.55)).toVar();
        const long = a.add(warp).div(5.8).sub(t.mul(0.34)).toVar();
        const short = a.add(warp.mul(0.6)).div(2.1).sub(t.mul(0.62)).toVar();
        const flutter = sin(a.mul(5.3).add(b.mul(3.1)).sub(t.mul(7.5)));
        const swell = cos(long.sub(0.7).mul(TAU)).mul(0.5).add(0.5);
        const ripple = cos(short.sub(0.7).mul(TAU)).mul(0.5).add(0.5);
        const bend = vec2(swell.mul(0.3).add(ripple.mul(0.14)).add(flutter.mul(0.045)), 0).toVar();
        // La cresta dell'onda: fronte netto davanti, scia morbida dietro; non è mai una riga intera, si spezza in lingue.
        const lane = smoothstep(-0.35, 0.35, sin(b.mul(0.62).add(sin(a.mul(0.27)).mul(1.4)).add(t.mul(0.12))));
        const saw = fract(long).toVar();
        const little = fract(short).toVar();
        const light = smoothstep(0.34, 0.8, saw).mul(smoothstep(0.88, 0.82, saw)).mul(lane.mul(0.75).add(0.25)).toVar();
        light.assign(max(light, smoothstep(0.5, 0.82, little).mul(smoothstep(0.92, 0.84, little)).mul(lane.oneMinus()).mul(0.6)));
        // Tra raffiche e onde insieme vince la più forte: sommate, coricherebbero l'erba sotto terra e alzerebbero il campo sull'oggetto.
        const down = float(0).toVar();
        const up = float(0).toVar();

        // Il fronte: attraversa lo schermo da sinistra, prima l'erba davanti e poi le creste.
        const across = x.div(max(float(EYE).sub(z), 4).mul(WIDE)).add(0.5).clamp(-0.5, 1.5);
        const late = across.mul(SWEEP).add(z.negate().max(0).mul(DEEP / 26.5)).toVar();
        for (const [age, power] of [[this.front.x, this.front.y], [this.front.z, this.front.w]] as const) {
          const since = asFloat(age.sub(late).toVar());
          const sweep = gustNode(since).mul(power).toVar();
          bend.x.addAssign(whip(since).mul(power));
          light.assign(light.mul(sweep.oneMinus().max(0)).add(crestLight(since).mul(power)));
          down.assign(max(down, sweep));
          up.assign(max(up, humpNode(since).mul(power)));
        }
        bend.addAssign(vec2(down.mul(1.05), down.mul(-0.12)));

        for (let i = 0; i < RINGS; i++) {
          const ring = asVec4(this.ringNodes.element(i));
          const away = vec2(x.sub(ring.x), z.sub(ring.y)).toVar();
          const far = length(away).toVar();
          const at = ring.z.sub(far.div(RING_SPEED)).toVar();
          const reach = smoothstep(26, 10, far);
          const force = gustNode(asFloat(at)).mul(ring.w).mul(reach).toVar();
          bend.addAssign(away.div(far.add(0.4)).mul(force.mul(1.05).add(whip(asFloat(at)).mul(ring.w))));
          light.assign(light.mul(force.oneMinus().max(0)).add(crestLight(asFloat(at)).mul(ring.w).mul(reach)));
          down.assign(max(down, force));
          up.assign(max(up, humpNode(asFloat(at)).mul(ring.w).mul(reach)));
        }

        // Sotto il puntatore l'erba si apre, come sotto una mano.
        const hand = vec2(x.sub(this.touch.x), z.sub(this.touch.y)).toVar();
        const near = length(hand).toVar();
        // Lontano la mano è più grande, così sullo schermo resta della stessa misura.
        const palm = smoothstep(0.17, 0.03, near.div(float(EYE).sub(z).max(4))).mul(this.touch.z).toVar();
        bend.addAssign(hand.div(near.add(0.3)).mul(palm.mul(1.15)));
        light.assign(max(light, smoothstep(0.12, 0.5, palm).mul(1.4)));
        const press = down.sub(up).add(palm.mul(0.9));
        return vec4(bend.clamp(-1.5, 1.5), light.clamp(-0.6, 1.7), press.clamp(-1.8, 1.2));
      })(),
    );
  }
}

/** Forza di una raffica `since` secondi dopo il suo arrivo: sale di colpo, tiene, si spegne. */
function gust(since: number): number {
  if (since <= 0) return 0;
  const rise = least(1, since / 0.2);
  return rise * rise * (3 - 2 * rise) * Math.exp(-most(0, since - 0.5) * 1.7);
}
const gustNode = (since: FloatNode): FloatNode => asFloat(smoothstep(0, 0.2, since).mul(exp(since.sub(0.5).max(0).mul(-1.7))));
/** Il colpo di frusta dell'erba che si rialza. */
const whip = (since: FloatNode): FloatNode => asFloat(sin(since.mul(8.5)).mul(exp(since.max(0).mul(-1.5))).mul(step(0, since)).mul(0.2));
/** La cresta chiara che corre davanti alla raffica, preceduta da un filo d'ombra. */
const crestLight = (since: FloatNode): FloatNode =>
  asFloat(
    smoothstep(-0.03, 0.02, since).mul(smoothstep(0.62, 0.12, since)).mul(1.65)
      .sub(smoothstep(-0.2, -0.04, since).mul(smoothstep(0.02, -0.03, since)).mul(0.6)),
  );
/** La gobba del fronte: il campo si solleva un attimo prima di coricarsi, come un'onda che passa sotto. */
const humpNode = (since: FloatNode): FloatNode => asFloat(smoothstep(-0.16, 0.02, since).mul(smoothstep(0.3, 0.04, since)).mul(1.7));
/** Quanto si muove il terreno sotto l'erba: il campo respira come il mare. */
const heave = (w: Vec4Node): FloatNode => asFloat(w.x.mul(0.16).sub(w.w.mul(0.3)));
/** La stessa gobba, contata dalla CPU per gli attrezzi. */
const hump = (since: number): number => ramp(since, -0.16, 0.02) * (1 - ramp(since, 0.04, 0.3));

// ------------------------------------------------------------------ colori

/**
 * La scala del tramonto: 0 è la luce del sole, 8 la prugna del primo piano. Tutto ciò che è dipinto a mano nel set è un
 * punto di questa scala: dove passa la raffica si sale di un gradino, dove cade un'ombra si scende.
 */
function sunsetScale(kit: SetKit): (value: FloatNode) => Vec3Node {
  // L'oro nasce dal rame a piena luce: schiarirlo col bianco lo farebbe rosa.
  const gold = kit.tone('copper').mul(1.27);
  const inks = [
    gold.mul(0.95).add(kit.tone('cream').mul(0.3)),
    gold.add(kit.tone('cream').mul(0.09)),
    mix(gold, kit.tone('accent'), 0.38),
    mix(gold, kit.tone('accent'), 0.88),
    mix(kit.tone('accent', -0.1), kit.tone('tint3'), 0.25),
    mix(kit.tone('tint3', -0.12), kit.tone('accent', 0, 'mid'), 0.45),
    mix(kit.tone('tint3', 0, 'mid'), kit.tone('secondary'), 0.55),
    mix(kit.tone('secondary'), kit.tone('secondary', 0, 'mid'), 0.4),
    mix(kit.tone('secondary', 0, 'mid'), kit.tone('secondary', 0, 'shade'), 0.45),
  ];
  return (value) => {
    let color = asVec3(inks[0]);
    for (let i = 1; i < inks.length; i++) color = asVec3(mix(color, inks[i]!, value.sub(i - 1).clamp(0, 1)));
    return color;
  };
}

/** Campiture nette: il valore cambia a mezzi gradini, con un bordo da pennello. */
const facet = (value: FloatNode): FloatNode => {
  const half = value.mul(2).toVar();
  return asFloat(half.floor().add(smoothstep(0.34, 0.66, fract(half))).div(2));
};

/** Campo e cielo non hanno spigoli da ripassare: la loro normale è di taglio, così il compositore perdona i piccoli salti di profondità. */
function quiet(materials: CelMaterials, seed: FloatNode, layer: number = LAYER.set): THREE.MRTNode {
  const grazing = vec3(0, 1, screenUV.y.mul(-2).add(1).mul(materials.uniforms.tanHalfFov)).normalize();
  return mrt({
    partId: vec4(fract(seed.mul(0.6180339)), fract(seed.mul(0.7548776)), fract(seed.mul(0.5698402)), 0),
    normal: vec4(packNormalToRGB(grazing), layer),
  });
}

/** Tante copie della stessa sagoma, piazzate dallo shader con gli attributi `at` (quattro numeri a testa). */
function crowd(geometry: THREE.BufferGeometry, material: THREE.Material, at: Record<string, readonly number[]>): THREE.InstancedMesh {
  let count = 0;
  for (const [name, values] of Object.entries(at)) {
    count = values.length / 4;
    geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(values), 4));
  }
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const still = new THREE.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, still);
  mesh.frustumCulled = false;
  mesh.raycast = () => undefined;
  return mesh;
}

// ------------------------------------------------------------------ attrezzi: misure

/** Il sole, in unità dello sfondo (1 = metà altezza dello schermo). */
const SUN = { x: -0.13, y: 0.03, radius: 0.9, set: 0.36 };
/** Il binario sta sulla terza cresta: una curva larga attorno all'ulivo. */
const RAIL = { ridge: 2, from: -9.4, to: 3.25, rest: -1.15, gauge: 0.32, bow: 0.03 };
const railZ = (x: number): number => -8.35 + RAIL.bow * (x + 0.8) ** 2;
const railY = (x: number): number => groundY(RAIL.ridge, x, railZ(x)) + 0.16;
const SCARECROW = { x: -3.45, z: -5.35 };
const SLATE = { x: worldX(0.2595, -1.6), z: -1.6 };
const FARM = { x: worldX(0.6, -14.7), z: -14.7 };
/** La strada dei cipressi: dal casolare viene avanti verso destra. */
const ROAD = { from: worldX(0.64, -14.9), to: worldX(0.995, -11.4), far: -14.9, near: -11.4 };
const roadZ = (x: number): number => ROAD.far + clamp((x - ROAD.from) / (ROAD.to - ROAD.from), 0, 1) ** 1.3 * (ROAD.near - ROAD.far);
const REEL = { x: 4.25, z: -5.1, radius: 0.94 };
/** Dove il carrello tocca il respingente: tra il tronco e la bobina, dove si vede. */
const RAIL_END = RAIL.to - 0.75;
/** Le ombre lunghe che il campo sa disegnare. */
const CASTERS = 13;

// ------------------------------------------------------------------ set

export function create({ kit, rig, materials, emit, reducedMotion }: SetContext): HubSet {
  const rnd = random(19);
  const take = rig.root.userData.ripresa as Ripresa | undefined;
  const wind = new Wind(reducedMotion);
  const sunset = sunsetScale(kit);
  /** 0 = sole alto, 1 = sole dietro la cresta. */
  const dusk = uniform(0);
  /** 0 = a fuoco il primo piano, 1 = a fuoco il fondo. */
  const focus = uniform(0);
  /** Quota del sole nel cielo: entrando in scena sorge da dietro le colline. */
  const sunrise = uniform(0);

  // ---------------------------------------------------------------- cielo
  const sunAt = vec2(SUN.x, dusk.mul(-SUN.set).add(SUN.y).add(sunrise));
  const sky = kit.sky({
    stops: [{ at: -1, slot: 'accent' }],
    over: (at) =>
      asVec3(
        Fn(() => {
          const broad = kit.grain(asVec2(at.mul(vec2(0.16, 0.22)))).toVar();
          const stroke = kit.grain(asVec2(at.mul(vec2(0.42, 0.6)))).toVar();
          const rough = broad.g.sub(0.5).mul(0.1).add(stroke.g.sub(0.5).mul(0.05)).toVar();
          // Fasce tagliate con le forbici: chiare all'orizzonte, terracotta in alto.
          const height = at.y.add(rough).add(dusk.mul(0.2)).toVar();
          const value = float(3.5).toVar();
          for (const [edge, to] of [[0.06, 3.85], [0.28, 4.25], [0.5, 4.7], [0.7, 5.2], [0.88, 5.75]] as const) {
            value.assign(mix(value, to, smoothstep(edge - 0.006, edge + 0.006, height)));
          }
          value.addAssign(dusk.mul(0.55));
          const reach = length(at.sub(sunAt)).add(stroke.g.sub(0.5).mul(0.012)).toVar();
          const glow = reach.add(broad.r.sub(0.5).mul(0.05)).toVar();
          value.subAssign(step(glow, SUN.radius + 0.3).mul(0.35).add(step(glow, SUN.radius + 0.13).mul(0.45)));
          // Il disco è a fasce: più scende verso la terra, più si fa arancio.
          const low = sunAt.y.sub(at.y).div(SUN.radius).add(rough.mul(0.35)).toVar();
          const face = float(0.5).toVar();
          for (const [edge, to] of [[-0.6, 0.95], [-0.28, 1.4], [-0.02, 1.85], [0.18, 2.25], [0.34, 2.6]] as const) {
            face.assign(mix(face, to, smoothstep(edge - 0.005, edge + 0.005, low)));
          }
          face.addAssign(dusk.mul(0.7));
          value.assign(mix(face, value, smoothstep(SUN.radius - 0.003, SUN.radius + 0.003, reach)));
          return sunset(asFloat(value)).mul(broad.r.sub(0.5).mul(0.12).add(stroke.g.sub(0.5).mul(0.09)).add(1));
        })(),
      ),
  });
  const onSun = step(length(positionLocal.xy.div((EYE + 31) * (TALL / 2)).sub(sunAt)), SUN.radius);
  (sky.material as THREE.MeshBasicNodeMaterial).mrtNode = quiet(materials, asFloat(onSun.mul(7).add(199)));

  // Nuvole lunghe e piatte: pile di lame affusolate, ritagliate nella carta. Ogni nuvola scorre in blocco.
  const clouds = kit.piece('nuvole', { entrance: 'none', loose: 0 });
  {
    const bars: number[] = [];
    const looks: number[] = [];
    /** Lame di una nuvola: scarto, lunghezza, spessore e valore rispetto a quella di mezzo. */
    const pile = [
      [0, 0, 1, 1, 0], [0.26, 0.95, 0.56, 0.95, 0.25], [-0.36, 0.7, 0.4, 0.7, 0.45],
      [-0.3, -0.85, 0.66, 0.6, -0.5], [0.5, -0.75, 0.42, 0.5, -0.35], [0.12, -1.6, 0.36, 0.36, -1],
    ] as const;
    const cloud = (fx: number, fy: number, half: number, tall: number, value: number, pace: number, id: number): void => {
      const z = -29.6 + id * 0.08;
      const flip = id % 2 ? -1 : 1;
      pile.forEach(([dx, dy, wide, high, shade], i) => {
        bars.push(dx * half * flip, worldY(fy, z) + dy * tall, half * wide, tall * high);
        looks.push(worldX(fx, z), z + i * 0.01, value + shade, pace + id * 0.001);
      });
    };
    cloud(0.63, 0.052, 7.4, 0.36, 6.1, 0.3, 0);
    cloud(0.13, 0.1, 6.4, 0.42, 5.9, 0.24, 1);
    cloud(1.04, 0.16, 7.8, 0.5, 5.8, 0.2, 2);
    cloud(0.4, 0.265, 4.6, 0.2, 4.1, 0.3, 3);
    cloud(-0.1, 0.3, 6.6, 0.42, 5.3, 0.22, 4);
    cloud(0.82, 0.34, 6.4, 0.34, 5, 0.25, 5);
    cloud(0.5, 0.44, 5.6, 0.17, 3.8, 0.34, 6);
    cloud(0.13, 0.465, 5, 0.22, 4.5, 0.28, 7);
    cloud(0.35, 0.535, 5.4, 0.13, 3.6, 0.38, 8);
    const columns = 18;
    const position: number[] = [];
    const faces: number[] = [];
    for (let i = 0; i <= columns; i++) {
      const x = -cosine((i / columns) * PI);
      const body = most(0, 1 - abs(x) ** 2.4) ** 0.8;
      // Sopra la lama fa le gobbe, sotto è tesa.
      position.push(x, -body * 0.6, -1, x, body * (0.86 + 0.24 * sine(x * 8.5 + 0.8)), 1);
      if (i > 0) faces.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2, i * 2 + 1, i * 2 - 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(faces);
    const bar = attribute<'vec4'>('aBar', 'vec4');
    const look = attribute<'vec4'>('aLook', 'vec4');
    const p = positionGeometry;
    const span = 80;
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.positionNode = vec3(
      mod(look.x.add(wind.drift.mul(look.w)).add(span / 2), span).sub(span / 2).add(bar.x).add(p.x.mul(bar.z)),
      bar.y.add(p.y.mul(bar.w)),
      look.y,
    );
    const high = varying(p.z);
    const value = varying(look.z);
    material.colorNode = asVec4(
      Fn(() => {
        const stroke = kit.grain(asVec2(positionWorld.xy.mul(vec2(0.03, 0.09)))).toVar();
        // Il sole è basso: ogni lama ha la pancia accesa e la schiena in ombra.
        const lit = smoothstep(0.1, -0.1, high.add(0.45).add(stroke.g.sub(0.5).mul(1.1)));
        return vec4(sunset(asFloat(value.sub(lit.mul(1.1)).add(dusk.mul(0.5)))).mul(stroke.r.sub(0.5).mul(0.16).add(1)), 1);
      })(),
    );
    material.mrtNode = quiet(materials, asFloat(varying(look.w.mul(1000)).add(0.5).floor().add(400)));
    kit.owns(material);
    clouds.group.add(crowd(geometry, material, { aBar: bars, aLook: looks }));
  }

  // ---------------------------------------------------------------- campo
  const heights = RIDGES.map(() => 0);
  const lift = uniformArray(heights, 'float');
  const casters = Array.from({ length: CASTERS }, () => new THREE.Vector4(0, 99, 0.001, 0));
  const casterNodes = uniformArray(casters, 'vec4');
  /** Le ombre corrono dal sole verso chi guarda: il sole sta un po' a sinistra, e la prospettiva le apre a ventaglio. */
  const slant = -(SUN.x * (EYE + 31) * (TALL / 2)) / (EYE + 31);
  const reach = uniform(2.4);
  const shadows = (x: FloatNode, z: FloatNode): FloatNode =>
    asFloat(
      Fn(() => {
        const dark = float(0).toVar();
        for (let i = 0; i < CASTERS; i++) {
          const c = asVec4(casterNodes.element(i));
          const down = z.sub(c.y);
          const far = down.div(c.w.mul(reach).max(0.01)).toVar();
          const side = x.sub(c.x).sub(down.mul(slant)).abs().div(c.z.mul(far.mul(-0.5).add(1)).max(0.001));
          dark.assign(max(dark, smoothstep(1.1, 0.85, side).mul(smoothstep(-0.03, 0.02, far)).mul(smoothstep(1, 0.8, far))));
        }
        return dark;
      })(),
    );
  /** Pieghe larghe del campo, come in un panno. */
  const folds = (x: FloatNode, z: FloatNode): FloatNode =>
    asFloat(
      sin(x.mul(0.62).add(z.mul(1.35)).add(sin(x.mul(0.27).add(z.mul(0.4))).mul(1.9)))
        .add(sin(x.mul(1.7).sub(z.mul(2.1)).add(0.7)).mul(0.35))
        .mul(0.5),
    );
  /** La strada bianca dei cipressi, sulla quarta cresta: dal casolare verso chi guarda. */
  const lane = (x: FloatNode, z: FloatNode): FloatNode => {
    const middle = x.sub(ROAD.from).div(ROAD.to - ROAD.from).clamp(0, 1).pow(1.3).mul(ROAD.near - ROAD.far).add(ROAD.far + 0.42);
    return asFloat(smoothstep(0.3, 0.2, z.sub(middle).abs()).mul(step(ROAD.from - 1.6, x)));
  };
  /** Il riflesso del pannello che corre sull'erba davanti: x sullo schermo, distanza dalla camera e forza. */
  const glint = uniform(new THREE.Vector3(0, 12, 0));
  /** Il controluce sulle creste: pieno vicino, quasi niente dove la collina si staglia già contro il sole. */
  const rim = (depth: FloatNode): FloatNode => asFloat(smoothstep(33, 15, depth).mul(0.85).add(0.15));
  /** Il valore di un punto del campo: cresta in controluce, poi giù nell'ombra, con le onde del vento sopra. */
  const fieldValue = (x: FloatNode, z: FloatNode, q: FloatNode, base: FloatNode, w: Vec4Node): FloatNode =>
    asFloat(
      Fn(() => {
        const depth = float(EYE).sub(z).toVar();
        // In primo piano la luce passa tra i cespugli della cresta e si allunga a lingue verso chi guarda.
        const comb = sin(x.mul(1.35).add(sin(x.mul(0.53).add(0.8)).mul(2.2)).sub(z.mul(slant * 1.35)));
        const tongues = smoothstep(0.12, 0.3, comb).mul(smoothstep(0.35, 1.1, q)).mul(smoothstep(8.5, 3, q)).mul(smoothstep(11.5, 10, depth));
        const value = base
          .sub(tongues.mul(1.35))
          .sub(smoothstep(0.32, 0.02, q).mul(0.9).mul(rim(depth)))
          .add(smoothstep(0.15, 0.95, q).mul(smoothstep(8.5, 12, depth).mul(0.65).add(0.6)))
          .add(folds(x, z).mul(0.5))
          .add(shadows(x, z).mul(1.75))
          .add(smoothstep(1.1, 0.75, length(vec2(x.div(2.5), z.sub(0.1).div(1.9)))).mul(1.4))
          .sub(w.z.mul(rim(depth).mul(0.9).add(0.9)))
          .sub(smoothstep(1.08, 0.86, length(vec2(x.div(depth.mul(WIDE)).add(0.5).sub(glint.x).div(0.095), log(depth.max(1).div(glint.y)).div(0.4)))).mul(glint.z).mul(2.8))
          .add(dusk.mul(0.6))
          .toVar();
        // Il fuoco sul fondo: le colline lontane prendono ancora contrasto e il primo piano si spegne nella prugna.
        const crisp = smoothstep(14, 20, depth).mul(focus.mul(0.6).add(0.4));
        value.assign(mix(value, value.sub(3.3).mul(1.5).add(3.5), crisp));
        value.assign(mix(value, 7.8, smoothstep(14, 9.5, depth).mul(focus).mul(0.72)));
        return mix(value, 1.7, lane(x, z));
      })(),
    );

  const hillMaterial = new THREE.MeshBasicNodeMaterial();
  hillMaterial.name = 'albero-campo';
  {
    const field = asVec4(varying(attribute<'vec4'>('aField', 'vec4')));
    const p = positionWorld;
    hillMaterial.positionNode = positionLocal.add(vec3(0, heave(wind.field(asFloat(positionLocal.x), asFloat(positionLocal.z))), 0));
    hillMaterial.colorNode = asVec4(
      Fn(() => {
        const w = wind.field(asFloat(p.x), asFloat(p.z)).toVar();
        // Pennellate nel verso delle lame, in su e verso destra; `px` è la x raddrizzata, se no ai lati la prospettiva le storce.
        const depth = float(EYE).sub(p.z);
        const px = p.x.mul(depth.add(field.y)).div(depth.max(0.5)).toVar();
        const strokes = kit.grain(asVec2(vec2(px.mul(0.13).sub(field.y.mul(0.24)), px.mul(0.44).add(field.y.mul(0.24)).sub(w.x.mul(0.05)).add(field.z.mul(0.37))))).toVar();
        const wash = kit.grain(asVec2(vec2(p.x.mul(0.06), p.z.mul(0.09)))).toVar();
        const value = fieldValue(asFloat(p.x), asFloat(p.z), asFloat(field.w), asFloat(field.x), asVec4(w)).add(strokes.g.sub(0.5).mul(0.95));
        return vec4(sunset(facet(asFloat(value))).mul(wash.r.sub(0.5).mul(0.14).add(1)), 1);
      })(),
    );
    hillMaterial.mrtNode = quiet(materials, asFloat(field.z.mul(3).add(300)));
    kit.owns(hillMaterial);
  }
  const hills = RIDGES.map((_, i) => {
    const piece = kit.piece(`cresta-${i}`, { entrance: 'rise', delay: 0.02 + i * 0.07, loose: 0, tap: 'Soffia qui' });
    piece.mesh(hillGeometry(i), hillMaterial).frustumCulled = false;
    return piece;
  });

  // ---------------------------------------------------------------- erba
  const NEAR_BLADES: readonly Blade[] = [
    [-0.24, 0.16, 0.72, 0.062, 0.02],
    [-0.1, 0.36, 1, 0.075, 0],
    [0.04, 0.64, 0.88, 0.072, 0.03],
    [0.1, 0.24, 0.6, 0.07, 0.05],
    [0.2, 0.9, 0.62, 0.062, 0.01],
  ];
  const FAR_BLADES: readonly Blade[] = [[-0.26, 0.24, 0.72, 0.115, 0.02], [-0.04, 0.46, 1, 0.13, 0], [0.18, 0.82, 0.74, 0.115, 0.03]];

  /** Il ciuffo è piantato in `aRoot` (x, y, z, altezza); `aTuft` = distanza dalla cresta, valore, cresta, caso. */
  const tuftMaterial = (layer: number, golden = false): THREE.MeshBasicNodeMaterial => {
    const root = attribute<'vec4'>('aRoot', 'vec4');
    const tuft = attribute<'vec4'>('aTuft', 'vec4');
    const t = uv().y as unknown as FloatNode;
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.name = 'albero-erba';
    material.positionNode = asVec3(
      Fn(() => {
        const w = wind.field(asFloat(root.x), asFloat(root.z)).toVar();
        const shape = positionGeometry.toVar();
        // La lama ruota attorno al piede, sempre di più verso la punta: si corica senza allungarsi.
        const lean = w.xy.mul(t.mul(0.55).add(0.45)).clamp(-1.3, 1.3).toVar();
        const x = shape.x.mul(tuft.w.mul(0.3).add(1)).add(sin(lean.x).mul(shape.y));
        const y = shape.y.mul(cos(lean.x)).mul(cos(lean.y.mul(0.8)));
        const z = shape.z.add(shape.x.mul(tuft.w).mul(0.3)).add(sin(lean.y).mul(shape.y));
        const rise = asFloat(lift.element(int(tuft.z.add(0.5))));
        return vec3(x, y, z).mul(root.w).add(vec3(root.x, root.y.add(rise).add(heave(asVec4(w))), root.z));
      })(),
    );
    const ground = varying(golden ? tuft.y : fieldValue(asFloat(root.x), asFloat(root.z), asFloat(tuft.x), asFloat(tuft.y), wind.field(asFloat(root.x), asFloat(root.z))));
    const shade = golden
      ? mix(float(3.4), float(0), smoothstep(0.2, 0.7, t))
      : mix(float(0.6), varying(rim(asFloat(float(EYE).sub(root.z)))).negate(), smoothstep(0.05, 0.85, t));
    material.colorNode = asVec4(Fn(() => vec4(sunset(facet(asFloat(ground.add(shade)))), 1))());
    material.mrtNode = quiet(materials, asFloat(varying(tuft.z).mul(3).add(300)), layer);
    return kit.owns(material);
  };

  const plant = (ridges: readonly number[], blades: readonly Blade[], rows: number): THREE.InstancedMesh => {
    const roots: number[] = [];
    const tufts: number[] = [];
    for (const i of ridges) {
      const ridge = RIDGES[i]!;
      const half = (WIDE / 2) * (EYE - ridge.z) * 1.12;
      ridge.rows.forEach((q, row) => {
        const gap = ridge.step * (1 + row * 0.12);
        for (let x = -half + rnd(0, gap); x < half; x += gap * rnd(0.6, 1.4)) {
          const z = ridge.z + q + rnd(-0.1, 0.1) * (1 + row);
          // L'erba cresce a isole: dove è fitta è anche più alta, tra un'isola e l'altra si vede il campo dipinto.
          const island = 0.5 + 0.5 * sine(x * (5.2 / (EYE - ridge.z) + 0.55) + i * 2.3 + row * 0.9 + sine(x * 0.31 + i) * 1.7);
          const fx = x / (WIDE * (EYE - z)) + 0.5;
          // Ai lati ci sono i testi della base: lì il disegno resta rado.
          const calm = i < 3 && (fx < 0.2 || fx > 0.77) ? 0.5 : 1;
          if (rnd() > (row > 0 ? 0.2 + island * 0.8 : 1) * calm) continue;
          if (i === RAIL.ridge && abs(z - railZ(x)) < 0.5 && x < RAIL.to + 0.4) continue;
          if (i === 0 && abs(x) < 2.2 && z > -1.7) continue;
          if (i === 3 && x > ROAD.from - 1.6 && abs(z - roadZ(x) - 0.42) < 0.5) continue;
          const tall = ridge.size * rnd(0.6, 0.85) * (0.75 + island * 0.75);
          const hue = rnd(-0.3, 0.3);
          const twist = rnd(-1, 1);
          // Niente erba dentro la bobina, dove bucherebbe la lamiera, né davanti al ciak, dove pare uno scarabocchio.
          if (i === 1 && x > REEL.x - 1.5 && x < REEL.x + 0.8 && z > REEL.z - 0.6 && z < REEL.z + 0.5) continue;
          if (i === 0 && x > SLATE.x - 0.9 && x < SLATE.x + 0.45 && z > SLATE.z - 0.1) continue;
          roots.push(x, groundY(i, x, z) - 0.05, z, tall);
          tufts.push(q * slopeOf(i), ridge.value + hue, i, twist);
        }
      });
    }
    return crowd(tuftGeometry(blades, rows), tuftMaterial(LAYER.set), { aRoot: roots, aTuft: tufts });
  };
  const meadow = kit.piece('erba', { entrance: 'none', loose: 0 });
  meadow.group.add(plant([0, 1], NEAR_BLADES, 4), plant([2, 3, 4, 5], FAR_BLADES, 2));

  // Avena selvatica, come quella dell'oggetto: poche spighe d'oro contro la prugna del primo piano.
  {
    const roots: number[] = [];
    const tufts: number[] = [];
    const sow = (i: number, fx: number, q: number, count: number, size: number): void => {
      const z0 = RIDGES[i]!.z + q;
      for (let k = 0; k < count; k++) {
        const z = z0 + rnd(-0.25, 0.25);
        const x = worldX(fx, z0) + (k - count / 2) * 0.2 * size + rnd(-0.08, 0.08);
        roots.push(x, groundY(i, x, z) - 0.05, z, size * rnd(0.75, 1.1));
        tufts.push(q, 1.6 + rnd(-0.5, 0.5), i, rnd(-1, 1));
      }
    };
    for (const [fx, q, count, size] of [
      [0.035, 1.2, 3, 1.05], [0.11, 0.4, 2, 0.9], [0.195, 0.2, 2, 0.8], [0.315, 0.1, 3, 0.72],
      [0.745, 0.5, 3, 0.86], [0.81, 1.4, 2, 1.05], [0.9, 0.5, 3, 0.95], [0.965, 1.6, 3, 1.15],
    ] as const) {
      sow(0, fx, q, count, size);
    }
    for (const [fx, count] of [[0.06, 2], [0.225, 2], [0.37, 2], [0.7, 2], [0.88, 3], [0.955, 2]] as const) sow(1, fx, 0.1, count, 0.82);
    meadow.group.add(crowd(oatGeometry(), tuftMaterial(LAYER.set, true), { aRoot: roots, aTuft: tufts }));
  }

  // ---------------------------------------------------------------- il binario e il carrello con la macchina da presa
  const track = kit.piece('binario', { entrance: 'rise', delay: 0.2, loose: 0.2 });
  {
    const line = (offset: number, up: number): Vec3[] => Array.from({ length: 41 }, (_, i) => {
      const x = RAIL.from + ((RAIL.to - RAIL.from) * i) / 40;
      const turn = 2 * RAIL.bow * (x + 0.8);
      return [x - offset * turn, railY(x) + up, railZ(x) + offset] as const;
    });
    for (const side of [-1, 1]) track.add(tube(line(side * RAIL.gauge, 0), 0.032, 80, 5), 'steel', { tone: 0.1, outline: 21 });
    const ties: SetPlacement[] = [];
    for (let x = RAIL.from + 0.2; x < RAIL.to; x += 0.46) ties.push({ at: [x, railY(x) - 0.06, railZ(x)], rot: [0.1, -2 * RAIL.bow * (x + 0.8), 0], outline: 22 });
    track.scatter(box(0.17, 0.06, 0.98, 0), 'tint1', ties);
    const end = RAIL.to + 0.05;
    track.add(box(0.12, 0.42, 0.9, 0.02), 'tint1', { at: [end, railY(end) + 0.12, railZ(end)] });
    track.add(box(0.06, 0.16, 0.94, 0.02), 'signal', { at: [end - 0.08, railY(end) + 0.22, railZ(end)] });
  }

  const dolly = kit.piece('carrello', { entrance: 'drop', delay: 0.42, loose: 0.5, tap: 'Spingi il carrello' });
  dolly.add(box(1.3, 0.1, 0.72, 0.02), 'tint1', { at: [0, 0.2, 0], tone: 0.04 });
  dolly.add(box(1.34, 0.05, 0.76, 0.01), 'copper', { at: [0, 0.14, 0], tone: -0.1 });
  dolly.scatter(
    cylinder(0.12, 0.12, 0.07, 14, 0.01),
    'gunmetal',
    [[-0.44, 0.3], [0.44, 0.3], [-0.44, -0.3], [0.44, -0.3]].map(([x, z]) => ({ at: [x!, 0.1, z!], rot: FACE_FRONT })),
  );
  // La spinta del macchinista e il suo sgabello.
  for (const z of [-0.26, 0.26]) dolly.add(tube([[-0.6, 0.2, z], [-0.74, 0.46, z], [-0.98, 0.84, z]], 0.028, 8, 6), 'copper', { outline: 23 });
  dolly.add(cylinder(0.042, 0.042, 0.7, 10, 0.01), 'rubber', { at: [-0.98, 0.84, 0], rot: FACE_FRONT });
  dolly.add(cylinder(0.035, 0.035, 0.34, 8, 0), 'gunmetal', { at: [-0.42, 0.4, 0] });
  dolly.add(cylinder(0.17, 0.14, 0.07, 16, 0.02), 'accent', { at: [-0.42, 0.59, 0] });
  for (const [x, z] of [[-0.12, 0.26], [0.46, 0.2], [0.2, -0.28]]) dolly.add(tube([[x!, 0.24, z!], [0.16, 0.86, 0]], 0.034, 4, 6), 'copper', { outline: 24, tone: -0.05 });
  dolly.add(cylinder(0.1, 0.13, 0.1, 12, 0.01), 'gunmetal', { at: [0.16, 0.88, 0] });
  const head = dolly.moving('macchina', [0.16, 0.93, 0]);
  head.add(box(0.54, 0.36, 0.28, 0.03), 'gunmetal', { at: [0, 0.2, 0], tone: -0.35 });
  head.add(box(0.36, 0.24, 0.02, 0.005), 'gunmetal', { at: [-0.02, 0.21, 0.15], tone: -0.1 });
  head.add(box(0.55, 0.05, 0.29, 0.005), 'accent', { at: [0, 0.07, 0] });
  head.add(box(0.42, 0.18, 0.12, 0.01), 'gunmetal', { at: [0, 0.44, 0], tone: -0.35, outline: 25 });
  for (const x of [-0.19, 0.21]) {
    head.add(cylinder(0.225, 0.225, 0.14, 26, 0.02), 'gunmetal', { at: [x, 0.58, 0], rot: FACE_FRONT, tone: -0.35, outline: 25 });
    head.add(cylinder(0.075, 0.075, 0.17, 14, 0.01), 'copper', { at: [x, 0.58, 0], rot: FACE_FRONT });
  }
  head.add(cylinder(0.1, 0.1, 0.16, 16, 0.01), 'steel', { at: [0.33, 0.21, 0], rot: [0, 0, PI / 2], tone: -0.2 });
  head.add(new THREE.CylinderGeometry(0.25, 0.14, 0.2, 4, 1, true).rotateY(PI / 4).rotateZ(-PI / 2), 'rubber', { at: [0.5, 0.21, 0] });
  head.add(cylinder(0.045, 0.06, 0.34, 10, 0.01), 'rubber', { at: [-0.4, 0.34, 0.08], rot: [0, 0, PI / 2 + 0.18] });
  const crank = head.moving('manovella', [-0.12, 0.2, 0.18]);
  crank.add(box(0.03, 0.18, 0.02, 0), 'steel', { at: [0, 0.07, 0] });
  crank.add(cylinder(0.026, 0.026, 0.09, 8, 0), 'signal', { at: [0, 0.15, 0.05], rot: FACE_FRONT });

  // ---------------------------------------------------------------- il casolare e il filare di cipressi
  const farmAt: Vec3 = [FARM.x, groundY(3, FARM.x, FARM.z) - 0.05, FARM.z];
  const farm = kit.piece('casolare', { at: farmAt, rot: [0, 0.12, 0], entrance: 'rise', delay: 0.5, loose: 0.8, tap: 'Bussa al casolare' });
  farm.add(extrude([[-0.52, 0], [0.52, 0], [0.52, 0.72], [0, 1.16], [-0.52, 0.72]], 0.9, 0.01), 'secondary', { tone: -0.46 });
  farm.add(box(1.05, 0.56, 0.7, 0), 'secondary', { at: [1, 0.28, -0.1], tone: -0.58 });
  for (const side of [-1, 1]) farm.add(box(0.78, 0.09, 1.08, 0), 'board', { at: [side * 0.3, 0.98, 0.02], rot: [0, 0, -side * 0.7], tone: -0.85, outline: 26 });
  farm.add(extrude([[-0.5, 0], [0.5, 0], [0.5, 0.05], [-0.1, 0.36], [-0.5, 0.08]], 1.2, 0), 'board', { at: [1, 0.55, -0.1], rot: [0, PI / 2, 0], tone: -0.85 });
  // Il camino sta sul tetto alto, prima dei cipressi: il fumo deve uscire da casa, non da un albero.
  farm.add(box(0.17, 0.52, 0.17, 0), 'secondary', { at: [0.3, 1.12, -0.1], tone: -0.3 });
  farm.add(box(0.25, 0.07, 0.25, 0), 'board', { at: [0.3, 1.4, -0.1], tone: -0.75 });
  farm.add(box(0.24, 0.4, 0.04, 0), 'board', { at: [-0.2, 0.2, 0.46], tone: -0.75 });
  farm.add(box(0.36, 0.36, 0.04, 0), 'board', { at: [0.2, 0.55, 0.46], tone: -0.8 });
  farm.add(box(0.22, 0.22, 0.04, 0), 'board', { at: [1.05, 0.3, 0.27], tone: -0.75 });
  const lamp = farm.moving('finestra', [0.2, 0.55, 0.5]);
  for (const [x, y] of [[-0.08, -0.08], [0.08, -0.08], [-0.08, 0.08], [0.08, 0.08]]) lamp.add(box(0.13, 0.13, 0.02, 0), 'cream', { at: [x!, y!, 0], glow: 1, outline: 27 });
  /** L'alone della finestra, a gradini, e i raggi che lancia accendendosi: da 0 (partono) a 1 (spariti). */
  const halo = uniform(0);
  const gleam = uniform(1);
  {
    const at = uv().sub(0.5).mul(7.2).toVar();
    const far = length(at).toVar();
    const soft = far.add(kit.grain(asVec2(uv())).g.sub(0.5).mul(0.2)).toVar();
    const steps = step(soft, 0.34).mul(0.16).add(step(soft, 0.64).mul(0.1)).add(step(soft, 1.1).mul(0.09)).mul(halo);
    // Dodici aghi, uno lungo e uno corto: escono dalla finestra e si accorciano correndo via.
    const sector = atan(at.y, at.x).div(TAU).add(1).mul(12).toVar();
    const long = mix(float(1.2), float(2.4), step(0.5, fract(sector.floor().mul(0.5))));
    const left = gleam.oneMinus().toVar();
    const from = left.mul(left).oneMinus().mul(1.5).add(0.62).toVar();
    const along = far.sub(from).div(long.mul(left).max(0.001)).toVar();
    const across = fract(sector).sub(0.5).abs().mul(TAU / 12).mul(far);
    const needle = step(0, along).mul(step(across, along.oneMinus().mul(left).mul(0.18)));
    // Disegnato più vicino all'occhio, sulla linea di vista della finestra: erba e cipressi non lo tagliano.
    const near = 0.76;
    const up = new THREE.Vector3(0, 1, 0);
    const home = new THREE.Vector3(...farmAt);
    const eye = new THREE.Vector3(0, 0, EYE);
    const spot = new THREE.Vector3(0.2, 0.55, 0.52).applyAxisAngle(up, 0.12).add(home).lerp(eye, 1 - near).sub(home).applyAxisAngle(up, -0.12);
    const mesh = farm.mesh(
      new THREE.PlaneGeometry(7.2, 7.2),
      kit.veil(sunset(asFloat(mix(float(2.3), float(0.1), needle))), asFloat(max(steps, needle))),
      { at: [spot.x, spot.y, spot.z], scale: near },
    );
    mesh.raycast = () => undefined;
  }
  // Bersaglio invisibile: la casa è piccola, si deve poter bussare anche un po' di lato.
  const door = farm.mesh(new THREE.BoxGeometry(2.6, 1.9, 1.4), kit.custom(kit.tone('board')), { at: [0.4, 0.7, 0] });
  door.visible = false;

  /** Il camino tossisce quando si bussa. */
  const cough = uniform(0);
  {
    const puffs: number[] = [];
    for (let i = 0; i < 5; i++) puffs.push(i / 5, rnd(0, TAU), rnd(0.8, 1.2), 0);
    const puff = attribute<'vec4'>('aRoot', 'vec4');
    const age = fract(wind.clock.mul(0.16).add(puff.x));
    const blow = asFloat(wind.field(asFloat(float(FARM.x + 0.3)), asFloat(float(FARM.z))).x);
    const size = smoothstep(-0.2, 0.7, age).mul(smoothstep(1, 0.75, age)).mul(puff.z).mul(cough.mul(0.3).add(0.27));
    const material = kit.custom(sunset(asFloat(mix(float(6.2), float(4), varying(age)))), {
      airy: false, seed: 44,
      position: asVec3(
        positionGeometry.mul(size).add(
          vec3(
            age.mul(age).mul(blow.mul(1.6).add(1.1)).add(0.3),
            age.mul(1.4).mul(blow.mul(-0.5).add(1).max(0.25)).add(1.44).add(sin(age.mul(9).add(puff.y)).mul(0.05)),
            -0.1,
          ),
        ),
      ),
    });
    farm.group.add(crowd(new THREE.IcosahedronGeometry(1, 1), material, { aRoot: puffs }));
  }

  const cypress = softLathe([[0.028, 0], [0.032, 0.06], [0.085, 0.085], [0.128, 0.2], [0.135, 0.36], [0.118, 0.56], [0.084, 0.76], [0.04, 0.92], [0, 1.02]], 14);
  {
    // Costole a fiamma: senza, di profilo sarebbero coni.
    const at = cypress.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const y = at.getY(i);
      if (y < 0.07) continue;
      const a = Math.atan2(at.getZ(i), at.getX(i));
      const rib = 1 + 0.13 * sine(a * 5 + y * 9) + 0.05 * sine(y * 30 + a * 3);
      at.setXYZ(i, at.getX(i) * rib + 0.05 * y * y, y, at.getZ(i) * rib);
    }
    cypress.computeVertexNormals();
  }
  /** L'inchino dei cipressi, 0-1: la sorpresa delle tre raffiche. */
  const bow = uniform(0);
  const trees: number[] = [];
  for (let i = 0; i < 9; i++) {
    const x = ROAD.from + 0.1 + ((ROAD.to - ROAD.from) * i) / 8.4;
    const z = roadZ(x);
    const tall = 1.75 + 0.22 * sine(i * 2.4) + i * 0.05;
    trees.push(x, groundY(3, x, z) - 0.08, z, tall);
    if (i < 8) casters[i]!.set(x, z, 0.14 * tall, tall);
  }
  const grove = kit.piece('cipressi', { entrance: 'rise', delay: 0.56, loose: 0 });
  {
    const root = attribute<'vec4'>('aRoot', 'vec4');
    // Ognuno è girato a modo suo: con le stesse costole davanti sarebbero nove timbri.
    const [c, s] = [cos(root.x.mul(7.3)), sin(root.x.mul(7.3))];
    const turned = (v: Vec3Node): Vec3Node => asVec3(vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))));
    const facing = varying(turned(normalGeometry as unknown as Vec3Node));
    const material = new THREE.MeshBasicNodeMaterial();
    material.positionNode = asVec3(
      Fn(() => {
        const w = wind.field(asFloat(root.x), asFloat(root.z)).toVar();
        const p = turned(positionGeometry).toVar();
        const lean = w.x.mul(0.3).add(bow.mul(1.15)).mul(p.y).toVar();
        const x = p.x.mul(root.w).mul(cos(lean)).add(sin(lean).mul(p.y).mul(root.w));
        const y = p.y.mul(root.w).mul(cos(lean.mul(0.8))).sub(p.x.mul(root.w).mul(sin(lean)));
        return vec3(x.add(root.x), y.add(root.y).add(heave(asVec4(w))), p.z.mul(root.w).add(root.z));
      })(),
    );
    const side = kit.grain(asVec2(vec2(positionWorld.x.mul(0.5), positionWorld.y.mul(0.16)))).g.sub(0.5).mul(0.7).sub(facing.x.mul(0.8)).add(facing.y.mul(0.3));
    material.colorNode = vec4(mix(mix(kit.tone('tint2', 0, 'shade'), sunset(asFloat(float(8))), 0.45), kit.tone('tint2', -0.3), smoothstep(0.18, 0.3, side)), 1);
    material.mrtNode = kit.flat('set', 40);
    grove.group.add(crowd(cypress, kit.owns(material), { aRoot: trees }));
  }

  // ---------------------------------------------------------------- la bobina e la pellicola lungo la collina
  const reelY = groundY(1, REEL.x, REEL.z) + REEL.radius * 0.6;
  const reel = kit.piece('bobina', { at: [REEL.x, reelY, REEL.z], rot: [0, -0.22, 0.04], entrance: 'rise', delay: 0.34, loose: 0.6 });
  {
    const R = REEL.radius;
    const holes = Array.from({ length: 5 }, (_, i) => circlePoints(R * 0.25, 18, cosine((i / 5) * TAU + 0.3) * R * 0.58, sine((i / 5) * TAU + 0.3) * R * 0.58).reverse());
    for (const z of [-0.36, 0.36]) reel.add(extrude(circlePoints(R, 44), 0.05, 0.012, holes), 'steel', { at: [0, 0, z], tone: -0.12 });
    // Il buio dietro i fori è un disco, non un tamburo: la parete, vista di taglio, trapelava a puntini dalla lamiera.
    reel.add(new THREE.CircleGeometry(R * 0.86, 36), 'board', { at: [0, 0, 0.2], tone: -0.5 });
    reel.add(cylinder(0.16, 0.16, 0.86, 16, 0.02), 'accent', { rot: FACE_FRONT });
    for (const [r, thick] of [[0.97, 0.035], [0.27, 0.025]]) reel.add(torus(R * r!, thick!, TAU, 40), 'steel', { at: [0, 0, 0.385], tone: 0.3 });
  }

  casters[12]!.set(REEL.x, REEL.z, 0.8, 1.5);

  /** I fotogrammi escono dalla bobina: quanti ne sono passati. */
  const film = uniform(0);
  const strip = kit.piece('pellicola', { entrance: 'right', delay: 0.42, loose: 0.3 });
  {
    const tall = 0.78;
    // Punti del nastro: posto, quota sul campo e quanto è girato (0 in piedi verso chi guarda, 1 di taglio come esce dalla bobina).
    const path: readonly (readonly [x: number, up: number, z: number, turn: number])[] = [
      [4.3, 1.44, -5.1, 1], [3.62, 1.36, -5.1, 0.82], [3.12, 0.82, -5.2, 0.32], [2.5, 0.45, -5.42, 0.05], [1.8, 0.42, -5.62, -0.12], [1.1, 0.42, -5.4, 0.1],
      [0.5, 0.42, -5.58, 0], [0.02, 0.45, -5.46, 0], [-0.24, 0.6, -5.12, 0], [-0.04, 0.76, -4.84, 0], [0.3, 0.72, -4.92, 0], [0.34, 0.58, -5.18, 0], [0.14, 0.56, -5.22, 0],
    ];
    const curve = new THREE.CatmullRomCurve3(path.map(([x, up, z]) => new THREE.Vector3(x, groundY(1, x, z) + up, z)));
    const segments = 96;
    const position: number[] = [];
    const at: number[] = [];
    const faces: number[] = [];
    const p = new THREE.Vector3();
    const last = new THREE.Vector3();
    let run = 0;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      curve.getPoint(t, p);
      if (i > 0) run += p.distanceTo(last);
      last.copy(p);
      const k = t * (path.length - 1);
      const from = path[least(path.length - 2, floor(k))]!;
      const to = path[least(path.length - 1, floor(k) + 1)]!;
      const turn = (from[3] + (to[3] - from[3]) * (k - floor(k))) * (PI / 2);
      for (const side of [-1, 1]) {
        position.push(p.x, p.y + side * cosine(turn) * tall * 0.5, p.z + side * sine(turn) * tall * 0.5);
        at.push(-run / 0.66, (side + 1) / 2);
      }
      if (i > 0) faces.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2, i * 2 + 1, i * 2 - 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(at, 2));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    /** Le sei pose dell'ulivo, una per atto: fermo, la prima piega, il colpo, il massimo, il ritorno, la quiete. */
    const poses = uniformArray([0, 0.35, 0.95, 1.25, 0.65, 0.12], 'float');
    const color = asVec3(
      Fn(() => {
        const u = uv().x.add(film).toVar();
        const v = uv().y.toVar();
        const c = vec2(fract(u).sub(0.5).div(0.44), v.sub(0.5).div(0.31)).toVar();
        const inside = step(c.x.abs(), 1).mul(step(c.y.abs(), 1));
        const hole = step(fract(u.mul(4)).sub(0.5).abs(), 0.26).mul(step(v.sub(0.5).abs().sub(0.4).abs(), 0.035));
        const bend = asFloat(poses.element(int(mod(u.floor(), 6).add(0.5)))).toVar();
        const up = c.y.add(0.74).max(0).toVar();
        const trunk = step(c.x.add(0.06).sub(up.mul(up).mul(bend).mul(0.3)).abs(), up.mul(-0.05).add(0.11)).mul(step(c.y, 0.16)).mul(step(-0.8, c.y));
        const crown = float(0).toVar();
        for (const [x, y, r] of [[-0.34, 0.12, 0.27], [0.02, 0.4, 0.34], [0.36, 0.14, 0.28], [0, 0.08, 0.26]] as const) {
          const away = c.sub(vec2(bend.mul(0.3).mul(y + 0.9).add(x), bend.mul(-0.16).mul(x + 0.5).add(y)));
          crown.assign(max(crown, step(length(away.mul(vec2(bend.mul(-0.16).add(1), bend.mul(0.22).add(1)))), r)));
        }
        const hill = step(c.y, sin(c.x.mul(2).add(0.6)).mul(0.07).sub(0.66));
        const sun = step(length(c.sub(vec2(-0.55, -0.1))), 0.34);
        const picture = mix(float(2.6), 0.4, sun).toVar();
        picture.assign(mix(picture, 4.6, step(0.5, c.y).mul(0.4)));
        picture.assign(mix(picture, 8, max(max(trunk, crown), hill)));
        return mix(mix(kit.tone('rubber', 0.03), sunset(asFloat(float(3))), hole), sunset(asFloat(picture)), inside);
      })(),
    );
    const w = wind.field(asFloat(positionLocal.x), asFloat(positionLocal.z)).toVar();
    const high = uv().y as unknown as FloatNode;
    const ripple = sin(uv().x.mul(2.6).add(wind.clock.mul(4.2))).mul(w.w.mul(0.1).add(0.03));
    const material = kit.custom(color, {
      thin: true,
      position: asVec3(positionLocal.add(vec3(w.x.mul(high).mul(0.3), heave(asVec4(w)).sub(w.w.max(0).mul(high).mul(0.12)), ripple.mul(high)))),
    });
    strip.mesh(geometry, material);
  }

  // ---------------------------------------------------------------- lo spaventapasseri che regge il pannello
  const guard = kit.piece('spaventapasseri', {
    at: [SCARECROW.x, groundY(1, SCARECROW.x, SCARECROW.z) - 0.05, SCARECROW.z],
    rot: [0, 0.1, 0],
    entrance: 'fold',
    delay: 0.5,
    loose: 1.2,
    tap: 'Gira il pannello',
    apart: [-0.85, 0, 0],
  });
  guard.add(cylinder(0.035, 0.045, 1.3, 8, 0), 'tint1', { at: [0, 0.6, 0] });
  guard.add(cylinder(0.03, 0.03, 1.36, 8, 0), 'tint1', { at: [0.02, 1, 0], rot: [0, 0, PI / 2 + 0.07] });
  guard.add(
    extrude([[-0.3, 1.1], [-0.36, 0.44], [-0.24, 0.52], [-0.14, 0.38], [0, 0.5], [0.12, 0.36], [0.24, 0.5], [0.37, 0.42], [0.3, 1.1], [0.1, 1.17], [-0.1, 1.17]], 0.2, 0.02),
    'tint2',
    { tone: -0.08 },
  );
  for (const side of [-1, 1]) {
    guard.add(cylinder(0.09, 0.14, 0.4, 10, 0.01), 'tint2', { at: [side * 0.44, 1 + side * -0.03, 0], rot: [0, 0, side * (PI / 2) - 0.07], tone: -0.08 });
    for (const [dy, tilt] of [[0.05, 0.4], [0, 0], [-0.05, -0.4]]) {
      guard.add(new THREE.ConeGeometry(0.03, 0.2, 5), 'copper', {
        at: [side * 0.72, 1 - side * 0.05 + dy!, 0],
        rot: [0, 0, -side * (PI / 2) + side * tilt!],
        outline: 28,
        tone: 0.1,
      });
    }
  }
  guard.add(box(0.7, 0.05, 0.24, 0.01), 'copper', { at: [0, 0.72, 0] });
  guard.add(box(0.16, 0.15, 0.02, 0), 'accent', { at: [-0.14, 0.92, 0.12], rot: [0, 0, 0.2] });
  guard.add(box(0.13, 0.13, 0.02, 0), 'tint3', { at: [0.17, 0.58, 0.12], rot: [0, 0, -0.15] });
  const face = guard.moving('testa', [0, 1.16, 0.01]);
  face.add(new THREE.SphereGeometry(0.2, 16, 12), 'cream', { at: [0, 0.16, 0], scale: [1, 0.94, 0.92], tone: -0.06 });
  for (const side of [-1, 1]) face.add(cylinder(0.032, 0.032, 0.02, 10, 0), 'rubber', { at: [side * 0.075, 0.19, 0.18], rot: FACE_FRONT });
  face.add(new THREE.ConeGeometry(0.028, 0.09, 6), 'accent', { at: [0, 0.14, 0.21], rot: [PI / 2, 0, 0] });
  face.add(torus(0.09, 0.011, PI * 0.8, 12), 'rubber', { at: [0, 0.13, 0.17], rot: [0.2, 0, PI * 1.1] });
  const hat = face.moving('cappello', [0, 0.28, -0.01]);
  hat.add(softLathe([[0.36, 0], [0.35, 0.035], [0.2, 0.05], [0.18, 0.16], [0.13, 0.27], [0, 0.29]], 18), 'copper', { rot: [-0.08, 0, 0.1], tone: 0.06 });
  hat.add(cylinder(0.19, 0.2, 0.06, 18, 0), 'secondary', { at: [-0.01, 0.08, 0], rot: [-0.08, 0, 0.1] });
  face.add(torus(0.15, 0.055, TAU, 16), 'signal', { at: [0, -0.02, 0], rot: [PI / 2, 0, 0], tone: -0.1 });
  const panel = guard.moving('pannello', [0.86, 0.98, 0.12]);
  panel.add(cylinder(0.46, 0.46, 0.02, 36, 0), 'cream', { at: [0, 0, 0.012], rot: FACE_FRONT, tone: 0.3 });
  panel.add(cylinder(0.46, 0.46, 0.02, 36, 0), 'copper', { at: [0, 0, -0.012], rot: FACE_FRONT, tone: 0.1 });
  panel.add(torus(0.46, 0.03, TAU, 36), 'rubber');
  casters[8]!.set(SCARECROW.x + 0.35, SCARECROW.z, 0.55, 1.5);
  /** I raggi che il pannello rimanda quando gira: un ventaglio che spazza la scena dal basso verso il cielo. */
  const swing = uniform(0);
  {
    const p = positionGeometry;
    const run = p.x.mul(15);
    const half = p.y.mul(p.x.mul(2.1).add(0.4));
    const position = asVec3(vec3(run.mul(cos(swing)).sub(half.mul(sin(swing))), run.mul(sin(swing)).add(half.mul(cos(swing))), 0));
    const at = varying(p.xy).toVar();
    const across = at.y.add(kit.grain(asVec2(vec2(at.x.mul(1.4), at.y.mul(0.12)))).g.sub(0.5).mul(0.05)).toVar();
    // Cinque strisce di tempera con l'aria in mezzo: un velo unico, o la somma di luce, mangerebbe casa e carrello.
    let cover = asFloat(float(0));
    for (const [low, high, power] of [[-0.96, -0.88, 0.6], [-0.7, -0.4, 0.85], [-0.16, 0.2, 1], [0.44, 0.56, 0.8], [0.8, 0.88, 0.6]] as const) {
      cover = asFloat(cover.add(step(low, across).mul(step(across, high)).mul(power)));
    }
    const fade = at.x.mul(6).floor().div(6).oneMinus().mul(0.62).add(0.12);
    const beam = guard.mesh(
      new THREE.PlaneGeometry(1, 2, 16, 6).translate(0.5, 0, 0),
      kit.veil(sunset(asFloat(float(0.1))), asFloat(cover.mul(fade).mul(glint.z)), { position }),
      { at: [0.86, 0.98, -0.05] },
    );
    beam.frustumCulled = false;
    beam.raycast = () => undefined;
  }

  // ---------------------------------------------------------------- il ciak, piantato nell'erba in primo piano
  const slate = kit.piece('ciak', {
    at: [SLATE.x, groundY(0, SLATE.x, SLATE.z) + 0.02, SLATE.z],
    rot: [-0.14, 0.3, 0.04],
    entrance: 'drop',
    delay: 0.34,
    loose: 1.4,
    tap: 'Batti il ciak',
    apart: [-0.45, 0, 0],
  });
  slate.group.scale.setScalar(0.86);
  slate.add(box(0.98, 0.6, 0.05, 0.015), 'gunmetal', { at: [0, 0.34, 0], tone: -0.62 });
  for (const [y, w] of [[0.5, 0.9], [0.32, 0.9]]) slate.add(box(w!, 0.014, 0.01, 0), 'chalk', { at: [0, y!, 0.03], outline: 29 });
  for (const [x, y, h] of [[-0.12, 0.41, 0.17], [0.2, 0.41, 0.17]]) slate.add(box(0.014, h!, 0.01, 0), 'chalk', { at: [x!, y!, 0.03], outline: 29 });
  for (let i = 0; i < 6; i++) slate.add(box(0.1, 0.13, 0.01, 0), i === 0 ? 'accent' : 'steel', { at: [-0.375 + i * 0.15, 0.19, 0.03], tone: i === 0 ? 0 : -0.4 });
  for (const x of [-0.34, 0.34]) slate.add(box(0.05, 0.3, 0.04, 0), 'tint1', { at: [x, -0.08, -0.02] });
  /** Una stecca a strisce oblique, lunga quanto la lavagna. */
  const stick = (target: typeof slate, y: number, x: number, way: number): void => {
    target.add(box(0.98, 0.12, 0.055, 0.01), 'chalk', { at: [x, y, 0] });
    for (let i = 0; i < 5; i++) {
      target.add(extrude([[-0.05, -0.06], [0.05, -0.06], [0.05 + way * 0.07, 0.06], [-0.05 + way * 0.07, 0.06]], 0.062, 0), 'rubber', { at: [x - 0.42 + i * 0.2, y, 0] });
    }
  };
  stick(slate, 0.71, 0, 1);
  const clap = slate.moving('stecca', [-0.47, 0.79, 0]);
  stick(clap, 0.06, 0.47, -1);
  slate.add(cylinder(0.05, 0.05, 0.08, 14, 0.01), 'copper', { at: [-0.46, 0.77, 0], rot: FACE_FRONT });
  casters[9]!.set(SLATE.x, SLATE.z, 0.4, 0.65);
  /** Lo schiocco disegnato: raggi attorno alle stecche, da 0 (parte) a 1 (sparito). */
  const snap = uniform(1);
  {
    const position: number[] = [];
    const at: number[] = [];
    for (let i = 0; i < 11; i++) {
      const a = -0.2 + (i / 10) * (PI + 0.4);
      const long = i % 2 ? 0.42 : 0.8;
      // Triangoli: due punti alla base, uno in punta. `z` è il lato, `uv` = quota lungo il raggio e lunghezza.
      position.push(cosine(a), sine(a), -1, cosine(a), sine(a), 1, cosine(a), sine(a), 0);
      at.push(0, long, 0, long, 1, long);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(at, 2));
    const p = positionGeometry;
    const left = snap.oneMinus();
    const out = left.mul(left).oneMinus().mul(0.5).add(uv().x.mul(uv().y).mul(left)).add(0.4);
    const half = p.z.mul(left).mul(0.075);
    const material = kit.custom(kit.tone('chalk'), {
      thin: true,
      airy: false,
      position: asVec3(vec3(p.x.mul(out.add(0.26)).sub(p.y.mul(half)), p.y.mul(out).add(p.x.mul(half)).add(0.74), 0.06)),
    });
    const mesh = slate.mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.raycast = () => undefined;
  }

  // ---------------------------------------------------------------- la manica a vento
  const sockAt = { x: worldX(0.125, -5.6), z: -5.6 };
  const mast = 1.62;
  const pole = kit.piece('manica', { at: [sockAt.x, groundY(1, sockAt.x, sockAt.z) - 0.05, sockAt.z], entrance: 'rise', delay: 0.6, loose: 1 });
  pole.add(cylinder(0.03, 0.045, mast, 8, 0), 'chalk', { at: [0, mast / 2, 0], tone: -0.1 });
  for (let i = 0; i < 3; i++) pole.add(cylinder(0.046, 0.046, 0.14, 8, 0), 'signal', { at: [0, 0.4 + i * 0.4, 0] });
  pole.add(new THREE.SphereGeometry(0.06, 10, 8), 'accent', { at: [0, mast + 0.04, 0] });
  const sockLift = uniform(0.6);
  {
    const long = 1.3;
    const geometry = new THREE.CylinderGeometry(0.09, 0.21, long, 14, 14, true).rotateZ(-PI / 2).translate(long / 2, 0, 0);
    const t = positionGeometry.x.div(long);
    const flap = sin(t.mul(7).sub(wind.clock.mul(8))).mul(t).mul(0.07);
    const drop = asFloat(t.mul(sockLift).mul(long)).toVar();
    const color = mix(kit.tone('accent'), kit.tone('chalk'), step(0.5, fract(t.mul(2.5))));
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.positionNode = asVec3(vec3(positionGeometry.x.mul(cos(sockLift.mul(0.9))), positionGeometry.y.add(flap).sub(drop), positionGeometry.z));
    material.colorNode = materials.painted(asVec3(color), asVec3(color.mul(0.62)), asVec3(color.mul(0.34)));
    material.mrtNode = kit.flat('set', 41);
    pole.mesh(geometry, kit.owns(material), { at: [0.02, mast - 0.14, 0] });
    pole.add(torus(0.21, 0.018, TAU, 18), 'gunmetal', { at: [0.02, mast - 0.14, 0], rot: [0, PI / 2, 0] });
  }
  casters[10]!.set(sockAt.x, sockAt.z, 0.09, 1.6);

  // Il fuoco che passa al fondo: un'ombra prugna si chiude sul primo piano, dal basso.
  {
    const at = uv().y as unknown as FloatNode;
    const edge = kit.grain(asVec2(uv().mul(vec2(1.1, 0.3)))).g.sub(0.5).mul(0.22);
    const cover = smoothstep(0.9, 0.52, at.add(edge)).mul(focus).mul(0.74);
    const shade = kit.piece('fuoco', { entrance: 'none', loose: 0 });
    const veil = shade.mesh(new THREE.PlaneGeometry(15, 2.6), kit.veil(sunset(asFloat(float(8))), asFloat(cover)), { at: [0, -2.35, -1.25] });
    veil.renderOrder = 5;
    veil.raycast = () => undefined;
  }

  // ---------------------------------------------------------------- quello che il vento trascina
  /** Nastri d'aria: linee curve con un ricciolo. Tre vanno e vengono con la brezza, gli altri seguono il fronte. */
  const air = kit.piece('aria', { entrance: 'none', loose: 0 });
  {
    const lines: readonly (readonly [fx: number, fy: number, z: number, length: number, delay: number, pace: number, gusty: number, width: number, seed: number])[] = [
      [0.02, 0.6, -8, 10, 0, 0.1, 0, 0.05, 1], [0.34, 0.2, -16, 15, 0.42, 0.085, 0, 0.075, 2.4], [0.62, 0.47, -13, 12, 0.75, 0.1, 0, 0.06, 4],
      [-0.06, 0.74, -5.1, 9.5, 0.05, 0.95, 1, 0.055, 0.3], [0.1, 0.63, -8.4, 12, 0.3, 0.8, 1, 0.065, 1.8], [0.3, 0.58, -12.4, 14, 0.75, 0.8, 1, 0.075, 3.1],
      [0.05, 0.5, -17, 21, 0.85, 0.7, 1, 0.1, 5.2], [0.4, 0.84, -2.6, 6.6, 0.5, 0.95, 1, 0.04, 2.2],
      [0.24, 0.3, -20, 22, 1.05, 0.7, 1, 0.12, 0.9],
    ];
    const segments = 64;
    const position: number[] = [];
    const side: number[] = [];
    const line: number[] = [];
    const faces: number[] = [];
    for (const [fx, fy, z, long, delay, pace, gusty, width, seed] of lines) {
      let x = worldX(fx, z);
      let y = worldY(fy, z);
      const first = position.length / 3;
      for (let i = 0; i <= segments; i++) {
        const s = i / segments;
        const loop = clamp((s - 0.52) / 0.24, 0, 1);
        const turn = sine(s * 7 + seed) * 0.16 + loop * loop * (3 - 2 * loop) * TAU;
        for (const way of [-1, 1]) {
          position.push(x, y, z);
          side.push(-sine(turn) * way * width, cosine(turn) * way * width, s);
          line.push(delay, pace, gusty);
        }
        x += (cosine(turn) * long) / segments;
        y += (sine(turn) * long) / segments;
        if (i > 0) {
          const k = first + i * 2;
          faces.push(k - 2, k, k - 1, k, k + 1, k - 1);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 3));
    geometry.setAttribute('aLine', new THREE.Float32BufferAttribute(line, 3));
    geometry.setIndex(faces);
    const edge = attribute<'vec3'>('aSide', 'vec3');
    const when = attribute<'vec3'>('aLine', 'vec3');
    const breeze = fract(wind.clock.mul(when.y).add(when.x)).mul(3).sub(0.1);
    const tip = mix(breeze, wind.front.x.sub(when.x).mul(when.y).mul(1.5), when.z);
    // Sottile in coda, piena vicino alla testa: larghezza zero dove il nastro non è ancora arrivato.
    const u = edge.z.sub(tip.sub(0.5)).div(0.5);
    const body = smoothstep(0, 0.75, u).mul(smoothstep(1, 0.92, u)).mul(smoothstep(0, 0.16, edge.z)).mul(smoothstep(1, 0.95, edge.z));
    const material = kit.custom(kit.tone('chalk'), { thin: true, airy: false, position: asVec3(positionGeometry.add(vec3(edge.xy.mul(body), 0))) });
    const mesh = air.mesh(geometry, material);
    mesh.frustumCulled = false;
  }

  /** Foglie e semi: strisciano con la brezza, corrono con la raffica. */
  {
    const seeds: number[] = [];
    const looks: number[] = [];
    for (let i = 0; i < 34; i++) {
      const z = i < 9 ? rnd(-3.6, -1) : rnd(-19, -4.8);
      const y = i < 9 ? rnd(-2.2, -1.2) : rnd(-2, 2.6);
      seeds.push(rnd(-1, 1), y, z, rnd(0, TAU));
      // Chiare contro il campo, scure contro il cielo.
      looks.push(rnd(0.6, 1.4), y < -0.9 ? rnd(0, 1.4) : rnd(5.6, 8), rnd(0.1, 0.17), rnd(1.5, 3.5));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 0.1, 0.42, 0.18, 1, 0, 0, 0.1, -0.42, 0.18], 3));
    geometry.setIndex([0, 2, 1, 0, 3, 2]);
    const seed = attribute<'vec4'>('aRoot', 'vec4');
    const look = attribute<'vec4'>('aLook', 'vec4');
    const half = float(EYE).sub(seed.z).mul((WIDE / 2) * 1.15);
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.positionNode = asVec3(
      Fn(() => {
        const run = wind.drift.mul(look.x).mul(0.9);
        const x = mod(seed.x.mul(half).add(run).add(half), half.mul(2)).sub(half);
        const y = seed.y.add(sin(run.mul(1.3).add(seed.w)).mul(0.35)).add(sin(run.mul(0.41).add(seed.w.mul(2))).mul(0.5));
        const a = run.mul(look.w).add(seed.w).toVar();
        const p = positionGeometry.mul(look.z).toVar();
        const tumble = p.y.mul(cos(a.mul(1.7))).toVar();
        return vec3(p.x.mul(cos(a)).sub(tumble.mul(sin(a))).add(x), p.x.mul(sin(a)).add(tumble.mul(cos(a))).add(y), p.z.add(seed.z));
      })(),
    );
    material.colorNode = vec4(sunset(asFloat(varying(look.y))), 1);
    material.mrtNode = kit.flat('set', 42);
    air.group.add(crowd(geometry, kit.owns(material), { aRoot: seeds, aLook: looks }));
  }

  /** Rondini: poche, scure, basse sul sole. Battono le ali a scatti. */
  {
    const birds: number[] = [];
    const looks: number[] = [];
    [[0.3, 0.075, -21], [0.36, 0.05, -21.4], [0.42, 0.085, -20.6], [0.58, 0.52, -16], [0.63, 0.5, -16.3], [0.08, 0.14, -19], [0.9, 0.2, -18]].forEach(([fx, fy, z], i) => {
      birds.push(worldX(fx!, z!), worldY(fy!, z!), z!, rnd(0, TAU));
      looks.push(rnd(0.5, 0.75), rnd(5.5, 8), 0.42 + (i % 3) * 0.07, i);
    });
    // Profilo di fianco: corpo a fuso, due ali falcate, coda a forbice.
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      0.5, 0, 0, 0, 0.09, 0, -0.35, 0, 0, 0, -0.09, 0,
      0.16, 0.03, 0, -0.16, 0.03, 0, -0.1, 0.42, 1, -0.5, 0.86, 1,
      0.12, -0.03, 0, -0.14, -0.03, 0, -0.06, -0.3, 1, -0.38, -0.62, 1,
      -0.3, 0.03, 0, -0.85, 0.16, 0, -0.5, 0, 0, -0.85, -0.16, 0, -0.3, -0.03, 0,
    ], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 6, 5, 5, 6, 7, 8, 9, 10, 9, 11, 10, 12, 13, 14, 14, 15, 16, 12, 14, 16]);
    const seed = attribute<'vec4'>('aRoot', 'vec4');
    const look = attribute<'vec4'>('aLook', 'vec4');
    const half = float(EYE).sub(seed.z).mul((WIDE / 2) * 1.2);
    const beat = wind.clock.mul(12).floor().div(12);
    const run = wind.drift.mul(look.x);
    const flap = cos(beat.mul(look.y).add(seed.w));
    const glide = smoothstep(-0.2, 0.5, sin(beat.mul(0.7).add(seed.w.mul(3))));
    const p = positionGeometry.mul(look.z);
    const material = kit.custom(kit.tone('secondary', -0.2, 'shade'), {
      thin: true, airy: false, seed: 43,
      position: asVec3(
        vec3(
          mod(seed.x.add(run).add(half), half.mul(2)).sub(half).add(p.x),
          seed.y.add(sin(run.mul(0.6).add(seed.w)).mul(0.5)).add(p.y.mul(mix(float(0.7), flap, glide.mul(positionGeometry.z)))),
          seed.z,
        ),
      ),
    });
    air.group.add(crowd(geometry, material, { aRoot: birds, aLook: looks }));
  }

  // ---------------------------------------------------------------- comportamento
  const dawn = new Spring({ stiffness: 34, damping: 8.5 });
  const travel = new Spring({ stiffness: 2.9, damping: 2.5 }, RAIL.rest);
  const wobble = new Spring({ stiffness: 170, damping: 9 });
  const guardSway = new Spring({ stiffness: 60, damping: 5 });
  const flip = new Spring({ stiffness: 46, damping: 7 });
  const jaw = new Spring({ stiffness: 420, damping: 22 }, 0.44);
  const curtsy = new Spring({ stiffness: 24, damping: 6.5 });
  const spool = new Spring({ stiffness: 40, damping: 9 });
  const light = new Spring({ stiffness: 150, damping: 12 }, 1);
  const sock = new Spring({ stiffness: 40, damping: 6 }, 0.6);
  const startle = new Spring({ stiffness: 260, damping: 15 });
  const smoke = new Spring({ stiffness: 22, damping: 5 });
  const hop = new Spring({ stiffness: 240, damping: 13 });
  /** Secondi di fermo dopo il ciak, secondi a stecche chiuse, età del riflesso che corre, attesa del carrello al respingente. */
  let hold = 0;
  let shut = 0;
  let glide = 9;
  let parked = 0;
  let nextBreath = 9;
  let greeted = false;
  let bowFor = 0;
  /** Dove è disegnato il carrello: la molla corre liscia, lui avanza a scatti di fotogramma. */
  let rolled = RAIL.rest;
  /** Quando sono partite le ultime raffiche di chi guarda. */
  const recent = [-99, -99, -99];
  let life = 0;

  const gustFrom = (launch: () => void): void => {
    launch();
    recent.shift();
    recent.push(life);
    if (life - recent[0]! < 7) {
      bowFor = 2.2;
      recent.fill(-99);
    }
  };

  /** Le stecche sbattono: raggi, saltello e spavento dello spaventapasseri. */
  const clapIt = (): void => {
    shut = 0.16;
    snap.value = 0;
    jaw.kick(-16);
    if (!reducedMotion) hop.kick(2.6);
  };

  const { airRange } = materials.uniforms;
  return {
    air: { slot: 'copper', from: 20, to: 38, max: 0.5 },
    shadow: 0,
    update({ dt, since, onTwos, pointer, presence, gaze }) {
      life += dt;
      const frozen = hold > 0;
      if (frozen) {
        hold -= dt;
        if (hold <= 0) wind.blow(0.7);
      }
      // Il ciak ferma il tempo del campo, non quello delle stecche e del cappello.
      const flow = frozen ? 0 : dt;
      wind.step(flow);
      // Il set saluta: ciak, e parte la raffica. Poi ogni tanto ne arriva una da sola.
      if (!greeted && since > 0.95) {
        greeted = true;
        clapIt();
        wind.blow(0.85);
        nextBreath = since + 11;
      }
      if (!reducedMotion && since > nextBreath) {
        nextBreath = since + rnd(9, 14);
        if (wind.front.value.x > 6) wind.blow(0.6);
      }

      // Luce, fuoco e puntatore: tutto quello che leggono gli shader.
      for (let i = 0; i < hills.length; i++) heights[i] = hills[i]!.group.parent!.position.y;
      dusk.value = take?.sun ?? 0;
      focus.value = take?.focus ?? 0;
      reach.value = 2.2 + dusk.value * 2.6;
      airRange.value.set(20, 38, 0.5 - focus.value * 0.4);
      dawn.target = reducedMotion || since > 0.2 ? 0 : -0.8;
      sunrise.value = dawn.step(dt);
      wind.touch.value.z = fieldUnder(pointer.x, pointer.y, wind.touch.value) ? presence : 0;
      snap.value = least(1, snap.value + dt / 0.42);
      bowFor = most(0, bowFor - dt);
      curtsy.target = bowFor > 0 ? 1 : 0;
      bow.value = curtsy.step(flow);
      cough.value = most(0, smoke.step(flow));
      spool.step(flow);
      sock.target = clamp(0.95 - wind.push(sockAt.x, sockAt.z) * 1.3, 0.02, 1.2);
      sockLift.value = sock.step(flow);
      // Il riflesso del pannello attraversa la scena mentre il fascio si alza.
      glide += flow;
      const run = clamp(glide / 1.7, 0, 1);
      const ahead = run * run * (3 - 2 * run);
      swing.value = -0.06 + ahead * 0.52;
      glint.value.set(0.36 + ahead * 0.6, 11 + ahead * 2.6, least(1, run * 12) * clamp((1 - run) * 6, 0, 1));
      // Accendendosi la finestra lancia i raggi; l'alone resta solo a sole basso, se no di giorno sbiadirebbe la casa.
      const lit = clamp(light.step(dt), 0.001, 1.25);
      gleam.value = least(1, gleam.value + dt / 0.75);
      halo.value = least(1, lit) * dusk.value;

      // Il carrello batte sul respingente, rimbalza, aspetta un momento e torna da solo.
      travel.step(flow);
      if (!reducedMotion && travel.value > RAIL_END) {
        if (travel.velocity > 1.5) {
          wobble.kick(travel.velocity * 0.7);
          emit({ type: 'sfx', id: 'wood_block', gain: 0.5, rate: 0.6 });
        }
        travel.value = RAIL_END;
        travel.velocity *= -0.34;
      }
      parked = travel.target > RAIL_END ? parked + flow : 0;
      if (parked > 2.8) travel.target = RAIL.rest;

      // Molle degli attrezzi: ognuno sente il vento quando gli arriva addosso.
      const z = railZ(rolled);
      wobble.target = wind.push(rolled, z) * 0.2;
      wobble.step(flow);
      guardSway.target = wind.push(SCARECROW.x, SCARECROW.z) * -0.28;
      guardSway.step(flow);
      // Allo schiocco lo spaventapasseri salta e il cappello resta appeso finché dura il fermo; nel vento forte si solleva appena.
      startle.target = frozen && !reducedMotion ? 1 : clamp(-guardSway.value - 0.16, 0, 0.3);
      const jump = most(0, startle.step(dt));
      flip.step(dt);
      shut = most(0, shut - dt);
      jaw.target = frozen || shut > 0 ? 0 : 0.44 + wind.push(SLATE.x, SLATE.z) * 0.22;
      jaw.step(dt);

      // Sull'onda si galleggia senza scatti, come il campo.
      dolly.group.position.set(rolled, railY(rolled) + wind.rise(rolled, z) * 0.7, z);
      guard.group.position.y = jump * 0.1 + wind.rise(SCARECROW.x, SCARECROW.z);
      pole.group.position.y = wind.rise(sockAt.x, sockAt.z);
      reel.group.position.y = wind.rise(REEL.x, REEL.z);
      farm.group.position.y = wind.rise(FARM.x, FARM.z);
      slate.group.position.y = most(-0.06, hop.step(dt)) + wind.rise(SLATE.x, SLATE.z);
      if (!onTwos) return;

      // Le pose: dodici al secondo, come il disegno animato.
      const away = clamp((travel.value - RAIL.rest) / 2, 0, 1);
      const creep = reducedMotion ? 0 : floor(sine(wind.clock.value * 0.22) * 9) * 0.045 * (1 - away);
      rolled = clamp(travel.value + creep, RAIL.from + 0.8, RAIL_END);
      casters[11]!.set(rolled + 0.1, railZ(rolled), 0.5, 1.7);
      dolly.group.rotation.set(0.04, -2 * RAIL.bow * (rolled + 0.8), (railY(rolled + 0.4) - railY(rolled - 0.4)) / 0.8 - wobble.value * 0.7);
      // La cinepresa segue chi guarda, si volta verso il fondo quando il fuoco va là e s'inchina coi cipressi.
      const look = 0.32 - focus.value * 0.95 - gaze.x * 0.5 * presence;
      head.group.rotation.set(0, -look, clamp(gaze.y * 0.2 * presence, -0.2, 0.2) + focus.value * 0.1 - wobble.value * 1.1 - bow.value * 0.5);
      if (!reducedMotion && !frozen) crank.group.rotation.z -= 0.55;
      film.value = (reducedMotion ? 0 : floor(wind.clock.value * 3) / 6) + spool.value;
      reel.group.rotation.z = film.value * 0.66;
      guard.group.rotation.set(bow.value * 0.45, 0, guardSway.value);
      face.group.rotation.set(gaze.y * -0.2 * presence + bow.value * 0.35, gaze.x * 0.6 * presence + 0.2, guardSway.value * 0.8 + 0.06);
      hat.group.position.set(jump * -0.1 - bow.value * 0.3, 0.28 + jump * 0.2 + bow.value * 0.12, bow.value * 0.16 - 0.01);
      hat.group.rotation.z = jump * 0.5 + bow.value * 0.8;
      panel.group.rotation.set(guardSway.value * 0.4, -0.35 + flip.value, 0.12 + guardSway.value * 0.5);
      clap.group.rotation.z = most(0, jaw.value);
      lamp.group.scale.set(1, lit, 1);
      lamp.group.visible = lit > 0.02;
    },
    onEvent(event) {
      if (event.type === 'sfx' && event.id === 'wind_gust') gustFrom(() => wind.blow(1));
      else if (event.type === 'sfx' && event.id === 'dial_click' && event.rate === 1.2) spool.target += 1;
    },
    onImpact(origin, strength) {
      wind.ring(origin.x, origin.z, 0.5 + strength * 0.6);
    },
    onTap(name, point) {
      if (name.startsWith('cresta')) {
        gustFrom(() => wind.ring(point.x, point.z, 1));
        emit({ type: 'sfx', id: 'wind_gust', gain: 0.45, rate: 1.25 });
      } else if (name === 'ciak') {
        hold = 0.5;
        clapIt();
        emit({ type: 'sfx', id: 'wood_block', gain: 0.9, rate: 1.35 });
      } else if (name === 'carrello') {
        // Di là dal respingente: la molla ce lo spinge contro.
        travel.target = travel.target > 1 ? RAIL.rest : RAIL_END + (reducedMotion ? 0 : 2.2);
        emit({ type: 'sfx', id: 'plate_slide', gain: 0.6, rate: 0.8 });
      } else if (name === 'casolare') {
        light.target = light.target > 0.5 ? 0 : 1;
        smoke.kick(9);
        if (light.target > 0 && !reducedMotion) gleam.value = 0;
        emit({ type: 'sfx', id: 'lantern_door', gain: 0.6 });
      } else if (name === 'spaventapasseri') {
        flip.target += PI;
        glide = reducedMotion ? 9 : 0;
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.6, rate: 0.8 });
      }
    },
    onEnter() {
      dawn.snap(reducedMotion ? 0 : -0.8);
      greeted = reducedMotion;
      travel.snap(RAIL.rest);
      rolled = RAIL.rest;
      hold = 0;
      bowFor = 0;
      glide = 9;
    },
  };
}
