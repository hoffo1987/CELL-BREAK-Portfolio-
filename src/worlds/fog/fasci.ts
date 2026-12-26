import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  exp,
  floor,
  Fn,
  instanceIndex,
  modelWorldMatrix,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  texture,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, type Tieni } from './aria';
import { ALTARI, BLOCCO, FARO } from './mappa';

/** Colonne di luce che scendono dal cielo: quella della Luna sul cuore del Santuario, una per altare, quella del Faro. */
const FASCI = [
  { x: 0, z: -1, y: 1.2, alto: 46, largo: 7, colore: '#C8CCF0' },
  ...ALTARI.map(({ x, z }, i) => ({ x, z: z - 0.2, y: 1.2, alto: 34, largo: 4.6, colore: ['#F3E6C4', '#A884F0', '#7FE0EE'][i]! })),
  { x: FARO[0], z: FARO[2], y: 1.6, alto: 30, largo: 3.4, colore: '#7FDDEB' },
] as const;
export const FASCIO = { luna: 0, altari: 1, faro: 4 } as const;

/** Quinte verticali che si girano verso chi guarda restando dritte: un solo disegno per tutte. */
export class Fasci {
  readonly mesh: THREE.InstancedMesh;
  private readonly forze: number[] = FASCI.map(() => 0);
  private readonly tinte: THREE.Color[] = FASCI.map(({ colore }) => new THREE.Color(colore));

  constructor(aria: Aria, tieni: Tieni) {
    const geometria = tieni(new THREE.PlaneGeometry(1, 1, 1, 6));
    geometria.translate(0, 0.5, 0);
    const posti = new THREE.InstancedBufferAttribute(new Float32Array(FASCI.flatMap(({ x, y, z, largo }) => [x, y, z, largo])), 4);
    const misure = new THREE.InstancedBufferAttribute(new Float32Array(FASCI.map(({ alto }) => alto)), 1);
    geometria.setAttribute('aPosto', posti);
    geometria.setAttribute('aAlto', misure);
    const tinte = uniformArray(this.tinte, 'color');

    const materiale = tieni(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    materiale.fog = false;
    const nelMondo = Fn(() => {
      const posto = attribute<'vec4'>('aPosto', 'vec4');
      const base = modelWorldMatrix.mul(vec4(posto.xyz, 1)).xyz;
      const verso = cameraPosition.sub(base);
      const lato = normalize(vec3(verso.z, 0, verso.x.negate()));
      const alto = positionGeometry.y.mul(attribute<'float'>('aAlto', 'float')).mul(BLOCCO);
      return base.add(lato.mul(positionGeometry.x.mul(posto.w).mul(BLOCCO))).add(vec3(0, alto, 0));
    })() as unknown as Vec3Node;
    const punto = varying(nelMondo) as unknown as Vec3Node;
    materiale.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(nelMondo, 1)) as unknown as Vec4Node;

    const forza = varying(uniformArray(this.forze, 'float').element(instanceIndex)) as unknown as FloatNode;
    const tinta = varying(tinte.element(instanceIndex) as unknown as Vec3Node) as unknown as Vec3Node;
    const x = abs(uv().x.sub(0.5)).mul(2);
    const anima = exp(x.mul(-30)).mul(0.6).add(exp(x.mul(-5)).mul(0.24));
    // Dentro la colonna salgono grumi di pulviscolo, a texel interi.
    const grumi = texture(aria.mappaNubi, floor(vec2(uv().x.mul(3), punto.y.mul(0.6).sub(aria.time.mul(0.05))).mul(24)).div(24)).g;
    const bordo = smoothstep(1, 0.55, x).mul(smoothstep(1, 0.35, uv().y)).mul(smoothstep(0, 0.03, uv().y));
    const respiro = sin(aria.time.mul(0.7).add(punto.x)).mul(0.06).add(0.94);
    const luce = anima.mul(bordo).mul(grumi.mul(0.5).add(0.65)).mul(respiro).mul(forza).mul(exp(aria.spessore(punto).negate()));
    materiale.colorNode = vec4(tinta.mul(luce), 1);

    this.mesh = new THREE.InstancedMesh(geometria, materiale, FASCI.length);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /** Quanto è forte un fascio, 0-1. */
  forza(quale: number, quanto: number): void {
    this.forze[quale] = quanto;
  }

  tinta(quale: number, da: THREE.Color, a: THREE.Color, quanto: number): void {
    this.tinte[quale]!.lerpColors(da, a, quanto);
  }

  dispose(): void {
    this.mesh.dispose();
  }
}
