import * as THREE from 'three/webgpu';
import type { WorldFrame, WorldShot } from '../../engine/worlds/types';
import { inUnita, TERRA, type Terna } from './mappa';

/** Tangente di mezzo campo visivo a riposo: la stessa del motore. */
const TAN_RIPOSO = Math.tan((19 * Math.PI) / 180);
const FOV_RIPOSO = 38;
/** La camera non scende sotto questa quota, nemmeno quando si sporge del tutto col puntatore. */
const RASO = TERRA + 0.1;
const SPORGE = 0.036;
/** Lo spazio libero per cui sono pensate le inquadrature, in altezze di schermo, e il passo di riposo che gli basta. */
const LARGO = 0.975;
const PASSO = 9.2;

/**
 * Un'inquadratura detta come la direbbe un operatore: dove si mette la camera e che cosa tiene al centro dello spazio libero.
 * Il motore vuole invece un punto, una distanza e due angoli, che cambiano con l'impaginazione: il conto lo fa `Regia`.
 */
export interface Posto {
  da: Terna;
  verso: Terna;
  fov?: number;
  /** Orizzonte storto, in radianti. */
  roll?: number;
  /** `blocchi` = nel Santuario, in blocchi; `luna` = attorno alla Luna, in unità di mondo. Di norma i blocchi. */
  misure?: 'blocchi' | 'luna';
  /** Giro da cui si arriva, in radianti: sceglie da che parte si volta la camera. */
  giro?: number;
  /** Quanto la camera si sporge col puntatore, 0-1. Di norma 1. */
  sporge?: number;
  /** Posa della Luna. */
  yaw?: number;
  pitch?: number;
  /** In verticale lo spazio libero è un terzo dello schermo: la camera arretra alla stessa altezza, allarga il campo, mira altrove. */
  ritto?: { arretra?: number; fov?: number; verso?: Terna };
}

type Scatto = { look: [number, number, number]; distance: number; elevation: number; orbit: number; roll: number; fov: number; yaw: number; pitch: number; sporge: number };
/** Ciò che decide quanto in basso finisce la camera. */
type Assetto = Pick<Scatto, 'distance' | 'elevation' | 'roll' | 'fov' | 'sporge'>;

const camera = new THREE.Vector3();
const soggetto = new THREE.Vector3();
const linea = new THREE.Vector3();
const media = { look: new THREE.Vector3(), distance: 1, elevation: 0, roll: 0, fov: FOV_RIPOSO, sporge: 1 };
const ASSE_Y = new THREE.Vector3(0, 1, 0);

export class Regia {
  readonly shots: Record<string, WorldShot> = {};
  /** Di quanto è girato il Santuario perché il viale resti sotto la Luna. */
  giro = 0;
  /** Inclinazione della posa di riposo. */
  elevation: number;
  /** Quanto la camera si sporge adesso col puntatore, 0-1. */
  sway = 1;
  /** Quanto è lontana la camera a riposo: dipende dallo schermo, si misura mentre si gira. */
  private passo = 7.9;
  private readonly scatti: { nome: string; posto: Posto; scatto: Scatto }[] = [];
  /** La posa di riposo, detta come le altre. */
  private readonly fermo: Assetto;

  constructor(
    posti: Readonly<Record<string, Posto>>,
    private readonly riposo: { distance: number; elevation: number; yaw: number; pitch: number },
  ) {
    this.elevation = riposo.elevation;
    this.fermo = { distance: riposo.distance, elevation: riposo.elevation, roll: 0, fov: FOV_RIPOSO, sporge: 1 };
    for (const [nome, posto] of Object.entries(posti)) {
      const { roll = 0, fov = FOV_RIPOSO, yaw = riposo.yaw, pitch = riposo.pitch, sporge = 1 } = posto;
      const scatto: Scatto = { look: [0, 0, 0], distance: 1, elevation: 0, orbit: 0, roll, fov, yaw, pitch, sporge };
      this.scatti.push({ nome, posto, scatto });
      this.shots[nome] = scatto;
    }
  }

  /** Da chiamare a ogni fotogramma, dopo che il motore ha messo in posa la camera. */
  update({ aside, shot, explode }: WorldFrame, vera: THREE.PerspectiveCamera): void {
    this.giro = Math.atan(aside.x);
    if (explode === 0) this.misura(aside, shot, vera);
    const isRitto = vera.aspect <= 1;
    // Dove lo spazio libero è più stretto o più basso si allarga il campo quanto manca.
    const allarga = isRitto ? 1 : Math.max(1, LARGO / (vera.aspect + aside.x / TAN_RIPOSO), this.passo / PASSO);
    for (const { posto, scatto } of this.scatti) this.punta(posto, scatto, aside, isRitto, allarga);
    this.solleva(aside, shot, THREE.MathUtils.clamp(explode, 0, 1));
  }

  /** La media delle inquadrature in cui si è, come la fa il motore. Con la Luna smontata si torna a riposo. */
  private mescola(shot: WorldFrame['shot'], smontata: number): void {
    let resto = 1;
    media.look.set(0, 0, 0);
    media.distance = media.elevation = media.roll = media.fov = media.sporge = 0;
    for (const { nome, scatto } of this.scatti) {
      const peso = shot(nome) * (1 - smontata);
      if (peso === 0) continue;
      resto -= peso;
      media.look.x += scatto.look[0] * peso;
      media.look.y += scatto.look[1] * peso;
      media.look.z += scatto.look[2] * peso;
      media.distance += scatto.distance * peso;
      media.elevation += scatto.elevation * peso;
      media.roll += scatto.roll * peso;
      media.fov += scatto.fov * peso;
      media.sporge += scatto.sporge * peso;
    }
    media.distance += this.riposo.distance * resto;
    media.elevation += this.elevation * resto;
    media.fov += FOV_RIPOSO * resto;
    media.sporge += resto;
  }

  /** Tolta la media delle inquadrature, da dove sta la camera si ricava la distanza di riposo. */
  private misura(aside: WorldFrame['aside'], shot: WorldFrame['shot'], vera: THREE.PerspectiveCamera): void {
    this.mescola(shot, 0);
    const zoom = media.distance / this.riposo.distance;
    if (zoom < 0.02) return;
    const lente = TAN_RIPOSO / Math.tan((media.fov * Math.PI) / 360);
    this.passo = vera.position.distanceTo(media.look) / (zoom * Math.hypot(aside.x, aside.y, lente));
  }

  /**
   * Prima ogni posa per conto suo: col movimento ridotto ci si arriva con uno stacco, e deve essere già giusta. A riposo sul telefono,
   * per esempio, la camera arretra tanto. Poi quella di adesso: tra due inquadrature, a metà strada, può esserci il pavimento.
   */
  private solleva(aside: WorldFrame['aside'], shot: WorldFrame['shot'], smontata: number): void {
    this.elevation = this.riposo.elevation + this.manca(aside, 0, this.fermo);
    for (const { scatto } of this.scatti) scatto.elevation += this.manca(aside, scatto.look[1], scatto);
    this.mescola(shot, smontata);
    const manca = this.manca(aside, media.look.y, media);
    this.elevation += manca;
    for (const { scatto } of this.scatti) scatto.elevation += manca;
    this.sway = media.sporge;
  }

  /** Quanto deve ancora alzarsi una posa perché la camera, anche sporgendosi, resti sopra il pavimento. `y`: la quota del soggetto. */
  private manca(aside: WorldFrame['aside'], y: number, { distance, elevation, roll, fov, sporge }: Assetto): number {
    const lente = TAN_RIPOSO / Math.tan((fov * Math.PI) / 360);
    const fuoriAsse = aside.x * Math.sin(roll) + aside.y * Math.cos(roll);
    const lunga = ((this.passo * distance) / this.riposo.distance) * Math.hypot(fuoriAsse, lente);
    const minima = Math.asin(THREE.MathUtils.clamp((RASO - y) / lunga, -1, 1)) - Math.atan2(fuoriAsse, lente);
    return Math.max(0, minima + SPORGE * sporge - elevation);
  }

  private punta(posto: Posto, scatto: Scatto, aside: WorldFrame['aside'], isRitto: boolean, allarga: number): void {
    const { ritto, fov = FOV_RIPOSO } = posto;
    const verso = (isRitto && ritto?.verso) || posto.verso;
    if (posto.misure === 'luna') {
      camera.fromArray(posto.da);
      soggetto.fromArray(verso);
    } else {
      inUnita(camera, posto.da).applyAxisAngle(ASSE_Y, this.giro);
      inUnita(soggetto, verso).applyAxisAngle(ASSE_Y, this.giro);
    }
    const campo = Math.tan(((isRitto ? (ritto?.fov ?? fov) : fov) * Math.PI) / 360) * allarga;
    scatto.fov = (Math.atan(campo) * 360) / Math.PI;
    const arretra = isRitto ? (ritto?.arretra ?? 1.6) : 1;
    linea.subVectors(soggetto, camera);
    linea.x *= arretra;
    linea.z *= arretra;
    if (posto.misure === 'luna') linea.y *= arretra;

    // Il centro dello spazio libero visto dalla camera, con l'asse in avanti: a sinistra c'è la scheda, quindi non sta mai in mezzo.
    const lente = TAN_RIPOSO / campo;
    const x0 = -aside.x / lente;
    const y0 = -aside.y / lente;
    const c = Math.cos(scatto.roll);
    const s = Math.sin(scatto.roll);
    const x = x0 * c - y0 * s;
    const y = x0 * s + y0 * c;
    // Prima l'inclinazione che lo porta all'altezza giusta, poi il giro che lo porta in fila col soggetto.
    const lunga = linea.length();
    const su = THREE.MathUtils.clamp(((linea.y / lunga) * Math.hypot(x, y, 1)) / Math.hypot(1, y), -1, 1);
    const alza = Math.asin(su) - Math.atan(y);
    const avanti = Math.cos(alza) - y * Math.sin(alza);
    const orbit = Math.atan2(x, avanti) - Math.atan2(linea.x, -linea.z);
    const preferito = posto.giro ?? 0;
    scatto.orbit = orbit + Math.round((preferito - orbit) / (Math.PI * 2)) * Math.PI * 2;
    scatto.elevation = -alza;
    scatto.distance = (lunga / (this.passo * Math.hypot(aside.x, aside.y, lente))) * this.riposo.distance;
    scatto.look[0] = soggetto.x;
    scatto.look[1] = soggetto.y;
    scatto.look[2] = soggetto.z;
  }
}
