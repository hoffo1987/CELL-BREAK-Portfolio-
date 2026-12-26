import * as THREE from 'three/webgpu';
import type { Vignette } from '../page';
import { type Backstage, type SetFrame, type StageSet } from './set';

/** Una tavola a strisce: la parola indicata nella scheda allarga la sua, e le altre si stringono. */
export class Rows implements StageSet {
  readonly group = new THREE.Group();
  private lastCue: string | null = null;

  constructor(
    private readonly back: Backstage,
    /** Il montaggio di partenza: sul telefono può essere un altro. */
    private readonly rest: () => readonly Vignette[],
    private readonly wide: Readonly<Record<string, readonly Vignette[]>>,
  ) {}

  open(): void {
    this.lastCue = null;
  }

  close(): void {}

  step({ cue }: SetFrame): void {
    if (cue === this.lastCue) return;
    this.lastCue = cue;
    this.back.layout.morph((cue && this.wide[cue]) || this.rest());
  }

  dispose(): void {}
}
