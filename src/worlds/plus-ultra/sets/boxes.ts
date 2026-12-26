import * as THREE from 'three/webgpu';
import type { SlotName } from '../../../engine/palette';
import { Spring, wrapAngle } from '../../../engine/physics';
import type { WorldTarget } from '../../../engine/worlds/types';
import { ICON_OF_POWER, ICONS } from '../icons';
import { Block, type Vec3 } from '../solids';
import { type Backstage, LAYER, type SetFrame, type StageSet, type Touch } from './set';

/**
 * La fiala smontata come in un disegno tecnico: i dieci parallelepipedi del suo modello, con le misure vere in sedicesimi
 * di blocco. Vive nella striscia di fianco al primo piano; nel primo piano, intanto, sale il colore.
 */
const PX = 0.1;
const PIECES: readonly { size: Vec3; at: Vec3; to: Vec3; ink: SlotName }[] = [
  { size: [2, 1.1, 2], at: [0, 15, 0], to: [0, 7.4, 0], ink: 'steel' },
  { size: [4.5, 2, 4.5], at: [0, 13.5, 0], to: [0, 6, 0], ink: 'steel' },
  { size: [0.52, 9.2, 0.52], at: [-1.85, 8, -1.85], to: [-1.6, 3.4, -0.6], ink: 'gunmetal' },
  { size: [0.52, 9.2, 0.52], at: [1.85, 8, -1.85], to: [1.6, 3.4, -0.6], ink: 'gunmetal' },
  { size: [0.52, 9.2, 0.52], at: [-1.85, 8, 1.85], to: [-1.6, 3.4, 0.6], ink: 'gunmetal' },
  { size: [0.52, 9.2, 0.52], at: [1.85, 8, 1.85], to: [1.6, 3.4, 0.6], ink: 'gunmetal' },
  { size: [3.5, 9.4, 3.5], at: [0, 8, 0], to: [0, 3.4, 0], ink: 'glass' },
  { size: [3.15, 6.6, 3.15], at: [0, 6.8, 0], to: [0, -5, 0], ink: 'accent' },
  { size: [5.3, 3.1, 5.3], at: [0, 2.05, 0], to: [0, -7, 0], ink: 'steel' },
  { size: [2.4, 0.8, 2.4], at: [0, 0.2, 0], to: [0, -9, 0], ink: 'steel' },
];
/** Il selettore, il pezzo con i simboli: quattro facce, una per potere, come quello vero. */
const DIAL = 8;
const QUARTER = Math.PI / 2;
const POP = { stiffness: 150, damping: 13 };

export class Boxes implements StageSet {
  readonly group = new THREE.Group();
  private readonly pieces: { mesh: THREE.Mesh; out: Spring }[];
  private readonly turn = new Spring(POP);
  private power = -1;
  private isOpen = false;
  private isMine = false;
  private lastCue: string | null = null;
  private clock = 0;
  /** Secondi da quando il colore ha ricominciato a salire. */
  private pouring = 9;

  constructor(private readonly back: Backstage) {
    this.pieces = PIECES.map(({ size: [w, h, d], ink }, i) => {
      const block = new Block().add(new THREE.BoxGeometry(w * PX, h * PX, d * PX), ink);
      if (i === DIAL) {
        ICON_OF_POWER.forEach((icon, power) => {
          const angle = QUARTER * power;
          const face = (lift: number): Vec3 => [Math.sin(angle) * ((d / 2) * PX + lift), 0, Math.cos(angle) * ((d / 2) * PX + lift)];
          const rot: Vec3 = [0, angle, 0];
          const tag = power + 1;
          block.add(new THREE.BoxGeometry(0.4, 0.24, 0.02), 'chalk', { at: face(0.01), rot, tag });
          block.addIcon(ICONS[icon]!, 'rubber', 'chalk', 0.1, { at: face(0.023), rot, tag });
        });
      }
      const mesh = block.mesh(back.inks.props);
      mesh.layers.mask = LAYER.kit;
      return { mesh, out: new Spring(POP) };
    });
    this.group.add(...this.pieces.map(({ mesh }) => mesh));
  }

  open({ isAgain, isCalm, state }: SetFrame): void {
    this.isOpen = false;
    this.isMine = false;
    this.lastCue = null;
    this.clock = 0;
    for (const { out } of this.pieces) out.snap(0);
    // Parte girata verso la luce: mentre i pezzi si aprono la faccia accesa passa davanti a chi guarda.
    this.group.rotation.y = isCalm ? -0.35 : -0.75;
    this.choose(state.power);
    this.turn.snap(this.turn.target);
    this.back.inks.state.macro.value = 1;
    // Il primo piano comincia grigio: il colore arriva salendo, un pixel alla volta.
    this.back.flood(isAgain ? 1 : 0, 0);
    this.back.flood(1, 2.2);
    this.pouring = isAgain || isCalm ? 9 : 0;
  }

  close(): void {
    this.back.inks.state.macro.value = 0;
  }

  /** La faccia del potere scelto viene davanti a chi guarda, per la via più corta e a quarti di giro: la fiala sta già girando. */
  private choose(power: number): void {
    this.power = power;
    this.pieces[DIAL]!.mesh.userData.lit = power + 1;
    const front = Math.round(-this.group.rotation.y / QUARTER) * QUARTER - QUARTER * power;
    this.turn.target = this.turn.value + wrapAngle(front - this.turn.value);
  }

  private toggle(isOpen: boolean): void {
    if (isOpen === this.isOpen) return;
    this.isOpen = isOpen;
    this.clock = 0;
    this.back.emit({ type: 'sfx', id: isOpen ? 'explode_open' : 'explode_close', gain: 0.4, rate: 1.2 });
  }

  step({ dt, since, cue, isCalm, onTwos, state }: SetFrame): void {
    if (cue !== this.lastCue) {
      this.lastCue = cue;
      if (cue === 'dieci') this.toggle(true);
      if (cue === 'colore') {
        this.toggle(false);
        this.back.flood(0, 0);
        this.back.flood(1, 1.6);
        this.pouring = isCalm ? 9 : 0;
      }
    }
    if (!this.isMine && !this.isOpen && (isCalm || since > 0.75) && cue !== 'colore') this.toggle(true);
    this.pouring += dt;
    const gulp = this.pouring - 0.35;
    this.back.stamp(1, gulp > 0 && gulp < 1.3 ? 'gocce' : null, 0.85, 0.6, 0.23 * (1.6 - 0.6 * Math.min(1, gulp / 0.12)), 0.14);
    this.clock += dt;
    this.pieces.forEach(({ mesh, out }, i) => {
      // Un pezzo dopo l'altro, dall'alto: si contano.
      if (this.clock > (isCalm ? 0 : i * 0.045)) out.target = this.isOpen ? 1 : 0;
      if (isCalm) out.snap(out.target);
      const t = out.step(dt);
      const { at, to } = PIECES[i]!;
      mesh.position.set((at[0] + to[0] * t) * PX, (at[1] - 7.7 + to[1] * t) * PX, (at[2] + to[2] * t) * PX);
    });
    if (state.power !== this.power) this.choose(state.power);
    if (isCalm) this.turn.snap(this.turn.target);
    this.pieces[DIAL]!.mesh.rotation.y = this.turn.step(dt);
    if (onTwos && !isCalm) this.group.rotation.y += 0.022;
  }

  /** I pezzi saltano uno sì e uno no, e si riallineano. */
  jolt(power: number): void {
    this.pieces.forEach(({ out }, i) => out.kick((i % 2 === 0 ? 1 : -0.6) * power * 4));
  }

  over({ panel }: Touch): WorldTarget | null {
    return panel === 1 ? { id: 'pezzi', label: this.isOpen ? 'Rimonta la fiala' : 'Separa i dieci pezzi', kind: 'press' } : null;
  }

  grab({ panel }: Touch): boolean {
    return panel === 1;
  }

  drag(dx: number): void {
    this.group.rotation.y += dx * 6;
  }

  drop(isTap: boolean): void {
    if (!isTap) return;
    this.isMine = true;
    this.toggle(!this.isOpen);
  }

  dispose(): void {
    for (const { mesh } of this.pieces) mesh.geometry.dispose();
  }
}
