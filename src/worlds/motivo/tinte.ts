import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { hexToLinear } from '../../engine/palette';
import type { Vec3Node } from '../../engine/worlds/types';

/**
 * Le tavolozze delle notti, copiate dal gioco. Ogni verbo ha la sua: cambiando volto cambia di chi è la storia,
 * e la notte cambia tinta. I quattro colori accesi non sono qui: stanno solo sulle maschere e sulla luce che fanno.
 */
const VOCI = ['fondo', 'cavo', 'mare', 'cresta', 'alto', 'mezzo', 'orizzonte', 'alone', 'chiave', 'sopra', 'sotto'] as const;
type Voce = (typeof VOCI)[number];
type Tavolozza = readonly [string, string, string, string, string, string, string, string, readonly [string, number], string, string];

const LAMPIONAIO: Tavolozza = ['#362a43', '#232138', '#284852', '#a0adaa', '#162734', '#1f444f', '#30565f', '#86a4a4', ['#fafff3', 1.62], '#7c9ead', '#595573'];
const CARNEVALE: Tavolozza = ['#432a40', '#382133', '#402852', '#a0abad', '#2d1634', '#3c204f', '#49315e', '#8c87a3', ['#fafff3', 1.62], '#997cad', '#6e5572'];
const LA_LUNA: Tavolozza = ['#2c393e', '#243128', '#3c4730', '#9da99d', '#212c1c', '#38442a', '#485339', '#939685', ['#fafff3', 1.62], '#8d9c7f', '#566b6c'];
const LA_LUCE: Tavolozza = ['#39253e', '#291931', '#1d2848', '#98a5a4', '#110e2d', '#142346', '#243454', '#738291', ['#fafff3', 1.62], '#676f9a', '#5b4c6b'];
const GLI_SPOSI: Tavolozza = ['#402e3a', '#35272c', '#4a334c', '#a1a8ac', '#2f1e2e', '#462e48', '#543d58', '#988d9e', ['#fafff3', 1.62], '#a487a5', '#6f596e'];
const VICINA: Tavolozza = ['#27031b', '#120210', '#300612', '#7e2119', '#22071e', '#320716', '#4d1116', '#b5422d', ['#ff9463', 2.1], '#ad6c6c', '#6f3f4b'];
/** Questa no: nel gioco l'alba è quasi bianca. Qui il sole sta dietro la luna, e perché l'oro si veda le nuvole restano in ombra. */
const ALBA: Tavolozza = ['#857193', '#5c527e', '#8c7b9b', '#e6aa78', '#5676ab', '#a086ae', '#c78f88', '#ffb25c', ['#ffe7c4', 1], '#cec5ce', '#aa909b'];

/** Senza volto, poi un verbo per volta. */
const NOTTI = [LAMPIONAIO, CARNEVALE, LA_LUNA, LA_LUCE, GLI_SPOSI, VICINA, ALBA].map((notte) =>
  notte.map((voce) => {
    const [hex, forza] = typeof voce === 'string' ? [voce, 1] : voce;
    return new THREE.Vector3(...hexToLinear(hex)).multiplyScalar(forza);
  }),
);

export type Tinte = Record<Voce, Vec3Node> & { valori: Record<Voce, THREE.Vector3>; mescola(verbi: Float32Array, paura: number, alba: number): void };

export function creaTinte(): Tinte {
  const valori = {} as Record<Voce, THREE.Vector3>;
  const nodi = {} as Record<Voce, Vec3Node>;
  for (const voce of VOCI) {
    valori[voce] = new THREE.Vector3();
    nodi[voce] = uniform(valori[voce]) as unknown as Vec3Node;
  }
  const mescola = (verbi: Float32Array, paura: number, alba: number): void => {
    let peso = 0;
    for (const v of verbi) peso += v;
    const vuoto = Math.max(0, 1 - peso);
    const tutto = vuoto + peso;
    for (let i = 0; i < VOCI.length; i++) {
      const out = valori[VOCI[i]!].copy(NOTTI[0]![i]!).multiplyScalar(vuoto / tutto);
      for (let k = 0; k < 4; k++) out.addScaledVector(NOTTI[k + 1]![i]!, verbi[k]! / tutto);
      out.lerp(NOTTI[5]![i]!, paura).lerp(NOTTI[6]![i]!, alba);
    }
  };
  mescola(new Float32Array(4), 0, 0);
  return { ...nodi, valori, mescola };
}

/** Brace, giada, cobalto, rosa: la luce che esce da ogni maschera. */
export const LUCI = ['#ffb877', '#3fd3a6', '#6f86ff', '#ff5d8f'].map((hex) => new THREE.Vector3(...hexToLinear(hex)));
