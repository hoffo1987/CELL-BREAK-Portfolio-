import * as THREE from 'three/webgpu';
import { attribute, floor, fract, mix, positionLocal, smoothstep, step, texture, uv, vec2, vec4 } from 'three/tsl';
import { type Aria, colore, LUCE_LUME, type Tieni } from './aria';
import { ATLANTE, TASSELLO } from './atlante';
import { BLOCCO, TERRA } from './mappa';

/** Molla poco smorzata: la candela arriva in ritardo e dondola, come una cosa tenuta in mano. */
const MOLLA = 70;
const FRENO = 12.5;
/** Da vicino rimpicciolisce: in mano a chi guarda deve restare un lume, non una torre. */
const PIENA = 2.7;
/** Al massimo si scosta di tanto dalla cosa che illumina: poco più di un blocco e mezzo. */
const SCOSTA = 0.55;
/** Alza la fiamma da terra e la tiene fuori dalla pelle della Luna. */
const DA_TERRA = 1.15 * BLOCCO;
const DALLA_LUNA = 1.62;
const LONTANO = 7.5;
/** Dopo tanto senza muoverla, la candela torna al suo posto. */
const PAZIENZA = 6;
const TAGLIA = BLOCCO * 0.56;
/** Il centro della scena libera dalla scheda, da -1 a 1. */
const CENTRO = 0.3;

/** La luce che porta chi guarda: una candela che segue il puntatore nel posto vero, a terra o davanti alla Luna. */
export class Lume {
  readonly gruppo = new THREE.Group();
  /** Dove sta la fiamma, nel mondo. */
  readonly dove = new THREE.Vector3(0, TERRA + 1, 3);
  private readonly luce = new THREE.PointLight(LUCE_LUME, 0, 5.2, 1.7);
  private readonly candela: THREE.Mesh;
  private readonly velocita = new THREE.Vector3();
  private readonly meta = new THREE.Vector3();
  private readonly sfera = new THREE.Sphere(new THREE.Vector3(), DALLA_LUNA);
  private readonly suolo = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(TERRA + DA_TERRA));
  private readonly colpito = new THREE.Vector3();
  private readonly ultimo = new THREE.Vector2();
  private fermo = PAZIENZA;
  /** Da che parte si scosta: a destra (1) o a sinistra (-1) della cosa che illumina, verso il centro della scena. */
  private lato = 1;
  private forza = 0;

  constructor(aria: Aria, geometria: THREE.BufferGeometry, atlante: THREE.Texture, tieni: Tieni) {
    // Materia sua: con la fiamma a un dito, le luci di Three brucerebbero la cera. La cera in cima è attraversata dalla luce, sotto no.
    const materiale = tieni(new THREE.MeshBasicNodeMaterial());
    materiale.fog = false;
    const isFiamma = step(0.5, attribute<'vec4'>('dato', 'vec4').z);
    const fotogramma = floor(fract(aria.time.mul(1.6)).mul(4)).mul(TASSELLO / ATLANTE.largo);
    const tinta = texture(atlante, uv().add(vec2(fotogramma.mul(isFiamma), 0)));
    const cera = mix(0.07, 0.95, smoothstep(0.12, 0.62, positionLocal.y).pow(1.6));
    materiale.colorNode = vec4(tinta.rgb.mul(mix(colore(LUCE_LUME).mul(cera), colore('#FFF1DC').mul(2.1), isFiamma)), 1);
    materiale.maskNode = tinta.a.greaterThan(0.5) as unknown as typeof materiale.maskNode;
    materiale.outputNode = aria.nebbia;
    this.candela = new THREE.Mesh(geometria, materiale);
    this.candela.scale.setScalar(TAGLIA);
    // Il cuore della fiamma è l'origine: è lì che sta il puntatore.
    this.candela.position.y = -0.76 * TAGLIA;
    this.gruppo.add(this.candela, this.luce);
    this.luce.position.y = 0.03;
  }

  /** Quanto è accesa adesso, 0-1. */
  get acceso(): number {
    return this.forza;
  }

  /** Mossa di recente da chi guarda. */
  get isInMano(): boolean {
    return this.fermo < PAZIENZA;
  }

  /** Chi guarda è tornato a leggere: la candela torna al suo posto senza aspettare. */
  posa(): void {
    this.fermo = PAZIENZA;
  }

  /**
   * `raggio`: dal puntatore. `isLibero`: il puntatore sta sulla scena e non sulla scheda. `casa`: dove aspetta la candela
   * nell'inquadratura di adesso. `quanta` 0-1: nel buio del Teatro è spenta. `davanti`: a che distanza c'è qualcosa da
   * toccare sotto il puntatore, o 0; la candela le sta davanti e da un lato, così la illumina senza coprirla.
   */
  update(
    dt: number,
    now: number,
    raggio: THREE.Ray,
    pointer: THREE.Vector2,
    isLibero: boolean,
    davanti: number,
    casa: THREE.Vector3,
    quanta: number,
    isCalma: boolean,
  ): void {
    if (pointer.distanceToSquared(this.ultimo) > 1e-6 && isLibero) this.fermo = 0;
    else this.fermo += dt;
    this.ultimo.copy(pointer);
    if (davanti === 0) this.lato = pointer.x < CENTRO ? 1 : -1;
    if (this.isInMano && isLibero) this.mira(raggio, davanti);
    else {
      this.meta.copy(casa);
      if (!isCalma) this.meta.add(this.colpito.set(Math.sin(now * 0.43) * 0.1, Math.sin(now * 0.71 + 1) * 0.05, Math.cos(now * 0.37) * 0.08));
    }
    if (isCalma) this.dove.copy(this.meta);
    else {
      const passi = Math.max(1, Math.ceil(dt * 60));
      const h = dt / passi;
      for (let i = 0; i < passi; i++) {
        this.velocita.addScaledVector(this.colpito.subVectors(this.meta, this.dove), MOLLA * h).multiplyScalar(Math.exp(-FRENO * h));
        this.dove.addScaledVector(this.velocita, h);
      }
    }
    const tremola = isCalma ? 1 : 0.9 + 0.07 * Math.sin(now * 9.1) + 0.05 * Math.sin(now * 15.7 + 2);
    this.forza += (quanta - this.forza) * (isCalma ? 1 : 1 - Math.exp(-dt * 3));
    this.luce.intensity = 2.3 * this.forza * tremola;
    this.gruppo.position.copy(this.dove);
    this.gruppo.scale.setScalar(THREE.MathUtils.clamp(this.dove.distanceTo(raggio.origin) / PIENA, 0.36, 1));
    this.gruppo.rotation.set(THREE.MathUtils.clamp(this.velocita.z * 0.09, -0.5, 0.5), 0, THREE.MathUtils.clamp(-this.velocita.x * 0.09, -0.5, 0.5));
    // Si nasconde solo la candela: una luce in meno farebbe rifare gli shader di tutto il mondo.
    this.candela.visible = this.forza > 0.02;
  }

  /** Il punto del mondo sotto il puntatore: la Luna se c'è, se no il pavimento, se no l'aria. */
  private mira({ origin, direction }: THREE.Ray, davanti: number): void {
    let lungo = LONTANO;
    if (direction.y < -0.01) lungo = Math.min(lungo, (this.suolo.constant + origin.y) / -direction.y);
    raggioProva.set(origin, direction);
    if (raggioProva.intersectSphere(this.sfera, this.colpito)) lungo = Math.min(lungo, this.colpito.distanceTo(origin));
    if (davanti > 0) lungo = davanti * 0.74;
    lungo = Math.max(0.9, lungo);
    this.meta.copy(origin).addScaledVector(direction, lungo);
    if (davanti > 0) this.meta.add(this.colpito.set(-direction.z * this.lato, -0.35, direction.x * this.lato).normalize().multiplyScalar(Math.min(SCOSTA, lungo * 0.24)));
  }
}

const raggioProva = new THREE.Ray();
