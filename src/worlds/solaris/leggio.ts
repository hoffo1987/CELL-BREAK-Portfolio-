import * as THREE from 'three/webgpu';
import { float, mix, mrt, normalWorld, step, uniform, uv, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, WorldFrame } from '../../engine/worlds/types';
import { ink, Sheet } from './disegno';
import { dice, Heap, type Triple } from './heap';
import { sheetInk } from './materia';
import { bayer, HOT, paintRow, row } from './pixel';
import { CANDLE, FLAMES, FLOOR } from './ponte';
import { Arrival, type Corner, type Mark, type Tools, type Touch } from './posto';

/**
 * Il Cantario, il libro dei ricordi, aperto su un leggio di pietra. A sinistra un ricordo custodito, a destra uno incastonato:
 * le sue parole bruciano dalla fine, due ogni 60 millisecondi come nel gioco, e del ricordo resta il titolo.
 */

const LECTERN = new THREE.Vector3(7.6, FLOOR, -0.75);
const TILT = 0.42;
const PAGE = { w: 0.4, h: 0.54 };
const TILE = { w: 44, h: 58 };
const EMBER_SECONDS = 0.06;

interface Words {
  sheet: Sheet;
  count: number;
}

/** Due pagine affiancate. Il turno di un pixel è il posto della sua parola nella pagina, dalla prima all'ultima. */
function drawPages(): Words {
  const sheet = new Sheet(TILE.w * 2, TILE.h);
  const random = dice(1207);
  let count = 0;
  for (const side of [0, 1]) {
    const left = side * TILE.w;
    for (let y = 0; y < TILE.h; y++) {
      for (let x = 0; x < TILE.w; x++) {
        const isEdge = x === 0 || y === 0 || x === TILE.w - 1 || y === TILE.h - 1;
        sheet.dot(left + x, y, ink('carta', isEdge ? 0.62 : 0.8 + ((x * 5 + y * 3) % 17 === 0 ? -0.07 : 0)));
      }
    }
    // Il titolo resta anche dopo il fuoco: per questo il suo turno è zero.
    const margin = left + 5;
    sheet.rect(margin + 6, TILE.h - 8, 22, 2, ink('cobalto', 0.3));
    sheet.rect(margin + 9, TILE.h - 11, 14, 1, ink('ottoneScuro', 0.6));
    // Capolettera miniato: solo sulla pagina custodita.
    const capital = side === 0;
    if (capital) {
      sheet.rect(margin, TILE.h - 25, 11, 11, ink('cobalto', 0.45));
      const star = '....#.... ...###... ..#.#.#.. .#..#..#. ######### .#..#..#. ..#.#.#.. ...###... ....#....'.split(' ');
      sheet.stamp(margin + 1, TILE.h - 24, star, { '#': ink('ottone', 0.86) });
    }
    const lines: { x: number; y: number; w: number }[] = [];
    for (let line = 0; line < 12; line++) {
      const y = TILE.h - 16 - line * 3.25;
      let x = margin + (capital && line < 4 ? 13 : 0);
      const end = left + TILE.w - 5 - (line === 11 ? 14 : 0);
      while (x < end - 2) {
        const w = Math.min(end - x, 2 + Math.floor(random() * 6));
        lines.push({ x, y: Math.round(y), w });
        x += w + 2;
      }
    }
    lines.forEach((word, n) => {
      const turn = side === 0 ? 0 : (n + 1) / (lines.length + 1);
      for (let i = 0; i < word.w; i++) {
        sheet.dot(word.x + i, word.y, ink('travi', 0.42, turn));
        if (random() < 0.42) sheet.dot(word.x + i, word.y + 1, ink('travi', 0.5, turn));
      }
    });
    if (side === 1) count = lines.length;
  }
  return { sheet, count };
}

/** Il foglio non è piatto: si alza verso la cucitura e ricade ai bordi. */
function page(side: -1 | 1): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(PAGE.w, PAGE.h, 10, 1).rotateX(-Math.PI / 2).translate((side * PAGE.w) / 2, 0, 0);
  const position = geometry.getAttribute('position');
  const map = geometry.getAttribute('uv');
  for (let i = 0; i < position.count; i++) {
    const t = Math.abs(position.getX(i)) / PAGE.w;
    position.setY(i, 0.087 + 0.042 * Math.sin(Math.min(1, t * 0.92 + 0.08) ** 0.6 * Math.PI) - 0.004 * t);
    map.setX(i, (map.getX(i) + (side > 0 ? 1 : 0)) / 2);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Appena sopra il margine alto di una pagina. */
const mark = (side: number): Mark => [LECTERN.x + side * 0.21, FLOOR + 1.28, LECTERN.z - 0.32];

export class Leggio implements Corner {
  readonly group = new THREE.Group();
  readonly touches: readonly Touch[];
  readonly marks = { custodito: [mark(-1)], brucia: [mark(1)] };
  private readonly arrival = new Arrival('libro');
  /** 0 = tutte le parole, 1 = resta solo il titolo. */
  private readonly burnt = uniform(0);
  private readonly seconds: number;
  private isBurning = false;
  private wait = 0;
  private sprayed = 0;
  /** L'ultima parola indicata nella scheda, e quella che comanda ancora: la mano sul libro la scavalca finché non cambia. */
  private cue: string | null = null;
  private order: string | null = null;
  private readonly spot = new THREE.Vector3();
  private readonly right = new THREE.Object3D();

  constructor(private readonly tools: Tools) {
    const { keep, stage } = tools;
    this.group.position.copy(LECTERN);
    this.group.add(new THREE.Mesh(keep(stand()), stage));

    const book = new THREE.Group();
    book.position.set(0, 1.07, 0.02);
    book.rotation.x = TILT;
    book.add(new THREE.Mesh(keep(binding()), stage));
    const words = drawPages();
    this.seconds = Math.ceil(words.count / 2) * EMBER_SECONDS;
    const material = keep(this.paper(words.sheet));
    for (const side of [-1, 1] as const) book.add(new THREE.Mesh(keep(page(side)), material));
    book.add(this.right);
    this.group.add(book);

    const touch: Touch = {
      id: 'cantario',
      label: 'Brucia la pagina',
      at: LECTERN.clone().add(new THREE.Vector3(0, 1.1, 0)),
      radius: 0.62,
      act: () => {
        this.order = null;
        const isWhole = this.burnt.value === 0;
        if (isWhole) this.burn();
        else this.rewrite();
        tools.emit({ type: 'sfx', id: isWhole ? 'wire_spark' : 'paper_slide', gain: isWhole ? 0.35 : 0.6, rate: isWhole ? 0.7 : 1 });
      },
    };
    this.touches = [touch];
  }

  private paper(sheet: Sheet): THREE.MeshBasicNodeMaterial {
    const { keep, light } = this.tools;
    const { ramp, tone, turn } = sheetInk(keep(sheet.texture()), uv() as unknown as Vec2Node);
    const front = this.burnt.oneMinus();
    const isWord = step(0.0001, turn);
    // Le parole appena toccate dal fuoco restano accese un attimo, poi la carta torna bianca.
    const isGone = step(front, turn).mul(isWord);
    const isLit = isGone.mul(step(turn, front.add(0.07))).mul(step(this.burnt, 0.999));
    const lit = light.warm(normalWorld as unknown as Vec3Node, 0.35).mul(0.62).add(light.moon().mul(0.2)).add(light.sky().mul(0.1)).add(0.1);
    const plain = paintRow(mix(ramp, float(row('carta')), isGone) as unknown as FloatNode, mix(tone.mul(lit.add(0.18)), lit.mul(0.8), isGone) as unknown as FloatNode);
    const glow = paintRow(float(row('brace')) as unknown as FloatNode, bayer().mul(0.5).add(0.3) as unknown as FloatNode).mul(HOT);
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = vec4(mix(plain, glow, isLit), 1);
    material.mrtNode = mrt({ partId: vec4(0.9, 0.35, 0.2, 1) });
    return material;
  }

  private burn(): void {
    this.touches[0]!.label = 'Riscrivi la pagina';
    this.isBurning = true;
    this.sprayed = 0;
    if (!this.tools.reducedMotion) return;
    this.isBurning = false;
    this.burnt.value = 1;
  }

  private rewrite(): void {
    this.touches[0]!.label = 'Brucia la pagina';
    this.isBurning = false;
    this.burnt.value = 0;
  }

  update(frame: WorldFrame): void {
    if (this.arrival.check(frame) && this.burnt.value === 0) this.wait = 0.8;
    if (this.wait > 0) {
      this.wait -= frame.dt;
      if (this.wait <= 0 && !this.isBurning) this.burn();
    }
    // Le parole della scheda comandano la pagina: «custodito» la riscrive, «brucia» la brucia.
    if (frame.cue !== this.cue) this.cue = this.order = frame.cue;
    if (this.order === 'custodito' && this.burnt.value > 0) this.rewrite();
    if (this.order === 'brucia' && this.burnt.value === 0 && !this.isBurning) this.burn();
    if (!this.isBurning) return;
    this.burnt.value = Math.min(1, this.burnt.value + frame.dt / this.seconds);
    // Una brace ogni due parole, dal punto in cui la riga sta bruciando.
    const steps = Math.floor((this.burnt.value * this.seconds) / (EMBER_SECONDS * 1.4));
    if (steps > this.sprayed) {
      this.sprayed = steps;
      const left = 1 - this.burnt.value;
      this.right.position.set(0.05 + ((left * 12) % 1) * (PAGE.w - 0.1), 0.12, PAGE.h * (0.27 + (left * 12) / 12 / 1.45 - 0.5));
      this.right.getWorldPosition(this.spot);
      this.tools.sparks.spray(this.spot, 2, { kind: 'ember', speed: 0.09, lift: 0.34, spread: [0.05, 0.01, 0.01] });
    }
    if (this.burnt.value === 1) this.isBurning = false;
  }

  reset(): void {
    this.burnt.value = 0;
    this.isBurning = false;
    this.wait = 0;
    this.cue = this.order = null;
    this.touches[0]!.label = 'Brucia la pagina';
  }
}

/** Il leggio: piede a ottagoni, piano inclinato con la cornice, la bacchetta d'ottone che ferma il libro, la candela. */
function stand(): THREE.BufferGeometry {
  const heap = new Heap();
  const part = 4;
  const foot = { isPlain: true, turn: [0, Math.PI / 8, 0] as const };
  heap.lathe('pietra', [[0.64, 0], [0.64, 0.1], [0.58, 0.14], [0.48, 0.14]], 8, { ...foot, part, shade: 0.72 });
  heap.lathe('pietra', [[0.48, 0.14], [0.48, 0.23], [0.42, 0.27], [0.3, 0.28], [0.23, 0.36], [0.2, 0.42]], 8, { ...foot, part: 1, shade: 0.8 });
  heap.lathe('pietra', [[0.2, 0.4], [0.17, 0.72], [0.24, 0.8], [0.24, 0.85], [0.36, 0.95]], 8, { ...foot, part, shade: 0.8 });
  heap.lathe('ottoneScuro', [[0.18, 0.55], [0.225, 0.57], [0.225, 0.62], [0.18, 0.64]], 8, { ...foot, part: 3 });

  /** Un pezzo appoggiato sul piano inclinato: `up` è la distanza dal piano. */
  const [sin, cos] = [Math.sin(TILT), Math.cos(TILT)];
  const onDesk = (x: number, up: number, z: number): Triple => [x, 1.02 + up * cos - z * sin, 0.02 + up * sin + z * cos];
  const turn = [TILT, 0, 0] as const;
  heap.box('pietra', onDesk(0, 0, 0), [1.2, 0.07, 0.8], { part, isPlain: true, turn, shade: 0.6 });
  for (const side of [-1, 1]) {
    heap.box('pietra', onDesk(0, 0.03, side * 0.37), [1.24, 0.09, 0.07], { part: 1, isPlain: true, turn, shade: 0.9 });
    heap.box('pietra', onDesk(side * 0.585, 0.03, 0), [0.07, 0.09, 0.68], { part: 1, isPlain: true, turn, shade: 0.9 });
    for (const z of [-0.37, 0.37]) heap.lathe('ottone', [[0.05, 0.07], [0.04, 0.1], [0, 0.12]], 4, { at: onDesk(side * 0.585, 0, z), part: 3 });
  }
  heap.box('ottone', onDesk(0, 0.1, 0.35), [0.94, 0.035, 0.03], { part: 3, turn });

  // La candela sta in piano, su una mensolina a sinistra: è la sua luce che si vede sulla pagina.
  const candle: [number, number, number] = [FLAMES[CANDLE]![0] - LECTERN.x, 1.12, FLAMES[CANDLE]![2] - LECTERN.z];
  heap.box('pietra', [candle[0], 1.05, candle[2]], [0.24, 0.1, 0.24], { part, isPlain: true, shade: 0.85 });
  heap.lathe('ottone', [[0, 0], [0.095, 0], [0.105, 0.025], [0.04, 0.035], [0.04, 0.06], [0, 0.06]], 8, { at: [candle[0], candle[1] - 0.02, candle[2]], part: 3 });
  heap.lathe('carta', [[0, 0.03], [0.034, 0.03], [0.034, 0.2], [0.02, 0.21], [0, 0.205]], 8, { at: candle, part: 2, shade: 0.9 });
  heap.lathe('carta', [[0, 0.08], [0.014, 0.09], [0.012, 0.18], [0, 0.18]], 5, { at: [candle[0] + 0.032, candle[1], candle[2] + 0.014], part: 2 });
  heap.lathe('brace', [[0, 0.215], [0.018, 0.235], [0.012, 0.27], [0, 0.31]], 5, { at: candle, shade: CANDLE });
  return heap.merge();
}

/** Coperta di cuoio blu con i cantonali, i due blocchi di pagine e il segnalibro. */
function binding(): THREE.BufferGeometry {
  const heap = new Heap();
  heap.box('cobalto', [0, 0.015, 0], [0.9, 0.03, 0.62], { part: 6, isPlain: true });
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) heap.box('ottone', [x * 0.42, 0.02, z * 0.28], [0.08, 0.036, 0.08], { part: 3 });
    // Il taglio dei fogli: strisce chiare e scure.
    for (let i = 0; i < 4; i++) heap.box('carta', [x * 0.205, 0.038 + i * 0.013, 0], [0.4 - i * 0.004, 0.012, 0.545], { shade: i % 2 === 0 ? 0.72 : 0.95, part: 2 });
  }
  heap.box('viola', [0.04, 0.1, 0.3], [0.03, 0.012, 0.16], { part: 7 });
  heap.box('viola', [0.04, 0.03, 0.39], [0.03, 0.14, 0.012], { part: 7 });
  return heap.merge();
}
