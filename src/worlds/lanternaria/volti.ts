import * as THREE from 'three/webgpu';
import type { Hero } from './compagnia';
import { type Bench, box, type Place } from './materia';

/**
 * Gli occhi, che nel modello non ci sono: da lontano non servono, da un palmo una miniatura senza sguardo è un birillo.
 * Sono dipinti come li fa chi dipinge miniature: due punti scuri, un punto di luce, un tratto per sopracciglio.
 */
interface Face {
  /** Quota degli occhi, sporgenza del viso in mezzo, distanza di ogni occhio dal centro. */
  y: number;
  z: number;
  apart: number;
  brow: string;
  /** Sopracciglia: positivo aggrottate, negativo alzate. */
  frown: number;
  /** Quota, raggio e colore del collo. Nel modello la testa sta sospesa un filo sopra le spalle, e da vicino ci si vede il muro. */
  neck: readonly [y: number, r: number, skin: string];
}

/** Nelle misure che le figure hanno sul tavolo. */
const FACES: Readonly<Record<Hero, Face>> = {
  guerriera: { y: 0.1615, z: 0.0194, apart: 0.0074, brow: '#7C3418', frown: 0.2, neck: [0.1385, 0.0095, '#CCA884'] },
  mago: { y: 0.159, z: 0.0193, apart: 0.007, brow: '#E8DEC4', frown: -0.22, neck: [0.1358, 0.008, '#D0B498'] },
  chierica: { y: 0.1374, z: 0.0209, apart: 0.0076, brow: '#A0441C', frown: -0.1, neck: [0.1128, 0.0108, '#C09070'] },
  ladro: { y: 0.1232, z: 0.0197, apart: 0.0068, brow: '#4C341C', frown: 0.28, neck: [0.1005, 0.0076, '#C8A07C'] },
};
/** Il viso è fatto di due piani che si incontrano in mezzo: ognuno guarda di lato di questo angolo. */
const SLANT = 0.357;

/** Aggiunge ai pezzi sul banco ciò che a una miniatura manca da vicino. */
export function addFace(bench: Bench, id: Hero, place: Place = {}): void {
  const { y, z, apart, brow, frown, neck: [throat, wide, skin] } = FACES[id];
  const front = z - apart * Math.tan(SLANT);
  bench.at(place);
  bench.add(new THREE.CylinderGeometry(wide, wide, 0.0125, 8), skin, { at: [0, throat, 0.0004] });
  for (const side of [-1, 1]) {
    const x = side * apart;
    bench.add(new THREE.SphereGeometry(1, 10, 7), '#17120F', { at: [x, y, front], rot: [0, side * SLANT, 0], scale: [0.0023, 0.0032, 0.0009], kind: 'lucido' });
    bench.add(new THREE.SphereGeometry(0.0007, 6, 4), '#FFFFFF', { at: [x + 0.0008, y + 0.0012, front + 0.0008] });
    bench.add(box(0.0064, 0.0014, 0.0014, 0), brow, { at: [x * 1.04, y + 0.0052, front + 0.0002], rot: [0, side * SLANT, side * frown] });
  }
  if (id === 'mago') {
    // Dove il cappello si piega, il modello ha una fessura da cui si vede dall'altra parte.
    bench.add(new THREE.SphereGeometry(0.0143, 12, 6), '#2E2A7C', { at: [0, 0.2176, -0.0058], scale: [1, 0.5, 1] });
    addBelt(bench);
  }
  bench.at();
}

/** La veste del mago ha nove facce: una guarda quasi dritto davanti, la borsa sta su quella accanto. */
const FRONT = Math.PI / 18;
const ASIDE = -Math.PI / 6;
/** Quanto la veste si stringe salendo. */
const TAPER = -0.21;

/** Nel modello cintura e borsa sono più strette della veste, e ne spuntano solo due spigoli. Queste le stanno sopra. */
function addBelt(bench: Bench): void {
  const on = (turn: number, out: number, y: number, along = 0): [number, number, number] => [
    Math.sin(turn) * out + Math.cos(turn) * along,
    y,
    Math.cos(turn) * out - Math.sin(turn) * along,
  ];
  const front = { rot: [0, FRONT, 0] } as const;
  bench.add(new THREE.CylinderGeometry(0.0357, 0.0382, 0.011, 9), '#4A2E1C', { at: [0, 0.0905, 0], rot: [0, -FRONT, 0] });
  bench.add(box(0.014, 0.0125, 0.0026, 0.0008).rotateX(TAPER), '#E0AE4A', { ...front, at: on(FRONT, 0.0352, 0.0905), kind: 'ottone' });
  bench.add(box(0.0082, 0.0068, 0.0026, 0).rotateX(TAPER), '#2A1A10', { ...front, at: on(FRONT, 0.0356, 0.0905) });
  bench.add(box(0.0015, 0.0096, 0.0026, 0).rotateX(TAPER), '#E0AE4A', { ...front, at: on(FRONT, 0.036, 0.0905), kind: 'ottone' });
  const pouch = { rot: [0, ASIDE, 0] } as const;
  bench.add(new THREE.SphereGeometry(1, 9, 6), '#7C5230', { ...pouch, at: on(ASIDE, 0.0387, 0.0793, -0.0074), scale: [0.0096, 0.0108, 0.0068] });
  bench.add(box(0.0178, 0.0078, 0.0112, 0.0022), '#54341E', { ...pouch, at: on(ASIDE, 0.0389, 0.0868, -0.0074) });
  bench.add(new THREE.SphereGeometry(0.0015, 7, 5), '#E0AE4A', { at: on(ASIDE, 0.0449, 0.0846, -0.0074), kind: 'ottone' });
}
