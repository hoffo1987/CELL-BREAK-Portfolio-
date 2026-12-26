import * as THREE from 'three/webgpu';
import { attribute, dot, floor, fract, hash, max, mix, normalWorld, positionLocal, step, uniform, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, WorldFrame } from '../../engine/worlds/types';
import { type Aria, colore, type Tieni } from './aria';
import type { NomePosto } from './inquadrature';
import type { Terna } from './mappa';

/**
 * Dove può stare, posto per posto: sempre ai margini di ciò che si guarda, ogni volta più vicina. All'ultimo passo apre gli occhi.
 * In blocchi; vedi `mappa.ts`.
 */
const NASCONDIGLI: Readonly<Partial<Record<NomePosto | '', readonly Terna[]>>> = {
  '': [[-10.4, 0, -19], [9.8, 0, -18.5], [-9.6, 0, -11], [5, 0, -6]],
  cartello: [[-3.8, 0, -4], [1.9, 0, -4], [2.4, 0, 5]],
  impronte: [[-1, 0, 45], [4.6, 0, 37], [-4.4, 0, 31]],
  faro: [[-6.6, 0, -13.6], [-0.1, 0, -8.4], [3.2, 0, -5.8]],
  altari: [[4, 0, -34], [-3.8, 0, -31.5], [3.6, 0, -24]],
  viale: [[-4.4, 0, 4], [4.4, 0, 12], [-4.2, 0, 20]],
};
/** Secondi prima che torni, dopo essere stata vista o dopo che il Faro si è spento. */
const TORNA = 5.5;
/** Quanto ci mette ad accorgersi di essere guardata, e quanto a sparire. */
const SE_NE_ACCORGE = 0.35;
const SPARISCE = 0.4;
/** Angolo entro cui la si sta guardando, in radianti. */
const VISTA = 0.075;
/** Ogni volta che compare si avvicina di mezzo passo; a cacciarla, con lo sguardo o col Faro, di un altro mezzo. */
const MEZZO_PASSO = 0.5;

/** Una sagoma nera che si disfa a texel, dal basso verso l'alto. `presenza` 0-1: quanta ce n'è; `occhi`: quanto sono accesi. */
export function materiaSagoma(aria: Aria, tieni: Tieni, presenza: FloatNode, occhi: FloatNode): THREE.MeshBasicNodeMaterial {
  const materiale = tieni(new THREE.MeshBasicNodeMaterial());
  materiale.fog = false;
  const occhio = varying(attribute<'vec4'>('dato', 'vec4').x) as unknown as FloatNode;
  const grana = hash(dot(floor(positionLocal.mul(16).add(0.01)), vec3(1, 57, 113))) as unknown as FloatNode;
  const soglia = grana.mul(0.6).add(positionLocal.y.div(2.2).mul(0.4));
  materiale.maskNode = presenza.greaterThan(soglia.oneMinus()) as unknown as typeof materiale.maskNode;
  const lato = max(dot(normalWorld, vec3(-0.5, 0.4, -0.76)), 0).mul(0.05).add(0.006);
  const veste = mix(colore('#6D687C'), colore('#7A3440'), aria.cremisi).mul(lato).mul(step(0.3, fract(grana.mul(7))).mul(0.4).add(0.6));
  materiale.colorNode = vec4(mix(veste, colore('#F2F6FF').mul(occhi), step(0.5, occhio)), 1);
  materiale.outputNode = aria.nebbia;
  return materiale;
}

/**
 * Qualcuno in fondo alla nebbia. Non si muove mai: c'è, e quando la si guarda bene non c'è più.
 * Poi torna altrove, un poco più vicina.
 */
export class Figura {
  readonly mesh: THREE.Mesh;
  private readonly presenza = uniform(0);
  private readonly occhi = uniform(0);
  /** Quanto si è avvicinata finora. */
  private passo = 0;
  private attesa = 2;
  private guardata = 0;
  private dove: NomePosto | '' | null = null;
  private isVia = true;
  private readonly testa = new THREE.Vector3();
  private readonly verso = new THREE.Vector3();

  constructor(aria: Aria, geometria: THREE.BufferGeometry, tieni: Tieni) {
    this.mesh = new THREE.Mesh(geometria, materiaSagoma(aria, tieni, this.presenza, this.occhi));
    this.mesh.castShadow = true;
  }

  rimetti(): void {
    this.passo = this.guardata = this.presenza.value = 0;
    this.attesa = 2;
    this.isVia = true;
    this.dove = null;
    this.mesh.visible = false;
  }

  /** `raggio`: dove si punta il lume, nel mondo, o null se è posato. `isCacciata`: il Faro è acceso, o l'eclissi ne mostra un'altra. */
  update({ dt, shot }: WorldFrame, raggio: THREE.Ray | null, isCacciata: boolean, camera: THREE.Vector3): void {
    // Finché il Faro tiene, nei suoi venti blocchi non c'è nessuno: il tempo per tornare si conta da quando si spegne.
    if (isCacciata) {
      if (!this.isVia) this.scaccia();
      this.attesa = TORNA;
    }
    // Cambiando posto, quella di prima non serve più: ne spunta una qui.
    if (this.dove !== null && shot(this.dove) < 0.25) {
      this.isVia = true;
      this.presenza.value = 0;
      this.dove = null;
      this.attesa = 1.1;
    }
    if (this.isVia) {
      this.presenza.value = Math.max(0, this.presenza.value - dt / SPARISCE);
      if (this.presenza.value === 0) this.mesh.visible = false;
      this.attesa -= dt;
      if (this.attesa <= 0 && this.presenza.value === 0) this.appare(shot, camera);
      return;
    }
    // Non arriva: c'era già, la nebbia si dirada attorno.
    this.presenza.value = Math.min(1, this.presenza.value + dt / 2.4);
    if (raggio === null) return;
    this.testa.set(0, 1.3, 0).applyMatrix4(this.mesh.matrixWorld);
    const angolo = this.verso.subVectors(this.testa, raggio.origin).angleTo(raggio.direction);
    this.guardata = angolo < VISTA ? this.guardata + dt : 0;
    if (this.guardata >= SE_NE_ACCORGE) this.scaccia();
  }

  private scaccia(): void {
    this.isVia = true;
    this.attesa = TORNA;
    this.guardata = 0;
    this.passo += MEZZO_PASSO;
  }

  private appare(shot: WorldFrame['shot'], camera: THREE.Vector3): void {
    for (const nome of Object.keys(NASCONDIGLI) as (NomePosto | '')[]) {
      if (shot(nome) < 0.8) continue;
      const posti = NASCONDIGLI[nome]!;
      const livello = Math.min(Math.floor(this.passo), posti.length - 1);
      this.mesh.position.set(...posti[livello]!);
      this.mesh.updateMatrixWorld();
      this.verso.copy(camera);
      this.mesh.parent!.worldToLocal(this.verso);
      this.mesh.rotation.y = Math.atan2(this.verso.x - this.mesh.position.x, this.verso.z - this.mesh.position.z);
      this.occhi.value = livello === posti.length - 1 ? 0.9 : 0;
      this.dove = nome;
      this.isVia = false;
      this.mesh.visible = true;
      this.passo += MEZZO_PASSO;
      return;
    }
    this.attesa = 0.4;
  }
}
