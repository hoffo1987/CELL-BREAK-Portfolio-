import * as THREE from 'three/webgpu';
import { attribute, fract, int, max, mix, mrt, packNormalToRGB, positionGeometry, step, uniform, uniformArray, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { PortfolioMode, ProjectEntry } from '../../types/project';
import type { AudioBands } from '../artifacts/types';
import type { CelMaterials } from '../celPipeline';
import { slotIndex } from '../palette';
import { clamp, Spring } from '../physics';
import { atStretch, CAP, composeTitle, STRETCH_MAX, STRETCH_MIN, wildness } from './fit';
import { type GlyphFile, Letters } from './letters';

/**
 * Il titolo gigante, in piedi nella scena. Ogni lettera è un solido con le sue molle, e la sua larghezza è l'asse `wdth`
 * del font interpolato nel vertex shader: allargarne una stringe le vicine, e la riga resta sempre piena.
 */

/** Il titolo più lungo ha 23 lettere. */
const MAX_LETTERS = 40;
/** Distanza dietro l'oggetto, in unità mondo. */
export const TITLE_DEPTH = 4.5;
/** Aria massima tra due lettere, in em, quando la riga alla larghezza massima non basta a riempire la fascia. */
const MAX_TRACKING = 0.34;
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

const LETTER_SPRINGS = {
  stretch: { stiffness: 210, damping: 15 },
  rise: { stiffness: 330, damping: 17 },
  turn: { stiffness: 260, damping: 14 },
  slam: { stiffness: 420, damping: 24 },
  up: { stiffness: 520, damping: 34 },
} as const;

/** Riquadro del titolo in pixel CSS, dall'angolo in alto a sinistra del palco. */
export interface TitleBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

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
  /** Centro nel piano del titolo, aggiornato a ogni fotogramma. */
  x: number;
  y: number;
  /** Metà larghezza e metà altezza, per sapere se il puntatore ci sta sopra. */
  half: number;
  tall: number;
}

interface Line {
  size: number;
  /** Linea di base, in unità mondo rispetto al centro del riquadro. */
  baseline: number;
  tracking: number;
  letters: Letter[];
}

export class TitleRig {
  readonly root = new THREE.Group();
  private readonly letters: Letters;
  private readonly material: THREE.MeshBasicNodeMaterial;
  private readonly place = Array.from({ length: MAX_LETTERS }, () => new THREE.Vector4(0, 0, 0, 100));
  private readonly motion = Array.from({ length: MAX_LETTERS }, () => new THREE.Vector4(0, 1, 0, 0));
  private readonly tones = [new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1)];
  /** Colore, e in `w` quanto la lettera si lascia schiacciare di lato. */
  private readonly toneOf = Array.from({ length: MAX_LETTERS }, () => new THREE.Vector4(1, 1, 1, 1));
  private readonly shade = uniform(new THREE.Vector3());
  private mesh: THREE.Mesh | null = null;
  private lines: Line[] = [];
  private all: Letter[] = [];
  private text: { title: string; titleLines?: readonly string[]; mode: PortfolioMode } | null = null;
  private box: { width: number; height: number } = { width: 1, height: 1 };
  private isFolded = false;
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

  /** Cambia parola. Le lettere restano fuori scena finché non arriva `slam`. */
  setTitle({ title, titleLines }: Pick<ProjectEntry, 'title' | 'titleLines'>, mode: PortfolioMode): void {
    this.text = { title, titleLines, mode };
    this.compose();
  }

  /** `box` in pixel; `distance` è quanto dista la camera a riposo dall'oggetto. */
  layout(box: TitleBox, viewport: { width: number; height: number }, camera: { x: number; y: number; distance: number }, tanHalfFov: number): void {
    const depth = camera.distance + TITLE_DEPTH;
    const unit = (2 * depth * tanHalfFov) / viewport.height;
    this.root.position.set(
      camera.x + (box.left + box.width / 2 - viewport.width / 2) * unit,
      camera.y - (box.top + box.height / 2 - viewport.height / 2) * unit,
      -TITLE_DEPTH,
    );
    const next = { width: box.width * unit, height: box.height * unit };
    if (Math.abs(next.width - this.box.width) < 1e-4 && Math.abs(next.height - this.box.height) < 1e-4) return;
    this.box = next;
    this.compose();
  }

  private compose(): void {
    if (!this.text || this.box.width <= 1e-3) return;
    const { title, titleLines, mode } = this.text;
    const isWild = mode === 'bsides';
    const { width, height } = this.box;
    const fitted = composeTitle(title, titleLines, width * (isWild ? 0.98 : 1), height, this.letters.measure);
    const before = this.all;
    this.all = [];
    this.lines = fitted.map((line, row) => {
      const chars = [...line.text].map((char) => this.letters.known(char));
      const letters = chars.map((char, i): Letter => {
        const wild = isWild ? wildness(line.text, i) : 0;
        const known = before[this.all.length + i];
        // Al ridimensionamento la parola è la stessa: le molle in corso si tengono.
        const kept = known && known.char === char && before.length > 0 ? known : null;
        const letter: Letter = {
          char,
          advance: this.letters.advance(char, chars[i + 1]),
          width: this.letters.width(char),
          line: row,
          isBlank: char === ' ',
          tilt: wild * -0.087,
          lift: wild * 0.035,
          rest: line.stretch,
          stretch: kept?.stretch ?? new Spring(LETTER_SPRINGS.stretch, line.stretch),
          rise: kept?.rise ?? new Spring(LETTER_SPRINGS.rise),
          turn: kept?.turn ?? new Spring(LETTER_SPRINGS.turn),
          slam: kept?.slam ?? new Spring(LETTER_SPRINGS.slam, 1),
          up: kept?.up ?? new Spring(LETTER_SPRINGS.up, this.isFolded ? 0 : 1),
          wait: kept?.wait ?? 0,
          x: 0,
          y: 0,
          half: 0,
          tall: (line.size * CAP) / 2,
        };
        letter.stretch.target = line.stretch;
        if (!kept) letter.stretch.snap(line.stretch);
        return letter;
      });
      this.all.push(...letters);
      const used = letters.reduce((sum, letter) => sum + atStretch(letter.advance, line.stretch), 0) * line.size;
      const gaps = Math.max(1, letters.length - 1);
      return {
        size: line.size,
        baseline: height / 2 - line.y - line.size * CAP,
        tracking: clamp((width - used) / gaps / line.size, 0, MAX_TRACKING),
        letters,
      };
    });
    if (this.all.length > MAX_LETTERS) console.warn(`[cell-break] titolo troppo lungo: "${title}"`);
    this.all.length = Math.min(this.all.length, MAX_LETTERS);
    this.all.forEach((letter, i) => {
      // Sul lato B ogni terza lettera ha un altro colore, come in un volantino ritagliato.
      const inLine = this.lines[letter.line]!.letters.indexOf(letter);
      const tone = this.tones[isWild && inLine % 3 === 1 ? 1 : 0]!;
      this.toneOf[i]!.set(tone.x, tone.y, tone.z, 1);
    });
    if (this.all.map((l) => l.char).join('') !== before.map((l) => l.char).join('') || !this.mesh) this.rebuild();
    this.write();
  }

  private rebuild(): void {
    this.mesh?.geometry.dispose();
    this.mesh?.removeFromParent();
    this.mesh = new THREE.Mesh(this.letters.build(this.all.map((letter) => letter.char)), this.material);
    this.mesh.name = 'titolo:lettere';
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => undefined;
    this.root.add(this.mesh);
  }

  setTheme(): void {
    const { lit } = this.materials.uniforms.bands;
    this.tones[0]!.copy(lit[slotIndex('chalk')]!);
    // Una tinta scura sparirebbe nel fondo.
    this.tones[1]!.copy(lit[slotIndex('secondary')]!);
    const light = this.tones[1]!.dot(new THREE.Vector3(0.2126, 0.7152, 0.0722));
    if (light < 0.16) this.tones[1]!.lerp(new THREE.Vector3(1, 1, 1), 0.16 - light + 0.06);
    this.shade.value.copy(this.materials.uniforms.ink.value);
    if (this.text) this.compose();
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

    for (const line of this.lines) {
      const reach = line.size * 0.62;
      // Una riga già stretta ha poco da cedere: la lettera sotto il puntatore si allarga di quanto le vicine possono fare posto.
      const room = line.letters.reduce((sum, letter) => sum + atStretch(letter.advance, letter.rest) * (1 + SQUEEZE) - atStretch(letter.advance, STRETCH_MIN), 0);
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
        const goal = clamp(letter.rest + wants[i]! * GROWTH * Math.min(1, (room * 0.8) / Math.max(gain, 0.01)), STRETCH_MIN, STRETCH_MAX);
        excess += atStretch(letter.advance, goal) - atStretch(letter.advance, letter.rest);
        slack += 1 - wants[i]!;
        letter.stretch.target = goal;
      });
      // Ciò che una lettera guadagna le altre lo cedono: la riga resta lunga uguale.
      if (excess > 1e-4 && slack > 0.01) {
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
        const band = audio.live ? audio.spectrum[Math.min(15, Math.floor((i / line.letters.length) * 16))]! : 0;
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
      // La riga parte dal bordo sinistro del riquadro; respirando si allarga da entrambi i lati.
      let x = -this.box.width / 2 + (rest - total) / 2;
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
