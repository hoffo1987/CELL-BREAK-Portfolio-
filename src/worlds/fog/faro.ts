import * as THREE from 'three/webgpu';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { LUCE_FARO, PORTATA_FARO } from './aria';
import { BLOCCO, FARO, TERRA } from './mappa';

/** Quanto va tenuto premuto perché prenda, e quanto dura da solo. */
const FATICA = 1.7;
/** L'ametista si riempie dal basso, dallo zoccolo alla lanterna: in blocchi da terra. Ogni tacca fa un rumore. */
const VUOTA = 4 / 16;
const COLMA = 21 / 16;
const TACCHE = 7;
const DURA = 24;
const MUORE = 2.6;
/** La luce arriva in fondo ai suoi venti blocchi in questo tempo. */
const CORSA = 1.9;
/** Quanto brilla da solo quando la scheda ne parla: abbastanza da vedere che è freddo, non da sembrare acceso. */
const PILOTA = 0.12;

/** Sfarfallio lento e irregolare, mai più di tre cambi al secondo. */
const incerta = (t: number): number => {
  const passo = Math.floor(t * 2.8);
  const caso = (n: number): number => {
    const v = Math.sin(n * 91.7) * 4375.85;
    return v - Math.floor(v);
  };
  const f = THREE.MathUtils.smoothstep(t * 2.8 - passo, 0, 0.5);
  return THREE.MathUtils.lerp(caso(passo), caso(passo + 1), f);
};

/**
 * Il Faro di Stabilità: ametista e lanterna dell'anima. A tenerlo premuto prende a fatica, poi tiene per un poco;
 * finché tiene, attorno non c'è nebbia e non c'è nessuno.
 */
export class Faro {
  readonly luce = new THREE.PointLight(LUCE_FARO, 0, PORTATA_FARO * 1.15, 1.35);
  /** Ciò che si tocca, in blocchi: l'ametista e la lanterna, appena più larghe del vero. */
  readonly scatole = [
    new THREE.Box3(new THREE.Vector3(FARO[0] - 0.62, 0, FARO[2] - 0.62), new THREE.Vector3(FARO[0] + 0.62, 1.38, FARO[2] + 0.62)),
    new THREE.Box3(new THREE.Vector3(FARO[0] - 0.36, 1.38, FARO[2] - 0.36), new THREE.Vector3(FARO[0] + 0.36, 2.45, FARO[2] + 0.36)),
  ];
  /** Quanto splende adesso, 0-1. */
  forza = 0;
  /** Fin dove arriva la sua luce, in unità di mondo. */
  fronte = 0;
  /** Quanto sono accese ametista, cristalli e fiamma: finché non prende restano spenti. */
  voce = 0;
  /** Fin dove la luce ha riempito l'ametista, in blocchi da terra; sotto zero se è vuota. */
  livello = -1;
  private carica = 0;
  private isPremuto = false;
  /** Secondi da quando ha preso, -1 se è spento. */
  private eta = -1;
  /** Si è già acceso da quando la parola è indicata: col dito lo resta a lungo, e deve valere una volta sola. */
  private isServito = false;

  constructor(private readonly emit: (event: ArtifactEvent) => void) {
    this.luce.position.set(FARO[0] * BLOCCO, TERRA + 1.65 * BLOCCO, FARO[2] * BLOCCO);
  }

  get isAcceso(): boolean {
    return this.eta >= 0 && this.eta < DURA;
  }

  premi(): void {
    if (this.isAcceso) return;
    this.isPremuto = true;
    this.emit({ type: 'sfx', id: 'lantern_door', gain: 0.6, rate: 0.8 });
  }

  lascia(): void {
    if (this.isPremuto && !this.isAcceso) this.emit({ type: 'sfx', id: 'lantern_door', gain: 0.4, rate: 0.6 });
    this.isPremuto = false;
  }

  rimetti(): void {
    this.forza = this.fronte = this.voce = this.carica = 0;
    this.livello = -1;
    this.isPremuto = this.isServito = false;
    this.eta = -1;
  }

  /** `letto` 0-1: la scheda ne sta parlando. `isChiamato`: la parola «Faro» è sotto il puntatore o col fuoco. */
  update(dt: number, now: number, letto: number, isChiamato: boolean, isCalma: boolean): void {
    // Mentre si spegne non è servito a niente: chi richiama la parola in quel momento lo rivede accendersi.
    this.isServito = isChiamato && (this.isServito || this.isAcceso);
    if (this.eta >= 0) {
      this.eta += dt;
      if (this.eta > DURA + MUORE) this.eta = -1;
    } else if (this.isPremuto || (isChiamato && !this.isServito)) {
      const prima = Math.floor(this.carica * TACCHE);
      // Sale a strappi: un po' cede, un po' corre.
      this.carica += (dt / FATICA) * (0.45 + 1.1 * incerta(now * 1.3));
      const tacca = Math.floor(this.carica * TACCHE);
      if (this.carica >= 1 || isCalma) this.prende();
      else if (tacca > prima) this.emit({ type: 'sfx', id: 'glass_clink', gain: 0.16 + 0.03 * tacca, rate: 0.5 + 0.07 * tacca });
    } else this.carica = Math.max(0, this.carica - dt * 1.6);

    let forza = letto * PILOTA * (isCalma ? 1 : 0.72 + 0.28 * incerta(now * 0.5));
    let fronte = letto * PORTATA_FARO * 0.17;
    if (this.eta >= 0) {
      const muore = THREE.MathUtils.clamp((this.eta - DURA) / MUORE, 0, 1);
      // Appena preso cede un attimo, poi tiene.
      const cede = isCalma ? 0 : 0.75 * Math.max(0, 1 - Math.abs(this.eta - 0.32) / 0.22);
      const tiene = muore > 0 ? (1 - muore) * (isCalma ? 1 : 0.35 + 0.65 * incerta(now)) : 1 - cede;
      forza = Math.max(forza, tiene);
      const corre = isCalma ? 1 : 1 - (1 - THREE.MathUtils.clamp((this.eta - 0.45) / CORSA, 0, 1)) ** 3;
      fronte = Math.max(fronte, PORTATA_FARO * corre * (1 - muore ** 2));
    } else if (this.carica > 0) forza = Math.max(forza, (0.1 + 0.5 * this.carica) * (isCalma ? 1 : 0.45 + 0.55 * incerta(now * 1.05)));
    this.forza = forza;
    this.fronte = fronte;
    this.voce = this.eta < 0 ? 0 : 0.74 * THREE.MathUtils.smoothstep(forza, 0.1, 0.6);
    this.livello = this.carica > 0 ? VUOTA + (COLMA - VUOTA) * this.carica : -1;
    this.luce.intensity = 15 * forza;
  }

  private prende(): void {
    this.eta = 0;
    this.carica = 0;
    this.emit({ type: 'sfx', id: 'bronze_bell', gain: 0.55, rate: 0.72 });
    this.emit({ type: 'tap', strength: 0.5 });
  }
}
