import * as THREE from 'three/webgpu';
import type { CelMaterials } from './celPipeline';

export interface ParticleSystem {
  readonly object: THREE.Object3D;
  /** Particelle attualmente disponibili (dopo il budget). */
  readonly count: number;
  burst(origin: THREE.Vector3, strength: number): void;
  setColors(materials: CelMaterials): void;
  setBudget(scale: number): void;
  update(dt: number, time: number): void;
  dispose(): void;
}

/** Provvisorio: la versione compute + fallback arriva con la Fase 2. */
export function createParticles(_renderer: THREE.WebGPURenderer, _isWebGPU: boolean): ParticleSystem {
  return {
    object: new THREE.Group(),
    count: 0,
    burst: () => undefined,
    setColors: () => undefined,
    setBudget: () => undefined,
    update: () => undefined,
    dispose: () => undefined,
  };
}
