import { abs, max, mix, normalFlat, normalLocal, normalView, positionGeometry, positionLocal, sin, smoothstep, step, userData, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { cylinder } from '../../engine/artifacts/kit';
import type { Model } from '../../engine/models';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { CELL } from './borgo';
import { addOak, addPine, Vec } from './forest';
import { beachAt, GAP, HOMES, LAKE, LANE, orderOf, PIECES, RISE, RIVER, ROAD, RUINS, SIDE, type Spot, TOWER, VILLAGE } from './mappa';
import { Bench, box, isWet, mulberry, paintedMaterial, smooth } from './materia';
import { GROUND, HOUSE_TURN, HOUSES } from './pianta';

/**
 * Il mondo senza bordi: oltre il tavolo salgono dalla nebbia altri pezzi, larghi 32 celle come quelli veri.
 * Fiume, strade e colline sono funzioni di tutto il mondo e ogni pezzo ne ritaglia la sua parte:
 * per questo si può montare in qualunque ordine e ai bordi combacia sempre.
 * Coordinate: quelle della griglia, x verso destra in fondo, z verso destra davanti, il tavolo al centro.
 */
const HALF = SIDE / 2;
/** Quadretti per lato. */
const GRAIN = 24;
/** Il foro in cui sta il tavolo. */
const WELL = 1.97;
const SEA = -0.075;
/** Da quanto in basso salgono. */
const DEEP = 3.8;
const SINK = 0.5;

type Tone = readonly [r: number, g: number, b: number];

const path = (points: readonly Spot[], count: number): Spot[] => {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  return cut(curve.getPoints(count).map(({ x, z }): Spot => [x, z]));
};
// Ai bordi le strade passano dritte: il taglio di un pezzo è la faccia dell'altro.
const [river, road, lane] = [path(RIVER, 150), path(ROAD, 130), path(LANE, 60)];

const WATER = '#2F6264';
const SAND = '#B7A47B';
const BANK = '#6E6F66';

export interface Frontier {
  group: THREE.Group;
  /**
   * `shown` 0-1: quanto si guarda oltre il bordo. Cambiando `order` i pezzi scendono e risalgono in un altro ordine.
   * `isTraced`: la scheda parla dei bordi, e i bordi si accendono. `isStill`: con meno movimento i pezzi sono già al loro posto.
   */
  update(dt: number, shown: number, order: number, isTraced: boolean, isStill: boolean): void;
  dispose(): void;
}

/** `onDock` a ogni pezzo che arriva al suo posto. */
export function buildFrontier(model: Model, time: FloatNode, onDock: (piece: number) => void): Frontier {
  const group = new THREE.Group();
  group.rotation.y = Math.PI / 4;
  group.position.y = GROUND - 0.03;
  const material = paintedMaterial();
  // Un solco dice dove finisce un pezzo; appena combacia, lungo il solco corre un filo di luce.
  const seam = userData('seam', 'float') as unknown as FloatNode;
  const rim = max(abs(positionGeometry.x), abs(positionGeometry.z)).div(HALF);
  const isTop = smoothstep(0.3, 0.7, normalLocal.y);
  const groove = smoothstep(0.986, 0.994, rim).mul(isTop);
  material.colorNode = vec4(vec4(material.colorNode as unknown as Vec4Node).rgb.mul(groove.mul(0.45).oneMinus()), 1);
  const spark = Vec('#FFC27A').mul(smoothstep(0.965, 0.99, rim)).mul(isTop).mul(seam).mul(1.6);
  material.emissiveNode = vec3(material.emissiveNode as unknown as Vec3Node).add(spark) as unknown as Vec3Node;
  // Il mare respira a faccette. Le onde si ripetono ogni pezzo: per questo passano da uno all'altro senza salti.
  const phase = positionGeometry.xz.mul((Math.PI * 2) / SIDE);
  const isSea = step(positionGeometry.y, SEA + 0.004).mul(isWet);
  const wave = sin(phase.x.mul(5).add(phase.y.mul(2)).add(time.mul(0.8))).add(sin(phase.y.mul(7).sub(phase.x.mul(3)).sub(time.mul(0.6)))).mul(0.011);
  material.positionNode = positionLocal.add(vec3(0, wave.mul(isSea), 0)) as unknown as Vec3Node;
  material.normalNode = mix(normalView, normalFlat, isWet) as unknown as Vec3Node;

  const random = mulberry(320);
  const meshes = PIECES.map((piece) => {
    const mesh = new THREE.Mesh(buildPiece(model, piece, random), material);
    mesh.position.set(piece[0] * SIDE, 0, piece[1] * SIDE);
    mesh.userData.seam = 0;
    group.add(mesh);
    return mesh;
  });

  let rank = orderOf(0);
  const docked = PIECES.map(() => false);
  let clock = -1;
  let sink = 0;
  let known = -1;
  /** Tutto già combaciato: si vede solo la luce correre lungo i bordi. */
  const settle = (): void => {
    clock = PIECES.length * GAP + RISE;
    docked.fill(true);
    for (const mesh of meshes) mesh.userData.seam = 1;
    onDock(0);
  };

  return {
    group,
    update(dt, shown, order, isTraced, isStill) {
      group.visible = shown > 0.01;
      if (!group.visible) {
        clock = -1;
        sink = 0;
        return;
      }
      if (order !== known) {
        known = order;
        // Chi preme di nuovo mentre scendono cambia solo l'ordine con cui risalgono.
        if (clock < 0) rank = orderOf(order);
        else if (isStill) settle();
        else if (sink <= 0) sink = SINK;
      }
      if (sink > 0) {
        sink -= dt;
        if (sink <= 0) {
          rank = orderOf(order);
          clock = 0;
          docked.fill(false);
        }
      } else if (clock >= 0) clock += dt;
      else if (shown > 0.3) {
        if (isStill) settle();
        else {
          clock = 0;
          docked.fill(false);
        }
      }
      // Se la camera se ne va, riaffondano con lei.
      const away = (1 - smooth(shown / 0.5)) * DEEP;
      const fall = sink > 0 ? 1 - sink / SINK : 0;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i]!;
        const t = Math.min(1, Math.max(0, (clock - rank[i]! * GAP) / RISE));
        // Arriva deciso, supera appena il segno e si posa.
        const u = t - 1;
        const up = 1 + 1.55 * u * u * u + 0.55 * u * u;
        mesh.visible = t > 0;
        mesh.position.y = (up - 1) * DEEP - away - smooth(fall * 1.3 - rank[i]! * 0.025) * DEEP;
        if (t >= 1 && !docked[i]) {
          docked[i] = true;
          mesh.userData.seam = 1;
          onDock(i);
        }
        mesh.userData.seam = isTraced ? Math.min(1, mesh.userData.seam + dt * 4) : mesh.userData.seam * Math.exp(-dt * 1.7);
      }
    },
    dispose() {
      material.dispose();
      for (const mesh of meshes) mesh.geometry.dispose();
    },
  };
}

// ---------------------------------------------------------------- il mondo, come funzione

const ease = (from: number, to: number, x: number): number => smooth((x - from) / (to - from));

/** Aggiunge un punto dove il cammino passa da un pezzo all'altro. */
function cut(points: readonly Spot[]): Spot[] {
  const out: Spot[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const stops: number[] = [];
    for (const axis of [0, 1] as const) {
      const [from, to] = [Math.floor(a[axis] / SIDE + 0.5), Math.floor(b[axis] / SIDE + 0.5)];
      if (from !== to) stops.push(((Math.max(from, to) - 0.5) * SIDE - a[axis]) / (b[axis] - a[axis]));
    }
    for (const t of stops.sort((p, q) => p - q)) out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    out.push(b);
  }
  return out;
}

function gapTo(points: readonly Spot[], x: number, z: number): number {
  let best = Infinity;
  for (const [px, pz] of points) best = Math.min(best, (px - x) ** 2 + (pz - z) ** 2);
  return Math.sqrt(best);
}

const inLake = (x: number, z: number): number => Math.hypot((x - LAKE.x) / LAKE.half[0], (z - LAKE.z) / LAKE.half[1]);

function height(x: number, z: number): number {
  const far = ease(2.2, 3.4, Math.hypot(x, z));
  const flat = Math.max(1 - ease(0.7, 1.6, Math.hypot(x - VILLAGE[0], z - VILLAGE[1])), 1 - ease(1, 1.7, inLake(x, z)));
  const roll = Math.sin(x * 0.9 + 0.4) * Math.cos(z * 0.8 - 0.6) * 0.11 + Math.sin(x * 1.7 + z * 1.1) * 0.05;
  const hills = ease(9.6, 13.4, x - z * 0.35) * (0.62 + 0.38 * Math.sin(x * 1.5 + 2) * Math.cos(z * 1.2)) * 1.7;
  const beach = z - beachAt(x);
  const shore = ease(-0.27, 0.58, beach) * 0.36 + ease(0.28, 2.4, beach) * 0.3;
  const bed = (1 - ease(0.1, 0.42, gapTo(river, x, z))) * 0.04;
  const y = (roll * (1 - flat) + hills) * far - shore - bed;
  // L'acqua del mare è solo nei pezzi davanti: negli altri niente scende sotto il suo livello.
  return z <= HALF ? Math.max(y, SEA + 0.02) : y;
}

/** Quanto è bosco e quanto è autunno, 0-1. */
const woods = (x: number, z: number): number => {
  const thicket = Math.sin(x * 2.1) * Math.cos(z * 1.9) > 0.55 ? 0.35 : 0;
  return Math.min(1, ease(-1.9, -3.2, z) * 0.95 + ease(6.4, 7.6, x) * ease(-0.7, -1.7, z) + thicket);
};
const autumn = (x: number, z: number): number => ease(1.9, 0.9, Math.hypot((x - 7.9) * 0.8, z - 1.2)) + ease(1.3, 0.6, Math.hypot(x - 6.4, z + 3.3));

const rgb = (hex: string): Tone => {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
};
const GRASS = ['#55805F', '#648C66', '#7A9A6B', '#4C7558'].map(rgb);
const FOREST = ['#3B5F4B', '#446A52', '#355645'].map(rgb);
const FALLEN = ['#94743F', '#A5803F', '#7F6A3F'].map(rgb);
const ROCK = ['#6B727C', '#7B828C', '#5C636D'].map(rgb);
const SNOW = ['#C8D2E0', '#B8C4D6'].map(rgb);
const BEACH = ['#BBA67C', '#A8946C'].map(rgb);

/** L'acqua: schiuma a riva, poi verde, poi scura. */
const SHALLOWS = ['#8FA99C', '#4B7F78', '#2C5C5E', '#1B3D45'].map(rgb);
function waterTone(deep: number): Tone {
  return SHALLOWS[deep < 0.025 ? 0 : deep < 0.075 ? 1 : deep < 0.16 ? 2 : 3]!;
}

function groundTone(x: number, y: number, z: number, slope: number, random: () => number): Tone {
  const from = (tones: readonly Tone[]): Tone => tones[Math.floor(random() * tones.length)]!;
  if (y < SEA + 0.05 && z > 1.6) return from(BEACH);
  if (y > 0.95 + random() * 0.2) return from(SNOW);
  if (slope < 0.86 || y > 0.62) return from(ROCK);
  if (autumn(x, z) > 0.35 + random() * 0.4) return from(FALLEN);
  return from(woods(x, z) > 0.3 + random() * 0.4 ? FOREST : GRASS);
}

// ---------------------------------------------------------------- un pezzo

function buildPiece(model: Model, piece: Spot, random: () => number): THREE.BufferGeometry {
  const [ox, oz] = [piece[0] * SIDE, piece[1] * SIDE];
  const isHome = piece[0] === 0 && piece[1] === 0;
  const isMine = (x: number, z: number): boolean => Math.abs(x - ox) <= HALF && Math.abs(z - oz) <= HALF;
  const bench = new Bench();
  const shift = { at: [-ox, 0, -oz] } as const;

  // Il terreno: ogni faccia un colore. Ai bordi i vertici stanno in riga, dentro sono un po' fuori posto.
  const points: THREE.Vector3[] = [];
  const isCut: boolean[] = [];
  const step = SIDE / GRAIN;
  for (let j = 0; j <= GRAIN; j++) {
    for (let i = 0; i <= GRAIN; i++) {
      const isEdge = i === 0 || j === 0 || i === GRAIN || j === GRAIN;
      const sway = (): number => (isEdge ? 0 : (random() - 0.5) * step * 0.5);
      let [x, z] = [ox - HALF + i * step + sway(), oz - HALF + j * step + sway()];
      const r = Math.hypot(x, z);
      isCut.push(isHome && r < WELL);
      if (isHome && r < WELL + step * 0.4) [x, z] = [(x / Math.max(r, 0.01)) * WELL, (z / Math.max(r, 0.01)) * WELL];
      points.push(new THREE.Vector3(x, height(x, z), z));
    }
  }
  const faces: THREE.Vector3[] = [];
  const tones: Tone[] = [];
  const [e1, e2] = [new THREE.Vector3(), new THREE.Vector3()];
  const face = (a: number, b: number, c: number): void => {
    if (isCut[a] && isCut[b] && isCut[c]) return;
    const [p, q, r] = [points[a]!, points[b]!, points[c]!];
    faces.push(p, q, r);
    const slope = e1.subVectors(q, p).cross(e2.subVectors(r, p)).normalize().y;
    tones.push(groundTone((p.x + q.x + r.x) / 3, (p.y + q.y + r.y) / 3, (p.z + q.z + r.z) / 3, slope, random));
  };
  for (let j = 0; j < GRAIN; j++) {
    for (let i = 0; i < GRAIN; i++) {
      const a = j * (GRAIN + 1) + i;
      const [b, c, d] = [a + 1, a + GRAIN + 2, a + GRAIN + 1];
      if ((i + j) % 2) {
        face(a, d, c);
        face(a, c, b);
      } else {
        face(a, d, b);
        face(b, d, c);
      }
    }
  }
  bench.weld(facets(faces), shift, (i) => tones[Math.floor(i / 3)]!);

  // I due tagli rivolti a chi guarda: cotica, terra, roccia. Dove c'è il mare, la sua acqua.
  const strata = [['#6E9A72', 0.045], ['#A9784E', 0.26], ['#8E8A82', 0.62]] as const;
  const isBare = ([[-1, 0], [0, 1]] as const).map(([dx, dz]) => !PIECES.some(([x, z]) => x === piece[0] + dx && z === piece[1] + dz));
  const pebbles = mulberry(77 + piece[0]);
  /** Il pezzo che nel taglio ha qualcosa di meglio dei sassi. */
  const isGrave = piece[0] === 1 && piece[1] === 1;
  const row = GRAIN + 1;
  for (let i = 0; i < GRAIN; i++) {
    const cuts = [[i * row, (i + 1) * row], piece[1] > 0 ? [i + 1, i] : [GRAIN * row + i, GRAIN * row + i + 1]] as const;
    for (const [side, [from, to]] of cuts.entries()) {
      const [a, b] = [points[from]!, points[to]!];
      const band = (topA: number, topB: number, lowA: number, lowB: number, color: string): void => {
        const [p, q, r, s] = [new THREE.Vector3(a.x, topA, a.z), new THREE.Vector3(b.x, topB, b.z), new THREE.Vector3(b.x, lowB, b.z), new THREE.Vector3(a.x, lowA, a.z)];
        bench.add(facets([p, r, q, p, s, r]), color, shift);
      };
      // La cotica segue il prato, la terra ondeggia, la roccia è rotta.
      const wave = (p: THREE.Vector3, deep: number): number => {
        const bend = deep > 0.1 ? Math.sin(p.x * 5 + p.z * 4) * 0.03 : 0;
        const crack = deep > 0.5 ? Math.abs(Math.sin(p.x * 9 + p.z * 11)) * 0.16 : 0;
        return p.y - deep - bend - crack;
      };
      if (a.y < SEA || b.y < SEA) band(Math.max(SEA, a.y), Math.max(SEA, b.y), a.y, b.y, WATER);
      let last = 0;
      for (const [color, deep] of strata) {
        band(last ? wave(a, last) : a.y, last ? wave(b, last) : b.y, wave(a, deep), wave(b, deep), color);
        last = deep;
      }
      // Dove non c'è un altro pezzo a coprirlo, nel taglio si vedono i sassi.
      if (!isBare[side] || pebbles() < 0.35 || (isGrave && side === 0 && i < 10)) continue;
      const [deep, s] = [0.11 + pebbles() * 0.34, 0.016 + pebbles() * 0.03];
      bench.add(new THREE.DodecahedronGeometry(s, 0), pebbles() < 0.5 ? '#B4ADA0' : '#75706A', {
        at: [(a.x + b.x) / 2 - ox, (a.y + b.y) / 2 - deep, (a.z + b.z) / 2 - oz],
        rot: [pebbles() * 3, pebbles() * 3, 0],
        scale: [1.2, 0.8, 1.2],
      });
    }
  }

  // Acqua e strade: nastri che seguono il terreno, tagliati dove finisce il pezzo.
  const ribbon = (points: readonly Spot[], wide: number, lift: number, color: string, kind: 'terra' | 'lucido' = 'terra'): void => {
    const verts: THREE.Vector3[] = [];
    const edge = (i: number, side: number): THREE.Vector3 => {
      const [a, b] = [points[Math.max(0, i - 1)]!, points[Math.min(points.length - 1, i + 1)]!];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const half = (wide / 2) * (1 + Math.sin(i * 1.3 + side) * 0.13) * side;
      const [x, z] = [points[i]![0] - ((b[1] - a[1]) / long) * half, points[i]![1] + ((b[0] - a[0]) / long) * half];
      return new THREE.Vector3(x, height(x, z) + lift, z);
    };
    for (let i = 0; i < points.length - 1; i++) {
      const [a, b] = [points[i]!, points[i + 1]!];
      const [x, z] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (!isMine(x, z) || Math.hypot(x, z) < WELL + 0.02) continue;
      const [p, q, r, s] = [edge(i, -1), edge(i, 1), edge(i + 1, 1), edge(i + 1, -1)];
      verts.push(p, q, r, p, r, s);
    }
    if (verts.length > 0) bench.add(facets(verts), color, { ...shift, kind });
  };
  ribbon(road, 0.27, 0.007, SAND);
  ribbon(lane, 0.2, 0.006, SAND);
  ribbon(river, 0.42, 0.009, BANK);
  ribbon(river, 0.3, 0.013, WATER, 'lucido');
  if (piece[1] === 1) {
    // Solo dove il fondo sta sotto: ogni faccia prende il colore della sua profondità.
    const sea: THREE.Vector3[] = [];
    const depths: Tone[] = [];
    const put = (...corners: readonly number[]): void => {
      const deep = corners.map((i) => SEA - points[i]!.y);
      if (Math.max(...deep) < 0) return;
      for (const i of corners) sea.push(new THREE.Vector3(points[i]!.x, SEA, points[i]!.z));
      depths.push(waterTone((deep[0]! + deep[1]! + deep[2]!) / 3 + (random() - 0.5) * 0.05));
    };
    for (let j = 0; j < GRAIN; j++) {
      for (let i = 0; i < GRAIN; i++) {
        const a = j * row + i;
        put(a, a + row, a + row + 1);
        put(a, a + row + 1, a + 1);
      }
    }
    bench.weld(facets(sea), { ...shift, kind: 'lucido' }, (i) => depths[Math.floor(i / 3)]!);
  }
  if (isMine(LAKE.x, LAKE.z)) {
    const y = height(LAKE.x, LAKE.z);
    const at = (k: number, grow: number): THREE.Vector3 => {
      const a = (k / 40) * Math.PI * 2;
      const r = grow * (1 + Math.sin(a * 3) * 0.07 + Math.sin(a * 5 + 1) * 0.04);
      return new THREE.Vector3(LAKE.x + Math.cos(a) * LAKE.half[0] * r, y, LAKE.z + Math.sin(a) * LAKE.half[1] * r);
    };
    const ring = (inner: number, outer: number, lift: number, tone: Tone, kind: 'terra' | 'lucido'): void => {
      const verts: THREE.Vector3[] = [];
      for (let k = 0; k < 40; k++) verts.push(at(k, inner), at(k + 1, outer), at(k, outer), at(k, inner), at(k + 1, inner), at(k + 1, outer));
      bench.weld(facets(verts), { at: [-ox, lift, -oz], kind }, (i) => tone.map((c) => c * (1 + Math.sin(i * 2.4) * 0.05)) as unknown as Tone);
    };
    ring(0.96, 1.12, 0.012, rgb(BANK), 'terra');
    ring(0.8, 1, 0.018, waterTone(0.02), 'lucido');
    ring(0.5, 0.8, 0.018, waterTone(0.1), 'lucido');
    ring(0, 0.5, 0.018, waterTone(0.24), 'lucido');
  }

  dress(bench, model, piece, random);
  if (isGrave) bury(bench, ox - HALF, oz);
  return bench.finish();
}

/** Boschi, case, ponte, torre e rovine: ognuno sta nel pezzo in cui cade. */
function dress(bench: Bench, model: Model, piece: Spot, random: () => number): void {
  const [ox, oz] = [piece[0] * SIDE, piece[1] * SIDE];
  const isMine = (x: number, z: number): boolean => Math.abs(x - ox) < HALF && Math.abs(z - oz) < HALF;
  const stand = (x: number, z: number, turn = 0, scale = 1): Bench => bench.at({ at: [x - ox, height(x, z), z - oz], rot: [0, turn, 0], scale });

  for (const [kind, x, z, turn] of HOMES) {
    if (!isMine(x, z)) continue;
    const { at, size } = HOUSES[kind]!;
    stand(x, z, turn).add(box(size[0] * CELL, 0.13, size[1] * CELL, 0), '#85837E', { at: [0, 0.05, 0], rot: [0, HOUSE_TURN, 0] });
    bench.addModel(model.get(`tetto${kind}`)!, { at: [-at[0], 0, -at[1]] });
    for (const pane of model.get(`vetri${kind}`)!.values()) bench.add(pane.clone(), '#FFC46B', { at: [-at[0], 0, -at[1]], kind: 'acceso' });
  }

  const step = 0.33;
  for (let x = ox - HALF + step / 2; x < ox + HALF; x += step) {
    for (let z = oz - HALF + step / 2; z < oz + HALF; z += step) {
      const [px, pz] = [x + (random() - 0.5) * 0.26, z + (random() - 0.5) * 0.26];
      const y = height(px, pz);
      const wild = woods(px, pz);
      const gold = Math.min(1, autumn(px, pz));
      const chance = Math.max(0.05, wild * 0.8, gold * 0.6);
      const dice = [random(), random(), random(), random()] as const;
      const isBusy = !isMine(px, pz) || Math.hypot(px, pz) < WELL + 0.22 || y < SEA + 0.05 || y > 0.8
        || inLake(px, pz) < 1.35 || gapTo(road, px, pz) < 0.27 || gapTo(lane, px, pz) < 0.24 || gapTo(river, px, pz) < 0.32
        || HOMES.some(([, hx, hz]) => Math.hypot(hx - px, hz - pz) < 0.52)
        || Math.hypot(RUINS[0] - px, RUINS[1] - pz) < 0.75 || Math.hypot(TOWER[0] - px, TOWER[1] - pz) < 0.4;
      if (isBusy || dice[0] > chance) continue;
      stand(px, pz, dice[1] * 6.28, 0.8 + dice[2] * 0.5);
      if (gold > 0.3) addOak(bench, dice[3] < 0.5 ? ['#C9622C', '#B64A28', '#D9943A', '#A8402A'] : ['#D9A03E', '#C98232', '#E0B254', '#B96A2C']);
      else if (wild > 0.4 && dice[3] < 0.78) addPine(bench, ['#24483C', '#285044', '#2C5848', '#326250', '#386A56']);
      else addOak(bench, ['#4A7050', '#3C6046', '#446A4C', '#3A5A42']);
    }
  }
  // Sassi sparsi.
  for (let i = 0; i < 9; i++) {
    const [x, z, s] = [ox + (random() - 0.5) * SIDE * 0.9, oz + (random() - 0.5) * SIDE * 0.9, 0.04 + random() * 0.07];
    if (Math.hypot(x, z) < WELL + 0.2 || gapTo(road, x, z) < 0.2 || inLake(x, z) < 1.2) continue;
    stand(x, z).add(new THREE.DodecahedronGeometry(s, 0), i % 2 ? '#6F767F' : '#858C94', {
      at: [0, s * 0.3, 0],
      rot: [random() * 3, random() * 3, 0],
      scale: [1.2, 0.7, 1],
    });
  }

  if (isMine(5.3, -1.06)) {
    stand(5.31, -1.06, 0.03);
    for (let i = 0; i < 9; i++) {
      const t = (i / 8) * 2 - 1;
      bench.add(box(0.22, 0.016, 0.056, 0), i % 3 ? '#8A6038' : '#6E4B2D', { at: [0, 0.075 - t * t * 0.045, t * 0.24], rot: [t * 0.34, 0, 0], kind: 'legno' });
    }
    for (const x of [-0.1, 0.1]) {
      for (const t of [-0.8, 0, 0.8]) bench.add(box(0.018, 0.11, 0.018, 0), '#6E4B2D', { at: [x, 0.11 - t * t * 0.045, t * 0.24], kind: 'legno' });
      bench.add(box(0.014, 0.014, 0.42, 0), '#8A6038', { at: [x, 0.15, 0], kind: 'legno' });
    }
  }

  if (isMine(...TOWER)) {
    stand(...TOWER).add(cylinder(0.15, 0.2, 0.62, 10, 0), '#7C828B', { at: [0, 0.28, 0] });
    bench.add(cylinder(0.21, 0.17, 0.07, 10, 0), '#8B9199', { at: [0, 0.61, 0] });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      bench.add(box(0.07, 0.07, 0.05, 0), '#8B9199', { at: [Math.sin(a) * 0.185, 0.67, Math.cos(a) * 0.185], rot: [0, a, 0] });
    }
    bench.add(new THREE.IcosahedronGeometry(0.075, 1), '#FF9A3C', { at: [0, 0.72, 0], scale: [1, 1.3, 1], kind: 'acceso' });
    for (const y of [0.2, 0.42]) bench.add(box(0.03, 0.08, 0.03, 0), '#FFC46B', { at: [-0.172 + y * 0.05, y, 0.03], kind: 'acceso' });
  }

  if (isMine(...RUINS)) {
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const tall = [0.62, 0.2, 0.5, 0.62, 0.34, 0.12, 0.56, 0.62, 0.26][i]!;
      const [x, z] = [RUINS[0] + Math.cos(a) * 0.5, RUINS[1] + Math.sin(a) * 0.5];
      stand(x, z).add(cylinder(0.045, 0.055, tall, 8, 0), '#A4AAB1', { at: [0, tall / 2, 0], rot: [(random() - 0.5) * 0.08, 0, (random() - 0.5) * 0.08] });
      bench.add(box(0.15, 0.04, 0.15, 0), '#8B9199', { at: [0, 0.015, 0], rot: [0, a, 0] });
      if (tall > 0.6) bench.add(box(0.14, 0.04, 0.14, 0), '#B4BAC0', { at: [0, tall, 0], rot: [0, a, 0] });
    }
    stand(...RUINS).add(cylinder(0.24, 0.27, 0.05, 12, 0), '#7C828B', { at: [0, 0.02, 0] });
    bench.add(new THREE.OctahedronGeometry(0.06, 0), '#6CB4FF', { at: [0, 0.2, 0], scale: [1, 1.7, 1], kind: 'acceso' });
  }
  bench.at();
}

/** Nel taglio che sta davanti, dentro la roccia, c'è chi abitava qui prima: un drago, disteso lungo lo strato. */
function bury(bench: Bench, wall: number, oz: number): void {
  /** Un osso fra due punti: quanto a destra lungo il taglio, quanto sopra lo strato. */
  const bone = (z0: number, v0: number, z1: number, v1: number, thick: number, color = '#E6DBC2', proud = 0.036): void => {
    const z = (z0 + z1) / 2;
    bench.add(box(proud, thick, Math.hypot(z1 - z0, v1 - v0), 0), color, {
      at: [-HALF, height(wall, z) - 0.43 + (v0 + v1) / 2, z - oz],
      rot: [-Math.atan2(v1 - v0, z1 - z0), 0, 0],
    });
  };
  const spine = (t: number): Spot => [2.43 + t * 1.15, Math.sin(t * 5.2) * 0.05 * (1 - t * 0.5) + 0.03];
  for (let i = 0; i < 15; i++) {
    const [t, next] = [spine(i / 15), spine((i + 0.7) / 15)];
    bone(...t, ...next, 0.05 * (1 - (i / 15) * 0.75));
    if (i > 1 && i < 7) bone(t[0], t[1] - 0.02, t[0] + 0.04, t[1] - 0.075 - Math.sin((i - 1) * 0.6) * 0.07, 0.014);
  }
  // Cranio, muso, mandibola aperta, corno, orbita.
  bone(2.24, 0.055, 2.4, 0.04, 0.09);
  bone(2.1, 0.02, 2.27, 0.05, 0.046);
  bone(2.13, -0.075, 2.33, -0.015, 0.022);
  bone(2.35, 0.09, 2.49, 0.17, 0.02);
  bone(2.265, 0.068, 2.295, 0.065, 0.034, '#2E2A28', 0.042);
  // Le dita dell'ala, aperte a ventaglio dalla spalla.
  for (const [z, v] of [[2.72, 0.2], [2.88, 0.165], [2.97, 0.11]] as const) bone(2.57, 0.06, z, v, 0.013);
}

/** Triangoli sciolti, ognuno con la sua normale: è la faccettatura del gioco. */
function facets(points: readonly THREE.Vector3[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry().setFromPoints(points as THREE.Vector3[]);
  geometry.computeVertexNormals();
  return geometry;
}
