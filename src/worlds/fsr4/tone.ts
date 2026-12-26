import { abs, cameraViewMatrix, floor, fract, fwidth, mix, modelWorldMatrix, normalLocal, positionView, smoothstep, uniform, varying, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';

/** Livelli di grigio della profondità: pochi, così si vedono gli scalini, come in un buffer con pochi bit. */
const LEVELS = 28;

/**
 * La profondità come colore: vicino è bianco, lontano è nero. Ogni inquadratura ha la sua finestra,
 * e tutto ciò che sta più in là di `far` non si vede: è così che un posto finisce nel vuoto senza un bordo.
 */
export class Tone {
  readonly near = uniform(4);
  readonly far = uniform(10);

  /** Il grigio di un punto. Tra uno scalino e l'altro passa una riga chiara: da vicino diventano curve di livello. */
  readonly depth: FloatNode;

  constructor() {
    const t = this.far.add(positionView.z).div(this.far.sub(this.near)).clamp(0, 1).pow(1.5);
    const level = t.mul(LEVELS);
    const width = fwidth(level).max(1e-4);
    // Dove le curve sono più fitte dei pixel non si disegnano: farebbero solo rumore.
    const line = smoothstep(width.mul(1.6), width.mul(0.6), fract(level)).mul(smoothstep(0.5, 0.18, width));
    this.depth = mix(t, floor(level).add(0.5).div(LEVELS), 0.72).add(line.mul(t).mul(0.16)) as unknown as FloatNode;
  }
}

/** Quanto una faccia guarda la camera: basta a leggere i volumi senza nessuna luce. */
export const facing = (normal: Vec3Node = normalLocal as unknown as Vec3Node): FloatNode => {
  const view = varying(cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(normal, 0))).xyz).normalize();
  return abs(view.z).mul(0.55).add(abs(view.y).mul(0.2)).add(0.25) as unknown as FloatNode;
};
