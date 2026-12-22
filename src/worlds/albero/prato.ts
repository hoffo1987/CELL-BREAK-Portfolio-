import * as THREE from 'three/webgpu';
import { attribute, cos, cross, float, floor, Fn, fract, int, ivec2, length, max, mix, mx_noise_float, normalize, normalWorld, output, positionLocal, sin, smoothstep, step, textureLoad, transformNormalToView, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, glowThrough, linear } from './aria';
import { FOOT, STALK, WIND } from './ripresa';

/** Il terreno dell'originale, campionato una volta su una griglia polare, e l'erba piantata sopra. */

export interface Ground {
  geometry: THREE.BufferGeometry;
  heightAt(x: number, z: number): number;
}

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
  const index: number[] = [];
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sides; s++) {
      const i = r * sides + s;
      positions.set([Math.sin(azimuth[s]!) * radius[r]!, y(r, s), -Math.cos(azimuth[s]!) * radius[r]!], i * 3);
      far[i] = metres[r]!;
      if (r === rings - 1) continue;
      const next = r * sides + ((s + 1) % sides);
      index.push(i, next, i + sides, next, next + sides, i + sides);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aFar', new THREE.BufferAttribute(far, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();

  return {
    geometry,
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
  // Le macchie crescono con la distanza: da vicino zolle, da lontano campi e cespugli.
  const scale = max(metres.div(34), 1);
  const spot = at.xz.div(scale);
  const broad = mx_noise_float(vec3(spot.mul(0.55), 1.7)).toVar();
  const fine = mx_noise_float(vec3(spot.mul(vec2(3.1, 4.4)), 6.1)).toVar();
  const meadow = mix(linear('#4a4a26'), linear('#8c6b32'), smoothstep(-0.35, 0.5, broad.add(fine.mul(0.4))));
  const straw = mix(meadow, linear('#b58d4c'), smoothstep(0.1, 0.7, broad.mul(0.7).add(fine.mul(0.5))));
  // I cespugli della macchia: chiazze scure che si schiacciano verso l'orizzonte.
  const bushes = smoothstep(0.3, 0.46, mx_noise_float(vec3(at.x.mul(1.1).div(scale), at.z.mul(0.62).div(scale), 3.3)).add(fine.mul(0.22))).mul(smoothstep(22, 60, metres));
  const soil = mix(straw, linear('#2a2218'), smoothstep(6, 26, metres).oneMinus().mul(0.55));
  const color = mix(soil, linear('#20251a'), bushes.mul(0.86));
  material.colorNode = vec4(color.mul(fine.mul(0.3).add(1)), 1);
  // La luce radente accende l'erba secca lontana anche dove il pendio è quasi di taglio.
  const sheen = glowThrough(air, 6).mul(smoothstep(20, 90, metres)).mul(bushes.mul(0.8).oneMinus()).mul(max(normalWorld.y, 0));
  material.emissiveNode = air.color.sun.mul(color).mul(sheen).mul(0.55) as unknown as Vec3Node;
  // La griglia comprime le distanze oltre i cinquanta metri: la foschia conta quelle vere.
  material.fog = false;
  material.outputNode = vec4(air.haze(output.rgb as unknown as Vec3Node, metres), 1);
  return material;
}

// ------------------------------------------------------------------ erba

const BLADES = 5;
const SPIKELETS = 8;

/** Ciuffi per istanza: una zolla intera a ogni istanza, perché istanze piccole sprecano la scheda grafica e una zolla fuori campo si salta. */
const CLUMP = 50;

/** Una zolla di ciuffi, ognuno con cinque fili e uno stelo con le spighette. `aShape` = (lato, quota 0-1, filo, tipo + 4 × ciuffo). */
function clumpGeometry(): THREE.InstancedBufferGeometry {
  const shape: number[] = [];
  const index: number[] = [];
  for (let tuft = 0; tuft < CLUMP; tuft++) {
    const strip = (blade: number, kind: number, rows: readonly number[]): void => {
      rows.forEach((t, r) => {
        const base = shape.length / 4;
        const tag = kind + tuft * 4;
        if (r === rows.length - 1) {
          shape.push(0, t, blade, tag);
          index.push(base - 2, base - 1, base);
          return;
        }
        shape.push(-1, t, blade, tag, 1, t, blade, tag);
        if (r > 0) index.push(base - 2, base - 1, base, base - 1, base + 1, base);
      });
    };
    for (let b = 0; b < BLADES; b++) strip(b, 0, [0, 0.4, 0.75, 1]);
    strip(BLADES, 1, [0, 0.45, 0.8, 1]);
    for (let s = 0; s < SPIKELETS; s++) {
      const base = shape.length / 4;
      const t = 0.62 + (0.38 * s) / (SPIKELETS - 1);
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
  mesh: THREE.Mesh;
  /** Disegna solo le zolle inquadrate. Il campo visivo va dato nelle coordinate del set. */
  cull(frustum: THREE.Frustum): void;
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
  for (let i = 0; i < count; i++) {
    const r = 9.6 * random() ** 0.56;
    const a = random() * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const nearTree = Math.hypot(x - FOOT.x, z - FOOT.z);
    const nearOat = Math.hypot(x - STALK.x, z - STALK.z);
    // Attorno al tronco e alla spiga l'erba resta bassa, così il soggetto si legge.
    const room = Math.min(1, 0.35 + nearTree * 0.5) * Math.min(1, 0.4 + nearOat * 0.7);
    root.set([x, ground.heightAt(x, z) - 0.015, z, random()], i * 4);
    kind.set([random() * Math.PI * 2, (0.13 + random() * 0.13) * room, random(), random() < 0.42 ? 1 : 0], i * 4);
  }
  const geometry = clumpGeometry();
  geometry.instanceCount = clumps;
  const shown = new THREE.InstancedBufferAttribute(new Float32Array(clumps), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aZolla', shown);
  // Posizione e carattere di ogni ciuffo stanno in una tabella: due righe per zolla, una colonna per ciuffo.
  const table = new Float32Array(count * 8);
  const order = byClump(Array.from({ length: count }, (_, i) => i), root);
  const bounds = Array.from({ length: clumps }, (_, clump) => {
    const tufts = order.slice(clump * CLUMP, (clump + 1) * CLUMP);
    tufts.forEach((tuft, column) => {
      const to = (clump * 2 * CLUMP + column) * 4;
      table.set(root.subarray(tuft * 4, tuft * 4 + 4), to);
      table.set(kind.subarray(tuft * 4, tuft * 4 + 4), to + CLUMP * 4);
    });
    const sphere = new THREE.Sphere().setFromPoints(tufts.map((tuft) => new THREE.Vector3().fromArray(root, tuft * 4)));
    sphere.radius += REACH;
    return sphere;
  });
  const plan = new THREE.DataTexture(table, CLUMP, clumps * 2, THREE.RGBAFormat, THREE.FloatType);
  plan.needsUpdate = true;

  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const vTone = varying(vec4(0), 'vErba') as unknown as Vec4Node;

  material.positionNode = Fn(() => {
    const shape = attribute<'vec4'>('position', 'vec4');
    const tuft = floor(shape.w.div(4).add(0.01)).toVar();
    const part = shape.w.sub(tuft.mul(4)).toVar();
    const row = int(attribute<'float'>('aZolla', 'float')).mul(2);
    const iRoot = textureLoad(plan, ivec2(int(tuft), row)).toVar();
    const iKind = textureLoad(plan, ivec2(int(tuft), row.add(1))).toVar();
    const isHead = step(1.5, part).toVar();
    const isStem = step(0.5, part).toVar();
    const id = iRoot.w.mul(91.7).add(shape.z.mul(isHead.oneMinus()).mul(7.31)).toVar();
    const h1 = hash(id as unknown as FloatNode).toVar();
    const h2 = hash(id.add(3.7) as unknown as FloatNode).toVar();
    const azimuth = iKind.x.add(shape.z.mul(isHead.oneMinus()).mul(2.4)).add(h1);
    const lean = vec2(cos(azimuth), sin(azimuth)).toVar();
    const spread = h2.sqrt().mul(0.19).mul(mix(1, 0.3, isStem));
    const base = iRoot.xyz.add(vec3(lean.x.mul(spread), 0, lean.y.mul(spread))).toVar();
    const { force, recoil } = air.gustAt(base.xz as unknown as Vec2Node);

    const height = iKind.y.mul(mix(h1.mul(0.5).add(0.6), 1.5, isStem)).toVar();
    const t = shape.y;
    const breeze = sin(air.timeNode.mul(1.5).add(base.x.mul(1.1)).sub(base.z.mul(1.5)).add(h2.mul(3))).mul(0.09);
    const flutter = sin(air.timeNode.mul(h1.mul(9).add(26)).add(h2.mul(40))).mul(force).mul(0.13);
    const push = force.mul(h2.mul(0.25).add(0.95)).sub(recoil).add(breeze).add(flutter);
    const bend = lean.mul(mix(h2.mul(0.7).add(0.25), 0.22, isStem)).add(vec2(WIND.x, WIND.y).mul(push)).toVar();
    const angle = length(bend).max(1e-3).toVar();
    const dir = bend.div(angle);
    const curl = angle.mul(t).mul(0.75).min(1.45);
    const along = vec3(dir.x.mul(sin(curl)), cos(curl), dir.y.mul(sin(curl)));
    const spot = base.add(along.mul(height.mul(t))).toVar();

    // Il filo guarda sempre un po' verso la camera; da lontano si allarga, così il prato non si buca.
    const toEye = air.eyeNode.sub(spot).toVar();
    const distance = length(toEye).toVar();
    const across = normalize(cross(along, toEye));
    const wide = smoothstep(4, 13, distance).mul(1.8).add(1);
    const half = mix(h2.mul(0.004).add(0.0055).mul(t.oneMinus().pow(0.6)).mul(wide), 0.0022, isStem);
    const blade = spot.add(across.mul(shape.x.mul(half)));

    // Spighette: rombi appesi, alternati ai due lati dello stelo.
    const side = mix(-1, 1, step(0.5, fract(shape.z.mul(0.5))));
    const corner = shape.x;
    const long = float(0.027).mul(wide.mul(0.5).add(0.5));
    const hang = across.mul(side.mul(0.019).add(cornerX(corner as unknown as FloatNode).mul(long).mul(0.24))).add(vec3(0, cornerY(corner as unknown as FloatNode).mul(long).negate(), 0));
    const head = spot.add(hang);

    // Gli steli mancano in più di metà dei ciuffi, e davanti all'obiettivo l'erba si toglie.
    const alive = mix(1, iKind.w, isStem).mul(smoothstep(0.7, 1.7, distance));
    // Davanti all'obiettivo l'erba scende nell'ombra e fa da cornice; la luce comincia più in là.
    const near = smoothstep(0.2, 0.92, distance.div(length(air.eyeNode.sub(vec3(FOOT.x, FOOT.y, FOOT.z))))).mul(0.86).add(0.14);
    vTone.assign(vec4(t.mul(mix(1, 0.85, isHead)).add(isHead.mul(0.3)), iKind.z, max(isStem, isHead).add(near.mul(0.999)), force));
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
  const through = glowThrough(air, 6).mul(1.25).add(0.24).mul(smoothstep(0, 0.85, t).mul(0.92).add(0.08)).mul(near);
  // Il fronte passa scuro e si lascia dietro una fascia dorata, come nella ripresa.
  const wave = vTone.w;
  material.colorNode = vec4(tone.mul(through).mul(wave.mul(0.55).add(1)), 1);
  material.emissiveNode = air.color.ambient.mul(tone).mul(smoothstep(0, 0.7, t)).mul(0.35) as unknown as Vec3Node;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return {
    mesh,
    cull(frustum) {
      let count = 0;
      let isChanged = false;
      for (let clump = 0; clump < clumps; clump++) {
        if (!frustum.intersectsSphere(bounds[clump]!)) continue;
        if (shown.array[count] !== clump) isChanged = true;
        shown.array[count++] = clump;
      }
      geometry.instanceCount = count;
      if (isChanged) shown.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      plan.dispose();
    },
  };
}

/** I quattro angoli del rombo: cima, destra, punta, sinistra. */
const cornerX = (c: FloatNode): FloatNode => step(0.5, c).mul(step(c, 1.5)).sub(step(2.5, c)) as unknown as FloatNode;
const cornerY = (c: FloatNode): FloatNode => step(0.5, c).mul(0.42).add(step(1.5, c).mul(0.58)).sub(step(2.5, c).mul(0.58)) as unknown as FloatNode;

