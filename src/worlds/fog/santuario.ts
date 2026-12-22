import * as THREE from 'three/webgpu';
import type { Pezzi } from './assets';

/**
 * Il Santuario sotto la Luna, montato con i blocchi del Reame secondo le regole della mod: colonne con capitello
 * rovesciato alla base, bracieri, arcate a sesto acuto con la chiave, obelischi storti, tronconi e schegge.
 * Le misure sono in blocchi, x di lato e z verso chi guarda; sette cerchi di rune, uno per anello.
 */
export const BLOCCO = 0.34;
/** Raggi dei sette cerchi, dal più largo (si accende con l'anello VII) al più stretto. */
export const CERCHI = [23, 19, 15.5, 12, 9, 6, 3.2] as const;

interface Posa {
  nome: string;
  x: number;
  y: number;
  z: number;
  /** Quarti di giro attorno alla verticale, anche frazionari per i pezzi caduti. */
  giro?: number;
  capovolto?: boolean;
  /** Inclinazione in radianti: x in avanti, z di lato. */
  storta?: readonly [number, number];
  scala?: number;
  /** Cerchio di rune a cui appartiene, 1-7; 0 = mai acceso, 8 = acceso dal primo rintocco. */
  cerchio?: number;
}

export function costruisciSantuario(pezzi: Pezzi): THREE.BufferGeometry {
  const pose: Posa[] = [];
  const bracieri: THREE.Vector3[] = [];
  const caso = generatore(0x7e11);
  const metti = (nome: string, x: number, y: number, z: number, altro: Omit<Posa, 'nome' | 'x' | 'y' | 'z'> = {}): void => {
    pose.push({ nome, x, y, z, ...altro });
  };
  const uno = <T>(lista: readonly T[]): T => lista[Math.floor(caso() * lista.length)]!;

  // ---------------------------------------------------------------- pavimento
  const occupato = (x: number, z: number): boolean => Math.abs(x) <= 1 && z > 3;
  for (let x = -40; x <= 40; x++) {
    for (let z = -54; z <= 22; z++) {
      const r = Math.hypot(x, z);
      const cerchio = CERCHI.findIndex((raggio) => Math.abs(r - raggio) < 0.5);
      if (occupato(x, z)) metti(x === 0 && z % 5 === 0 ? 'lastraIncisa2' : uno(LASTRE), x, -1, z, { cerchio: 8 });
      else if (cerchio >= 0) metti(uno(['lastraIncisa1', 'lastraIncisa2', 'lastraIncisa3']), x, -1, z, { cerchio: cerchio + 1, giro: Math.round(Math.atan2(x, z) / (Math.PI / 2)) });
      else if (r < 24.5 && caso() > (r / 24.5) ** 5 * 0.7) metti(uno(LASTRE), x, -1, z, { giro: Math.floor(caso() * 4) });
      else metti(uno(['cenere1', 'cenere2', 'cenere3']), x, -1, z, { giro: Math.floor(caso() * 4) });
    }
  }

  // ---------------------------------------------------------------- pezzi composti
  const colonna = (x: number, z: number, alta: number, acceso: boolean): void => {
    metti('capitello', x, 1, z, { capovolto: true });
    for (let y = 1; y < alta - 1; y++) metti('fusto', x, y, z, { giro: y % 4 });
    metti('capitello', x, alta - 1, z);
    if (!acceso) return;
    metti('braciere', x, alta, z);
    bracieri.push(new THREE.Vector3(x, alta + 1, z));
  };
  /** Pilastro grosso: quattro colonne accostate e un architrave di mattoni. */
  const pilone = (x: number, z: number, alta: number): void => {
    for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      for (let y = 0; y < alta; y++) metti(y % 5 === 0 ? uno(['mattone', 'mattoneCrepato']) : 'fusto', x + dx - 0.5, y, z + dz - 0.5, { scala: 1.12 });
      metti('capitello', x + dx - 0.5, alta, z + dz - 0.5, { scala: 1.12 });
    }
  };
  /** Le nervature salgono di un blocco alla volta verso la chiave; `manca` toglie quelle crollate. */
  const arcata = (z: number, mezza: number, base: number, manca: (lato: number, passo: number) => boolean): void => {
    for (const lato of [-1, 1]) {
      pilone(lato * mezza, z, base);
      for (let i = 0; i < mezza; i++) {
        if (manca(lato, i)) continue;
        // Il blocco d'arco scende verso +z: si gira perché salga verso il centro.
        for (const dz of [-0.5, 0.5]) metti('arco', lato * (mezza - i), base + i + 0.6, z + dz, { giro: lato > 0 ? 1 : 3, scala: 1.1 });
      }
    }
    metti('chiaveArco', 0, base + mezza - 0.2, z, { giro: 1, scala: 1.5 });
  };
  const obelisco = (x: number, z: number, giro: number): void => {
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) metti(uno(['mattone', 'mattoneCrepato']), x + dx, -0.6, z + dz);
    metti('obelisco', x, 0.35, z, { giro, scala: 2.4 });
  };
  const caduta = (x: number, z: number, giro: number, lunga: number): void => {
    const c = Math.cos((giro * Math.PI) / 2);
    const s = Math.sin((giro * Math.PI) / 2);
    for (let i = 0; i < lunga; i++) metti('fusto', x + s * i * 1.02, 0.42, z + c * i * 1.02, { giro, storta: [Math.PI / 2, 0] });
  };
  const forca = (x: number, z: number, lato: number): void => {
    for (let y = 0; y < 7; y++) metti('fusto', x, y, z, { scala: 0.8 });
    for (let i = 0; i < 3; i++) metti('fusto', x + lato * i, 7.2, z, { storta: [0, Math.PI / 2], scala: 0.8 });
    for (let y = 0; y < 3; y++) metti('catena', x + lato * 2.2, 5.8 - y, z);
  };

  // ---------------------------------------------------------------- composizione
  metti('nucleo', 0, 0, -1, { cerchio: 8, scala: 1.6 });
  // Il viale: coppie di colonne che si stringono verso il fondo, bracieri e forche alternati.
  [-9, -17, -25, -34, -44].forEach((z, i) => {
    for (const lato of [-1, 1]) {
      const rotta = (i * 3 + (lato > 0 ? 1 : 0)) % 5 === 3;
      if (rotta) {
        for (let y = 0; y < 3; y++) metti('fusto', lato * 7, y, z);
        metti(uno(['troncone1', 'troncone2']), lato * 7, 3, z);
        caduta(lato * 8.5, z + 2, lato > 0 ? 0.6 : 3.3, 4);
      } else colonna(lato * 7, z, 8 + (i % 3), true);
      if (i < 4) forca(lato * 11, z - 4, lato);
    }
  });
  arcata(-21, 12, 12, (lato, passo) => lato > 0 && passo > 4 && passo < 8);
  arcata(-40, 16, 17, (lato, passo) => lato < 0 && passo > 9);
  // Attorno alla radura, fuori dal volto della Luna.
  colonna(-13, 4, 6, true);
  colonna(12.5, 2, 6, true);
  obelisco(-10, 9, 0);
  obelisco(17, -8, 3);
  obelisco(-20, -12, 2);
  obelisco(9.5, 9.5, 1);
  caduta(5.2, 8.6, 1.35, 3);
  caduta(-7, 12, 2.7, 4);
  // I tre altari dei sigilli, tra le colonne.
  ([['steleSguardo', -15, -3], ['steleOmbre', 15, -14], ['steleRisonanza', -13, -16]] as const).forEach(([nome, x, z]) => {
    metti('altare', x, 0, z, { giro: x < 0 ? 1 : 3, scala: 1.3 });
    metti(nome, x + (x < 0 ? -1.4 : 1.4), 0, z, { giro: x < 0 ? 1 : 3, scala: 1.5 });
  });
  for (let i = 0; i < 90; i++) {
    const a = caso() * Math.PI * 2;
    const r = 8 + caso() * 34;
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r - 6;
    if (Math.abs(x) < 3.5 || z > 15) continue;
    metti(uno(['schegge1', 'schegge2', 'schegge1', 'mattoneCrepato', 'troncone2']), x, caso() < 0.3 ? -0.3 : 0, z, { giro: caso() * 4, scala: 0.7 + caso() * 0.9 });
  }
  // Isole di roccia sospese, con le catene che pendono.
  ([[-19, 15, -26, 3], [21, 19, -34, 4], [27, 11, -22, 2], [-30, 22, -44, 5]] as const).forEach(([x, y, z, r]) => {
    for (let dx = -r; dx <= r; dx++)
      for (let dz = -r; dz <= r; dz++)
        for (let dy = 0; dy < r; dy++) {
          const d = Math.hypot(dx, dz) + dy * 1.15 + caso() * 0.9;
          const bordo = Math.hypot(dx, dz) + dy * 1.15 > r - 2 || dy === 0;
          if (d < r && bordo) metti(uno(['mattone', 'mattoneCrepato']), x + dx, y - dy, z + dz);
        }
    for (let i = 0; i < 4; i++) metti('catena', x + (r > 3 ? 1.5 : -0.5), y - r - i, z);
  });

  // Prima i blocchi vicini a chi guarda: quelli dietro si scartano senza colorarli.
  const lontano = ({ x, y, z }: Posa): number => Math.hypot(x, y - 4, z - 21);
  pose.sort((a, b) => lontano(a) - lontano(b));
  return unisci(pose, pezzi, bracieri);
}

const LASTRE = ['lastra', 'lastra', 'lastraConsumata', 'lastraCrepata'] as const;

function unisci(pose: readonly Posa[], pezzi: Pezzi, bracieri: readonly THREE.Vector3[]): THREE.BufferGeometry {
  const get = (nome: string): THREE.BufferGeometry => {
    const geometry = pezzi.get(nome);
    if (!geometry) throw new Error(`reame.glb: manca ${nome}`);
    return geometry;
  };
  let vertici = 0;
  let indici = 0;
  for (const { nome } of pose) {
    vertici += get(nome).getAttribute('position').count;
    indici += get(nome).index!.count;
  }
  const position = new Float32Array(vertici * 3);
  const normal = new Float32Array(vertici * 3);
  const uv = new Float32Array(vertici * 2);
  /** Segni del blocco: si illumina da sé, runa, fiamma. Il quarto è la luce dei bracieri vicini. */
  const dato = new Float32Array(vertici * 4);
  const cerchio = new Float32Array(vertici);
  const index = new Uint32Array(indici);
  const matrice = new THREE.Matrix4();
  const quaternione = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const s = new THREE.Vector3();
  let v = 0;
  let i = 0;
  for (const posa of pose) {
    const source = get(posa.nome);
    const from = source.getAttribute('position');
    const normals = source.getAttribute('normal');
    const uvs = source.getAttribute('uv');
    const flags = source.getAttribute('dato');
    euler.set((posa.storta?.[0] ?? 0) + (posa.capovolto ? Math.PI : 0), ((posa.giro ?? 0) * Math.PI) / 2, posa.storta?.[1] ?? 0, 'YXZ');
    s.setScalar(posa.scala ?? 1);
    matrice.compose(p.set(posa.x, posa.y, posa.z), quaternione.setFromEuler(euler), s);
    for (let k = 0; k < source.index!.count; k++) index[i++] = source.index!.getX(k) + v;
    for (let k = 0; k < from.count; k++, v++) {
      p.fromBufferAttribute(from, k).applyMatrix4(matrice);
      n.fromBufferAttribute(normals, k).applyQuaternion(quaternione);
      p.toArray(position, v * 3);
      n.toArray(normal, v * 3);
      uv[v * 2] = uvs.getX(k);
      uv[v * 2 + 1] = uvs.getY(k);
      let calore = 0;
      for (const fuoco of bracieri) {
        const d = fuoco.distanceTo(p);
        if (d > 9) continue;
        const verso = Math.max(0.15, (n.x * (fuoco.x - p.x) + n.y * (fuoco.y - p.y) + n.z * (fuoco.z - p.z)) / Math.max(0.4, d));
        calore += (verso * (1 - d / 9) ** 2) / (0.5 + d * 0.22);
      }
      dato[v * 4] = flags.getX(k);
      dato[v * 4 + 1] = flags.getY(k);
      dato[v * 4 + 2] = flags.getZ(k);
      dato[v * 4 + 3] = calore;
      cerchio[v] = posa.cerchio ?? 0;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('aDato', new THREE.BufferAttribute(dato, 4));
  geometry.setAttribute('aCerchio', new THREE.BufferAttribute(cerchio, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

/** Stesso seme, stesso Santuario a ogni visita. */
function generatore(seme: number): () => number {
  let stato = seme;
  return () => {
    stato ^= stato << 13;
    stato ^= stato >>> 17;
    stato ^= stato << 5;
    return (stato >>> 0) / 0x1_0000_0000;
  };
}
