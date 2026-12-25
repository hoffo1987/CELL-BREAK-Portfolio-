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
import { clamp, random, type SetKit, type SetPiece, type SetPlacement, Spring } from './kit';
import type { HubSet, SetContext } from './types';

/**
 * IL CIRCUITO, "La stanza dei fili di carta": un solo nastro largo come una strada entra bianco dal basso, passa sotto le
 * penne di chi scrive, sale dal rullo, scavalca il titolo come una montagna russa e si avvolge nel rotolo dell'archivio.
 * Da una parte è carta scritta, dall'altra rame. Di notte ci corre dentro la corrente.
 */

type Vec3 = readonly [number, number, number];
type Paint = readonly [slot: SlotName, tone: number];

const FLOOR = -2.2;
/** Distanza tra due righe di scrittura, e dopo quante righe il disegno si ripete. */
const PITCH = 0.2;
const PERIOD = 512;
const WAVES = 4;
const CURRENTS = 4;
/** Il nastro dei cappi sta più avanti sulla stessa misura: un solo materiale per tutta la carta. */
const FAR_RIBBON = 200;

// ------------------------------------------------------------------ carta

/** Come corrono le righe: di traverso (una pagina che scorre), lungo il nastro, o di traverso viste dall'altra parte. */
const ACROSS = 0;
const ALONG = 1;
const MIRRORED = 2;

interface Knot {
  at: Vec3;
  /** Da che parte guarda la faccia scritta. */
  face: Vec3;
  /** Quanto respira: 0 = posata a terra o tesa su un rullo. */
  free?: number;
  wide?: number;
  /** Righe da qui in poi. */
  lines?: number;
}

interface Sample {
  at: THREE.Vector3;
  normal: THREE.Vector3;
  side: THREE.Vector3;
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
  const far = (): THREE.Vector4 => new THREE.Vector4(-99, 0, 1, 0);
  const values = { waves: fill(WAVES, far), currents: fill(CURRENTS, far), lamps: fill(lamps, () => new THREE.Vector4()), tracks: fill(tracks, far) };
  return {
    values,
    /** Quanta carta è passata. */
    flow: uniform(0),
    /** Fin dove il nastro è srotolato. */
    tip: uniform(0),
    /** 0 = giorno, 1 = notte. */
    night: uniform(0),
    /** Onde in viaggio sulla carta: dove, quanto alzano, quanto sono larghe, quanti giri fanno fare al nastro. */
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

function paperMaterial(kit: SetKit, room: Room, from: { sparse: number; full: number }): THREE.MeshBasicNodeMaterial {
  const rib = attribute<'vec4'>('aRib', 'vec4');
  const lane = attribute<'vec2'>('aLane', 'vec2');
  const side = attribute<'vec3'>('aSide', 'vec3');
  const s = rib.x;
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  material.name = 'set-carta';

  material.positionNode = Fn(() => {
    const swell = s.mul(0.62).sub(kit.time.mul(0.8)).toVar();
    const lift = sin(swell).mul(0.16).add(sin(s.mul(0.27).add(kit.time.mul(0.45))).mul(0.22)).mul(rib.w).toVar();
    const slope = swell.cos().mul(0.1).mul(rib.w).toVar();
    const turn = float(0).toVar();
    for (let i = 0; i < WAVES; i++) {
      const wave = room.waves.element(i) as unknown as Vec4Node;
      const x = s.sub(wave.x).div(wave.z).toVar();
      const q = max(float(1).sub(x.mul(x)), 0).toVar();
      lift.addAssign(wave.y.mul(q).mul(q));
      slope.addAssign(wave.y.mul(q).mul(x).mul(-4).div(wave.z));
      turn.addAssign(float(1).sub(smoothstep(-1, 1, x)).mul(wave.w).mul(Math.PI * 2));
    }
    const n = normalLocal.toVar();
    const half = rib.z.mul(0.5);
    const across = side.div(half).toVar();
    const along = n.cross(across).toVar();
    const c = turn.cos().toVar();
    const d = turn.sin().toVar();
    const edge = across.mul(c).add(n.mul(d)).toVar();
    const face = n.mul(c).sub(across.mul(d)).toVar();
    // La carta non è mai piatta: s'imbarca un poco ai bordi, e la luce ci scorre sopra.
    const cup = rib.y.mul(rib.y).mul(0.06).mul(rib.w.add(0.2));
    normalLocal.assign(face.sub(along.mul(slope)).sub(edge.mul(rib.y).mul(0.2)).normalize());
    return positionGeometry
      .sub(side.mul(rib.y))
      .add(edge.mul(half).mul(rib.y))
      .add(n.mul(lift.add(d.abs().mul(half))))
      .add(face.mul(cup));
  })() as unknown as Vec3Node;

  const y = rib.y.mul(0.5).add(0.5).mul(rib.z);
  const run = s.sub(room.flow).add(PERIOD * PITCH);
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
    const stream = step(hash(floor(col.div(PITCH * 8)).add(k.mul(11)).add(900)), 0.82).mul(step(0.1, y)).mul(step(y, rib.z.sub(0.1)));
    // La carta arriva bianca: metà delle righe le scrive la prima persona, il resto la seconda.
    const dice = hash(k.add(611)).toVar();
    const begins = mix(float(from.full), float(from.sparse), step(dice, 0.55)).add(dice.mul(0.5));
    const isWritten = step(begins, s);
    const ink = float(1).sub(gap).mul(thick).mul(float(1).sub(isBlank)).mul(mix(page.mul(isWritten), stream, isAlong));
    // Da lontano le righe si fondono in un grigio, senza sfarfallare.
    return mix(ink, float(0.2), smoothstep(0.3, 0.75, fwidth(row)));
  })() as unknown as FloatNode;

  let current = float(0) as unknown as FloatNode;
  for (let i = 0; i < CURRENTS; i++) current = max(current, comet(room.currents.element(i) as unknown as Vec4Node, s as unknown as FloatNode, 1.1)) as unknown as FloatNode;
  const { night } = room;
  const edge = float(1).sub(rib.y.abs()).mul(rib.z).mul(0.5);
  const trim = float(1).sub(smoothstep(0.055, 0.07, edge));
  const margin = float(1).sub(smoothstep(0.012, 0.022, col.sub(rib.z.mul(0.13)).abs())).mul(float(1).sub(isAlong));
  const sheet = mix(kit.tone('cream', 0.05), kit.tone('tint3', 0.1), margin.mul(0.7));
  const dusk = mix(sheet, kit.tone('tint1', -0.5), night.mul(0.8));
  const ink = mix(kit.tone('tint1', -0.42), kit.tone('tint2', 0.15), night);
  const pool = lampPools(kit, room, 1.75).toVar();
  const page = mix(mix(dusk, mix(sheet, kit.tone('tint2', 0.5), 0.62), pool.mul(mix(0.6, 0.92, night))), ink, written.mul(0.86));
  const front = mix(page, kit.tone('copper'), trim);
  const back = mix(mix(kit.tone('accent', -0.04), kit.tone('copper', 0.25), trim), kit.tone('tint3', -0.55), night.mul(0.6));
  const flooded = mix(mix(back, front, step(0, faceDirection)), kit.tone('tint2', 0.35), current.clamp(0, 1).mul(0.92));
  const color = flooded.toVar() as unknown as Vec3Node;
  material.colorNode = kit.materials.painted(
    color,
    mix(color.mul(0.74), kit.tone('accent', 0, 'mid'), float(0.2).mul(float(1).sub(night))) as unknown as Vec3Node,
    mix(color.mul(0.42), kit.tone('accent', 0, 'shade'), float(0.45).mul(float(1).sub(night))) as unknown as Vec3Node,
    max(current, max(written.mul(night).mul(0.8), pool.mul(night).mul(0.35))) as unknown as FloatNode,
    0.7,
  );
  material.maskNode = s.sub(step(FAR_RIBBON / 2, s).mul(FAR_RIBBON)).lessThan(room.tip) as unknown as typeof material.maskNode;
  material.mrtNode = kit.flat('set', lane.y as unknown as number);
  return kit.owns(material);
}

// ------------------------------------------------------------------ piste del pavimento

/** Una pista: linee parallele che piegano a 45 gradi, come su una piastra stampata. Punti in pianta (x, z). */
function track(id: number, points: readonly (readonly [number, number])[], width: number, lanes = 1, gap = 0.17): { geometry: THREE.BufferGeometry; length: number } {
  const at = points.map(([x, z]) => new THREE.Vector2(x, z));
  const position: number[] = [];
  const info: number[] = [];
  const index: number[] = [];
  let total = 0;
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
        info.push(id, along);
      }
      const n = position.length / 3;
      if (i > 0) index.push(n - 4, n - 2, n - 3, n - 3, n - 2, n - 1);
    });
    total = Math.max(total, along);
  }
  return { geometry: flat(position, info, index), length: total };
}

/** Anello a filo del pavimento; `start` è a che punto dell'impulso si accende. */
function washer(id: number, x: number, z: number, inner: number, outer: number, start: number, segments = 48): THREE.BufferGeometry {
  const position: number[] = [];
  const info: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    for (const r of [inner, outer]) {
      position.push(x + Math.cos(a) * r, 0, z + Math.sin(a) * r);
      info.push(id, start + r - inner);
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
  geometry.setAttribute('aTrack', new THREE.Float32BufferAttribute(info, 2));
  geometry.setIndex(index);
  return geometry;
}

// ------------------------------------------------------------------ persone

const Y = new THREE.Vector3(0, 1, 0);

/** Un osso: capsula tra due punti. */
function limb(from: Vec3, to: Vec3, radius: number): THREE.BufferGeometry {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const reach = a.distanceTo(b);
  const middle = a.clone().add(b).multiplyScalar(0.5);
  return new THREE.CapsuleGeometry(radius, reach, 3, 10)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, b.sub(a).normalize()))
    .translate(middle.x, middle.y, middle.z);
}

/** Penna d'oca: una foglia sottile, con la punta nell'origine e la piuma verso l'alto. */
function quill(long: number): THREE.BufferGeometry {
  const points: [number, number][] = [
    [0, 0],
    [0.012, long * 0.28],
    [0.06, long * 0.42],
    [0.075, long * 0.68],
    [0.03, long],
    [-0.03, long * 0.86],
    [-0.055, long * 0.6],
    [-0.012, long * 0.3],
  ];
  return extrude(points, 0.02, 0);
}

type Hair = (head: SetPiece, paint: Paint) => void;

interface Look {
  at: Vec3;
  yaw: number;
  size?: number;
  delay: number;
  skin: Paint;
  cloth: Paint;
  pants: Paint;
  hair: Paint;
  style: Hair;
  /** Altezza della seduta, inclinazione in avanti, larghezza e altezza del busto, collo. */
  seat: number;
  lean: number;
  girth: number;
  tall: number;
  neck?: number;
  /** Con che mano scrive: 1 = sinistra, che per chi guarda è a destra. */
  hand: 1 | -1;
  /** Quanto tiene bassa la testa mentre scrive. */
  bow: number;
  plume: Paint;
}

function addFace(head: SetPiece, [slot, tone]: Paint, center: number): void {
  const at = (x: number, y: number, z: number): Vec3 => [x, center + y, z];
  head.add(new THREE.SphereGeometry(0.2, 18, 14), slot, { at: at(0, 0, 0), scale: [0.94, 1.06, 0.96], tone, outline: 5 });
  head.add(new THREE.SphereGeometry(0.036, 8, 6), slot, { at: at(0, -0.02, 0.195), tone: tone + 0.06, outline: 5 });
  for (const side of [-1, 1]) {
    head.add(new THREE.SphereGeometry(0.045, 8, 6), slot, { at: at(side * 0.185, 0, -0.01), scale: [0.6, 1, 0.8], tone: tone - 0.05, outline: 5 });
    head.add(new THREE.SphereGeometry(0.027, 8, 6), 'rubber', { at: at(side * 0.076, 0.015, 0.182), scale: [1, 1.7, 0.5] });
    head.add(new THREE.SphereGeometry(0.032, 8, 6), 'signal', { at: at(side * 0.12, -0.05, 0.15), scale: [1.2, 0.7, 0.4], tone: 0.3, outline: 5 });
  }
  head.add(new THREE.TorusGeometry(0.036, 0.011, 6, 10, Math.PI), 'rubber', { at: at(0, -0.065, 0.186), rot: [0.2, 0, Math.PI] });
}

const cap = (cut: number): THREE.BufferGeometry => new THREE.SphereGeometry(0.222, 18, 12, 0, Math.PI * 2, 0, Math.PI * cut);

/** Crocchia con una matita infilata dentro. */
const bun: Hair = (head, [slot, tone]) => {
  head.add(cap(0.56), slot, { at: [0, 0.23, -0.03], rot: [-0.25, 0, 0], tone, outline: 7 });
  head.add(new THREE.SphereGeometry(0.13, 14, 10), slot, { at: [0, 0.47, -0.09], tone, outline: 7 });
  head.add(limb([-0.2, 0.5, -0.1], [0.24, 0.44, -0.08], 0.014), 'tint2', { tone: 0.1 });
};
/** Pelato, col barbone. */
const beard: Hair = (head, [slot, tone]) => {
  head.add(new THREE.SphereGeometry(0.2, 16, 12), slot, { at: [0, 0.07, 0.07], scale: [1, 1.05, 0.86], tone, outline: 7 });
  head.add(new THREE.SphereGeometry(0.13, 12, 8), slot, { at: [0, -0.09, 0.1], scale: [1, 1.2, 0.8], tone, outline: 7 });
  for (const side of [-1, 1]) {
    head.add(new THREE.SphereGeometry(0.09, 10, 8), slot, { at: [side * 0.18, 0.2, -0.05], scale: [0.6, 1.3, 1.2], tone, outline: 7 });
    head.add(box(0.1, 0.026, 0.03, 0.01), slot, { at: [side * 0.08, 0.285, 0.185], rot: [0, 0, side * -0.18], tone, outline: 7 });
  }
  head.add(limb([0.21, 0.24, -0.16], [0.215, 0.28, 0.2], 0.014), 'tint2', { tone: 0.1 });
};
/** Ciuffo dritto e occhiali tondi. */
const quiff: Hair = (head, [slot, tone]) => {
  head.add(cap(0.46), slot, { at: [0, 0.24, -0.03], rot: [-0.3, 0, 0], tone, outline: 7 });
  for (let i = 0; i < 4; i++) head.add(new THREE.ConeGeometry(0.075, 0.26, 8), slot, { at: [(i - 1.5) * 0.075, 0.44 - Math.abs(i - 1.5) * 0.02, 0.04], rot: [0.35, 0, (1.5 - i) * 0.2], tone, outline: 7 });
  for (const side of [-1, 1]) head.add(torus(0.062, 0.013, Math.PI * 2, 16), 'copper', { at: [side * 0.078, 0.215, 0.2], tone: 0.2, outline: 8 });
};
/** Berretto con la visiera girata e codini. */
const capBack: Hair = (head, [slot, tone]) => {
  head.add(cap(0.5), 'tint2', { at: [0, 0.235, -0.01], tone: -0.12, outline: 8 });
  head.add(box(0.26, 0.03, 0.2, 0.012), 'tint2', { at: [0, 0.25, -0.27], rot: [-0.2, 0, 0], tone: -0.28, outline: 8 });
  for (const side of [-1, 1]) {
    head.add(new THREE.SphereGeometry(0.085, 10, 8), slot, { at: [side * 0.23, 0.12, -0.06], tone, outline: 7 });
    head.add(new THREE.SphereGeometry(0.065, 10, 8), slot, { at: [side * 0.27, 0.02, -0.07], tone, outline: 7 });
  }
};
/** Basco di traverso e caschetto. */
const beret: Hair = (head, [slot, tone]) => {
  head.add(cap(0.62), slot, { at: [0, 0.2, -0.035], rot: [-0.2, 0, 0], tone, outline: 7 });
  head.add(new THREE.SphereGeometry(0.25, 18, 10), 'tint1', { at: [0.04, 0.39, -0.03], scale: [1, 0.36, 1], rot: [0, 0, -0.22], tone: -0.1 });
  head.add(limb([0.05, 0.46, -0.03], [0.06, 0.52, -0.03], 0.016), 'tint1', { tone: -0.1 });
};
/** Nuvola di ricci. */
const curls: Hair = (head, [slot, tone]) => {
  const puffs: SetPlacement[] = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    puffs.push({ at: [Math.cos(a) * 0.17, 0.34 + (i % 2) * 0.06, Math.sin(a) * 0.15 - 0.05], tone, outline: 7 });
  }
  puffs.push({ at: [0, 0.46, -0.04], tone, outline: 7 }, { at: [0.2, 0.2, -0.08], tone, outline: 7 }, { at: [-0.2, 0.2, -0.08], tone, outline: 7 });
  head.scatter(new THREE.SphereGeometry(0.115, 10, 8), slot, puffs);
};

interface Writer {
  name: string;
  person: SetPiece;
  head: SetPiece;
  arm: SetPiece;
  desk: SetPiece;
  bow: number;
  hand: number;
  /** 0 = scrive, 1 = ha alzato la testa. */
  look: Spring;
  /** Il braccio che si alza: un cenno. */
  hail: Spring;
  lamp: Spring;
  /** Lampo quando arriva la corrente: poi si calma da solo. */
  spark: number;
  isOn: boolean;
  phase: number;
  pace: number;
  /** Metri di nastro a cui sta seduto; -1 se sta a terra. */
  s: number;
  /** Dove lo si vede sul piano dell'oggetto: per accorgersi del puntatore. */
  seen: THREE.Vector2;
}

/** Lo scrittoio col suo paralume: sta nello spazio della persona, che guarda verso +z. */
function addDesk(desk: SetPiece, top: number, hand: number, wood: Paint, books: readonly Paint[]): Vec3 {
  const [slot, tone] = wood;
  desk.add(box(0.98, 0.06, 0.58, 0.02), slot, { at: [0, top, 0.64], rot: [-0.13, 0, 0], tone });
  for (const side of [-1, 1]) desk.add(box(0.06, top - 0.02, 0.4, 0.015), slot, { at: [side * 0.4, (top - 0.02) / 2, 0.66], tone: tone - 0.12 });
  desk.add(box(0.76, 0.14, 0.05, 0.01), slot, { at: [0, top - 0.1, 0.84], tone: tone - 0.05 });
  desk.add(box(0.36, 0.014, 0.32, 0), 'cream', { at: [hand * 0.06, top + 0.04, 0.6], rot: [-0.13, hand * 0.12, 0], tone: 0.1 });
  let y = top + 0.09;
  books.forEach(([color, shade], i) => {
    desk.add(box(0.24 - i * 0.02, 0.055, 0.19, 0.008), color, { at: [hand * 0.34, y, 0.78], rot: [0, i * 0.3 - 0.2, 0], tone: shade });
    y += 0.055;
  });
  desk.add(cylinder(0.09, 0.1, 0.035, 16, 0.01), 'copper', { at: [-hand * 0.36, top + 0.09, 0.8] });
  desk.add(tube([[-hand * 0.36, top + 0.1, 0.8], [-hand * 0.4, top + 0.42, 0.82], [-hand * 0.33, top + 0.68, 0.74], [-hand * 0.2, top + 0.74, 0.64]], 0.02, 14, 6), 'copper');
  return addShade(desk, [-hand * 0.17, top + 0.6, 0.62]);
}

/** Il paralume: restituisce il punto da cui esce la luce. */
function addShade(piece: SetPiece, at: Vec3, size = 1): Vec3 {
  piece.add(cylinder(0.07 * size, 0.2 * size, 0.18 * size, 18, 0), 'tint2', { at: [at[0], at[1] + 0.06 * size, at[2]], glow: 1 });
  piece.add(cylinder(0.05 * size, 0.07 * size, 0.05 * size, 12, 0), 'copper', { at: [at[0], at[1] + 0.17 * size, at[2]] });
  return [at[0], at[1] - 0.04 * size, at[2]];
}

function seated(kit: SetKit, name: string, look: Look): { person: SetPiece; head: SetPiece; arm: SetPiece } {
  const { seat, lean, girth, tall, hand, neck = 0, skin, cloth, pants } = look;
  const person = kit.piece(name, { at: look.at, rot: [0, look.yaw, 0], entrance: 'rise', delay: look.delay, loose: 1.3, tap: 'Manda un impulso' });
  person.group.scale.setScalar(look.size ?? 1);
  const hip = seat + 0.08;
  const up = (d: number): Vec3 => [0, hip + Math.cos(lean) * d, Math.sin(lean) * d];
  person.add(cylinder(0.2, 0.17, 0.07, 18, 0.02), 'tint3', { at: [0, seat - 0.03, 0], tone: -0.25 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    person.add(limb([Math.cos(a) * 0.08, seat - 0.06, Math.sin(a) * 0.08], [Math.cos(a) * 0.2, 0.02, Math.sin(a) * 0.2], 0.022), 'tint3', { tone: -0.35, outline: 9 });
  }
  for (const side of [-1, 1]) {
    const knee: Vec3 = [side * 0.13, hip - 0.02, 0.34];
    person.add(limb([side * 0.1, hip - 0.02, 0.02], knee, 0.085), pants[0], { tone: pants[1], outline: 10 });
    person.add(limb(knee, [side * 0.13, Math.max(0.1, seat - 0.42), 0.36], 0.065), pants[0], { tone: pants[1], outline: 10 });
    person.add(box(0.12, 0.08, 0.22, 0.03), 'rubber', { at: [side * 0.13, Math.max(0.05, seat - 0.47), 0.41] });
  }
  const torso = softLathe([[0, -0.06], [girth * 0.92, -0.05], [girth, tall * 0.35], [girth * 0.86, tall * 0.78], [girth * 0.42, tall], [0, tall + 0.01]], 18);
  person.add(torso, cloth[0], { at: [0, hip, 0], rot: [lean, 0, 0], scale: [1, 1, 0.74], tone: cloth[1], outline: 11 });
  const collar = up(tall + 0.01);
  person.add(limb(up(tall - 0.06), up(tall + 0.08 + neck), 0.07), skin[0], { tone: skin[1] - 0.12 });
  person.add(torus(0.1, 0.035, Math.PI * 2, 16), cloth[0], { at: collar, rot: [Math.PI / 2 + lean, 0, 0], tone: cloth[1] + 0.12 });

  const shoulder = (side: number): Vec3 => {
    const [, y, z] = up(tall * 0.8);
    return [side * girth * 0.88, y, z];
  };
  const top = hip + 0.24;
  const rest: Vec3 = [-hand * 0.2, top + 0.1, 0.5];
  const still = shoulder(-hand);
  const elbow: Vec3 = [-hand * (girth + 0.12), (still[1] + rest[1]) / 2 - 0.04, 0.2];
  person.add(limb(still, elbow, 0.07), cloth[0], { tone: cloth[1], outline: 11 });
  person.add(limb(elbow, rest, 0.06), cloth[0], { tone: cloth[1], outline: 11 });
  person.add(new THREE.SphereGeometry(0.06, 10, 8), skin[0], { at: rest, tone: skin[1] });

  const from = shoulder(hand);
  const arm = person.moving('braccio', from);
  const wrist: Vec3 = [hand * 0.12 - from[0], top + 0.12 - from[1], 0.58 - from[2]];
  const bend: Vec3 = [hand * 0.12, wrist[1] * 0.5 - 0.08, wrist[2] * 0.42];
  arm.add(limb([0, 0, 0], bend, 0.072), cloth[0], { tone: cloth[1] + 0.05, outline: 12 });
  arm.add(limb(bend, wrist, 0.06), cloth[0], { tone: cloth[1] + 0.05, outline: 12 });
  arm.add(new THREE.SphereGeometry(0.065, 10, 8), skin[0], { at: wrist, tone: skin[1] });
  arm.add(quill(0.62), look.plume[0], { at: [wrist[0], wrist[1] - 0.09, wrist[2] + 0.05], rot: [-0.5, hand * 0.5, -hand * 0.35], tone: look.plume[1] });

  const head = person.moving('testa', up(tall + 0.07 + neck));
  addFace(head, skin, 0.2);
  look.style(head, look.hair);
  return { person, head, arm };
}

// ------------------------------------------------------------------ set

export function create({ kit, emit, materials, reducedMotion }: SetContext): HubSet {
  const rnd = random(5);
  const low = FLOOR + 0.03;
  const UP: Vec3 = [0, 1, 0];

  // ---------------------------------------------------------------- il percorso del nastro
  const roller = { x: -4.62, y: FLOOR + 0.5, z: -9.05, r: 0.44 };
  const roll = { x: 4.5, y: FLOOR + 1.02, z: -7.1, r: 0.92 };
  const round = (a: number): Knot => ({
    at: [roll.x, roll.y + Math.cos(a) * roll.r, roll.z + Math.sin(a) * roll.r],
    face: [0, Math.cos(a), Math.sin(a)],
  });
  const main = layRibbon(
    [
      { at: [-1.35, low, 2.8], face: UP },
      { at: [-1.9, low, 0.6], face: UP },
      { at: [-2.35, low, -1.3], face: UP },
      { at: [-3.05, low, -4], face: UP },
      { at: [-4, low, -6.8], face: UP },
      { at: [-4.55, low, -8.9], face: UP },
      { at: [-4.7, low + 0.16, -9.45], face: [0.05, 0.7, 0.6] },
      { at: [-4.8, low + 0.8, -9.8], face: [0.05, 0.2, 1], free: 0.15, wide: 1.1 },
      { at: [-5, 0.7, -10.7], face: [0.1, 0.3, 1], free: 0.8, wide: 1.25 },
      { at: [-5.3, 3.4, -12.2], face: [0.1, 0.35, 1], free: 1, wide: 1.4, lines: ALONG },
      { at: [-4.7, 5.6, -13.5], face: [-0.2, 0.65, 0.8], free: 0.7, wide: 1.4 },
      { at: [-2.9, 6.45, -14], face: [0, 0.74, 0.68], wide: 1.35 },
      { at: [0.4, 5, -14.6], face: [0, 0.74, 0.68], free: 0.6, wide: 1.35 },
      { at: [4.2, 6.55, -14], face: [0, 0.74, 0.68], wide: 1.35 },
      { at: [7, 5.4, -13.4], face: [0.4, 0.6, 0.75], free: 0.7, wide: 1.4 },
      { at: [6.8, 2.8, -11.6], face: [0, 0.4, 1], free: 1, wide: 1.25, lines: MIRRORED },
      { at: [5.5, 0.9, -9.4], face: [0, 0.6, 0.8], free: 0.7, wide: 1.05 },
      { at: [roll.x, roll.y + roll.r, roll.z - 0.15], face: [0, 1, 0.1] },
      round(Math.PI * 0.25),
      round(Math.PI * 0.5),
      round(Math.PI * 0.75),
      round(Math.PI),
    ],
    1.75,
    14,
  );
  const reach = main[main.length - 1]!.s;
  /** A quanti metri di nastro si passa più vicino a un punto. */
  const along = (x: number, y: number, z: number): number =>
    main.reduce((best, sample) => (sample.at.distanceToSquared(probe.set(x, y, z)) < best.at.distanceToSquared(probe) ? sample : best)).s;
  const probe = new THREE.Vector3();

  // Il secondo nastro sta in ombra dietro a tutto e fa i cappi, come un esercizio di calligrafia.
  const loops: Knot[] = [{ at: [-22, 2.4, -19], face: [0.1, 1, 0.3], free: 1 }];
  for (const [x, y, r] of [[-10.5, 1.2, 2.7], [0.6, 1.5, 3.2], [11.4, 1.3, 2.9]] as const) {
    for (let i = 0; i <= 8; i++) {
      const a = -Math.PI * 0.72 + (i / 8) * Math.PI * 2.44;
      const lean = 0.75;
      loops.push({
        at: [x + Math.cos(a) * r * Math.cos(lean) + (i - 4) * 0.34, y + Math.sin(a) * r, -18.6 - Math.cos(a) * r * Math.sin(lean) * 0.7 - (i - 4) * 0.22],
        face: [-Math.cos(a) * Math.cos(lean), -Math.sin(a), Math.cos(a) * Math.sin(lean) * 0.7],
        free: 0.8,
      });
    }
  }
  loops.push({ at: [23, 3, -20], face: [0, 1, 0.3], free: 1 });
  const far = layRibbon(loops, 1.9, 9, FAR_RIBBON);

  const seats = { prone: along(-2.3, low, -1.1), tall: along(-3.8, low, -6.1), left: along(-2.9, 6.45, -14), right: along(4.2, 6.55, -14) };

  // ---------------------------------------------------------------- piste
  const HEART = [0, -0.35] as const;
  const HEART_RADIUS = 1.08;
  const tracks = [
    track(0, [[-0.78, -0.95], [-1.05, -1.22], [-1.6, -1.22]], 0.09, 3),
    track(1, [[-0.5, -1.25], [-0.5, -3], [-2.1, -4.6], [-2.1, -5.4], [-2.95, -6.25]], 0.09, 3),
    track(2, [[0.95, -0.75], [1.35, -0.75], [2.65, -2.05], [2.65, -2.9]], 0.09, 3),
    track(3, [[3.3, -4.2], [4.1, -5], [5.6, -5], [6.7, -6.1]], 0.09, 3),
    track(4, [[0.75, 0.35], [1.2, 0.8], [2.4, 0.8]], 0.08),
    track(5, [[-0.95, 0.1], [-1.25, 0.4], [-1.25, 1.2]], 0.08),
    track(6, [[1, -0.05], [1.9, -0.05]], 0.08),
    track(7, [[0.45, -1.3], [0.45, -4.4], [1.6, -5.55]], 0.09, 2),
  ];
  const room = roomUniforms(6, tracks.length + 1);
  const HEART_TRACK = tracks.length;

  // ---------------------------------------------------------------- parete e pavimento
  const { night } = room;
  kit.sky({
    stops: [
      { at: -1, slot: 'accent', tone: -0.42 },
      { at: -0.12, slot: 'accent', tone: -0.24 },
      { at: 0.3, slot: 'accent', tone: -0.06 },
      { at: 0.72, slot: 'accent', tone: 0.06 },
    ],
    rough: 0.1,
    soft: 0.05,
    over: (at, color) => {
      // Una bobina di filo di rame grande come la parete: i giri sono solchi, il riflesso ci gira sopra piano.
      const from = at.sub(vec2(0.12, 0.2));
      const r = length(from).toVar();
      const wound = smoothstep(0.42, 0.5, fract(r.mul(17)).sub(0.5).abs()).mul(0.2);
      const angle = from.y.atan(from.x).add(kit.time.mul(0.03));
      const sheen = smoothstep(0.55, 0.9, sin(angle.mul(2)).mul(0.5).add(0.5)).mul(0.16);
      const disc = float(1).sub(smoothstep(1.16, 1.165, r));
      const rim = smoothstep(1.06, 1.065, r).mul(disc);
      const coil = mix(mix(color, kit.tone('tint3', -0.3), wound), kit.tone('copper', 0.2), sheen);
      const painted = mix(color, mix(coil, kit.tone('tint3', -0.25), rim.mul(0.8)), disc);
      return mix(painted, kit.tone('tint1', -0.78), night.mul(0.72)) as unknown as Vec3Node;
    },
  });
  const pools = lampPools(kit, room, 1.9);
  kit.ground(FLOOR, 'accent', {
    tone: -0.06,
    pattern: (_at, base) => {
      const at = vec2(positionWorld.x, positionWorld.z);
      const plate = at.div(3.4).add(vec2(0.5, 0.18));
      const seam = step(0.012, fract(plate.x)).mul(step(0.012, fract(plate.y)));
      const shade = hash(floor(plate.x).add(40).add(floor(plate.y).add(40).mul(13))).mul(0.14).add(0.93);
      const metal = base.mul(shade).mul(seam.mul(0.45).add(0.55));
      const dusk = mix(metal, kit.tone('tint3', -0.72), night.mul(0.74));
      return mix(dusk, mix(base, kit.tone('tint2', 0.35), 0.6), pools.mul(mix(0.55, 0.9, night))) as unknown as Vec3Node;
    },
  });

  const inlay = kit.piece('piste', { at: [0, FLOOR + 0.012, 0], entrance: 'none', loose: 0 });
  const info = attribute<'vec2'>('aTrack', 'vec2');
  const pulse = room.tracks.element(info.x.add(0.5).toInt()) as unknown as Vec4Node;
  const lit = comet(pulse, info.y as unknown as FloatNode, 1.5).clamp(0, 1).toVar();
  const metal = mix(mix(kit.tone('copper', 0.22), kit.tone('tint3', -0.3), night.mul(0.6)), kit.tone('tint2', 0.3), lit) as unknown as Vec3Node;
  const inlaid = new THREE.MeshBasicNodeMaterial();
  inlaid.name = 'set-piste';
  inlaid.colorNode = kit.materials.painted(metal, metal.mul(0.7) as unknown as Vec3Node, metal.mul(0.4) as unknown as Vec3Node, lit as unknown as FloatNode);
  inlaid.mrtNode = kit.flat('set', 310);
  kit.owns(inlaid);
  const vias: [number, number][] = [[2.4, 0.8], [1.9, -0.05], [1.6, -5.55]];
  const rings = [
    washer(HEART_TRACK, HEART[0], HEART[1], 0.34, 0.42, 0.1),
    washer(HEART_TRACK, HEART[0], HEART[1], 0.62, 0.66, 0.4),
    washer(HEART_TRACK, HEART[0], HEART[1], 0.98, HEART_RADIUS, 0.8, 64),
    ...vias.map(([x, z]) => washer(4, x, z, 0.07, 0.17, 0, 20)),
  ];
  inlay.mesh(join([...tracks.map(({ geometry }) => geometry), ...rings]), inlaid);

  // ---------------------------------------------------------------- la carta
  const ribbon = kit.piece('nastro', { entrance: 'none', loose: 0, tap: 'Scuoti la carta' });
  const paper = paperMaterial(kit, room, { sparse: seats.prone + 0.35, full: seats.tall + 0.35 });
  ribbon.mesh(ribbonGeometry([{ samples: main, seed: 320 }]), paper).frustumCulled = false;
  const scribble = kit.piece('cappi', { entrance: 'none', loose: 0 });
  scribble.mesh(ribbonGeometry([{ samples: far, seed: 321 }]), paper).frustumCulled = false;

  // ---------------------------------------------------------------- rulli, bobina e archivio
  const press = kit.piece('rullo', { at: [roller.x, roller.y, roller.z], rot: [0, 0.2, 0], entrance: 'left', delay: 0.15, loose: 0.4, tap: 'Spingi il rullo' });
  const barrel = press.moving('barile');
  barrel.add(cylinder(roller.r, roller.r, 2.1, 30, 0.03), 'copper', { rot: [0, 0, Math.PI / 2], tone: -0.05 });
  const flange = (piece: SetPiece, x: number, r: number, holes: number): void => {
    piece.add(cylinder(r, r, 0.09, 34, 0.02), 'copper', { at: [x, 0, 0], rot: [0, 0, Math.PI / 2], tone: 0.08 });
    const out = Math.sign(x);
    for (let i = 0; i < holes; i++) {
      const a = (i / holes) * Math.PI * 2;
      piece.add(cylinder(r * 0.22, r * 0.22, 0.02, 14, 0), 'tint1', { at: [x + out * 0.045, Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6], rot: [0, 0, Math.PI / 2], tone: -0.35, outline: 40 });
    }
    piece.add(cylinder(r * 0.2, r * 0.2, 0.12, 14, 0.02), 'tint2', { at: [x + out * 0.05, 0, 0], rot: [0, 0, Math.PI / 2], tone: -0.05 });
  };
  for (const side of [-1, 1]) flange(barrel, side * 1.1, 0.58, 5);
  barrel.add(limb([-1.2, 0, 0], [-1.2, 0.42, 0], 0.045), 'steel');
  barrel.add(limb([-1.2, 0.42, 0], [-1.45, 0.42, 0], 0.06), 'tint1');
  const winder = kit.piece('rotolo', { at: [roll.x, roll.y, roll.z], entrance: 'right', delay: 0.2, loose: 0.4, tap: 'Spingi il rotolo' });
  const spool = winder.moving('bobina');
  spool.add(cylinder(roll.r - 0.04, roll.r - 0.04, 1.8, 30, 0), 'cream', { rot: [0, 0, Math.PI / 2], tone: -0.12 });
  for (const side of [-1, 1]) flange(spool, side * 0.98, 1.12, 6);

  const stands = kit.piece('sostegni', { at: [0, FLOOR, 0], entrance: 'rise', delay: 0.1, loose: 0.3 });
  const stand = (x: number, z: number, top: number, spread: number): void => {
    for (const side of [-1, 1]) stands.add(limb([x, top, z], [x + 0.02, 0.05, z + side * spread], 0.07), 'gunmetal', { tone: -0.15, outline: 41 });
    stands.add(box(0.24, 0.1, spread * 2 + 0.3, 0.03), 'gunmetal', { at: [x, 0.05, z], tone: -0.25 });
  };
  stand(roll.x - 1.2, roll.z, 1.02, 0.5);
  stand(roll.x + 1.2, roll.z, 1.02, 0.5);
  stand(roller.x - 1.5, roller.z - 0.3, 0.5, 0.32);
  stand(roller.x + 1.38, roller.z + 0.28, 0.5, 0.32);
  // I rotoli finiti, impilati come tronchi.
  const scroll = (x: number, y: number, z: number, r: number, tag: Paint): void => {
    stands.add(cylinder(r, r, 2, 24, 0.03), 'cream', { at: [x, y, z], rot: [Math.PI / 2, 0, 0.0], tone: -0.08 });
    for (const [k, shade] of [[0.74, -0.32], [0.46, -0.1], [0.2, -0.6]] as const) stands.add(cylinder(r * k, r * k, 0.02, 20, 0), k < 0.3 ? 'copper' : 'cream', { at: [x, y, z + 1.0], rot: [Math.PI / 2, 0, 0], tone: shade });
    stands.add(cylinder(r + 0.015, r + 0.015, 0.2, 24, 0), tag[0], { at: [x, y, z + 0.62], rot: [Math.PI / 2, 0, 0], tone: tag[1] });
  };
  const R = 0.5;
  for (const [i, tag] of (['tint1', 'tint3', 'tint1'] as const).entries()) scroll(7.1 + i * R * 2.02, R, -8, R, [tag, -0.1]);
  scroll(7.1 + R * 1.01, R + R * 1.74, -8, R, ['tint3', 0]);
  scroll(7.1 + R * 3.03, R + R * 1.74, -8, R, ['tint1', 0]);

  // ---------------------------------------------------------------- chi scrive
  const writers: Writer[] = [];
  const lampAt = new THREE.Vector3();
  const seat = (name: string, parts: { person: SetPiece; head: SetPiece; arm: SetPiece }, desk: SetPiece, light: Vec3, look: Look, s: number, isOn: boolean): void => {
    const [x, y, z] = look.at;
    lampAt.set(...light).multiplyScalar(look.size ?? 1).applyAxisAngle(Y, look.yaw).add(probe.set(x, y, z));
    room.values.lamps[writers.length]!.set(lampAt.x, lampAt.y - 0.35, lampAt.z, 0);
    const near = 7.1 / (7.1 - z);
    writers.push({
      name,
      ...parts,
      desk,
      bow: look.bow,
      hand: look.hand,
      look: new Spring({ stiffness: 120, damping: 12 }),
      hail: new Spring({ stiffness: 170, damping: 9 }),
      lamp: new Spring({ stiffness: 90, damping: 13 }),
      spark: 0,
      isOn,
      phase: rnd(0, 9),
      pace: rnd(0.8, 1.25),
      s,
      seen: new THREE.Vector2(x * near, (y + 0.9) * near),
    });
  };
  const deskOf = (i: number, look: Look): SetPiece => {
    const desk = kit.piece(`scrittoio-${i}`, { at: look.at, rot: [0, look.yaw, 0], entrance: 'drop', delay: look.delay + 0.08, loose: 1, tap: 'Accendi la lampada' });
    desk.group.scale.setScalar(look.size ?? 1);
    return desk;
  };

  /** A pancia in giù su un carrellino, coi piedi per aria. */
  const prone: Look = {
    at: [-2.28, low, -1.15], yaw: -0.42, delay: 0.25, skin: ['cream', -0.16], cloth: ['tint1', 0.05], pants: ['tint3', -0.25], hair: ['rubber', 0], style: bun,
    seat: 0, lean: 0, girth: 0.25, tall: 0.5, hand: -1, bow: 0.12, plume: ['tint2', 0],
  };
  const lying = kit.piece('chi-scrive-0', { at: prone.at, rot: [0, prone.yaw, 0], entrance: 'left', delay: prone.delay, loose: 1.3, tap: 'Manda un impulso', apart: [-0.3, 0, 0] });
  lying.add(softLathe([[0, 0], [0.2, 0.01], [0.23, 0.24], [0.26, 0.5], [0.13, 0.66], [0, 0.68]], 18), prone.cloth[0], { at: [0, 0.34, -0.42], rot: [1.12, 0, 0], scale: [1, 1, 0.8], tone: prone.cloth[1], outline: 11 });
  for (const side of [-1, 1]) lying.add(limb([side * 0.11, 0.33, -0.4], [side * 0.13, 0.27, -0.86], 0.095), prone.pants[0], { tone: prone.pants[1], outline: 10 });
  lying.add(limb([0.2, 0.52, 0.14], [0.34, 0.24, 0.34], 0.07), prone.cloth[0], { tone: prone.cloth[1], outline: 11 });
  lying.add(limb([0.34, 0.24, 0.34], [0.12, 0.2, 0.62], 0.06), prone.cloth[0], { tone: prone.cloth[1], outline: 11 });
  lying.add(new THREE.SphereGeometry(0.065, 10, 8), prone.skin[0], { at: [0.1, 0.2, 0.64], tone: prone.skin[1] });
  lying.add(torus(0.1, 0.035, Math.PI * 2, 16), prone.cloth[0], { at: [0, 0.62, 0.2], rot: [Math.PI / 2 + 0.5, 0, 0], tone: 0.2 });
  const proneArm = lying.moving('braccio', [-0.2, 0.52, 0.14]);
  proneArm.add(limb([0, 0, 0], [-0.14, -0.28, 0.2], 0.072), prone.cloth[0], { tone: 0.1, outline: 12 });
  proneArm.add(limb([-0.14, -0.28, 0.2], [0.02, -0.34, 0.6], 0.06), prone.cloth[0], { tone: 0.1, outline: 12 });
  proneArm.add(new THREE.SphereGeometry(0.066, 10, 8), prone.skin[0], { at: [0.03, -0.34, 0.63], tone: prone.skin[1] });
  proneArm.add(cylinder(0.018, 0.018, 0.4, 8, 0), 'tint2', { at: [0.0, -0.26, 0.64], rot: [-0.55, 0, 0.35] });
  const proneHead = lying.moving('testa', [0, 0.63, 0.24]);
  addFace(proneHead, prone.skin, 0.2);
  bun(proneHead, prone.hair);
  const feet = lying.moving('piedi', [0, 0.27, -0.86]);
  for (const side of [-1, 1]) {
    feet.add(limb([side * 0.13, 0, 0], [side * 0.12, 0.42, -0.04], 0.07), prone.pants[0], { tone: prone.pants[1], outline: 10 });
    feet.add(limb([side * 0.12, 0.42, -0.04], [side * 0.12, 0.5, -0.05], 0.06), 'cream', { tone: -0.05 });
    feet.add(box(0.12, 0.09, 0.26, 0.035), 'tint2', { at: [side * 0.12, 0.6, -0.0], rot: [-0.2, 0, 0], tone: -0.12 });
  }
  const trolley = kit.piece('scrittoio-0', { at: prone.at, rot: [0, prone.yaw, 0], entrance: 'left', delay: prone.delay - 0.05, loose: 1, tap: 'Accendi la lampada', apart: [-0.3, 0, 0] });
  trolley.add(box(0.86, 0.08, 1.5, 0.035), 'board', { at: [0, 0.17, -0.28], tone: 0.02 });
  trolley.add(box(0.7, 0.07, 1.2, 0.03), 'accent', { at: [0, 0.235, -0.36], tone: 0.18 });
  for (const [x, z] of [[-0.4, 0.3], [0.4, 0.3], [-0.4, -0.86], [0.4, -0.86]] as const) trolley.add(cylinder(0.1, 0.1, 0.07, 16, 0.015), 'steel', { at: [x, 0.1, z], rot: [0, 0, Math.PI / 2], tone: -0.2 });
  trolley.add(tube([[0.38, 0.2, 0.38], [0.5, 0.62, 0.46], [0.42, 0.94, 0.6], [0.26, 0.96, 0.74]], 0.022, 16, 6), 'copper');
  seat('chi-scrive-0', { person: lying, head: proneHead, arm: proneArm }, trolley, addShade(trolley, [0.24, 0.82, 0.76]), prone, seats.prone, true);

  /** Lo spilungone sullo sgabello alto, piegato sul foglio, in mezzo alla strada. */
  const tall: Look = {
    at: [-3.82, low, -6.1], yaw: 0.95, delay: 0.32, skin: ['copper', 0.3], cloth: ['body', 0.05], pants: ['tint1', -0.3], hair: ['tint3', -0.45], style: quiff,
    seat: 0.62, lean: 0.42, girth: 0.21, tall: 0.62, neck: 0.1, hand: 1, bow: 0.55, plume: ['chalk', 0],
  };
  const tallDesk = deskOf(1, tall);
  tallDesk.add(box(1.24, 0.07, 1.5, 0.03), 'board', { at: [0, 0.14, 0.36], tone: 0.02 });
  for (const [x, z] of [[-0.55, -0.25], [0.55, -0.25], [-0.55, 0.95], [0.55, 0.95]] as const) tallDesk.add(cylinder(0.09, 0.09, 0.07, 14, 0.015), 'steel', { at: [x, 0.09, z], rot: [0, 0, Math.PI / 2], tone: -0.2 });
  seat('chi-scrive-1', seated(kit, 'chi-scrive-1', tall), tallDesk, addDesk(tallDesk, 0.94, tall.hand, ['tint3', -0.05], [['tint1', 0], ['cream', -0.1]]), tall, seats.tall, false);

  /** Il barbone a uno scrittoio troppo piccolo per lui. */
  const big: Look = {
    at: [2.95, FLOOR, -3.75], yaw: -0.75, delay: 0.38, skin: ['cream', -0.2], cloth: ['secondary', -0.05], pants: ['body', 0], hair: ['tint3', -0.3], style: beard,
    seat: 0.36, lean: 0.24, girth: 0.36, tall: 0.62, hand: 1, bow: 0.34, plume: ['chalk', 0],
  };
  const bigDesk = deskOf(2, big);
  bigDesk.add(cylinder(1.02, 1.06, 0.06, 40, 0.02), 'board', { at: [0, 0.0, 0.3] });
  bigDesk.add(torus(1.03, 0.045, Math.PI * 2, 48), 'copper', { at: [0, 0.03, 0.3], rot: [Math.PI / 2, 0, 0] });
  seat('chi-scrive-2', seated(kit, 'chi-scrive-2', big), bigDesk, addDesk(bigDesk, 0.68, big.hand, ['tint3', 0.05], [['tint1', 0.1], ['tint2', -0.1], ['cream', -0.1]]), big, -1, false);

  /** Una bambina in cima alla catasta dei rotoli. */
  const child: Look = {
    at: [8.05, FLOOR + 1.87, -7.6], yaw: -0.5, delay: 0.5, skin: ['tint3', 0.1], cloth: ['signal', 0.1], pants: ['tint1', 0], hair: ['rubber', 0], style: capBack,
    seat: 0.16, lean: 0.3, girth: 0.2, tall: 0.42, hand: 1, bow: 0.5, plume: ['cream', 0.1],
  };
  const childDesk = deskOf(3, child);
  childDesk.add(box(0.7, 0.05, 0.44, 0.015), 'tint3', { at: [0, 0.42, 0.58], rot: [-0.1, 0, 0] });
  childDesk.add(box(0.34, 0.014, 0.28, 0), 'cream', { at: [0.05, 0.455, 0.57], rot: [-0.1, 0.1, 0], tone: 0.1 });
  childDesk.add(tube([[-0.5, -0.1, 0.1], [-0.52, 0.6, 0.12], [-0.44, 0.98, 0.3], [-0.3, 1, 0.42]], 0.024, 16, 6), 'copper');
  seat('chi-scrive-3', seated(kit, 'chi-scrive-3', child), childDesk, addShade(childDesk, [-0.28, 0.86, 0.44]), child, -1, false);

  /** Sulla prima gobba, in piedi al leggio, col basco. */
  const standing: Look = {
    at: [-2.95, 6.5, -13.9], yaw: 1.15, size: 1.35, delay: 0.62, skin: ['cream', -0.2], cloth: ['body', -0.1], pants: ['body', -0.2], hair: ['tint3', -0.4], style: beret,
    seat: 0.5, lean: 0.2, girth: 0.24, tall: 0.6, hand: 1, bow: 0.3, plume: ['chalk', 0],
  };
  const lectern = deskOf(4, standing);
  seat('chi-scrive-4', seated(kit, 'chi-scrive-4', standing), lectern, addDesk(lectern, 0.82, standing.hand, ['tint3', -0.3], [['tint1', -0.2]]), standing, seats.left, false);

  /** Sulla seconda gobba, una nuvola di ricci e la sciarpa al vento. */
  const curly: Look = {
    at: [4.2, 6.6, -13.9], yaw: -1.2, size: 1.35, delay: 0.7, skin: ['tint3', 0], cloth: ['tint1', -0.15], pants: ['body', 0], hair: ['rubber', 0.05], style: curls,
    seat: 0.46, lean: 0.34, girth: 0.25, tall: 0.55, hand: -1, bow: 0.4, plume: ['chalk', 0],
  };
  const curlyDesk = deskOf(5, curly);
  seat('chi-scrive-5', seated(kit, 'chi-scrive-5', curly), curlyDesk, addDesk(curlyDesk, 0.78, curly.hand, ['tint3', -0.3], [['cream', -0.2]]), curly, seats.right, true);

  // ---------------------------------------------------------------- coni di luce sotto i paralumi
  const cones = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.62, 0.9, 20, 1, true).translate(0, -0.45, 0), undefined, writers.length);
  const lampNode = room.lamps.element(instanceIndex) as unknown as Vec4Node;
  const fall = smoothstep(-0.9, 0, positionGeometry.y);
  cones.material = kit.veil(kit.tone('tint2', 0.4), fall.mul(fall).mul(0.5).mul(lampNode.w).mul(mix(0.55, 1, night)) as unknown as FloatNode, {
    additive: true,
    position: positionLocal as unknown as Vec3Node,
  });
  cones.frustumCulled = false;
  const place = new THREE.Matrix4();
  room.values.lamps.forEach((lamp, i) => cones.setMatrixAt(i, place.makeTranslation(lamp.x, lamp.y + 0.35, lamp.z)));
  kit.piece('luce', { entrance: 'none', loose: 0 }).group.add(cones);

  // ---------------------------------------------------------------- vita
  let speed = 0;
  let flow = 0;
  void tracks;
  void emit;
  void materials;
  void clamp;
  return {
    air: { slot: 'accent', tone: 0.1, from: 12, to: 30, max: 0.6 },
    shadow: 0.9,
    update({ dt, time, since, onTwos }) {
      room.tip.value = reducedMotion ? 999 : Math.min(999, since < 1.4 ? reach * (1 - (1 - since / 1.4) ** 2) : 999);
      speed *= Math.exp(-dt * 1.1);
      flow += (0.35 + speed) * dt;
      for (const [i, writer] of writers.entries()) room.values.lamps[i]!.w = writer.lamp.step(dt);
      if (!onTwos) return;
      room.flow.value = flow % (PERIOD * PITCH);
      barrel.group.rotation.x = -flow / roller.r;
      spool.group.rotation.x = flow / roll.r;
      for (const writer of writers) {
        writer.lamp.target = writer.isOn ? 1 : 0;
        writer.desk.setGlow(writer.lamp.value);
        const t = time * writer.pace + writer.phase;
        writer.head.group.rotation.set(writer.bow + Math.sin(t * 1.3) * 0.03, Math.sin(t * 0.7) * 0.1, Math.sin(t * 0.9) * 0.03);
        const line = (t * 0.45) % 1;
        writer.arm.group.rotation.set(Math.sin(t * 13) * 0.035, writer.hand * (0.16 - line * 0.32), Math.sin(t * 17) * 0.03);
      }
    },
  };
}

/** Fonde geometrie con gli stessi attributi. */
function join(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const info: number[] = [];
  const index: number[] = [];
  for (const geometry of geometries) {
    const base = position.length / 3;
    position.push(...geometry.getAttribute('position').array);
    normal.push(...geometry.getAttribute('normal').array);
    info.push(...geometry.getAttribute('aTrack').array);
    for (const i of geometry.getIndex()!.array) index.push(base + i);
    geometry.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  merged.setAttribute('aTrack', new THREE.Float32BufferAttribute(info, 2));
  merged.setIndex(index);
  return merged;
}
