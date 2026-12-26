import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { creaPostoLuna } from './luna';
import { PASSI, VERBI } from './notte';
import type { Officina } from './officina';

/** Per ogni nome della scheda: il nodo da illuminare, quanto è largo il cerchio e di quanto il suo centro sta sopra il perno. */
const PEZZI: Readonly<Record<string, readonly [nodo: string, raggio: number, su: number]>> = {
  corona: ['ruota', 2.2, 0.05],
  manovella: ['manovella', 0.68, 0.06],
  figura: ['figura', 0.74, 0.44],
  pietra: ['pietra', 0.86, -0.56],
  ...Object.fromEntries(VERBI.map((verbo) => [verbo, [verbo, 0.44, 0] as const])),
};
/** Nominate tutte insieme, le maschere si prendono la luce una alla volta: tanti secondi ognuna. */
const OGNUNA = 1;
const { PI, exp, floor, max, min, sin, tan } = Math;

/**
 * L'occhio di bue. Quando la scheda nomina un pezzo il palco si abbassa, il faro lo va a cercare
 * e il pezzo fa la sua parte: qui c'è il conto, chi lo ascolta sta in scena.
 */
export function creaFaro({ nodo }: Officina, luna: ReturnType<typeof creaPostoLuna>['posto'], isFermo: boolean) {
  /** Centro e raggio in pixel quadrati, dal centro dello schermo in giù; poi quanto è acceso, 0-1. */
  const cerchio = uniform(new THREE.Vector4(0, 0, 0.5, 0));
  const punto = new THREE.Vector3();
  let chiamato: string | null = null;
  /** Secondi da quando il pezzo è stato nominato. */
  let da = 0;

  const trova = (): number => {
    if (chiamato === 'luna') {
      punto.copy(luna.centro);
      return luna.raggio * 1.1;
    }
    const nome = chiamato === 'maschere' ? (isFermo ? 'corona' : VERBI[floor(da / OGNUNA) % VERBI.length]!) : chiamato;
    const pezzo = nome === null ? undefined : PEZZI[nome];
    if (!pezzo) return 0;
    punto.setFromMatrixPosition(nodo(pezzo[0]).matrixWorld);
    punto.y += pezzo[2];
    return pezzo[1];
  };

  const aggiorna = (cue: string | null, camera: THREE.PerspectiveCamera, dt: number): void => {
    da = cue === chiamato ? da + dt : 0;
    chiamato = cue;
    const c = cerchio.value;
    const largo = trova();
    if (largo > 0) {
      const lontano = max(0.1, -punto.applyMatrix4(camera.matrixWorldInverse).z);
      punto.applyMatrix4(camera.projectionMatrix);
      // Acceso al buio nasce già sul pezzo; se era acceso ci va, come lo porta una mano.
      const k = isFermo || c.w < 0.03 ? 1 : 1 - exp(-dt * 8);
      c.x += ((punto.x * camera.aspect) / 2 - c.x) * k;
      c.y += (-punto.y / 2 - c.y) * k;
      c.z += (largo / (lontano * 2 * tan((camera.fov * PI) / 360)) - c.z) * k;
    }
    c.w += ((largo > 0 ? 1 : 0) - c.w) * (isFermo ? 1 : 1 - exp(-dt * (largo > 0 ? 7 : 4.5)));
  };

  /** Quanto un pezzo è sotto il faro adesso, 0-1. */
  const quanto = (nome: string): number => (chiamato === nome ? cerchio.value.w : 0);
  /** Lo stesso per una maschera, chiamata per nome o con le altre. */
  const suMaschera = (i: number): number =>
    max(quanto(VERBI[i]!), chiamato === 'maschere' && (isFermo || floor(da / OGNUNA) % VERBI.length === i) ? cerchio.value.w : 0);
  /** Una candela per passo: si contano una dopo l'altra, e poi da capo. */
  const conta = (i: number): number => {
    if (chiamato !== 'corona' || isFermo) return 0;
    const dista = ((da * 5) % (PASSI + 3)) - i - 0.6;
    return 0.75 * exp(dista * dista * -2.6);
  };
  /** Un colpo solo, che si smorza: la manovella che scatta indietro. */
  const scossa = (): number => (chiamato === 'manovella' && !isFermo ? sin(da * 7.5) * exp(-da * 2.4) * 0.85 : 0);
  /** La figura sotto il faro s'inchina, una volta. */
  const inchino = (): number => (chiamato === 'figura' && !isFermo ? sin(min(1, da / 1.35) * PI) ** 2 * 0.34 : 0);

  return { cerchio, aggiorna, quanto, suMaschera, conta, scossa, inchino };
}
