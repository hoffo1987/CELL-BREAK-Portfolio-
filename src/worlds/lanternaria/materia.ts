import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, float, max, mix, pow, sin, step, varying, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { ModelPart } from '../../engine/models';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';

/**
 * Officina del mondo: tanti pezzi piccoli diventano una geometria sola, con colore e materia scritti nei vertici.
 * Così un carro, un ponte e trenta sassi costano una chiamata di disegno.
 */

/** Di che cosa è fatta una superficie. `acceso` è luce propria. */
const KINDS = { terra: 0, legno: 0.2, ottone: 0.4, lucido: 0.6, acceso: 1 } as const;
export type Kind = keyof typeof KINDS;

type Triple = readonly [number, number, number];

export interface Place {
  at?: Triple;
  rot?: Triple;
  scale?: Triple | number;
  kind?: Kind;
}

const matrix = new THREE.Matrix4();
const euler = new THREE.Euler();
const spin = new THREE.Quaternion();
const from = new THREE.Vector3();
const size = new THREE.Vector3();
const tone = new THREE.Color();

function placed({ at = [0, 0, 0], rot = [0, 0, 0], scale = 1 }: Place): THREE.Matrix4 {
  const [sx, sy, sz] = typeof scale === 'number' ? [scale, scale, scale] : scale;
  return matrix.compose(from.set(at[0], at[1], at[2]), spin.setFromEuler(euler.set(rot[0], rot[1], rot[2])), size.set(sx, sy, sz));
}

export class Bench {
  private readonly pieces: THREE.BufferGeometry[] = [];
  /** Dove finiscono i pezzi che seguono: per montare una cosa attorno alla sua origine e poi posarla. */
  private readonly base = new THREE.Matrix4();
  /** Per ciò che nasce un pezzo alla volta: il punto da cui cresce e quando, 0-1. Finisce in `aSeat`. */
  private birth: readonly [x: number, y: number, z: number, born: number] | null = null;

  /** Da qui in poi tutto è riferito a questo posto. */
  at(place: Place = {}): this {
    this.base.copy(placed(place));
    return this;
  }

  /** I pezzi che seguono nascono da qui. */
  seat(x: number, y: number, z: number, born: number): this {
    this.birth = [x, y, z, born];
    return this;
  }

  /** La geometria è di chi lavora qui: dopo non si riusa. */
  add(geometry: THREE.BufferGeometry, color: string, place: Place = {}): this {
    tone.set(color).convertLinearToSRGB();
    const { r, g, b } = tone;
    return this.weld(geometry, place, () => [r, g, b]);
  }

  /** Un pezzo del borgo: il suo colore sta nelle uv, a 24 bit. */
  addModel(part: ModelPart, place: Place = {}, recolor: (rgb: [number, number, number], y: number) => [number, number, number] = (rgb) => rgb): this {
    for (const source of part.values()) {
      const uv = source.getAttribute('uv');
      const position = source.getAttribute('position');
      const index = source.index;
      this.weld(source.clone(), place, (i) => {
        const v = index ? index.getX(i) : i;
        const high = Math.round(uv.getX(v) * 65535);
        return recolor([(high >> 8) / 255, (high & 255) / 255, Math.round(uv.getY(v) * 65535) / 255], position.getY(v));
      });
    }
    return this;
  }

  finish(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.pieces, false);
    for (const piece of this.pieces) piece.dispose();
    this.pieces.length = 0;
    return merged;
  }

  /** Come `add`, ma ogni vertice sceglie il suo colore (sRGB, 0-1). */
  weld(source: THREE.BufferGeometry, place: Place, colorOf: (vertex: number) => readonly [number, number, number]): this {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    geometry.applyMatrix4(placed(place)).applyMatrix4(this.base);
    for (const name of Object.keys(geometry.attributes)) if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name);
    const { count } = geometry.getAttribute('position');
    const tint = new Uint8Array(count * 4);
    const kind = Math.round(KINDS[place.kind ?? 'terra'] * 255);
    for (let i = 0; i < count; i++) {
      const [r, g, b] = colorOf(i);
      tint[i * 4] = Math.round(r * 255);
      tint[i * 4 + 1] = Math.round(g * 255);
      tint[i * 4 + 2] = Math.round(b * 255);
      tint[i * 4 + 3] = kind;
    }
    geometry.setAttribute('aTint', new THREE.BufferAttribute(tint, 4, true));
    if (this.birth) {
      const seat = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) seat.set(this.birth, i * 4);
      geometry.setAttribute('aSeat', new THREE.BufferAttribute(seat, 4));
    }
    this.pieces.push(geometry);
    return this;
  }
}

const raw = attribute<'vec4'>('aTint', 'vec4');
/** Colore lineare scritto nei vertici. */
export const tint = varying(pow(raw.rgb, vec3(2.2))) as unknown as Vec3Node;
const code = varying(raw.w) as unknown as FloatNode;
const isKind = (kind: Kind): FloatNode => step(KINDS[kind] - 0.1, code).mul(step(code, KINDS[kind] + 0.1)) as unknown as FloatNode;
/** 1 dove la superficie fa luce da sola. */
export const isBright = isKind('acceso');
/** 1 sull'acqua e sulle cose bagnate. */
export const isWet = isKind('lucido');

/** La materia dei pezzi montati qui, sotto le luci vere del mondo. `power` è quanto fanno luce le parti accese. */
export function paintedMaterial(power: FloatNode = float(2.4) as unknown as FloatNode): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial();
  const wood = isKind('legno');
  const brass = isKind('ottone');
  // La vena segue la forma del pezzo e non la posizione nel mondo, altrimenti scorrerebbe quando il tavolo gira.
  const at = attribute<'vec3'>('position', 'vec3');
  const grain = varying(at) as unknown as Vec3Node;
  const vein = sin(grain.y.mul(46).add(sin(grain.x.mul(9)).mul(2.2)).add(sin(grain.z.mul(11)).mul(2))).mul(0.09).add(1);
  material.colorNode = vec4(tint.mul(mix(1, vein, wood)).mul(isBright.oneMinus()), 1);
  material.roughnessNode = mix(float(0.92), 0.55, wood).sub(brass.mul(0.6)).sub(isWet.mul(0.7)).max(0.12) as unknown as FloatNode;
  material.metalnessNode = brass.mul(0.92) as unknown as FloatNode;
  material.emissiveNode = tint.mul(isBright).mul(max(power, 0)) as unknown as Vec3Node;
  return material;
}

/**
 * Quanto è di metallo un colore delle miniature, e se è oro. Chi le dipinge ha due barattoli metallici, acciaio e oro:
 * si riconoscono dalla tinta, perché il modello dà solo quella. Il colore arriva lineare, il confronto si fa su com'è scritto.
 */
export function metalOf(color: Vec3Node): { metal: FloatNode; steel: FloatNode } {
  const c = pow(color, vec3(1 / 2.2));
  const cold = c.z.sub(c.x);
  const steel = step(0.02, cold).mul(step(cold, 0.15)) as unknown as FloatNode;
  const gold = step(0.46, cold.negate()).mul(step(c.x.mul(0.74), c.y));
  return { metal: steel.mul(0.72).add(gold.mul(0.85)) as unknown as FloatNode, steel };
}

/** Un passo verso 1 se è chiamato, verso 0 se no. */
export const advance = (value: number, isCalled: boolean, step: number): number => (isCalled ? Math.min(1, value + step) : Math.max(0, value - step));

/** Da 0 a 1 partendo e arrivando piano. */
export const smooth = (t: number): number => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/** Numeri casuali sempre uguali: il mondo non deve cambiare a ogni apertura. */
export function mulberry(start: number): () => number {
  let state = start;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Una scatola con gli spigoli tagliati: 44 triangoli contro i 300 di quella arrotondata della base.
 * Qui di scatole ce ne sono centinaia, larghe pochi pixel, e la lanterna le ridisegna tutte per le ombre.
 */
export function box(w: number, h: number, d: number, bevel: number): THREE.BufferGeometry {
  if (bevel <= 0) return new THREE.BoxGeometry(w, h, d);
  const cut = Math.min(bevel, w / 2.01, h / 2.01, d / 2.01) * 0.75;
  const outer: Triple = [w / 2, h / 2, d / 2];
  const inner: Triple = [outer[0] - cut, outer[1] - cut, outer[2] - cut];
  const points: number[] = [];
  const quad = (a: Triple, b: Triple, c: Triple, e: Triple): void => {
    points.push(...a, ...b, ...c, ...a, ...c, ...e);
  };
  for (let axis = 0; axis < 3; axis++) {
    const [second, third] = [(axis + 1) % 3, (axis + 2) % 3];
    const put = (main: number, u: number, v: number): Triple => {
      const point: [number, number, number] = [0, 0, 0];
      point[axis] = main;
      point[second] = u;
      point[third] = v;
      return point;
    };
    const [far, long] = [outer[axis]!, inner[axis]!];
    const [u, v] = [inner[second]!, inner[third]!];
    for (const side of [1, -1]) {
      const face = [put(side * far, -u, -v), put(side * far, u, -v), put(side * far, u, v), put(side * far, -u, v)] as const;
      if (side > 0) quad(...face);
      else quad(face[3], face[2], face[1], face[0]);
    }
    // Gli spigoli paralleli a questo asse.
    for (const su of [1, -1]) {
      for (const sv of [1, -1]) {
        const [high, wide] = [su * outer[second]!, sv * outer[third]!];
        const edge = [put(-long, high, sv * v), put(long, high, sv * v), put(long, su * u, wide), put(-long, su * u, wide)] as const;
        if (su * sv < 0) quad(...edge);
        else quad(edge[3], edge[2], edge[1], edge[0]);
      }
    }
  }
  for (const x of [1, -1]) {
    for (const y of [1, -1]) {
      for (const z of [1, -1]) {
        const corner: Triple[] = [[x * outer[0], y * inner[1], z * inner[2]], [x * inner[0], y * outer[1], z * inner[2]], [x * inner[0], y * inner[1], z * outer[2]]];
        if (x * y * z < 0) corner.reverse();
        points.push(...corner.flat());
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return geometry;
}
