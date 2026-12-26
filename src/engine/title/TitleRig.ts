import * as THREE from 'three/webgpu';
import { attribute, fract, int, max, mix, mrt, packNormalToRGB, positionGeometry, step, uniform, uniformArray, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { ProjectEntry } from '../../types/project';
import type { AudioBands } from '../artifacts/types';
import type { CelMaterials } from '../celPipeline';
import { linearToOklch, oklchToLinear, recede, slotIndex } from '../palette';
import { clamp, Spring } from '../physics';
import { REST_TAN } from '../rest';
import { atStretch, CAP, STRETCH_MAX, STRETCH_MIN, wildness } from './fit';
import { type GlyphFile, Letters } from './letters';
import { composeAround, type TitlePlace } from './shadow';

/**
 * Il titolo gigante, in piedi nella scena dietro l'oggetto, a cui fa posto. Ogni lettera è un solido con le sue molle, e la sua larghezza è
 * l'asse `wdth` del font interpolato nel vertex shader: allargarne una stringe le vicine, e la riga resta sempre piena.
 */

/** Il titolo più lungo ha 23 lettere. */
const MAX_LETTERS = 40;
/** Distanza dietro l'oggetto, in unità mondo. */
export const TITLE_DEPTH = 4.5;
/** Estrusione obliqua, in em: sempre in basso a destra, come l'ombra di un'insegna dipinta. */
const DROP = [0.042, -0.05, -0.05] as const;
/**
 * Di quanto i fianchi stanno dietro la faccia, in em. In Anybody certe lettere sono fatte di pezzi sovrapposti (la gamba della R, la coda della Q):
 * il fianco di un pezzo passa dentro l'altro, e alla stessa profondità della faccia si vedrebbe a trattini.
 */
const SINK = 0.004;

/** Unità al secondo dell'onda d'urto. */
const WAVE_SPEED = 17;
/** Di quanto si allarga, sull'asse `wdth`, la lettera sotto il puntatore. */
const GROWTH = 58;
/** Quanto le altre si lasciano schiacciare di lato quando sono già alla larghezza minima. */
const SQUEEZE = 0.12;

/** Con l'oggetto smontato il titolo arretra, e il bianco resta ai fili e alle targhette. Le lettere cambiano inchiostro a partire dall'oggetto: l'ultima dopo questi secondi. */
const SWEEP = 0.24;

const LETTER_SPRINGS = {
  stretch: { stiffness: 210, damping: 15 },
  rise: { stiffness: 330, damping: 17 },
  turn: { stiffness: 260, damping: 14 },
  slam: { stiffness: 420, damping: 24 },
  up: { stiffness: 520, damping: 34 },
} as const;

interface Letter {
  char: string;
  /** Avanzamento in em alle tre larghezze, crenatura compresa. */
  advance: readonly [number, number, number];
  width: readonly [number, number, number];
  line: number;
  isBlank: boolean;
  tilt: number;
  lift: number;
  /** Larghezza a riposo decisa dalla composizione. */
  rest: number;
  stretch: Spring;
  rise: Spring;
  turn: Spring;
  /** 0 = lontana, davanti alla camera; 1 = al suo posto. */
  slam: Spring;
  /** 1 = in piedi, 0 = ripiegata sulla sua linea di base. */
  up: Spring;
  /** Secondi prima che parta l'entrata. */
  wait: number;
  /** Arretrata, nelle tinte del set. */
  isBack: boolean;
  /** Secondi prima che cambi inchiostro. */
  dye: number;
  /** Centro nel piano del titolo, aggiornato a ogni fotogramma. */
  x: number;
  y: number;
  /** Metà larghezza e metà altezza, per sapere se il puntatore ci sta sopra. */
  half: number;
  tall: number;
}

/** Una riga, o uno dei due pezzi ai lati dell'oggetto. Unità mondo, dal centro del riquadro. */
interface Line {
  size: number;
  left: number;
  baseline: number;
  tracking: number;
  /** Quale bordo resta fermo quando le lettere respirano: 0 il sinistro, 1 il destro, 0.5 nessuno dei due. */
  anchor: number;
  letters: Letter[];
}

export class TitleRig {
  readonly root = new THREE.Group();
  private readonly letters: Letters;
  private readonly material: THREE.MeshBasicNodeMaterial;
  private readonly place = Array.from({ length: MAX_LETTERS }, () => new THREE.Vector4(0, 0, 0, 100));
  private readonly motion = Array.from({ length: MAX_LETTERS }, () => new THREE.Vector4(0, 1, 0, 0));
  private readonly tones = [new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1)];
  private readonly backTones = [new THREE.Vector3(), new THREE.Vector3()];
  /** Colore, e in `w` quanto la lettera si lascia schiacciare di lato. */
  private readonly toneOf = Array.from({ length: MAX_LETTERS }, () => new THREE.Vector4(1, 1, 1, 1));
  private readonly shade = uniform(new THREE.Vector3());
  private mesh: THREE.Mesh | null = null;
  private lines: Line[] = [];
  private all: Letter[] = [];
  private project: ProjectEntry | null = null;
  private placed: { place: TitlePlace; key: string } | null = null;
  private isFolded = false;
  private isBack = false;
  /** Un'onda che attraversa le lettere: parte da un colpo sull'oggetto. */
  private readonly waves: { x: number; y: number; age: number; strength: number }[] = [];

  constructor(
    file: GlyphFile,
    private readonly materials: CelMaterials,
    private readonly reducedMotion: boolean,
  ) {
    this.letters = new Letters(file);
    this.root.name = 'titolo';
    this.material = this.createMaterial();
  }

  private createMaterial(): THREE.MeshBasicNodeMaterial {
    const info = attribute<'vec2'>('aLetter', 'vec2');
    const id = int(info.x.add(0.5));
    const place = uniformArray(this.place, 'vec4').element(id) as unknown as THREE.Node<'vec4'>;
    const motion = uniformArray(this.motion, 'vec4').element(id) as unknown as THREE.Node<'vec4'>;
    const tone = uniformArray(this.toneOf, 'vec4').element(id) as unknown as THREE.Node<'vec4'>;
    const t = place.w.sub(100).div(50);
    const middle = positionGeometry.xy;
    const outline = middle
      .add(attribute<'vec2'>('aNarrow', 'vec2').sub(middle).mul(max(t.negate(), 0)))
      .add(attribute<'vec2'>('aWide', 'vec2').sub(middle).mul(max(t, 0)));
    // Attorno al centro della lettera: si ruota lì, ma si schiaccia dalla linea di base.
    const local = vec2(outline.x.sub(motion.w).mul(tone.w), outline.y.mul(motion.y).sub(CAP / 2));
    const c = motion.x.cos();
    const s = motion.x.sin();
    const turned = vec2(local.x.mul(c).sub(local.y.mul(s)), local.x.mul(s).add(local.y.mul(c)));
    const back = positionGeometry.z;
    const flat = turned.add(vec2(DROP[0], DROP[1]).mul(back)).mul(place.z).add(place.xy);

    // I fianchi quasi di taglio sbagliano la profondità di un pixel: si spingono indietro di altrettanto. La faccia è piatta e non si muove.
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1 });
    material.name = 'titolo';
    material.positionNode = vec3(flat, motion.z.add(back.mul(DROP[2]).sub(info.y.mul(SINK)).mul(place.z)));
    const side = varying(info.y) as unknown as THREE.Node<'float'>;
    material.colorNode = vec4(mix(varying(tone.xyz) as unknown as THREE.Node<'vec3'>, this.shade, step(0.5, side)), 1);
    const seed = varying(info.x) as unknown as THREE.Node<'float'>;
    material.mrtNode = mrt({
      // Alfa 0: il titolo non è l'oggetto, quindi niente filetto da adesivo.
      partId: vec4(fract(seed.mul(0.618).add(0.31)), fract(seed.mul(0.7549).add(0.57)), 0.15, 0),
      // Alfa 1: sta sempre a colori, anche dove il set è solo disegnato. Il fianco guarda di lato, così tra lui e la faccia la china è continua:
      // con la sola profondità, lì quasi uguale, uscirebbe a trattini.
      normal: vec4(packNormalToRGB(mix(vec3(0, 0, 1), vec3(0.62, -0.62, 0.48), step(0.5, side))), 1),
    });
    return material;
  }

  /** Il titolo di questo progetto, a questo posto. Senza `place` resta dov'era. */
  set(project: ProjectEntry, place: TitlePlace | null): void {
    const isNew = project !== this.project;
    const key = place ? JSON.stringify(place) : this.placed?.key;
    if (key === undefined || (!isNew && key === this.placed?.key)) return;
    this.project = project;
    if (place) this.placed = { place, key };
    this.compose(project, this.placed!.place, isNew);
  }

  private compose(project: ProjectEntry, place: TitlePlace, isNew: boolean): void {
    const { box, screen, framing } = place;
    const isWild = project.mode === 'bsides';
    // Dai pixel della pagina al piano del titolo, visto dalla camera a riposo: adesso può avere addosso il colpo di zoom del cambio, o l'obiettivo di un mondo.
    const unit = (2 * (framing.distance + TITLE_DEPTH) * REST_TAN) / screen.height;
    this.root.position.set(framing.x + (box.left + box.width / 2 - screen.width / 2) * unit, framing.y - (box.top + box.height / 2 - screen.height / 2) * unit, -TITLE_DEPTH);
    const fitted = composeAround(project, place, this.letters.measure);
    const before = this.all.map(({ char }) => char).join('');
    // Al ridimensionamento la parola è la stessa: le molle in corso si tengono. Gli spazi vanno e vengono con i tagli delle righe.
    const known = isNew ? [] : this.all.filter(({ isBlank }) => !isBlank);
    let order = 0;
    this.all = [];
    this.lines = fitted.map((line, index) => {
      const chars = [...line.text].map((char) => this.letters.known(char));
      const letters = chars.map((char, i): Letter => {
        const wild = isWild ? wildness(line.text, i) : 0;
        const isBlank = char === ' ';
        const kept = isBlank ? undefined : known[order++];
        const letter: Letter = {
          char,
          advance: this.letters.advance(char, chars[i + 1]),
          width: this.letters.width(char),
          line: index,
          isBlank,
          tilt: wild * -0.087,
          lift: wild * 0.035,
          rest: line.stretch,
          stretch: kept?.stretch ?? new Spring(LETTER_SPRINGS.stretch, line.stretch),
          rise: kept?.rise ?? new Spring(LETTER_SPRINGS.rise),
          turn: kept?.turn ?? new Spring(LETTER_SPRINGS.turn),
          slam: kept?.slam ?? new Spring(LETTER_SPRINGS.slam, 1),
          up: kept?.up ?? new Spring(LETTER_SPRINGS.up, this.isFolded ? 0 : 1),
          wait: kept?.wait ?? 0,
          isBack: kept?.isBack ?? this.isBack,
          dye: kept?.dye ?? 0,
          x: 0,
          y: 0,
          half: 0,
          tall: (line.size * unit * CAP) / 2,
        };
        letter.stretch.target = line.stretch;
        return letter;
      });
      this.all.push(...letters);
      const isTail = line.x > 0;
      const isHead = !isTail && (fitted[index + 1]?.x ?? 0) > 0;
      return {
        size: line.size * unit,
        left: (line.x - box.width / 2) * unit,
        baseline: (box.height / 2 - line.y - line.size * CAP) * unit,
        tracking: line.tracking,
        anchor: isTail ? 1 : isHead ? 0 : 0.5,
        letters,
      };
    });
    if (this.all.length > MAX_LETTERS) console.warn(`[cell-break] titolo troppo lungo: "${project.title}"`);
    this.all.length = Math.min(this.all.length, MAX_LETTERS);
    if (this.all.map(({ char }) => char).join('') !== before || !this.mesh) this.rebuild();
    this.paint();
    this.write();
  }

  /** Sul lato B ogni terza lettera ha un altro colore, come in un volantino ritagliato. */
  private paint(): void {
    const isWild = this.project?.mode === 'bsides';
    this.all.forEach((letter, i) => {
      const tones = letter.isBack ? this.backTones : this.tones;
      const { x, y, z } = tones[isWild && this.lines[letter.line]!.letters.indexOf(letter) % 3 === 1 ? 1 : 0]!;
      this.toneOf[i]!.set(x, y, z, this.toneOf[i]!.w);
    });
  }

  /** Il titolo lascia la scena ai pezzi dell'oggetto, o se la riprende. */
  setBack(isBack: boolean): void {
    if (this.isBack === isBack) return;
    this.isBack = isBack;
    const reach = this.all.reduce((far, letter) => Math.max(far, Math.abs(letter.x)), 0.01);
    for (const letter of this.all) {
      if (this.reducedMotion) letter.isBack = isBack;
      else letter.dye = 0.01 + (Math.abs(letter.x) / reach) * SWEEP;
    }
    this.paint();
  }

  /** La mesh resta sempre la stessa: buttandola, il renderer butterebbe con lei lo shader del titolo e lo ricompilerebbe nel fotogramma del taglio. */
  private rebuild(): void {
    const geometry = this.letters.build(this.all.map((letter) => letter.char));
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.geometry = geometry;
      return;
    }
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'titolo:lettere';
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => undefined;
    this.root.add(this.mesh);
  }

  setTheme(): void {
    const { lit } = this.materials.uniforms.bands;
    this.tones[0]!.copy(lit[slotIndex('chalk')]!);
    // Una tinta scura sparirebbe nel fondo. È la stessa regola di `.hero-line`: si schiarisce, ma resta della sua tinta.
    const { x, y, z } = lit[slotIndex('secondary')]!;
    const second = linearToOklch([x, y, z]);
    this.tones[1]!.set(...oklchToLinear({ ...second, l: Math.max(second.l, 0.6) })).max(new THREE.Vector3());
    (['accent', 'secondary'] as const).forEach((slot, i) => {
      const { x: r, y: g, z: b } = lit[slotIndex(slot)]!;
      this.backTones[i]!.set(...oklchToLinear(recede(linearToOklch([r, g, b])))).max(new THREE.Vector3());
    });
    this.shade.value.copy(this.materials.uniforms.ink.value);
    this.paint();
  }

  /** Il titolo si ripiega come una fila di cartoncini e lascia il posto alla tavola indice. Resta giù finché non lo si rialza, anche se cambia parola. */
  fold(isFolded: boolean, direction = 1): void {
    if (this.isFolded === isFolded) return;
    this.isFolded = isFolded;
    this.all.forEach((letter, i) => {
      letter.up.target = isFolded ? 0 : 1;
      if (this.reducedMotion || !isFolded) letter.up.snap(letter.up.target);
      else letter.wait = i * 0.012;
    });
    if (isFolded || this.reducedMotion) this.write();
    else this.slam(direction, 0.02);
  }

  /** Le lettere arrivano addosso allo schermo e si piantano al loro posto, una dopo l'altra. */
  slam(direction: number, delay = 0): void {
    if (this.reducedMotion || this.isFolded) return;
    const count = this.all.length;
    this.all.forEach((letter, i) => {
      const order = direction > 0 ? i : count - 1 - i;
      letter.slam.snap(0);
      letter.slam.target = 1;
      letter.wait = delay + order * 0.026;
      letter.turn.snap(0);
      letter.turn.value = direction * -0.35;
      letter.rise.snap(0);
      letter.stretch.value = STRETCH_MIN;
    });
    this.write();
  }

  /** Un colpo in `x, y` (piano del titolo): l'onda raggiunge ogni lettera col suo ritardo. */
  shock(x: number, y: number, strength: number): void {
    if (this.reducedMotion) return;
    if (this.waves.length > 3) this.waves.shift();
    this.waves.push({ x: x - this.root.position.x, y: y - this.root.position.y, age: 0, strength });
  }

  /** La lettera nel punto `x, y` del piano del titolo, come posto da 0 a 1 nella parola. */
  at(x: number, y: number): number | null {
    const [px, py] = [x - this.root.position.x, y - this.root.position.y];
    const index = this.all.findIndex((letter) => !letter.isBlank && Math.abs(px - letter.x) < letter.half && Math.abs(py - letter.y) < letter.tall);
    return index < 0 ? null : index / Math.max(1, this.all.length - 1);
  }

  /** Un dito sulla lettera: salta, si allarga e fa ballare le vicine. */
  poke(x: number, y: number): void {
    if (this.reducedMotion) return;
    const [px, py] = [x - this.root.position.x, y - this.root.position.y];
    for (const letter of this.all) {
      const near = Math.exp(-(((letter.x - px) / (letter.half + 0.3)) ** 2) - ((letter.y - py) / (letter.tall + 0.3)) ** 2);
      if (near < 0.05) continue;
      letter.rise.kick(-9 * near);
      letter.stretch.kick(520 * near);
      letter.turn.kick((letter.x < px ? 1 : -1) * 2.6 * near);
    }
  }

  /** `pointer` nel piano del titolo, null se il puntatore non è sul palco. */
  update(dt: number, pointer: THREE.Vector2 | null, audio: AudioBands): void {
    if (this.all.length === 0 || dt === 0) return;
    for (const wave of this.waves) {
      const from = wave.age * WAVE_SPEED;
      wave.age += dt;
      const to = wave.age * WAVE_SPEED;
      for (const letter of this.all) {
        const distance = Math.hypot(letter.x - wave.x, letter.y - wave.y);
        if (distance < from || distance >= to) continue;
        const force = wave.strength * Math.max(0.15, 1 - distance / 14);
        letter.rise.kick(5.5 * force);
        letter.turn.kick((letter.x < wave.x ? 1 : -1) * 3.4 * force);
        letter.stretch.kick(-260 * force);
      }
    }
    while (this.waves[0] && this.waves[0].age > 1.6) this.waves.shift();

    let hasDyed = false;
    for (const letter of this.all) {
      if (letter.dye <= 0) continue;
      letter.dye -= dt;
      if (letter.dye > 0) continue;
      hasDyed = true;
      letter.isBack = this.isBack;
      // Il colpo del timbro.
      letter.rise.kick(-3.2);
    }
    if (hasDyed) this.paint();

    for (const line of this.lines) {
      const reach = line.size * 0.62;
      // Una riga già stretta ha poco da cedere: la lettera sotto il puntatore si allarga di quanto le vicine possono fare posto.
      const room = line.letters.reduce((sum, letter) => sum + atStretch(letter.advance, letter.rest) * (1 + SQUEEZE) - atStretch(letter.advance, STRETCH_MIN), 0);
      const isAlone = line.letters.length === 1;
      let excess = 0;
      let slack = 0;
      const wants = line.letters.map((letter) => {
        if (!pointer || this.reducedMotion || letter.isBlank) return 0;
        const dx = pointer.x - this.root.position.x - letter.x;
        const dy = (pointer.y - this.root.position.y - letter.y) * 1.25;
        return Math.exp(-(dx * dx + dy * dy) / (2 * reach * reach));
      });
      line.letters.forEach((letter, i) => {
        const gain = atStretch(letter.advance, Math.min(STRETCH_MAX, letter.rest + GROWTH)) - atStretch(letter.advance, letter.rest);
        // Una lettera sola nel suo pezzo non chiede posto a nessuno: cresce verso l'oggetto.
        const share = isAlone ? 0.6 : Math.min(1, (room * 0.8) / Math.max(gain, 0.01));
        const goal = clamp(letter.rest + wants[i]! * GROWTH * share, STRETCH_MIN, STRETCH_MAX);
        excess += atStretch(letter.advance, goal) - atStretch(letter.advance, letter.rest);
        slack += 1 - wants[i]!;
        letter.stretch.target = goal;
      });
      // Ciò che una lettera guadagna le altre lo cedono: la riga resta lunga uguale.
      if (excess > 1e-4 && slack > 0.01 && !isAlone) {
        line.letters.forEach((letter, i) => {
          const perUnit = (letter.advance[2] - letter.advance[0]) / (STRETCH_MAX - STRETCH_MIN);
          const share = (excess * (1 - wants[i]!)) / slack;
          letter.stretch.target = clamp(letter.stretch.target - share / Math.max(perUnit, 0.002), STRETCH_MIN, STRETCH_MAX);
        });
      }
      line.letters.forEach((letter, i) => {
        letter.wait = Math.max(0, letter.wait - dt);
        if (letter.wait > 0) return;
        letter.up.step(dt);
        const wasFar = letter.slam.value < 0.96;
        letter.slam.step(dt);
        // Atterrando la lettera si schiaccia e scuote le vicine.
        if (wasFar && letter.slam.value >= 0.96 && letter.slam.target === 1) letter.rise.kick(-6);
        const band = audio.live && !this.reducedMotion ? audio.spectrum[Math.min(15, Math.floor((i / line.letters.length) * 16))]! : 0;
        letter.rise.target = wants[i]! * 0.05 + band * 0.09;
        letter.stretch.step(dt);
        letter.rise.step(dt);
        letter.turn.step(dt);
      });
    }
    this.write();
  }

  /** Dalle molle agli array dello shader. */
  private write(): void {
    let index = 0;
    for (const line of this.lines) {
      const widths = line.letters.map((letter) => (atStretch(letter.advance, letter.stretch.value) + line.tracking) * line.size);
      let total = widths.reduce((sum, width) => sum + width, 0) - line.tracking * line.size;
      const rest = line.letters.reduce((sum, letter) => sum + (atStretch(letter.advance, letter.rest) + line.tracking) * line.size, 0) - line.tracking * line.size;
      // Le lettere già al minimo si schiacciano di lato, tranne quella che si sta allargando: la riga non esce dallo schermo.
      const gives = line.letters.map((letter) => 1 - clamp((letter.stretch.value - letter.rest) / 26, 0, 1));
      const pool = widths.reduce((sum, width, i) => sum + width * gives[i]!, 0);
      const squeeze = pool > 0 ? clamp((total - rest) / pool, 0, SQUEEZE * 1.4) : 0;
      gives.forEach((give, i) => {
        gives[i] = 1 - squeeze * give;
        widths[i]! *= gives[i]!;
      });
      total -= squeeze * pool;
      // Respirando la riga si allarga da entrambi i lati; i due pezzi ai lati dell'oggetto solo verso di lui.
      let x = line.left + (rest - total) * line.anchor;
      line.letters.forEach((letter, i) => {
        if (index >= MAX_LETTERS) return;
        const half = atStretch(letter.width, letter.stretch.value) / 2;
        const far = 1 - letter.slam.value;
        letter.half = half * gives[i]! * line.size;
        letter.x = x + letter.half;
        this.toneOf[index]!.w = gives[i]!;
        letter.y = line.baseline + (CAP / 2 + letter.lift) * line.size;
        // Lontana dalla posa la lettera è davanti, grande e spostata verso il centro: arriva come un timbro.
        const up = clamp(letter.up.value, 0, 1.2);
        const isHidden = letter.isBlank || up < 0.02 || (letter.wait > 0 && !this.isFolded);
        this.place[index]!.set(letter.x * (1 - far * 0.35), letter.y * (1 - far * 0.35), isHidden ? 0 : line.size, clamp(letter.stretch.value, STRETCH_MIN, STRETCH_MAX));
        this.motion[index]!.set(letter.tilt + letter.turn.value, Math.max(0.3, 1 + letter.rise.value) * up, far * 9, half);
        x += widths[i]!;
        index++;
      });
    }
    for (; index < MAX_LETTERS; index++) this.place[index]!.z = 0;
  }

  dispose(): void {
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.root.removeFromParent();
  }
}
