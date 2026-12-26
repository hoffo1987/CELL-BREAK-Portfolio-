import * as THREE from 'three/webgpu';
import {
  attribute, cos, cross, dot, exp2, float, floor, Fn, fract, int, ivec2, length, log2, max, mix, normalize, normalLocal, normalWorld, output,
  positionLocal, sin, smoothstep, step, textureLoad, transformNormalToView, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, glowThrough, lampLight, linear } from './aria';
import { FOOT, SCALE, STALK, WIND } from './ripresa';

/** Il terreno dell'originale, campionato una volta su una griglia polare, e l'erba piantata sopra. */

export interface Ground {
  /** Il terreno a spicchi attorno all'albero: quelli fuori campo non si disegnano. */
  slices: readonly THREE.BufferGeometry[];
  /** Passa alla maglia doppia, un quarto dei triangoli: basta a un'immagine piccola. */
  coarsen(isCoarse: boolean): void;
  heightAt(x: number, z: number): number;
}

const SLICES = 8;
/** Quota sotto cui il terreno resta vicino alla camera: l'occhio non deve mai finire sottoterra. */
const NEAR_LEVEL = -1.24;

export async function loadGround(): Promise<Ground> {
  const response = await fetch(`${import.meta.env.BASE_URL}models/albero/terreno.bin`);
  if (!response.ok) throw new Error(`terreno.bin: ${response.status}`);
  const data = await response.arrayBuffer();
  const [sides, rings] = new Uint32Array(data, 0, 2) as unknown as [number, number];
  const azimuth = new Float32Array(data, 8, sides);
  const radius = new Float32Array(data, 8 + sides * 4, rings);
  const metres = new Float32Array(data, 8 + (sides + rings) * 4, rings);
  const height = new Int16Array(data, 8 + (sides + rings * 2) * 4, sides * rings);

  const y = (ring: number, side: number): number => {
    const raw = height[ring * sides + (side % sides)]! / 2000;
    // Alle spalle della ripresa il prato si abbassa quanto basta a lasciar passare la camera.
    const behind = Math.min(1, Math.max(0, (Math.cos(azimuth[side % sides]!) * -radius[ring]! - 3) / 3));
    return radius[ring]! < 24 ? raw + (Math.min(raw, NEAR_LEVEL) - raw) * behind : raw;
  };

  const positions = new Float32Array(sides * rings * 3);
  const far = new Float32Array(sides * rings);
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sides; s++) {
      const i = r * sides + s;
      positions.set([Math.sin(azimuth[s]!) * radius[r]!, y(r, s), -Math.cos(azimuth[s]!) * radius[r]!], i * 3);
      far[i] = metres[r]!;
    }
  }
  /** I triangoli di ogni spicchio, saltando lati e anelli a passi di `step`. */
  const weave = (step: number): number[][] => {
    const found = Array.from({ length: SLICES }, (): number[] => []);
    for (let r = 0; r < rings - 1; r += step) {
      const up = Math.min(step, rings - 1 - r) * sides;
      for (let s = 0; s < sides; s += step) {
        const i = r * sides + s;
        const next = r * sides + ((s + step) % sides);
        found[Math.floor((s / sides) * SLICES)]!.push(i, next, i + up, next, next + up, i + up);
      }
    }
    return found;
  };
  const fine = weave(1);
  const coarse = weave(2);
  const whole = new THREE.BufferGeometry();
  whole.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  whole.setAttribute('aFar', new THREE.BufferAttribute(far, 1));
  whole.setIndex(fine.flat());
  whole.computeVertexNormals();
  const slices = fine.map((index, k) => {
    const slice = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(whole.attributes)) slice.setAttribute(name, attribute);
    slice.setIndex([...index, ...coarse[k]!]);
    slice.setDrawRange(0, index.length);
    slice.boundingSphere = new THREE.Sphere().setFromPoints(index.map((i) => new THREE.Vector3().fromArray(positions, i * 3)));
    // A riposo il set si inclina di poco: la sfera deve tenerne conto.
    slice.boundingSphere.radius *= 1.15;
    return slice;
  });

  return {
    slices,
    coarsen(isCoarse) {
      slices.forEach((slice, k) => slice.setDrawRange(isCoarse ? fine[k]!.length : 0, (isCoarse ? coarse : fine)[k]!.length));
    },
    heightAt(x, z) {
      const r = Math.hypot(x, z);
      const a = Math.atan2(x, -z);
      const angle = a < azimuth[0]! ? a + Math.PI * 2 : a;
      let side = azimuth.findIndex((value) => value > angle) - 1;
      if (side < 0) side = sides - 1;
      const from = azimuth[side]!;
      const to = side === sides - 1 ? azimuth[0]! + Math.PI * 2 : azimuth[side + 1]!;
      const ring = Math.max(0, Math.min(rings - 2, radius.findIndex((value) => value > r) - 1));
      const ku = (angle - from) / (to - from);
      const kv = Math.min(1, (r - radius[ring]!) / (radius[ring + 1]! - radius[ring]!));
      const low = y(ring, side) * (1 - ku) + y(ring, side + 1) * ku;
      return low + (y(ring + 1, side) * (1 - ku) + y(ring + 1, side + 1) * ku - low) * kv;
    },
  };
}

export function groundMaterial(air: Aria): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  const at = positionLocal;
  const metres = varying(attribute<'float'>('aFar', 'float')) as unknown as FloatNode;
  // La griglia comprime le distanze, il disegno dei campi no: si ragiona sul posto vero. Le macchie crescono con la distanza a passi doppi,
  // sfumando da un passo all'altro: da vicino zolle, da lontano campi e cespugli.
  const real = normalize(at.xz).mul(metres).mul(SCALE);
  const octave = log2(max(metres.div(26), 1)).toVar();
  const step0 = exp2(floor(octave)).toVar();
  const blend = smoothstep(0, 1, fract(octave));
  const patch = (size: number): Vec4Node => air.trame.at(real.div(step0.mul(size)) as unknown as Vec2Node);
  const patches = (size: number): Vec4Node => mix(patch(size), patch(size * 2), blend) as unknown as Vec4Node;
  const wide = patches(17).toVar();
  const small = patches(3.1).toVar();
  const broad = wide.r.sub(0.5).mul(2.1).toVar();
  const fine = small.g.sub(0.5).mul(2).toVar();
  const meadow = mix(linear('#4a4a26'), linear('#8c6b32'), smoothstep(-0.35, 0.5, broad.add(fine.mul(0.4))));
  const straw = mix(meadow, linear('#b58d4c'), smoothstep(0.1, 0.7, broad.mul(0.7).add(fine.mul(0.5))));
  // I cespugli della macchia: chiazze scure che si schiacciano verso l'orizzonte.
  const bushes = smoothstep(0.56, 0.66, wide.b.mul(0.62).add(small.b.mul(0.38)).add(broad.mul(0.12))).mul(smoothstep(22, 60, metres));
  const soil = mix(straw, linear('#2a2218'), smoothstep(6, 26, metres).oneMinus().mul(0.55));
  // Di lontano e quasi di taglio la terra tra un ciuffo e l'altro non si vede mai: il prato è tutto punte, accese verso il sole.
  const carpet = smoothstep(3.4, 7.5, length(air.eyeNode.sub(at))).mul(smoothstep(30, 60, metres).oneMinus()).toVar();
  const tipped = mix(soil, straw.mul(glowThrough(air, 5).mul(0.7).add(0.55)), carpet);
  const color = mix(tipped, linear('#20251a'), bushes.mul(0.86));
  // L'erba stesa dalla mano o piegata dal fronte si vede anche nel terreno: chiara dove si corica verso il sole, scura dall'altra parte.
  const hand = air.touch(at.xz as unknown as Vec2Node);
  const { force, edge } = air.gustAt(at.xz as unknown as Vec2Node);
  const nap = dot(hand.mul(0.9).add(vec2(WIND.x, WIND.y).mul(force.mul(0.5))), normalize(air.sunNode.xz)).mul(0.75).add(1).sub(edge.mul(0.45));
  material.colorNode = vec4(color.mul(fine.mul(0.3).add(1)).mul(nap.clamp(0.35, 1.9)), 1);
  // Guardato dall'alto, o da lontano, il prato non è terra: è una distesa di punte, che prendono il sole quasi di faccia.
  const tips = normalize(mix(normalLocal, normalize(air.sunNode.add(vec3(0, 0.5, 0))), max(air.scatter as unknown as FloatNode, carpet).mul(0.75)));
  material.normalNode = transformNormalToView(tips) as unknown as Vec3Node;
  // La luce radente accende l'erba secca lontana anche dove il pendio è quasi di taglio.
  const sheen = glowThrough(air, 6).mul(smoothstep(20, 90, metres)).mul(bushes.mul(0.8).oneMinus()).mul(max(normalWorld.y, 0));
  material.emissiveNode = air.color.sun.mul(color).mul(sheen).mul(0.55).add(lampLight(air, vec3(0, 1, 0) as unknown as Vec3Node).mul(color)) as unknown as Vec3Node;
  // La griglia comprime le distanze oltre i cinquanta metri: la foschia conta quelle vere.
  material.fog = false;
  material.outputNode = vec4(air.haze(output.rgb as unknown as Vec3Node, metres), 1);
  return material;
}

// ------------------------------------------------------------------ erba

/** Quanto è fatto un ciuffo: da lontano bastano meno fili, che il programma dei vertici allarga. */
interface Detail {
  blades: number;
  /** Di quanto sono più larghi: quando sono meno, il ciuffo copre lo stesso pezzo di quadro. */
  width: number;
  /** Quote lungo il filo e lungo lo stelo, da terra alla punta. */
  blade: readonly number[];
  stem: readonly number[];
  /** Una spighetta ogni tante. */
  skip: number;
  /** Fili bassi sparsi attorno: guardando il campo dall'alto coprono la terra tra un ciuffo e l'altro. Da vicino non servono. */
  low: number;
}
const NEAR_DETAIL: Detail = { blades: 5, width: 1, blade: [0, 0.4, 0.75, 1], stem: [0, 0.45, 0.8, 1], skip: 1, low: 0 };
const FAR_DETAIL: Detail = { blades: 3, width: 1, blade: [0, 0.55, 1], stem: [0, 0.6, 1], skip: 2, low: 7 };
/** In fondo al campo un ciuffo è due fili e una spiga: conta che siano tanti. */
const TINY_DETAIL: Detail = { blades: 2, width: 1, blade: [0, 1], stem: [0, 1], skip: 4, low: 9 };
/** Dove lo sfocato è più largo dei fili resta solo quanto prato c'è, e di che colore. */
const MELTED_DETAIL: Detail = { blades: 3, width: 5 / 3, blade: [0, 1], stem: [0, 1], skip: 2, low: 0 };
/** Da che raggio dello sfocato, misurato sull'erba stessa: tre fili e mezzo. */
const MELTED = 0.025;
/** Oltre queste distanze dall'occhio una zolla è lontana, e poi in fondo. */
const FAR_AWAY = 4.4;
const FARTHEST = 6.6;
const SPIKELETS = 8;

/** Ciuffi per istanza: una zolla intera a ogni istanza, perché istanze piccole sprecano la scheda grafica e una zolla fuori campo si salta. */
const CLUMP = 50;

/** Una zolla di ciuffi, ognuno con i suoi fili e uno stelo con le spighette. `position` = (lato, quota 0-1, filo, tipo + 4 × ciuffo). */
function clumpGeometry(detail: Detail): THREE.InstancedBufferGeometry {
  const shape: number[] = [];
  const index: number[] = [];
  for (let tuft = 0; tuft < CLUMP; tuft++) {
    const strip = (blade: number, kind: number, rows: readonly number[], width = 1): void => {
      rows.forEach((t, r) => {
        const base = shape.length / 4;
        const tag = kind + tuft * 4;
        if (r === rows.length - 1) {
          shape.push(0, t, blade, tag);
          index.push(base - 2, base - 1, base);
          return;
        }
        shape.push(-width, t, blade, tag, width, t, blade, tag);
        if (r > 0) index.push(base - 2, base - 1, base, base - 1, base + 1, base);
      });
    };
    for (let b = 0; b < detail.blades; b++) strip(b, 0, detail.blade, detail.width);
    strip(NEAR_DETAIL.blades, 1, detail.stem);
    for (let b = 1; b <= detail.low; b++) strip(NEAR_DETAIL.blades + b, 3, [0, 1]);
    for (let s = 0; s < SPIKELETS; s += detail.skip) {
      const base = shape.length / 4;
      const t = 0.68 + (0.3 * s) / (SPIKELETS - 1);
      for (const corner of [0, 1, 2, 3]) shape.push(corner, t, s, 2 + tuft * 4);
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(shape, 4));
  geometry.setIndex(index);
  return geometry;
}

const hash = (n: FloatNode): FloatNode => fract(sin(n.mul(12.9898)).mul(43758.547)) as unknown as FloatNode;

/** Fin dove arriva un ciuffo oltre il suo punto, anche piegato dal vento. */
const REACH = 0.5;
/** Quanto si spargono i fili bassi. */
const PATCH = 0.3;

type Vec2 = readonly [x: number, z: number];
/** Il pezzo di prato tra l'albero e la macchina da presa. */
const STAGE: { reach: number; center: Vec2 } = { reach: 4.6, center: [-0.5, 2.5] };

/** Mette in fila i ciuffi zolla per zolla, tagliando ogni volta sul lato più lungo: ognuna copre un pezzo di prato. */
function byClump(tufts: number[], root: Float32Array): number[] {
  if (tufts.length <= CLUMP) return tufts;
  const span = (k: number): number => {
    const values = tufts.map((i) => root[i * 4 + k]!);
    return Math.max(...values) - Math.min(...values);
  };
  const side = span(0) > span(2) ? 0 : 2;
  tufts.sort((a, b) => root[a * 4 + side]! - root[b * 4 + side]!);
  const half = Math.ceil(tufts.length / CLUMP / 2) * CLUMP;
  return [...byClump(tufts.slice(0, half), root), ...byClump(tufts.slice(half), root)];
}

export interface Grass {
  /** Le zolle vicine, quelle lontane, quelle in fondo e quelle sfocate. */
  meshes: THREE.Mesh[];
  /**
   * Disegna solo le zolle inquadrate, più semplici se sono lontane o sfocate. Campo visivo e occhio vanno dati nelle coordinate del set;
   * `melt` dice il raggio dello sfocato su ciò che sta a una certa distanza.
   */
  cull(frustum: THREE.Frustum, eye: THREE.Vector3, melt: (away: number) => number): void;
  dispose(): void;
}

export function buildGrass(air: Aria, ground: Ground, clumps: number): Grass {
  const count = clumps * CLUMP;
  let seed = 77;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const root = new Float32Array(count * 4);
  const kind = new Float32Array(count * 4);
  const slope = new Float32Array(count * 4);
  /** Un punto a caso in un cerchio, più fitto verso il centro. */
  const spot = (reach: number, center: Vec2): Vec2 => {
    const r = reach * random() ** 0.58;
    const a = random() * Math.PI * 2;
    return [Math.cos(a) * r + center[0], Math.sin(a) * r + center[1]];
  };
  for (let i = 0; i < count; i++) {
    // Un terzo tra l'albero e la macchina da presa, dove si guarda; il resto su tutto il campo, più rado dove il primo c'è già.
    const isStage = i % 3 === 0;
    let [x, z] = isStage ? spot(STAGE.reach, STAGE.center) : spot(9.4, [-0.6, 0.6]);
    while (!isStage && random() < 0.7 && Math.hypot(x - STAGE.center[0], z - STAGE.center[1]) < STAGE.reach * 0.75) [x, z] = spot(9.4, [-0.6, 0.6]);
    const nearTree = Math.hypot(x - FOOT.x, z - FOOT.z);
    const nearOat = Math.hypot(x - STALK.x, z - STALK.z);
    // Attorno al tronco e alla spiga l'erba resta bassa, così il soggetto si legge.
    const room = Math.min(1, 0.35 + nearTree * 0.5) * Math.min(1, 0.4 + nearOat * 0.7);
    const y = ground.heightAt(x, z);
    root.set([x, y - 0.015, z, random()], i * 4);
    slope.set([(ground.heightAt(x + PATCH, z) - y) / PATCH, (ground.heightAt(x, z + PATCH) - y) / PATCH], i * 4);
    kind.set([random() * Math.PI * 2, (0.13 + random() * 0.13) * room, random(), random() < 0.42 ? 1 : 0], i * 4);
  }
  const levels = [NEAR_DETAIL, FAR_DETAIL, TINY_DETAIL, MELTED_DETAIL].map((detail): Level => {
    const geometry = clumpGeometry(detail);
    geometry.instanceCount = clumps;
    const shown = new THREE.InstancedBufferAttribute(new Float32Array(clumps), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aZolla', shown);
    return { geometry, shown, count: 0, isChanged: false };
  });
  // Posizione, carattere e pendio di ogni ciuffo stanno in una tabella: tre righe per zolla, una colonna per ciuffo.
  const rows = [root, kind, slope];
  const table = new Float32Array(count * 4 * rows.length);
  const order = byClump(Array.from({ length: count }, (_, i) => i), root);
  const bounds = Array.from({ length: clumps }, (_, clump) => {
    const tufts = order.slice(clump * CLUMP, (clump + 1) * CLUMP);
    tufts.forEach((tuft, column) =>
      rows.forEach((row, r) => table.set(row.subarray(tuft * 4, tuft * 4 + 4), ((clump * rows.length + r) * CLUMP + column) * 4)));
    const sphere = new THREE.Sphere().setFromPoints(tufts.map((tuft) => new THREE.Vector3().fromArray(root, tuft * 4)));
    sphere.radius += REACH;
    return sphere;
  });
  const plan = new THREE.DataTexture(table, CLUMP, clumps * rows.length, THREE.RGBAFormat, THREE.FloatType);
  plan.needsUpdate = true;

  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const vTone = varying(vec4(0), 'vErba') as unknown as Vec4Node;

  material.positionNode = Fn(() => {
    const shape = attribute<'vec4'>('position', 'vec4');
    const tuft = floor(shape.w.div(4).add(0.01)).toVar();
    const part = shape.w.sub(tuft.mul(4)).toVar();
    const row = int(attribute<'float'>('aZolla', 'float')).mul(rows.length);
    const iRoot = textureLoad(plan, ivec2(int(tuft), row)).toVar();
    const iKind = textureLoad(plan, ivec2(int(tuft), row.add(1))).toVar();
    const iSlope = textureLoad(plan, ivec2(int(tuft), row.add(2))).toVar();
    const isLow = step(2.5, part).toVar();
    const isHead = step(1.5, part).sub(isLow).toVar();
    const isStem = step(0.5, part).sub(isLow).toVar();
    const id = iRoot.w.mul(91.7).add(shape.z.mul(isHead.oneMinus()).mul(7.31)).toVar();
    const h1 = hash(id as unknown as FloatNode).toVar();
    const h2 = hash(id.add(3.7) as unknown as FloatNode).toVar();
    const azimuth = iKind.x.add(shape.z.mul(isHead.oneMinus()).mul(2.4)).add(h1);
    const lean = vec2(cos(azimuth), sin(azimuth)).toVar();
    const from = lean.mul(h2.sqrt()).mul(mix(mix(0.19, 0.057, isStem), PATCH, isLow)).toVar();
    const base = iRoot.xyz.add(vec3(from.x, dot(from, iSlope.xy), from.y)).toVar();
    const { force, recoil, edge } = air.gustAt(base.xz as unknown as Vec2Node);

    const height = mix(iKind.y.mul(mix(h1.mul(0.5).add(0.6), 1.5, isStem)), h1.mul(0.04).add(0.035), isLow).toVar();
    const t = shape.y;
    const breeze = sin(air.timeNode.mul(1.5).add(base.x.mul(1.1)).sub(base.z.mul(1.5)).add(h2.mul(3))).mul(0.09);
    const flutter = sin(air.timeNode.mul(h1.mul(9).add(26)).add(h2.mul(40))).mul(force).mul(0.13);
    const push = force.mul(h2.mul(0.25).add(0.95)).sub(recoil).add(breeze).add(flutter);
    const hand = air.touch(base.xz as unknown as Vec2Node).toVar();
    const bend = lean.mul(mix(h2.mul(0.7).add(0.25), 0.22, isStem)).add(vec2(WIND.x, WIND.y).mul(push)).add(hand.mul(2.1)).toVar();
    const angle = length(bend).max(1e-3).toVar();
    const dir = bend.div(angle);
    const curl = angle.mul(t).mul(0.75).min(1.45);
    const along = vec3(dir.x.mul(sin(curl)), cos(curl), dir.y.mul(sin(curl)));
    const spot = base.add(along.mul(height.mul(t))).toVar();

    // Il filo guarda sempre un po' verso la camera; da lontano si allarga, così il prato non si buca.
    const toEye = air.eyeNode.sub(spot).toVar();
    const distance = length(toEye).toVar();
    const across = normalize(cross(along, toEye));
    const wide = smoothstep(4, 12, distance).mul(1.9).add(1);
    const half = mix(h2.mul(0.004).add(0.0055).mul(t.oneMinus().pow(0.6)).mul(wide).mul(isLow.mul(0.5).add(1)), 0.0022, isStem);
    const blade = spot.add(across.mul(shape.x.mul(half)));

    // Spighette: rombi appesi, alternati ai due lati dello stelo.
    const side = mix(-1, 1, step(0.5, fract(shape.z.mul(0.5))));
    const corner = shape.x;
    // Verso la punta si fanno più corte e si stringono allo stelo, che così finisce in una spiga e non in una scala.
    const luck = hash(id.add(shape.z.mul(3.1)) as unknown as FloatNode).toVar();
    const taper = shape.z.div(SPIKELETS - 1).mul(-0.55).add(1).mul(luck.mul(0.5).add(0.75)).toVar();
    const long = float(0.036).mul(taper).mul(wide.mul(0.45).add(0.55));
    const splay = side.mul(taper).toVar();
    const hang = across
      .mul(splay.mul(0.0085).add(cornerX(corner as unknown as FloatNode).mul(long).mul(0.2)))
      .add(along.mul(cornerY(corner as unknown as FloatNode).mul(long)))
      // Ognuna pende a modo suo: tutte allo stesso angolo, su uno stelo coricato, sembrano i denti di un pettine.
      .add(across.mul(cornerY(corner as unknown as FloatNode).mul(long).mul(splay).mul(fract(luck.mul(17.3)).mul(0.75).add(0.05))))
      .add(along.mul(fract(luck.mul(41.7)).sub(0.5).mul(0.016)));
    const head = spot.add(hang);

    // Gli steli mancano in più di metà dei ciuffi, e davanti all'obiettivo l'erba si toglie.
    const alive = mix(1, iKind.w, isStem).mul(smoothstep(0.7, 1.7, distance));
    // Davanti all'obiettivo l'erba scende nell'ombra e fa da cornice; la luce comincia più in là.
    const near = smoothstep(0.2, 0.92, distance.div(length(air.eyeNode.sub(vec3(FOOT.x, FOOT.y, FOOT.z))))).mul(0.86).add(0.14);
    const lightUp = t.mul(mix(mix(1, 0.85, isHead), 0.55, isLow)).add(isHead.mul(0.3));
    const laid = force.add(length(hand).mul(1.35)).sub(edge.mul(1.7));
    vTone.assign(vec4(lightUp, iKind.z, max(isStem, isHead).add(near.mul(0.999)), laid));
    return mix(base, mix(blade, head, isHead), alive);
  })() as unknown as Vec3Node;

  // Ogni filo riceve la luce come se la lasciasse passare: la normale guarda il sole e l'ombra dell'albero resta quella vera.
  const toSun = vec3(0, 0.35, 0).add(air.sunNode);
  material.normalNode = transformNormalToView(normalize(toSun)) as unknown as Vec3Node;
  const t = vTone.x;
  const dry = vTone.y;
  const isGold = floor(vTone.z);
  const near = fract(vTone.z);
  const low = mix(linear('#262e16'), linear('#4a4a26'), dry.mul(0.6));
  const high = mix(mix(linear('#6b6a3a'), linear('#a8894a'), smoothstep(0.35, 1, dry)), linear('#d9a441'), isGold.mul(0.6));
  const tone = mix(low, high, smoothstep(0.05, 0.95, t));
  // Dall'alto si vede anche il piede dei fili: lì la luce arriva solo se l'inquadratura la fa passare.
  const floorLight = mix(float(0.08), 0.5, air.scatter as unknown as FloatNode);
  const through = glowThrough(air, 6).mul(1.25).add(0.24).mul(mix(floorLight, 1, smoothstep(0, 0.85, t))).mul(near);
  // Il fronte passa scuro e si lascia dietro una fascia dorata, come nella ripresa.
  const wave = vTone.w;
  material.colorNode = vec4(tone.mul(through).mul(wave.mul(0.62).add(1)), 1);
  const lamp = lampLight(air, vec3(0, 1, 0) as unknown as Vec3Node).mul(1.6);
  // Dove l'inquadratura guarda il campo dall'alto anche l'erba in ombra prende il viola del cielo: senza, l'ombra del tronco è un buco.
  const shade = air.color.ambient.mul((air.scatter as unknown as FloatNode).mul(1.3).add(0.35));
  material.emissiveNode = shade.add(lamp).mul(tone).mul(smoothstep(0, 0.7, t)) as unknown as Vec3Node;
  const meshes = levels.map(({ geometry }) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  });
  return {
    meshes,
    cull(frustum, eye, melt) {
      for (const level of levels) {
        level.count = 0;
        level.isChanged = false;
      }
      for (let clump = 0; clump < clumps; clump++) {
        const sphere = bounds[clump]!;
        if (!frustum.intersectsSphere(sphere)) continue;
        const away = eye.distanceTo(sphere.center);
        const level = levels[melt(away) > MELTED ? 3 : away > FARTHEST ? 2 : away > FAR_AWAY ? 1 : 0]!;
        if (level.shown.array[level.count] !== clump) level.isChanged = true;
        level.shown.array[level.count++] = clump;
      }
      for (const { geometry, shown, count, isChanged } of levels) {
        geometry.instanceCount = count;
        if (isChanged) shown.needsUpdate = true;
      }
    },
    dispose() {
      for (const { geometry } of levels) geometry.dispose();
      material.dispose();
      plan.dispose();
    },
  };
}

interface Level {
  geometry: THREE.InstancedBufferGeometry;
  /** Le zolle da disegnare, in fila. */
  shown: THREE.InstancedBufferAttribute;
  count: number;
  isChanged: boolean;
}

/** I quattro angoli del rombo: cima, destra, punta, sinistra. */
const cornerX = (c: FloatNode): FloatNode => step(0.5, c).mul(step(c, 1.5)).sub(step(2.5, c)) as unknown as FloatNode;
const cornerY = (c: FloatNode): FloatNode => step(0.5, c).mul(0.42).add(step(1.5, c).mul(0.58)).sub(step(2.5, c).mul(0.58)) as unknown as FloatNode;

