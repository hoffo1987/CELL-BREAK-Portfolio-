import {
  atan, attribute, dot, float, Fn, length, Loop, mix, mx_noise_float, normalLocal, positionLocal, sin, smoothstep, sqrt, uniform, uniformArray, uv,
  varying, vec3, vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { furnish } from './arredi';
import { CELL } from './borgo';
import { buildFlames, type FlameSpot } from './fiamme';
import { Vec } from './forest';
import { box, isBright, mulberry, tint } from './materia';
import { TABLE } from './pianta';

/**
 * Il sotterraneo della cripta, dentro il mobile del tavolo, in sezione: scala dall'ingresso, piano della tomba, scala, portico, portale.
 * Si costruisce una volta sola, pietra dopo pietra lungo la strada di chi scende, e poi resta quello: lo dice la scheda.
 * Le torce non sono luci della scena: le calcola il materiale, vertice per vertice, e così non costano niente al borgo.
 */

const { top: CEILING, bottom: BASE } = TABLE.hall;
/** Quota dei due pavimenti. */
const LOWER = BASE + 0.03;
const UPPER = -1.32;
/** Raggio interno del muro curvo. */
const WALL = 1.5;
/** Quanto dura la costruzione, in secondi. */
const RAISING = 2.1;

const PALE = ['#9AA0A8', '#8A909A', '#A4A7AC', '#7E858F'] as const;
const DARK = ['#565D69', '#4C5460', '#626975', '#50586A'] as const;
const MOSS = ['#5B7354', '#4E664C'] as const;

interface Torch extends FlameSpot {
  born: number;
  /** Quanto illumina. */
  power: number;
}

/** Dal gradino più alto al portale: chi scende le accende in quest'ordine. */
const TORCHES: readonly Torch[] = [
  { at: [1.2, -0.98, -0.72], size: 0.085, born: 0.12, power: 1 },
  { at: [0.42, -0.95, -1.36], size: 0.085, born: 0.26, power: 1 },
  { at: [-0.5, -0.95, -1.33], size: 0.085, born: 0.38, power: 1 },
  { at: [-1.24, -0.98, -0.66], size: 0.085, born: 0.5, power: 0.9 },
  { at: [-0.9, -1.62, 0.075], size: 0.08, born: 0.66, power: 1.1 },
  { at: [-0.3, -1.62, 0.075], size: 0.08, born: 0.74, power: 1.1 },
  { at: [0.3, -1.62, 0.075], size: 0.08, born: 0.82, power: 1.1 },
  { at: [0.9, -1.62, 0.075], size: 0.08, born: 0.9, power: 1.1 },
  { at: [-0.42, -1.74, -0.82], size: 0.1, born: 0.94, power: 1 },
  { at: [0.42, -1.74, -0.82], size: 0.1, born: 0.94, power: 1 },
  // Candele sulla tomba.
  { at: [-0.31, -1.172, -0.52], size: 0.04, born: 0.34, power: 0.35 },
  { at: [0.31, -1.172, -0.52], size: 0.04, born: 0.34, power: 0.35 },
];
/** Le prime otto stanno su un braccetto di ferro. */
const BRACKETS = TORCHES.slice(0, 8);
const PORTAL = { at: [0, -1.68, -1.36], born: 0.97 } as const;
/** La notte che scende dall'ingresso sulla prima scala. */
const HATCH = [1.22, -0.8, 0.5] as const;

export interface Crypt {
  group: THREE.Group;
  /** `near` 0-1: quanto si è arrivati. Con `isCalm` si trova già costruita. */
  update(dt: number, now: number, near: number, isCalm: boolean): void;
  dispose(): void;
}

export function buildCrypt(time: FloatNode): Crypt {
  const group = new THREE.Group();
  const grown = uniform(0);
  const portalPower = uniform(0);
  const lamps = [
    ...TORCHES.map(({ at }) => new THREE.Vector4(at[0], at[1], at[2] + 0.05, 0)),
    new THREE.Vector4(PORTAL.at[0], PORTAL.at[1], PORTAL.at[2] + 0.16, 0),
    new THREE.Vector4(...HATCH, 0.8),
  ];
  const lampAt = uniformArray(lamps, 'vec4');

  // ---------------------------------------------------------------- luce
  /** Somma delle torce in un punto. Le ultime due sono il portale e la notte sulla scala: azzurre e più larghe. */
  const torchlight = Fn(([at, normal]: [Vec3Node, Vec3Node]) => {
    const sum = vec3(0).toVar();
    Loop(lamps.length, ({ i }) => {
      const lamp = lampAt.element(i) as unknown as THREE.Node<'vec4'>;
      const toLamp = lamp.xyz.sub(at);
      const far2 = dot(toLamp, toLamp).add(0.0001);
      const isPortal = float(i).greaterThan(TORCHES.length - 0.5).select(float(1), float(0));
      // Un po' di luce gira attorno agli spigoli, come nella penombra vera.
      const facing = dot(normal, toLamp.div(sqrt(far2))).mul(0.72).add(0.28).max(0);
      const reach = smoothstep(1.5, 0.1, sqrt(far2));
      const fall = reach.div(far2.mul(mix(24, 9, isPortal)).add(0.22));
      sum.addAssign(mix(vec3(1, 0.5, 0.17), vec3(0.16, 0.46, 1), isPortal).mul(lamp.w).mul(facing).mul(fall));
    });
    return sum;
  }) as unknown as (at: Vec3Node, normal: Vec3Node) => Vec3Node;

  // ---------------------------------------------------------------- nascita
  const seat = attribute<'vec4'>('aSeat', 'vec4');
  /** Ogni pezzo cresce dal suo centro cadendo da poco più in alto. */
  const t = grown.mul(1.08).sub(seat.w).div(0.08).clamp(0, 1);
  const ease = t.oneMinus().pow(3).oneMinus();
  const bump = sin(t.mul(Math.PI)).mul(0.12).add(1);

  const stone = new THREE.MeshBasicNodeMaterial();
  stone.positionNode = seat.xyz.add(positionLocal.sub(seat.xyz).mul(ease).mul(bump)).add(vec3(0, t.oneMinus().pow(2).mul(0.3), 0)) as unknown as Vec3Node;
  // Un filo di notte entra dal davanti aperto.
  const outside = Vec('#33425F').mul(normalLocal.z.max(0)).mul(smoothstep(-0.7, 0.9, positionLocal.z)).mul(0.42);
  const ambient = mix(Vec('#0B1220'), Vec('#1D2A46'), normalLocal.y.mul(0.5).add(0.5)).add(outside);
  const light = varying(ambient.add(torchlight(positionLocal as unknown as Vec3Node, normalLocal as unknown as Vec3Node))) as unknown as Vec3Node;
  stone.colorNode = vec4(mix(tint.mul(light), tint.mul(2.2), isBright), 1);

  // ---------------------------------------------------------------- pietre
  const random = mulberry(1026);
  const centers: number[] = [];
  const colors: number[] = [];
  const matrices: THREE.Matrix4[] = [];
  const spin = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tone = new THREE.Color();
  /** Un blocco: centro, misure, giro attorno a y, tinte tra cui scegliere, momento in cui arriva. */
  const put = (at: readonly [number, number, number], size: readonly [number, number, number], turn: number, tones: readonly string[], born: number, lean = 0): void => {
    spin.setFromAxisAngle(up, turn);
    if (lean !== 0) spin.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), lean));
    matrices.push(new THREE.Matrix4().compose(new THREE.Vector3(...at), spin.clone(), new THREE.Vector3(...size)));
    centers.push(...at, Math.min(0.98, Math.max(0, born + (random() - 0.5) * 0.05)));
    tone.set(tones[Math.floor(random() * tones.length)]!).convertLinearToSRGB();
    const shade = 0.86 + random() * 0.24;
    colors.push(tone.r * shade * 255, tone.g * shade * 255, tone.b * shade * 255, 0);
  };
  /** Pietre chiare con qualche macchia di muschio in basso. */
  const mixed = (y: number, floor: number): readonly string[] => (random() < 0.24 - (y - floor) * 0.5 ? MOSS : random() < 0.3 ? DARK : PALE);

  // Pavimenti, a celle come quelle del gioco. Il bordo davanti è rotto.
  const floorBorn = (x: number, z: number, isUpper: boolean): number => (isUpper ? 0.3 - x * 0.16 : 0.74 + x * 0.09 - z * 0.08);
  for (let i = -12; i <= 12; i++) {
    for (let k = -12; k <= 8; k++) {
      const x = i * CELL;
      const z = k * CELL;
      if (Math.hypot(x, z) > WALL - 0.02) continue;
      const jut = random() * 0.02;
      const isAisle = Math.abs(i) <= 1;
      if (z < 0.96 + random() * 0.14) {
        const tones = isAisle ? PALE : random() < 0.2 ? MOSS : DARK;
        put([x, LOWER - 0.024 + jut * 0.5, z], [CELL * 0.97, 0.05, CELL * 0.97], 0, tones, floorBorn(x, z, false));
      }
      if (k <= -1) put([x, UPPER - 0.024 + jut * 0.4, z], [CELL * 0.97, 0.05, CELL * 0.97], 0, random() < 0.4 ? PALE : DARK, floorBorn(x, z, true));
    }
  }
  // Il muro curvo, a corsi sfalsati, con il vano del portale.
  const courses = [...Array.from({ length: 6 }, (_, i) => LOWER + 0.047 + i * 0.094), ...Array.from({ length: 7 }, (_, i) => UPPER + 0.045 + i * 0.09)];
  courses.forEach((y, row) => {
    const isUpper = row >= 6;
    const step = 0.112;
    for (let a = 1.32 + (row % 2) * (step / 2); a < Math.PI * 2 - 1.3; a += step) {
      const x = Math.sin(a) * (WALL + 0.045);
      const z = Math.cos(a) * (WALL + 0.045);
      if (!isUpper && Math.abs(x) < 0.27 && z < 0) continue;
      const size = [step * WALL * 0.975, isUpper ? 0.087 : 0.091, 0.1 + random() * 0.03] as const;
      put([x, y, z], size, a, mixed(y, isUpper ? UPPER : LOWER), isUpper ? 0.24 - x * 0.15 : 0.76 + x * 0.08);
    }
  });
  // Il portico che regge il piano di sopra: pilastri, archi ribassati, conci di riempimento, cornice.
  const spring = -1.6;
  for (const x of [-0.9, -0.3, 0.3, 0.9]) {
    const born = 0.68 + (x + 0.9) * 0.1;
    put([x, LOWER + 0.03, 0], [0.18, 0.06, 0.18], 0, PALE, born);
    for (let i = 0; i < 3; i++) put([x, LOWER + 0.06 + 0.045 + i * 0.085, 0], [0.115, 0.083, 0.115], 0, i === 1 ? DARK : PALE, born + 0.01 * i);
    put([x, spring - 0.012, 0], [0.17, 0.045, 0.17], 0, PALE, born + 0.05);
    for (let i = 0; i < 2; i++) put([x, spring + 0.055 + i * 0.085, 0], [i === 0 ? 0.1 : 0.17, 0.083, 0.115], 0, DARK, born + 0.07);
  }
  const rise = 0.13;
  for (const x of [-1.2, -0.6, 0, 0.6, 1.2]) {
    const a = 0.235;
    const r = (a * a + rise * rise) / (2 * rise);
    const spread = Math.asin(a / r);
    for (let i = 0; i < 7; i++) {
      const angle = ((i + 0.5) / 7 - 0.5) * 2 * spread;
      const px = x + Math.sin(angle) * (r + 0.032);
      if (Math.abs(px) > WALL - 0.04) continue;
      const py = spring + rise - r + Math.cos(angle) * (r + 0.032);
      // Il concio in chiave è più chiaro.
      put([px, py, 0], [(2 * spread * (r + 0.03)) / 7 - 0.004, 0.068, 0.13], 0, i === 3 ? ['#B4B6B8'] : PALE, 0.72 + x * 0.1, -angle);
    }
  }
  for (let i = -11; i <= 11; i++) put([i * CELL, UPPER - 0.07, 0.005], [CELL * 0.98, 0.075, 0.17], 0, random() < 0.5 ? PALE : DARK, floorBorn(i * CELL, 0, true) + 0.03);

  // Le due scale: dall'ingresso al piano della tomba, e da lì alla sala.
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const y = CEILING - ((i + 0.6) * (CEILING - UPPER)) / steps;
    const x = 1.3 - ((i + 0.5) * 0.9) / steps;
    for (const z of [0.12, 0.28]) put([x, y - 0.035, z], [0.128, 0.075, 0.156], 0, PALE, i * 0.018);
    put([x + 0.02, y - 0.105, 0.2], [0.12, 0.07, 0.2], 0, DARK, i * 0.018 + 0.01);
    const down = UPPER - ((i + 1) * (UPPER - LOWER)) / steps;
    const left = -0.44 - ((i + 0.5) * 0.92) / steps;
    for (const z of [0.12, 0.28]) put([left, down - 0.035, z], [0.128, 0.075, 0.156], 0, PALE, 0.5 + i * 0.02);
    for (let y0 = down - 0.115; y0 > LOWER + 0.02; y0 -= 0.082) put([left, y0, 0.215], [0.124, 0.08, 0.27], 0, random() < 0.5 ? DARK : mixed(y0, LOWER), 0.48 + i * 0.02);
  }
  // Il pilastro che regge la prima scala.
  for (let i = 0; i < 7; i++) put([0.98, LOWER + 0.05 + i * 0.1, 0.2], [0.13, 0.098, 0.2], 0, i % 2 ? DARK : PALE, 0.08 + i * 0.006);
  // La cornice del portale e i suoi gradini.
  for (const side of [-1, 1]) for (let i = 0; i < 4; i++) put([side * 0.245, LOWER + 0.05 + i * 0.098, -1.4], [0.1, 0.096, 0.16], 0, ['#B9BEC6', '#A9AFBA'], 0.93);
  for (let i = 0; i < 7; i++) {
    const angle = ((i + 0.5) / 7 - 0.5) * Math.PI;
    put([Math.sin(angle) * 0.25, LOWER + 0.4 + Math.cos(angle) * 0.2, -1.4], [0.108, 0.1, 0.17], 0, ['#B9BEC6', '#A9AFBA'], 0.95, -angle);
  }
  put([0, LOWER + 0.02, -1.24], [0.66, 0.045, 0.2], 0, PALE, 0.92);
  put([0, LOWER + 0.055, -1.31], [0.5, 0.045, 0.14], 0, PALE, 0.93);

  const block = box(1, 1, 1, 0.08);
  block.setAttribute('aSeat', new THREE.InstancedBufferAttribute(new Float32Array(centers), 4));
  block.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Uint8Array(colors), 4, true));
  const stones = new THREE.InstancedMesh(block, stone, matrices.length);
  matrices.forEach((matrix, i) => stones.setMatrixAt(i, matrix));
  stones.frustumCulled = false;

  // ---------------------------------------------------------------- arredi
  const things = furnish({ ceiling: CEILING, upper: UPPER, lower: LOWER, brackets: BRACKETS, random });
  const furniture = new THREE.Mesh(things, stone);
  furniture.frustumCulled = false;

  // ---------------------------------------------------------------- portale
  const veil = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const p = uv().sub(0.5).mul(2);
  const turn = atan(p.y, p.x).div(Math.PI);
  const r = length(p);
  const swirl = mx_noise_float(vec3(turn.mul(2.4).add(r.mul(1.7)).sub(time.mul(0.32)), r.mul(3).add(time.mul(0.5)), time.mul(0.12))).mul(0.5).add(0.5);
  const core = smoothstep(1, 0.1, r);
  veil.colorNode = vec4(mix(Vec('#0B3A9A'), Vec('#9FE0FF'), swirl.mul(core).mul(1.5).clamp(0, 1)).mul(mix(0.7, 2.6, core.mul(swirl))).mul(portalPower), 1);
  const gate = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.62), veil);
  gate.position.set(0, LOWER + 0.29, -1.42);
  gate.frustumCulled = false;

  const flames = buildFlames(TORCHES, time, grown as unknown as FloatNode);
  // Nasce visibile, e niente si scarta perché fuori campo: gli shader si compilano col mondo e non mentre la camera scende. Poi decide `update`.
  group.add(stones, furniture, gate, flames.sprite);

  return {
    group,
    update(dt, now, near, isCalm) {
      group.visible = near > 0.002;
      if (!group.visible) return;
      if (isCalm) grown.value = 1;
      else if (grown.value < 1 && (near > 0.14 || grown.value > 0)) grown.value = Math.min(1, grown.value + dt / RAISING);
      for (let i = 0; i < TORCHES.length; i++) {
        const { born, power } = TORCHES[i]!;
        const caught = Math.min(1, Math.max(0, (grown.value - born) / 0.04));
        const beat = isCalm ? 1 : 1 + Math.sin((now + i * 1.7) * 11.1) * 0.06 + Math.sin((now + i * 0.9) * 27) * 0.045;
        lamps[i]!.w = caught * power * beat * 1.3;
      }
      portalPower.value = Math.min(1, Math.max(0, (grown.value - PORTAL.born) / 0.03));
      lamps[TORCHES.length]!.w = portalPower.value * (isCalm ? 1.5 : 1.5 + Math.sin(now * 1.7) * 0.14);
    },
    dispose() {
      stones.dispose();
      block.dispose();
      things.dispose();
      stone.dispose();
      veil.dispose();
      gate.geometry.dispose();
      flames.dispose();
    },
  };
}
