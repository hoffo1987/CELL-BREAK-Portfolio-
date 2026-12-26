import * as THREE from 'three/webgpu';
import { luceDipinta, solidiConMisure, type Pezzo, type Solido } from './pezzi';

export interface Finestra {
  centro: THREE.Vector3;
  fuori: THREE.Vector3;
  larga: number;
  alta: number;
  /** 0-1: si accende quando le luci della casa arrivano a questo numero. */
  turno: number;
}
export interface CasaPronta {
  geometry: THREE.BufferGeometry;
  finestre: readonly Finestra[];
  /** Il centro di ogni lampione, nelle misure del modello. */
  lampioni: readonly THREE.Vector3[];
}

/** Cosa scrive ogni solido nei suoi vertici, nell'attributo `aParte`: un vetro il suo turno, 0-1, gli altri un numero negativo. */
export const FOGLIA = -1;
export const COLMO = -2;
/** Il turno di un lampione viene prima di tutti: resta acceso anche quando la casa dorme. */
const LAMPIONE = 0.012;
/** Nel modello i colmi sono fogli piegati: visti da vicino, carta. Qui diventano tegole. */
const SPESSORE_COLMO = 0.045;

const nelMezzo = ({ scatola }: Solido): THREE.Vector3 => scatola.getCenter(new THREE.Vector3());

/** Dice cosa sono i solidi di un modello, riconoscendoli da forma e posto: nel file sono un pezzo solo. */
function smista(pezzo: Pezzo, solidi: readonly Solido[], conAlbero: boolean) {
  const p = pezzo.geometry.getAttribute('position');
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  /** Quanto guarda in su, in media: 1 è un pavimento, 0 un muro. */
  const inSu = ({ facce }: Solido): number => {
    let [su, area] = [0, 0];
    for (let i = 0; i < facce.length; i += 3) {
      a.fromBufferAttribute(p, facce[i]!);
      b.fromBufferAttribute(p, facce[i + 1]!).sub(a);
      c.fromBufferAttribute(p, facce[i + 2]!).sub(a);
      b.cross(c);
      su += b.y;
      area += b.length();
    }
    return su / area;
  };
  /** L'albero sta di fianco alla casa; il bucato lì accanto è più basso e più avanti. */
  const isChioma = ({ facce, scatola: { min, max } }: Solido): boolean =>
    conAlbero && min.x > 1.25 && min.y > 0.76 && max.y < 1.9 && (facce.length === 12 || facce.length > 120) && (max.y > 1.15 || max.z < 0.53 || min.x > 2.1);
  const chiome = solidi.filter(isChioma);
  const colmi = solidi.filter((solido) => (solido.facce.length === 12 || solido.facce.length === 15) && !chiome.includes(solido) && inSu(solido) > 0.66);
  const vetri = solidi.filter((solido) => solido.facce.length <= 15 && !chiome.includes(solido) && !colmi.includes(solido) && luceDipinta(pezzo, solido) > 125);
  // Il vetro di un lampione ha quattro lati, ed è dipinto più chiaro di ogni finestra.
  const lampioni = solidi.filter((solido) => solido.facce.length === 24 && luceDipinta(pezzo, solido) > 400);
  return { chiome, colmi, vetri, lampioni };
}

/** Le foglie prendono la luce come una palla, non una faccia alla volta: da vicino sembrerebbero sassi. */
function arrotonda(geometry: THREE.BufferGeometry, chiome: readonly Solido[]): void {
  const p = geometry.getAttribute('position');
  const n = geometry.getAttribute('normal');
  const cuori = chiome.filter(({ facce }) => facce.length > 120).map(nelMezzo);
  const verso = new THREE.Vector3();
  for (const chioma of chiome) {
    const mezzo = nelMezzo(chioma);
    const cuore = cuori.reduce((vicino, altro) => (altro.distanceTo(mezzo) < vicino.distanceTo(mezzo) ? altro : vicino));
    for (const v of chioma.facce) {
      verso.fromBufferAttribute(p, v).sub(cuore).normalize();
      n.setXYZ(v, verso.x, verso.y, verso.z);
    }
  }
}

/** Dà spessore a dei fogli: la faccia di sopra si alza, sotto ne resta una uguale e i bordi si chiudono. */
function inspessisci(da: THREE.BufferGeometry, fogli: readonly Solido[], quanto: number): THREE.BufferGeometry {
  const nomi = ['position', 'normal', 'uv', 'aParte'] as const;
  const dati = nomi.map((nome) => Array.from(da.getAttribute(nome).array));
  const [punti, normali, uv, parti] = dati as [number[], number[], number[], number[]];
  const indice = Array.from(da.index!.array);
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const aggiungi = (punto: THREE.Vector3, normale: THREE.Vector3, come: number): number => {
    punti.push(punto.x, punto.y, punto.z);
    normali.push(normale.x, normale.y, normale.z);
    uv.push(uv[come * 2]!, uv[come * 2 + 1]!);
    parti.push(parti[come]!);
    return parti.length - 1;
  };
  const dove = (v: number, out: THREE.Vector3): THREE.Vector3 => out.fromArray(punti, v * 3);
  for (const { facce } of fogli) {
    const nome = (v: number): string => dove(v, a).toArray().map((x) => Math.round(x * 4000)).join();
    // Dove due falde si toccano la normale è quella di mezzo: la tegola viene tonda.
    const versi = new Map<string, THREE.Vector3>();
    const orli = new Map<string, [number, number]>();
    for (let i = 0; i < facce.length; i += 3) {
      const [x, y, z] = [facce[i]!, facce[i + 1]!, facce[i + 2]!];
      n.crossVectors(dove(y, b).sub(dove(x, a)), dove(z, c).sub(a));
      for (const v of [x, y, z]) versi.set(nome(v), (versi.get(nome(v)) ?? new THREE.Vector3()).add(n));
      for (const [da1, a1] of [[x, y], [y, z], [z, x]] as const) {
        const ritorno = `${nome(a1)};${nome(da1)}`;
        if (!orli.delete(ritorno)) orli.set(`${nome(da1)};${nome(a1)}`, [da1, a1]);
      }
    }
    for (const verso of versi.values()) verso.normalize();
    const sotto = new Map<number, THREE.Vector3>();
    for (const v of new Set(facce)) sotto.set(v, dove(v, new THREE.Vector3()));
    const sopra = new Map([...sotto].map(([v, punto]) => [v, punto.clone().addScaledVector(versi.get(nome(v))!, quanto)]));
    for (let i = 0; i < facce.length; i += 3) {
      const [x, y, z] = [facce[i]!, facce[i + 1]!, facce[i + 2]!];
      n.crossVectors(b.subVectors(sotto.get(z)!, sotto.get(x)!), c.subVectors(sotto.get(y)!, sotto.get(x)!)).normalize();
      indice.push(...[z, y, x].map((v) => aggiungi(sotto.get(v)!, n, v)));
    }
    for (const [x, y] of orli.values()) {
      const [x1, y1] = [sopra.get(x)!, sopra.get(y)!];
      n.crossVectors(b.subVectors(sotto.get(x)!, x1), c.subVectors(y1, x1)).normalize();
      const [alto1, alto2, basso1, basso2] = [aggiungi(x1, n, x), aggiungi(y1, n, y), aggiungi(sotto.get(x)!, n, x), aggiungi(sotto.get(y)!, n, y)];
      indice.push(alto1, basso1, alto2, alto2, basso1, basso2);
    }
    for (const [v, punto] of sopra) {
      versi.get(nome(v))!.toArray(normali, v * 3);
      punto.toArray(punti, v * 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  nomi.forEach((nome, i) => geometry.setAttribute(nome, new THREE.Float32BufferAttribute(dati[i]!, da.getAttribute(nome).itemSize)));
  return geometry.setIndex(indice);
}

const pronte = new WeakMap<Pezzo, CasaPronta>();
/** Un modello pronto per la notte: vetri che sanno quando accendersi, foglie tonde, tegole vere sul colmo. Si prepara una volta sola. */
export function preparaCasa(pezzo: Pezzo, conAlbero: boolean): CasaPronta {
  const nota = pronte.get(pezzo);
  if (nota) return nota;
  const da = pezzo.geometry;
  const { chiome, colmi, vetri, lampioni } = smista(pezzo, solidiConMisure(da), conAlbero);
  arrotonda(da, chiome);
  const parti = new Float32Array(da.getAttribute('position').count);
  for (const { facce } of chiome) for (const v of facce) parti[v] = FOGLIA;
  for (const { facce } of colmi) for (const v of facce) parti[v] = COLMO;
  for (const { facce } of lampioni) for (const v of facce) parti[v] = LAMPIONE;
  const normali = da.getAttribute('normal');
  const finestre = vetri.map(({ facce, scatola }, i): Finestra => {
    const turno = ((i * 0.618) % 1) * 0.94 + 0.05;
    for (const v of facce) parti[v] = turno;
    const misura = scatola.getSize(new THREE.Vector3());
    return {
      centro: scatola.getCenter(new THREE.Vector3()),
      fuori: new THREE.Vector3().fromBufferAttribute(normali, facce[0]!),
      larga: Math.max(misura.x, misura.z),
      alta: misura.y,
      turno,
    };
  });
  da.setAttribute('aParte', new THREE.BufferAttribute(parti, 1));
  const casa = { geometry: inspessisci(da, colmi, SPESSORE_COLMO), finestre, lampioni: lampioni.map(nelMezzo) };
  pronte.set(pezzo, casa);
  return casa;
}
