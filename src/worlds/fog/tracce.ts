import * as THREE from 'three/webgpu';
import { exp, length, texture, uniform, vec2 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec4Node } from '../../engine/worlds/types';

/** Una casella per blocco, a partire da qui. */
const DA = { x: -48, z: -60 };
const LARGO = 96;
const LUNGO = 128;
/** Dodici volte al secondo: a questo passo la scia sembra fatta a mano e la texture si carica di rado. */
const PASSO = 1 / 12;
/** Quanto ci mettono a spegnersi una runa e a richiudersi la nebbia, in secondi. */
const RAFFREDDA = 2.6;
const RICHIUDE = 4.2;
/** Il lume scalda le rune fin qui e apre la nebbia fin qui, in blocchi. */
const SCALDA = 2.4;
const APRE = 3.6;
/** L'onda da una lastra toccata: passo in blocchi al secondo, e dove si esaurisce se parte da una runa o da una lastra nuda. */
const CORRE = 10.5;
const FINISCE = 30;
const FINISCE_PRIMA = 7;

/**
 * La memoria del pavimento. Dove passa la luce le rune restano calde per un poco e la nebbia ci mette un poco a richiudersi:
 * rosso = calore, verde = nebbia aperta. Il resto del mondo la legge come una texture.
 */
export class Tracce {
  private readonly data = new Uint8Array(LARGO * LUNGO * 4);
  private readonly calore = new Float32Array(LARGO * LUNGO);
  private readonly aperta = new Float32Array(LARGO * LUNGO);
  /** Caselle incise: solo lì il calore serve a qualcosa. */
  private readonly incise: number[] = [];
  private readonly map: THREE.DataTexture;
  private attesa = 0;
  private isFredda = true;
  /** L'onda che corre dalla lastra toccata: x e z in blocchi, fin dove è arrivata, quanta forza le resta. */
  private readonly onda = uniform(new THREE.Vector4());
  private isRuna = false;

  constructor(incise: ReadonlySet<string>, private readonly isCalma: boolean) {
    this.map = new THREE.DataTexture(this.data, LARGO, LUNGO);
    this.map.magFilter = this.map.minFilter = THREE.LinearFilter;
    this.map.needsUpdate = true;
    for (const chiave of incise) {
      const [x, z] = chiave.split(',').map(Number) as [number, number];
      this.incise.push((z - DA.z) * LARGO + x - DA.x);
    }
  }

  /** Il valore in un punto del pavimento, in blocchi. */
  leggi(xz: Vec2Node): Vec4Node {
    return texture(this.map, xz.sub(vec2(DA.x, DA.z)).add(0.5).div(vec2(LARGO, LUNGO))) as unknown as Vec4Node;
  }

  /** Quanto l'onda sta alzando la lastra che ha qui il suo centro, 0-1. */
  solleva(casella: Vec2Node): FloatNode {
    const dalFronte = length(casella.sub(this.onda.xy)).sub(this.onda.z);
    return exp(dalFronte.mul(dalFronte).mul(-0.5)).mul(this.onda.w) as unknown as FloatNode;
  }

  /** Il lume è qui, in blocchi: `forza` 0-1 cala quando si alza da terra. */
  passa(x: number, z: number, forza: number): void {
    if (forza < 0.02) return;
    const r = Math.ceil(APRE);
    for (let j = Math.floor(z) - r; j <= Math.ceil(z) + r; j++) {
      for (let i = Math.floor(x) - r; i <= Math.ceil(x) + r; i++) {
        const cella = this.cella(i, j);
        if (cella < 0) continue;
        const d = Math.hypot(i - x, j - z);
        this.calore[cella] = Math.max(this.calore[cella]!, forza * Math.min(1, Math.max(0, (SCALDA - d) * 1.4)));
        this.aperta[cella] = Math.max(this.aperta[cella]!, forza * Math.min(1, Math.max(0, 1.25 - d / APRE)));
      }
    }
    this.isFredda = false;
  }

  /** Un tocco su una lastra: l'onda corre nel pavimento. Se è una runa accende le altre; senza movimento, tutte insieme. */
  tocca(x: number, z: number, isRuna: boolean): void {
    if (!this.isCalma) {
      this.onda.value.set(x, z, 0, 1);
      this.isRuna = isRuna;
      if (isRuna) this.isFredda = false;
      return;
    }
    if (!isRuna) return;
    this.isFredda = false;
    for (const cella of this.incise) this.calore[cella] = Math.max(this.calore[cella]!, 1 - this.distanza(cella, x, z) / FINISCE);
  }

  svuota(): void {
    this.calore.fill(0);
    this.aperta.fill(0);
    this.onda.value.w = 0;
    this.data.fill(0);
    this.map.needsUpdate = true;
    this.isFredda = true;
  }

  update(dt: number): void {
    const onda = this.onda.value;
    if (onda.w > 0) {
      onda.z += dt * CORRE;
      onda.w = Math.max(0, 1 - onda.z / (this.isRuna ? FINISCE : FINISCE_PRIMA));
    }
    if (this.isFredda) return;
    this.attesa += dt;
    if (this.attesa < PASSO) return;
    const passo = this.attesa;
    this.attesa = 0;
    if (onda.w > 0 && this.isRuna) {
      for (const cella of this.incise) {
        if (Math.abs(this.distanza(cella, onda.x, onda.y) - onda.z) < 1) this.calore[cella] = Math.max(this.calore[cella]!, 0.35 + 0.65 * onda.w);
      }
    }
    let massimo = 0;
    for (let i = 0; i < this.calore.length; i++) {
      const calda = (this.calore[i] = Math.max(0, this.calore[i]! - passo / RAFFREDDA));
      const aperta = (this.aperta[i] = Math.max(0, this.aperta[i]! - passo / RICHIUDE));
      this.data[i * 4] = calda * 255;
      this.data[i * 4 + 1] = aperta * 255;
      massimo = Math.max(massimo, calda, aperta);
    }
    this.isFredda = massimo === 0 && onda.w === 0;
    this.map.needsUpdate = true;
  }

  dispose(): void {
    this.map.dispose();
  }

  private distanza(cella: number, x: number, z: number): number {
    return Math.hypot((cella % LARGO) + DA.x - x, Math.floor(cella / LARGO) + DA.z - z);
  }

  private cella(x: number, z: number): number {
    const i = x - DA.x;
    const j = z - DA.z;
    return i < 0 || j < 0 || i >= LARGO || j >= LUNGO ? -1 : j * LARGO + i;
  }
}
