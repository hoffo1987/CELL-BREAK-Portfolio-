import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';

/** Di che cosa sono fatte le cose della sala. Un materiale solo per tutti: colore e finitura viaggiano sui vertici. */
export interface Finish {
  /** Colore lineare, come nel sorgente del gioco. */
  tint: readonly [number, number, number];
  roughness: number;
  metalness?: number;
  /** Quanto si accende con le luci di sala. */
  glow?: number;
}

export const FELT: Finish = { tint: [0.029, 0.045, 0.05], roughness: 0.95 };
export const INK: Finish = { tint: [0.005, 0.006, 0.009], roughness: 0.6 };
export const RUBBER: Finish = { tint: [0.019, 0.023, 0.026], roughness: 0.62 };
export const WALNUT: Finish = { tint: [0.094, 0.046, 0.024], roughness: 0.45 };
export const OAK: Finish = { tint: [0.189, 0.094, 0.05], roughness: 0.5 };
export const STEEL: Finish = { tint: [0.46, 0.48, 0.5], roughness: 0.32, metalness: 0.74 };
export const BRASS: Finish = { tint: [0.44, 0.212, 0.066], roughness: 0.38, metalness: 0.68 };
export const MILK: Finish = { tint: [1, 0.59, 0.315], roughness: 0.6, glow: 1 };
export const VELVET: Finish = { tint: [0.2, 0.036, 0.018], roughness: 0.86 };
export const DRAPE: Finish = { tint: [0.05, 0.066, 0.076], roughness: 0.92 };
export const INSET: Finish = { tint: [0.081, 0.106, 0.112], roughness: 0.92 };
export const GRAPHITE: Finish = { tint: [0.054, 0.075, 0.081], roughness: 0.84 };
export const CANOPY: Finish = { tint: [0.05, 0.062, 0.07], roughness: 0.84 };
/** Smalto petrolio del leggio, qui su lamiera; ghisa verniciata; latta delle scatole; pelle imbottita. */
export const ENAMEL: Finish = { tint: [0.022, 0.098, 0.105], roughness: 0.3, metalness: 0.1 };
export const CAST: Finish = { tint: [0.03, 0.033, 0.036], roughness: 0.46, metalness: 0.5 };
export const TIN: Finish = { tint: [0.32, 0.32, 0.31], roughness: 0.36, metalness: 0.74 };
export const HIDE: Finish = { tint: [0.021, 0.072, 0.075], roughness: 0.5 };
export const PAPER: Finish = { tint: [0.62, 0.52, 0.37], roughness: 0.92 };
export const COPPER: Finish = { tint: [0.42, 0.115, 0.045], roughness: 0.4, metalness: 0.2 };

/** Prepara una geometria per il materiale comune. Quella di partenza si butta. */
export function finished(source: THREE.BufferGeometry, { tint, roughness, metalness = 0, glow = 0 }: Finish): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source;
  if (geometry !== source) source.dispose();
  geometry.deleteAttribute('uv');
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  const surface = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors.set(tint, i * 3);
    surface.set([roughness, metalness, glow], i * 3);
  }
  geometry.setAttribute('aTint', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aFinish', new THREE.BufferAttribute(surface, 3));
  return geometry;
}

interface Pose {
  at?: readonly [number, number, number];
  turn?: readonly [number, number, number];
  scale?: readonly [number, number, number];
}

/** Il banco dove si montano i pezzi: si aggiungono forme, ne esce una geometria sola. */
export class Bench {
  private readonly pieces: THREE.BufferGeometry[] = [];
  private readonly object = new THREE.Object3D();

  add(geometry: THREE.BufferGeometry, finish: Finish, { at = [0, 0, 0], turn = [0, 0, 0], scale = [1, 1, 1] }: Pose = {}): this {
    const piece = finished(geometry, finish);
    const { object } = this;
    object.position.set(...at);
    object.rotation.set(...turn);
    object.scale.set(...scale);
    object.updateMatrix();
    this.pieces.push(piece.applyMatrix4(object.matrix));
    return this;
  }

  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.pieces, false);
    for (const piece of this.pieces) piece.dispose();
    this.pieces.length = 0;
    return merged;
  }
}
