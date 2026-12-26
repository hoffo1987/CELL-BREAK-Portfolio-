import * as THREE from 'three/webgpu';
import { attribute, float, floor, hash, instanceIndex, mix, positionLocal, smoothstep, step, uniform, uniformArray, uv, varying, vec3, vec4 } from 'three/tsl';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { type Aria, colore, type Tieni } from './aria';
import { generatore, SUOI_PIEDI } from './mappa';
import { ALZATA, ombraATexel, tassello } from './pietra';
import type { Tracce } from './tracce';

const QUANTE = 28;
const PASSO = 1.1;
/** Le più lontane ci sono già quando ci si volta; le altre arrivano. */
const GIA_QUI = 14;
const RITMO = 0.34;
/** Gli ultimi passi rallentano. */
const ESITA = 3;
/** Un'orma vecchia, in secondi: non ha più brace. Una non ancora posata nasce in un futuro che non arriva. */
const FREDDA = 60;
const MAI = 1e6;

/** Dove passa: dal mezzo del viale piega piano verso il posto accanto a chi guarda. In blocchi. */
const dovePassa = (z: number): number => THREE.MathUtils.lerp(SUOI_PIEDI[0], 0.3, THREE.MathUtils.smoothstep(z, 19, 34)) + Math.sin(z * 0.5) * 0.12;

/** Orme di cenere che vengono dal fondo del viale fino accanto a chi legge. Hanno le dita troppo lunghe; chi le lascia non si vede. */
export class Impronte {
  readonly mesh: THREE.InstancedMesh;
  private readonly tempo = uniform(0);
  /** Quando è stata posata ognuna. */
  private readonly nate: number[] = new Array<number>(QUANTE).fill(MAI);
  /** Quanto la scheda le sta indicando, 0-1. */
  private readonly cenno = uniform(0);
  private posate = 0;
  private attesa = 0;
  private visite = 0;
  private isQui = false;

  constructor(aria: Aria, atlante: THREE.Texture, private readonly tracce: Tracce, tieni: Tieni, private readonly emit: (event: ArtifactEvent) => void) {
    const geometria = tieni(new THREE.PlaneGeometry(1, 1));
    geometria.rotateX(-Math.PI / 2);
    const caso = generatore(0x77);
    const piede = new Float32Array(QUANTE);
    const materiale = tieni(new THREE.MeshLambertNodeMaterial());
    this.mesh = tieni(new THREE.InstancedMesh(geometria, materiale, QUANTE));
    // L'onda di una runa alza le lastre: la cenere ci sta sopra.
    const onda = tracce.solleva(floor(positionLocal.xz.add(0.5)) as unknown as Vec2Node);
    materiale.positionNode = positionLocal.add(vec3(0, onda.mul(ALZATA), 0)) as unknown as Vec3Node;
    const posa = new THREE.Object3D();
    for (let i = 0; i < QUANTE; i++) {
      const lato = i % 2 === 0 ? -1 : 1;
      piede[i] = lato;
      const z = this.quotaDi(i);
      posa.position.set(dovePassa(z) + lato * 0.3 + (caso() - 0.5) * 0.08, 0.012 + i * 0.0002, z + (caso() - 0.5) * 0.1);
      posa.rotation.y = Math.atan2(dovePassa(z + PASSO) - dovePassa(z), PASSO) + lato * -0.12 + (caso() - 0.5) * 0.14;
      posa.updateMatrix();
      this.mesh.setMatrixAt(i, posa.matrix);
    }
    geometria.setAttribute('aPiede', new THREE.InstancedBufferAttribute(piede, 1));
    // La punta va verso chi guarda: nel tassello sta in alto, cioè a -z, dove sta lui.
    const at = uv();
    const quale = varying(step(0, attribute<'float'>('aPiede', 'float'))) as unknown as FloatNode;
    const tinta = mix(tassello(atlante, 4, 11, at as unknown as Vec2Node), tassello(atlante, 5, 11, at as unknown as Vec2Node), quale);
    const nata = uniformArray(this.nate, 'float').element(instanceIndex) as unknown as FloatNode;
    const eta = varying(this.tempo.sub(nata)) as unknown as FloatNode;
    materiale.maskNode = tinta.a.greaterThan(0.5).and(eta.greaterThan(0)) as unknown as typeof materiale.maskNode;
    // Appena posata è ancora brace: si raffredda un texel alla volta, dal rosso alla cenere.
    const texel = floor(at.mul(16));
    const grana = hash(texel.x.add(texel.y.mul(16)).add(varying(float(instanceIndex)).mul(257))) as unknown as FloatNode;
    const brace = smoothstep(grana.mul(2).add(0.8), 0, eta).max(this.cenno.mul(grana.mul(0.6).add(0.2)));
    materiale.colorNode = vec4(tinta.rgb.mul(0.62).mul(brace.mul(0.7).oneMinus()), 1);
    materiale.emissiveNode = mix(colore('#8C1417'), colore('#FF9250'), brace).mul(brace).mul(1.5).add(tinta.rgb.mul(0.035)) as unknown as Vec3Node;
    materiale.outputNode = aria.nebbia;
    materiale.receivedShadowPositionNode = ombraATexel(aria);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  /** A che altezza del viale è l'ultima orma, in blocchi. */
  get quota(): number {
    return this.quotaDi(this.posate - 1);
  }

  get sonoArrivate(): boolean {
    return this.posate === QUANTE;
  }

  /** Ci si è già passati: ripassandoci tutto è già successo. */
  get isRitorno(): boolean {
    return this.visite > 1;
  }

  rimetti(): void {
    this.nate.fill(MAI);
    this.posate = this.visite = this.attesa = this.tempo.value = 0;
    this.isQui = false;
  }

  /** `sonoNominate`: la scheda le sta indicando, e la brace ci si riaccende dentro. */
  update(dt: number, letto: number, sonoNominate: boolean, isCalma: boolean): void {
    this.tempo.value += dt;
    this.mesh.visible = letto > 0.01;
    if (letto > 0.6 && !this.isQui) {
      this.isQui = true;
      this.visite++;
      this.attesa = 0.3;
      this.raffredda(isCalma || this.isRitorno ? QUANTE : GIA_QUI);
    } else if (letto < 0.05) this.isQui = false;
    this.cenno.value += ((sonoNominate ? 1 : 0) - this.cenno.value) * (isCalma ? 1 : 1 - Math.exp(-dt * 6));
    if (!this.isQui || this.sonoArrivate) return;
    this.attesa -= dt;
    if (this.attesa > 0) return;
    this.nate[this.posate++] = this.tempo.value;
    const mancano = QUANTE - this.posate;
    this.attesa = RITMO * (1 + 0.6 * Math.max(0, ESITA - mancano));
    // Più è vicino e più si sente: passi pesanti sulla pietra, senza nessuno sopra. All'ultimo le lastre sobbalzano.
    const vicino = this.posate / QUANTE;
    this.emit({ type: 'sfx', id: 'wood_block', gain: 0.08 + 0.42 * vicino ** 2.4, rate: 0.46 + (this.posate % 2) * 0.04 });
    if (mancano === 0) this.tracce.tocca(Math.round(SUOI_PIEDI[0]), Math.round(SUOI_PIEDI[2]), false);
  }

  private raffredda(quante: number): void {
    for (; this.posate < quante; this.posate++) this.nate[this.posate] = this.tempo.value - FREDDA;
  }

  private quotaDi(quale: number): number {
    return SUOI_PIEDI[2] + (QUANTE - 1 - quale) * PASSO;
  }
}
