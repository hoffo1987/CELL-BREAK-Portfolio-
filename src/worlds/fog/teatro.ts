import * as THREE from 'three/webgpu';
import {
  attribute,
  floor,
  fract,
  instanceIndex,
  max,
  mix,
  positionLocal,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, colore, type Tieni } from './aria';
import immagine from './finestre.png';
import { POSTI } from './inquadrature';

export const loadFinestre = async (): Promise<THREE.Texture> => {
  const map = await new THREE.TextureLoader().loadAsync(immagine);
  map.magFilter = THREE.NearestFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.flipY = false;
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
};

/** Una finestra misura 88x64 texel; nel file ce ne sono nove, su tre colonne. */
const LARGA = 88 / 16;
const ALTA = 64 / 16;
const COLONNE = 3;
const RIGHE = 3;
/** I due occhi del quarto livello, nel file. */
const SOCCHIUSI = 3;
const SPALANCATI = 7;
/**
 * Quattro finestre come i livelli, una più vicina dell'altra: avanti, di lato e in alto rispetto a chi guarda, in blocchi. L'ultima affonda
 * nell'acqua; sotto le altre resta spazio per il riflesso. `mostra`: che cosa si trova in ognuna, visita dopo visita.
 */
const FINESTRE = [
  { avanti: 24, lato: -6.3, alto: 3.7, scala: 0.8, giro: 0.22, storta: -0.035, mostra: [0, 4] },
  { avanti: 17, lato: -0.4, alto: 1.9, scala: 0.77, giro: -0.12, storta: 0.04, mostra: [1, 5] },
  { avanti: 12, lato: 2.15, alto: 0.3, scala: 0.58, giro: -0.26, storta: -0.05, mostra: [2, 6, 8] },
  { avanti: 6, lato: -0.75, alto: -0.82, scala: 0.354, giro: 0.16, storta: 0.07, mostra: [SOCCHIUSI] },
] as const;
const ULTIMA = FINESTRE.length - 1;
const APRE = 0.42;
const CHIUDE = 0.3;
/** Chiuse tutte, dopo un poco se ne riapre una da sola: due occhi aperti. */
const SILENZIO = 2.4;
/** Gli occhi si aprono piano quando il puntatore è altrove da un po'; appena ci torna sono già socchiusi. */
const SI_APRONO = 5;
/** A nominare la combinazione di tasti si chiudono in fila, a questo passo. */
const IN_FILA = 0.19;
/** Dopo tanti secondi si sono aperte tutte. */
const COMPLETO = 2.4;

/**
 * Il Teatro: finestre finte che non dovrebbero stare lì, appese sull'acqua senza fondo. Mostrano chi guarda, di spalle.
 * Si chiudono con un tocco; quando non le si guarda si riaprono, e chi c'era dietro è più vicino.
 */
export class Teatro {
  readonly mesh: THREE.InstancedMesh;
  /** 0-1: quanto è aperta ognuna. */
  private readonly aperte = FINESTRE.map(() => 0);
  private readonly scene: number[] = FINESTRE.map(({ mostra }) => mostra[0]);
  private readonly voluta = FINESTRE.map(() => 0);
  private readonly inverse: THREE.Matrix4[] = [];
  private readonly raggio = new THREE.Ray();
  private readonly punto = new THREE.Vector3();
  private readonly piano = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private visite = 0;
  private isQui = false;
  private eta = 0;
  /** Secondi passati con tutto chiuso, -1 quando l'ultima è già venuta. */
  private vuoto = 0;
  /** Quale finestra ha sotto il puntatore, e da quanto non è l'ultima. */
  private puntata = -1;
  private distratto = 0;
  /** Quanto la scheda le sta indicando, 0-1, e da quanto chiede di chiuderle. */
  private readonly cenno = uniform(0);
  private chiede = 0;

  constructor(aria: Aria, mappa: THREE.Texture, tieni: Tieni, private readonly emit: (event: ArtifactEvent) => void) {
    const geometria = tieni(new THREE.PlaneGeometry(LARGA, ALTA));
    geometria.setAttribute('aFase', new THREE.InstancedBufferAttribute(Float32Array.from(FINESTRE, (_, i) => i * 1.7), 1));
    const materiale = tieni(new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide }));
    materiale.fog = false;
    this.mesh = new THREE.InstancedMesh(geometria, materiale, FINESTRE.length);
    this.mesh.frustumCulled = false;
    this.disponi();

    const fase = attribute<'float'>('aFase', 'float');
    const apre = varying(uniformArray(this.aperte, 'float').element(instanceIndex)) as unknown as FloatNode;
    // Arrotondato: interpolato, un 3 diventa 2,9999 e metà dei pixel pesca dalla riga di sopra.
    const quale = floor((varying(uniformArray(this.scene, 'float').element(instanceIndex)) as unknown as FloatNode).add(0.5)) as unknown as FloatNode;
    const f = varying(fase) as unknown as FloatNode;
    // Si apre come un vecchio schermo: prima una riga, poi il quadro.
    const alta = smoothstep(0.4, 1, apre).mul(0.975).add(0.025);
    const larga = smoothstep(0, 0.45, apre);
    materiale.positionNode = positionLocal.mul(vec3(larga, alta, 1)).add(vec3(0, sin(aria.time.mul(0.43).add(fase)).mul(0.07), 0)) as unknown as Vec3Node;
    const at = uv();
    const cella = vec2(quale.mod(COLONNE).add(at.x).div(COLONNE), floor(quale.div(COLONNE)).add(at.y.oneMinus()).div(RIGHE)) as unknown as Vec2Node;
    const tinta = texture(mappa, cella) as unknown as Vec4Node;
    const p = vec2(at.x.mul(88), at.y.oneMinus().mul(64));
    const vetro = step(4, p.x).mul(step(p.x, 84)).mul(step(10, p.y)).mul(step(p.y, 60));
    // Lo schermo ha una luce sua, che va e viene piano; una riga più chiara lo percorre dall'alto in basso.
    const respiro = sin(aria.time.mul(1.7).add(f.mul(3))).mul(sin(aria.time.mul(0.61).add(f))).mul(0.1).add(0.95);
    const riga = smoothstep(0.05, 0, fract(at.y.add(aria.time.mul(0.07)).add(f.mul(0.31))).sub(0.5).abs()).mul(0.16);
    const lampo = smoothstep(1, 0.5, apre).mul(0.6);
    const luce = mix(0.55, 2.1, vetro).mul(respiro).add(vetro.mul(riga)).add(lampo).mul(this.cenno.mul(0.7).add(1));
    materiale.colorNode = vec4(max(tinta.rgb, colore('#1A1E2B').mul(vetro).mul(0.35)).mul(luce).add(colore('#C4CADB').mul(lampo).mul(vetro).mul(0.5)), step(0.004, apre));
    materiale.outputNode = aria.nebbia;
  }

  /** Si erano aperte tutte e adesso non ce n'è più nessuna. */
  get isVuoto(): boolean {
    return this.isQui && this.eta > COMPLETO && !this.voluta.includes(1);
  }

  rimetti(): void {
    this.aperte.fill(0);
    this.voluta.fill(0);
    this.visite = this.eta = this.distratto = 0;
    this.isQui = false;
  }

  /** Quale finestra c'è lungo un raggio (in blocchi) e a che distanza, o -1. */
  colpita(raggio: THREE.Ray): { quale: number; distanza: number } {
    risposta.quale = -1;
    risposta.distanza = Infinity;
    for (let i = 0; i < FINESTRE.length; i++) {
      if (this.voluta[i] === 0 || this.aperte[i]! < 0.6) continue;
      this.raggio.copy(raggio).applyMatrix4(this.inverse[i]!);
      if (!this.raggio.intersectPlane(this.piano, this.punto) || Math.abs(this.punto.x) > LARGA / 2 || Math.abs(this.punto.y) > ALTA / 2) continue;
      const distanza = this.punto.applyMatrix4(matrice.copy(this.inverse[i]!).invert()).distanceTo(raggio.origin);
      if (distanza >= risposta.distanza) continue;
      risposta.quale = i;
      risposta.distanza = distanza;
    }
    this.puntata = risposta.quale;
    return risposta;
  }

  chiudi(quale: number): void {
    this.voluta[quale] = 0;
    this.emit({ type: 'sfx', id: 'ui_click', gain: 0.6, rate: 0.62 });
  }

  update(dt: number, letto: number, cue: string | null, isCalma: boolean): void {
    this.chiede = cue === 'chiudi' ? this.chiede + dt : 0;
    if (letto > 0.35 && !this.isQui) {
      this.isQui = true;
      this.eta = this.vuoto = this.distratto = 0;
      FINESTRE.forEach(({ mostra }, i) => (this.scene[i] = mostra[Math.min(this.visite, mostra.length - 1)]!));
      this.visite++;
    } else if (letto < 0.05 && this.isQui) {
      this.isQui = false;
      this.voluta.fill(0);
      this.aperte.fill(0);
      // Col dito la parola resta indicata: a chi torna le finestre non devono chiudersi da sole.
      this.chiede = -Infinity;
    }
    this.mesh.visible = this.isQui;
    if (!this.isQui) return;
    const prima = this.eta;
    this.eta += dt;
    // Si aprono una alla volta, come quando un programma non risponde più.
    for (let i = 0; i < FINESTRE.length; i++) {
      const quando = 0.25 + i * 0.55;
      if (prima < quando && this.eta >= quando) {
        this.voluta[i] = 1;
        this.emit({ type: 'sfx', id: 'dial_click', gain: 0.35, rate: 0.7 + i * 0.05 });
      }
      const meta = this.voluta[i]!;
      const passo = isCalma ? 1 : dt / (meta > 0 ? APRE : CHIUDE);
      this.aperte[i] = meta > this.aperte[i]! ? Math.min(meta, this.aperte[i]! + passo) : Math.max(meta, this.aperte[i]! - passo);
    }
    if (this.vuoto >= 0) {
      this.distratto = this.puntata === ULTIMA ? 0 : this.distratto + dt;
      this.scene[ULTIMA] = this.distratto > SI_APRONO ? SPALANCATI : SOCCHIUSI;
    }
    this.cenno.value += ((cue === 'finestre' ? 1 : 0) - this.cenno.value) * (isCalma ? 1 : 1 - Math.exp(-dt * 8));
    if (this.chiede > IN_FILA && this.eta > COMPLETO) {
      const prossima = this.voluta.indexOf(1);
      if (prossima >= 0) this.chiudi(prossima);
      this.chiede = 0;
      // La combinazione chiude tutto per davvero: dopo non se ne apre nessun'altra.
      this.vuoto = -1;
    }
    if (this.vuoto < 0 || !this.isVuoto) return;
    this.vuoto += dt;
    if (this.vuoto < SILENZIO) return;
    this.vuoto = -1;
    this.scene[ULTIMA] = SPALANCATI;
    this.voluta[ULTIMA] = 1;
    this.emit({ type: 'sfx', id: 'dial_click', gain: 0.4, rate: 0.5 });
  }

  private disponi(): void {
    const { da, verso } = POSTI.teatro;
    const occhio = new THREE.Vector3(...da);
    const avanti = new THREE.Vector3(...verso).sub(occhio).setY(0).normalize();
    const destra = new THREE.Vector3(-avanti.z, 0, avanti.x);
    const dove = new THREE.Vector3();
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    const quaternione = new THREE.Quaternion();
    FINESTRE.forEach(({ avanti: a, lato, alto, scala, giro, storta }, i) => {
      dove.copy(occhio).addScaledVector(avanti, a).addScaledVector(destra, lato);
      dove.y += alto;
      euler.set(0, Math.atan2(occhio.x - dove.x, occhio.z - dove.z) + giro, storta);
      const m = new THREE.Matrix4().compose(dove, quaternione.setFromEuler(euler), new THREE.Vector3(scala, scala, scala));
      this.mesh.setMatrixAt(i, m);
      this.inverse.push(m.clone().invert());
    });
  }

  dispose(): void {
    this.mesh.dispose();
  }
}

const matrice = new THREE.Matrix4();
const risposta = { quale: -1, distanza: 0 };
