import * as THREE from 'three/webgpu';
import type { ArtifactEvent, ControlKind } from '../../engine/artifacts/types';
import type { Vec3Node, WorldFrame } from '../../engine/worlds/types';
import type { Faville } from './faville';
import type { Light } from './luce';
import type { Noise } from './materia';

/** Ciò che serve a tutti i posti del ponte. */
export interface Tools {
  light: Light;
  noise: Noise;
  time: THREE.UniformNode<'float', number>;
  /** La materia di ciò che si costruisce con `Heap`. */
  stage: THREE.Material;
  /** La stessa materia, con i vertici messi da un nodo. */
  shaped(position: Vec3Node): THREE.Material;
  sparks: Faville;
  /** L'aria che si sposta: un cerchio di pixel che si allarga da un punto del mondo. */
  ripple(at: THREE.Vector3, power: number): void;
  reducedMotion: boolean;
  emit(event: ArtifactEvent): void;
  keep<T extends { dispose(): void }>(thing: T): T;
}

/** Qualcosa da toccare: una sfera invisibile con sotto un gesto. */
export interface Touch {
  readonly id: string;
  /** Dice cosa succede toccando: può cambiare dopo ogni tocco. */
  label: string;
  readonly kind?: ControlKind;
  readonly at: THREE.Vector3;
  readonly radius: number;
  /** Fin da quanto lontano lo si può toccare, in metri. Di norma solo stando lì davanti. */
  readonly reach?: number;
  act(): void;
}

/** Dove si posa il cursore quando una parola della scheda nomina la cosa. Il quarto numero, a 1, lo disegna vuoto: lì manca qualcosa. */
export type Mark = readonly [x: number, y: number, z: number, hollow?: number];

/** Un posto in cui la camera si ferma: ha i suoi solidi, il suo movimento e le sue cose da toccare. */
export interface Corner {
  group: THREE.Object3D;
  touches?: readonly Touch[];
  /** Per ogni `data-cue` della scheda, le cose che indica. */
  marks?: Readonly<Record<string, readonly Mark[]>>;
  update?(frame: WorldFrame): void;
  /** Il mondo si riapre: tutto come la prima volta. */
  reset?(): void;
}

/** Vero una volta sola, quando ci si ferma davanti a un posto; torna pronto quando ci si allontana. */
export class Arrival {
  private isThere = false;

  constructor(
    private readonly name: string,
    private readonly nearly = 0.86,
  ) {}

  check(frame: WorldFrame): boolean {
    const weight = frame.shot(this.name);
    if (!this.isThere && weight > this.nearly) {
      this.isThere = true;
      return true;
    }
    if (weight < 0.2) this.isThere = false;
    return false;
  }
}
