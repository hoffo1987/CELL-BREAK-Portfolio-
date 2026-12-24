import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three/webgpu';
import type { SlotName } from '../../engine/palette';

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
export const PASSI = 8;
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

function punti(material: THREE.MeshStandardMaterial): Uint8ClampedArray | null {
  const immagine = material.map?.image as CanvasImageSource | undefined;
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

/**
 * Per la base: divide un pezzo nei solidi di cui è fatto e dà a ognuno lo slot del colore più vicino al suo.
 * `minimo` lascia fuori i solidi troppo piccoli: a china diventerebbero macchie.
 */
export function perColore(pezzo: Pezzo, tavola: readonly (readonly [hex: string, slot: SlotName])[], minimo = 0): [SlotName, THREE.BufferGeometry][] {
  const { geometry, material } = pezzo;
  const p = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const indice = geometry.index!;
  const dati = punti(material);
  const colori = tavola.map(([hex, slot]) => {
    const n = Number.parseInt(hex.slice(1), 16);
    return { slot, r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  });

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

  const solidi = new Map<number, { facce: number[]; r: number; g: number; b: number }>();
  for (let i = 0; i < indice.count; i += 3) {
    const a = capo(indice.getX(i));
    let solido = solidi.get(a);
    if (!solido) solidi.set(a, (solido = { facce: [], r: 0, g: 0, b: 0 }));
    const v = indice.getX(i);
    solido.facce.push(v, indice.getX(i + 1), indice.getX(i + 2));
    if (!dati || !uv) continue;
    const o = (Math.min(LATO - 1, Math.floor(uv.getY(v) * LATO)) * LATO + Math.min(LATO - 1, Math.floor(uv.getX(v) * LATO))) * 4;
    solido.r += dati[o]!;
    solido.g += dati[o + 1]!;
    solido.b += dati[o + 2]!;
  }

  return [...solidi.values()].flatMap(({ facce, r, g, b }): [SlotName, THREE.BufferGeometry][] => {
    const n = facce.length / 3;
    if (n < minimo) return [];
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
