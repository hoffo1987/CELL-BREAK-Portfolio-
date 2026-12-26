import * as THREE from 'three/webgpu';

/**
 * Il campo della camera, per ciò che sta in una maglia sola ma riempie mezza sala: la sfera che tiene insieme tutte le copie
 * è così larga che per il motore sarebbero sempre in vista.
 */
export interface Field {
  /** Prende la posa di questo fotogramma. */
  aim(camera: THREE.Camera): void;
  sees(box: THREE.Box3): boolean;
}

export function createField(): Field {
  const frustum = new THREE.Frustum();
  const lens = new THREE.Matrix4();
  return {
    aim(camera) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(lens.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    },
    sees: (box) => frustum.intersectsBox(box),
  };
}
