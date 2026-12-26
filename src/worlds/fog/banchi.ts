import * as THREE from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  exp,
  float,
  instanceIndex,
  length,
  mix,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, colore, type Tieni } from './aria';
import { generatore } from './mappa';
import type { Tracce } from './tracce';

/** Quote delle coltri, in blocchi: basse, una sopra l'altra, ognuna col suo passo. */
const COLTRI = [0.16, 0.42, 0.78, 1.25, 1.85] as const;

/**
 * La nebbia che si muove. Le coltri sono piani orizzontali sull'acqua: di taglio si sommano e sembrano spesse, e dove passa
 * il lume si bucano e si richiudono piano. I banchi sono masse più alte che scivolano tra le colonne.
 */
export function creaBanchi(aria: Aria, tracce: Tracce, tieni: Tieni, isCalma: boolean): { gruppo: THREE.Group; quanta: { value: number } } {
  const { time, mappaNubi, cremisi } = aria;
  const gruppo = new THREE.Group();
  const quanta = uniform(0.5);
  const chiaro = mix(colore('#8A879C'), colore('#8E3A48'), cremisi);

  // ---------------------------------------------------------------- coltri
  const piano = tieni(new THREE.PlaneGeometry(96, 116));
  piano.rotateX(-Math.PI / 2);
  piano.setAttribute('aQuota', new THREE.InstancedBufferAttribute(new Float32Array(COLTRI), 1));
  const coltre = tieni(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  coltre.fog = false;
  const quota = attribute<'float'>('aQuota', 'float');
  coltre.positionNode = positionLocal.add(vec3(0, quota, 0)) as unknown as Vec3Node;
  const strato = varying(float(instanceIndex)) as unknown as FloatNode;
  const p = varying(positionLocal.xz) as unknown as Vec2Node;
  const passo = strato.mul(0.0017).add(0.004);
  const larga = texture(mappaNubi, p.mul(0.021).add(vec2(time.mul(passo), strato.mul(0.37)))).r;
  const strappo = texture(mappaNubi, p.mul(0.052).add(vec2(time.mul(passo).mul(-1.8), strato.mul(0.61))).add(larga.mul(0.12))).g;
  const aperta = tracce.leggi(p).g;
  const daCamera = length(positionWorld.sub(cameraPosition));
  // La luce del Faro spinge via la nebbia: dentro niente, sul bordo si ammassa.
  const daFaro = length(positionWorld.xz.sub(aria.faro.xz)).div(aria.fronte.max(0.01));
  const spinta = mix(1, smoothstep(0.62, 0.98, daFaro).add(smoothstep(0.75, 1, daFaro).mul(smoothstep(1.35, 1, daFaro)).mul(1.3)), smoothstep(0, 0.4, aria.fronte));
  const grana = smoothstep(0.34, 0.86, larga.mul(0.62).add(strappo.mul(0.5)));
  const orlo = smoothstep(46, 30, p.x.abs()).mul(smoothstep(57, 40, p.y.abs()));
  const alta = varying(quota) as unknown as FloatNode;
  coltre.colorNode = vec4(
    chiaro.mul(0.62),
    grana
      .mul(exp(alta.mul(-0.75)))
      .mul(orlo)
      .mul(smoothstep(0.25, 1.5, daCamera))
      .mul(aperta.oneMinus())
      .mul(spinta)
      .mul(quanta)
      .mul(0.34),
  );
  coltre.outputNode = aria.nebbia;
  const coltri = tieni(new THREE.InstancedMesh(piano, coltre, COLTRI.length));
  const identita = new THREE.Matrix4();
  for (let i = 0; i < COLTRI.length; i++) coltri.setMatrixAt(i, identita);
  coltri.frustumCulled = false;
  coltri.renderOrder = 3;
  gruppo.add(coltri);

  // ---------------------------------------------------------------- banchi
  const caso = generatore(0x2b7);
  const N = isCalma ? 14 : 26;
  const posti = Array.from({ length: N }, () => {
    const lato = caso() < 0.5 ? -1 : 1;
    return new THREE.Vector4(lato * (4 + caso() * 16), 0.6 + caso() * 2.2, 40 - caso() * 84, 5 + caso() * 7);
  });
  const banco = tieni(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }));
  banco.fog = false;
  const posto = uniformArray(posti, 'vec4').element(instanceIndex) as unknown as Vec4Node;
  const fase = float(instanceIndex).mul(2.4);
  const dondola = sin(time.mul(0.05).add(fase)).mul(3.4);
  const avanza = sin(time.mul(0.037).add(fase.mul(1.7))).mul(2.6);
  banco.positionNode = vec3(posto.x.add(dondola), posto.y, posto.z.add(avanza)) as unknown as Vec3Node;
  banco.scaleNode = vec2(posto.w, posto.w.mul(0.42)) as unknown as Vec2Node;
  const q = uv().sub(0.5).mul(2);
  const sfuma = smoothstep(1, 0.15, length(q));
  const f = varying(fase) as unknown as FloatNode;
  const vapore = texture(mappaNubi, uv().mul(vec2(0.42, 0.2)).add(vec2(f.mul(0.13).add(time.mul(0.007)), f.mul(0.29)))).r;
  const filo = texture(mappaNubi, uv().mul(vec2(0.7, 0.34)).add(vec2(f.mul(0.31).sub(time.mul(0.011)), f.mul(0.17)))).g;
  const denso = smoothstep(0.42, 1, vapore.mul(0.7).add(filo.mul(0.55)));
  banco.colorNode = vec4(chiaro.mul(0.5), sfuma.mul(denso).mul(smoothstep(1.2, 4.2, daCamera)).mul(spinta).mul(quanta).mul(0.62));
  banco.outputNode = aria.nebbia;
  const banchi = new THREE.Sprite(banco);
  banchi.count = N;
  banchi.frustumCulled = false;
  banchi.renderOrder = 3;
  gruppo.add(banchi);

  return { gruppo, quanta };
}
