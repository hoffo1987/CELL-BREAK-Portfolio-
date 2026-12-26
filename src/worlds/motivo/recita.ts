import * as THREE from 'three/webgpu';
import { FERRI } from './corona';
import { type Notte, VERBI } from './notte';
import type { Officina } from './officina';

const liscia = (t: number): number => t * t * (3 - 2 * t);
/** Dove sta sospesa la maschera di chi le sta davanti, nelle misure della parte. */
const DAVANTI = new THREE.Vector3(-0.56, 0.2, 0.44);
/** Di quanto si volta la figura: verso chi ha davanti, o verso la luna che ha alle spalle. */
const VOLTATA = { gesto: -0.72, sussurro: Math.PI + 0.34 } as const;

/**
 * Quello che la figura fa mentre se ne legge: si volta verso il volto che le viene offerto, o verso la luna.
 * L'oggetto rimette tutto in posa a ogni fotogramma: qui si aggiunge soltanto, prima che si calcolino le matrici.
 */
export function creaRecita(officina: Officina, notte: Notte) {
  const figura = officina.nodo('figura');
  const maschere = VERBI.map(officina.nodo);
  const q = new THREE.Quaternion();
  const posa = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const p = new THREE.Vector3();
  /** Quale maschera viene offerta, e quanto è già uscita dal suo ferro. */
  const offerta = { quale: 0, quanto: 0 };
  let voltata = 0;

  const prossima = (): number => {
    const quale = notte.volto % 4;
    return quale === 2 && notte.dono > 0 ? 3 : quale;
  };

  /** `inchino`: di quanto si piega in avanti, in radianti. */
  const recita = (gesto: number, sussurro: number, inchino: number, dt: number): void => {
    // Durante lo scambio nessuno offre niente: si aspetta che il volto sia posato.
    const isPronta = notte.volo === 1 && notte.posato > 0.45 && notte.dono === 0 && notte.caduta === Infinity;
    if (offerta.quanto < 0.004) offerta.quale = prossima();
    const voluta = isPronta && offerta.quale === prossima() ? gesto : 0;
    offerta.quanto += (voluta - offerta.quanto) * (1 - Math.exp(-dt * (voluta > offerta.quanto ? 3.2 : 9)));

    voltata = VOLTATA.gesto * liscia(gesto) + VOLTATA.sussurro * liscia(sussurro);
    if (Math.abs(voltata) + inchino > 0.0005) {
      figura.rotation.x += inchino;
      figura.rotation.y += voltata;
      for (let i = 0; i < maschere.length; i++) {
        const suVolto = notte.volto === i + 1 ? liscia(notte.volo) : notte.prima === i + 1 && notte.volo < 1 ? 1 - liscia(notte.volo) : 0;
        if (suVolto === 0) continue;
        q.setFromEuler(euler.set(inchino * suVolto, voltata * suVolto, 0));
        maschere[i]!.position.applyQuaternion(q);
        maschere[i]!.quaternion.premultiply(q);
      }
    }
    if (offerta.quanto < 0.0005) return;
    const e = liscia(Math.min(1, offerta.quanto));
    const maschera = maschere[offerta.quale]!;
    const respiro = Math.sin(notte.tempo * 1.7) * 0.012;
    p.copy(DAVANTI);
    p.y += respiro + Math.sin(e * Math.PI) * 0.12;
    maschera.position.lerp(p, e);
    // Guarda la figura, non chi legge: è a lei che si offre.
    posa.setFromEuler(euler.set(-0.02, Math.atan2(-DAVANTI.x, 0.1 - DAVANTI.z) * 0.62, 0.05 + respiro * 2));
    maschera.quaternion.slerp(posa, e);
    maschera.scale.multiplyScalar(1 + e * 0.12);
  };

  /** L'angolo, sulla corona ferma, del ferro della maschera da prendere adesso. */
  const ferroProssimo = (): number => FERRI[prossima()]!;

  return { recita, offerta, ferroProssimo };
}
