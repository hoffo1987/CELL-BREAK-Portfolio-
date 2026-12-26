import * as THREE from 'three/webgpu';

/**
 * Ciò che si disegna sopra il fotogramma finito: le schegge della rottura e lo schizzo a matita.
 * I colori sono già quelli dello schermo e Three non deve convertirli un'altra volta.
 */

/** Una scena da stendere sopra il fotogramma. */
export function overlayScene(): THREE.Scene {
  // Su WebGPU una scena disegnata sul canvas ha il suo buffer multicampione, che non contiene la passata finale appena stesa:
  // dichiarandosi a tutto schermo ci scrive sopra direttamente. L'antialias dei bordi lo fanno gli shader.
  return Object.assign(new THREE.Scene(), { isQuadMesh: true });
}

/** `work` disegna sopra ciò che c'è già. */
export function asOverlay(renderer: THREE.WebGPURenderer, work: () => void): void {
  const { autoClear, outputColorSpace } = renderer;
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.ColorManagement.workingColorSpace;
  try {
    work();
  } finally {
    renderer.autoClear = autoClear;
    renderer.outputColorSpace = outputColorSpace;
  }
}

/** Prepara gli shader di una scena da sovrapporre, che così al primo disegno non inciampa. */
export async function compileOverlay(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
  let done: Promise<unknown> = Promise.resolve();
  asOverlay(renderer, () => {
    done = renderer.compileAsync(scene, camera);
  });
  await done;
}

/** Un colore lineare, coi valori che ha sullo schermo. */
export function screenColor(renderer: THREE.WebGPURenderer, into: THREE.Color, from: { x: number; y: number; z: number }): void {
  into.setRGB(from.x, from.y, from.z).getRGB(into, renderer.outputColorSpace as THREE.ColorSpace);
}
