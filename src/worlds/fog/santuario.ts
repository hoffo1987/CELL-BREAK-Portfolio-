import * as THREE from 'three/webgpu';
import type { Pezzi } from './assets';
import { VOCE_DI } from './forme';
import { ALTARI, CARTELLO, FARO, generatore, type Terna, VOCE } from './mappa';
import { costruisciPavimento } from './pavimento';

/**
 * Il Santuario sotto la Luna, montato con i blocchi del Reame secondo le regole della mod: colonne con capitello
 * rovesciato alla base, bracieri, arcate a sesto acuto con la chiave, obelischi storti, tronconi e schegge.
 * Le misure sono in blocchi; vedi `mappa.ts` per i posti.
 */
export interface Posa {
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
  /** Quale voce accende le sue rune o la sua fiamma: vedi `VOCE`. */
  voce?: number;
}

export type Metti = (nome: string, x: number, y: number, z: number, altro?: Omit<Posa, 'nome' | 'x' | 'y' | 'z'>) => void;

interface Settore {
  geometry: THREE.BufferGeometry;
  /** Getta ombra e si specchia nell'acqua: tutto, tranne il pavimento e le catene, che sono sottili e lontane. */
  haOmbra: boolean;
}

export interface Santuario {
  settori: Settore[];
  /** Centro della fiamma di ogni braciere, in blocchi. */
  bracieri: THREE.Vector3[];
  /** Le colonne in piedi: ciò che hanno dietro non si può toccare. */
  fusti: THREE.Box3[];
  /** Caselle con una runa incisa, e caselle fuori dall'acqua: `x,z`. */
  incise: ReadonlySet<string>;
  asciutte: ReadonlySet<string>;
}

/** Il posto è diviso in tre fette: la camera ne vede di rado più di due. */
const FETTE = [3, -23] as const;

export function costruisciSantuario(pezzi: Pezzi): Santuario {
  const pose: Posa[] = [];
  const bracieri: THREE.Vector3[] = [];
  const fusti: THREE.Box3[] = [];
  const caso = generatore(0x7e11);
  const metti: Metti = (nome, x, y, z, altro = {}) => {
    pose.push({ nome, x, y, z, voce: VOCE_DI[nome], ...altro });
  };
  const uno = <T>(lista: readonly T[]): T => lista[Math.floor(caso() * lista.length)]!;

  const inPiedi = (x: number, z: number, alta: number, mezza = 0.5): void => {
    fusti.push(new THREE.Box3(new THREE.Vector3(x - mezza, 0, z - mezza), new THREE.Vector3(x + mezza, alta, z + mezza)));
  };

  // ---------------------------------------------------------------- pezzi composti
  const colonna = (x: number, z: number, alta: number, acceso: boolean): void => {
    inPiedi(x, z, alta);
    metti('capitello', x, 1, z, { capovolto: true });
    for (let y = 1; y < alta - 1; y++) metti('fustoCoperto', x, y, z, { giro: y % 4 });
    metti('capitello', x, alta - 1, z);
    if (!acceso) return;
    metti('braciere', x, alta, z, { voce: VOCE.bracieri + bracieri.length });
    bracieri.push(new THREE.Vector3(x, alta + 1, z));
  };
  const spezzata = (x: number, z: number, alta: number): void => {
    inPiedi(x, z, alta);
    metti('capitello', x, 1, z, { capovolto: true });
    for (let y = 1; y < alta; y++) metti('fustoCoperto', x, y, z, { giro: y % 4 });
    metti(uno(['troncone1', 'troncone2']), x, alta, z);
  };
  /** Pilastro grosso: quattro colonne accostate e un architrave di mattoni. */
  const pilone = (x: number, z: number, alta: number): void => {
    inPiedi(x, z, alta + 1, 1.06);
    for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      for (let y = 0; y < alta; y++) metti(y % 5 === 0 ? uno(['mattone', 'mattoneCrepato']) : 'fustoCoperto', x + dx - 0.5, y, z + dz - 0.5, { scala: 1.12 });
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
    for (let i = 0; i < lunga; i++) metti('fusto', x + s * i * 1.02, 0.3, z + c * i * 1.02, { giro, storta: [Math.PI / 2, 0] });
  };
  const forca = (x: number, z: number, lato: number): void => {
    for (let y = 0; y < 7; y++) metti('fusto', x, y, z, { scala: 0.8 });
    for (let i = 0; i < 3; i++) metti('fusto', x + lato * i, 7.2, z, { storta: [0, Math.PI / 2], scala: 0.8 });
    for (let y = 0; y < 3; y++) metti('catena', x + lato * 2.2, 5.8 - y, z);
  };
  /** Siepe secca: un blocco, qualche volta due, con i rami che spuntano. `isBassa`: sopra ci passa la camera, resta un blocco solo. */
  const siepe = (x: number, z: number, isBassa = false): void => {
    const sopra: Metti = isBassa ? () => undefined : metti;
    if (caso() < 0.12) return;
    metti('siepe', x, 0, z, { giro: Math.floor(caso() * 4) });
    if (caso() < 0.3) sopra('siepe', x, 1, z, { giro: Math.floor(caso() * 4), scala: 0.92 });
    else if (caso() < 0.5) sopra('ramo', x + caso() * 0.4 - 0.2, 0.9, z, { giro: caso() * 4, scala: 0.7 + caso() * 0.6 });
  };

  // ---------------------------------------------------------------- sotto la Luna
  metti('nucleo', 0, 0, -1, { voce: VOCE.viale, scala: 1.6 });
  for (const [x, z] of [[-2, 1], [2, 0], [-1, -3], [3, -2]] as const) metti('candele', x + caso() * 0.4, 0, z + caso() * 0.4, { giro: caso() * 4 });

  // Il colonnato dietro la Luna: coppie che si stringono verso il fondo, bracieri e forche alternati.
  [-9, -17, -25, -34, -44].forEach((z, i) => {
    for (const lato of [-1, 1]) {
      const rotta = (i * 3 + (lato > 0 ? 1 : 0)) % 5 === 3;
      if (rotta) {
        for (let y = 0; y < 3; y++) metti('fustoCoperto', lato * 7, y, z);
        metti(uno(['troncone1', 'troncone2']), lato * 7, 3, z);
        caduta(lato * 8.5, z + 2, lato > 0 ? 0.6 : 3.3, 4);
      } else if (i === 2) colonna(lato * 12, z, 8, true);
      else colonna(lato * 7, z, 8 + (i % 3), true);
      if (i < 4) forca(lato * 11, z - 4, lato);
    }
  });
  arcata(-21, 12, 12, (lato, passo) => lato > 0 && passo > 4 && passo < 8);
  arcata(-40, 16, 17, (lato, passo) => lato < 0 && passo > 9);

  // Il viale davanti: qui si cammina. Sul lato destro le colonne si aprono dove passa la camera.
  colonna(7, 5, 8, true);
  colonna(-7, 5, 9, true);
  // Questa è già nell'acqua del Teatro: accompagna chi ci va e chi ne torna.
  spezzata(27, 0, 4);
  colonna(-7, 12, 8, false);
  for (const z of [27, 35, 43]) for (const lato of [-1, 1]) {
    if (z === 35 && lato > 0) {
      spezzata(lato * 7, z, 3);
      caduta(6.5, 33.4, 1.7, 3);
    } else colonna(lato * 7, z, 8, true);
  }
  for (let z = 4; z <= 47; z++) for (const lato of [-1, 1]) if (z < 16 || z > 23 || lato > 0) siepe(lato * 10, z, lato > 0 && z < 11);
  // In fondo il cancello, rimasto aperto.
  for (const lato of [-1, 1]) {
    pilone(lato * 3.5, 47.5, 4);
    for (let x = 5; x <= 10; x++) siepe(lato * x, 47);
  }
  metti('cancello', -2.4, 0, 47.5);
  metti('cancello', 2.6, 0, 46.9, { giro: 0.8 });

  // Attorno alla radura, fuori dal volto della Luna.
  colonna(-13, 4, 6, true);
  colonna(16.5, 2.5, 6, true);
  obelisco(-13, 10, 0);
  obelisco(17, -8, 3);
  obelisco(-20, -12, 2);
  obelisco(13.5, 18, 1);
  caduta(-4.6, 8.4, 2.7, 3);

  // ---------------------------------------------------------------- il Faro e i tre altari
  metti('faro', FARO[0], 0, FARO[2]);
  for (const [dx, dz, scala] of [[-1.6, 0.8, 1], [1.4, 1.5, 0.8], [1.7, -1.1, 1.2], [-1.2, -1.7, 0.7]] as const) {
    metti('cristalli', FARO[0] + dx, 0, FARO[2] + dz, { giro: caso() * 4, scala });
  }
  ALTARI.forEach(({ stele, x, z }, i) => {
    const voce = VOCE.altari + i;
    metti('altare', x, 0, z, { scala: 1.3 });
    metti(stele, x, 0.9, z - 0.35, { scala: 1.35, voce });
    for (const lato of [-1, 1]) metti('candele', x + lato * 1.9, 0, z + 1.2, { giro: caso() * 4 });
  });
  // Il recinto degli altari.
  for (let z = -35; z <= -23; z++) for (const lato of [-1, 1]) siepe(lato * 15, z);

  // Schegge sparse, mai dove si passa o si guarda da vicino.
  const libero = (x: number, z: number): boolean =>
    Math.abs(x) > 3.5 &&
    z < 14 &&
    (z > -3 || z < -32 || Math.abs(x) > 10) &&
    Math.hypot(x - FARO[0], z - FARO[2]) > 4 &&
    Math.hypot(x - CARTELLO[0], z - CARTELLO[2]) > 4 &&
    ALTARI.every((a) => Math.hypot(x - a.x, z - a.z) > 3.5);
  for (let i = 0; i < 90; i++) {
    const a = caso() * Math.PI * 2;
    const r = 8 + caso() * 34;
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r - 6;
    if (!libero(x, z)) continue;
    metti(uno(['schegge1', 'schegge2', 'schegge1', 'mattoneCrepato', 'troncone2']), x, caso() < 0.3 ? -0.3 : 0, z, { giro: caso() * 4, scala: 0.7 + caso() * 0.9 });
  }
  for (let i = 0; i < 70; i++) {
    const x = (caso() < 0.5 ? -1 : 1) * (8.6 + caso() * 14);
    const z = caso() * 62 - 16;
    const [nome, giro, scala] = [caso() < 0.7 ? 'erba' : 'ramo', caso() * 4, 0.6 + caso() * 0.7];
    // Tra chi guarda e il Faro, e dove passa la camera per arrivarci, niente: da così vicino sono quattro stecchi piatti.
    if (Math.hypot(x - 11, z + 1) > 5 && Math.hypot(x - 11.5, z - 5) > 3) metti(nome, x, 0, z, { giro, scala });
  }
  for (const [x, z, giro] of [[2, 19.4, 0.3], [-2.1, 26.6, 1.7], [1.2, 9.5, 2.6], [-0.4, -5.2, 0.8]] as const) metti('pagina', x, 0, z, { giro, scala: 0.8 });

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

  // ---------------------------------------------------------------- pavimento e fusione
  const basi: Terna[] = [
    ...bracieri.map(({ x, z }): Terna => [x, 1, z]),
    [FARO[0], 2, FARO[2]],
    [CARTELLO[0], 0, CARTELLO[2]],
    // Dove ci si volta le lastre sono intere e il viale più largo: ci cadono due ombre.
    [0, 2, 19],
    [0, 2, 23],
    ...ALTARI.map(({ x, z }): Terna => [x, 3, z]),
    ...[-12, 12].map((x): Terna => [x, 2, -21]),
  ];
  const { pose: suolo, incise, asciutte } = costruisciPavimento(basi);
  const fetta = ({ z }: Posa): number => (z > FETTE[0] ? 0 : z > FETTE[1] ? 1 : 2);
  const isCatena = ({ nome }: Posa): boolean => nome === 'catena';
  const settori: Settore[] = [];
  for (const [lista, haOmbra] of [[pose.filter((posa) => !isCatena(posa)), true], [[...suolo, ...pose.filter(isCatena)], false]] as const) {
    for (let f = 0; f < 3; f++) {
      const sue = lista.filter((posa) => fetta(posa) === f);
      // Prima i blocchi vicini a chi guarda: quelli dietro si scartano senza colorarli.
      const lontano = ({ x, y, z }: Posa): number => Math.hypot(x, y - 4, z - 21);
      sue.sort((a, b) => lontano(a) - lontano(b));
      settori.push({ geometry: unisci(sue, pezzi, bracieri), haOmbra });
    }
  }
  return { settori, bracieri, fusti, incise, asciutte };
}

/** Fino a dove arriva la luce di un braciere, in blocchi. */
const ALONE = 9;
/** Una casella dove l'onda non arriva mai. */
const FERMA = 999;

/** Tante pose, una geometria sola: ogni pezzo porta con sé i suoi segni, la sua voce e la luce dei bracieri vicini. */
export function unisci(pose: readonly Posa[], pezzi: Pezzi, bracieri: readonly THREE.Vector3[]): THREE.BufferGeometry {
  const get = (nome: string): THREE.BufferGeometry => {
    const geometry = pezzi.get(nome);
    if (!geometry) throw new Error(`Santuario: manca il pezzo ${nome}`);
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
  /** Chi accende le rune, quale braciere scalda di più, e il centro della lastra: gli altri pezzi non si alzano con l'onda. */
  const voce = new Float32Array(vertici * 4);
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
    const isLastra = posa.nome.startsWith('lastra') || posa.nome === 'sponda';
    const vicini = bracieri.flatMap((fuoco, k) => (Math.hypot(fuoco.x - posa.x, fuoco.y - posa.y, fuoco.z - posa.z) < ALONE + 2 ? [k] : []));
    for (let k = 0; k < source.index!.count; k++) index[i++] = source.index!.getX(k) + v;
    for (let k = 0; k < from.count; k++, v++) {
      p.fromBufferAttribute(from, k).applyMatrix4(matrice);
      n.fromBufferAttribute(normals, k).applyQuaternion(quaternione);
      p.toArray(position, v * 3);
      n.toArray(normal, v * 3);
      uv[v * 2] = uvs.getX(k);
      uv[v * 2 + 1] = uvs.getY(k);
      let calore = 0;
      let massimo = 0;
      for (const b of vicini) {
        const fuoco = bracieri[b]!;
        const d = fuoco.distanceTo(p);
        if (d > ALONE) continue;
        const verso = Math.max(0.15, (n.x * (fuoco.x - p.x) + n.y * (fuoco.y - p.y) + n.z * (fuoco.z - p.z)) / Math.max(0.4, d));
        const quanto = (verso * (1 - d / ALONE) ** 2) / (0.5 + d * 0.22);
        calore += quanto;
        if (quanto <= massimo) continue;
        massimo = quanto;
        voce[v * 4 + 1] = VOCE.bracieri + b;
      }
      dato[v * 4] = flags.getX(k);
      dato[v * 4 + 1] = flags.getY(k);
      dato[v * 4 + 2] = flags.getZ(k);
      dato[v * 4 + 3] = calore;
      voce[v * 4] = posa.voce ?? VOCE.niente;
      voce[v * 4 + 2] = isLastra ? posa.x : FERMA;
      voce[v * 4 + 3] = isLastra ? posa.z : FERMA;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('aDato', new THREE.BufferAttribute(dato, 4));
  geometry.setAttribute('aVoce', new THREE.BufferAttribute(voce, 4));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
