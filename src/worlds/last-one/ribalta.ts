import * as THREE from 'three/webgpu';
import { quota } from './isola';

/**
 * «La diretta» ha bisogno di qualcuno in primo piano: sei concorrenti giocano sulla terrazza chiara davanti a chi guarda.
 * C'è sempre un posto libero in più, e a turno il più vicino ci salta: si scambiano di posto senza mai pestarsi.
 */

/** I posti sulla terrazza, nelle misure del gioco. */
const POSTI = ([[-1.1, 4.1], [-2.7, 4.4], [-0.5, 2.7], [-1.9, 3.1], [-3.3, 3.2], [-2.6, 2], [-1.2, 1.9]] as const).map(([x, z]) => new THREE.Vector3(x, quota(x, z), z));
/** Chi comincia: quelli che abitano lì attorno. */
const PRIMI = [14, 23, 13, 15, 12, 22] as const;
const SALTO = { dura: 0.32, ogni: 0.58, alto: 0.9 };

export type Ribalta = ReturnType<typeof preparaRibalta>;

export function preparaRibalta() {
  const attori: number[] = [];
  const sta: number[] = [];
  const da: number[] = [];
  let libero = 0;
  let salta = 0;
  let passo = 0;
  return {
    azzera(): void {
      PRIMI.forEach((chi, k) => ([attori[k], sta[k], da[k]] = [chi, k, k]));
      libero = PRIMI.length;
      salta = passo = 0;
    },
    /** `esce(i)` dice se un concorrente non può più stare in scena; al suo posto entra il primo che può. */
    update(dt: number, esce: (i: number) => boolean, quanti: number): void {
      for (let k = 0; k < attori.length; k++) {
        if (attori[k]! >= 0 && !esce(attori[k]!)) continue;
        attori[k] = -1;
        for (let i = 0; i < quanti && attori[k]! < 0; i++) if (!esce(i) && !attori.includes(i)) attori[k] = i;
      }
      passo += dt;
      if (passo < SALTO.ogni) return;
      passo = 0;
      da[salta] = sta[salta]!;
      let scelto = -1;
      let vicino = Infinity;
      for (let k = 0; k < attori.length; k++) {
        const d = POSTI[sta[k]!]!.distanceToSquared(POSTI[libero]!);
        if (k !== salta && attori[k]! >= 0 && d < vicino) [scelto, vicino] = [k, d];
      }
      if (scelto < 0) return;
      salta = scelto;
      da[salta] = sta[salta]!;
      sta[salta] = libero;
      libero = da[salta]!;
    },
    /** Il posto in scena di un concorrente: lo scrive in `dove` e restituisce quanto è in aria, o -1 se non recita. */
    posto(i: number, dove: THREE.Vector3): number {
      const k = attori.indexOf(i);
      if (k < 0) return -1;
      const q = k === salta ? Math.min(1, passo / SALTO.dura) : 1;
      const aria = 4 * q * (1 - q);
      dove.lerpVectors(POSTI[da[k]!]!, POSTI[sta[k]!]!, q);
      dove.y += aria * SALTO.alto;
      return aria;
    },
  };
}
