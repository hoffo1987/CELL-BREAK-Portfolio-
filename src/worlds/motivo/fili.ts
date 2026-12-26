import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, exp, float, Fn, fract, int, mix, normalize, sin, smoothstep, step, uniform, uniformArray, uv, varying, vec3, vec4,
} from 'three/tsl';
import type { Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Officina } from './officina';
import type { Tinte } from './tinte';

/** Quattro fili reggono la corona; la fune coi nodi tiene la luna. */
const FILI = 4;
const FUNE = FILI;
const SPESSO = { filo: 0.0085, fune: 0.052 } as const;
/** Dove si attaccano alla corona, in angoli. A riposo i due di sinistra salgono sulla guancia della luna: più avanti le passerebbero sugli occhi. */
const ATTACCHI = [Math.PI * 0.05, Math.PI * 0.95, -Math.PI * 0.78, -Math.PI * 0.22] as const;
const VERSI = ATTACCHI.map((angolo) => [Math.cos(angolo), Math.sin(angolo)] as const);
const RAGGIO_ATTACCO = 1.8;
/** I ganci, che non si vedono mai: ogni filo sale un po' in fuori, e gira con la corona. */
const GANCI = { raggio: 3, alti: 9.2 } as const;
const SEZIONI = 48;
/** Un nodo ogni tanto, in unità mondo: la luna scende di uno a ogni passo. */
const NODO = 0.86;

export function creaFili({ keep, environment }: Officina, tinte: Tinte, tempo: THREE.UniformNode<'float', number>) {
  const quanti = FILI + 1;
  const inizi = Array.from({ length: quanti }, () => new THREE.Vector4());
  const fini = Array.from({ length: quanti }, () => new THREE.Vector4());
  /** x = ampiezza, y = da quanti secondi è stato toccato, z = dove, 0-1. */
  const tocchi = Array.from({ length: quanti }, () => new THREE.Vector4(0, 9, 0.5, 0));

  const geometry = new THREE.InstancedBufferGeometry();
  const posizioni: number[] = [];
  const coordinate: number[] = [];
  const indici: number[] = [];
  for (let i = 0; i <= SEZIONI; i++) {
    for (const lato of [0, 1]) {
      posizioni.push(lato * 2 - 1, i / SEZIONI, 0);
      coordinate.push(lato, i / SEZIONI);
    }
    if (i < SEZIONI) indici.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(posizioni, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(coordinate, 2));
  geometry.setAttribute('quale', new THREE.InstancedBufferAttribute(Float32Array.from({ length: quanti }, (_, i) => i), 1));
  geometry.setIndex(indici);
  geometry.instanceCount = quanti;

  const materiale = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide }));
  materiale.fog = false;
  const quale = attribute<'float'>('quale', 'float');
  const n = int(quale.add(0.5));
  const da = uniformArray(inizi, 'vec4').element(n) as unknown as Vec4Node;
  const a = uniformArray(fini, 'vec4').element(n) as unknown as Vec4Node;
  const tocco = uniformArray(tocchi, 'vec4').element(n) as unknown as Vec4Node;
  // Vicino all'attacco servono più punti: è lì che la camera passa.
  const s = uv().y.mul(uv().y).toVar();
  const verso = a.xyz.sub(da.xyz).toVar();
  const lungo = verso.length();
  const centro = mix(da.xyz, a.xyz, s).toVar();
  const occhio = cameraPosition.sub(centro).toVar();
  const lontano = occhio.length();
  const lato = normalize(verso.cross(occhio)).toVar();
  const isFune = step(float(FUNE).sub(0.5), quale);
  const nodo = fract(s.mul(lungo).div(NODO).sub(0.32)).sub(0.5).mul(NODO).toVar();
  const gonfia = exp(nodo.mul(nodo).mul(-190)).mul(isFune);
  const largo = da.w.mul(gonfia.mul(0.95).add(1));
  // Mai più sottile di un pixel: oltre, sbiadisce invece di sgranarsi.
  const pixel = uniform(0.0007);
  const visto = largo.max(lontano.mul(pixel)).toVar();
  const molla = s.sub(tocco.z);
  const onda = sin(tempo.mul(47)).mul(exp(tocco.y.mul(-1.9))).mul(tocco.x).mul(smoothstep(0, 0.02, s)).mul(exp(molla.mul(molla).mul(-18)));
  const respira = sin(tempo.mul(0.7).add(quale.mul(2.1)).add(s.mul(5))).mul(s).mul(0.03);
  materiale.positionNode = centro.add(lato.mul(uv().x.sub(0.5).mul(visto).add(onda.mul(0.12)).add(respira))) as unknown as Vec3Node;

  const [ss, metri, copre, fune, nodoV] = [varying(s), varying(s.mul(lungo)), varying(largo.div(visto).min(1)), varying(isFune), varying(nodo)];
  const accesa = varying(tocco.x.mul(exp(tocco.y.mul(-2.4))));
  materiale.colorNode = Fn(() => {
    const x = uv().x.mul(2).sub(1).toVar();
    const tondo = float(1).sub(x.mul(x)).max(0).sqrt().toVar();
    // Tre capi ritorti: di traverso si vedono le spire.
    const spira = fract(metri.mul(fune.mul(-15).add(26)).add(x.mul(0.42))).sub(0.5).abs().mul(2).toVar();
    const giro = fract(nodoV.mul(17).add(x.mul(x).mul(0.4))).sub(0.5).abs().mul(2);
    const isNodo = smoothstep(0.085, 0.06, nodoV.abs()).mul(fune);
    const ombra = mix(spira, giro, isNodo).mul(0.55).add(0.45).mul(tondo.mul(0.75).add(0.25));
    const luna = x.mul(-0.5).add(0.62).max(0);
    const c = vec3(0.4, 0.285, 0.14).mul(ombra).mul(tinte.chiave.mul(luna).mul(0.62).add(tinte.sopra.mul(0.55))).toVar();
    // In basso prende la luce delle candele, e si accende quando la si pizzica.
    c.addAssign(vec3(0.5, 0.24, 0.07).mul(exp(metri.mul(-1.15))).mul(ombra).mul(fune.oneMinus()));
    c.addAssign(vec3(1, 0.62, 0.24).mul(accesa).mul(0.9));
    return vec4(c, smoothstep(1, 0.72, x.abs()).mul(copre).mul(smoothstep(1, 0.86, ss)));
  })() as unknown as Vec4Node;
  const mesh = new THREE.Mesh(keep(geometry), materiale);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  environment.add(mesh);

  const p = new THREE.Vector3();
  const gancio = new THREE.Vector3();
  const cima = new THREE.Vector3();
  const tratto = new THREE.Vector3();
  const vicino = new THREE.Vector3();

  /**
   * `giro`: la rotazione del piatto. I fili girano con lui, la fune segue la fronte della luna.
   * `sciolto`: quanto la notte è smontata. `scosta`: quanto i fili si tolgono dalla faccia di lei, per chi la guarda da vicino.
   */
  const aggiorna = (
    corona: THREE.Matrix4, giro: THREE.Matrix4, fronte: THREE.Vector3, sciolto: number, scosta: number, camera: THREE.PerspectiveCamera, dt: number,
  ): void => {
    pixel.value = Math.tan((camera.fov * Math.PI) / 360) * 0.0021;
    for (let i = 0; i < FILI; i++) {
      const x = VERSI[i]![0];
      const z = VERSI[i]![1];
      p.set(x * RAGGIO_ATTACCO, 0.07, z * RAGGIO_ATTACCO).applyMatrix4(corona).applyMatrix4(giro);
      inizi[i]!.set(p.x, p.y, p.z, SPESSO.filo * (1 - Math.max(sciolto, scosta)));
      p.set(x * GANCI.raggio, GANCI.alti, z * GANCI.raggio).applyMatrix4(corona).applyMatrix4(giro);
      fini[i]!.set(p.x, p.y, p.z, 0);
      tocchi[i]!.y += dt;
    }
    inizi[FUNE]!.set(fronte.x, fronte.y, fronte.z, SPESSO.fune * (1 - sciolto));
    fini[FUNE]!.set(fronte.x + 0.35, fronte.y + 13, fronte.z - 0.6, 0);
  };

  /** Il filo più vicino al dito, o -1. */
  const colpo = { quale: -1, lontano: Infinity, dove: 0 };
  const sotto = (ray: THREE.Ray): typeof colpo => {
    colpo.quale = -1;
    colpo.lontano = Infinity;
    for (let i = 0; i < FILI; i++) {
      const [da, a] = [inizi[i]!, fini[i]!];
      // Quello che non si vede non si tocca.
      if (da.w < SPESSO.filo / 2) continue;
      p.set(da.x, da.y, da.z);
      gancio.set(a.x, a.y, a.z);
      cima.lerpVectors(p, gancio, 0.7);
      const d = Math.sqrt(ray.distanceSqToSegment(p, cima, vicino, tratto));
      const lontano = vicino.distanceTo(ray.origin);
      if (d > 0.012 * lontano || lontano > colpo.lontano) continue;
      colpo.quale = i;
      colpo.lontano = lontano;
      colpo.dove = tratto.distanceTo(p) / p.distanceTo(gancio);
    }
    return colpo;
  };
  const pizzica = (quale: number, dove: number): void => {
    tocchi[quale]!.set(1, 0, dove, 0);
  };
  return { aggiorna, sotto, pizzica };
}
export type Fili = ReturnType<typeof creaFili>;
