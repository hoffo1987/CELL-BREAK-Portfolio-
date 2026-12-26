import * as THREE from 'three/webgpu';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { smooth, type StatoLuna, TAGLIO } from './luna';

/** Il testo dice 2,6 secondi: per tutto quel tempo la Luna sembra intera. */
const TENSIONE = 2.6;
const SCIVOLA = 3.4;
const RICHIUDE = 0.9;
/** Qui le metà si fermano prima che nel taglio vero: devono restare nell'inquadratura. */
const CORSA = 0.62;
/** Ciò che resta in cielo, dopo. */
const CICATRICE = 0.34;
const PEZZI = ['luna', 'occhi', 'denti', 'esterni', 'interni'] as const;

const LUNGO = new THREE.Vector3(Math.cos(TAGLIO), Math.sin(TAGLIO), 0);
const NORMALE = new THREE.Vector3(-Math.sin(TAGLIO), Math.cos(TAGLIO), 0);

/**
 * La Luna vista dalla scheda: i pezzi nominati si fanno riconoscere, e quando si legge del taglio il colpo succede davvero.
 * L'oggetto riscrive le sue pose a ogni fotogramma; qui si passa dopo di lui.
 */
export class Corpo {
  /** Tensione del filo d'argento e cicatrice nel cielo, 0-1. */
  tensione = 0;
  cicatrice = 0;
  private readonly meta: { gruppo: THREE.Object3D; verso: number }[] = [];
  private readonly sezioni: THREE.Object3D[] = [];
  private readonly anelli: { gruppo: THREE.Object3D; pezzo: string }[] = [];
  private readonly mesh = new Map<string, THREE.Mesh[]>();
  private readonly cenni = new Map<string, number>(PEZZI.map((nome) => [nome, 0]));
  /** Quanto si sta indicando la cicatrice, 0-1. */
  private filo = 0;
  /** Secondi dal colpo raccontato, -1 se non è ancora caduto. */
  private eta = -1;
  private corsa = 0;
  private isLetto = false;

  constructor(root: THREE.Object3D, private readonly luna: StatoLuna, private readonly emit: (event: ArtifactEvent) => void) {
    root.traverse((oggetto) => {
      const pezzo = pezzoDi(oggetto);
      if (oggetto.name === 'metaA' || oggetto.name === 'metaB') this.meta.push({ gruppo: oggetto, verso: oggetto.name === 'metaA' ? 1 : -1 });
      if (oggetto.name === 'sezioneA' || oggetto.name === 'sezioneB') this.sezioni.push(oggetto);
      if (/^anello\d$/.test(oggetto.name)) this.anelli.push({ gruppo: oggetto, pezzo });
      if (!(oggetto instanceof THREE.Mesh)) return;
      oggetto.userData.cenno = 0;
      this.mesh.set(pezzo, [...(this.mesh.get(pezzo) ?? []), oggetto]);
    });
  }

  rimetti(): void {
    this.tensione = this.cicatrice = this.corsa = 0;
    this.eta = -1;
    this.isLetto = false;
  }

  /** Gli anelli che la scheda sta indicando tornano al loro posto; il resto delle pose lo riscrive già l'oggetto. */
  riponi(): void {
    for (const { gruppo } of this.anelli) gruppo.position.setScalar(0);
  }

  update(dt: number, now: number, letto: number, cue: string | null, isCalma: boolean): void {
    this.indica(dt, now, cue, isCalma);
    this.filo += ((cue === 'cicatrice' ? 1 : 0) - this.filo) * (isCalma ? 1 : 1 - Math.exp(-dt * 7));
    // Se il taglio vero è già successo, non c'è niente da raccontare.
    if (this.luna.dalTaglio >= 0) {
      this.rimetti();
      return;
    }
    if (letto > 0.72 && !this.isLetto) {
      this.isLetto = true;
      this.eta = isCalma ? Infinity : 0;
      this.emit({ type: 'sfx', id: 'impact_cut', gain: 0.5, rate: 0.8 });
    } else if (letto < 0.4) this.isLetto = false;
    if (this.isLetto) {
      this.eta += dt;
      this.corsa = CORSA * smooth(0, 1, (this.eta - TENSIONE) / SCIVOLA);
    } else this.corsa = isCalma ? 0 : Math.max(0, this.corsa - (dt / RICHIUDE) * CORSA);

    const colpo = this.eta < 0 ? 0 : smooth(0, 0.14, this.eta);
    const voluta = this.isLetto ? colpo * (1 - 0.45 * (this.corsa / CORSA)) : 0;
    this.tensione += (voluta - this.tensione) * (1 - Math.exp(-dt * (voluta > this.tensione ? 22 : 3)));
    this.cicatrice = Math.max(this.tensione, this.eta < 0 ? 0 : CICATRICE * colpo, this.filo);
    if (this.corsa === 0 && this.tensione < 0.01) return;

    const brivido = isCalma || this.corsa > 0 ? 0 : Math.sin(now * 31) * 0.003 * smooth(0.6, TENSIONE, this.eta);
    for (const { gruppo, verso } of this.meta) {
      gruppo.position.copy(LUNGO).multiplyScalar(-verso * 0.3 * this.corsa + verso * brivido).addScaledVector(NORMALE, verso * (0.2 * this.corsa + 0.004 * colpo));
      gruppo.quaternion.setFromAxisAngle(LUNGO, -verso * 0.5 * this.corsa);
    }
    for (const sezione of this.sezioni) sezione.visible = true;
  }

  /** Passando su un nome nella scheda, il pezzo prende luce; gli anelli vibrano. */
  private indica(dt: number, now: number, cue: string | null, isCalma: boolean): void {
    for (const nome of PEZZI) {
      const prima = this.cenni.get(nome)!;
      const meta = cue === nome || (cue === 'anelli' && (nome === 'esterni' || nome === 'interni')) ? 1 : 0;
      if (prima === meta) continue;
      const adesso = isCalma || Math.abs(meta - prima) < 0.004 ? meta : prima + (meta - prima) * (1 - Math.exp(-dt * 9));
      this.cenni.set(nome, adesso);
      for (const mesh of this.mesh.get(nome) ?? []) mesh.userData.cenno = adesso;
    }
    for (let i = 0; i < this.anelli.length; i++) {
      const { gruppo, pezzo } = this.anelli[i]!;
      const forza = isCalma ? 0 : this.cenni.get(pezzo)!;
      gruppo.position.set(Math.sin(now * 41 + i * 2.1) * 0.007 * forza, Math.cos(now * 37 + i * 1.3) * 0.007 * forza, 0.05 * forza * (i % 2 === 0 ? 1 : -1));
    }
  }
}

function pezzoDi(oggetto: THREE.Object3D): string {
  for (let nodo: THREE.Object3D | null = oggetto; nodo; nodo = nodo.parent) if (typeof nodo.userData.partId === 'string') return nodo.userData.partId;
  return '';
}
