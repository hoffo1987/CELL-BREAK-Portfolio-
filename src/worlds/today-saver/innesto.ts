import * as THREE from 'three/webgpu';

/** Un gruppo dell'ambiente attaccato a un pezzo della pressa: ne segue la corsa, il giro sotto le dita e lo smontaggio. */
export class Innesto {
  readonly group = new THREE.Group();

  constructor(private readonly host: THREE.Object3D) {
    this.group.matrixAutoUpdate = false;
  }

  follow(): void {
    // La corsa cambia nello stesso fotogramma: la matrice del pezzo va rifatta prima di copiarla.
    this.host.updateWorldMatrix(true, false);
    this.group.matrix.copy(this.host.matrixWorld);
    this.group.matrixWorldNeedsUpdate = true;
  }
}
