import * as THREE from 'three/webgpu';
import { CADE, type Notte, VERBI } from './notte';
import type { Officina } from './officina';

/** In unità dell'oggetto: quanto la corona va incontro a chi guarda, quanto spazio gli lascia, quanto in fretta cade. */
const VOLO = { incontro: 4.2, respiro: 2.3, giu: 3, peso: 60 } as const;
/** Quanto si ribalta, in radianti: quasi di faccia nel colpo, poi continua a girare. */
const RIBALTA = { colpo: 1.1, dopo: 2.8, storta: -0.3 } as const;
/** Chi sulla corona era solo appoggiato: quanto in fretta sale, si allontana dagli altri e viene avanti. */
const SCIOLTI = { su: 10, via: 6, avanti: 2 } as const;
/** Come gira ognuno di loro per aria, in radianti al secondo: la figura, poi le quattro maschere. */
const CAPRIOLE = [[-3, -7], [5, 7], [4, -9], [-6, 6], [-5, -7]] as const;
/** Il ritorno: da che altezza ricadono al loro posto, quando arriva la figura, quanto dopo ogni maschera, quanto dura il salto, di quanto rimbalzano. */
const RITORNO = { alto: 3.2, primo: 1.42, ognuna: 0.1, salto: 0.3, rimbalzo: 0.07 } as const;

/** Dopo il nero la luna non è già al suo posto: ci risale mentre tutto si riapre. Quanto è ancora bassa, 0-1. */
export function risalita(caduta: number): number {
  if (caduta < CADE.copre || caduta > CADE.fine) return 0;
  return 1 - THREE.MathUtils.smootherstep(caduta, 1.1, CADE.fine);
}
/** Le candele si riaccendono in fila, seguendo la corona: a questa tocca ancora aspettare? */
export const aspetta = (candela: number, caduta: number): boolean => caduta > CADE.copre && caduta < RITORNO.primo + 0.04 + candela * 0.08;

/** Quanto è ancora in alto chi deve arrivare fra `manca` secondi: cade, tocca, rimbalza appena. */
function ricade(manca: number): number {
  if (manca > 0) return RITORNO.alto * (1 - Math.max(0, 1 - manca / RITORNO.salto) ** 2);
  const salto = Math.min(1, -manca / 0.18);
  return RITORNO.rimbalzo * 4 * salto * (1 - salto);
}

/**
 * La luna arriva da dietro: la corona vola addosso a chi guarda e cade fuori dal quadro, la figura e le maschere per conto loro.
 * Ferma dov'è, le resterebbe piantata in faccia finché non si chiude il nero. Quando si riapre, ognuno ricade al suo posto.
 * Calcola le matrici dell'oggetto, che il mondo copia, e rimette subito tutto dov'era: non ne resta traccia nemmeno uscendo a metà volo.
 */
export function creaUrto({ nodo }: Officina, notte: Notte, radice: THREE.Object3D, camera: THREE.Camera, isFermo: boolean): () => void {
  const corona = nodo('ruota').parent!;
  const avvitati = [corona, nodo('manovella').parent!, nodo('pietra')];
  const mossi = [...avvitati, nodo('figura'), ...VERBI.map(nodo)].map((pezzo, i) => {
    const turno = i - avvitati.length;
    return { pezzo, turno, giro: CAPRIOLE[turno], dove: new THREE.Vector3(), come: new THREE.Quaternion() };
  });
  const perno = new THREE.Vector3();
  const via = new THREE.Vector3();
  const volta = new THREE.Quaternion();
  const capriola = new THREE.Quaternion();
  const euler = new THREE.Euler();

  const vola = (t: number): void => {
    const colpo = 1 - Math.exp(-t * 45);
    perno.copy(corona.position);
    radice.worldToLocal(via.copy(camera.position)).sub(perno);
    const lontano = via.length();
    via.multiplyScalar((colpo * Math.min(VOLO.incontro, Math.max(0, lontano - VOLO.respiro))) / lontano);
    volta.setFromEuler(euler.set(colpo * RIBALTA.colpo + t * RIBALTA.dopo, 0, colpo * RIBALTA.storta));
    for (const { pezzo, giro } of mossi) {
      pezzo.position.sub(perno).applyQuaternion(volta);
      if (giro) {
        pezzo.position.multiplyScalar(1 + t * SCIOLTI.via);
        pezzo.position.y += t * SCIOLTI.su;
        pezzo.position.z += t * SCIOLTI.avanti;
        pezzo.quaternion.premultiply(capriola.setFromEuler(euler.set(t * giro[0], 0, t * giro[1])));
      } else {
        pezzo.position.y -= t * (VOLO.giu + t * VOLO.peso);
        pezzo.quaternion.premultiply(volta);
      }
      pezzo.position.add(perno).add(via);
    }
  };
  const torna = (t: number): void => {
    for (const { pezzo, turno } of mossi) {
      // La maschera che la figura porta scende con lei.
      const dopo = turno === notte.volto ? 0 : turno;
      if (turno >= 0) pezzo.position.y += ricade(RITORNO.primo + dopo * RITORNO.ognuna - t);
    }
  };

  return () => {
    const t = notte.caduta;
    if (isFermo || t <= CADE.cede || t >= CADE.fine) {
      radice.updateWorldMatrix(true, true);
      return;
    }
    for (const { pezzo, dove, come } of mossi) {
      dove.copy(pezzo.position);
      come.copy(pezzo.quaternion);
    }
    if (t < CADE.copre) vola(t - CADE.cede);
    else torna(t);
    radice.updateWorldMatrix(true, true);
    for (const { pezzo, dove, come } of mossi) {
      pezzo.position.copy(dove);
      pezzo.quaternion.copy(come);
    }
  };
}
