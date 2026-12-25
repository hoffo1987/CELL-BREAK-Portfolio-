import * as THREE from 'three/webgpu';
import type { Measure } from './fit';

/** Le lettere di Anybody Black come geometria. Ogni vertice conosce tre posizioni: larghezza 50, 100 e 150. */

interface GlyphData {
  /** Avanzamento alle tre larghezze, in unità del font. */
  w: readonly [number, number, number];
  c: readonly { hole: boolean; p: readonly (0 | readonly number[])[] }[];
}

export interface GlyphFile {
  unitsPerEm: number;
  glyphs: Readonly<Record<string, GlyphData>>;
  kerning: Readonly<Record<string, readonly [number, number, number]>>;
}

/** Punto di contorno in em: x e y a larghezza 50, 100 e 150. */
type Point = readonly [number, number, number, number, number, number];

interface Outline {
  contours: Point[][];
  /** Triangoli della faccia, come indici nei punti di tutti i contorni in fila. */
  faces: number[];
}

/** Pezzi in cui si divide una curva: le lettere sono alte mezzo schermo, la curva si deve vedere tonda. */
const CURVE_STEP = 95;

/** Valore a tre campioni (50, 100, 150) letto a una larghezza qualsiasi. */
export function atStretch(values: readonly [number, number, number], stretch: number): number {
  const t = (stretch - 100) / 50;
  return t < 0 ? values[1] + (values[0] - values[1]) * -t : values[1] + (values[2] - values[1]) * t;
}

export class Letters {
  private readonly outlines = new Map<string, Outline>();

  constructor(private readonly file: GlyphFile) {}

  /** Il carattere da disegnare: le minuscole diventano maiuscole, ciò che non c'è diventa uno spazio. */
  known(char: string): string {
    const upper = char.toUpperCase();
    return upper in this.file.glyphs ? upper : ' ';
  }

  /** Avanzamento in em alle tre larghezze, crenatura con la lettera dopo compresa. */
  advance(char: string, next = ''): readonly [number, number, number] {
    const { unitsPerEm, glyphs, kerning } = this.file;
    const w = glyphs[char]!.w;
    const k = kerning[char + next];
    return [(w[0] + (k?.[0] ?? 0)) / unitsPerEm, (w[1] + (k?.[1] ?? 0)) / unitsPerEm, (w[2] + (k?.[2] ?? 0)) / unitsPerEm];
  }

  /** Larghezza della sola lettera, senza crenatura: serve per ruotarla attorno al suo centro. */
  width(char: string): readonly [number, number, number] {
    const { unitsPerEm, glyphs } = this.file;
    const w = glyphs[char]!.w;
    return [w[0] / unitsPerEm, w[1] / unitsPerEm, w[2] / unitsPerEm];
  }

  readonly measure: Measure = (text) => {
    const chars = [...text].map((char) => this.known(char));
    let narrow = 0;
    let wide = 0;
    chars.forEach((char, i) => {
      const step = this.advance(char, chars[i + 1]);
      narrow += step[0];
      wide += step[2];
    });
    return [narrow, wide];
  };

  outline(char: string): Outline {
    const known = this.outlines.get(char);
    if (known) return known;
    const { unitsPerEm, glyphs } = this.file;
    const contours: Point[][] = [];
    const isHole: boolean[] = [];
    for (const contour of glyphs[char]!.c) {
      contours.push(flatten(contour.p, unitsPerEm));
      isHole.push(contour.hole);
    }
    const outline = { contours, faces: triangulate(contours, isHole) };
    this.outlines.set(char, outline);
    return outline;
  }

  /**
   * Una parola sola geometria, una sola chiamata di disegno. `position` è la lettera a larghezza 100 (z = 0 davanti, 1 dietro),
   * `aNarrow` e `aWide` le altre due larghezze, `aLetter` = numero della lettera e 1 sul fianco dell'estrusione.
   */
  build(chars: readonly string[]): THREE.BufferGeometry {
    const position: number[] = [];
    const narrow: number[] = [];
    const wide: number[] = [];
    const letter: number[] = [];
    const index: number[] = [];
    const push = (p: Point, z: number, id: number, side: number): number => {
      position.push(p[2], p[3], z);
      narrow.push(p[0], p[1]);
      wide.push(p[4], p[5]);
      letter.push(id, side);
      return position.length / 3 - 1;
    };
    chars.forEach((char, id) => {
      const { contours, faces } = this.outline(char);
      const first = position.length / 3;
      for (const contour of contours) for (const point of contour) push(point, 0, id, 0);
      for (const face of faces) index.push(first + face);
      for (const contour of contours) {
        // I fianchi hanno vertici propri: davanti e dietro lo stesso bordo.
        const start = position.length / 3;
        for (const point of contour) {
          push(point, 0, id, 1);
          push(point, 1, id, 1);
        }
        const count = contour.length;
        for (let i = 0; i < count; i++) {
          const a = start + i * 2;
          const b = start + ((i + 1) % count) * 2;
          index.push(a, b, b + 1, a, b + 1, a + 1);
        }
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('aNarrow', new THREE.Float32BufferAttribute(narrow, 2));
    geometry.setAttribute('aWide', new THREE.Float32BufferAttribute(wide, 2));
    geometry.setAttribute('aLetter', new THREE.Float32BufferAttribute(letter, 2));
    geometry.setIndex(index);
    return geometry;
  }
}

/** Dai punti e controlli delle curve quadratiche a una spezzata, uguale di numero alle tre larghezze. */
function flatten(packed: GlyphData['c'][number]['p'], unitsPerEm: number): Point[] {
  const points: Point[] = [];
  for (let i = 0; i < packed.length; i += 2) {
    const a = packed[i] as readonly number[];
    const control = packed[i + 1] as 0 | readonly number[];
    const b = packed[(i + 2) % packed.length] as readonly number[];
    points.push(a.map((v) => v / unitsPerEm) as unknown as Point);
    if (control === 0) continue;
    // La lunghezza si guarda alla larghezza massima, dove la curva è più grande.
    const length = Math.hypot(control[4]! - a[4]!, control[5]! - a[5]!) + Math.hypot(b[4]! - control[4]!, b[5]! - control[5]!);
    const steps = Math.min(12, Math.max(3, Math.ceil(length / CURVE_STEP)));
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const s = 1 - t;
      points.push(a.map((v, n) => (s * s * v + 2 * s * t * control[n]! + t * t * b[n]!) / unitsPerEm) as unknown as Point);
    }
  }
  return points;
}

function triangulate(contours: readonly Point[][], isHole: readonly boolean[]): number[] {
  const flat = contours.map((contour) => contour.map((p) => new THREE.Vector2(p[2], p[3])));
  const starts = contours.map((_, i) => contours.slice(0, i).reduce((sum, contour) => sum + contour.length, 0));
  const faces: number[] = [];
  flat.forEach((outer, i) => {
    if (isHole[i]) return;
    // Un foro appartiene al contorno che lo contiene: la B ne ha due, la Q ha anche una coda a parte.
    const holes = flat.flatMap((hole, k) => (isHole[k] && contains(outer, hole[0]!) ? [k] : []));
    const map = [i, ...holes].flatMap((k) => flat[k]!.map((_, n) => starts[k]! + n));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(
      outer,
      holes.map((k) => flat[k]!),
    ) as [number, number, number][])
      faces.push(map[a]!, map[b]!, map[c]!);
  });
  return faces;
}

function contains(polygon: readonly THREE.Vector2[], { x, y }: THREE.Vector2): boolean {
  let isInside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) isInside = !isInside;
  }
  return isInside;
}
