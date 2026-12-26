import * as THREE from 'three/webgpu';
import type { ArtifactRig } from '../../engine/artifacts/types';
import { Spring } from '../../engine/physics';

/**
 * Da che parte si volta ogni pezzo. L'antipop mostra la faccia; lo smalto dell'insegna e il rame della capsula girano
 * dalla parte opposta alla lampada, che se no ci lascia sopra un riflesso bianco.
 */
const TURNS: Readonly<Record<string, number>> = { filtro: -0.6, onair: -0.3, capsula: -0.3 };

/** A oggetto smontato, il pezzo che la scheda nomina si fa avanti: si alza, si gira appena e prende luce. */
export class Pieces {
  private readonly all: readonly { word: string; object: THREE.Object3D; meshes: readonly THREE.Object3D[]; lift: Spring; turn: number }[];

  constructor({ parts }: ArtifactRig) {
    this.all = parts.map(({ id, object }) => {
      const meshes: THREE.Object3D[] = [];
      object.traverse((child) => {
        if ('hover' in child.userData) meshes.push(child);
      });
      return { word: `pezzo-${id}`, object, meshes, lift: new Spring({ stiffness: 110, damping: 14 }), turn: TURNS[id] ?? 0.24 };
    });
  }

  /** Il motore rimette ogni pezzo al suo posto a ogni fotogramma: qui si aggiunge solo lo scarto. */
  update(dt: number, word: string | null, explode: number, isCalm: boolean): void {
    for (const { word: own, object, meshes, lift, turn } of this.all) {
      lift.target = word === own ? Math.min(1, explode) : 0;
      const before = lift.value;
      if (isCalm) lift.snap(lift.target);
      else lift.step(dt);
      const { value } = lift;
      if (Math.abs(value) + Math.abs(before) < 0.002) continue;
      object.position.y += value * 0.12;
      object.position.z += value * 0.34;
      object.rotation.y += value * turn;
      const light = value < 0.002 ? 0 : Math.min(1, value);
      for (const mesh of meshes) mesh.userData.hover = light;
    }
  }

  /** Nessun pezzo avanti, subito. La luce è scritta sull'oggetto, che uscendo torna alla base: va spenta anche lì. */
  reset(): void {
    this.update(0, null, 0, true);
  }
}
