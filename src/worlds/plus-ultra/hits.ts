import type * as THREE from 'three/webgpu';
import { easeOutExpo } from './page';
import { WORDS, type WordId, SHEET } from './letters';
import { HITS, type Paper } from './paper';

/** Quanto restano aperte le crepe, quanto ci mette la ristampa a chiuderle, quanto resta la parola: secondi. */
const LIFE = { crack: 3.4, heal: 0.7, word: 1.5, wordOut: 0.16 };

export const wordCut = (id: WordId, into: THREE.Vector4): THREE.Vector4 => {
  const { x, y, w, h } = WORDS[id];
  return into.set(x / SHEET, y / SHEET, w / SHEET, h / SHEET);
};

interface Hit {
  age: number;
  /** Larghezza e altezza della parola quando è ferma, e a che età se ne va. */
  wide: number;
  tall: number;
  until: number;
  isKept: boolean;
  /** È sulla pagina che se ne sta andando. */
  isLeft: boolean;
}

/** I colpi sulla carta: ammaccano, crepano, gridano, e dopo un po' la tavola si ristampa da sola. */
export class Hits {
  private readonly all: Hit[] = Array.from({ length: HITS }, () => ({ age: 99, wide: 0, tall: 0, until: 0, isKept: false, isLeft: false }));
  private next = 0;
  /** Il foglio della pagina che si legge: 0 quello sotto, 1 quello che si muove, come tornando indietro. */
  private leaf: 0 | 1 = 0;

  constructor(
    private readonly paper: Paper['values'],
    private readonly isCalm: boolean,
  ) {}

  /** `isKept`: la crepa resta finché c'è la pagina. `hollow`: raggio del buco, se il colpo ha sfondato la carta. */
  strike(x: number, y: number, power: number, word: WordId | null, isKept = false, hollow = 0): void {
    const i = this.next;
    this.next = (this.next + 1) % HITS;
    const { hits, wounds, words, cuts } = this.paper;
    const hit = this.all[i]!;
    hit.age = 0;
    hit.wide = 0;
    hit.isKept = isKept;
    hit.isLeft = false;
    // Il seme decide la forma della crepa: mai due uguali di fila.
    hits[i]!.set(x, y, power, (hits[i]!.w + 1.37 + i * 0.61) % 23);
    wounds[i]!.set(1, 0, this.leaf, hollow);
    if (!word) {
      words[i]!.z = 0;
      return;
    }
    wordCut(word, cuts[i]!);
    // La parola sta dove c'è posto: dalla parte opposta al bordo più vicino, in diagonale.
    const { x: left, y: top, z: right, w: bottom } = this.paper.leaf.value;
    const wide = Math.min(0.2 + power * 0.34, (right - left) * (0.32 + power * 0.28));
    hit.wide = wide;
    hit.tall = (wide * WORDS[word].h) / WORDS[word].w;
    hit.until = LIFE.word;
    const side = x > (left + right) / 2 ? -1 : 1;
    const up = y > (top + bottom) / 2 ? -1 : 1;
    const atX = Math.min(right - wide * 0.55, Math.max(left + wide * 0.55, x + side * wide * 0.62));
    const atY = Math.min(bottom * 0.82, Math.max(top + 0.13, y + up * (0.075 + power * 0.1)));
    // Due parole una sull'altra non si leggono: chi c'era si chiude subito.
    this.all.forEach((other, k) => {
      const { x: ox, y: oy } = words[k]!;
      const isHidden = Math.abs(ox - atX) < (other.wide + wide) / 2 && Math.abs(oy - atY) < (other.tall + hit.tall) / 2;
      if (other !== hit && isHidden) other.until = Math.min(other.until, other.age + LIFE.wordOut);
    });
    words[i]!.set(atX, atY, 0.001, -0.12 * side);
  }

  /** La pagina cambia: i colpi restano su quella che se ne va. `isOnLeaf`: è lei il foglio che si muove. */
  leave(isOnLeaf: boolean): void {
    this.forget();
    this.leaf = isOnLeaf ? 0 : 1;
    for (let i = 0; i < HITS; i++) {
      this.all[i]!.isLeft = true;
      this.all[i]!.wide = 0;
      this.paper.wounds[i]!.z = 1 - this.leaf;
      this.paper.words[i]!.z = 0;
    }
  }

  /** La pagina di prima è andata, e con lei i suoi colpi. */
  forget(): void {
    this.leaf = 0;
    for (let i = 0; i < HITS; i++) {
      if (this.all[i]!.isLeft) this.wipe(i);
      this.paper.wounds[i]!.z = 0;
    }
  }

  /** Il foglio lasciato a metà è tornato giù: i colpi sono di nuovo sulla pagina che si legge. */
  stay(): void {
    this.leaf = 0;
    for (let i = 0; i < HITS; i++) {
      this.all[i]!.isLeft = false;
      this.paper.wounds[i]!.z = 0;
    }
  }

  clear(): void {
    this.leaf = 0;
    for (let i = 0; i < HITS; i++) this.wipe(i);
  }

  private wipe(i: number): void {
    Object.assign(this.all[i]!, { age: 99, wide: 0, tall: 0, until: 0, isKept: false, isLeft: false });
    this.paper.wounds[i]!.set(0, 99, 0, 0);
    this.paper.words[i]!.z = 0;
  }

  step(dt: number): void {
    const { wounds, words } = this.paper;
    for (let i = 0; i < HITS; i++) {
      const hit = this.all[i]!;
      const wound = wounds[i]!;
      if (hit.age > LIFE.crack + LIFE.heal && wound.x === 0) continue;
      hit.age += dt;
      if (hit.isKept) hit.age = Math.min(hit.age, LIFE.crack - 0.01);
      const { age } = hit;
      wound.x = age < LIFE.crack ? 1 : Math.max(0, 1 - (age - LIFE.crack) / LIFE.heal) ** 1.5;
      // Col movimento ridotto le schegge non volano: resta il segno.
      wound.y = this.isCalm ? 9 : age;
      // La parola entra fuori misura e si ferma, poi si chiude.
      const left = hit.until - age;
      words[i]!.z = hit.wide * (left < LIFE.wordOut ? Math.max(0, left / LIFE.wordOut) : 1.7 - 0.7 * easeOutExpo(Math.min(1, age / 0.16)));
    }
  }
}
