import * as THREE from 'three/webgpu';
import { STUFF } from './paper';
import type { Pt } from './shapes';

/** Il tavolo da taglio: sagome, listelli, spaghi ed etichette diventano una mesh sola, con colore e materia scritti nei vertici. */

export type Vec3 = readonly [number, number, number];

export interface Place {
  at?: Vec3;
  /** Rotazione XYZ in radianti. */
  rot?: Vec3;
  scale?: number | Vec3;
}

export interface Ink {
  top: string;
  /** Tinta al piede, se la stampa sfuma: `low` e `high` sono le quote tra cui cambia. */
  foot?: string;
  low?: number;
  high?: number;
  /** Il rovescio: di norma cartone grezzo. */
  back?: string;
}

export interface SheetOptions extends Place {
  depth?: number;
  holes?: readonly (readonly Pt[])[];
  /** Quanto il bordo è schiacciato dalle forbici. */
  rim?: number;
  /** Un disegno del foglio delle etichette steso sulla faccia, dal bordo al bordo della sagoma. */
  art?: Cell;
  /** Compensato invece di cartone: venature sulle due facce. */
  isWood?: boolean;
  /** Carta velina: la lampada dietro la accende. */
  isTissue?: boolean;
  /** Carta stampata a righe d'acqua: il mare e il piano della scena. */
  isWater?: boolean;
  /** Solo la faccia: per le sagome che servono a fare ombra. */
  isShade?: boolean;
}

/** Un riquadro del foglio delle etichette: angolo in basso a sinistra e misura, 0-1. `isLying`: disegnato coricato, con la cima a destra. */
export type Cell = readonly [u: number, v: number, w: number, h: number, isLying?: boolean];

type Stuff = keyof typeof STUFF;

/** Cartone grezzo, e l'anima chiara che si vede sul taglio. */
export const KRAFT = '#C39A68';
export const CORE = '#EFE9DA';

const linear = new Map<string, THREE.Color>();
const colorOf = (hex: string): THREE.Color => {
  let color = linear.get(hex);
  if (!color) linear.set(hex, (color = new THREE.Color(hex)));
  return color;
};

/** Strati di disegno: la mappa d'ombra larga vede solo i fogli del teatro, quella stretta solo la medaglia. */
export const LAYER = { wide: 1, close: 2 } as const;

const matrix = new THREE.Matrix4();
const turn = new THREE.Matrix3();
const quaternion = new THREE.Quaternion();
const euler = new THREE.Euler();
const from = new THREE.Vector3();
const size = new THREE.Vector3();
const point = new THREE.Vector3();

/** Diverso per ogni foglio, uguale a ogni visita. */
let seeds = 0;

export class Cutter {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly inks: number[] = [];
  private readonly unders: number[] = [];
  private readonly index: number[] = [];

  /** Una sagoma ritagliata, centrata in profondità, con la faccia stampata verso +Z. */
  sheet(outline: readonly Pt[], ink: Ink, options: SheetOptions = {}): this {
    const { depth = 0.05, holes = [], rim = 0.006, art, isWood = false, isTissue = false, isWater = false, isShade = false, ...place } = options;
    this.aim(place);
    const wound = (points: readonly Pt[], isHole: boolean): THREE.Vector2[] => {
      const loop = points.map(([x, y]) => new THREE.Vector2(x, y));
      return THREE.ShapeUtils.isClockWise(loop) === isHole ? loop : loop.reverse();
    };
    const loops = [wound(outline, false), ...holes.map((hole) => wound(hole, true))];
    const faces = THREE.ShapeUtils.triangulateShape(loops[0]!, loops.slice(1));

    const { top, foot = top, low = 0, high = 1, back = isWood ? top : KRAFT } = ink;
    const printed = art ? STUFF.label : isTissue ? STUFF.tissue : isWater ? STUFF.water : STUFF.print;
    const [stuff, rough] = isWood ? [STUFF.wood, STUFF.wood] : [printed, STUFF.raw];
    const [face, base, raw, core] = [colorOf(top), colorOf(foot), colorOf(back), colorOf(isWood ? '#A87C4C' : CORE)];
    const seed = this.seed();
    const half = depth / 2;
    const thick = isWood ? -half : half;
    const shade = (y: number): number => (y - low) / (high - low || 1);

    const front = this.count;
    const inner: THREE.Vector2[][] = [];
    for (const loop of loops) {
      const bent = loop.map((_, i) => outward(loop, i));
      inner.push(loop.map((p, i) => new THREE.Vector2(p.x - bent[i]!.x * rim, p.y - bent[i]!.y * rim)));
    }
    const drawn = art ? drawing(loops[0]!, art) : null;
    for (const loop of inner) {
      for (const p of loop) {
        const [u, v] = drawn ? drawn(p) : [p.x, p.y];
        this.vertex(p.x, p.y, half, 0, 0, 1, u, v, face, stuff + seed, base, shade(p.y));
      }
    }
    if (isShade) {
      for (const [a, b, c] of faces) this.index.push(front + a!, front + b!, front + c!);
      return this;
    }
    const rear = this.count;
    for (const loop of loops) for (const p of loop) this.vertex(p.x, p.y, -half, 0, 0, -1, p.x, p.y, raw, rough + seed, face, 1);
    for (const [a, b, c] of faces) this.index.push(front + a!, front + b!, front + c!, rear + c!, rear + b!, rear + a!);

    // Il taglio: una colonna di tre vertici per punto, due dove l'angolo è vivo. Al posto della sfumatura porta il suo mezzo spessore, col meno se è legno.
    loops.forEach((loop, k) => {
      const n = loop.length;
      const column = (i: number, nx: number, ny: number, s: number): number => {
        const at = this.count;
        const [p, q] = [loop[i]!, inner[k]![i]!];
        this.vertex(q.x, q.y, half, nx * 0.6, ny * 0.6, 0.8, s, half, core, STUFF.cut + seed, core, thick);
        this.vertex(p.x, p.y, half - rim, nx, ny, 0, s, half - rim, core, STUFF.cut + seed, core, thick);
        this.vertex(p.x, p.y, -half, nx, ny, 0, s, -half, core, STUFF.cut + seed, core, thick);
        return at;
      };
      let length = 0;
      const leaving: number[] = [];
      const arriving: number[] = [];
      for (let i = 0; i < n; i++) {
        const before = edgeNormal(loop, (i + n - 1) % n);
        const after = edgeNormal(loop, i);
        if (before.dot(after) > 0.8) {
          const m = before.add(after).normalize();
          leaving[i] = arriving[i] = column(i, m.x, m.y, length);
        } else {
          arriving[i] = column(i, before.x, before.y, length);
          leaving[i] = column(i, after.x, after.y, length);
        }
        length += loop[i]!.distanceTo(loop[(i + 1) % n]!);
      }
      for (let i = 0; i < n; i++) {
        const [a, b] = [leaving[i]!, arriving[(i + 1) % n]!];
        for (const row of [0, 1]) this.index.push(a + row, a + row + 1, b + row, b + row, a + row + 1, b + row + 1);
      }
    });
    return this;
  }

  /** Nastro di carta: sottile, con la sua scritta a matita. */
  tape(outline: readonly Pt[], art: Cell, place: Place): this {
    return this.sheet(outline, { top: '#EAD9A6' }, { depth: 0.006, rim: 0, art, ...place });
  }

  /** Un solido già fatto. `along` è l'asse della venatura o della torsione dello spago, prima di piazzarlo. */
  solid(geometry: THREE.BufferGeometry, stuff: Stuff, color: string, place: Place & { along?: 'x' | 'y' | 'z' } = {}): this {
    this.aim(place);
    const { along = 'x' } = place;
    const { position, normal } = geometry.attributes as Record<'position' | 'normal', THREE.BufferAttribute>;
    const tint = colorOf(color);
    const code = STUFF[stuff] + this.seed();
    const start = this.count;
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      const [u, v] = along === 'x' ? [x, y + z * 0.7] : along === 'y' ? [y, x + z * 0.7] : [z, x + y * 0.7];
      this.vertex(x, y, z, normal.getX(i), normal.getY(i), normal.getZ(i), u, v, tint, code, tint, 1);
    }
    if (geometry.index) for (const i of geometry.index.array) this.index.push(start + i);
    else for (let i = 0; i < position.count; i++) this.index.push(start + i);
    geometry.dispose();
    return this;
  }

  /** Listello di legno, spigoli vivi. */
  block(w: number, h: number, d: number, color: string, place: Place & { along?: 'x' | 'y' | 'z' } = {}): this {
    return this.solid(new THREE.BoxGeometry(w, h, d), 'wood', color, { along: h > w && h > d ? 'y' : d > w ? 'z' : 'x', ...place });
  }

  /** Bastoncino o spago teso tra due punti. */
  rod(a: Vec3, b: Vec3, radius: number, color: string, stuff: Stuff = 'wood', sides = 7): this {
    from.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const length = from.length();
    quaternion.setFromUnitVectors(point.set(0, 1, 0), from.normalize());
    euler.setFromQuaternion(quaternion);
    return this.solid(new THREE.CylinderGeometry(radius, radius, length, sides), stuff, color, {
      along: 'y',
      at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      rot: [euler.x, euler.y, euler.z],
    });
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const set = (name: string, data: number[], width: number): void => {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, width));
    };
    set('position', this.positions, 3);
    set('normal', this.normals, 3);
    set('uv', this.uvs, 2);
    set('aInk', this.inks, 4);
    set('aUnder', this.unders, 4);
    geometry.setIndex(new THREE.Uint32BufferAttribute(this.index, 1));
    return geometry;
  }

  private get count(): number {
    return this.positions.length / 3;
  }

  /** Parte decimale di `aInk.w`: lontana da 0 e 1, così la parte intera non si confonde mai. */
  private seed(): number {
    seeds = (seeds + 0.6180339) % 1;
    return 0.05 + seeds * 0.9;
  }

  private aim({ at = [0, 0, 0], rot = [0, 0, 0], scale = 1 }: Place): void {
    quaternion.setFromEuler(euler.set(rot[0], rot[1], rot[2]));
    if (typeof scale === 'number') size.setScalar(scale);
    else size.set(scale[0], scale[1], scale[2]);
    matrix.compose(from.set(at[0], at[1], at[2]), quaternion, size);
    turn.getNormalMatrix(matrix);
  }

  private vertex(
    x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number,
    ink: THREE.Color, code: number, under: THREE.Color, shade: number,
  ): void {
    point.set(x, y, z).applyMatrix4(matrix);
    this.positions.push(point.x, point.y, point.z);
    point.set(nx, ny, nz).applyMatrix3(turn).normalize();
    this.normals.push(point.x, point.y, point.z);
    this.uvs.push(u, v);
    this.inks.push(ink.r, ink.g, ink.b, code);
    this.unders.push(under.r, under.g, under.b, shade);
  }
}

/** Stende un riquadro del foglio delle etichette sul rettangolo che contiene la sagoma. */
function drawing(outline: readonly THREE.Vector2[], [u, v, w, h, isLying]: Cell): (p: THREE.Vector2) => [number, number] {
  const { min, max } = new THREE.Box2().setFromPoints(outline as THREE.Vector2[]);
  return (p) => {
    const x = (p.x - min.x) / (max.x - min.x);
    const y = (p.y - min.y) / (max.y - min.y);
    return isLying ? [u + y * w, v + (1 - x) * h] : [u + x * w, v + y * h];
  };
}

/** Normale verso fuori del lato che parte dal punto `i`, con il contorno in senso antiorario. */
function edgeNormal(loop: readonly THREE.Vector2[], i: number): THREE.Vector2 {
  const p = loop[i]!;
  const q = loop[(i + 1) % loop.length]!;
  return new THREE.Vector2(q.y - p.y, p.x - q.x).normalize();
}

/** Verso fuori in un punto: media dei due lati. Negli angoli stretti non si allunga oltre misura. */
function outward(loop: readonly THREE.Vector2[], i: number): THREE.Vector2 {
  const a = edgeNormal(loop, (i + loop.length - 1) % loop.length);
  const b = edgeNormal(loop, i);
  const m = a.clone().add(b);
  const length = m.length();
  return length < 0.3 ? b : m.multiplyScalar(Math.min(2.2, 2 / length) / length);
}

/** Il banco: mette in scena i pezzi tagliati e se li ricorda per buttarli via. */
export class Workshop {
  private readonly things: { dispose(): void }[] = [];

  constructor(private readonly paper: THREE.Material) {}

  /** `casts` falso: il pezzo non entra nella mappa d'ombra, perché oscurerebbe tutta la scena o non si vedrebbe. */
  put(cutter: Cutter, parent: THREE.Object3D, at: Vec3 = [0, 0, 0], casts = true): THREE.Mesh {
    return this.lay(cutter.build(), parent, at, casts);
  }

  /** Come `put`, per un foglio di cui si muovono i vertici. */
  lay(sheet: THREE.BufferGeometry, parent: THREE.Object3D, at: Vec3 = [0, 0, 0], casts = true): THREE.Mesh {
    const mesh = new THREE.Mesh(this.keep(sheet), this.paper);
    mesh.position.set(at[0], at[1], at[2]);
    mesh.castShadow = casts;
    mesh.receiveShadow = true;
    if (casts) mesh.layers.enable(LAYER.wide);
    parent.add(mesh);
    return mesh;
  }

  /** Una sagoma che non si vede e fa solo ombra: al posto di un pezzo troppo fitto di tagli, o che sta sull'altra mappa. */
  shade(cutter: Cutter, parent: THREE.Object3D, layer: number = LAYER.wide): THREE.Mesh {
    const mesh = this.put(cutter, parent);
    mesh.layers.set(layer);
    return mesh;
  }

  keep<T extends { dispose(): void }>(thing: T): T {
    this.things.push(thing);
    return thing;
  }

  dispose(): void {
    for (const thing of this.things) thing.dispose();
  }
}

/** Rettangolo centrato: cartellini, targhe, pezzi di nastro. */
export const card = (w: number, h: number): Pt[] => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];

/** Contorno tagliato a mano: i lati lunghi si spezzano e la lama ondeggia di pochi decimi di millimetro. */
export function snip(points: readonly Pt[], wobble = 0.008, step = 0.16, seed = 1): Pt[] {
  const out: Pt[] = [];
  points.forEach(([x, y], i) => {
    const [qx, qy] = points[(i + 1) % points.length]!;
    const length = Math.hypot(qx - x, qy - y);
    const cuts = Math.max(1, Math.round(length / step));
    for (let k = 0; k < cuts; k++) {
      const t = k / cuts;
      const [px, py] = [x + (qx - x) * t, y + (qy - y) * t];
      const a = Math.sin(px * 5.1 + py * 3.7 + seed) + Math.sin(px * 11.3 - py * 7.9 + seed * 2.3) * 0.6;
      const b = Math.sin(py * 5.7 - px * 4.3 + seed * 1.7) + Math.sin(py * 12.1 + px * 8.3 + seed) * 0.6;
      out.push([px + a * wobble, py + b * wobble]);
    }
  });
  return out;
}

/** Molletta da bucato: due stecche e la molla. */
export function peg(cutter: Cutter, [x, y, z]: Vec3, scale = 1): void {
  for (const side of [-1, 1]) {
    cutter.block(0.13 * scale, 0.72 * scale, 0.055 * scale, '#E3C08C', { at: [x, y + 0.12 * scale, z + side * 0.065 * scale], rot: [side * -0.05, 0, 0] });
  }
  cutter.solid(new THREE.TorusGeometry(0.075 * scale, 0.02 * scale, 8, 16), 'thread', '#AEB5BB', { at: [x, y + 0.2 * scale, z], rot: [0, Math.PI / 2, 0] });
}
