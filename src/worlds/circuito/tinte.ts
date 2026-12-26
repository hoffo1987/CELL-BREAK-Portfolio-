import * as THREE from 'three/webgpu';
import { COLUMNS, FORM, type Form, isWire, MEDAL_STARTS, PER_WAVE, STRIPS } from './forme';

/**
 * Le tinte che il fascio prende in certe forme. Dove qui non c'è niente ogni striscia tiene la sua:
 * quasi tutte avorio, poche verdi, pochissime ambra.
 */

const color = (hex: string): THREE.Color => new THREE.Color(hex);
/** Le quattro emozioni, con i colori del sito. */
const WAVE_COLORS = ['#0B7F70', '#D68C00', '#B4652A', '#B8476B'].map(color);
const MEDALS = ['#D99000', '#0B7F70', '#B4652A'].map(color);
const FIRST_WIRE = color('#B8476B');
const GRID_INK = color('#4E9A8D');

/** Il colore e quanto copre la tinta di sempre. Sotto zero la striscia torna prima avorio: è carta appena colorata. */
type Ink = readonly [THREE.Color, number] | null;

const INKS: Partial<Record<Form, (i: number) => Ink>> = {
  [FORM.onde]: (i) => {
    const j = i % PER_WAVE;
    return [WAVE_COLORS[Math.floor(i / PER_WAVE)]!, j === 0 || j === PER_WAVE - 1 || j % 5 === 2 ? 0.96 : -0.13];
  },
  // Nei cavi piatti il primo filo è segnato: dice da che parte si attacca.
  [FORM.piattina]: (i) => (i < 2 ? [FIRST_WIRE, 1] : null),
  // La striscia d'ambra di mezzo passerebbe sopra al segno: lì l'unico colore è il suo nodo.
  [FORM.controluce]: (i) => (i === 19 ? [GRID_INK, -0.001] : null),
  [FORM.quadretti]: (i) => (isWire(i) ? null : [GRID_INK, i === 0 || i === COLUMNS - 1 ? 0.9 : 0.72]),
  // Ogni piega ha due facce, cioè due strisce: il colore va a coppie, se no si vede da un lato solo.
  [FORM.coccarde]: (i) => {
    const medal = MEDAL_STARTS.findLastIndex((start) => i >= start);
    return Math.floor((i - MEDAL_STARTS[medal]!) / 2) % 3 === 0 ? [MEDALS[medal]!, 0.96] : [MEDALS[medal]!, -0.05];
  },
};

const tables = new Map<Form, readonly THREE.Vector4[]>();
/** Le 72 tinte di una forma. Si preparano la prima volta che servono. */
export function inksOf(form: Form): readonly THREE.Vector4[] {
  let table = tables.get(form);
  if (!table) {
    table = Array.from({ length: STRIPS }, (_, i) => {
      const ink = INKS[form]?.(i);
      return ink ? new THREE.Vector4(ink[0].r, ink[0].g, ink[0].b, ink[1]) : new THREE.Vector4(1, 1, 1, 0);
    });
    tables.set(form, table);
  }
  return table;
}
