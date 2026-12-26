import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import type { Aria, Tieni } from './aria';
import type { Pezzi } from './assets';
import { materiaSagoma } from './figura';
import { smooth } from './luna';
import { ALTARI } from './mappa';

/** Quanto brilla un altare spento, acceso, e quando la scheda ne sta nominando un altro. */
const SPENTO = 0.42;
const ACCESO = 1.25;
const IN_OMBRA = 0.2;
/** L'eclissi, in secondi: un respiro dopo l'ultimo altare, poi il buio sale, resta e se ne va. */
const PAUSA = 0.8;
const SALE = 2.2;
const FINE = PAUSA + SALE + 9;
const SCENDE = 3;
/** Le sagome ci mettono questo ad affiorare e a sparire; l'ottava apre gli occhi poco prima della fine. */
const AFFIORA = 1.7;
const SVANISCE = 0.7;
const SI_SVEGLIA = FINE - 4;
/** Tre note dello stesso bronzo: accesi in fila suonano come un accordo. */
const NOTE = [0.6, 0.72, 0.9] as const;

/**
 * Da uno a otto giocatori, dice la scheda. Stanno fermi tra gli altari, girati verso chi guarda: x e z in blocchi.
 * L'ultimo non è un giocatore: ha le braccia troppo lunghe e la testa storta.
 */
const SETTE = [[-2.7, -17.6], [3.9, -18.7], [-9.3, -20.6], [9.5, -21.8], [-3.2, -24.8], [-7.6, -28.6], [4.6, -30.2]] as const;
const OTTAVO = [2.6, -24.1] as const;

const cammina = (adesso: number, passo: number): number => THREE.MathUtils.clamp(adesso + passo, 0, 1);

/** I tre altari del Reame. Accesi tutti, la luce si eclissa: per qualche secondo si vede chi c'era, poi torna e non c'è più nessuno. */
export class Altari {
  readonly gruppo = new THREE.Group();
  /** Le scatole da toccare, in blocchi, nell'ordine di `ALTARI`. */
  readonly scatole = ALTARI.map(({ x, z }) => new THREE.Box3(new THREE.Vector3(x - 1.3, 0.1, z - 0.8), new THREE.Vector3(x + 1.3, 3.4, z + 0.8)));
  /** Quanto è piena l'eclissi, 0-1. */
  buio = 0;
  private velo = 0;
  private readonly accesi = ALTARI.map(() => false);
  private readonly presenza = uniform(0);
  private readonly occhi = uniform(0);
  private readonly sette: THREE.InstancedMesh;
  /** Secondi dall'ultimo altare acceso, -1 se ne manca qualcuno. */
  private eta = -1;

  constructor(aria: Aria, pezzi: Pezzi, tieni: Tieni, da: { x: number; z: number }, private readonly emit: (event: ArtifactEvent) => void) {
    const materia = materiaSagoma(aria, tieni, this.presenza, this.occhi);
    this.sette = tieni(new THREE.InstancedMesh(pezzi.get('persona')!, materia, SETTE.length));
    const segnaposto = new THREE.Object3D();
    const metti = (x: number, z: number): void => {
      segnaposto.position.set(x, 0, z);
      segnaposto.rotation.y = Math.atan2(da.x - x, da.z - z);
    };
    SETTE.forEach(([x, z], i) => {
      metti(x, z);
      segnaposto.updateMatrix();
      this.sette.setMatrixAt(i, segnaposto.matrix);
    });
    const ottavo = new THREE.Mesh(pezzi.get('figura')!, materia);
    metti(...OTTAVO);
    ottavo.position.copy(segnaposto.position);
    ottavo.rotation.copy(segnaposto.rotation);
    this.sette.frustumCulled = ottavo.frustumCulled = false;
    this.gruppo.add(this.sette, ottavo);
  }

  /** Si può accendere adesso? */
  isPronto(quale: number): boolean {
    return this.eta < 0 && !this.accesi[quale];
  }

  accendi(quale: number): void {
    if (!this.isPronto(quale)) return;
    this.accesi[quale] = true;
    this.emit({ type: 'sfx', id: 'bronze_bell', gain: 0.4, rate: NOTE[quale]! });
    if (this.accesi.every(Boolean)) this.eta = 0;
  }

  /** Quanto deve brillare un altare. `nominato`: quello di cui parla la scheda, -1 se nessuno. */
  luce(quale: number, nominato: number): number {
    if (this.accesi[quale]) return ACCESO;
    if (nominato < 0) return SPENTO;
    return nominato === quale ? ACCESO : IN_OMBRA;
  }

  rimetti(): void {
    this.accesi.fill(false);
    this.eta = -1;
    this.buio = this.velo = this.presenza.value = this.occhi.value = 0;
    this.gruppo.visible = false;
  }

  update(dt: number, letto: number, isCalma: boolean): void {
    if (this.eta < 0) {
      // Si nascondono qui e non nascendo: così i loro shader si compilano col resto del mondo, non alla prima eclissi.
      this.gruppo.visible = false;
      return;
    }
    const prima = this.eta;
    this.eta += dt;
    // Chi va a leggere altro non se la porta dietro: la luce torna subito.
    if (letto < 0.4) this.eta = Math.max(FINE, this.eta);
    const t = this.eta;
    if (prima < PAUSA && t >= PAUSA && t < FINE) this.emit({ type: 'sfx', id: 'moon_fall', gain: 0.5, rate: 0.6 });
    const passo = isCalma ? Infinity : dt;
    this.velo = cammina(this.velo, t > PAUSA && t < FINE ? passo / SALE : -passo / SCENDE);
    this.buio = smooth(0, 1, this.velo);
    // Affiorano quando è già quasi buio e spariscono un attimo prima che torni la luce.
    this.presenza.value = cammina(this.presenza.value, t > PAUSA + SALE * 0.6 && t < FINE - SVANISCE ? passo / AFFIORA : -passo / SVANISCE);
    this.occhi.value = 0.85 * smooth(SI_SVEGLIA, SI_SVEGLIA + 1, t);
    this.gruppo.visible = this.presenza.value > 0;
    if (t > FINE && this.velo === 0) this.rimetti();
  }
}
