import * as THREE from 'three/webgpu';
import { ASPECT, type Block, HUB_AT, JITTER, MODES, OUTPUT, reliefFaces, type ReliefFace } from '../../worlds/fsr4/diorama';
import { Upscaler } from '../../worlds/fsr4/upscaler';
import type { SlotName } from '../palette';
import { Spring, SPRINGS } from '../physics';
import { box, cylinder, FACE_FRONT, type SolidGroup } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * FSR 4: un fotogramma aperto in lastre su una guida, nell'ordine in cui la mod le consegna.
 * In fondo il colore disegnato in piccolo, poi profondità, movimento e jitter; davanti l'immagine ricostruita.
 * Le lastre non sono figure: le calcola `Upscaler`, e i tre comandi del banco cambiano davvero ciò che mostrano.
 */

/** Le lastre sono girate rispetto al banco, così ognuna sporge da quella davanti. */
const TURN = -0.35;
const W = 1.9;
const H = W / ASPECT;
const STEP = { y: 0.44, z: 0.7 };
const FRONT = { y: -0.42, z: 1.3 };
/** Un trentaquattresimo della larghezza: nel mondo la cornice diventa una riga di pixel e deve starci intera. */
const BORDER = W / 34;
/** Il pavimento del banco. */
const GROUND = -1.42;

/** Dal piano delle lastre (x di lato, z verso chi guarda) alle coordinate dell'oggetto. */
const place = (x: number, y: number, z: number): [number, number, number] => [x * Math.cos(TURN) + z * Math.sin(TURN), y, -x * Math.sin(TURN) + z * Math.cos(TURN)];

const PLATES = [
  { id: 'uscita', frame: 'accent' },
  { id: 'jitter', frame: 'tint2' },
  { id: 'movimento', frame: 'secondary' },
  { id: 'profondita', frame: 'glass' },
  { id: 'colore', frame: 'chalk' },
] as const satisfies readonly { id: string; frame: SlotName }[];
type PlateId = (typeof PLATES)[number]['id'];

const MONO = '"Departure Mono", monospace';
/** Quanto si vede la copia. Quella vera era più debole: qui deve leggersi anche in piccolo. */
const GHOST = 0.36;

// ------------------------------------------------------------------ disegni sulle lastre

/** Copia un fotogramma piccolo su una tela, un quadrato per pixel. */
class PixelCanvas {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d', { alpha: false })!;
  private image: ImageData | null = null;

  put(data: Uint8ClampedArray, w: number, h: number): void {
    if (this.image?.width !== w || this.image.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.image = this.ctx.createImageData(w, h);
    }
    this.image.data.set(data.subarray(0, w * h * 4));
    this.ctx.putImageData(this.image, 0, 0);
  }

  drawOn(ctx: CanvasRenderingContext2D): void {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
  }
}

/** Una freccia ogni pochi pixel: verso e lunghezza sono quelli del vettore. */
function drawArrows(ctx: CanvasRenderingContext2D, sim: Upscaler): void {
  const { width, height } = ctx.canvas;
  const columns = 12;
  const rows = 7;
  const reach = width / columns;
  ctx.strokeStyle = '#FFFFFF';
  ctx.fillStyle = '#FFFFFF';
  ctx.lineWidth = width / 190;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = ((column + 0.5) / columns) * width;
      const y = ((row + 0.5) / rows) * height;
      const at = (Math.floor(((row + 0.5) / rows) * sim.h) * sim.w + Math.floor(((column + 0.5) / columns) * sim.w)) * 2;
      const vx = sim.vectors[at]!;
      const vy = sim.vectors[at + 1]!;
      const speed = Math.hypot(vx, vy);
      if (speed < 1e-4) continue;
      const long = reach * Math.min(0.78, 0.3 + (speed / sim.fullScale) * 0.5);
      const ux = vx / speed;
      const uy = vy / speed;
      const head = reach * 0.17;
      ctx.beginPath();
      ctx.moveTo(x - (ux * long) / 2, y - (uy * long) / 2);
      ctx.lineTo(x + ux * (long / 2 - head), y + uy * (long / 2 - head));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + (ux * long) / 2, y + (uy * long) / 2);
      ctx.lineTo(x + ux * (long / 2 - head * 1.5) - uy * head, y + uy * (long / 2 - head * 1.5) + ux * head);
      ctx.lineTo(x + ux * (long / 2 - head * 1.5) + uy * head, y + uy * (long / 2 - head * 1.5) - ux * head);
      ctx.fill();
    }
  }
}

/** Ogni quadretto è un pixel del fotogramma piccolo; i punti sono i posti dove è già stato letto. */
function drawJitter(ctx: CanvasRenderingContext2D, sim: Upscaler, accent: string): void {
  const { width, height } = ctx.canvas;
  const columns = 6;
  const cell = width / columns;
  ctx.fillStyle = '#0B0D12';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#39404F';
  for (let x = 0; x <= width; x += cell) ctx.fillRect(x - 2, 0, 4, height);
  for (let y = cell * 0.7; y <= height; y += cell) ctx.fillRect(0, y - 2, width, 4);
  const done = Math.min(sim.samples, sim.phases);
  const now = (sim.phase + sim.phases - 1) % sim.phases;
  for (let i = 0; i < done; i++) {
    const phase = (now + sim.phases - i) % sim.phases;
    const [jx, jy] = JITTER[phase]!;
    const isNow = i === 0;
    const size = isNow ? cell * 0.19 : cell * (sim.phases > 40 ? 0.05 : 0.075);
    ctx.fillStyle = isNow ? '#FFFFFF' : accent;
    for (let row = 0; row < 5; row++) {
      for (let column = 0; column < columns; column++) ctx.fillRect((column + jx) * cell - size / 2, (row + jy - 0.3) * cell - size / 2, size, size);
    }
  }
}

// ------------------------------------------------------------------ bassorilievo della profondità

const RELIEF = 0.34;

/**
 * Ogni faccia visibile diventa un prisma che sporge quanto è vicina: davanti copre dietro, come nella profondità vera.
 * La coordinata della stampa è la vicinanza stessa, letta su una scala di grigi. `onBlock` riceve i vertici di ogni scatola.
 */
function reliefGeometry(faces: readonly ReliefFace[], [ox, oy]: readonly [number, number], onBlock: (from: number, to: number) => void): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const vertex = (x: number, y: number, near: number, isFloor: boolean): void => {
    positions.push((x * W) / 2 - ox, (y * H) / 2 - oy, isFloor ? 0 : 0.03 + near * RELIEF);
    uvs.push(near * (isFloor ? 0.4 : 1), 0.5);
  };
  let block: Block | null = null;
  let from = 0;
  for (const face of faces) {
    if (block && block !== face.block) {
      onBlock(from, positions.length / 3);
      from = positions.length / 3;
    }
    block = face.block;
    const p = face.points;
    for (let i = 1; i < p.length - 1; i++) for (const q of [p[0]!, p[i]!, p[i + 1]!]) vertex(...q, false);
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length]!;
      vertex(...a, true);
      vertex(...b, true);
      vertex(...b, false);
      vertex(...a, true);
      vertex(...b, false);
      vertex(...a, false);
    });
  }
  onBlock(from, positions.length / 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

// ------------------------------------------------------------------ oggetto

export function load(): Promise<ArtifactFactory> {
  return Promise.resolve(createFsr4);
}

function createFsr4({ kit, live, interactSfx, emit }: ArtifactContext): ArtifactRig {
  const sim = new Upscaler();
  kit.root.userData.upscaler = sim;

  // ---------------------------------------------------------------- tele
  const small = new PixelCanvas();
  const large = new PixelCanvas();
  const paintColor = (ctx: CanvasRenderingContext2D): void => {
    small.put(sim.color, sim.w, sim.h);
    small.drawOn(ctx);
  };
  const paintMotion = (ctx: CanvasRenderingContext2D): void => {
    small.put(sim.motion, sim.w, sim.h);
    small.drawOn(ctx);
    drawArrows(ctx, sim);
  };
  const paintJitter = (ctx: CanvasRenderingContext2D): void => drawJitter(ctx, sim, live.color('tint2'));
  const paintOutput = (ctx: CanvasRenderingContext2D): void => {
    large.put(sim.output, OUTPUT.w, OUTPUT.h);
    large.drawOn(ctx);
    if (sim.ghost < 0.01) return;
    // Il fantasma: tutta l'immagine letta con le misure sbagliate, a due terzi, e i bordi stirati oltre la fine.
    const { width: w, height: h } = ctx.canvas;
    const [gw, gh] = [(w * 2) / 3, (h * 2) / 3];
    ctx.globalAlpha = GHOST * sim.ghost;
    ctx.drawImage(large.canvas, 0, 0, gw, gh);
    ctx.drawImage(large.canvas, OUTPUT.w - 1, 0, 1, OUTPUT.h, gw, 0, w - gw, gh);
    ctx.drawImage(large.canvas, 0, OUTPUT.h - 1, OUTPUT.w, 1, 0, gh, gw, h - gh);
    ctx.globalAlpha = 1;
  };
  const color = live.custom(960, 540, paintColor, { crisp: true });
  const motion = live.custom(960, 540, paintMotion);
  const jitter = live.custom(1024, 576, paintJitter);
  const output = live.custom(960, 540, paintOutput);
  const repaintOutput = (): void => {
    paintOutput(output.ctx);
    output.commit();
  };
  const repaint = (): void => {
    paintColor(color.ctx);
    paintMotion(motion.ctx);
    paintJitter(jitter.ctx);
    for (const canvas of [color, motion, jitter]) canvas.commit();
    repaintOutput();
  };

  // ---------------------------------------------------------------- lastre
  const maps: Partial<Record<PlateId, THREE.Texture>> = { colore: color.texture, movimento: motion.texture, jitter: jitter.texture, uscita: output.texture };
  const planes = PLATES.map(({ id, frame }, i) => {
    const spread = 2 - i;
    const part = kit.part(id, {
      at: place(0, FRONT.y + STEP.y * i, FRONT.z - STEP.z * i),
      explode: [-0.36 * spread + 0.08, -0.17 * spread + 0.12, 0.1 * spread],
      anchor: place(i === 0 ? -W / 2 : W / 2, i === 0 ? -0.2 : 0.34, 0.05),
    });
    part.group.rotation.y = TURN;
    const plane = part.moving(`lastra-${id}`);
    for (const y of [-1, 1]) plane.add(box(W + BORDER * 2, BORDER, 0.12, 0.012), frame, { at: [0, (y * (H + BORDER)) / 2, 0] });
    for (const x of [-1, 1]) plane.add(box(BORDER, H, 0.12, 0.012), frame, { at: [(x * (W + BORDER)) / 2, 0, 0] });
    plane.add(box(W, H, 0.03, 0), 'rubber', { at: [0, 0, -0.035] });
    // Il piede che corre sulla guida.
    plane.add(box(0.34, 0.12, 0.2, 0.02), frame, { at: [0, -H / 2 - 0.11, 0] });
    const map = maps[id];
    if (map) {
      const face = id === 'uscita' ? plane : plane.moving(`stampa-${id}`).onlyIn('hub');
      face.surface(map, [W, H], { at: [0, 0, 0.002] });
    }
    return plane;
  });
  const reliefPlane = planes[PLATES.findIndex((p) => p.id === 'profondita')]!;
  const greys = live.custom(256, 4, (ctx) => {
    const ramp = ctx.createLinearGradient(0, 0, 256, 0);
    for (const [stop, grey] of [[0, '#000000'], [0.08, '#1B1B1B'], [0.24, '#686868'], [0.6, '#C4C4C4'], [0.88, '#FFFFFF']] as const) ramp.addColorStop(stop, grey);
    ctx.fillStyle = ramp;
    ctx.fillRect(0, 0, 256, 4);
  });
  /** Un rilievo è una superficie sola, ma ogni scatola tiene il suo contorno a china. */
  const addRelief = (target: SolidGroup, faces: readonly ReliefFace[], origin: readonly [number, number]): void => {
    const spans: [number, number][] = [];
    const geometry = reliefGeometry(faces, origin, (from, to) => spans.push([from, to]));
    const cel = target.surface(greys.texture, [W, H], { geometry }).geometry.getAttribute('aCel');
    for (const [from, to] of spans) {
      const seed = kit.nextSeed();
      for (let i = from; i < to; i++) cel.setY(i, seed);
    }
  };
  const relief = reliefPlane.moving('rilievo').onlyIn('hub');
  const hubFace = relief.surface(live.custom(4, 4, (ctx) => ctx.fillRect(0, 0, 4, 4)).texture, [W, H]);
  addRelief(relief, reliefFaces((b) => !b.isBlade && !b.isFine), [0, 0]);
  const pivot = [(HUB_AT[0] - 0.5) * W, (0.5 - HUB_AT[1]) * H] as const;
  const blades = reliefPlane.moving('rilievo-pale', [pivot[0], pivot[1], 0.002]).onlyIn('hub');
  addRelief(blades, reliefFaces((b) => b.isBlade), pivot);

  // ---------------------------------------------------------------- guida
  const bench = kit.part('guida', { at: [0, 0, 0], explode: [0.3, -0.34, 0.1], anchor: place(1.99, -1, 0.53) });
  bench.group.rotation.y = TURN;
  const slope = Math.atan2(STEP.y, STEP.z);
  const railY = FRONT.y - H / 2 - 0.3;
  const onRail = (z: number): number => railY + ((FRONT.z - z) * STEP.y) / STEP.z;
  const zFront = FRONT.z + 0.2;
  const zBack = FRONT.z - STEP.z * 4 - 0.32;
  const middle = (zFront + zBack) / 2;
  const length = Math.hypot(zFront - zBack, onRail(zBack) - onRail(zFront));
  bench.add(box(0.2, 0.16, length, 0.02), 'gunmetal', { at: [0, onRail(middle) - 0.02, middle], rot: [slope, 0, 0] });
  for (const x of [-0.13, 0.13]) bench.add(box(0.05, 0.07, length, 0.012), 'steel', { at: [x, onRail(middle) + 0.07, middle], rot: [slope, 0, 0] });
  // Il traliccio che la regge, parente di quello del ballatoio dentro le lastre.
  bench.add(box(0.2, 0.12, zFront - zBack, 0.02), 'gunmetal', { at: [0, GROUND + 0.06, middle] });
  for (const z of [zBack + 0.12, zBack + 1.2]) bench.add(box(0.14, onRail(z) - GROUND, 0.12, 0.02), 'gunmetal', { at: [0, (onRail(z) + GROUND) / 2, z] });
  const strut = { y: onRail(zBack + 0.12) - GROUND - 0.2, z: 1.08 };
  bench.add(box(0.09, Math.hypot(strut.y, strut.z), 0.09, 0.015), 'steel', { at: [0, GROUND + 0.1 + strut.y / 2, zBack + 0.66], rot: [-Math.atan2(strut.z, strut.y), 0, 0] });
  for (const z of [zFront - 0.12, zBack + 0.12]) bench.add(box(0.9, 0.12, 0.2, 0.03), 'steel', { at: [0, GROUND + 0.06, z] });

  // ---------------------------------------------------------------- banco comandi
  const DESK = { x: 1.32, z: 0.58, w: 1.36, tilt: -0.6 };
  bench.add(box(DESK.w, 0.3, 0.86, 0.04), 'body', { at: [DESK.x, GROUND + 0.15, DESK.z] });
  bench.add(box(0.5, 0.1, 0.16, 0.02), 'gunmetal', { at: [DESK.x - DESK.w / 2 - 0.2, GROUND + 0.06, DESK.z] });
  const panel = bench.moving('banco', [DESK.x, GROUND + 0.5, DESK.z]);
  panel.group.rotation.x = DESK.tilt;
  panel.add(box(DESK.w, 0.78, 0.2, 0.05), 'body');
  panel.add(box(DESK.w - 0.12, 0.66, 0.03, 0.02), 'gunmetal', { at: [0, 0, 0.1] });

  // Il selettore: cinque scatti attorno al mezzogiorno.
  const DIAL = { x: -0.34, y: -0.03, r: 0.165 };
  const angleOf = (mode: number): number => (2 - mode) * 0.6;
  panel.surface(
    live.custom(
      420,
      420,
      (ctx, theme) => {
        ctx.fillStyle = '#15191E';
        ctx.fillRect(0, 0, 420, 420);
        ctx.fillStyle = theme.color('chalk');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `44px ${MONO}`;
        MODES.forEach(({ ratio }, i) => {
          const a = angleOf(i) + Math.PI / 2;
          ctx.fillText(String(ratio).replace('.', ','), 210 + Math.cos(a) * 166, 226 - Math.sin(a) * 166);
        });
      },
      { font: `44px ${MONO}` },
    ).texture,
    [0.64, 0.64],
    { at: [DIAL.x, DIAL.y + 0.03, 0.117], printed: true },
  );
  const dial = panel.moving('selettore', [DIAL.x, DIAL.y - 0.01, 0.12]).asControl('modalita');
  dial.add(cylinder(DIAL.r, DIAL.r + 0.02, 0.07, 28, 0.015), 'steel', { at: [0, 0, 0.035], rot: FACE_FRONT });
  dial.add(box(0.09, DIAL.r * 2.02, 0.08, 0.02), 'accent', { at: [0, 0, 0.09] });
  dial.add(box(0.035, 0.12, 0.02, 0.004), 'chalk', { at: [0, DIAL.r - 0.09, 0.136] });

  // La leva: finché la tieni, la camera della scena corre di lato.
  const LEVER = { x: 0.27, y: -0.06 };
  panel.add(box(0.18, 0.42, 0.05, 0.015), 'rubber', { at: [LEVER.x, 0, 0.115] });
  const lever = panel.moving('leva', [LEVER.x, LEVER.y, 0.1]).asControl('camera');
  lever.add(cylinder(0.028, 0.034, 0.26, 12, 0.006), 'steel', { at: [0, 0, 0.12], rot: FACE_FRONT });
  lever.add(cylinder(0.095, 0.095, 0.12, 20, 0.03), 'secondary', { at: [0, 0, 0.27], rot: FACE_FRONT });

  // L'interruttore che fa tornare il fantasma.
  const SWITCH = { x: 0.51, y: 0 };
  panel.add(box(0.18, 0.3, 0.05, 0.02), 'cream', { at: [SWITCH.x, SWITCH.y, 0.115] });
  const toggle = panel.moving('interruttore', [SWITCH.x, SWITCH.y, 0.13]).asControl('fantasma');
  toggle.add(box(0.1, 0.09, 0.24, 0.02), 'signal', { at: [0, 0, 0.09] });

  const parts = kit.finish();

  // ---------------------------------------------------------------- comportamento
  const lift = PLATES.map(() => new Spring(SPRINGS.control));
  const sway = new Spring(SPRINGS.framing);
  const turn = new Spring(SPRINGS.control);
  const lean = new Spring(SPRINGS.control);
  const flip = new Spring(SPRINGS.control);
  const springs = [...lift, sway, turn, lean, flip];
  turn.snap(angleOf(sim.mode));
  flip.snap(-0.55);
  let raised = -1;
  let isGhost = false;
  let isDirty = false;
  let isCalm = false;

  const raise = (index: number): void => {
    raised = raised === index ? -1 : index;
    lift.forEach((spring, i) => {
      spring.target = i === raised ? 1 : 0;
    });
    emit({ type: 'sfx', id: interactSfx, rate: raised === index ? 1.06 : 0.92 });
    emit({ type: 'tap', strength: 0.3 });
  };

  return {
    type: 'fsr4',
    root: kit.root,
    parts,
    controls: [
      { id: 'modalita', partId: 'guida', label: 'Gira il selettore', kind: 'press' },
      { id: 'camera', partId: 'guida', label: 'Tieni per correre', kind: 'hold' },
      { id: 'fantasma', partId: 'guida', label: 'Rifai il fantasma', kind: 'press', isOn: false },
    ],
    update({ dt, onTwos, reducedMotion }: ArtifactFrame) {
      isCalm = reducedMotion;
      for (const spring of springs) spring.step(dt);
      planes.forEach((plane, i) => {
        plane.group.position.y = lift[i]!.value * 0.46;
        // Correndo, le lastre vicine si spostano più di quelle lontane: la stessa parallasse che mostrano.
        plane.group.position.x = sway.value * 0.05 * (4 - i);
      });
      dial.group.rotation.z = turn.value;
      lever.group.rotation.y = lean.value * 0.42;
      toggle.group.rotation.x = flip.value;

      const target = isGhost ? 1 : 0;
      if (sim.ghost !== target) {
        sim.ghost = reducedMotion ? target : THREE.MathUtils.clamp(sim.ghost + Math.sign(target - sim.ghost) * dt * 3.2, 0, 1);
        isDirty = true;
      }
      if (reducedMotion) {
        // Niente fotogrammi in mezzo: si calcola un po' per volta, e si mostra solo l'immagine finita.
        if (isDirty && sim.settle(12)) {
          repaint();
          isDirty = false;
        }
        return;
      }
      if (!onTwos) return;
      sim.step();
      blades.group.rotation.z = -sim.angle;
      // Dentro il mondo le altre tele sono nascoste: si aggiornano solo a ogni comando, per ritrovarle giuste all'uscita.
      if (hubFace.visible || isDirty) repaint();
      else repaintOutput();
      isDirty = false;
    },
    onControl(id, phase) {
      if (id === 'camera') {
        // Con meno movimento la camera non corre: salta in un altro punto e resta lì.
        sim.isRunning = phase === 'down' && !isCalm;
        lean.target = phase === 'down' ? 1 : 0;
        sway.target = lean.target;
        if (phase === 'up') return;
        emit({ type: 'sfx', id: interactSfx, rate: 0.8 });
        if (isCalm) sim.jump();
        isDirty = true;
        return;
      }
      if (phase === 'up') return;
      if (id === 'modalita') {
        sim.setMode((sim.mode + 1) % MODES.length);
        turn.target = angleOf(sim.mode);
        emit({ type: 'sfx', id: 'dial_click', rate: 0.9 + sim.mode * 0.06 });
        isDirty = true;
      } else if (id === 'fantasma') {
        isGhost = !isGhost;
        emit({ type: 'control', id, isOn: isGhost });
        flip.target = isGhost ? 0.55 : -0.55;
        emit({ type: 'sfx', id: 'mic_switch', rate: isGhost ? 0.8 : 1.1 });
      }
      emit({ type: 'tap', strength: 0.35 });
    },
    onPartClick(partId) {
      const index = PLATES.findIndex((p) => p.id === partId);
      if (index >= 0) raise(index);
    },
    onLeave() {
      sim.isRunning = false;
      lean.target = 0;
      sway.target = 0;
      if (raised >= 0) lift[raised]!.target = 0;
      raised = -1;
    },
    dispose() {
      kit.dispose();
    },
  };
}
