import { ALTARI, generatore, type Terna, VOCE } from './mappa';
import type { Metti, Posa } from './santuario';

/** Raggi dei sette cerchi di rune, dal più largo (si accende con l'anello VII) al più stretto. */
const CERCHI = [23, 19, 15.5, 12, 9, 6, 3.2] as const;
const LASTRE = ['lastra', 'lastra', 'lastraConsumata', 'lastraCrepata'] as const;
const INCISE = ['lastraIncisa1', 'lastraIncisa2', 'lastraIncisa3'] as const;
const CENERI = ['cenere1', 'cenere2', 'cenere3'] as const;
/** Quanto affonda una lastra: persa nel nero, oppure appena velata. In blocchi. */
const FONDO = -10 / 16;
const VELATA = -2.2 / 16;

interface Cella {
  pezzo: string;
  quota: number;
  voce?: number;
  giro?: number;
}

/**
 * Il pavimento allagato: dall'acqua escono il viale, i sette cerchi di rune e le basi delle cose; il resto è rotto e sommerso.
 * Fuori c'è la cenere. `basi`: dove serve terra ferma, con il raggio al posto della quota.
 * Restituisce anche le caselle con una runa e quelle fuori dall'acqua, come `x,z`.
 */
export function costruisciPavimento(basi: readonly Terna[]): { pose: Posa[]; incise: ReadonlySet<string>; asciutte: ReadonlySet<string> } {
  const caso = generatore(0x51d7);
  const uno = <T>(lista: readonly T[]): T => lista[Math.floor(caso() * lista.length)]!;
  const pose: Posa[] = [];
  const incise = new Set<string>();
  const asciutte = new Set<string>();
  const metti: Metti = (nome, x, y, z, altro = {}) => pose.push({ nome, x, y, z, ...altro });
  const quarto = (): number => Math.floor(caso() * 4);

  const cella = (x: number, z: number): Cella | null => {
    const r = Math.hypot(x, z);
    const lago = 26 + Math.sin(z * 0.31) * 1.6 + Math.sin(z * 0.13 + 2) * 2;
    if (x > lago + 1 && z > -34) return null;
    // Il viale: davanti fino al cancello, dietro fino all'altare di mezzo.
    if (Math.abs(x) <= 1 && ((z > 3 && z <= 48) || (z < -3 && z > -27))) {
      if (x === 0 && z % 5 === 0) return { pezzo: 'lastraIncisa2', quota: 0, voce: VOCE.viale };
      return { pezzo: uno(LASTRE), quota: Math.abs(x) === 1 && caso() < 0.1 && (z < 17 || z > 25) ? VELATA : 0, giro: quarto() };
    }
    for (const [bx, largo, bz] of basi) if (Math.abs(x - bx) <= largo && Math.abs(z - bz) <= largo) return { pezzo: uno(LASTRE), quota: 0, giro: quarto() };
    // Attorno a ogni altare un giro di lastre incise, con la sua voce.
    for (let i = 0; i < ALTARI.length; i++) {
      const a = ALTARI[i]!;
      if (Math.max(Math.abs(x - a.x), Math.abs(z - a.z)) === 3 && caso() > 0.1) return { pezzo: uno(INCISE), quota: 0, voce: VOCE.altari + i };
    }
    const cerchio = CERCHI.findIndex((raggio) => Math.abs(r - raggio) < 0.5);
    if (cerchio >= 0 && z > -21) {
      const sommersa = cerchio < 3 && caso() < 0.14;
      return { pezzo: uno(INCISE), quota: sommersa ? VELATA : 0, voce: cerchio + 1, giro: Math.round(Math.atan2(x, z) / (Math.PI / 2)) };
    }
    if (r < 3.2) return { pezzo: uno(LASTRE), quota: 0, giro: quarto() };
    // I cordoli su cui stanno le colonne del viale.
    if (z > 3 && z <= 48 && Math.abs(x) >= 6 && Math.abs(x) <= 8 && r > 11) return { pezzo: uno(LASTRE), quota: caso() < 0.08 ? VELATA : 0, giro: quarto() };
    const inAcqua = r < 24.5 || (z > 0 && z <= 48 && Math.abs(x) < 7) || (z <= -20 && z > -36 && Math.abs(x) < 14);
    if (inAcqua) {
      // Accanto al viale l'acqua è sgombra: lì si specchia la Luna.
      const t = caso() * (z > 3 && Math.abs(x) < 6 ? 3.2 : 1);
      return { pezzo: uno(LASTRE), quota: t < 0.05 ? 0 : t < 0.15 ? VELATA : FONDO - caso() * 0.25, giro: quarto() };
    }
    return { pezzo: uno(CENERI), quota: Math.floor(caso() * 2.4) / 16, giro: quarto() };
  };

  const DA = { x: -42, z: -54 };
  const A = { x: 40, z: 60 };
  const largo = A.x - DA.x + 1;
  const celle: (Cella | null)[] = [];
  for (let z = DA.z; z <= A.z; z++) for (let x = DA.x; x <= A.x; x++) celle.push(cella(x, z));
  const quota = (x: number, z: number): number => {
    if (x < DA.x || x > A.x || z < DA.z || z > A.z) return 0;
    return celle[(z - DA.z) * largo + x - DA.x]?.quota ?? -1;
  };
  for (let z = DA.z; z <= A.z; z++) {
    for (let x = DA.x; x <= A.x; x++) {
      const c = celle[(z - DA.z) * largo + x - DA.x];
      if (!c) continue;
      // I pezzi hanno la faccia di sopra a un blocco d'altezza.
      metti(c.pezzo, x, c.quota - 1, z, { giro: c.giro, voce: c.voce });
      if (c.quota >= 0) asciutte.add(`${x},${z}`);
      if (c.voce && c.quota === 0) incise.add(`${x},${z}`);
      if (c.quota <= FONDO) continue;
      ([[0, 1, 0], [1, 0, 1], [0, -1, 2], [-1, 0, 3]] as const).forEach(([dx, dz, giro]) => {
        if (quota(x + dx, z + dz) < c.quota - 0.1) metti('sponda', x, c.quota - 1, z, { giro });
      });
    }
  }
  return { pose, incise, asciutte };
}
