import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';

/**
 * Pezzi di metallo che si fondono in una sola geometria. Colore, lega, luce e movimento viaggiano nei vertici:
 * così un portale di mille pezzi costa una chiamata di disegno.
 */

export const TAU = Math.PI * 2;

/** Le leghe del portale del gioco (`VaultLock.ts`), dal nero del fondo all'ottone lucido. */
export const ALLOY = {
  dusk: '#1D2127',
  ink: '#090B10',
  iron: '#50565A',
  slate: '#3A4048',
  navy: '#2C4059',
  brass: '#AF8F52',
  pale: '#DCC292',
  nickel: '#C3C6C7',
} as const;

/** Codici di `lamp`: ciò che è acceso di suo. Da 1 a 6 i fari del portale, da 7 a 12 le punte dei chiavistelli, 13 i fili della sala. */
export const LIT = { lamp: 1, tip: 7, thread: 13 } as const;

export interface Dress {
  hex: string;
  /** Quanta luce prende. */
  light: number;
  /** 1 = pezzo tornito: la luce ci gira sopra a ventaglio. */
  turned?: number;
  engraved?: number;
  /** Vedi `LIT`. */
  lamp?: number;
  /** Il chiavistello di cui fa parte, da 1 a 6, e il verso in cui rientra. */
  bolt?: number;
  travel?: readonly [number, number];
}

const colour = new THREE.Color();

/** Scrive nei vertici ciò che il materiale deve sapere del pezzo. Il pezzo di partenza non serve più. */
export function dressed(geometry: THREE.BufferGeometry, { hex, light, turned = 0, engraved = 0, lamp = 0, bolt = 0, travel = [0, 0] }: Dress): THREE.BufferGeometry {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  if (plain !== geometry) geometry.dispose();
  const count = plain.getAttribute('position').count;
  colour.set(hex);
  const fill = (name: string, values: readonly number[]): void => {
    const data = new Float32Array(count * values.length);
    for (let i = 0; i < count; i++) data.set(values, i * values.length);
    plain.setAttribute(name, new THREE.BufferAttribute(data, values.length));
  };
  plain.deleteAttribute('uv');
  fill('alloy', [colour.r, colour.g, colour.b]);
  fill('finish', [light, turned, engraved, lamp]);
  fill('travel', [...travel, bolt]);
  return plain;
}

export function pack(pieces: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries([...pieces], false);
  for (const piece of pieces) piece.dispose();
  return merged;
}

type Loop = readonly [inset: number, z: number];

/** Rettangoli uno dopo l'altro, ognuno rientrato di `inset` e alla sua quota, uniti da quattro facce. Con `isFilled` l'ultimo è chiuso. */
function loft(w: number, h: number, profile: readonly Loop[], isFilled: boolean): THREE.BufferGeometry {
  const loops = profile.map(([inset, z]) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => new THREE.Vector3(x! * (w / 2 - inset), y! * (h / 2 - inset), z)));
  const position: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, e: THREE.Vector3): void => {
    for (const p of [a, b, c, a, c, e]) position.push(p.x, p.y, p.z);
  };
  for (let k = 1; k < loops.length; k++) {
    for (let i = 0; i < 4; i++) quad(loops[k - 1]![i]!, loops[k - 1]![(i + 1) % 4]!, loops[k]![(i + 1) % 4]!, loops[k]![i]!);
  }
  const [a, b, c, e] = loops.at(-1)!;
  if (isFilled) quad(a!, b!, c!, e!);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Lastra con lo spigolo smussato sul davanti (+Z): lo smusso prende la luce e dà il filo chiaro ai bordi. */
export const plate = (w: number, h: number, d: number, bevel = Math.min(w, h, d) * 0.2): THREE.BufferGeometry =>
  loft(w, h, [[0, -d / 2], [0, d / 2 - bevel], [bevel, d / 2]], true);

/** La stessa lastra senza fianchi, da z = 0 in avanti: per ciò che sta appoggiato e non si vede mai di lato. */
export const tile = (w: number, h: number, bevel: number): THREE.BufferGeometry => loft(w, h, [[0, 0], [bevel, bevel]], true);

/** Cornice in un pezzo solo, larga `t`, da z = 0 in avanti. */
export const surround = (w: number, h: number, t: number, d: number, bevel: number): THREE.BufferGeometry =>
  loft(w, h, [[0, 0], [0, d - bevel], [bevel, d], [t, d], [t, 0]], false);

/** Sposta un pezzo già messo di faccia sul raggio `a`, a distanza `r` dal centro e con lo scarto `offset` di lato. */
export function radial(geometry: THREE.BufferGeometry, a: number, r: number, offset: number, z: number): THREE.BufferGeometry {
  return geometry.rotateZ(a).translate(r * Math.cos(a) - offset * Math.sin(a), r * Math.sin(a) + offset * Math.cos(a), z);
}

/** Corsa di un pezzo che rientra lungo il suo raggio. */
export const inward = (a: number, stroke: number): readonly [number, number] => [stroke * Math.cos(a), stroke * Math.sin(a)];

/** Vite a testa esagonale con la sua rondella, di faccia. */
export function stud(x: number, y: number, z: number, radius: number, dress: Pick<Dress, 'bolt' | 'travel'> = {}): THREE.BufferGeometry[] {
  const at = (geometry: THREE.BufferGeometry, lift: number, look: Dress): THREE.BufferGeometry =>
    dressed(geometry.rotateX(Math.PI / 2).translate(x, y, z + lift), { ...look, ...dress });
  return [
    at(new THREE.CylinderGeometry(radius, radius * 1.2, radius * 0.5, 14), radius * 0.2, { hex: ALLOY.nickel, light: 0.85 }),
    at(new THREE.CylinderGeometry(radius * 0.52, radius * 0.6, radius * 0.24, 6), radius * 0.5, { hex: ALLOY.ink, light: 0.34 }),
  ];
}

/** Un profilo a spigoli vivi: con i punti doppi il tornio non ammorbidisce la luce fra un tratto e l'altro. */
export const crisp = (profile: readonly (readonly [r: number, z: number])[]): (readonly [r: number, z: number])[] =>
  profile.flatMap((point, i) => (i === 0 || i === profile.length - 1 ? [point] : [point, point]));

/** Sezione girata al tornio attorno a Z. `from` e `sweep` in giri, da destra verso l'alto. */
export function turned(profile: readonly (readonly [r: number, z: number])[], segments: number, from = 0, sweep = 1): THREE.BufferGeometry {
  // Il tornio di three lavora sull'asse Y e parte dal basso: si gira di faccia e si riporta l'inizio a destra.
  const lathe = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), Math.max(2, Math.round(segments * sweep)), (from + 0.25) * TAU, sweep * TAU);
  return lathe.rotateX(Math.PI / 2);
}
