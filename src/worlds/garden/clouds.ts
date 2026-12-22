import * as THREE from 'three/webgpu';
import { fbm2, hash3 } from './build';

/** Il paesaggio attorno all'isola: mare di nuvole, nuvole basse e montagne lontane, tutto a cubi e tutto fermo in memoria. */

/** Quota media delle creste e raggio del mare. */
export const SEA = { y: -2.62, radius: 18 };

const SHADE = new THREE.Color('#a9b9d6');
const LIGHT = new THREE.Color('#ffffff');

/** Raccoglie facce colorate; il secondo colore è quello d'inverno. */
class Faces {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly tint: number[] = [];
  private readonly winter: number[] = [];
  private readonly index: number[] = [];

  /** Un parallelepipedo per estremi. `below` dice fin dove scendono i quattro fianchi (+x, -x, +z, -z); null = fianco nascosto. */
  column(x: number, z: number, half: number, top: number, below: readonly (number | null)[], color: THREE.Color, foot: number, winter = color): void {
    const [x0, x1, z0, z1] = [x - half, x + half, z - half, z + half];
    this.quad([x0, top, z1], [x1, top, z1], [x1, top, z0], [x0, top, z0], [0, 1, 0], color, winter, 1);
    const sides: [number, number, number, number, number[]][] = [
      [x1, z1, x1, z0, [1, 0, 0]],
      [x0, z0, x0, z1, [-1, 0, 0]],
      [x0, z1, x1, z1, [0, 0, 1]],
      [x1, z0, x0, z0, [0, 0, -1]],
    ];
    sides.forEach(([ax, az, bx, bz, n], i) => {
      const low = below[i];
      if (low === null || low === undefined || low >= top) return;
      this.quad([ax, low, az], [bx, low, bz], [bx, top, bz], [ax, top, az], n, color, winter, foot);
    });
  }

  /** Il lato basso è moltiplicato per `foot`: è l'ombra che si raccoglie fra una nuvola e l'altra, più azzurra che grigia. */
  private quad(a: number[], b: number[], c: number[], d: number[], n: number[], color: THREE.Color, winter: THREE.Color, foot: number): void {
    const first = this.position.length / 3;
    this.position.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) {
      const k = i < 2 ? foot : 1;
      this.normal.push(...n);
      this.tint.push(color.r * k, color.g * k ** 0.72, color.b * k ** 0.38);
      this.winter.push(winter.r * k, winter.g * k, winter.b * k);
    }
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  finish(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('tint', new THREE.Float32BufferAttribute(this.tint, 3));
    geometry.setAttribute('winter', new THREE.Float32BufferAttribute(this.winter, 3));
    geometry.setIndex(this.index);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Quota delle nuvole in un punto e quanto sono al sole (0-1): onde larghe con sopra i cumuli, come nell'originale. */
function cloudTop(x: number, z: number, cell: number): { top: number; light: number } {
  const r = Math.hypot(x, z);
  const swell = fbm2(x * 0.17, z * 0.17, 4, 3);
  const puff = fbm2(x * 0.44 + 7, z * 0.44 - 3, 3, 77);
  // Sotto l'isola restano basse, più lontano si alzano.
  const calm = THREE.MathUtils.smoothstep(r, 2.2, 6);
  let top = SEA.y - 0.75 + swell * 1.05;
  let light = 0.25 + swell * 0.75;
  if (puff > 0.47) {
    const rise = (puff - 0.47) * (1.6 + calm * 3.4) + 0.08;
    top += Math.ceil(rise / (cell * 0.5)) * cell * 0.5;
    light = 0.55 + rise * 0.8;
  }
  top += (hash3(Math.round(x * 50), 7, Math.round(z * 50), 97) - 0.5) * 0.07;
  return { top: Math.min(top, SEA.y + 0.12 + calm * 2), light: Math.min(1, light) };
}

/** Cubi piccoli vicino, più grandi verso l'orizzonte: da lontano la differenza non si vede. */
const RINGS = [
  { from: 0, to: 6.5, cell: 0.2 },
  { from: 6.5, to: 11.5, cell: 0.33 },
  { from: 11.5, to: SEA.radius, cell: 0.55 },
] as const;

export function cloudSea(): THREE.BufferGeometry {
  const faces = new Faces();
  const color = new THREE.Color();
  for (const { from, to, cell } of RINGS) {
    const n = Math.ceil(to / cell);
    const isIn = (i: number, k: number): boolean => {
      const r = Math.hypot(i * cell, k * cell);
      return r >= from - cell * 0.7 && r < to;
    };
    for (let k = -n; k <= n; k++)
      for (let i = -n; i <= n; i++) {
        if (!isIn(i, k)) continue;
        const { top, light } = cloudTop(i * cell, k * cell, cell);
        const below = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([di, dk]) => (isIn(i + di!, k + dk!) ? cloudTop((i + di!) * cell, (k + dk!) * cell, cell).top : top - 0.8));
        color.copy(SHADE).lerp(LIGHT, light);
        faces.column(i * cell, k * cell, cell / 2, top, below, color, 0.56);
      }
  }
  return faces.finish();
}

/** Una nuvola bassa: mucchi di cubi con la base piatta. */
export function cloudPuff(seed: number): THREE.BufferGeometry {
  const faces = new Faces();
  const cell = 0.13;
  const lumps = Array.from({ length: 4 + Math.floor(hash3(seed, 0, 0) * 3) }, (_, i) => ({
    x: (i - 2) * (2.6 + hash3(seed, i, 1)),
    z: (hash3(seed, i, 2) - 0.5) * 3,
    rx: 2.4 + hash3(seed, i, 3) * 2,
    ry: 1.4 + hash3(seed, i, 4) * 2.4,
    rz: 1.8 + hash3(seed, i, 5) * 1.7,
  }));
  const inside = (x: number, y: number, z: number): boolean => y >= 0 && lumps.some((l) => ((x - l.x) / l.rx) ** 2 + ((y + 0.5) / l.ry) ** 2 + ((z - l.z) / l.rz) ** 2 <= 1);
  const top = (x: number, z: number): number => {
    let y = 0;
    while (inside(x, y, z)) y++;
    return y;
  };
  for (let z = -8; z <= 8; z++)
    for (let x = -13; x <= 13; x++) {
      const y = top(x, z);
      if (y === 0) continue;
      const below = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => top(x + dx!, z + dz!) * cell);
      faces.column(x * cell, z * cell, cell / 2, y * cell, below, new THREE.Color().copy(SHADE).lerp(LIGHT, 0.6 + y * 0.12), 0.7);
    }
  return faces.finish();
}

/** Le due catene in fondo, con la neve che d'inverno scende più in basso. */
const RANGES = [
  [[-10.6, -8.3, 4.1, 3], [-8.6, -6.6, 2.7, 2.1], [-12, -6.4, 3.2, 2.4], [-9, -10.6, 3, 2.3], [-7.2, -9, 1.9, 1.7]],
  [[4.6, -12.4, 3.7, 3], [6.8, -11, 2.7, 2.2], [2.4, -11.6, 2.3, 2], [8.6, -12.6, 2.6, 2.2], [3.5, -9.8, 1.5, 1.6]],
  [[11.5, 3.4, 3.4, 2.8], [12.4, 0.8, 2.4, 2.1], [10.4, 5.6, 2.2, 2]],
  [[-3.4, 12.2, 3.2, 2.7], [-6, 11.6, 2.4, 2.1]],
] as const;

export function farMountains(): THREE.BufferGeometry {
  const faces = new Faces();
  const cell = 0.32;
  const [low, high, snow, color, winter] = ['#4e5c77', '#8794ae', '#eef3fa', '#000', '#000'].map((hex) => new THREE.Color(hex)) as [THREE.Color, THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  for (const peaks of RANGES) {
    const height = (x: number, z: number): number => {
      let h = 0;
      for (const [px, pz, ph, pr] of peaks) h = Math.max(h, ph * Math.max(0, 1 - Math.hypot(x - px, z - pz) / pr) ** 1.3);
      return h > 0.1 ? SEA.y - 0.5 + Math.round((h + (fbm2(x, z, 3, 55) - 0.5) * 0.7) / (cell / 2)) * (cell / 2) : SEA.y - 1;
    };
    const [cx, cz] = peaks[0];
    for (let z = cz - 5; z <= cz + 5; z += cell)
      for (let x = cx - 5; x <= cx + 5; x += cell) {
        const h = height(x, z);
        if (h < SEA.y - 0.4) continue;
        const r = hash3(Math.round(x * 100), 0, Math.round(z * 100), 56);
        const paint = (line: number, out: THREE.Color): THREE.Color =>
          h > line + (r - 0.5) * 0.5 ? out.copy(snow).multiplyScalar(0.93 + r * 0.07) : out.copy(low).lerp(high, THREE.MathUtils.clamp((h - SEA.y) / 3, 0, 1)).multiplyScalar(0.9 + r * 0.15);
        const below = [[cell, 0], [-cell, 0], [0, cell], [0, -cell]].map(([dx, dz]) => height(x + dx!, z + dz!));
        faces.column(x, z, cell / 2, h, below, paint(SEA.y + 2.1, color), 1, paint(SEA.y + 0.9, winter));
      }
  }
  return faces.finish();
}
