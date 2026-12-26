import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three/webgpu';
import type { SlotName } from '../../engine/palette';
import { PASSI } from './notte';

/**
 * I modelli del gioco. Il caricatore comune butta via texture, perni e forme chiave: qui servono tutti e tre,
 * perché la base ridipinge le stesse forme a china e il mondo le mostra con la loro materia.
 */
export interface Pezzo {
  /** Nello spazio del suo perno. */
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  /** Dove sta il perno, nelle misure del gioco. */
  perno: THREE.Matrix4;
}
export type Pezzi = ReadonlyMap<string, Pezzo>;

const cache = new Map<string, Promise<Pezzi>>();

export function caricaPezzi(file: string): Promise<Pezzi> {
  const known = cache.get(file);
  if (known) return known;
  const loading = leggi(file);
  cache.set(file, loading);
  loading.catch(() => cache.delete(file));
  return loading;
}

export const indirizzo = (file: string): string => `${import.meta.env.BASE_URL}models/motivo/${file}`;

async function leggi(file: string): Promise<Pezzi> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const { scene }: GLTF = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(indirizzo(file));
  scene.updateMatrixWorld(true);
  const trovati = new Map<string, Pezzo>();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.parent) return;
    const da = object.geometry as THREE.BufferGeometry;
    const geometry = new THREE.BufferGeometry();
    for (const nome of ['position', 'normal', 'uv', 'color']) {
      const attributo = da.getAttribute(nome);
      if (attributo) geometry.setAttribute(nome, piano(attributo));
    }
    geometry.setIndex(da.index);
    geometry.applyMatrix4(object.matrix);
    const chiave = da.morphAttributes.position?.[0];
    if (chiave) {
      // Uno spostamento, non un punto: prende la scala del nodo ma non la sua posizione.
      const spostamenti = piano(chiave);
      spostamenti.applyMatrix4(object.matrix.clone().setPosition(0, 0, 0));
      geometry.morphAttributes.position = [spostamenti];
      geometry.morphTargetsRelative = true;
    }
    trovati.set(object.name.replace(/_maglia$/, ''), {
      geometry,
      material: object.material as THREE.MeshStandardMaterial,
      perno: object.parent.matrixWorld.clone(),
    });
  });
  return trovati;
}

/** Le misure compresse tornano numeri veri: così si possono piegare, fondere e contare. */
function piano(da: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const { count, itemSize } = da;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) for (let k = 0; k < itemSize; k++) out[i * itemSize + k] = da.getComponent(i, k);
  return new THREE.BufferAttribute(out, itemSize);
}

// ------------------------------------------------------------------ corona

/** La corona del carnevale ha venti passi. Qui ne bastano otto: stessi pezzi, giro più stretto. */
export { PASSI };
const PASSI_FILE = 20;
const RAGGIO_FILE = 3.9426;
export const RAGGIO = (RAGGIO_FILE * PASSI) / PASSI_FILE;
/** Dove comincia il conto: la prima candela sta in fondo. */
export const INIZIO = -Math.PI / 2;
export const angolo = (i: number): number => INIZIO + (i / PASSI) * Math.PI * 2;
/** Un raggio della corona del file, portato su questa. */
export const stretto = (r: number): number => r - RAGGIO_FILE + RAGGIO;

/** Incurva un settore modellato su +X: lo stesso arco di legno su un cerchio più piccolo. */
export function piega(da: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = da.clone();
  const p = geometry.getAttribute('position');
  const n = geometry.getAttribute('normal');
  const quanto = PASSI_FILE / PASSI - 1;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const a = Math.atan2(z, x);
    const r = stretto(Math.hypot(x, z));
    p.setXYZ(i, Math.cos(a + a * quanto) * r, p.getY(i), Math.sin(a + a * quanto) * r);
    const [c, s] = [Math.cos(a * quanto), Math.sin(a * quanto)];
    n.setXYZ(i, n.getX(i) * c - n.getZ(i) * s, n.getY(i), n.getX(i) * s + n.getZ(i) * c);
  }
  return geometry;
}

// ------------------------------------------------------------------ colori della base

const LATO = 128;
const letture = new WeakMap<object, Uint8ClampedArray>();

function punti(mappa: THREE.Texture | null): Uint8ClampedArray | null {
  const immagine = mappa?.image as CanvasImageSource | undefined;
  if (!immagine) return null;
  const nota = letture.get(immagine);
  if (nota) return nota;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = LATO;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(immagine, 0, 0, LATO, LATO);
  const dati = ctx.getImageData(0, 0, LATO, LATO).data;
  letture.set(immagine, dati);
  return dati;
}

/** Dove comincia, nelle letture, il colore di una coordinata uv. */
const texel = (u: number, v: number): number => (Math.min(LATO - 1, Math.floor(v * LATO)) * LATO + Math.min(LATO - 1, Math.floor(u * LATO))) * 4;

/** I solidi di cui è fatto un pezzo, ognuno con i vertici delle sue facce. Punti che coincidono stanno insieme. */
function solidiDi(geometry: THREE.BufferGeometry): number[][] {
  const p = geometry.getAttribute('position');
  const indice = geometry.index!;
  const padri = Array.from({ length: p.count }, (_, i) => i);
  const capo = (i: number): number => {
    let a = i;
    while (padri[a] !== a) a = padri[a] = padri[padri[a]!]!;
    return a;
  };
  const uguali = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const chiave = `${Math.round(p.getX(i) * 4000)},${Math.round(p.getY(i) * 4000)},${Math.round(p.getZ(i) * 4000)}`;
    const altro = uguali.get(chiave);
    if (altro === undefined) uguali.set(chiave, i);
    else padri[capo(i)] = capo(altro);
  }
  for (let i = 0; i < indice.count; i += 3) {
    const a = capo(indice.getX(i));
    padri[capo(indice.getX(i + 1))] = a;
    padri[capo(indice.getX(i + 2))] = a;
  }
  const solidi = new Map<number, number[]>();
  for (let i = 0; i < indice.count; i += 3) {
    const v = indice.getX(i);
    const a = capo(v);
    let facce = solidi.get(a);
    if (!facce) solidi.set(a, (facce = []));
    facce.push(v, indice.getX(i + 1), indice.getX(i + 2));
  }
  return [...solidi.values()];
}

/** Un solido con il suo ingombro, per riconoscerlo da dove sta: una lancetta, una sedia, un vetro. */
export interface Solido {
  facce: number[];
  scatola: THREE.Box3;
}

export function solidiConMisure(geometry: THREE.BufferGeometry): Solido[] {
  const p = geometry.getAttribute('position');
  const punto = new THREE.Vector3();
  return solidiDi(geometry).map((facce) => {
    const scatola = new THREE.Box3();
    for (const v of facce) scatola.expandByPoint(punto.fromBufferAttribute(p, v));
    return { facce, scatola };
  });
}

/** Quanta luce c'è dipinta in mezzo alle facce di un solido, 0-765: i vetri accesi si riconoscono così. */
export function luceDipinta({ geometry, material }: Pezzo, { facce }: Solido): number {
  const dati = punti(material.emissiveMap);
  const uv = geometry.getAttribute('uv');
  if (!dati || !uv) return 0;
  let somma = 0;
  for (let i = 0; i < facce.length; i += 3) {
    const [a, b, c] = [facce[i]!, facce[i + 1]!, facce[i + 2]!];
    const o = texel((uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3, (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3);
    somma += dati[o]! + dati[o + 1]! + dati[o + 2]!;
  }
  return somma / (facce.length / 3);
}

/** Gli stessi vertici, solo alcune facce: così un pezzo del modello può muoversi da solo senza copiare niente. */
export function soloFacce(da: THREE.BufferGeometry, solidi: readonly Solido[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [nome, attributo] of Object.entries(da.attributes)) geometry.setAttribute(nome, attributo);
  geometry.setIndex(solidi.flatMap(({ facce }) => facce));
  return geometry;
}

/**
 * Per la base: divide un pezzo nei solidi di cui è fatto e dà a ognuno lo slot del colore più vicino al suo.
 * `minimo` lascia fuori i solidi troppo piccoli: a china diventerebbero macchie.
 */
export function perColore(pezzo: Pezzo, tavola: readonly (readonly [hex: string, slot: SlotName])[], minimo = 0): [SlotName, THREE.BufferGeometry][] {
  const { geometry, material } = pezzo;
  const uv = geometry.getAttribute('uv');
  const dati = punti(material.map);
  const colori = tavola.map(([hex, slot]) => {
    const n = Number.parseInt(hex.slice(1), 16);
    return { slot, r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  });

  return solidiDi(geometry).flatMap((facce): [SlotName, THREE.BufferGeometry][] => {
    const n = facce.length / 3;
    if (n < minimo) return [];
    let [r, g, b] = [0, 0, 0];
    if (dati && uv) {
      for (let i = 0; i < facce.length; i += 3) {
        const o = texel(uv.getX(facce[i]!), uv.getY(facce[i]!));
        r += dati[o]!;
        g += dati[o + 1]!;
        b += dati[o + 2]!;
      }
    }
    let meglio = colori[0]!;
    let distanza = Infinity;
    for (const colore of colori) {
      const d = (r / n - colore.r) ** 2 + (g / n - colore.g) ** 2 + (b / n - colore.b) ** 2;
      if (d < distanza) [meglio, distanza] = [colore, d];
    }
    const solido = new THREE.BufferGeometry();
    const nuovi = new Map<number, number>();
    const ordine: number[] = [];
    const facceNuove = facce.map((v) => {
      let k = nuovi.get(v);
      if (k === undefined) {
        nuovi.set(v, (k = ordine.length));
        ordine.push(v);
      }
      return k;
    });
    for (const nome of ['position', 'normal'] as const) {
      const attributo = geometry.getAttribute(nome);
      const valori = new Float32Array(ordine.length * 3);
      ordine.forEach((v, i) => valori.set([attributo.getX(v), attributo.getY(v), attributo.getZ(v)], i * 3));
      solido.setAttribute(nome, new THREE.BufferAttribute(valori, 3));
    }
    solido.setIndex(facceNuove);
    return [[meglio.slot, solido]];
  });
}
