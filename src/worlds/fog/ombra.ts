import * as THREE from 'three/webgpu';
import type { Pezzi } from './assets';
import type { Tieni } from './aria';
import { SPALLA } from './forme';
import { smooth } from './luna';
import { MIEI_PIEDI, SUOI_PIEDI } from './mappa';

/** In secondi, dall'ultima orma: quando l'altra ombra comincia ad alzarsi e quando finisce, quando allunga la mano e quando l'ha appoggiata. */
const SI_ALZA = [0.9, 3.4] as const;
const ALLUNGA = [4.6, 8.4] as const;
/** Il braccio lungo il fianco, e alzato fino alla spalla di chi guarda. In radianti. */
const PENDE = 0.12;
const TOCCA = 1.5;
const PIEGA = 0.07;

/**
 * Voltandosi di spalle alla Luna si vede la propria ombra sulle lastre. Dove finiscono le orme se ne alza un'altra, più lunga, che
 * dopo un po' le mette una mano sulla spalla. Ripassandoci ce n'è una sola, e non è quella di chi guarda.
 * I corpi non si vedono mai, gettano ombra e basta.
 */
export class Ombra {
  readonly gruppo = new THREE.Group();
  private readonly mia: THREE.Mesh;
  private readonly sua = new THREE.Group();
  private readonly braccio: THREE.Mesh;
  private eta = 0;

  constructor(pezzi: Pezzi, tieni: Tieni) {
    const nessuno = tieni(new THREE.MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false }));
    const getta = (nome: string): THREE.Mesh => {
      const mesh = new THREE.Mesh(pezzi.get(nome)!, nessuno);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      return mesh;
    };
    this.mia = getta('persona');
    this.mia.position.set(...MIEI_PIEDI);
    this.braccio = getta('braccio');
    this.braccio.position.set(...SPALLA).divideScalar(16);
    this.sua.add(getta('altra'), this.braccio);
    this.gruppo.add(this.mia, this.sua);
  }

  rimetti(): void {
    this.eta = 0;
    this.gruppo.visible = false;
  }

  /** `sonoArrivate`: le orme sono finite. `isRitorno`: non è la prima volta che ci si volta. */
  update(dt: number, letto: number, sonoArrivate: boolean, isRitorno: boolean, isCalma: boolean): void {
    this.gruppo.visible = letto > 0.05;
    if (!this.gruppo.visible) return;
    if (sonoArrivate && letto > 0.7) this.eta = isCalma ? Infinity : this.eta + dt;
    const alzata = isRitorno ? 1 : smooth(...SI_ALZA, this.eta);
    const allungata = isRitorno ? 0 : smooth(...ALLUNGA, this.eta);
    this.mia.visible = !isRitorno;
    this.sua.visible = alzata > 0;
    this.sua.position.fromArray(isRitorno ? MIEI_PIEDI : SUOI_PIEDI);
    // Schiacciata a terra non fa ombra: alzandosi, l'ombra si allunga dalle ultime orme in poi.
    this.sua.scale.y = Math.max(0.01, alzata);
    this.sua.rotation.z = -PIEGA * allungata;
    this.braccio.rotation.z = PENDE + (TOCCA - PENDE) * allungata;
  }
}
