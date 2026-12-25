import * as THREE from 'three/webgpu';
import {
  attribute,
  faceDirection,
  float,
  floor,
  Fn,
  fract,
  fwidth,
  hash,
  instanceIndex,
  length,
  max,
  mix,
  mod,
  normalLocal,
  positionGeometry,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  step,
  uniform,
  uniformArray,
  vec2,
} from 'three/tsl';
import { box, cylinder, extrude, softLathe, torus, tube } from '../artifacts/kit';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../celPipeline';
import type { SlotName } from '../palette';
import { clamp, type Entrance, random, type SetKit, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * IL CIRCUITO, "La stanza dei fili di carta": un solo nastro largo come una strada entra bianco dal basso, passa sotto le
 * penne di chi scrive, sale dal rullo, scavalca il titolo come una montagna russa e si avvolge nel rotolo dell'archivio.
 * Da una parte è carta scritta, dall'altra rame: la corrente passa di mano in mano e accende i paralumi.
 */

type Vec3 = readonly [number, number, number];
type Paint = readonly [slot: SlotName, tone: number];

const FLOOR = -2.2;
/** Distanza tra due righe di scrittura, e dopo quante righe il disegno si ripete. */
const PITCH = 0.2;
const PERIOD = 512;
const WAVES = 4;
/** Il cappio che corre sulla carta, in parti della sua larghezza: quanto sale e quanto torna indietro (oltre 1 si chiude). */
const LOOP_RISE = 0.62;
const LOOP_BACK = 2.3;
const CURRENTS = 4;
/** La carta si misura in metri dall'inizio: ogni 200 comincia un altro nastro, e un solo materiale li disegna tutti. */
const REEL = 200;

const Y = new THREE.Vector3(0, 1, 0);

// ------------------------------------------------------------------ carta

/** Come corrono le righe: di traverso (una pagina che scorre), lungo il nastro, di traverso viste da dietro, ferme. */
const ACROSS = 0;
const ALONG = 1;
const MIRRORED = 2;
const STILL = 3;

interface Knot {
  at: Vec3;
  /** Da che parte guarda la faccia scritta. */
  face: Vec3;
  /** Quanto respira: 1 = libera, 0 = posata (l'onda la alza), -1 = tesa su un rullo. */
  free?: number;
  wide?: number;
  /** Righe da qui in poi. */
  lines?: number;
}

interface Sample {
  at: THREE.Vector3;
  normal: THREE.Vector3;
  side: THREE.Vector3;
  along: THREE.Vector3;
  s: number;
  free: number;
  wide: number;
  lines: number;
}

/** Il nastro come una fila di traversine: dove sta, che faccia mostra, quanta strada ha fatto. */
function layRibbon(knots: readonly Knot[], width: number, perKnot: number, start = 0): Sample[] {
  const curve = new THREE.CatmullRomCurve3(knots.map(({ at }) => new THREE.Vector3(...at)), false, 'centripetal');
  const faces = new THREE.CatmullRomCurve3(knots.map(({ face }) => new THREE.Vector3(...face).normalize()), false, 'catmullrom', 0.4);
  const count = knots.length - 1;
  const samples: Sample[] = [];
  let lines = ACROSS;
  for (let i = 0; i <= count * perKnot; i++) {
    const t = i / (count * perKnot);
    const k = Math.min(count - 1, Math.floor(i / perKnot));
    const f = i / perKnot - k;
    const [a, b] = [knots[k]!, knots[k + 1]!];
    if (f === 0) lines = a.lines ?? lines;
    const at = curve.getPoint(t);
    const along = curve.getPoint(Math.min(1, t + 1e-3)).sub(curve.getPoint(Math.max(0, t - 1e-3))).normalize();
    const normal = faces.getPoint(t);
    normal.addScaledVector(along, -normal.dot(along)).normalize();
    const before = samples[i - 1];
    samples.push({
      at,
      normal,
      along,
      side: new THREE.Vector3().crossVectors(along, normal),
      s: before ? before.s + at.distanceTo(before.at) : start,
      free: (a.free ?? 0) * (1 - f) + (b.free ?? 0) * f,
      wide: width * ((a.wide ?? 1) * (1 - f) + (b.wide ?? 1) * f),
      lines,
    });
  }
  return samples;
}

/** Facce del nastro in larghezza: bastano per imbarcarlo e per torcerlo. */
const STRANDS = 6;

function ribbonGeometry(ribbons: readonly { samples: readonly Sample[]; seed: number }[]): THREE.BufferGeometry {
  const data = { position: [] as number[], normal: [] as number[], aSide: [] as number[], aRib: [] as number[], aLane: [] as number[] };
  const index: number[] = [];
  let rows = 0;
  for (const { samples, seed } of ribbons) {
    const row = ({ at, normal, side, s, free, wide }: Sample, lines: number, joined: boolean): void => {
      const half = wide / 2;
      for (let j = 0; j <= STRANDS; j++) {
        const v = (j / STRANDS) * 2 - 1;
        data.position.push(at.x + side.x * half * v, at.y + side.y * half * v, at.z + side.z * half * v);
        data.normal.push(normal.x, normal.y, normal.z);
        data.aSide.push(side.x * half, side.y * half, side.z * half);
        data.aRib.push(s, v, wide, free);
        data.aLane.push(lines, seed);
        if (!joined || j === 0) continue;
        const a = rows * (STRANDS + 1) + j;
        const b = a - (STRANDS + 1);
        index.push(b - 1, b, a, b - 1, a, a - 1);
      }
      rows++;
    };
    samples.forEach((sample, i) => {
      const before = samples[i - 1];
      // Dove le righe cambiano verso, la traversina si ripete: il disegno cambia di netto e la carta no.
      if (before && before.lines !== sample.lines) row(sample, before.lines, true);
      row(sample, sample.lines, before !== undefined && before.lines === sample.lines);
    });
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['aSide', 3], ['aRib', 4], ['aLane', 2]] as const) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(data[name], size));
  }
  geometry.setIndex(index);
  return geometry;
}

/** Gli stati che muovono e accendono la stanza. */
function roomUniforms(lamps: number, tracks: number) {
  const fill = (count: number, make: () => THREE.Vector4): THREE.Vector4[] => Array.from({ length: count }, make);
  const idle = (): THREE.Vector4 => new THREE.Vector4(-99, 0, 1, 0);
  const values = { waves: fill(WAVES, idle), currents: fill(CURRENTS, idle), lamps: fill(lamps, () => new THREE.Vector4()), tracks: fill(tracks, idle) };
  return {
    values,
    /** Quanta carta è passata. */
    flow: uniform(0),
    /** Fin dove il nastro è srotolato. */
    tip: uniform(0),
    /** Quanto i pezzi hanno toccato terra: le ombre dipinte compaiono con loro. */
    landed: uniform(0),
    /** 0 = giorno, 1 = notte. */
    night: uniform(0),
    /** Onde in viaggio sulla carta: dove, quanto alzano, quanto sono larghe, quanto si annodano (0-1). */
    waves: uniformArray(values.waves, 'vec4'),
    /** Corrente dentro la carta: dove, quanta, verso. */
    currents: uniformArray(values.currents, 'vec4'),
    /** Paralumi: posizione, e in `w` quanto sono accesi. */
    lamps: uniformArray(values.lamps, 'vec4'),
    /** Un impulso per pista: dove, quanto, verso. */
    tracks: uniformArray(values.tracks, 'vec4'),
  };
}
type Room = ReturnType<typeof roomUniforms>;

/** La testa dell'impulso è netta, la coda si consuma. */
function comet(pulse: Vec4Node, at: FloatNode, tail: number): FloatNode {
  const behind = pulse.x.sub(at).mul(pulse.z);
  return smoothstep(-0.02, 0.05, behind).mul(behind.max(0).mul(-tail).exp()).mul(pulse.y) as unknown as FloatNode;
}

/** La luce dei paralumi su una superficie: due gradini col bordo mosso dal pennello. */
function lampPools(kit: SetKit, room: Room, radius: number): FloatNode {
  let sum = float(0) as unknown as FloatNode;
  const noise = kit.grain(positionWorld.xz.mul(0.35) as unknown as Vec2Node).r.sub(0.5).mul(0.24);
  for (let i = 0; i < room.values.lamps.length; i++) {
    const lamp = room.lamps.element(i) as unknown as Vec4Node;
    const reach = float(1).sub(length(positionWorld.sub(lamp.xyz)).div(radius)).add(noise);
    sum = max(sum, smoothstep(0, 0.03, reach).mul(0.45).add(smoothstep(0.36, 0.39, reach).mul(0.55)).mul(lamp.w)) as unknown as FloatNode;
  }
  return sum;
}

/** La pianta: la strada è una retta (x = `at` + `slope` · z). Su uno schermo stretto entra più vicina al centro, e con lei chi sta davanti. */
interface Plan {
  at: number;
  slope: number;
  /** A che x sta lo scrittoio del barbone. */
  beard: number;
}
const WIDE: Plan = { at: -1.79, slope: 0.283, beard: 2.04 };
const NARROW: Plan = { at: -1.24, slope: 0.345, beard: 1.62 };

/** Dove i pezzi toccano terra: centro e semiassi in pianta. La luce viene da sinistra, quindi l'ombra scivola a destra. */
const contacts = ({ at, slope, beard }: Plan): readonly (readonly [x: number, z: number, rx: number, rz: number])[] => [
  [at - slope * 1.26 + 0.19, -1.26, 0.86, 0.6],
  [at - slope * 6.8 + 0.21, -6.8, 0.72, 0.5],
  [beard + 0.1, -0.5, 0.78, 0.64],
  [4.75, -7.2, 1.75, 0.95],
  [7.6, -6.6, 2.3, 1.15],
  [-4.2, -9.1, 1.9, 0.62],
];

function contactShade(kit: SetKit, room: Room, plan: Plan): FloatNode {
  const at = positionWorld.xz.toVar();
  const rough = kit.grain(at.mul(0.42) as unknown as Vec2Node).g.sub(0.5).mul(0.22);
  let shade = float(0) as unknown as FloatNode;
  for (const [x, z, rx, rz] of contacts(plan)) {
    const from = length(at.sub(vec2(x, z)).div(vec2(rx, rz))).add(rough);
    shade = max(shade, float(1).sub(smoothstep(0.86, 0.98, from))) as unknown as FloatNode;
  }
  return shade.mul(room.landed) as unknown as FloatNode;
}

/**
 * `sparse` e `full` dicono da che metro la carta si riempie di righe; `haste` quanto più in fretta si srotola il nastro di
 * fondo, che è più lungo; `calm` 0 la tiene ferma per chi ha chiesto meno movimento.
 */
function paperMaterial(kit: SetKit, room: Room, plan: Plan, from: { sparse: number; full: number; haste: number; calm: number }): THREE.MeshBasicNodeMaterial {
  const rib = attribute<'vec4'>('aRib', 'vec4');
  const lane = attribute<'vec2'>('aLane', 'vec2');
  const side = attribute<'vec3'>('aSide', 'vec3');
  const s = rib.x;
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  material.name = 'set-carta';

  material.positionNode = Fn(() => {
    const free = rib.w.max(0).toVar();
    // Sui rulli la carta è tesa, e il capo del nastro resta fuori campo: lì le onde non la staccano da terra.
    const loose = float(1).sub(rib.w.negate().clamp(0, 1)).mul(smoothstep(0.2, 3.4, mod(s, REEL))).toVar();
    const swell = s.mul(0.62).sub(kit.time.mul(0.8 * from.calm)).toVar();
    const lift = sin(swell).mul(0.16).add(sin(s.mul(0.27).add(kit.time.mul(0.45 * from.calm))).mul(0.22)).mul(free).toVar();
    const slope = swell.cos().mul(0.1).mul(free).toVar();
    const slip = float(0).toVar();
    const squeeze = float(0).toVar();
    for (let i = 0; i < WAVES; i++) {
      const wave = room.waves.element(i) as unknown as Vec4Node;
      const x = s.sub(wave.x).div(wave.z).toVar();
      const q = max(float(1).sub(x.mul(x)), 0).toVar();
      // Il cappio: in cresta la carta torna indietro su se stessa mentre sale, come il giro della morte. A terra e sotto chi scrive l'onda alza e basta.
      const loop = wave.w.mul(smoothstep(0.02, 0.6, free)).toVar();
      const high = wave.y.add(loop.mul(wave.z).mul(LOOP_RISE)).mul(loose).toVar();
      lift.addAssign(high.mul(q).mul(q));
      slope.addAssign(high.mul(q).mul(x).mul(-4).div(wave.z));
      slip.subAssign(loop.mul(loose).mul(LOOP_BACK).mul(wave.z).mul(x).mul(q).mul(q));
      squeeze.subAssign(loop.mul(loose).mul(LOOP_BACK).mul(q.mul(q).sub(x.mul(x).mul(q).mul(4))));
    }
    const n = normalLocal.toVar();
    const across = side.div(rib.z.mul(0.5)).toVar();
    const along = n.cross(across).toVar();
    const face = n.mul(squeeze.add(1)).sub(along.mul(slope)).normalize().toVar();
    // La carta non è mai piatta: s'imbarca un poco ai bordi, e la luce ci scorre sopra.
    const cup = rib.y.mul(rib.y).mul(0.06).mul(free.add(0.2)).mul(loose);
    normalLocal.assign(face.sub(across.mul(rib.y).mul(0.2)).normalize());
    return positionGeometry.add(n.mul(lift)).add(along.mul(slip)).add(face.mul(cup));
  })() as unknown as Vec3Node;

  const y = rib.y.mul(0.5).add(0.5).mul(rib.z);
  const run = s.sub(room.flow.mul(step(lane.x, 2.5))).add(PERIOD * PITCH);
  const isAlong = step(0.5, lane.x).mul(step(lane.x, 1.5));
  const row = mix(run, y, isAlong).div(PITCH);
  const col = mix(mix(y, rib.z.sub(y), step(1.5, lane.x)), run, isAlong);
  const written = Fn(() => {
    const k = mod(floor(row), PERIOD).toVar();
    const f = fract(row).toVar();
    const q = col.div(PITCH).add(hash(k.add(17)).mul(7.3)).toVar();
    const cell = mod(floor(q), PERIOD).toVar();
    const gap = step(hash(cell.mul(3).add(k.mul(37)).add(5)), 0.6).mul(float(1).sub(smoothstep(0.1, 0.17, fract(q).sub(0.82).abs())));
    const thick = float(1).sub(smoothstep(0.17, 0.24, f.sub(0.5).abs()));
    // Rientri, ultime righe corte e righe bianche tra un capoverso e l'altro.
    const isBlank = step(hash(k.add(301)), 0.13);
    const left = rib.z.mul(0.18).add(step(hash(k.add(77)), 0.2).mul(0.28));
    const right = rib.z.mul(hash(k.add(143)).mul(0.34).add(0.6));
    const page = smoothstep(left.sub(0.01), left.add(0.01), col).mul(float(1).sub(smoothstep(right.sub(0.01), right.add(0.01), col)));
    const stream = step(hash(mod(floor(col.div(PITCH * 8)), 64).add(k.mul(11)).add(900)), 0.82).mul(step(0.1, y)).mul(step(y, rib.z.sub(0.1)));
    // Qualche riga c'è già; le altre le scrive la prima persona, il resto la seconda.
    const dice = hash(k.add(611)).toVar();
    const begins = mix(mix(float(from.full), float(from.sparse), step(dice, 0.74)), float(-9), step(dice, 0.42)).add(dice.mul(0.5));
    const ink = float(1).sub(gap).mul(thick).mul(float(1).sub(isBlank)).mul(mix(page.mul(step(begins, s)), stream, isAlong));
    // Da lontano le righe si fondono in un grigio, senza sfarfallare.
    return mix(ink, float(0.2), smoothstep(0.3, 0.75, fwidth(row)));
  })() as unknown as FloatNode;

  let current = float(0) as unknown as FloatNode;
  for (let i = 0; i < CURRENTS; i++) {
    const pulse = room.currents.element(i) as unknown as Vec4Node;
    current = max(current, comet(pulse, s as unknown as FloatNode, 1.1)) as unknown as FloatNode;
  }
  const { night } = room;
  const border = float(1).sub(rib.y.abs()).mul(rib.z).mul(0.5);
  const trim = float(1).sub(smoothstep(0.055, 0.07, border));
  const margin = float(1).sub(smoothstep(0.012, 0.022, col.sub(rib.z.mul(0.13)).abs())).mul(float(1).sub(isAlong));
  const sheet = mix(kit.tone('cream', -0.04), kit.tone('tint3', 0.1), margin.mul(0.7));
  const dusk = mix(sheet, kit.tone('tint1', -0.54), night.mul(0.88));
  const ink = mix(kit.tone('tint1', -0.42), kit.tone('tint2', 0.15), night);
  const pool = lampPools(kit, room, 1.6).toVar();
  const page = mix(mix(dusk, mix(sheet, kit.tone('tint2', 0.5), 0.62), pool.mul(mix(0.6, 0.92, night))), ink, written.mul(0.86));
  const front = mix(page, kit.tone('copper'), trim);
  const back = mix(mix(kit.tone('accent', -0.04), kit.tone('copper', 0.25), trim), kit.tone('tint3', -0.55), night.mul(0.6));
  // Dietro le lettere del titolo la carta sale nell'ombra: il bianco resta alle lettere.
  const high = smoothstep(-0.7, 0.9, positionWorld.y).mul(float(1).sub(smoothstep(4.1, 5.3, positionWorld.y))).mul(step(positionWorld.z, -8));
  const lifted = mix(mix(back, front, step(0, faceDirection)), kit.tone('accent', -0.3), high.mul(0.55));
  const shaded = lifted.mul(float(1).sub(contactShade(kit, room, plan).mul(step(positionWorld.y, FLOOR + 0.2)).mul(0.34)));
  const flooded = mix(shaded, kit.tone('tint2', 0.35), current.clamp(0, 1).mul(0.92));
  const color = flooded.toVar() as unknown as Vec3Node;
  const warm = float(1).sub(night);
  material.colorNode = kit.materials.painted(
    color,
    mix(color.mul(0.74), kit.tone('accent', 0, 'mid'), warm.mul(0.2)) as unknown as Vec3Node,
    mix(color.mul(0.42), kit.tone('accent', 0, 'shade'), warm.mul(0.45)) as unknown as Vec3Node,
    max(current, max(written.mul(night).mul(0.8), pool.mul(night).mul(0.35))) as unknown as FloatNode,
    0.7,
  );
  material.maskNode = mod(s, REEL).lessThan(room.tip.mul(mix(float(1), float(from.haste), step(REEL, s)))) as unknown as typeof material.maskNode;
  material.mrtNode = kit.flat('set', lane.y as unknown as number);
  return kit.owns(material);
}

// ------------------------------------------------------------------ piste del pavimento

/** Una pista: linee parallele che piegano a 45 gradi, come su una piastra stampata. Punti in pianta (x, z). */
function track(id: number, points: readonly (readonly [number, number])[], lanes = 1, width = 0.11, gap = 0.17): THREE.BufferGeometry {
  const at = points.map(([x, z]) => new THREE.Vector2(x, z));
  const position: number[] = [];
  const info: number[] = [];
  const index: number[] = [];
  for (let lane = 0; lane < lanes; lane++) {
    const shift = (lane - (lanes - 1) / 2) * gap;
    let along = 0;
    at.forEach((p, i) => {
      const before = at[i - 1];
      const after = at[i + 1];
      const into = before ? p.clone().sub(before).normalize() : after!.clone().sub(p).normalize();
      const out = after ? after.clone().sub(p).normalize() : into;
      if (before) along += p.distanceTo(before);
      // La bisettrice tiene costante la larghezza anche nella piega.
      const miter = new THREE.Vector2(-(into.y + out.y), into.x + out.x).normalize();
      const stretch = 1 / Math.max(0.5, miter.dot(new THREE.Vector2(-into.y, into.x)));
      for (const edge of [-1, 1]) {
        const off = (shift + (edge * width) / 2) * stretch;
        position.push(p.x + miter.x * off, 0, p.y + miter.y * off);
        info.push(id, along, edge);
      }
      const n = position.length / 3;
      if (i > 0) index.push(n - 4, n - 3, n - 2, n - 3, n - 1, n - 2);
    });
  }
  return flat(position, info, index);
}

const trackLength = (points: readonly (readonly [number, number])[]): number =>
  points.reduce((sum, [x, z], i) => (i === 0 ? 0 : sum + Math.hypot(x - points[i - 1]![0], z - points[i - 1]![1])), 0);

/** Anello a filo del pavimento; `start` dice a che punto dell'impulso si accende, `gap` lo apre a destra come una C. */
function washer(id: number, x: number, z: number, inner: number, outer: number, start: number, segments = 48, gap = 0): THREE.BufferGeometry {
  const position: number[] = [];
  const info: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = gap + (i / segments) * (Math.PI - gap) * 2;
    for (const r of [inner, outer]) {
      position.push(x + Math.cos(a) * r, 0, z + Math.sin(a) * r);
      info.push(id, start + r - inner, r === inner ? -1 : 1);
    }
    const n = i * 2;
    if (i > 0) index.push(n - 2, n + 1, n - 1, n - 2, n, n + 1);
  }
  return flat(position, info, index);
}

function flat(position: number[], info: number[], index: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(position.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute('aTrack', new THREE.Float32BufferAttribute(info, 3));
  geometry.setIndex(index);
  return geometry;
}

// ------------------------------------------------------------------ persone

/** Un osso: capsula tra due punti. */
function limb(from: Vec3, to: Vec3, radius: number): THREE.BufferGeometry {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const middle = a.clone().add(b).multiplyScalar(0.5);
  return new THREE.CapsuleGeometry(radius, a.distanceTo(b), 3, 10)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, b.sub(a).normalize()))
    .translate(middle.x, middle.y, middle.z);
}

/** Il busto: una pera appoggiata sul bacino e girata verso le spalle. */
function trunk(hip: Vec3, chest: Vec3, girth: number): THREE.BufferGeometry {
  const axis = new THREE.Vector3(...chest).sub(new THREE.Vector3(...hip));
  const tall = axis.length();
  return softLathe([[0, -0.1], [girth * 0.92, -0.08], [girth, tall * 0.32], [girth * 0.84, tall * 0.76], [girth * 0.4, tall], [0, tall * 1.02]], 18)
    .scale(1, 1, 0.8)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, axis.normalize()))
    .translate(hip[0], hip[1], hip[2]);
}

/** Con cosa scrive: la punta sta in `at`, il resto sale nella direzione di `rot`. */
type Tool = (arm: SetPiece, at: Vec3, rot: Vec3) => void;

const quill = (slot: SlotName, tone: number): Tool => (arm, at, rot) => {
  const vane = extrude([[0, 0], [0.014, 0.19], [0.07, 0.3], [0.09, 0.49], [0.035, 0.72], [-0.035, 0.62], [-0.065, 0.43], [-0.014, 0.2]], 0.02, 0);
  arm.add(vane, slot, { at, rot, tone, outline: 15 });
};

/** Un matitone più lungo del braccio che lo tiene. */
const pencil: Tool = (arm, at, rot) => {
  const parts = [
    [new THREE.ConeGeometry(0.045, 0.16, 8).rotateX(Math.PI).translate(0, 0.08, 0), 'cream', 0],
    [new THREE.ConeGeometry(0.018, 0.06, 8).rotateX(Math.PI).translate(0, 0.02, 0), 'rubber', 0],
    [new THREE.CylinderGeometry(0.045, 0.045, 0.6, 8).translate(0, 0.46, 0), 'tint2', -0.04],
    [new THREE.CylinderGeometry(0.05, 0.05, 0.08, 10).translate(0, 0.8, 0), 'copper', 0.2],
    [new THREE.CylinderGeometry(0.045, 0.045, 0.1, 10).translate(0, 0.88, 0), 'signal', 0.2],
  ] as const;
  for (const [geometry, slot, tone] of parts) arm.add(geometry, slot, { at, rot, tone, outline: 15 });
};

type Hair = (head: SetPiece, paint: Paint) => void;

interface Look {
  skin: Paint;
  cloth: Paint;
  pants: Paint;
  hair: Paint;
  style: Hair;
  tool: Tool;
  /** Con che mano scrive: 1 = sinistra, che per chi guarda è a destra. */
  hand: 1 | -1;
  /** Quanto tiene bassa la testa mentre scrive, e quanto la gira. */
  bow: number;
  turn?: number;
}

/** Dove stanno le ossa, nello spazio della persona, che guarda verso +z. Le mani sono già dal lato giusto. */
interface Pose {
  hip: Vec3;
  chest: Vec3;
  girth: number;
  legs: readonly (readonly [knee: Vec3, foot: Vec3])[];
  still: readonly [elbow: Vec3, hand: Vec3];
  write: readonly [elbow: Vec3, hand: Vec3];
}

const HEAD = 1.28;

function addFace(head: SetPiece, [slot, tone]: Paint): void {
  head.add(new THREE.SphereGeometry(0.2, 18, 14), slot, { at: [0, 0.2, 0], scale: [0.95, 1.04, 0.96], tone, outline: 5 });
  head.add(new THREE.SphereGeometry(0.034, 8, 6), slot, { at: [0, 0.175, 0.195], tone: tone + 0.06, outline: 5 });
  for (const side of [-1, 1]) {
    head.add(new THREE.SphereGeometry(0.045, 8, 6), slot, { at: [side * 0.188, 0.2, -0.01], scale: [0.6, 1, 0.8], tone: tone - 0.05, outline: 5 });
    head.add(new THREE.SphereGeometry(0.027, 8, 6), 'rubber', { at: [side * 0.076, 0.215, 0.182], scale: [1, 1.8, 0.5], outline: 5 });
    head.add(new THREE.SphereGeometry(0.034, 8, 6), 'signal', { at: [side * 0.12, 0.148, 0.15], scale: [1.2, 0.7, 0.4], tone: 0.3, outline: 5 });
  }
  head.add(new THREE.TorusGeometry(0.036, 0.011, 6, 10, Math.PI), 'rubber', { at: [0, 0.135, 0.186], rot: [0.2, 0, Math.PI], outline: 5 });
}

const cap = (cut: number): THREE.BufferGeometry => new THREE.SphereGeometry(0.222, 18, 12, 0, Math.PI * 2, 0, Math.PI * cut);

/** Crocchia con una matita infilata dentro. */
const bun: Hair = (head, [slot, tone]) => {
  head.add(cap(0.54), slot, { at: [0, 0.23, -0.03], rot: [-0.32, 0, 0], tone, outline: 7 });
  head.add(new THREE.SphereGeometry(0.125, 14, 10), slot, { at: [0, 0.47, -0.1], tone, outline: 7 });
  head.add(limb([-0.2, 0.5, -0.1], [0.24, 0.44, -0.08], 0.016), 'tint2', { tone: 0.1 });
};
/** Pelato, col barbone e la penna di riserva dietro l'orecchio. */
const beard: Hair = (head, [slot, tone]) => {
  head.add(new THREE.SphereGeometry(0.2, 16, 12), slot, { at: [0, 0.05, 0.06], scale: [1, 0.86, 0.86], tone, outline: 7 });
  head.add(new THREE.SphereGeometry(0.14, 12, 8), slot, { at: [0, -0.09, 0.09], scale: [1, 1.2, 0.8], tone, outline: 7 });
  for (const side of [-1, 1]) {
    head.add(new THREE.SphereGeometry(0.06, 10, 8), slot, { at: [side * 0.06, 0.13, 0.2], scale: [1.3, 0.6, 0.5], rot: [0, 0, side * -0.3], tone, outline: 7 });
    head.add(new THREE.SphereGeometry(0.09, 10, 8), slot, { at: [side * 0.18, 0.2, -0.05], scale: [0.6, 1.3, 1.2], tone, outline: 7 });
    head.add(box(0.1, 0.03, 0.03, 0.01), slot, { at: [side * 0.08, 0.29, 0.185], rot: [0, 0, side * -0.18], tone, outline: 7 });
  }
  head.add(limb([0.21, 0.24, -0.16], [0.215, 0.28, 0.2], 0.016), 'tint2', { tone: 0.1 });
};
/** Ciuffo dritto e occhiali tondi. */
const quiff: Hair = (head, [slot, tone]) => {
  head.add(cap(0.44), slot, { at: [0, 0.24, -0.03], rot: [-0.34, 0, 0], tone, outline: 7 });
  for (const i of [-1.5, -0.5, 0.5, 1.5]) {
    head.add(new THREE.ConeGeometry(0.085, 0.24, 8), slot, { at: [i * 0.075, 0.43 - Math.abs(i) * 0.02, 0.03], rot: [0.3, 0, i * -0.22], tone, outline: 7 });
  }
  for (const side of [-1, 1]) head.add(torus(0.06, 0.014, Math.PI * 2, 16), 'copper', { at: [side * 0.078, 0.215, 0.2], tone: 0.2, outline: 5 });
};
/** Berretto con la visiera girata e codini. */
const capBack: Hair = (head, [slot, tone]) => {
  head.add(cap(0.48), 'tint2', { at: [0, 0.24, -0.01], tone: -0.12, outline: 8 });
  head.add(box(0.26, 0.03, 0.2, 0.012), 'tint2', { at: [0, 0.25, -0.27], rot: [-0.2, 0, 0], tone: -0.28, outline: 8 });
  for (const side of [-1, 1]) {
    head.add(new THREE.SphereGeometry(0.09, 10, 8), slot, { at: [side * 0.24, 0.12, -0.06], tone, outline: 7 });
    head.add(new THREE.SphereGeometry(0.07, 10, 8), slot, { at: [side * 0.29, 0.01, -0.07], tone, outline: 7 });
  }
};
/** Caschetto e basco di traverso. */
const beret: Hair = (head, [slot, tone]) => {
  head.add(cap(0.6), slot, { at: [0, 0.2, -0.045], rot: [-0.3, 0, 0], tone, outline: 7 });
  head.add(new THREE.SphereGeometry(0.26, 18, 10), 'tint1', { at: [0.05, 0.4, -0.03], scale: [1, 0.36, 1], rot: [0, 0, -0.22], tone: -0.1 });
  head.add(limb([0.05, 0.47, -0.03], [0.06, 0.53, -0.03], 0.018), 'tint1', { tone: -0.1 });
};
/** Nuvola di ricci e sciarpa al vento. */
const curls: Hair = (head, [slot, tone]) => {
  const puffs: SetPlacement[] = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    puffs.push({ at: [Math.cos(a) * 0.17, 0.34 + (i % 2) * 0.06, Math.sin(a) * 0.15 - 0.06], tone, outline: 7 });
  }
  puffs.push({ at: [0, 0.46, -0.04], tone, outline: 7 }, { at: [0.2, 0.2, -0.09], tone, outline: 7 }, { at: [-0.2, 0.2, -0.09], tone, outline: 7 });
  head.scatter(new THREE.SphereGeometry(0.115, 10, 8), slot, puffs);
};

/** Il manichino vestito: corpo, testa e braccio che scrive sono tre pezzi mobili. */
function addFigure(person: SetPiece, look: Look, pose: Pose, yaw: number): { head: SetPiece; arm: SetPiece } {
  const { skin, cloth, pants, hair, style, tool, hand, bow } = look;
  const { hip, chest, girth, legs, still, write } = pose;
  legs.forEach(([knee, foot], i) => {
    const side = i === 0 ? 1 : -1;
    person.add(limb([side * girth * 0.42, hip[1], hip[2]], knee, 0.095), pants[0], { tone: pants[1], outline: 10 });
    person.add(limb(knee, foot, 0.075), pants[0], { tone: pants[1], outline: 10 });
    person.add(box(0.14, 0.1, 0.26, 0.035), 'rubber', { at: [foot[0], foot[1] - 0.03, foot[2] + 0.07] });
  });
  person.add(trunk(hip, chest, girth), cloth[0], { tone: cloth[1], outline: 11 });
  const back = new THREE.Vector3(...chest).sub(new THREE.Vector3(...hip)).normalize().multiplyScalar(0.13);
  const shoulder = (side: number): Vec3 => [chest[0] + side * girth * 0.86, chest[1] - back.y, chest[2] - back.z];
  const lean = Math.atan2(back.z, back.y);
  person.add(torus(0.11, 0.045, Math.PI * 2, 16), cloth[0], { at: [chest[0], chest[1] + 0.01, chest[2]], rot: [Math.PI / 2 + lean, 0, 0], tone: cloth[1] + 0.14 });
  person.add(limb(shoulder(-hand), still[0], 0.08), cloth[0], { tone: cloth[1], outline: 11 });
  person.add(limb(still[0], still[1], 0.066), cloth[0], { tone: cloth[1], outline: 11 });
  person.add(new THREE.SphereGeometry(0.074, 10, 8), skin[0], { at: still[1], tone: skin[1] });

  const from = shoulder(hand);
  const local = ([x, y, z]: Vec3): Vec3 => [x - from[0], y - from[1], z - from[2]];
  const arm = person.moving('braccio', from);
  arm.add(limb([0, 0, 0], local(write[0]), 0.08), cloth[0], { tone: cloth[1] + 0.05, outline: 12 });
  arm.add(limb(local(write[0]), local(write[1]), 0.066), cloth[0], { tone: cloth[1] + 0.05, outline: 12 });
  const [x, y, z] = local(write[1]);
  arm.add(new THREE.SphereGeometry(0.076, 10, 8), skin[0], { at: [x, y, z], tone: skin[1] });
  // La piuma mostra il piatto a chi guarda, comunque sia girata la persona, e pende dalla parte opposta al viso.
  tool(arm, [x, y - 0.08, z + 0.05], [0, -yaw, hand * -0.5]);

  const head = person.moving('testa', [chest[0], chest[1] + 0.02, chest[2] + 0.01]);
  head.group.scale.setScalar(HEAD);
  head.group.rotation.x = bow;
  addFace(head, skin);
  style(head, hair);
  return { head, arm };
}

/** Lampada da scrittoio: piede, collo curvo di rame, paralume. Restituisce il punto da cui esce la luce. */
function addLamp(desk: SetPiece, foot: Vec3, shade: Vec3, size = 1): Vec3 {
  const [x, y, z] = foot;
  const [sx, sy, sz] = shade;
  desk.add(cylinder(0.08 * size, 0.1 * size, 0.04, 16, 0.01), 'copper', { at: [x, y + 0.02, z] });
  const bend: Vec3 = [x + (x - sx) * 0.3, y + (sy - y) * 0.7, z + (z - sz) * 0.3];
  const top: Vec3 = [x * 0.6 + sx * 0.4, sy + 0.24 * size, z * 0.6 + sz * 0.4];
  desk.add(tube([[x, y, z], [...bend], [...top], [sx, sy + 0.15 * size, sz]], 0.024 * size, 16, 6), 'copper');
  return addShade(desk, shade, size);
}

function addShade(piece: SetPiece, [x, y, z]: Vec3, size: number): Vec3 {
  piece.add(cylinder(0.075 * size, 0.22 * size, 0.2 * size, 18, 0), 'tint2', { at: [x, y + 0.05 * size, z], tone: -0.1, glow: 1, outline: 6 });
  piece.add(cylinder(0.05 * size, 0.075 * size, 0.05 * size, 12, 0), 'copper', { at: [x, y + 0.17 * size, z], outline: 6 });
  return [x, y - 0.05 * size, z];
}

/** Un tratto del viaggio della corrente: dentro la carta (metri di nastro) o su una pista del pavimento. */
type Leg = { on: 'carta'; from: number; to: number } | { on: 'pista'; id: number; back?: boolean };

interface Writer {
  person: SetPiece;
  head: SetPiece;
  arm: SetPiece;
  desk: SetPiece;
  /** Il pezzo che porta il paralume: di solito è lo scrittoio. */
  shade: SetPiece;
  size: number;
  yaw: number;
  bow: number;
  turn: number;
  hand: number;
  /** 0 = scrive, 1 = ha alzato la testa verso chi guarda. */
  look: Spring;
  /** Il braccio che si alza: un cenno. */
  hail: Spring;
  hop: Spring;
  /** Quanto la carta, accelerando, si porta via lo scrittoio a rotelle. */
  drag: Spring;
  lamp: Spring;
  isOn: boolean;
  wasOn: boolean;
  /** Secondi di lampo quando arriva la corrente, e secondi a testa alta. */
  spark: number;
  awake: number;
  /** Tra quanto passa l'impulso al prossimo, e quante persone ancora. */
  relay: number;
  energy: number;
  isLasting: boolean;
  phase: number;
  pace: number;
  /** Metri di nastro a cui sta seduto (-1 a terra) e verso in cui la carta lo tira, nel suo spazio. */
  s: number;
  pull: THREE.Vector3;
  /** Dove lo si vede sul piano dell'oggetto: per accorgersi del puntatore. */
  seen: THREE.Vector2;
  next: number;
  legs: readonly Leg[];
}

interface Spot {
  at: Vec3;
  yaw: number;
  size: number;
  delay: number;
  entrance?: Entrance;
  apart?: Vec3;
  s?: number;
  isOn?: boolean;
}

// ------------------------------------------------------------------ set

/** Velocità in metri al secondo: la carta a riposo, la corrente nella carta, sulle piste, e le onde. */
const FLOW = 0.35;
const PAPER_SPEED = 13;
const TRACK_SPEED = 4;
const WAVE_SPEED = 12;

/** Le piste, dal cuore della piastra a chi scrive; le ultime sono di servizio e portano solo scintille. */
const ROUTES: readonly { at: readonly (readonly [number, number])[]; lanes: number }[] = [
  { at: [[-0.6, -0.86], [-0.85, -1.11], [-1.2, -1.11]], lanes: 3 },
  { at: [[-0.35, -1.08], [-0.35, -2.4], [-1.5, -3.55], [-1.5, -4.6], [-2.35, -5.45]], lanes: 2 },
  { at: [[0.74, -0.62], [0.88, -0.76], [1.42, -0.76]], lanes: 3 },
  { at: [[2.36, -0.98], [3, -1.62], [3, -2.9], [4.4, -4.3], [5.6, -4.3], [6.2, -4.9]], lanes: 3 },
  { at: [[4.4, -6], [4.4, -5.3], [4.95, -4.75], [6.2, -4.75]], lanes: 1 },
  { at: [[0.55, 0.2], [0.8, 0.45], [1.5, 0.45]], lanes: 1 },
  { at: [[0.82, -0.2], [1, -0.2], [1.14, -0.06], [1.3, -0.06]], lanes: 1 },
  { at: [[0.25, -1.08], [0.25, -2.7], [1.5, -3.95], [2.5, -3.95]], lanes: 2 },
  { at: [[0, -1.12], [0, -5.4], [1.2, -6.6]], lanes: 1 },
  { at: [[-0.12, -1.12], [-0.12, -6.4], [-1.3, -7.6], [-2.6, -7.6]], lanes: 1 },
];
/** Dal cuore a ciascuno: la bambina è l'ultima, e la corrente le arriva passando sotto lo scrittoio del barbone. */
const TO_GIRL: readonly Leg[] = [{ on: 'pista', id: 0 }];
const TO_TALL: readonly Leg[] = [{ on: 'pista', id: 1 }];
const TO_BEARD: readonly Leg[] = [{ on: 'pista', id: 2 }];
const TO_CHILD: readonly Leg[] = [{ on: 'pista', id: 2 }, { on: 'pista', id: 3 }];
const HEART: readonly [number, number] = [0, -0.35];
const HEART_TRACK = ROUTES.length;
/** Quelle che partono dal cuore senza arrivare a nessuno. */
const SPARE = [5, 6, 7, 8, 9] as const;

export function create({ kit, emit, reducedMotion }: SetContext): HubSet {
  const rnd = random(5);
  const calm = reducedMotion ? 0 : 1;
  const low = FLOOR + 0.03;
  const plan = innerWidth < innerHeight * 0.95 ? NARROW : WIDE;
  /** Il centro della strada di carta a quella profondità. */
  const onRoad = (z: number, aside = 0): Vec3 => [plan.at + plan.slope * z + aside, low, z];
  const UP: Vec3 = [0, 1, 0];
  const CREST: Vec3 = [0, 0.9, 0.44];

  // ---------------------------------------------------------------- il percorso del nastro
  const roller = { x: -4.4, y: FLOOR + 0.5, z: -9.05, r: 0.44 };
  const roll = { x: 4.5, y: FLOOR + 1.02, z: -7.1, r: 0.92 };
  const round = (a: number): Knot => ({ at: [roll.x, roll.y + Math.cos(a) * roll.r, roll.z + Math.sin(a) * roll.r], face: [0, Math.cos(a), Math.sin(a)], free: -1 });
  const main = layRibbon(
    [
      { at: onRoad(2.9), face: UP },
      { at: onRoad(0.6), face: UP },
      { at: onRoad(-1.2), face: UP },
      { at: onRoad(-3.9), face: UP },
      { at: onRoad(-6.3), face: UP },
      { at: [-4.28, low, -8.8], face: UP, free: -1 },
      { at: [-4.43, low + 0.16, -9.4], face: [0.05, 0.7, 0.6], free: -1 },
      { at: [-4.55, low + 0.8, -9.75], face: [0.05, 0.2, 1], free: 0.15, wide: 1.1 },
      { at: [-4.8, 0.7, -10.7], face: [0.1, 0.3, 1], free: 0.8, wide: 1.25 },
      { at: [-5.05, 3.1, -12.2], face: [0.1, 0.35, 1], free: 1, wide: 1.4, lines: ALONG },
      { at: [-4.5, 5, -13.5], face: [-0.2, 0.65, 0.8], free: 0.7, wide: 1.4 },
      { at: [-2.6, 5.9, -14], face: CREST, wide: 1.35 },
      { at: [0.6, 4.7, -14.6], face: [0, 0.84, 0.54], free: 0.8, wide: 1.35 },
      { at: [3.9, 5.95, -14], face: CREST, wide: 1.35 },
      { at: [6.7, 4.9, -13.4], face: [0.4, 0.6, 0.75], free: 0.7, wide: 1.4 },
      { at: [6.7, 2.6, -11.6], face: [0, 0.4, 1], free: 1, wide: 1.25, lines: MIRRORED },
      { at: [5.5, 0.9, -9.4], face: [0, 0.6, 0.8], free: 0.7, wide: 1.05 },
      { at: [roll.x, roll.y + roll.r, roll.z - 0.15], face: [0, 1, 0.1], free: -1 },
      round(Math.PI * 0.25),
      round(Math.PI * 0.5),
      round(Math.PI * 0.75),
      round(Math.PI),
    ],
    1.75,
    22,
  );
  const reach = main[main.length - 1]!.s;
  const probe = new THREE.Vector3();
  const nearest = (x: number, y: number, z: number): Sample =>
    main.reduce((best, sample) => (sample.at.distanceToSquared(probe.set(x, y, z)) < best.at.distanceToSquared(probe) ? sample : best));

  // Il secondo nastro sta in ombra dietro a tutto e fa i cappi, come un esercizio di calligrafia.
  const loops: Knot[] = [{ at: [-22, 3.4, -19], face: [0.1, 1, 0.3], free: 1 }];
  for (const [x, y, r] of [[-10.5, 2.9, 2.7], [0.6, 3.1, 3.2], [11.4, 3, 2.9]] as const) {
    for (let i = 0; i <= 8; i++) {
      const a = -Math.PI * 0.72 + (i / 8) * Math.PI * 2.44;
      loops.push({
        at: [x + Math.cos(a) * r * 0.73 + (i - 4) * 0.34, y + Math.sin(a) * r, -18.6 - Math.cos(a) * r * 0.48 - (i - 4) * 0.22],
        face: [-Math.cos(a) * 0.73, -Math.sin(a), Math.cos(a) * 0.48],
        free: 0.8,
      });
    }
  }
  loops.push({ at: [23, 4.4, -20], face: [0, 1, 0.3], free: 1 });
  const far = layRibbon(loops, 1.9, 14, REEL);
  const farEnd = far[far.length - 1]!.s;

  const road = { near: nearest(...onRoad(-1.1)), mid: nearest(...onRoad(-6.8)), left: nearest(-2.6, 5.9, -14), right: nearest(3.9, 5.95, -14) };
  const lengths = [...ROUTES.map(({ at }) => trackLength(at)), 1.05];
  const room = roomUniforms(6, lengths.length);
  const { night } = room;

  // ---------------------------------------------------------------- parete e pavimento
  kit.sky({
    stops: [
      { at: -1, slot: 'tint3', tone: -0.42 },
      { at: -0.12, slot: 'tint3', tone: -0.34 },
      { at: 0.3, slot: 'tint3', tone: -0.2 },
      { at: 0.72, slot: 'accent', tone: -0.26 },
    ],
    rough: 0.1,
    soft: 0.05,
    over: (at, color) => {
      // La parete è una bobina di filo di rame: i giri sono solchi, il riflesso ci gira sopra piano.
      const from = at.sub(vec2(0.1, 0.12));
      const r = length(from).toVar();
      const wound = smoothstep(0.36, 0.48, fract(r.mul(12)).sub(0.5).abs());
      const angle = from.y.atan(from.x).add(kit.time.mul(0.03 * calm));
      const sheen = smoothstep(0.62, 0.7, sin(angle.mul(3)).mul(0.5).add(0.5));
      const edge = smoothstep(0.2, 0.5, r).toVar();
      const day = mix(mix(color, kit.tone('copper', 0.24), sheen.mul(edge).mul(0.2)), kit.tone('tint3', -0.5), wound.mul(edge).mul(0.5));
      // Di notte la stessa bobina, verde petrolio: il rame resta alla carta e ai paralumi.
      const dark = mix(mix(kit.tone('tint1', -0.66), kit.tone('tint1', -0.54), sheen.mul(edge)), kit.tone('tint1', -0.78), wound.mul(edge).mul(0.7));
      return mix(day, dark, night.mul(0.96)) as unknown as Vec3Node;
    },
  });
  const pools = lampPools(kit, room, 1.7);
  // Quando il cuore batte, un anello di luce si allarga anche sulla piastra.
  const beat = room.tracks.element(HEART_TRACK) as unknown as Vec4Node;
  const fromHeart = length(positionWorld.xz.sub(vec2(HEART[0], HEART[1])));
  const ripple = comet(beat, fromHeart.div(1.7) as unknown as FloatNode, 5).mul(float(1).sub(smoothstep(0.9, 1.9, fromHeart))).clamp(0, 1).toVar();
  // Il pavimento prende il segno successivo: le piste usano lo stesso, così tra i due non c'è contorno.
  const floorSeed = kit.nextSeed() + 1;
  kit.ground(FLOOR, 'accent', {
    tone: -0.06,
    glow: max(pools.mul(0.6), ripple.mul(0.7)) as unknown as FloatNode,
    pattern: (_at, base) => {
      const at = vec2(positionWorld.x, positionWorld.z);
      const plate = at.div(3.4).add(vec2(0.5, 0.18));
      const cell = fract(plate).sub(0.5).abs();
      const seam = step(cell.x, 0.494).mul(step(cell.y, 0.494));
      const rivet = float(1).sub(smoothstep(0.012, 0.015, length(cell.sub(vec2(0.462, 0.462)))));
      const shade = hash(floor(plate.x).add(40).add(floor(plate.y).add(40).mul(13))).mul(0.14).add(0.93);
      const metal = mix(mix(base, kit.tone('tint3', 0.06), 0.42).mul(shade).mul(seam.mul(0.45).add(0.55)), kit.tone('copper', 0.2), rivet.mul(0.8));
      const rough = kit.grain(at.mul(0.3) as unknown as Vec2Node).g.sub(0.5).mul(0.12);
      // L'ombra della strada di carta, lungo il bordo destro.
      const verge = at.x.sub(at.y.mul(plan.slope)).sub(plan.at);
      const isLaid = step(float(2.9).sub(at.y).mul(1.04), room.tip);
      const beside = step(0, verge).mul(float(1).sub(smoothstep(1.03, 1.06, verge.add(rough)))).mul(step(-9, at.y)).mul(isLaid);
      const under = max(contactShade(kit, room, plan).mul(0.42), beside.mul(0.36));
      // Di notte il fondo si spegne: l'aria color rame lo schiarirebbe più del primo piano.
      const deep = smoothstep(-2, -14, at.y).mul(0.75).add(0.05);
      const dusk = mix(metal.mul(float(1).sub(under)), kit.tone('tint3', -0.72), night.mul(0.74)).mul(float(1).sub(deep.mul(night)));
      return mix(dusk, mix(base, kit.tone('tint2', 0.35), 0.6), max(pools.mul(mix(0.55, 0.9, night)), ripple)) as unknown as Vec3Node;
    },
  });

  const info = attribute<'vec3'>('aTrack', 'vec3');
  const pulse = room.tracks.element(info.x.add(0.5).toInt()) as unknown as Vec4Node;
  const lit = comet(pulse, info.y as unknown as FloatNode, 1.5).clamp(0, 1).toVar();
  // Il solco intorno alla pista è dipinto: coi contorni veri le linee vicine diventerebbero uno scarabocchio.
  const groove = smoothstep(0.5, 0.66, info.z.abs()).mul(float(1).sub(smoothstep(0.35, 0.9, fwidth(info.z))));
  const wire = mix(mix(kit.tone('copper', 0.3), kit.tone('tint3', -0.62), groove), kit.tone('tint3', -0.5), night.mul(0.5));
  const core = float(1).sub(smoothstep(0.25, 0.5, info.z.abs()));
  const metal = mix(wire, mix(kit.tone('tint2', 0), kit.tone('tint2', 0.8), core), lit) as unknown as Vec3Node;
  const inlaid = new THREE.MeshBasicNodeMaterial();
  inlaid.name = 'set-piste';
  inlaid.colorNode = kit.materials.painted(metal, metal.mul(0.7) as unknown as Vec3Node, metal.mul(0.4) as unknown as Vec3Node, lit as unknown as FloatNode);
  inlaid.mrtNode = kit.flat('set', floorSeed);
  const [hx, hz] = HEART;
  const inlay = kit.piece('piste', { at: [0, FLOOR + 0.012, 0], entrance: 'none', loose: 0 });
  inlay.mesh(
    join([
      ...ROUTES.map(({ at, lanes }, id) => track(id, at, lanes)),
      ...SPARE.map((id) => {
        const [x, z] = ROUTES[id]!.at.at(-1)!;
        return washer(id, x, z, 0.06, 0.15, lengths[id]!, 20);
      }),
      // Il cuore porta la stessa C dell'oggetto che ci sta sopra.
      washer(HEART_TRACK, hx, hz, 0, 0.14, 0, 24),
      washer(HEART_TRACK, hx, hz, 0.3, 0.44, 0.25, 40, 0.7),
      washer(HEART_TRACK, hx, hz, 0.56, 0.61, 0.5, 56),
      washer(HEART_TRACK, hx, hz, 0.72, 0.84, 0.7, 64),
    ]),
    kit.owns(inlaid),
  );

  // ---------------------------------------------------------------- la carta
  const paper = paperMaterial(kit, room, plan, { sparse: road.near.s + 0.3, full: road.mid.s + 0.3, haste: (farEnd - REEL) / reach, calm });
  const ribbon = kit.piece('nastro', { entrance: 'none', loose: 0, tap: 'Scuoti la carta' });
  // Da qui in poi la carta è già avvolta: sta nel pezzo del rotolo, così chi lo spinge spinge lui e non il nastro.
  const wound = main.findIndex(({ s, free }) => s > road.right.s && free <= -1);
  ribbon.mesh(ribbonGeometry([{ samples: main.slice(0, wound + 1), seed: 320 }]), paper).frustumCulled = false;
  const scribble = kit.piece('cappi', { entrance: 'none', loose: 0 });
  scribble.mesh(ribbonGeometry([{ samples: far, seed: 321 }]), paper).frustumCulled = false;

  // Due fili tesi da una parete all'altra, coi fogli stesi ad asciugare.
  const wires = kit.piece('fili', { entrance: 'drop', delay: 0.4, loose: 0.3 });
  wires.add(tube([[-13, 8.6, -15.5], [-5, 7.6, -15.5], [0.7, 7.28, -15.5], [6.5, 7.6, -15.5], [14, 8.7, -15.5]], 0.075, 40, 8), 'copper', { tone: -0.12 });
  wires.add(tube([[-13, 8.2, -17], [-4, 8.05, -17], [3, 8.15, -17], [14, 9.2, -17]], 0.075, 40, 8), 'copper', { tone: -0.3 });
  // Altri due s'infilano nei cappi, davanti a un fianco della carta e dietro all'altro, e s'incrociano dietro l'oggetto.
  wires.add(limb([-24, 0.6, -19.6], [24, 5.2, -17.8], 0.085), 'copper', { tone: -0.2, outline: 21 });
  wires.add(limb([-24, 4.9, -18.2], [24, 1.2, -19.2], 0.085), 'copper', { tone: -0.32, outline: 22 });
  // Le pulegge su cui scorre il filo dei panni: raggi, non dischi, così si vede che girano.
  const pulleys = ([[-4.2, 7.1], [6.05, 7.12]] as const).map(([x, y], i) => {
    const wheel = wires.moving(`puleggia-${i}`, [x, y, -15.4]);
    wires.add(limb([x, y, -15.52], [x, y + 2.4, -15.52], 0.05), 'copper', { tone: -0.34, outline: 24 });
    wheel.add(torus(0.36, 0.075, Math.PI * 2, 28), 'copper', { tone: 0.06, outline: 23 });
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      wheel.add(limb([0, 0, 0], [Math.cos(a) * 0.33, Math.sin(a) * 0.33, 0], 0.032), 'copper', { tone: -0.12, outline: 23 });
    }
    wheel.add(cylinder(0.1, 0.1, 0.16, 14, 0.02), 'copper', { rot: [Math.PI / 2, 0, 0], tone: 0.24, outline: 23 });
    return wheel;
  });
  const hung = kit.piece('fogli', { entrance: 'drop', delay: 0.5, loose: 0.5 });
  const sheetAt = (x: number, wide: number, tall: number, i: number): Sample[] =>
    layRibbon([{ at: [x, 7.28, -15.42], face: [0, 0, 1], lines: STILL }, { at: [x, 7.28 - tall, -15.4], face: [0, 0, 1], free: 1 }], wide, 6, REEL * 2 + i * 4.3);
  const drying = [[-1.5, 0.82, 1.05], [-0.35, 0.7, 0.86], [1.85, 0.86, 1.1], [2.95, 0.7, 0.84]] as const;
  hung.mesh(ribbonGeometry(drying.map(([x, wide, tall], i) => ({ samples: sheetAt(x, wide, tall, i), seed: 330 + i }))), paper).frustumCulled = false;
  for (const [x, wide] of [...drying, [0.75, 0.82] as const]) {
    for (const side of [-0.3, 0.3]) wires.add(box(0.07, 0.16, 0.07, 0.01), 'tint1', { at: [x + side * wide, 7.26, -15.42], tone: -0.1 });
  }
  const loose = kit.piece('foglio', { entrance: 'drop', delay: 0.55, loose: 0 });
  const kite = loose.moving('volante', [0.75, 7.28, -15.42]);
  kite.mesh(ribbonGeometry([{ samples: sheetAt(0, 0.82, 1.05, 5), seed: 336 }]).translate(0, -7.28, 15.42), paper).frustumCulled = false;

  // ---------------------------------------------------------------- rulli, bobina e archivio
  const flange = (piece: SetPiece, x: number, r: number, holes: number): void => {
    const lay: Vec3 = [0, 0, Math.PI / 2];
    const out = Math.sign(x);
    piece.add(cylinder(r, r, 0.09, 34, 0.02), 'copper', { at: [x, 0, 0], rot: lay, tone: 0.08 });
    for (let i = 0; i < holes; i++) {
      const a = (i / holes) * Math.PI * 2;
      const at: Vec3 = [x + out * 0.045, Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6];
      piece.add(cylinder(r * 0.22, r * 0.22, 0.02, 14, 0), 'tint1', { at, rot: lay, tone: -0.35, outline: 40 });
    }
    piece.add(cylinder(r * 0.2, r * 0.2, 0.12, 14, 0.02), 'tint2', { at: [x + out * 0.05, 0, 0], rot: lay, tone: -0.05 });
  };
  const press = kit.piece('rullo', { at: [roller.x, roller.y, roller.z], rot: [0, 0.2, 0], entrance: 'left', delay: 0.15, loose: 0.4, tap: 'Spingi il rullo' });
  const barrel = press.moving('barile');
  barrel.add(cylinder(roller.r, roller.r, 2.1, 30, 0.03), 'copper', { rot: [0, 0, Math.PI / 2], tone: -0.05 });
  for (const side of [-1, 1]) flange(barrel, side * 1.1, 0.58, 5);
  barrel.add(limb([-1.2, 0, 0], [-1.2, 0.42, 0], 0.045), 'steel');
  barrel.add(limb([-1.2, 0.42, 0], [-1.45, 0.42, 0], 0.06), 'tint1');
  const winder = kit.piece('rotolo', { at: [roll.x, roll.y, roll.z], entrance: 'right', delay: 0.2, loose: 0.4, tap: 'Spingi il rotolo' });
  const spool = winder.moving('bobina');
  spool.add(cylinder(roll.r - 0.04, roll.r - 0.04, 1.8, 30, 0), 'cream', { rot: [0, 0, Math.PI / 2], tone: -0.12 });
  for (const side of [-1, 1]) flange(spool, side * 0.98, 1.12, 6);
  winder.mesh(ribbonGeometry([{ samples: main.slice(wound), seed: 320 }]).translate(-roll.x, -roll.y, -roll.z), paper).frustumCulled = false;

  const store = kit.piece('archivio', { at: [0, FLOOR, 0], entrance: 'rise', delay: 0.1, loose: 0.3 });
  const stand = (x: number, z: number, top: number, spread: number): void => {
    for (const side of [-1, 1]) store.add(limb([x, top, z], [x + 0.02, 0.05, z + side * spread], 0.07), 'gunmetal', { tone: -0.15, outline: 41 });
    store.add(box(0.24, 0.1, spread * 2 + 0.3, 0.03), 'gunmetal', { at: [x, 0.05, z], tone: -0.25, outline: 41 });
  };
  stand(roll.x - 1.2, roll.z, 1.02, 0.5);
  stand(roll.x + 1.2, roll.z, 1.02, 0.5);
  stand(roller.x - 1.5, roller.z - 0.3, 0.5, 0.32);
  stand(roller.x + 1.38, roller.z + 0.28, 0.5, 0.32);
  // I rotoli finiti, in fila come tronchi.
  const R = 0.43;
  for (const [i, slot] of (['tint1', 'tint3', 'tint1', 'tint3'] as const).entries()) {
    const x = 6.1 + i * R * 2.02;
    const lay: Vec3 = [Math.PI / 2, 0, 0];
    store.add(cylinder(R, R, 1.8, 24, 0.03), 'cream', { at: [x, R, -6.6], rot: lay, tone: -0.08 });
    for (const [k, tone] of [[0.74, -0.32], [0.46, -0.1], [0.2, -0.6]] as const) {
      store.add(cylinder(R * k, R * k, 0.02, 20, 0), k < 0.3 ? 'copper' : 'cream', { at: [x, R, -5.7], rot: lay, tone });
    }
    store.add(cylinder(R + 0.015, R + 0.015, 0.2, 24, 0), slot, { at: [x, R, -6.06], rot: lay, tone: -0.05 });
  }

  // ---------------------------------------------------------------- chi scrive
  const writers: Writer[] = [];
  /** Una persona e il suo scrittoio: due pezzi separati, perché si toccano separatamente. `furnish` dice da dove esce la luce. */
  const seat = (spot: Spot, look: Look, pose: Pose, furnish: (desk: SetPiece) => Vec3, next: number, legs: readonly Leg[]): Writer => {
    const { at, yaw, size, delay, entrance = 'rise', apart, s = -1, isOn = false } = spot;
    const i = writers.length;
    const rot: Vec3 = [0, yaw, 0];
    const person = kit.piece(`chi-scrive-${i}`, { at, rot, entrance, delay, apart, loose: 1.3, tap: 'Manda un impulso' });
    const desk = kit.piece(`scrittoio-${i}`, { at, rot, entrance, delay: delay + 0.07, apart, loose: 1, tap: 'Accendi la lampada' });
    person.group.scale.setScalar(size);
    desk.group.scale.setScalar(size);
    const { head, arm } = addFigure(person, look, pose, yaw);
    const light = new THREE.Vector3(...furnish(desk)).multiplyScalar(size).applyAxisAngle(Y, yaw).add(probe.set(...at));
    room.values.lamps[i]!.set(light.x, light.y - 0.3, light.z, 0);
    const near = 7.1 / (7.1 - at[2]);
    const writer: Writer = {
      person, head, arm, desk, shade: desk, size, yaw, bow: look.bow, turn: look.turn ?? 0, hand: look.hand,
      look: new Spring({ stiffness: 120, damping: 12 }),
      hail: new Spring({ stiffness: 58, damping: 6.5 }),
      hop: new Spring({ stiffness: 230, damping: 11 }),
      drag: new Spring({ stiffness: 40, damping: 5 }),
      lamp: new Spring({ stiffness: 90, damping: 13 }),
      isOn, wasOn: isOn, spark: 0, awake: 0, relay: -1, energy: 0, isLasting: false,
      phase: rnd(0, 9), pace: rnd(0.8, 1.25), s,
      pull: s < 0 ? new THREE.Vector3() : nearest(...at).along.clone().applyAxisAngle(Y, -yaw).divideScalar(size),
      seen: new THREE.Vector2(at[0] * near, (at[1] + 0.9 * size) * near),
      next, legs,
    };
    writers.push(writer);
    return writer;
  };
  const wheels = (desk: SetPiece, x: number, front: number, back: number): void => {
    for (const side of [-x, x]) {
      for (const z of [front, back]) desk.add(cylinder(0.1, 0.1, 0.08, 16, 0.015), 'steel', { at: [side, 0.1, z], rot: [0, 0, Math.PI / 2], tone: -0.2, outline: 9 });
    }
  };
  const books = (desk: SetPiece, [x, y, z]: Vec3, colors: readonly Paint[]): void =>
    colors.forEach(([slot, tone], i) => {
      desk.add(box(0.26 - i * 0.02, 0.065, 0.2, 0.008), slot, { at: [x, y + 0.033 + i * 0.066, z], rot: [0, i * 0.3 - 0.2, 0], tone });
    });

  /** A pancia in giù su un carrellino, coi piedi per aria: scrive la strada mentre le passa sotto. */
  const prone = seat(
    { at: onRoad(-1.1, -0.04), yaw: 0.8, size: 1, delay: 0.22, entrance: 'left', apart: [-0.5, 0, 0.2], s: road.near.s, isOn: true },
    { skin: ['copper', 0.3], cloth: ['tint1', 0.05], pants: ['tint3', -0.3], hair: ['body', -0.2], style: bun, tool: pencil, hand: -1, bow: 0.16 },
    {
      hip: [0, 0.38, -0.46], chest: [0, 0.6, 0.12], girth: 0.24, legs: [],
      still: [[0.34, 0.26, 0.3], [0.24, 0.7, 0.36]],
      write: [[-0.36, 0.28, 0.36], [-0.16, 0.15, 0.72]],
    },
    (desk) => {
      desk.add(box(0.76, 0.06, 1.44, 0.03), 'copper', { at: [0, 0.17, -0.3], tone: -0.1 });
      desk.add(box(0.66, 0.08, 1.3, 0.035), 'board', { at: [0, 0.23, -0.32], tone: 0.06 });
      wheels(desk, 0.4, 0.2, -0.84);
      return [0, 1.3, -0.96];
    },
    1,
    [{ on: 'carta', from: road.near.s, to: road.mid.s }],
  );
  // Il paralume lo tiene in equilibrio sulle suole: dondola coi piedi, e lei non se ne accorge.
  const balance = prone.desk.moving('lampada', [0, 0.3, -0.92]);
  balance.add(cylinder(0.15, 0.17, 0.05, 20, 0.015), 'copper', { at: [0, 0.69, 0], outline: 6 });
  balance.add(limb([0, 0.7, 0], [0, 0.98, 0], 0.024), 'copper', { outline: 6 });
  addShade(balance, [0, 1.0, 0], 1.05);
  prone.shade = balance;
  for (const side of [-1, 1]) prone.person.add(limb([side * 0.1, 0.38, -0.44], [side * 0.13, 0.3, -0.92], 0.1), 'tint3', { tone: -0.3, outline: 10 });
  const feet = prone.person.moving('piedi', [0, 0.3, -0.92]);
  for (const side of [-1, 1]) {
    feet.add(limb([side * 0.13, 0, 0], [side * 0.11, 0.4, -0.03], 0.078), 'tint3', { tone: -0.3, outline: 10 });
    feet.add(limb([side * 0.11, 0.4, -0.03], [side * 0.11, 0.5, -0.04], 0.062), 'cream', { tone: -0.05 });
    feet.add(box(0.13, 0.1, 0.28, 0.04), 'tint2', { at: [side * 0.11, 0.6, 0.02], rot: [-0.25, 0, 0], tone: -0.12 });
  }

  /** Lo spilungone sullo sgabello alto, in mezzo alla strada. */
  seat(
    { at: onRoad(-6.9, 0.08), yaw: 0.42, size: 0.8, delay: 0.3, apart: [-0.4, 0, 0], s: road.mid.s },
    { skin: ['copper', 0.22], cloth: ['body', 0.12], pants: ['tint1', -0.3], hair: ['tint3', -0.6], style: quiff, tool: quill('tint1', -0.2), hand: 1, bow: 0.34 },
    {
      hip: [0, 0.82, 0], chest: [0, 1.38, 0.16], girth: 0.2,
      legs: [[[0.14, 0.8, 0.34], [0.14, 0.36, 0.3]], [[-0.14, 0.8, 0.34], [-0.14, 0.36, 0.3]]],
      still: [[-0.32, 1.02, 0.3], [-0.2, 1.24, 0.6]],
      write: [[0.34, 1.02, 0.3], [0.12, 1.26, 0.66]],
    },
    (desk) => {
      desk.add(box(1, 0.07, 1.36, 0.03), 'board', { at: [0, 0.15, 0.34], tone: 0.04 });
      wheels(desk, 0.44, 0.86, -0.18);
      desk.add(cylinder(0.2, 0.17, 0.08, 18, 0.02), 'tint3', { at: [0, 0.7, 0], tone: -0.2 });
      desk.add(limb([0, 0.18, 0], [0, 0.68, 0], 0.04), 'copper');
      desk.add(torus(0.17, 0.022, Math.PI * 2, 18), 'copper', { at: [0, 0.34, 0.06], rot: [Math.PI / 2, 0, 0] });
      for (const side of [-1, 1]) desk.add(box(0.07, 0.94, 0.09, 0.015), 'tint3', { at: [side * 0.36, 0.64, 0.74], tone: -0.22, outline: 13 });
      desk.add(box(0.76, 0.24, 0.4, 0.02), 'tint3', { at: [0, 1.0, 0.76], tone: -0.12, outline: 13 });
      desk.add(box(0.86, 0.06, 0.58, 0.02), 'tint3', { at: [0, 1.16, 0.72], rot: [-0.16, 0, 0], tone: 0.02 });
      desk.add(new THREE.SphereGeometry(0.035, 8, 6), 'tint2', { at: [0, 1, 0.98] });
      // La sua lampadina sta sopra la testa, come nei fumetti: quando arriva la corrente gli viene un'idea.
      return addLamp(desk, [0, 0.18, -0.28], [0, 2.18, 0.16], 1.15);
    },
    4,
    [{ on: 'carta', from: road.mid.s, to: road.left.s }],
  );

  /** Il barbone a uno scrittoio di scuola, troppo piccolo per lui. */
  seat(
    { at: [plan.beard, FLOOR, -0.75], yaw: -0.4, size: 0.77, delay: 0.26, entrance: 'right', apart: [0.6, 0, 0.1], isOn: true },
    { skin: ['copper', 0.14], cloth: ['tint1', -0.12], pants: ['body', 0.1], hair: ['chalk', -0.06], style: beard, tool: quill('chalk', 0), hand: 1, bow: 0.2 },
    {
      hip: [0, 0.52, 0], chest: [0, 1.06, 0.1], girth: 0.38,
      legs: [[[0.24, 0.5, 0.36], [0.26, 0.09, 0.4]], [[-0.24, 0.5, 0.36], [-0.26, 0.09, 0.4]]],
      still: [[-0.5, 0.72, 0.34], [-0.2, 0.86, 0.56]],
      write: [[0.5, 0.7, 0.34], [0.14, 0.86, 0.6]],
    },
    (desk) => {
      desk.add(cylinder(0.72, 0.75, 0.05, 40, 0.02), 'board', { at: [0, 0.01, 0.3], tone: 0.05 });
      desk.add(torus(0.73, 0.04, Math.PI * 2, 48), 'copper', { at: [0, 0.035, 0.3], rot: [Math.PI / 2, 0, 0] });
      desk.add(cylinder(0.24, 0.22, 0.09, 20, 0.02), 'tint3', { at: [0, 0.38, 0], tone: -0.2 });
      for (const side of [-1, 1]) {
        desk.add(limb([side * 0.14, 0.36, 0], [side * 0.2, 0.05, 0], 0.035), 'tint3', { tone: -0.3, outline: 13 });
        for (const z of [0.4, 0.78]) desk.add(limb([side * 0.34, 0.72, z], [side * 0.38, 0.05, z], 0.034), 'copper', { tone: -0.1, outline: 14 });
      }
      desk.add(box(0.76, 0.14, 0.42, 0.02), 'tint3', { at: [0, 0.68, 0.6], tone: -0.02, outline: 13 });
      desk.add(box(0.86, 0.07, 0.52, 0.02), 'tint3', { at: [0, 0.77, 0.6], tone: 0.16, outline: 13 });
      desk.add(box(0.4, 0.014, 0.34, 0), 'cream', { at: [0.08, 0.812, 0.62], rot: [0, 0.12, 0], tone: 0.05, outline: 13 });
      desk.add(cylinder(0.05, 0.065, 0.09, 12, 0.01), 'tint1', { at: [0.36, 0.84, 0.7], tone: -0.3 });
      desk.add(tube([[-0.36, 0.7, 0.78], [-0.56, 0.4, 0.9], [-0.58, 0.12, 0.8], [-0.66, 0.05, 0.64]], 0.024, 14, 6), 'copper');
      books(desk, [0.5, 0.04, 0.5], [['tint2', -0.2], ['cream', -0.1], ['tint3', 0]]);
      return addLamp(desk, [-0.33, 0.8, 0.78], [-0.56, 1.02, 0.78]);
    },
    0,
    [{ on: 'pista', id: 2, back: true }, { on: 'pista', id: HEART_TRACK }, { on: 'pista', id: 0 }],
  );

  /** Una bambina seduta sui rotoli dell'archivio, col foglio sulle ginocchia. */
  seat(
    { at: [6.97, FLOOR + 0.86, -6.7], yaw: -0.5, size: 1, delay: 0.42, entrance: 'drop', apart: [0.6, 0, 0] },
    { skin: ['tint3', 0.12], cloth: ['signal', 0.08], pants: ['tint1', 0], hair: ['rubber', 0.1], style: capBack, tool: quill('cream', 0.1), hand: 1, bow: 0.3 },
    {
      hip: [0, 0.08, 0], chest: [0, 0.44, 0.06], girth: 0.21,
      legs: [[[0.17, 0.3, 0.3], [0.17, 0.02, 0.56]], [[-0.17, 0.3, 0.3], [-0.17, 0.02, 0.56]]],
      still: [[-0.36, 0.26, 0.16], [-0.26, 0.42, 0.42]],
      write: [[0.36, 0.26, 0.16], [0.1, 0.46, 0.44]],
    },
    (desk) => {
      desk.add(box(0.7, 0.04, 0.44, 0.015), 'tint3', { at: [0, 0.37, 0.44], rot: [-0.12, 0, 0], tone: 0.1 });
      desk.add(box(0.38, 0.014, 0.3, 0), 'cream', { at: [0.05, 0.4, 0.43], rot: [-0.12, 0.1, 0], tone: 0.1 });
      return addLamp(desk, [-0.5, -0.08, 0.0], [-0.62, 0.8, 0.36]);
    },
    2,
    [{ on: 'pista', id: 3, back: true }],
  );

  /** Sulla prima gobba, a gambe incrociate davanti a un tavolino, col basco. */
  const perch = ({ at }: Sample): Vec3 => [at.x, at.y + 0.03, at.z + 0.02];
  seat(
    { at: perch(road.left), yaw: 0.62, size: 1, delay: 0.55, entrance: 'drop', s: road.left.s },
    { skin: ['copper', 0.26], cloth: ['body', 0], pants: ['body', -0.15], hair: ['tint3', -0.55], style: beret, tool: quill('chalk', 0), hand: 1, bow: 0.24 },
    {
      hip: [0, 0.14, 0], chest: [0, 0.58, 0.08], girth: 0.23,
      legs: [[[0.4, 0.14, 0.24], [-0.02, 0.1, 0.42]], [[-0.4, 0.14, 0.24], [0.02, 0.1, 0.36]]],
      still: [[-0.36, 0.34, 0.26], [-0.2, 0.46, 0.56]],
      write: [[0.36, 0.34, 0.26], [0.1, 0.48, 0.6]],
    },
    (desk) => {
      desk.add(box(0.98, 0.1, 0.8, 0.03), 'tint1', { at: [0, -0.02, 0], tone: -0.25 });
      desk.add(box(0.72, 0.38, 0.42, 0.02), 'tint3', { at: [0, 0.19, 0.68], tone: -0.12, outline: 13 });
      desk.add(box(0.8, 0.05, 0.5, 0.015), 'tint3', { at: [0, 0.4, 0.68], tone: 0.1, outline: 13 });
      return addLamp(desk, [0.32, 0.42, 0.78], [0.62, 0.74, 0.84], 0.9);
    },
    5,
    [{ on: 'carta', from: road.left.s, to: road.right.s }],
  );

  /** Sulla seconda, sdraiato contro un rotolo come in un'amaca, il quaderno sulle ginocchia. */
  const lounger = seat(
    { at: perch(road.right), yaw: -1.25, size: 1, delay: 0.62, entrance: 'drop', s: road.right.s },
    {
      skin: ['tint3', 0.04], cloth: ['tint1', 0.05], pants: ['body', 0.05], hair: ['rubber', 0.12],
      style: curls, tool: quill('chalk', 0), hand: -1, bow: 0.22, turn: 0.55,
    },
    {
      hip: [0, 0.14, 0.1], chest: [0, 0.46, -0.32], girth: 0.23,
      legs: [[[0.12, 0.52, 0.5], [0.12, 0.06, 0.78]], [[-0.1, 0.56, 0.46], [0.16, 0.6, 0.9]]],
      still: [[0.34, 0.34, -0.06], [0.2, 0.62, 0.24]],
      write: [[-0.36, 0.36, -0.04], [-0.08, 0.66, 0.22]],
    },
    (desk) => {
      desk.add(cylinder(0.2, 0.2, 0.86, 20, 0.02), 'cream', { at: [0, 0.18, -0.5], rot: [0, 0, Math.PI / 2], tone: -0.1 });
      for (const side of [-1, 1]) desk.add(cylinder(0.205, 0.205, 0.1, 20, 0), 'tint3', { at: [side * 0.26, 0.18, -0.5], rot: [0, 0, Math.PI / 2] });
      desk.add(box(0.5, 0.03, 0.4, 0.008), 'cream', { at: [0, 0.62, 0.34], rot: [-0.7, 0, 0], tone: 0.05 });
      return addLamp(desk, [0.4, 0, 0.7], [0.3, 0.84, 0.62], 0.9);
    },
    3,
    [{ on: 'carta', from: road.right.s, to: reach }, { on: 'pista', id: 4 }],
  );
  const scarf = tube([[0.05, 0.52, -0.34], [0.1, 0.6, -0.62], [0.16, 0.5, -0.92], [0.2, 0.62, -1.24]], 0.055, 14, 6);
  lounger.person.add(scarf, 'signal', { sway: (_x, _y, z) => clamp((-z - 0.4) * 0.5, 0, 0.5) });

  // Lassù le persone sono piccole: un fondale che non si disegna prende i tocchi caduti tra la testa e la penna.
  for (const { person, yaw } of writers.slice(4)) person.mesh(new THREE.PlaneGeometry(1.3, 1.25).translate(0.05, 0.52, -0.5).rotateY(-yaw), paper).visible = false;

  // ---------------------------------------------------------------- coni di luce sotto i paralumi
  const cones = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.6, 0.85, 20, 1, true).translate(0, -0.425, 0), undefined, writers.length);
  const lampNode = room.lamps.element(instanceIndex) as unknown as Vec4Node;
  const fall = smoothstep(-0.85, 0, positionGeometry.y);
  cones.material = kit.veil(kit.tone('tint2', 0.4), fall.mul(fall).mul(0.46).mul(lampNode.w).mul(mix(0.6, 1, night)) as unknown as FloatNode, {
    additive: true,
    position: positionLocal as unknown as Vec3Node,
  });
  cones.frustumCulled = false;
  const place = new THREE.Matrix4();
  room.values.lamps.forEach((lamp, i) => cones.setMatrixAt(i, place.makeTranslation(lamp.x, lamp.y + 0.28, lamp.z)));
  kit.piece('luce', { entrance: 'none', loose: 0 }).group.add(cones);

  // ---------------------------------------------------------------- la corrente
  const { waves, currents, tracks, lamps } = room.values;
  const fire = (id: number, isBack = false): void => void tracks[id]!.set(isBack ? lengths[id]! : 0, 1, isBack ? -1 : 1, 0);
  let nextCurrent = 0;
  let nextWave = 0;
  /** Un'onda si gonfia in un attimo e poi corre: quanto deve alzare e annodare quando è piena (alzata 0 = libera). */
  const crests = waves.map(() => ({ lift: 0, loop: 0 }));
  const wave = (from: number, lift: number, width: number, loop = 0): void => {
    const i = nextWave++ % WAVES;
    waves[i]!.set(from, 0, width, 0);
    Object.assign(crests[i]!, { lift, loop });
  };
  /** Quanto l'onda solleva chi sta seduto a `s` metri. */
  const rise = (s: number): number => {
    let sum = 0;
    for (const { x, y, z } of waves) {
      const q = Math.max(0, 1 - ((s - x) / z) ** 2);
      sum += y * q * q;
    }
    return sum;
  };

  /** Un impulso con un destinatario: passa da un tratto all'altro e, arrivato, sveglia chi lo aspetta. */
  const letters = Array.from({ length: 6 }, () => ({ legs: [] as readonly Leg[], leg: -1, pulse: currents[0]!, to: 0, energy: 0, isLasting: false }));
  type Letter = (typeof letters)[number];
  const walk = (letter: Letter): void => {
    const leg = letter.legs[letter.leg]!;
    if (leg.on === 'pista') {
      fire(leg.id, leg.back);
      letter.pulse = tracks[leg.id]!;
    } else {
      letter.pulse = currents[nextCurrent++ % CURRENTS]!;
      letter.pulse.set(leg.from, 1, 1, leg.to);
    }
  };
  const post = (legs: readonly Leg[], to: number, energy: number, isLasting: boolean): void => {
    const letter = letters.find(({ leg }) => leg < 0);
    if (!letter) return;
    Object.assign(letter, { legs, leg: 0, to, energy, isLasting });
    walk(letter);
  };
  const send = (from: Writer, energy: number, isLasting: boolean): void => post(from.legs, from.next, energy, isLasting);

  // ---------------------------------------------------------------- vita
  let speed = 0;
  let flow = 0;
  let chat = 1.6;
  let glint = 0.4;
  let burst = -1;
  let isBurstLasting = false;
  /** Secondi dalla festa: -1 = ancora da fare, si rifà solo dopo che qualcuno ha spento. */
  let party = -1;
  let isNight = false;
  const offs = writers.map(() => -1);
  const switchLamp = (writer: Writer, isOn: boolean): void => {
    if (writer.isOn === isOn) return;
    writer.isOn = isOn;
    writer.lamp.kick(isOn ? 5 : -3);
  };
  const wake = (writer: Writer, seconds: number, hop = 1.4): void => {
    writer.awake = Math.max(writer.awake, seconds);
    writer.hop.kick(hop * calm);
  };
  /** Dal cuore della piastra, in tutte le direzioni. */
  const radiate = (isLasting: boolean): void => {
    fire(HEART_TRACK);
    burst = 0.2;
    isBurstLasting = isLasting;
  };
  const startWave = (lift: number): void => {
    if (!reducedMotion) wave(-1.5, lift, 2.6);
  };

  /** La strada del foglio che scappa: cade dal filo, passa davanti al titolo, plana sotto l'oggetto ed esce. */
  const bends: Vec3[] = [[0.75, 7.28, -15.42], [2.4, 6.9, -13], [5.2, 4.4, -8.5], [4.4, 1.5, -4], [3, -0.7, -1.2], [1, -1.75, 0.9], [-1.2, -1.3, 1.9], [-4, 0.4, 2.2]];
  const escape = new THREE.CatmullRomCurve3(bends.map((at) => new THREE.Vector3(...at)));
  /** Parti del volo: a 1 è uscito di scena, poi ne scende uno nuovo sul filo. */
  const LANDED = 1.6;
  let flight = -1;
  const pose = new THREE.Vector3();

  const celebrate = (): void => {
    party = 0;
    if (!reducedMotion) {
      wave(-1.5, 0.6, 3.4, 1);
      wave(REEL + 6, 0.2, 4.2, 1);
      wave(REEL + 46, 0.2, 4.2, 1);
      flight = 0;
    }
    speed += 2.4 * calm;
    for (const writer of writers) {
      wake(writer, 2.6, 2.4);
      writer.hail.kick(9 * calm);
    }
    emit({ type: 'sfx', id: 'wind_gust', gain: 0.5 });
    emit({ type: 'sfx', id: 'medal_ring', gain: 0.4 });
  };

  const arrive = (letter: Letter): void => {
    const writer = writers[letter.to]!;
    writer.spark = 1;
    wake(writer, 1.3);
    if (letter.isLasting) switchLamp(writer, true);
    if (letter.energy > 0) Object.assign(writer, { relay: 0.35, energy: letter.energy - 1, isLasting: letter.isLasting });
    if (letter.isLasting) emit({ type: 'sfx', id: 'crown_tick', gain: 0.3, rate: 1 + letter.to * 0.06 });
  };

  const lamp = { at: [lamps[2]!.x + 0.25, lamps[2]!.y - 0.1, lamps[2]!.z - 0.1] as const, radius: 1.6, slot: 'tint2' as const, tone: 0.2 };
  return {
    air: { slot: 'accent', tone: -0.12, from: 13, to: 32, max: 0.42 },
    shadow: 0.5,
    lamp,
    update({ dt, time, since, onTwos, pointer, presence, gaze }) {
      room.tip.value = reducedMotion || since > 1.3 ? 999 : reach * (1 - (1 - since / 1.3) ** 2);
      room.landed.value = reducedMotion ? 1 : clamp((since - 0.4) / 0.35, 0, 1);
      speed *= Math.exp(-dt * 0.9);
      flow = (flow + (FLOW * calm + speed) * dt) % (PERIOD * PITCH);
      night.value += ((isNight ? 1 : 0) - night.value) * Math.min(1, dt * 4);

      // Impulsi, corrente e onde vanno avanti da soli e si spengono dopo il capolinea.
      for (let i = 0; i < tracks.length; i++) {
        const v = tracks[i]!;
        if (v.y <= 0) continue;
        v.x += v.z * dt * (i === HEART_TRACK ? 2.6 : TRACK_SPEED);
        if (v.z > 0 ? v.x > lengths[i]! : v.x < 0) v.y = Math.max(0, v.y - dt * 2.4);
      }
      for (const v of currents) {
        if (v.y <= 0) continue;
        v.x += dt * PAPER_SPEED;
        if (v.x > v.w) v.y = Math.max(0, v.y - dt * 2.4);
      }
      const swelling = Math.min(1, dt * 14);
      for (let i = 0; i < WAVES; i++) {
        const v = waves[i]!;
        const crest = crests[i]!;
        if (crest.lift === 0) continue;
        v.x += dt * WAVE_SPEED;
        v.y += (crest.lift - v.y) * swelling;
        v.w += (crest.loop - v.w) * swelling;
        if (v.x <= (v.x > REEL / 2 ? farEnd : reach) + v.z) continue;
        v.set(-99, 0, 1, 0);
        crest.lift = 0;
      }
      for (const letter of letters) {
        if (letter.leg < 0) continue;
        const leg = letter.legs[letter.leg]!;
        const isThere = leg.on === 'carta' ? letter.pulse.x >= leg.to : leg.back ? letter.pulse.x <= 0 : letter.pulse.x >= lengths[leg.id]!;
        if (!isThere) continue;
        if (++letter.leg < letter.legs.length) walk(letter);
        else {
          letter.leg = -1;
          arrive(letter);
        }
      }
      if (burst > 0 && (burst -= dt) <= 0) {
        for (const id of SPARE) fire(id);
        post(TO_GIRL, 0, 0, isBurstLasting);
        post(TO_TALL, 1, isBurstLasting ? 2 : 0, isBurstLasting);
        post(TO_BEARD, 2, 0, isBurstLasting);
        post(TO_CHILD, 3, 0, isBurstLasting);
      }

      if (!reducedMotion) {
        if ((chat -= dt) <= 0) {
          chat = rnd(3.4, 5.6);
          send(writers[Math.floor(rnd(0, writers.length - 0.01))]!, 0, false);
        }
        if ((glint -= dt) <= 0) {
          glint = rnd(0.5, 1.1);
          fire(SPARE[Math.floor(rnd(0, SPARE.length - 0.01))]!);
        }
      }

      let isAllOn = true;
      for (let i = 0; i < writers.length; i++) {
        const writer = writers[i]!;
        writer.spark = Math.max(0, writer.spark - dt * 1.3);
        writer.awake = Math.max(0, writer.awake - dt);
        if (writer.relay > 0 && (writer.relay -= dt) <= 0) send(writer, writer.energy, writer.isLasting);
        if (offs[i]! > 0 && (offs[i]! -= dt) <= 0) {
          switchLamp(writer, false);
          writer.hail.kick(3 * calm);
        }
        const near = presence > 0.3 && Math.hypot(pointer.x - writer.seen.x, pointer.y - writer.seen.y) < 0.6;
        writer.look.target = writer.awake > 0 ? 1 : near ? 0.75 : 0;
        // All'arrivo i paralumi si accendono uno alla volta, quando lo scrittoio ha già toccato terra.
        const isLanded = reducedMotion || since > 0.95 + i * 0.13;
        writer.lamp.target = isLanded && (writer.isOn || writer.spark > 0.3) ? 1 : 0;
        lamps[i]!.w = Math.max(0, writer.lamp.step(dt));
        writer.look.step(dt);
        writer.hail.step(dt);
        writer.hop.step(dt);
        writer.drag.target = Math.min(0.85, speed * 0.2);
        writer.drag.step(dt);
        isAllOn &&= writer.isOn;
      }
      if (!isAllOn) party = -1;
      else if (party < 0) celebrate();
      else {
        const before = party;
        party += dt;
        // Di giorno, finita la festa, si torna a risparmiare: resta acceso solo chi lo era.
        if (!isNight && before < 6 && party >= 6) for (let i = 0; i < offs.length; i++) offs[i] = i === 0 || i === 2 ? -1 : 0.2 + i * 0.35;
      }
      lamp.radius = 0.01 + 1.6 * lamps[2]!.w;

      if (flight >= 0) {
        flight += dt / 4.2;
        if (flight > LANDED) flight = -1;
        const t = clamp(flight, 0, 1);
        escape.getPoint(t * t * (3 - 2 * t), kite.group.position);
        const flap = Math.min(1, t * 6);
        kite.group.rotation.set(Math.sin(t * 17) * 0.7 * flap, Math.sin(t * 9) * 0.9 * flap, Math.sin(t * 13) * 0.6 * flap - t * 1.4);
        // Un foglio nuovo scende sul filo quando il primo è lontano.
        if (flight < 0 || flight > 1.2) {
          kite.group.rotation.set(0, 0, 0);
          kite.group.position.set(0.75, 7.28 + (flight < 0 ? 0 : (LANDED - flight) * 8), -15.42);
        }
      }
      if (!onTwos) return;

      room.flow.value = flow;
      barrel.group.rotation.x = -flow / roller.r;
      spool.group.rotation.x = flow / roll.r;
      for (let i = 0; i < pulleys.length; i++) pulleys[i]!.group.rotation.z = -flow / 0.36;
      feet.group.rotation.x = Math.sin(time * 1.7) * 0.09 * calm + prone.hop.value * 0.12;
      balance.group.rotation.copy(feet.group.rotation);
      for (const writer of writers) {
        const { person, head, arm, desk, look, hail, hop, s, pull, size, yaw } = writer;
        const w = clamp(look.value, 0, 1.15);
        const t = (time * writer.pace + writer.phase) * calm;
        const up = Math.max(0, hop.value) + (s < 0 ? 0 : rise(s));
        pose.copy(pull).multiplyScalar(writer.drag.value);
        pose.y += up / size;
        person.group.position.copy(pose);
        desk.group.position.copy(pose);
        writer.shade.setGlow(clamp(writer.lamp.value, 0, 1.2));
        head.group.rotation.set(
          (writer.bow + Math.sin(t * 1.3) * 0.03) * (1 - w) - 0.1 * w,
          (writer.turn + Math.sin(t * 0.7) * 0.1 + gaze.x * 0.18) * (1 - w) - clamp(yaw, -1, 1) * 0.85 * w,
          Math.sin(t * 0.9) * 0.03 + w * 0.08 * writer.hand,
        );
        // La mano corre lungo la riga, torna a capo, e si alza quando saluta.
        const line = (t * 0.45) % 1;
        const busy = 1 - w;
        const raise = Math.max(0, hail.value);
        arm.group.rotation.set(
          Math.sin(t * 13) * 0.035 * busy - raise * 1.25,
          writer.hand * ((0.14 - line * 0.28) * busy + raise * 0.7),
          Math.sin(t * 17) * 0.03 * busy + writer.hand * raise * 0.25,
        );
      }
    },
    // Il set resta montato e ci si torna: si riparte di giorno, coi paralumi da accendere e senza onde a metà strada.
    onEnter() {
      for (const writer of writers) {
        writer.lamp.snap(0);
        writer.spark = writer.awake = 0;
        writer.relay = -1;
      }
      for (let i = 0; i < WAVES; i++) {
        waves[i]!.set(-99, 0, 1, 0);
        crests[i]!.lift = 0;
      }
      for (const pulse of [...currents, ...tracks]) pulse.y = 0;
      for (const letter of letters) letter.leg = -1;
      speed = 0;
      burst = -1;
      if (flight >= 0) flight = LANDED;
    },
    onLeave() {
      if (!isNight) return;
      isNight = false;
      night.value = 0;
      offs.fill(-1);
      for (const writer of writers) writer.isOn = writer.wasOn;
    },
    onEvent(event) {
      if (event.type === 'rim' && isNight !== event.power > 1) {
        isNight = event.power > 1;
        if (isNight) {
          for (const writer of writers) writer.wasOn = writer.isOn;
          offs.fill(-1);
        } else writers.forEach((writer, i) => (offs[i] = writer.wasOn ? -1 : 0.1 + i * 0.12));
        radiate(isNight);
      } else if (event.type === 'tap') {
        // La carta dell'oggetto cambia forma: quella della stanza le risponde facendo un cappio.
        if (!reducedMotion) wave(road.near.s, 0.3, 3.2, 1);
        speed += 1.6 * calm;
      }
    },
    onImpact(_origin, strength) {
      if (burst <= 0) radiate(isNight);
      startWave(0.3 + strength * 0.7);
      for (const writer of writers) wake(writer, 0.9 + strength, strength * 2);
    },
    onTap(name, point) {
      const [kind, index] = [name.slice(0, name.lastIndexOf('-')), Number(name.slice(name.lastIndexOf('-') + 1))];
      const writer = writers[index];
      if (kind === 'chi-scrive' && writer) {
        wake(writer, 1.5, 2);
        writer.hail.kick(8 * calm);
        send(writer, 2, true);
        emit({ type: 'sfx', id: 'wire_spark', gain: 0.3, rate: 1.15 });
      } else if (kind === 'scrittoio' && writer) {
        switchLamp(writer, !writer.isOn);
        writer.hail.kick(3.5 * calm);
        writer.awake = 0.7;
        emit({ type: 'sfx', id: 'mic_switch', gain: 0.5, rate: writer.isOn ? 1.1 : 0.9 });
      } else if (name === 'rullo' || name === 'rotolo') {
        speed = Math.min(9, speed + (reducedMotion ? 0.5 : 4.5));
        wave(name === 'rullo' ? road.mid.s : road.right.s, 0.25 * calm, 2.2);
        // Chi sta sulla carta se la sente scappare da sotto: alza la testa e si fa trascinare per un pezzo.
        for (const writer of writers) if (writer.s >= 0) wake(writer, 1.1, 1.8);
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.6, rate: 1.1 });
      } else if (name === 'nastro') {
        wave(nearest(point.x, point.y, point.z).s - 1.2, 0.6 * calm, 1.8);
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.45, rate: 1.35 });
      }
    },
  };
}

/** Fonde le piste in una geometria sola. */
function join(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const position: number[] = [];
  const info: number[] = [];
  const index: number[] = [];
  for (const geometry of geometries) {
    const base = position.length / 3;
    position.push(...geometry.getAttribute('position').array);
    info.push(...geometry.getAttribute('aTrack').array);
    for (const i of geometry.getIndex()!.array) index.push(base + i);
    geometry.dispose();
  }
  return flat(position, info, index);
}
