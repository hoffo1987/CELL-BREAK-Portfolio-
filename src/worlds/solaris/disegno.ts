import * as THREE from 'three/webgpu';
import { row, type RowName } from './pixel';

/** Lettere 5 x 7, disegnate a mano: servono solo queste, per la stele e il quadrante. */
const GLYPHS: Record<string, string> = {
  A: '01110 10001 10001 11111 10001 10001 10001',
  C: '01111 10000 10000 10000 10000 10000 01111',
  D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111',
  I: '11111 00100 00100 00100 00100 00100 11111',
  M: '10001 11011 10101 10101 10001 10001 10001',
  N: '10001 11001 10101 10101 10011 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110',
  R: '11110 10001 10001 11110 10100 10010 10001',
  T: '11111 00100 00100 00100 00100 00100 00100',
  Z: '11111 00001 00010 00100 01000 10000 11111',
  '0': '01110 10001 10011 10101 11001 10001 01110',
  '1': '00100 01100 00100 00100 00100 00100 01110',
  '2': '01110 10001 00001 00110 01000 10000 11111',
  '5': '11111 10000 11110 00001 00001 10001 01110',
};

export type Texel = readonly [r: number, g: number, b: number, a: number];

/** Un pixel per `sheetInk`: rampa, tono, e quando compare (0-1). */
export const ink = (ramp: RowName, tone: number, turn = 0): Texel => [row(ramp) / 16, tone, turn, 1];

/** Un foglio di pixel, riga 0 in basso come nelle texture. Ogni canale è un numero 0-1 che lo shader legge a modo suo. */
export class Sheet {
  private readonly data: Uint8Array<ArrayBuffer>;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8Array(width * height * 4);
  }

  dot(x: number, y: number, texel: Texel): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.data.set(texel.map((v) => Math.round(v * 255)), (y * this.width + x) * 4);
  }

  rect(x: number, y: number, w: number, h: number, texel: Texel): void {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.dot(i, j, texel);
  }

  /** Un disegno a righe di caratteri, dall'alto: ogni carattere sceglie un colore, lo spazio salta. */
  stamp(x: number, y: number, rows: readonly string[], inks: Readonly<Record<string, Texel>>): void {
    rows.forEach((line, j) => {
      [...line].forEach((mark, i) => {
        const ink = inks[mark];
        if (ink) this.dot(x + i, y + rows.length - 1 - j, ink);
      });
    });
  }

  /** Una scritta, con l'angolo in basso a sinistra in `x`, `y`; `ink` può cambiare da una lettera all'altra, `size` è il lato di un punto. */
  write(text: string, x: number, y: number, ink: (letter: number) => Texel, size = 1): void {
    [...text].forEach((letter, n) => {
      const rows = GLYPHS[letter]!.split(' ').flatMap((line) => Array<string>(size).fill(line.replace(/./g, (mark) => mark.repeat(size))));
      this.stamp(x + n * 6 * size, y, rows, { '1': ink(n) });
    });
  }

  texture(): THREE.DataTexture {
    const map = new THREE.DataTexture(this.data, this.width, this.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    map.magFilter = map.minFilter = THREE.NearestFilter;
    map.needsUpdate = true;
    return map;
  }
}

export const measure = (text: string, size = 1): number => (text.length * 6 - 1) * size;
