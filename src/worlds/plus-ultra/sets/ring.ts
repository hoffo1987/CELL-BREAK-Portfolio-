import * as THREE from 'three/webgpu';
import { extrude, hardLathe } from '../../../engine/artifacts/kit';
import { Spring, wrapAngle } from '../../../engine/physics';
import type { WorldTarget } from '../../../engine/worlds/types';
import { ICON_OF_POWER, ICONS } from '../icons';
import { REEL_AT } from '../pages';
import { SLANT } from '../powers';
import { Block, flat, type Place, type Vec3 } from '../solids';
import { type Backstage, LAYER, type SetFrame, type StageSet, type Touch } from './set';

/**
 * La ruota del sorteggio: quattordici simboli e una targa vuota. Il caso è quello vero della mod: una volta su venti si ferma
 * sulla targa vuota, e non si riceve nessun potere. In piedi attorno alla fiala, o coricata come il rullo di una slot nella tavola
 * del patto.
 */
export const PLATES = ICONS.length + 1;
const BLANK = ICONS.length;
const NOTHING = 0.05;
const RADIUS = 2.55;
const PITCH = (Math.PI * 2) / PLATES;
const THICK = 0.12;
/** Quanto si alzano le guide sopra le targhe. */
const RIM = 0.08;
/** Più alto = la ruota rallenta di più in fondo. */
const DRAG = 3.2;
/**
 * Oltre `on` radianti al secondo le targhe diventano righe, e tornano targhe sotto `off`, quando ne manca poco più di una: passando
 * più in fretta farebbero lampeggiare la fascia. Le due soglie sono staccate perché una mano incerta non faccia saltare il disegno.
 */
const RUSH = { on: 3, off: 2 };
/** Di quanto salta fuori la targa uscita, e di quanto cresce. */
const LEAP = { out: 0.62, grow: 0.34 };

type Kind = 'ruota' | 'rullo';
/** Larghezza e altezza di una targa. */
const PLATE = { ruota: [0.86, 1.16], rullo: [1.5, 0.9] } as const;

export class Ring implements StageSet {
  readonly group = new THREE.Group();
  private readonly wheel = new THREE.Group();
  private readonly plates: THREE.Mesh;
  private readonly rail: THREE.Mesh;
  private readonly band: THREE.Mesh;
  /** I segni visti da dentro la ruota. */
  private readonly negative: THREE.Mesh | null = null;
  /** Le targhe a colori, una per simbolo: quando la ruota si ferma quella uscita salta fuori dalla fila. */
  private readonly prizes: readonly THREE.Mesh[];
  private readonly leap = new Spring({ stiffness: 340, damping: 15 });
  private prize = -1;
  /** Il segnaposto: le targhe che passano lo piegano, come la linguetta di una ruota della fortuna. */
  private readonly pointer: THREE.Mesh;
  private readonly flick = new Spring({ stiffness: 620, damping: 17 });
  private angle = 0;
  private speed = 0;
  private from = 0;
  private travel = 0;
  private seconds = 0;
  private clock = 0;
  private mode: 'ferma' | 'corre' | 'in mano' = 'ferma';
  private target = 0;
  private lastTick = 0;
  private sinceTick = 1;
  private sinceStop = 9;
  private waits = 0;
  private hasMoved = false;
  private isRushing = false;
  private wasLoud = false;
  private lastCue: string | null = null;
  private readonly local = new THREE.Ray();
  private readonly inverse = new THREE.Matrix4();

  constructor(
    private readonly back: Backstage,
    private readonly kind: Kind,
  ) {
    const { props } = back.inks;
    const [wide, high] = PLATE[kind];
    const isReel = kind === 'rullo';
    const outline = (inset: number): [number, number][] => {
      const [w, h] = [wide / 2 - inset, high / 2 - inset];
      const l = h * SLANT;
      return [[-w - l, -h], [w - l, -h], [w + l, h], [-w + l, h]];
    };
    /** La targa vuota ha solo una riga che la barra. */
    const bar = (): THREE.BufferGeometry => flat([[-0.045, -0.4], [0.045, -0.4], [0.045, 0.4], [-0.045, 0.4]]).rotateZ(-0.62);
    const radius = isReel ? 0.36 : 0.31;
    const block = new Block();
    const negative = new Block();
    for (let i = 0; i < PLATES; i++) {
      const turn = i * PITCH;
      const [s, c] = [Math.sin(turn), Math.cos(turn)];
      const at = (out: number): Vec3 => (isReel ? [0, -s * (RADIUS + out), c * (RADIUS + out)] : [s * (RADIUS + out), 0, c * (RADIUS + out)]);
      const rot: Vec3 = isReel ? [turn, 0, 0] : [0, turn, 0];
      const tag = i + 1;
      block.add(extrude(outline(0), THICK, 0.02), 'rubber', { at: at(0), rot });
      block.add(extrude(outline(0.055), 0.03, 0), 'chalk', { at: at(THICK / 2 + 0.012), rot, tag });
      const outer: Place = { at: at(THICK / 2 + 0.03), rot, tag, isPrint: true };
      if (i !== BLANK) block.addIcon(ICONS[i]!, 'rubber', 'chalk', radius, outer);
      else block.add(bar(), 'rubber', outer);
      if (isReel) continue;
      // Da dentro la ruota le targhe sono nere e il segno è bianco. Stanno staccate dalla parete, che è curva: più vicine, ci affonderebbero.
      const inward: Vec3 = [0, turn + Math.PI, 0];
      negative.add(flat(outline(0.1)), 'rubber', { at: at(-THICK / 2 - 0.066), rot: inward });
      const inner: Place = { at: at(-THICK / 2 - 0.07), rot: inward, isPrint: true };
      if (i !== BLANK) negative.addIcon(ICONS[i]!, 'chalk', 'rubber', 0.38, inner);
      else negative.add(bar(), 'chalk', inner);
    }
    /** Una fascia tutt'intorno, tra due raggi, da -`tall` a `tall`. */
    const tube = (near: number, far: number, tall: number, y = 0): THREE.BufferGeometry =>
      hardLathe([[near, y - tall], [far, y - tall], [far, y + tall], [near, y + tall], [near, y - tall]], 60);
    /** Il rullo gira coricato. */
    const lying: Place = { rot: [0, 0, isReel ? Math.PI / 2 : 0] };
    const half = (isReel ? wide : high) / 2;
    // Dietro alle targhe un cerchio nero chiude le fessure: da lì in mezzo la fiala non si deve vedere.
    this.plates = block.add(tube(RADIUS - 0.07, RADIUS - 0.03, half + 0.06), 'rubber', lying).mesh(props);
    this.rail = new Block()
      .add(tube(RADIUS - 0.09, RADIUS + 0.09, 0.035, -half - RIM), 'chalk', lying)
      .add(tube(RADIUS - 0.09, RADIUS + 0.09, 0.035, half + RIM), 'chalk', lying)
      .mesh(props);
    // Coricata con tutto il pezzo, non nei vertici: le righe si contano lungo la sua `y`.
    this.band = new Block().add(tube(RADIUS + 0.05, RADIUS + 0.08, half + 0.06), 'chalk').mesh(props);
    this.band.rotation.z = isReel ? Math.PI / 2 : 0;
    this.band.userData.rush = 1;
    this.pointer = new Block().add(extrude([[-0.17, 0.1], [0.17, 0.1], [0, -0.26]], 0.12, 0.012), 'accent').mesh(props);
    this.prizes = Array.from({ length: PLATES }, (_, i) => {
      const plate = new Block().add(extrude(outline(-0.035), THICK * 1.3, 0.02), 'rubber');
      plate.add(extrude(outline(0.03), 0.03, 0), i === BLANK ? 'chalk' : 'accent', { at: [0, 0, 0.09] });
      const above: Place = { at: [0, 0, 0.11], isPrint: true };
      if (i === BLANK) plate.add(bar(), 'rubber', above);
      else plate.addIcon(ICONS[i]!, 'rubber', 'accent', radius * 1.12, above);
      const mesh = plate.mesh(props);
      mesh.visible = false;
      // Salta fuori anche dalla sua vignetta.
      mesh.userData.front = isReel ? 99 : -99;
      return mesh;
    });
    for (const mesh of [this.plates, this.rail, this.pointer, ...this.prizes]) mesh.userData.bright = 0.8;
    this.wheel.add(this.plates, this.band);
    if (!isReel) {
      this.negative = negative.mesh(props);
      this.negative.userData.bright = 2;
      this.wheel.add(this.negative);
    }
    this.group.add(this.wheel, this.rail, this.pointer, ...this.prizes);
    // Il rullo si vede solo nella sua vignetta; la ruota sta attorno alla fiala, nella scena vera.
    this.group.traverse((piece) => {
      piece.layers.mask = isReel ? LAYER.props : LAYER.scene | LAYER.props;
    });
    this.group.rotation.order = 'YXZ';
    if (isReel) this.group.position.x = REEL_AT;
    else {
      this.group.rotation.x = 0.2;
      this.group.position.y = -0.5;
    }
  }

  open({ isCalm, isAgain, state }: SetFrame): void {
    this.lastCue = null;
    this.mode = 'ferma';
    this.speed = 0;
    this.waits = 0;
    this.flick.snap(0);
    this.hide();
    if (this.kind === 'rullo') {
      this.angle = -ICON_OF_POWER[state.power]! * PITCH;
      this.show(ICON_OF_POWER[state.power]!);
      this.leap.snap(1);
      return;
    }
    // Il segnaposto sta davanti a chi guarda, non davanti alla fiala: la camera è di lato per lasciare posto alla scheda.
    const { x, z } = this.back.camera.position;
    this.group.rotation.y = Math.atan2(x, z);
    this.group.updateMatrixWorld(true);
    if (isCalm) this.angle = -this.pick() * PITCH;
    if (isCalm || isAgain) this.settle();
    else this.waits = 0.3;
  }

  close(): void {
    this.waits = 0;
    this.mode = 'ferma';
    this.speed = 0;
    this.back.stamp(1, null);
  }

  /** La spinta: `speed` in radianti al secondo, il segno dà il verso. Dove si ferma lo decide il caso, se non è `chosen`. */
  spin(speed: number, chosen = this.pick()): void {
    this.hide();
    this.back.flood(1);
    this.back.signal('--pu-draw', -2);
    this.seconds = THREE.MathUtils.clamp(0.5 + Math.abs(speed) * 0.1, 0.8, 2);
    const wish = (speed * this.seconds) / DRAG;
    this.target = chosen;
    // Dove finirebbe da sola, spostata quanto basta perché davanti resti la targa uscita.
    const natural = this.angle + wish;
    let end = natural + wrapAngle(-this.target * PITCH - natural);
    const least = Math.abs(wish) * 0.55;
    while ((end - this.angle) * Math.sign(speed) < least) end += Math.sign(speed) * Math.PI * 2;
    this.from = this.angle;
    this.travel = end - this.angle;
    this.clock = 0;
    this.mode = 'corre';
  }

  private pick(): number {
    return Math.random() < NOTHING ? BLANK : Math.floor(Math.random() * ICONS.length);
  }

  /** La ruota è ferma: la targa davanti salta fuori a colori, e se il suo potere è fra i quattro della fiala, ci entra. */
  private settle(): void {
    this.mode = 'ferma';
    this.speed = 0;
    this.angle = wrapAngle(this.angle);
    const front = ((Math.round(-this.angle / PITCH) % PLATES) + PLATES) % PLATES;
    this.show(front);
    const power = ICON_OF_POWER.indexOf(front as (typeof ICON_OF_POWER)[number]);
    if (power >= 0) this.back.rig.onControl(`potere:${power}`, 'down');
    this.back.flood(front === BLANK ? 0 : 1);
    this.back.signal('--pu-draw', front === BLANK ? -1 : front);
  }

  private show(front: number): void {
    this.prize = front;
    this.prizes.forEach((mesh, i) => (mesh.visible = i === front));
    this.plates.userData.lit = front === BLANK ? 0 : front + 1;
    this.leap.target = 1;
    this.sinceStop = 0;
  }

  private hide(): void {
    if (this.prize >= 0) this.prizes[this.prize]!.visible = false;
    this.prize = -1;
    this.plates.userData.lit = 0;
    this.leap.snap(0);
    this.sinceStop = 9;
  }

  step({ dt, time, isCalm, cue, onTwos }: SetFrame): void {
    const { emit, layout, stamp } = this.back;
    if (cue !== this.lastCue) {
      this.lastCue = cue;
      if (cue === 'niente' && this.kind === 'ruota') this.spin(11, BLANK);
    }
    if (this.waits > 0) {
      this.waits -= dt;
      if (this.waits <= 0) this.spin(13);
    }
    if (this.mode === 'corre') {
      this.clock += dt;
      const t = Math.min(1, this.clock / (isCalm ? 0.01 : this.seconds));
      const left = (1 - t) ** DRAG;
      this.angle = this.from + this.travel * (1 - left);
      this.speed = ((this.travel * DRAG) / this.seconds) * (1 - t) ** (DRAG - 1);
      if (t >= 1) {
        this.settle();
        emit({ type: 'sfx', id: 'medal_ring', gain: 0.5, rate: 1.1 });
        const { x, w, h } = layout.area;
        if (!isCalm) layout.kick(x + w / 2, h * 0.5, 0.5);
      }
    }
    // Lo scatto si sente targa per targa, ma non più fitto di quindici volte al secondo.
    this.sinceTick += dt;
    const tick = Math.round(this.angle / PITCH + 0.5);
    if (tick !== this.lastTick && this.mode !== 'ferma') {
      this.flick.kick(-Math.sign(tick - this.lastTick) * 12);
      if (this.sinceTick > 0.066) {
        this.sinceTick = 0;
        emit({ type: 'sfx', id: 'dial_click', gain: 0.34, rate: 1.25 });
      }
    }
    this.lastTick = tick;
    // Una mano ferma sulla ruota non manda più notizie: la velocità si spegne da sola.
    if (this.mode === 'in mano') this.speed *= Math.exp(-dt * 6);
    this.isRushing = Math.abs(this.speed) > (this.isRushing ? RUSH.off : RUSH.on);
    this.band.visible = this.isRushing;
    this.plates.visible = !this.isRushing;
    if (this.negative) this.negative.visible = !this.isRushing;
    this.wheel.rotation[this.kind === 'rullo' ? 'x' : 'y'] = this.angle;

    this.leap.step(dt);
    if (isCalm) this.leap.snap(this.leap.target);
    const [out, half] = [this.leap.value, PLATE[this.kind][this.kind === 'rullo' ? 0 : 1] / 2];
    const mesh = this.prizes[this.prize];
    if (mesh) {
      mesh.position.set(0, 0, RADIUS + 0.1 + out * LEAP.out);
      mesh.scale.setScalar(1 + out * LEAP.grow);
      if (onTwos || isCalm) mesh.rotation.set(-0.06, isCalm ? 0 : Math.sin(time * 1.7) * 0.07, -0.05 * out);
    }
    // Fuori campo durante la corsa piega da una parte sola; ogni targa lenta lo fa scattare. La targa uscita lo spinge via.
    this.flick.target = this.isRushing ? -Math.sign(this.speed) * 0.5 : 0;
    const bend = isCalm ? 0 : THREE.MathUtils.clamp(this.flick.step(dt), -0.7, 0.7);
    if (this.kind === 'ruota') this.pointer.position.set(0, half + RIM + 0.14 + out * 0.3, RADIUS + 0.1 + out * 0.45);
    else this.pointer.position.set(-half - RIM - 0.12 - out * 0.34, 0, RADIUS + 0.1 + out * 0.45);
    this.pointer.rotation.z = bend + (this.kind === 'ruota' ? 0 : Math.PI / 2);
    this.sinceStop += dt;
    const isLoud = this.kind === 'ruota' && !isCalm && this.sinceStop < 1.1;
    if (isLoud) stamp(1, 'tac', 0.79, 0.47, 0.25 * (1.6 - 0.6 * Math.min(1, this.sinceStop / 0.12)), 0.12);
    else if (this.wasLoud) stamp(1, null);
    this.wasLoud = isLoud;
  }

  /** La targa uscita rimbalza e la linguetta vibra. */
  jolt(power: number): void {
    if (this.prize >= 0) this.leap.kick(power * 7);
    this.flick.kick((Math.random() < 0.5 ? -1 : 1) * power * 16);
  }

  /** Dove il raggio tocca la fascia delle targhe, dal davanti. */
  private hits(ray: THREE.Raycaster): boolean {
    this.group.updateWorldMatrix(true, false);
    const { origin: o, direction: d } = this.local.copy(ray.ray).applyMatrix4(this.inverse.copy(this.group.matrixWorld).invert());
    const a = d.x * d.x + d.z * d.z;
    const b = o.x * d.x + o.z * d.z;
    const under = b * b - a * (o.x * o.x + o.z * o.z - RADIUS * RADIUS);
    if (under < 0) return false;
    const y = o.y + (d.y * (-b - Math.sqrt(under))) / a;
    return Math.abs(y) < PLATE.ruota[1] * 0.62;
  }

  covers({ ray }: Touch): boolean {
    return this.kind === 'ruota' && this.hits(ray);
  }

  over({ ray, panel }: Touch): WorldTarget | null {
    return this.kind === 'ruota' && panel <= 0 && this.hits(ray) ? { id: 'ruota', label: 'Fai girare la ruota', kind: 'press' } : null;
  }

  grab({ ray, panel }: Touch): boolean {
    if (this.kind !== 'ruota' || panel > 0 || !this.hits(ray)) return false;
    this.mode = 'in mano';
    this.speed = 0;
    this.waits = 0;
    this.hasMoved = false;
    this.hide();
    return true;
  }

  drag(dx: number): void {
    // Una mano larga mezza tavola fa fare alla ruota mezzo giro davanti.
    const turn = dx * 3.1;
    this.angle += turn;
    this.speed = this.speed * 0.6 + turn * 60 * 0.4;
    this.hasMoved = true;
  }

  drop(isTap: boolean): void {
    if (isTap || !this.hasMoved) this.spin(12 + Math.random() * 3);
    else if (Math.abs(this.speed) > 1.2) this.spin(THREE.MathUtils.clamp(this.speed, -18, 18));
    else {
      // Lasciata piano, scivola sulla targa più vicina.
      this.from = this.angle;
      this.travel = Math.round(this.angle / PITCH) * PITCH - this.angle;
      this.seconds = 0.35;
      this.clock = 0;
      this.mode = 'corre';
    }
  }

  dispose(): void {
    for (const mesh of [this.plates, this.rail, this.band, this.pointer, ...this.prizes]) mesh.geometry.dispose();
    this.negative?.geometry.dispose();
  }
}
