import { generatore } from './mappa';

/** Larghezza comune di tutti i conti, in texel. */
const LARGO = 180;
const TACCA = 9;

const quadro = (x: number, y: number, w: number, h: number): string => `M${x} ${y}h${w}v${h}h${-w}z`;
/** `quante` cose larghe `cosa` sparse su tutta la riga, a texel interi. */
const passo = (quante: number, cosa: number) => (i: number): number => Math.round((i * (LARGO - cosa)) / (quante - 1));

/** Una tacca per ogni cosa contata, a mazzetti di cinque come sul muro di una cella. */
function tacche(quante: number): string {
  const caso = generatore(0x162);
  const PER_RIGA = 17;
  const dove = passo(PER_RIGA, TACCA);
  let d = '';
  for (let i = 0; i < quante; i++) {
    const mazzetto = Math.floor(i / 5);
    const x = dove(mazzetto % PER_RIGA);
    const y = Math.floor(mazzetto / PER_RIGA) * 12;
    if (i % 5 < 4) {
      const [storta, corta] = [caso() < 0.35 ? 1 : 0, Math.floor(caso() * 2)];
      d += quadro(x + 1 + (i % 5) * 2, y + corta, 1, 4) + quadro(x + 1 + (i % 5) * 2 - storta, y + corta + 4, 1, 4);
    } else for (let k = 0; k < TACCA; k++) d += quadro(x + k, y + 7 - Math.floor((k * 6) / TACCA) - (mazzetto % 2), 1, 1);
  }
  return d;
}

/** Un tondo per ora: pieni quelli sicuri, solo punteggiati quelli che potrebbero aggiungersi. */
function ore(sicure: number, massime: number): string {
  const dove = passo(massime, TACCA);
  let d = '';
  for (let i = 0; i < massime; i++) {
    const x = dove(i);
    if (i < sicure) {
      d += quadro(x + 2, 0, 5, 9) + quadro(x, 2, 2, 5) + quadro(x + 7, 2, 2, 5);
      for (const [a, b] of [[1, 1], [7, 1], [1, 7], [7, 7]] as const) d += quadro(x + a, b, 1, 1);
    } else for (const [a, b] of [[4, 0], [7, 1], [8, 4], [7, 7], [4, 8], [1, 7], [0, 4], [1, 1]] as const) d += quadro(x + a, b, 1, 1);
  }
  return d;
}

/** Fogli con l'angolo piegato e due righe scritte. */
function pagine(quante: number): string {
  const PER_RIGA = 16;
  const dove = passo(PER_RIGA, 7);
  let d = '';
  for (let i = 0; i < quante; i++) {
    const [x, y] = [dove(i % PER_RIGA), Math.floor(i / PER_RIGA) * 12];
    d += quadro(x, y, 5, 1) + quadro(x, y + 1, 1, 8) + quadro(x + 1, y + 8, 6, 1) + quadro(x + 6, y + 2, 1, 6) + quadro(x + 5, y + 1, 1, 1);
    d += quadro(x + 2, y + 3, 1 + ((i * 5) % 3), 1) + quadro(x + 2, y + 5, 2 + (i % 2), 1);
  }
  return d;
}

/** Un quadretto per file. */
function quadretti(quanti: number): string {
  const PER_RIGA = LARGO / 3;
  let d = '';
  for (let i = 0; i < quanti; i++) d += quadro((i % PER_RIGA) * 3, Math.floor(i / PER_RIGA) * 3, 2, 2);
  return d;
}

/** Nell'ordine dei dati del progetto: che cosa si disegna sotto ogni numero, e quanto è alto. */
const CONTI: readonly { alto: number; disegna(numeri: readonly number[]): string }[] = [
  { alto: 21, disegna: ([eventi]) => tacche(eventi!) },
  { alto: 9, disegna: ([da, a]) => ore(da!, a!) },
  { alto: 21, disegna: ([documenti]) => pagine(documenti!) },
  { alto: 17, disegna: ([, file]) => quadretti(file!) },
];

/** Il numero contato per davvero: tanti segni quante sono le cose. `valore` è il testo scritto accanto. */
export function Conto({ quale, valore }: { quale: number; valore: string }) {
  const conto = CONTI[quale];
  const numeri = (valore.match(/\d[\d.]*/g) ?? []).map((cifre) => Number(cifre.replaceAll('.', '')));
  if (!conto) return null;
  return (
    <svg className="fg-count" viewBox={`0 0 ${LARGO} ${conto.alto}`} shapeRendering="crispEdges" aria-hidden="true">
      <path d={conto.disegna(numeri)} />
    </svg>
  );
}
