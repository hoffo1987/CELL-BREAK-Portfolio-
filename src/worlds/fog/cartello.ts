import * as THREE from 'three/webgpu';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { CARTELLO } from './mappa';

const MEZZO_GIRO = Math.PI;
/** Di quanto si volta verso il viale, e quanto pende. */
const VERSO = 0.3;
const STORTO = 0.055;
/** Il palo gira duro: attrito, e una molla che lo ferma sempre con una faccia davanti. */
const ATTRITO = 1.9;
const MOLLA = 16;
/** Radianti per altezza di schermo trascinata. */
const PRESA = 9;
/** La spinta di un tocco: basta per arrivare all'altra faccia. */
const TOCCO = 7.4;
/** Quanto è alto, in blocchi: tanto scende per sparire sotto le lastre. */
const ALTO = 2.6;

/** Il cartello del viale. Una faccia dice «NON FIDARTI DI» e un nome grattato via, l'altra «GUARDA DIETRO DI TE». */
export class Cartello {
  readonly perno = new THREE.Group();
  private angolo = 0;
  private velocita = 0;
  /** La faccia che c'era davanti al fotogramma prima: il cartello batte passando dall'altra parte, anche girato a mano. */
  private faccia = 0;
  private isPreso = false;
  /** La faccia da mostrare appena si ferma, -1 se va bene quella che c'è. */
  private chiesta = -1;
  /** Chi legge lo ha visto: appena si volta, il cartello cambia faccia. */
  private isVisto = false;
  /** Ciò che si tocca, in blocchi e nel verso in cui è girato: le assi e il palo. */
  readonly scatole = [
    new THREE.Box3(new THREE.Vector3(-1.18, 1.1, -0.25), new THREE.Vector3(1.18, 2.72, 0.25)),
    new THREE.Box3(new THREE.Vector3(-0.3, 0, -0.3), new THREE.Vector3(0.3, 1.1, 0.3)),
  ];

  constructor(mesh: THREE.Mesh, private readonly emit: (event: ArtifactEvent) => void) {
    mesh.scale.setScalar(0.76);
    this.perno.add(mesh);
    this.perno.position.set(...CARTELLO);
  }

  prendi(): void {
    this.isPreso = true;
    this.chiesta = -1;
  }

  trascina(dx: number): void {
    this.angolo += dx * PRESA;
    this.velocita = THREE.MathUtils.clamp(this.velocita * 0.6 + dx * PRESA * 22, -16, 16);
  }

  lascia(isTocco: boolean): void {
    this.isPreso = false;
    if (isTocco) this.velocita = TOCCO;
  }

  rimetti(): void {
    this.angolo = this.velocita = this.faccia = 0;
    this.isPreso = this.isVisto = false;
    this.chiesta = -1;
  }

  /**
   * `presenza` 0-1: quanto sporge dalle lastre. Sale mentre si scende nel viale; appena ci si volta non c'è più.
   * `letto` 0-1: quanto lo si sta guardando adesso. `frase`: la faccia appena nominata nella scheda, 0 o 1, o -1.
   */
  update(dt: number, now: number, presenza: number, letto: number, frase: number, isCalma: boolean): void {
    this.perno.visible = presenza > 0;
    this.perno.position.y = CARTELLO[1] - (1 - presenza) * ALTO;
    if (letto > 0.75) this.isVisto = true;
    else if (this.isVisto && letto < 0.04) {
      this.isVisto = false;
      this.angolo += MEZZO_GIRO;
      this.velocita = 0;
    }
    const prima = Math.round(this.angolo / MEZZO_GIRO);
    if (frase >= 0) this.chiesta = frase;
    if (this.chiesta >= 0 && !this.isPreso && Math.abs(this.velocita) < 0.4) {
      if (Math.abs(prima % 2) !== this.chiesta) this.lascia(true);
      this.chiesta = -1;
    }
    if (this.isPreso) {
      // Una mano che si ferma prima di lasciare non dà più spinta.
      this.velocita *= Math.exp(-dt * 9);
    } else {
      const meta = prima * MEZZO_GIRO;
      if (isCalma) {
        // Senza coreografia: un tocco porta subito l'altra faccia, trascinato si ferma sulla più vicina.
        this.angolo = this.velocita === TOCCO ? meta + MEZZO_GIRO : meta;
        this.velocita = 0;
      } else {
        this.angolo += this.velocita * dt;
        // Veloce gira libero; rallentando sente gli scatti e si ferma sul più vicino.
        const sente = 1 - THREE.MathUtils.smoothstep(Math.abs(this.velocita), 2, 7);
        this.velocita += (meta - this.angolo) * MOLLA * sente * dt;
        this.velocita *= Math.exp(-(ATTRITO + 2.6 * sente) * dt);
      }
    }
    const faccia = Math.round(this.angolo / MEZZO_GIRO);
    if (letto > 0.3 && faccia !== this.faccia) this.emit({ type: 'sfx', id: 'wood_block', gain: 0.5, rate: 0.7 });
    this.faccia = faccia;
    const vento = isCalma ? 0 : Math.sin(now * 0.8) * 0.014 + Math.sin(now * 1.93 + 1) * 0.008;
    this.perno.rotation.set(vento * 0.5, this.angolo + VERSO + vento, STORTO + vento, 'ZXY');
  }
}
