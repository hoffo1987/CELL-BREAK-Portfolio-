import * as THREE from 'three/webgpu';
import { normalMap, texture, userData, uv, vec2, vec3 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { Pezzi, Pezzo } from './pezzi';

/** Ogni mesh che usa queste materie porta il suo `userData.hover`: 1 sotto il dito. */
const sotto = userData('hover', 'float') as unknown as FloatNode;

type Extra = (m: THREE.MeshStandardNodeMaterial, emette: Vec3Node) => Vec3Node;

interface Gemello {
  mesh: THREE.Mesh;
  segue: THREE.Object3D;
  fonte: THREE.Object3D | null;
  inGiro: boolean;
}

interface Gemellaggio {
  /** Il nodo dell'oggetto da seguire: un nome della notte, o il gruppo stesso. */
  segue: string | THREE.Object3D;
  /** Da quale nodo leggere se è sotto il dito, quando non è quello che si segue. */
  dito?: string;
  ombra?: boolean;
  /** Sta sul piatto che si fa girare a mano. */
  inGiro?: boolean;
}

/**
 * Il banco di lavoro: l'oggetto a china si veste della sua materia vera.
 * Ogni pezzo del mondo è gemello di un gruppo dell'oggetto e ne copia la posa a ogni fotogramma.
 */
export function creaOfficina(pezzi: Pezzi, nodi: ReadonlyMap<string, THREE.Object3D>, environment: THREE.Group) {
  const daLiberare: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(cosa: T): T => {
    daLiberare.push(cosa);
    return cosa;
  };
  const prendi = (nome: string): Pezzo => {
    const pezzo = pezzi.get(nome);
    if (!pezzo) throw new Error(`motivo: manca il pezzo ${nome}`);
    return pezzo;
  };
  const nodo = (nome: string): THREE.Object3D => {
    const trovato = nodi.get(nome);
    if (!trovato) throw new Error(`motivo: manca il nodo ${nome}`);
    return trovato;
  };

  const materie = new Map<string, THREE.MeshStandardNodeMaterial>();
  const materia = (da: THREE.MeshStandardMaterial, nome: string, extra?: Extra): THREE.MeshStandardNodeMaterial => {
    const nota = materie.get(nome);
    if (nota) return nota;
    const m = keep(new THREE.MeshStandardNodeMaterial());
    m.map = da.map;
    m.roughnessMap = da.roughnessMap;
    m.metalnessMap = da.metalnessMap;
    m.roughness = da.roughness;
    m.metalness = da.metalnessMap ? da.metalness : 0;
    m.side = da.side;
    if (da.normalMap) m.normalNode = normalMap(texture(da.normalMap, uv()), vec2(1.1));
    const emette = (da.emissiveMap ? texture(da.emissiveMap, uv()).rgb.mul(da.emissiveIntensity) : vec3(0)) as unknown as Vec3Node;
    const tutto = extra ? extra(m, emette) : emette;
    // Sotto il dito il pezzo prende un po' di luce di luna.
    m.emissiveNode = tutto.add(vec3(0.05, 0.05, 0.045).mul(sotto)) as unknown as Vec3Node;
    materie.set(nome, m);
    return m;
  };

  const gemelli: Gemello[] = [];
  const gemello = ({ segue, dito, ombra = true, inGiro = false }: Gemellaggio, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
    const seguito = typeof segue === 'string' ? nodo(segue) : segue;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = mesh.receiveShadow = ombra;
    mesh.frustumCulled = false;
    mesh.userData.hover = 0;
    let fonte: THREE.Object3D | null = null;
    (dito ? nodo(dito) : seguito).traverse((figlio) => {
      if (!fonte && figlio instanceof THREE.Mesh && 'hover' in figlio.userData) fonte = figlio;
    });
    environment.add(mesh);
    gemelli.push({ mesh, segue: seguito, fonte, inGiro });
    return mesh;
  };

  /** `giro`: la rotazione del piatto, in coordinate mondo. */
  const seguiTutti = (giro: THREE.Matrix4): void => {
    for (const { mesh, segue, fonte, inGiro } of gemelli) {
      if (inGiro) mesh.matrix.multiplyMatrices(giro, segue.matrixWorld);
      else mesh.matrix.copy(segue.matrixWorld);
      mesh.matrixWorldNeedsUpdate = true;
      if (fonte) mesh.userData.hover = fonte.userData.hover;
    }
  };

  const libera = (): void => {
    for (const cosa of daLiberare) cosa.dispose();
    // Le immagini restano in memoria: se il mondo si rifà, tornano sulla scheda video da sole.
    for (const { material: da } of pezzi.values()) {
      for (const mappa of [da.map, da.normalMap, da.roughnessMap, da.metalnessMap, da.emissiveMap, da.aoMap]) mappa?.dispose();
    }
  };

  return { environment, keep, prendi, nodo, materia, gemello, seguiTutti, libera };
}
export type Officina = ReturnType<typeof creaOfficina>;
