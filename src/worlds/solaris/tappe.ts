import * as THREE from 'three/webgpu';
import { mix, normalWorld, positionView, step, uniform, uv, vec4 } from 'three/tsl';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node, WorldFrame } from '../../engine/worlds/types';
import { ink, measure, Sheet } from './disegno';
import { dice, Heap } from './heap';
import { sheetInk } from './materia';
import { paintRow, row, type RowName } from './pixel';
import { BRIDGE, FLOOR, onBridge, TOWER } from './ponte';
import { Arrival, type Corner, type Mark, type Tools, type Touch } from './posto';

/** Due delle tre soste sul ponte, una per racconto: il quadrante dei venti minuti e la stele delle parole. Quella in mezzo sta in `asse.ts`. */

/** I segni di un foglio che non si vedono sempre: quando compaiono, dal numero che portano, e intanto cosa c'è al loro posto. */
interface Veil {
  isShown(turn: FloatNode): FloatNode;
  under: RowName;
  /** Tono di ciò che sta sotto, da quello del segno e dalla luce che c'è. */
  tone(tone: FloatNode, lit: FloatNode): THREE.Node;
}

/** Un foglio appoggiato a una parete: prende la luce del posto in cui sta, con `lift` di luce sua. */
function posterMaterial({ light, keep }: Tools, sheet: Sheet, lift: number, veil: Veil): THREE.MeshBasicNodeMaterial {
  const { ramp, tone, turn, mask } = sheetInk(keep(sheet.texture()), uv() as unknown as Vec2Node);
  const N = normalWorld as unknown as Vec3Node;
  const lit = light.moon(N).mul(0.42).add(light.warm(N, 0.35).mul(0.7)).add(light.dusk(N).mul(0.4)).add(lift) as unknown as FloatNode;
  const material = new THREE.MeshBasicNodeMaterial();
  const shown = veil.isShown(turn);
  const color = paintRow(mix(row(veil.under), ramp, shown) as unknown as FloatNode, mix(veil.tone(tone, lit) as FloatNode, tone.mul(lit), shown) as unknown as FloatNode);
  material.colorNode = vec4(color, 1);
  material.maskNode = mask.greaterThan(0.5) as unknown as typeof material.maskNode;
  return material;
}

// ---------------------------------------------------------------- 1. il quadrante

const DIAL = { up: 8.3, radius: 1.95, size: 128 };
/** Quando un pixel dello schermo copre più di tanto, in metri, del quadrante restano le cinque tacche grosse: le cifre perderebbero pezzi. */
const LEGIBLE = 0.045;
const PLANNED = 20;
/** Il giro va da zero, in basso a sinistra, a 24: oltre il venti c'è solo la zona rossa. */
const angleOf = (minute: number): number => (-135 + minute * 11.25) * (Math.PI / 180);

function drawDial(): Sheet {
  const { size } = DIAL;
  const sheet = new Sheet(size, size);
  const middle = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [dx, dy] = [x - middle, y - middle];
      const r = Math.hypot(dx, dy);
      if (r > 62) continue;
      const minute = ((Math.atan2(dx, dy) * 180) / Math.PI + 135) / 11.25;
      const isOver = minute > PLANNED + 0.35 && minute < 24.2;
      if (r > 59) sheet.dot(x, y, ink('ottoneScuro', 0.9));
      else if (r > 57.5) sheet.dot(x, y, ink('travi', 0.05));
      else if (r > 47 && isOver) sheet.dot(x, y, ink('viola', (x + y) % 4 < 2 ? 0.95 : 0.6));
      else if (r < 22 && r > 20.6) sheet.dot(x, y, ink('ottoneScuro', 0.6, 1));
      else sheet.dot(x, y, ink('cobalto', r < 20.6 ? 0.34 : 0.22 + ((x * 3 + y * 5) % 23 === 0 ? 0.12 : 0)));
    }
  }
  for (let minute = 0; minute <= PLANNED; minute++) {
    const isFifth = minute % 5 === 0;
    const a = angleOf(minute);
    for (let r = isFifth ? 50 : 52; r < 56; r += 0.5) {
      const [x, y] = [middle + Math.sin(a) * r, middle + Math.cos(a) * r];
      if (isFifth) sheet.rect(Math.round(x - 1), Math.round(y - 1), 3, 3, ink('ottone', 0.98));
      else sheet.dot(Math.round(x), Math.round(y), ink('ottone', 0.8, 1));
    }
    if (!isFifth || minute === 0) continue;
    // Cifre grandi il doppio: anche rimpicciolite, sul telefono, non perdono pezzi.
    const label = String(minute);
    sheet.write(label, Math.round(middle + Math.sin(a) * 37 - measure(label, 2) / 2), Math.round(middle + Math.cos(a) * 37 - 7), () => ink('carta', 0.98, 1), 2);
  }
  return sheet;
}

export class Quadrante implements Corner {
  readonly group = new THREE.Group();
  readonly touches: readonly Touch[];
  readonly marks = { torre: [onBridge(0, 20.9, TOWER.z)], sfora: [onBridge(2.75, DIAL.up, TOWER.front + 0.3)] };
  private readonly hand: THREE.Mesh;
  private readonly pawl: THREE.Mesh;
  private readonly minute = new Spring({ stiffness: 60, damping: 13 }, 0);
  private readonly swing = new Spring({ stiffness: 260, damping: 14 }, 0);
  private readonly arrival = new Arrival('minuti');
  private readonly tip: THREE.Vector3;
  /** 0 = ferma, 1 = la lancetta corre, 2 = il cricchetto l'ha rimandata indietro. */
  private phase = 0;
  private clock = 0;
  private ticked = 0;

  constructor(private readonly tools: Tools) {
    const { keep, stage } = tools;
    const [x, y, z] = onBridge(0, DIAL.up, TOWER.front);
    this.group.position.set(x, y, z);
    const isLegible = step(positionView.z.negate().mul(tools.sparks.pixel), LEGIBLE);
    const veil: Veil = { isShown: (turn) => step(turn, isLegible) as unknown as FloatNode, under: 'cobalto', tone: (_, lit) => lit.mul(0.24) };
    const face = new THREE.Mesh(keep(new THREE.PlaneGeometry(DIAL.radius * 2, DIAL.radius * 2)), keep(posterMaterial(tools, drawDial(), 0.5, veil)));
    face.position.z = 0.14;
    const rim = new Heap();
    rim.lathe('ottone', [[1.86, 0], [2.02, 0.02], [2.08, 0.12], [2.02, 0.24], [1.9, 0.26], [1.86, 0.16]], 40, { turn: [Math.PI / 2, 0, 0], isSmooth: true, part: 3 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      rim.lathe('ferro', [[0.09, 0], [0.07, 0.07], [0, 0.1]], 6, { at: [Math.sin(a) * 1.97, Math.cos(a) * 1.97, 0.24], turn: [Math.PI / 2, 0, 0], part: 4 });
    }
    // Il cricchetto sta sul bordo, appena oltre il venti.
    const claw = new Heap();
    claw.box('ferro', [0, 0.02, 0], [0.62, 0.16, 0.12], { part: 6 });
    claw.box('ottone', [-0.36, 0, 0], [0.2, 0.34, 0.16], { part: 3 });
    claw.lathe('ottone', [[0.13, -0.08], [0.13, 0.08], [0, 0.1]], 8, { at: [0.3, 0.02, 0], turn: [Math.PI / 2, 0, 0], part: 3 });
    this.pawl = new THREE.Mesh(keep(claw.merge()), stage);
    const stop = angleOf(PLANNED + 0.9);
    this.pawl.position.set(Math.sin(stop) * 2.1, Math.cos(stop) * 2.1, 0.32);

    const needle = new Heap();
    // Corta: arrivata sul venti non lo copre.
    needle.box('ferro', [0, 0.28, 0], [0.11, 0.68, 0.05], { part: 6 });
    needle.box('ferro', [0, -0.26, 0], [0.18, 0.36, 0.05], { part: 6 });
    needle.box('ottone', [0, 0.59, 0], [0.22, 0.22, 0.06], { part: 3, turn: [0, 0, Math.PI / 4] });
    needle.lathe('ottone', [[0.17, 0], [0.15, 0.07], [0, 0.1]], 10, { turn: [Math.PI / 2, 0, 0], part: 3 });
    this.hand = new THREE.Mesh(keep(needle.merge()), stage);
    this.hand.position.z = 0.24;
    this.group.add(face, new THREE.Mesh(keep(rim.merge()), stage), this.pawl, this.hand);
    this.tip = new THREE.Vector3(x + Math.sin(stop) * 1.8, y + Math.cos(stop) * 1.8, z + 0.4);
    this.touches = [{ id: 'quadrante', label: 'Rilancia la lancetta', at: new THREE.Vector3(x, y, z), radius: 2, act: () => this.run() }];
  }

  private run(): void {
    this.phase = 1;
    this.clock = 0;
    this.ticked = 0;
    this.minute.snap(0);
    if (this.tools.reducedMotion) {
      this.phase = 2;
      this.minute.snap(PLANNED);
    }
  }

  update(frame: WorldFrame): void {
    const { dt } = frame;
    if (this.arrival.check(frame)) this.run();
    if (this.phase === 1) {
      this.clock += dt;
      // Corre sempre più svelta, passa il venti e finisce nel rosso.
      const t = Math.min(1, this.clock / 1.9);
      this.minute.snap(23.6 * t ** 1.7);
      const fifth = Math.floor(this.minute.value / 5);
      if (fifth > this.ticked && fifth <= 4) {
        this.ticked = fifth;
        this.tools.emit({ type: 'sfx', id: 'crown_tick', gain: 0.4, rate: 0.9 + fifth * 0.05 });
      }
      if (this.clock > 2.15) {
        this.phase = 2;
        this.minute.target = PLANNED;
        this.minute.kick(-95);
        this.swing.kick(24);
        this.tools.emit({ type: 'sfx', id: 'wood_block', gain: 0.8, rate: 0.75 });
        this.tools.sparks.spray(this.tip, 14, { kind: 'gold', speed: 1.5, lift: 1.4, spread: [0.05, 0.05, 0.02] });
      }
    } else this.minute.step(dt);
    this.swing.step(dt);
    this.hand.rotation.z = -angleOf(this.minute.value);
    this.pawl.rotation.z = 0.5 - this.swing.value * 0.5;
  }

  reset(): void {
    this.phase = 0;
    this.minute.snap(0);
    this.swing.snap(0);
  }
}

// ---------------------------------------------------------------- 3. la stele

const STELE = { s: -16.7, w: 2.5, h: 2.35, up: 0.42, z: BRIDGE.z - 2.28 };
const WORDS = ['CANTOMECCANICA', 'CONTROCANTO', 'CADENZA'] as const;
const LETTERS = WORDS.join('').length;

/** Sopra ogni parola nuova resta lo sfregio di quella vecchia, scalpellata via. */
function drawStele(): Sheet {
  const sheet = new Sheet(100, 94);
  const random = dice(616);
  for (let y = 0; y < 94; y++) {
    for (let x = 0; x < 100; x++) {
      const isFrame = x < 3 || y < 3 || x > 96 || y > 90;
      const isGroove = !isFrame && (x < 5 || y < 5 || x > 94 || y > 88);
      sheet.dot(x, y, ink('pietra', isGroove ? 0.22 : isFrame ? 1 : 0.86 + (random() < 0.04 ? -0.2 : 0)));
    }
  }
  let letter = 0;
  WORDS.forEach((word, n) => {
    const base = 66 - n * 28;
    const left = Math.round((100 - measure(word)) / 2);
    // Colpi di scalpello, tutti nello stesso verso.
    const scar = Math.round(measure(word) * 0.72);
    for (let i = 0; i < scar * 5; i++) {
      const [x, y] = [Math.round(50 - scar / 2 + random() * scar), Math.round(base + 11 + random() * 7)];
      for (let k = 0; k < 3; k++) sheet.dot(x + k, y + k, ink('pietra', k === 0 ? 1 : random() < 0.5 ? 0.5 : 0.34));
    }
    for (let i = 0; i < 5; i++) sheet.rect(Math.round(50 - scar / 2 + (scar * (i + 0.3)) / 5), base + 11 + (i % 3) * 2, 1, 4, ink('pietra', 0.2));
    const start = letter;
    sheet.write(word, left + 1, base - 1, () => ink('pietra', 0.18));
    sheet.write(word, left, base, (i) => ink('ottone', 1, (start + i + 1) / (LETTERS + 1)));
    letter += word.length;
  });
  return sheet;
}

export class Stele implements Corner {
  readonly group = new THREE.Group();
  readonly touches: readonly Touch[];
  readonly marks: Readonly<Record<string, readonly Mark[]>>;
  private readonly arrival = new Arrival('parole');
  /** Lettere già incise, da 0 a 1. */
  private readonly carved = uniform(0);
  private isCarving = false;
  private struck = 0;
  private readonly chip = new THREE.Vector3();

  constructor(private readonly tools: Tools) {
    const { keep, stage } = tools;
    const [x] = onBridge(STELE.s, 0, 0);
    const { w, h, up, z } = STELE;
    const slab = new Heap();
    const part = 4;
    slab.box('pietra', [x, FLOOR + 0.1, z - 0.1], [w + 0.7, 0.2, 0.9], { part, isPlain: true });
    slab.box('pietra', [x, FLOOR + 0.3, z - 0.1], [w + 0.36, 0.24, 0.62], { part, isPlain: true });
    slab.box('pietra', [x, FLOOR + up + h / 2, z - 0.15], [w, h, 0.28], { part, isPlain: true });
    slab.box('pietra', [x, FLOOR + up + h + 0.08, z - 0.13], [w + 0.24, 0.17, 0.42], { part: 1, isPlain: true });
    slab.slab('pietra', [[-w / 2 - 0.05, 0], [w / 2 + 0.05, 0], [0.5, 0.36], [-0.5, 0.36]], 0.3, { at: [x, FLOOR + up + h + 0.16, z - 0.28], part, isPlain: true });
    slab.lathe('ottone', [[0.13, 0], [0.13, 0.05], [0, 0.08]], 4, { at: [x, FLOOR + up + h + 0.33, z + 0.03], turn: [Math.PI / 2, 0, 0], part: 3 });
    const front = this.carved;
    // Le lettere non ancora incise sono solo un segno scuro nella pietra.
    const veil: Veil = { isShown: (turn) => step(turn, front) as unknown as FloatNode, under: 'pietra', tone: (tone) => tone.mul(0.3) };
    const poster = keep(posterMaterial(tools, drawStele(), 0.24, veil));
    const face = new THREE.Mesh(keep(new THREE.PlaneGeometry(w - 0.02, h - 0.02)), poster);
    face.position.set(x, FLOOR + up + h / 2, z);
    this.group.add(new THREE.Mesh(keep(slab.merge()), stage), face);
    this.touches = [{ id: 'stele', label: 'Incidi di nuovo', at: new THREE.Vector3(x, FLOOR + 1.5, z), radius: 1.25, act: () => this.carve() }];
    // Accanto alla riga, come nei menu.
    this.marks = Object.fromEntries(WORDS.map((word, i) => [word.toLowerCase(), [[x - w / 2 - 0.24, FLOOR + up + ((69 - i * 28) / 94) * h, z] as const]]));
  }

  private carve(): void {
    this.carved.value = this.tools.reducedMotion ? 1 : 0;
    this.isCarving = !this.tools.reducedMotion;
    this.struck = 0;
  }

  update(frame: WorldFrame): void {
    if (this.arrival.check(frame)) this.carve();
    if (!this.isCarving) return;
    this.carved.value = Math.min(1, this.carved.value + frame.dt / 2.2);
    if (this.carved.value === 1) this.isCarving = false;
    const letter = Math.floor(this.carved.value * (LETTERS + 1));
    if (letter <= this.struck || letter > LETTERS) return;
    this.struck = letter;
    // Una lettera, un colpo di scalpello: la scheggia salta da dove si sta incidendo.
    let index = letter - 1;
    let line = 0;
    while (index >= WORDS[line]!.length) index -= WORDS[line++]!.length;
    const [x] = onBridge(STELE.s, 0, 0);
    this.chip.set(x + ((index + 0.5) * 6 - measure(WORDS[line]!) / 2) * (STELE.w / 100), FLOOR + STELE.up + ((69 - line * 28) / 94) * STELE.h, STELE.z + 0.05);
    this.tools.sparks.spray(this.chip, 2, { kind: 'dust', speed: 0.35, lift: 0.5, spread: [0.03, 0.03, 0] });
    if (letter % 4 === 1) this.tools.emit({ type: 'sfx', id: 'press_stamp', gain: 0.16, rate: 1.9 });
  }

  reset(): void {
    this.carved.value = 0;
    this.isCarving = false;
  }
}
