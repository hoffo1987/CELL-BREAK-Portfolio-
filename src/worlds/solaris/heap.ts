import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { row, type RowName } from './pixel';

export type Triple = readonly [x: number, y: number, z: number];
type Axis = 'x' | 'y' | 'z';

interface Place {
  at?: Triple;
  /** Rotazione in radianti, prima di spostare. */
  turn?: Triple;
  scale?: number | Triple;
  /** Pezzi con numeri diversi hanno una linea nera in mezzo, come gli sprite del gioco. 0 = senza contorno. */
  part?: number;
  /** Quanta luce prende: sotto 1 sta in un angolo buio. Nelle fiamme (`brace`) è invece il numero della lanterna. */
  shade?: number;
  /** Verso delle venature. Senza, lungo il lato più lungo. */
  grain?: Axis;
  /** Un blocco solo: niente fughe fra i conci. Per balaustri, cimase, cornici. */
  isPlain?: boolean;
}

const matrix = new THREE.Matrix4();
const euler = new THREE.Euler();
const turned = new THREE.Quaternion();
const spot = new THREE.Vector3();
const size = new THREE.Vector3();
const OTHERS: Record<Axis, readonly [Axis, Axis]> = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] };

/**
 * Solidi da fondere in una mesh sola. Ogni vertice porta con sé `aData` (riga di `ROWS`, più 0,25 se è un blocco solo; contorno; luce) e `aMap`, le coordinate
 * in metri per le texture del gioco: 32 pixel per metro su ogni faccia, qualunque sia la forma.
 */
export class Heap {
  private readonly pieces: THREE.BufferGeometry[] = [];

  add(ramp: RowName, geometry: THREE.BufferGeometry, { at = [0, 0, 0], turn = [0, 0, 0], scale = 1, part = 0, shade = 1, grain = 'x', isPlain = false }: Place = {}): this {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    if (plain !== geometry) geometry.dispose();
    const position = plain.getAttribute('position');
    const normal = plain.getAttribute('normal');
    const { count } = position;
    const map = new Float32Array(count * 2);
    const data = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const p = { x: position.getX(i) + at[0], y: position.getY(i) + at[1], z: position.getZ(i) + at[2] };
      const n = { x: Math.abs(normal.getX(i)), y: Math.abs(normal.getY(i)), z: Math.abs(normal.getZ(i)) };
      const facing: Axis = n.y > n.x && n.y >= n.z ? 'y' : n.x > n.z ? 'x' : 'z';
      // La venatura corre sempre lungo `grain`; sulla testa della trave si usano gli altri due assi.
      const [a, b] = facing === grain ? OTHERS[grain] : [grain, OTHERS[facing].find((axis) => axis !== grain)!];
      map[i * 2] = p[a];
      map[i * 2 + 1] = p[b];
      data.set([row(ramp) + (isPlain ? 0.25 : 0), part, shade], i * 3);
    }
    plain.applyMatrix4(matrix.compose(spot.set(...at), turned.setFromEuler(euler.set(...turn)), typeof scale === 'number' ? size.setScalar(scale) : size.set(...scale)));
    for (const name of Object.keys(plain.attributes)) if (name !== 'position' && name !== 'normal') plain.deleteAttribute(name);
    plain.setAttribute('aMap', new THREE.BufferAttribute(map, 2));
    plain.setAttribute('aData', new THREE.BufferAttribute(data, 3));
    this.pieces.push(plain);
    return this;
  }

  /** `at` è il centro. */
  box(ramp: RowName, at: Triple, [w, h, d]: Triple, place: Omit<Place, 'at' | 'scale'> = {}): this {
    const grain = place.grain ?? (h > w && h > d ? 'y' : d > w ? 'z' : 'x');
    return this.add(ramp, new THREE.BoxGeometry(w, h, d), { ...place, at, grain });
  }

  /** Un'asta quadrata fra due punti: tiranti, saette, fili. */
  bar(ramp: RowName, from: Triple, to: Triple, width: number, place: Omit<Place, 'at' | 'turn' | 'scale'> = {}): this {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const geometry = new THREE.BoxGeometry(a.distanceTo(b), width, width);
    const lean = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), b.clone().sub(a).normalize());
    geometry.applyQuaternion(lean);
    return this.add(ramp, geometry, { ...place, at: a.add(b).multiplyScalar(0.5).toArray() });
  }

  rope(ramp: RowName, points: readonly Triple[], radius: number, segments: number, place: Omit<Place, 'at' | 'turn' | 'scale'> = {}): this {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    return this.add(ramp, new THREE.TubeGeometry(curve, segments, radius, 5, false), place);
  }

  /** Solido di rotazione a facce piane; `isSmooth` per l'ottone, dove la luce deve scorrere. */
  lathe(ramp: RowName, profile: readonly (readonly [radius: number, y: number])[], sides: number, { isSmooth = false, ...place }: Place & { isSmooth?: boolean } = {}): this {
    const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), sides);
    if (isSmooth) return this.add(ramp, geometry, place);
    const plain = geometry.toNonIndexed();
    geometry.dispose();
    plain.computeVertexNormals();
    return this.add(ramp, plain, place);
  }

  /** Una sagoma piatta con uno spessore, verso +z. */
  slab(ramp: RowName, outline: readonly (readonly [number, number])[], depth: number, place: Place = {}): this {
    const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    return this.add(ramp, new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), place);
  }

  merge(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.pieces, false);
    for (const geometry of this.pieces) geometry.dispose();
    this.pieces.length = 0;
    return merged;
  }
}

/** Numeri ripetibili: il paesaggio è sempre lo stesso. */
export function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}
