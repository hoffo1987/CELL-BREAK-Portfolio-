import * as THREE from 'three/webgpu';
import type { WorldFrame } from '../../engine/worlds/types';
import { freeArea } from '../freeArea';
import { memories } from './filo';
import type { Corner, Tools } from './posto';

/** Secondi fra uno sbuffo di braci e l'altro. */
const PACE = 0.07;
/** A che distanza dall'occhio volano. */
const DEPTH = 2.6;

/** Le parole che bruciano nella scheda escono dal suo bordo e diventano braci nel mondo. */
export class Ricordi implements Corner {
  readonly group = new THREE.Group();
  private readonly at = new THREE.Vector3();
  private clock = 0;
  private kept = memories.kept;

  constructor(
    private readonly tools: Tools,
    private readonly camera: THREE.PerspectiveCamera,
  ) {}

  update({ dt, reducedMotion }: WorldFrame): void {
    const { at, camera } = this;
    const { emit, sparks } = this.tools;
    if (memories.kept !== this.kept) {
      this.kept = memories.kept;
      emit({ type: 'sfx', id: 'paper_slide', gain: 0.7, rate: 1.1 });
    }
    if (memories.burning === 0 || reducedMotion) return;
    this.clock += dt;
    if (this.clock < PACE) return;
    this.clock = 0;
    const { left, right, top, bottom } = freeArea();
    // In piedi la scheda sta sotto: le braci salgono dal suo orlo.
    const [x, y] = camera.aspect > 1 ? [left, top + Math.random() * (bottom - top)] : [left + Math.random() * (right - left), bottom];
    at.set(x * 2 - 1, 1 - y * 2, 0.5).unproject(camera).sub(camera.position).normalize().multiplyScalar(DEPTH).add(camera.position);
    sparks.spray(at, 3, { kind: 'ember', speed: 0.32, lift: 0.4, spread: [0.03, 0.08, 0.03] });
  }
}
