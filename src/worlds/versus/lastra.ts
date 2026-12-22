import * as THREE from 'three/webgpu';

/**
 * La lastra e il modo in cui si rompe. La usano sia l'oggetto sia il mondo: le fratture d'oro disegnate
 * nel metallo devono cadere esattamente dove i pezzi si staccano.
 */

export const SIDES = ['rossa', 'blu'] as const;
export type Side = (typeof SIDES)[number];

/** Le quattro rarità del gioco, nell'ordine in cui stanno nei fogli di texture. */
export const RARITIES = ['CULT', 'RARE', 'EPIC', 'MYTHIC'] as const;

const COLS = 56;
const ROWS = 90;
const CELL = 1.375 / COLS;

/** Proporzioni della lastra vera (1 x 1,6), ingrandite. */
export const SLAB = { w: COLS * CELL, h: ROWS * CELL, t: 0.15, cut: 4 * CELL } as const;

type Point = readonly [number, number];

export interface Fragment {
  /** Faccia davanti, piatta e con le uv dell'intera lastra. */
  front: THREE.BufferGeometry;
  /** Fianchi esterni e retro. */
  shell: THREE.BufferGeometry;
  /** Le pareti vive della frattura: esistono solo quando il pezzo si stacca. */
  break: THREE.BufferGeometry;
  center: Point;
}

/** Un tratto di frattura, con la distanza di ciascun capo dal punto d'urto. */
export interface Seam {
  a: Point;
  b: Point;
  ra: number;
  rb: number;
}

export interface Fracture {
  fragments: readonly Fragment[];
  /** La lastra intera, in due pezzi soli. Il retro è piatto: lo chiude un ventaglio, senza la griglia fitta del fronte. */
  whole: Pick<Fragment, 'front' | 'shell'>;
  seams: readonly Seam[];
  impact: Point;
  /** La frattura più lontana dall'urto. */
  reach: number;
}

/** L'urto arriva sul bordo interno, all'altezza degli occhi dell'effigie: da lì si aprono i raggi. */
function seedsFor(side: Side): { impact: Point; seeds: Point[] } {
  const inward = side === 'rossa' ? 1 : -1;
  const impact: Point = [inward * SLAB.w * 0.46, side === 'rossa' ? 0.16 : 0.02];
  const rays: readonly (readonly [number, number])[] =
    side === 'rossa'
      ? [[0.5, 104], [0.44, 150], [0.46, 196], [0.52, 246], [1.12, 122], [1.05, 164], [1.02, 208], [1.2, 238]]
      : [[0.48, 98], [0.46, 140], [0.42, 188], [0.5, 238], [1.18, 114], [1.04, 152], [1.0, 196], [1.14, 232]];
  return {
    impact,
    seeds: rays.map(([r, degrees]) => {
      const a = THREE.MathUtils.degToRad(degrees);
      return [impact[0] + Math.cos(a) * r * inward, impact[1] + Math.sin(a) * r];
    }),
  };
}

/** Il vetro non si rompe dritto: ogni raggio piega un poco. */
const bend = ([x, y]: Point): Point => [
  x + 0.028 * Math.sin(y * 7.1 + 1.3) + 0.013 * Math.sin(y * 19 + x * 11),
  y + 0.03 * Math.sin(x * 8.3 + 0.4) + 0.012 * Math.sin(x * 23 - y * 13),
];

const cache = new Map<Side, Fracture>();

export function fractureOf(side: Side): Fracture {
  const known = cache.get(side);
  if (known) return known;
  const made = shatter(side);
  cache.set(side, made);
  return made;
}

function shatter(side: Side): Fracture {
  const { impact, seeds } = seedsFor(side);
  const distance = (p: Point, i: number): number => {
    const [x, y] = bend(p);
    return Math.hypot(x - seeds[i]![0], y - seeds[i]![1]);
  };
  const ownerOf = (p: Point): number => {
    let best = 0;
    for (let i = 1; i < seeds.length; i++) if (distance(p, i) < distance(p, best)) best = i;
    return best;
  };

  const { w, h, cut } = SLAB;
  const at = (c: number, r: number): number => r * (COLS + 1) + c;
  const points: [number, number][] = [];
  for (let r = 0; r <= ROWS; r++) for (let c = 0; c <= COLS; c++) points.push([c * CELL - w / 2, r * CELL - h / 2]);

  // Le diagonali seguono lo smusso degli angoli, così il contorno resta pulito.
  const triangles: { corners: [number, number, number]; owner: number }[] = [];
  const isInside = ([x, y]: Point): boolean => Math.abs(x) + Math.abs(y) <= w / 2 + h / 2 - cut;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const [a, b, d, e] = [at(c, r), at(c + 1, r), at(c + 1, r + 1), at(c, r + 1)];
      const isRising = c < COLS / 2 === r < ROWS / 2;
      const pair: [number, number, number][] = isRising ? [[a, b, e], [b, d, e]] : [[a, b, d], [a, d, e]];
      for (const corners of pair) {
        const middle: Point = [
          corners.reduce((sum, i) => sum + points[i]![0], 0) / 3,
          corners.reduce((sum, i) => sum + points[i]![1], 0) / 3,
        ];
        if (isInside(middle)) triangles.push({ corners, owner: ownerOf(middle) });
      }
    }
  }

  // I vertici fra due pezzi scivolano sulla linea vera di frattura: senza, il taglio sarebbe a scalini.
  const touching = points.map(() => new Set<number>());
  for (const { corners, owner } of triangles) for (const i of corners) touching[i]!.add(owner);
  points.forEach((point, i) => {
    const owners = [...touching[i]!];
    const isRim = Math.abs(point[0]) > w / 2 - 1e-6 || Math.abs(point[1]) > h / 2 - 1e-6;
    if (owners.length !== 2 || isRim) return;
    const gap = (p: Point): number => distance(p, owners[0]!) - distance(p, owners[1]!);
    const start: Point = [point[0], point[1]];
    for (let k = 0; k < 3; k++) {
      const f = gap(point);
      const gx = (gap([point[0] + 1e-3, point[1]]) - f) / 1e-3;
      const gy = (gap([point[0], point[1] + 1e-3]) - f) / 1e-3;
      const slope = gx * gx + gy * gy || 1;
      point[0] = THREE.MathUtils.clamp(point[0] - (f * gx) / slope, start[0] - CELL * 0.45, start[0] + CELL * 0.45);
      point[1] = THREE.MathUtils.clamp(point[1] - (f * gy) / slope, start[1] - CELL * 0.45, start[1] + CELL * 0.45);
    }
  });

  // Un lato visto da un solo triangolo di quel pezzo è un bordo; se dall'altra parte c'è un altro pezzo è una frattura.
  const edges = new Map<string, number>();
  for (const { corners, owner } of triangles) {
    for (let k = 0; k < 3; k++) edges.set(`${corners[k]}>${corners[(k + 1) % 3]}`, owner);
  }

  const z = SLAB.t / 2;
  const faceOf = (chosen: typeof triangles): THREE.BufferGeometry => {
    const known = new Map<number, number>();
    const position: number[] = [];
    const uv: number[] = [];
    const order: number[] = [];
    for (const i of chosen.flatMap(({ corners }) => corners)) {
      let index = known.get(i);
      if (index === undefined) {
        index = known.size;
        known.set(i, index);
        const [x, y] = points[i]!;
        position.push(x, y, z);
        uv.push(x / w + 0.5, y / h + 0.5);
      }
      order.push(index);
    }
    const face = new THREE.BufferGeometry();
    face.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    face.setAttribute('normal', new THREE.Float32BufferAttribute(position.map((_v, i) => (i % 3 === 2 ? 1 : 0)), 3));
    face.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    face.setIndex(order);
    return face;
  };

  const seams: Seam[] = [];
  const hull: number[] = [];
  const far = (p: Point): number => Math.hypot(p[0] - impact[0], p[1] - impact[1]);
  const fragments = seeds.map((_, owner): Fragment => {
    const mine = triangles.filter((triangle) => triangle.owner === owner);
    const shell: number[] = [];
    const wall: number[] = [];
    for (const { corners } of mine) {
      const [a, b, c] = [points[corners[0]]!, points[corners[1]]!, points[corners[2]]!];
      shell.push(a[0], a[1], -z, c[0], c[1], -z, b[0], b[1], -z);
      for (let k = 0; k < 3; k++) {
        const from = corners[k]!;
        const to = corners[(k + 1) % 3]!;
        const other = edges.get(`${to}>${from}`);
        if (other === owner) continue;
        const p = points[from]!;
        const q = points[to]!;
        const side = [p[0], p[1], z, p[0], p[1], -z, q[0], q[1], -z, p[0], p[1], z, q[0], q[1], -z, q[0], q[1], z];
        (other === undefined ? shell : wall).push(...side);
        if (other === undefined) hull.push(...side, 0, 0, -z, q[0], q[1], -z, p[0], p[1], -z);
        else if (other > owner) seams.push({ a: [p[0], p[1]], b: [q[0], q[1]], ra: far(p), rb: far(q) });
      }
    }
    const face = faceOf(mine);
    const box = new THREE.Box3().setFromBufferAttribute(face.getAttribute('position') as THREE.BufferAttribute);
    return { front: face, shell: faceted(shell), break: faceted(wall), center: [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2] };
  });
  seams.sort((s, t) => Math.min(s.ra, s.rb) - Math.min(t.ra, t.rb));
  const whole = { front: faceOf(triangles), shell: faceted(hull) };
  return { fragments, whole, seams, impact, reach: Math.max(...seams.map((seam) => Math.max(seam.ra, seam.rb))) };
}

function faceted(position: readonly number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Nastro d'oro lungo le fratture, ordinato dall'urto verso il bordo: scoprirne un tratto per volta fa scorrere la saldatura. */
export function seamRibbon({ seams, reach }: Fracture, width: number, z: number): THREE.BufferGeometry {
  const position: number[] = [];
  for (const { a, b, ra, rb } of seams) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy) || 1;
    const half = (r: number): number => width * (1 - 0.55 * Math.min(1, r / reach));
    // Un poco di sormonto copre i giunti fra un tratto e l'altro.
    const [ox, oy] = [(dx / length) * width * 0.4, (dy / length) * width * 0.4];
    const [nx, ny] = [-dy / length, dx / length];
    const [ha, hb] = [half(ra), half(rb)];
    const p = [a[0] - ox + nx * ha, a[1] - oy + ny * ha];
    const q = [a[0] - ox - nx * ha, a[1] - oy - ny * ha];
    const r = [b[0] + ox - nx * hb, b[1] + oy - ny * hb];
    const s = [b[0] + ox + nx * hb, b[1] + oy + ny * hb];
    position.push(p[0]!, p[1]!, z, q[0]!, q[1]!, z, r[0]!, r[1]!, z, p[0]!, p[1]!, z, r[0]!, r[1]!, z, s[0]!, s[1]!, z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(position.map((_v, i) => (i % 3 === 2 ? 1 : 0)), 3));
  return geometry;
}

/** Ciò che l'oggetto racconta al mondo, fotogramma per fotogramma. Sta in `root.userData.versus`. */
export interface VersusState {
  /** 0-1: quanto è aperto il diaframma. */
  iris: number;
  /** 0-1: tensione dello scontro, dal caricamento all'urto. */
  charge: number;
  /** Chi ha vinto l'ultimo duello, 0 se nessuno. */
  winner: Side | null;
  /** Rarità esposta da ogni lastra, come indice in `RARITIES`. */
  shown: Record<Side, number>;
  /** 0-1: quanto oro è già corso nelle fratture. */
  gold: Record<Side, number>;
  /** 0-1: quanto la lastra è aperta in pezzi. */
  broken: Record<Side, number>;
  /** Punti della partita in corso. */
  score: Record<Side, number>;
}
