import * as THREE from 'three/webgpu';
import { Spring } from '../../engine/physics';
import type { WorldFrame } from '../../engine/worlds/types';
import { BELLS, bridgeBell, HANG, MUTE, onBridge } from './ponte';
import type { Corner, Mark, Tools, Touch } from './posto';

/** Le campane del ponte: una per nota, salendo verso ponente. Fra la prima e la seconda c'è un palo vuoto, ed è il La. */

/** Semitoni dal La: Sol, Si, Do, Re, Mi, Fa. */
const STEPS: Readonly<Record<number, number>> = { 18: -2, 6: 2, 0: 3, [-6]: 5, [-12]: 7, [-18]: 8 };
/** Il campione è un La diesis appena calante: così torna al La. */
const LA = 1760 / 1863.4;

export class Campane implements Corner {
  readonly group = new THREE.Group();
  readonly touches: readonly Touch[];
  /** Sette, contando il palo vuoto. */
  readonly marks = { campane: BELLS.map((s): Mark => [...onBridge(s, 6.5, HANG), s === MUTE ? 1 : 0]) };
  private readonly mesh: THREE.InstancedMesh;
  private readonly bells: { at: THREE.Vector3; swing: Spring; side: number }[];
  private readonly place = new THREE.Matrix4();
  private readonly turn = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3(0, 0, 1);
  private readonly size = new THREE.Vector3(1, 1, 1);
  /** Quanta strada ha fatto lungo il ponte l'onda del La, in campane; -1 = ferma. */
  private wave = -1;

  constructor({ keep, stage, emit, sparks, ripple, reducedMotion }: Tools) {
    const hung = BELLS.filter((s) => s !== MUTE);
    this.bells = hung.map((s, i) => ({ at: new THREE.Vector3(...onBridge(s, 5.2, HANG)), swing: new Spring({ stiffness: 15, damping: 0.8 }), side: i % 2 === 0 ? 1 : -1 }));
    this.mesh = new THREE.InstancedMesh(keep(bridgeBell()), stage, hung.length);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
    this.bells.forEach((_, i) => this.pose(i));
    this.touches = hung.map((s, i) => {
      const bell = this.bells[i]!;
      const middle = bell.at.clone().add(new THREE.Vector3(0, -1.45, 0));
      const lip = bell.at.clone().add(new THREE.Vector3(0, -2.1, 0));
      return {
        id: `campana-${s}`,
        label: 'Suona la campana',
        at: middle,
        radius: 0.95,
        reach: 46,
        act: () => {
          bell.side = -bell.side;
          bell.swing.kick((reducedMotion ? 0.3 : 1.15) * bell.side);
          emit({ type: 'sfx', id: 'bronze_bell', gain: 0.7, rate: LA * 2 ** (STEPS[s]! / 12) });
          emit({ type: 'tap', strength: 0.3 });
          ripple(middle, 0.5);
          sparks.spray(lip, 9, { kind: 'gold', speed: 0.9, lift: 0.5, spread: [0.7, 0.05, 0.7] });
        },
      };
    });
  }

  /** Quando il La ritorna le altre rispondono, una dopo l'altra. */
  answer(): void {
    this.wave = 0;
  }

  update({ dt, reducedMotion }: WorldFrame): void {
    if (this.wave >= 0 && !reducedMotion) {
      const before = Math.floor(this.wave);
      this.wave += dt * 3.2;
      const reached = Math.floor(this.wave);
      if (reached > before && reached <= this.bells.length) this.bells[reached - 1]!.swing.kick(0.5);
      if (reached > this.bells.length) this.wave = -1;
    }
    this.bells.forEach(({ swing }, i) => {
      if (swing.settled) return;
      swing.step(dt);
      this.pose(i);
    });
  }

  private pose(i: number): void {
    const { at, swing } = this.bells[i]!;
    this.mesh.setMatrixAt(i, this.place.compose(at, this.turn.setFromAxisAngle(this.axis, swing.value), this.size));
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    this.wave = -1;
    this.bells.forEach(({ swing }, i) => {
      swing.snap(0);
      this.pose(i);
    });
  }
}
