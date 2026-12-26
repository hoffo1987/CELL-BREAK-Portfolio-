import { blocchi, bloccoDi, caso, cella, POSTI, quota } from './isola';

/**
 * La partita è già scritta prima di cominciare, come nel gioco: ogni concorrente ha un giro sull'isola deciso dal suo seme.
 * Chi si muove in scena e chi incide la mappa leggono gli stessi balzi.
 */

/** Quanto dura un balzo e quanto è alto. */
export const BALZO = { dura: 0.3, alto: 0.62 };
const LUNGO = 1.2;

interface Percorso {
  /** Dove poggia a ogni balzo: x, y, z nelle misure del gioco. */
  punti: Float32Array;
  blocco: Uint8Array;
  /** Quando parte il balzo verso il punto dopo, in secondi. */
  parte: Float32Array;
  quanti: number;
  /** Il giro si richiude su se stesso. */
  dura: number;
}

const PERNI = blocchi().map(({ perno }) => perno);
/** Il blocco della figura resta libero: ci sale solo chi vince. */
const PIEDISTALLO = 0;
/** Da ogni blocco, i due più vicini: ognuno gioca attorno al suo lume e l'isola resta abitata dappertutto. */
const VICINI = PERNI.map(([x, , z], i) => PERNI.map((altro, j) => ({ j, d: Math.hypot(altro[0] - x, altro[2] - z) }))
  .filter(({ j }) => j !== i && j !== PIEDISTALLO)
  .sort((a, b) => a.d - b.d)
  .slice(0, 2)
  .map(({ j }) => j));

export function percorso(i: number): Percorso {
  const r = caso(`percorso ${i}`);
  const posto = POSTI[i]!;
  const [cx, , cz] = PERNI[posto.blocco]!;
  const casa = { x: posto.at[0] + (cx - posto.at[0]) * 0.42, z: posto.at[2] + (cz - posto.at[2]) * 0.42, b: posto.blocco === PIEDISTALLO ? 1 : posto.blocco };
  const tappe = [casa];
  for (let n = 0; n < 9; n++) {
    // Due passi in casa, uno dai vicini.
    const b = n % 3 === 1 ? VICINI[casa.b]![r() < 0.6 ? 0 : 1]! : casa.b;
    const [px, , pz] = PERNI[b]!;
    const orlo = cella(b);
    const angolo = orlo[Math.floor(r() * orlo.length)]!;
    // Dentro il blocco e mai troppo al centro: gli altri devono passare.
    const verso = r.tra(0.2, 0.68);
    tappe.push({ x: px + (angolo[0]! - px) * verso, z: pz + (angolo[1]! - pz) * verso, b });
  }
  tappe.push(casa);

  const punti: number[] = [];
  const blocco: number[] = [];
  const parte: number[] = [];
  let ora = r.tra(0, 1.5);
  const poggia = (x: number, z: number, sosta: number): void => {
    punti.push(x, quota(x, z), z);
    blocco.push(bloccoDi(x, z));
    ora += sosta;
    parte.push(ora);
    ora += BALZO.dura;
  };
  for (let n = 0; n < tappe.length - 1; n++) {
    const [da, a] = [tappe[n]!, tappe[n + 1]!];
    const passi = Math.max(1, Math.round(Math.hypot(a.x - da.x, a.z - da.z) / LUNGO));
    for (let k = 0; k < passi; k++) {
      const q = k / passi;
      // A ogni tappa ci si guarda intorno, in mezzo si fila.
      poggia(da.x + (a.x - da.x) * q, da.z + (a.z - da.z) * q, k === 0 ? r.tra(0.7, 3.4) : 0.05);
    }
  }
  return { punti: Float32Array.from(punti), blocco: Uint8Array.from(blocco), parte: Float32Array.from(parte), quanti: blocco.length, dura: ora };
}
