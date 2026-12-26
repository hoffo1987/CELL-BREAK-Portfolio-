import { caso } from './isola';

/**
 * Le dieci arene ridisegnate come ritagli: di ognuna i due o tre edifici che nel gioco si riconoscono per primi, a tre toni e senza dettagli.
 * Le stampe vere, rimpicciolite, diventavano una macchia; queste si leggono anche larghe cento pixel.
 * Un'isola è larga circa dieci unità, con lo zero al centro della cima. I pezzi si disegnano dal fondo in avanti.
 */

export type P2 = readonly [number, number];
export interface Taglio {
  punti: P2[];
  /** Lo stesso tono delle lastre: 0 nero, 2 tinta, 4 carta; in mezzo, tratteggio. */
  tono: number;
}

const { sin, cos, PI, hypot } = Math;
const [NERO, BUIO, TINTA, CARTA] = [0, 1.1, 2, 4] as const;

const t = (tono: number, ...punti: P2[]): Taglio => ({ punti, tono });
/** Rettangolo appoggiato in y, centrato in x; con `sopra` diventa un trapezio. */
const muro = (tono: number, x: number, y: number, largo: number, alto: number, sopra = largo, sposta = 0): Taglio =>
  t(tono, [x - largo / 2, y], [x + largo / 2, y], [x + sopra / 2 + sposta, y + alto], [x - sopra / 2 + sposta, y + alto]);
const tondo = (tono: number, x: number, y: number, rx: number, ry = rx, n = 12, giro = 0): Taglio =>
  t(tono, ...Array.from({ length: n }, (_, i): P2 => {
    const a = (i / n) * PI * 2;
    const [u, v] = [cos(a) * rx, sin(a) * ry];
    return [x + u * cos(giro) - v * sin(giro), y + u * sin(giro) + v * cos(giro)];
  }));
/** Un colpo dritto da un punto all'altro, che può assottigliarsi. */
const tratto = (tono: number, a: P2, b: P2, da: number, fino = da): Taglio => {
  const l = hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [nx, ny] = [-(b[1] - a[1]) / l / 2, (b[0] - a[0]) / l / 2];
  return t(tono, [a[0] - nx * da, a[1] - ny * da], [b[0] - nx * fino, b[1] - ny * fino], [b[0] + nx * fino, b[1] + ny * fino], [a[0] + nx * da, a[1] + ny * da]);
};
const finestre = (tono: number, x: number, y: number, colonne: number, righe: number, dx: number, dy: number, largo: number, alto: number): Taglio[] =>
  Array.from({ length: colonne * righe }, (_, i) => muro(tono, x + (i % colonne) * dx, y + Math.floor(i / colonne) * dy, largo, alto));
const abete = (x: number, y: number, h: number): Taglio[] => [muro(NERO, x, y - 0.1, 0.16, 0.4), t(NERO, [x - h * 0.24, y + 0.2], [x + h * 0.24, y + 0.2], [x, y + h])];

/** Un cavo che pende sotto l'orlo, ondeggia e si assottiglia. */
const cavo = (x: number, onda: number, giu: number): Taglio[] => Array.from({ length: 5 }, (_, i) => {
  const p = (k: number): P2 => [x + sin(k * 1.5) * onda * (0.6 + k * 0.25), -0.8 - (giu * k) / 5];
  return tratto(NERO, p(i), p(i + 1.08), 0.24 - i * 0.03, 0.21 - i * 0.03);
});

/**
 * La terra sotto a ognuna: cima, orlo, roccia nera con qualche faccia cavata, e la fenditura che le spezza tutte.
 * `cresce` sceglie quali punte scendono di più: due isole con le stesse punte sembrerebbero la stessa.
 */
function zolla(nome: string, largo: number, cresce: readonly number[], cima: number = CARTA): Taglio[] {
  const r = caso(nome);
  const orlo = [-1, -0.62, -0.1, 0.42, 0.8, 1].map((x, i): P2 => [x * largo, -[0, 0.62, 0.95, 0.8, 0.42, -0.06][i]! * r.tra(0.85, 1.15)]);
  const dietro = [0.72, 0.2, -0.36, -0.8].map((x): P2 => [x * largo, (1 - x * x) * 0.75 + 0.2]);
  const sotto = orlo.map(([x, y]): P2 => [x, y - 0.34]);
  const punte = [0.74, 0.46, 0.2, -0.08, -0.34, -0.66].map((x, i): P2 => [x * largo + r.tra(-0.2, 0.2), -1 - cresce[i]!]);
  const faccia = (a: number, p: number, b: number): Taglio => t(BUIO, sotto[a]!, punte[p]!, sotto[b]!);
  // La fenditura parte dall'orlo davanti e si perde verso il fondo; nella roccia continua con un filo di carta.
  const [a, b] = [orlo[2]!, orlo[3]!];
  const q = r.tra(0.2, 0.8);
  const f: P2 = [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q];
  return [
    t(cima, ...orlo, ...dietro),
    t(NERO, ...sotto, ...punte),
    faccia(0, 5, 1),
    faccia(1, 3, 2),
    faccia(3, 1, 4),
    t(cima === CARTA ? TINTA : CARTA, ...sotto, ...[...orlo].reverse()),
    t(
      NERO, [f[0] - 0.17, f[1] - 0.36], [f[0] + 0.17, f[1] - 0.36], [f[0] + 0.3, f[1] + 0.35], [f[0] - 0.05, f[1] + 0.62], [f[0] + 0.12, f[1] + 1.02],
      [f[0] - 0.2, f[1] + 0.55], [f[0] + 0.05, f[1] + 0.28],
    ),
    t(CARTA, [f[0] - 0.05, f[1] - 0.36], [f[0] + 0.07, f[1] - 0.36], [f[0] + 0.16, f[1] - 1.15], [f[0] - 0.12, f[1] - 1.75]),
  ];
}
/** Mezzo anello visto di taglio: la metà dietro si disegna prima del pianeta, quella davanti dopo. */
const mezzoAnello = (tono: number, x: number, y: number, fuori: number, dentro: number, schiaccia: number, giro: number, davanti: boolean): Taglio => {
  const arco = (raggio: number): P2[] => Array.from({ length: 9 }, (_, i): P2 => {
    const a = (i / 8) * PI + (davanti ? PI : 0);
    const [u, v] = [cos(a) * raggio, sin(a) * raggio * schiaccia];
    return [x + u * cos(giro) - v * sin(giro), y + u * sin(giro) + v * cos(giro)];
  });
  return t(tono, ...arco(fuori), ...arco(dentro).reverse());
};

const ISOLE: readonly (() => Taglio[])[] = [
  // Arena Classica: il tempio sulla terrazza, la cascata, gli abeti.
  () => [
    ...zolla('classica', 4.4, [0.5, 1.2, 0.9, 2.6, 1.4, 0.7]),
    ...abete(-3.4, 0.35, 2), ...abete(-2.7, 0.5, 2.5), ...abete(3.7, 0.2, 1.9),
    muro(BUIO, 0.7, 0.2, 5, 0.8, 4.6),
    muro(CARTA, 0.7, 1, 4.6, 0.28), muro(TINTA, 0.7, 1.28, 4.1, 0.24),
    muro(NERO, 0.7, 1.52, 3.7, 2.05),
    ...finestre(CARTA, -0.88, 1.52, 5, 1, 0.79, 0, 0.42, 2.05),
    muro(CARTA, 0.7, 3.5, 4.1, 0.34),
    t(NERO, [-1.4, 3.84], [2.8, 3.84], [0.7, 5]), t(TINTA, [-0.5, 3.98], [1.9, 3.98], [0.7, 4.64]),
    t(CARTA, [-2.6, -0.42], [-1.4, -0.72], [-1.45, -2.1], [-1.25, -3.9], [-1.7, -3.2], [-2, -4.3], [-2.35, -3.4], [-2.75, -3.9], [-2.55, -2]),
    tratto(NERO, [-2.2, -0.75], [-2.28, -2.9], 0.14, 0.04), tratto(NERO, [-1.75, -1], [-1.7, -2.7], 0.12, 0.04),
  ],
  // Reame Incantato: la spada nel pugno, la torre, il drago.
  () => [
    ...zolla('reame', 4.6, [0.9, 2.3, 0.6, 1.1, 2.4, 0.9], TINTA),
    muro(NERO, 2.6, 0.1, 2.3, 2.3, 2), muro(CARTA, 2.05, 0.1, 0.8, 2.3, 0.7, 0.05),
    t(
      NERO, [1.35, 2.4], [1.35, 2.95], [1.75, 2.95], [1.75, 2.65], [2.35, 2.65], [2.35, 2.95], [2.85, 2.95], [2.85, 2.65], [3.45, 2.65], [3.45, 2.95], [3.85, 2.95],
      [3.85, 2.4],
    ),
    t(TINTA, [1.7, 2.95], [3.5, 2.95], [2.7, 5.2]), t(NERO, [2.75, 2.95], [3.5, 2.95], [2.7, 5.2]),
    muro(CARTA, 3, 0.9, 0.34, 0.7),
    t(CARTA, [-0.75, 1.9], [-0.1, 1.9], [-0.1, 4.7], [-0.42, 5.35], [-0.75, 4.7]), t(TINTA, [-0.42, 1.9], [-0.1, 1.9], [-0.1, 4.7], [-0.42, 5.35]),
    muro(NERO, -0.42, 1.66, 2.1, 0.36), muro(NERO, -0.42, 0.1, 1.2, 1.6, 1.05), ...finestre(CARTA, -0.42, 0.55, 1, 3, 0, 0.36, 0.95, 0.13),
    ...abete(-3.7, 0.1, 1.8), ...abete(-2.6, 0.35, 2.6),
    t(
      NERO, [-4.9, 4.1], [-4.1, 4.9], [-3.45, 4.35], [-3.1, 4.75], [-2.85, 4.35], [-2.2, 5], [-1.35, 4.35], [-2.05, 4.3], [-2.35, 3.9], [-2.75, 4.05], [-3.1, 3.3],
      [-3.3, 4], [-3.8, 3.85], [-4.1, 4.2],
    ),
  ],
  // Stazione Orbitale: il pianeta con l'anello, la torre di lancio, i cavi che pendono.
  () => [
    ...[[-2.9, 0.22, 1.7], [-1.6, -0.26, 2.9], [0.1, 0.24, 2.1], [1.4, -0.22, 3.1], [2.8, 0.2, 1.8]].flatMap(([x, onda, giu]) => cavo(x!, onda!, giu!)),
    ...zolla('orbitale', 4.3, [0.2, 0.5, 0.75, 0.8, 0.5, 0.25]),
    mezzoAnello(NERO, -2.9, 3.7, 2.6, 2.05, 0.3, 0.62, false),
    tondo(CARTA, -2.9, 3.7, 1.5, 1.5, 14), t(TINTA, [-2.3, 5.07], [-1.6, 4.45], [-1.4, 3.6], [-1.8, 2.7], [-2.7, 2.22], [-2.2, 3], [-2.05, 4]),
    mezzoAnello(NERO, -2.9, 3.7, 2.6, 2.05, 0.3, 0.62, true),
    t(NERO, [-0.75, 0.3], [2.15, 0.3], [1, 3.4], [0.85, 5.3], [0.55, 5.3], [0.4, 3.4]),
    ...[[0.95, 1.95], [1.85, 1.15], [2.7, 0.78]].map(([y, w]) => muro(CARTA, 0.7, y!, w!, 0.3, w! * 0.86)),
    t(NERO, [1.7, 0], [3.9, 0], [3.9, 0.7], [3.6, 1.5], [2.8, 1.95], [2, 1.5], [1.7, 0.7]), t(CARTA, [2.05, 0.75], [2.45, 0.75], [2.5, 1.55], [2.2, 1.35]),
    t(TINTA, [2.65, 0.75], [3.5, 0.75], [3.3, 1.35], [2.68, 1.6]),
    muro(NERO, -2.6, 0.05, 1.6, 0.9, 1.3), muro(CARTA, -2.9, 0.3, 0.7, 0.3),
  ],
  // Città degli Infetti: l'ospedale, l'orologio, il serbatoio.
  () => [
    ...zolla('infetti', 4.7, [1.4, 1.6, 0.4, 2.2, 0.9, 0.4]),
    muro(NERO, 0.55, 0.4, 2.2, 2.2), ...finestre(TINTA, 0.55, 0.9, 2, 2, 0.6, 0.8, 0.28, 0.44),
    muro(CARTA, -1.7, 0.2, 2.3, 3.2), t(NERO, [-0.55, 0.2], [0, 0.45], [0, 3.6], [-0.55, 3.4]),
    ...finestre(NERO, -2.42, 0.95, 3, 3, 0.72, 0.8, 0.34, 0.46),
    muro(NERO, -1.7, 3.4, 0.62, 2.1), muro(NERO, -1.7, 4.08, 1.95, 0.68),
    muro(CARTA, 1.7, 0.3, 1.3, 3.1), t(NERO, [0.9, 3.4], [2.5, 3.4], [1.7, 5.5]), tondo(NERO, 1.7, 2.6, 0.5), tondo(CARTA, 1.7, 2.6, 0.34),
    tratto(NERO, [1.7, 2.6], [1.7, 2.88], 0.1), tratto(NERO, [1.7, 2.6], [1.9, 2.52], 0.1),
    tratto(NERO, [3.05, 0], [3.4, 2.3], 0.18), tratto(NERO, [4.25, 0], [3.9, 2.3], 0.18), tratto(NERO, [3.15, 0.9], [4.15, 0.9], 0.13),
    tondo(CARTA, 3.65, 2.75, 0.85, 0.72), t(NERO, [2.8, 2.9], [4.5, 2.9], [3.65, 3.85]), muro(NERO, 3.65, 2.35, 1.56, 0.26),
    ...[-3.7, -3.1].flatMap((x) => [tondo(NERO, x, 0.95, 0.2), muro(NERO, x, -0.1, 0.44, 0.85, 0.36), tratto(NERO, [x, 0.6], [x + 0.55, 0.74], 0.15)]),
  ],
  // Isola Battle Royale: le due torri che fumano, il faro, chi arriva col paracadute.
  () => [
    ...zolla('royale', 4.5, [0.5, 0.9, 2.5, 1, 1.5, 0.7], TINTA),
    ...[[-1.2, 4.1, 0.75], [-0.35, 4.7, 0.85], [-1.5, 5.1, 0.62], [0.7, 5.25, 0.7], [1.4, 3.6, 0.5], [2, 4.2, 0.6]]
      .map(([x, y, r], i) => tondo(i % 2 ? TINTA : CARTA, x!, y!, r!, r! * 0.82, 7, i)),
    t(NERO, [-2.7, 0.2], [0, 0.2], [-0.45, 1.7], [-0.4, 3.3], [-2.2, 3.3], [-2.15, 1.7]),
    t(CARTA, [-2.5, 0.35], [-1.55, 0.35], [-1.7, 1.7], [-1.65, 2.85], [-2.1, 2.85], [-2, 1.7]),
    muro(TINTA, -1.3, 3.02, 1.72, 0.3),
    t(NERO, [0.3, 0.2], [2.3, 0.2], [1.95, 1.4], [2, 2.7], [0.6, 2.7], [0.65, 1.4]),
    t(CARTA, [0.45, 0.35], [1.15, 0.35], [1.02, 1.4], [1.05, 2.3], [0.72, 2.3], [0.8, 1.4]),
    muro(TINTA, 1.3, 2.42, 1.32, 0.28),
    muro(CARTA, 3.45, 0, 0.95, 2.6, 0.62), muro(NERO, 3.45, 0.5, 0.88, 0.5, 0.82), muro(NERO, 3.45, 1.5, 0.76, 0.5, 0.7), muro(NERO, 3.45, 2.6, 0.95, 0.2),
    muro(CARTA, 3.45, 2.8, 0.46, 0.4), t(NERO, [3, 3.2], [3.9, 3.2], [3.45, 3.8]),
    t(NERO, [-5, 2.7], [-4.75, 3.5], [-4.1, 3.95], [-3.4, 3.8], [-2.95, 3.2], [-2.95, 2.6], [-3.95, 2.35]),
    t(CARTA, [-4.75, 2.75], [-4.5, 3.4], [-4.1, 3.7], [-4.15, 2.6]), t(TINTA, [-3.75, 2.58], [-3.75, 3.65], [-3.3, 3.4], [-3.15, 2.72]),
    tratto(NERO, [-4.9, 2.7], [-4.05, 1.35], 0.09), tratto(NERO, [-3, 2.65], [-3.85, 1.35], 0.09), muro(NERO, -3.95, 0.75, 0.42, 0.7),
    tondo(NERO, -3.95, 1.55, 0.2, 0.2, 8),
  ],
  // Villa Maledetta: la chiesa, l'albero secco, le lapidi.
  () => [
    ...zolla('villa', 4.6, [0.8, 1.3, 0.5, 1.4, 2.5, 1.5], TINTA),
    muro(NERO, 1.9, 0.3, 1.4, 3.3), t(NERO, [1, 3.6], [2.8, 3.6], [1.9, 5.7]), tratto(NERO, [1.9, 5.4], [1.9, 6.2], 0.16), tratto(NERO, [1.62, 5.95], [2.18, 5.95], 0.16),
    muro(CARTA, 1.75, 2.4, 0.42, 0.9),
    muro(NERO, -0.2, 0.2, 2.9, 2.4), t(NERO, [-1.9, 2.5], [1.5, 2.5], [-0.2, 4.6]), t(CARTA, [-1.45, 2.62], [-0.2, 4.2], [-0.2, 3.92], [-1.12, 2.62]),
    tondo(CARTA, -0.2, 2.55, 0.62), tondo(NERO, -0.2, 2.55, 0.24, 0.24, 8), tratto(NERO, [-0.2, 1.93], [-0.2, 3.17], 0.12),
    tratto(NERO, [-0.82, 2.55], [0.42, 2.55], 0.12),
    t(TINTA, [-0.65, 0.2], [0.25, 0.2], [0.25, 1.1], [-0.2, 1.65], [-0.65, 1.1]),
    ...finestre(TINTA, -1.25, 0.7, 2, 1, 2.1, 0, 0.3, 0.8),
    tratto(NERO, [-3.3, -0.1], [-3.1, 1.7], 0.42, 0.26), tratto(NERO, [-3.1, 1.6], [-4.3, 3.1], 0.24, 0.07), tratto(NERO, [-3.1, 1.6], [-2.5, 3.5], 0.22, 0.07),
    tratto(NERO, [-3.75, 2.4], [-3.7, 3.5], 0.15, 0.05), tratto(NERO, [-2.8, 2.6], [-2.1, 2.9], 0.15, 0.05), tratto(NERO, [-3.9, 2.55], [-4.7, 2.5], 0.13, 0.05),
    ...[[3.4, 0.1], [2.7, -0.42], [3.9, -0.3]].flatMap(([x, y]) => [muro(NERO, x!, y!, 0.5, 0.75, 0.46), tondo(NERO, x!, y! + 0.72, 0.23, 0.23, 8)]),
  ],
  // Terre Desolate: i grattacieli crollati, la gru, la diga che perde.
  () => [
    ...zolla('desolate', 4.7, [1.9, 1.1, 0.5, 2, 1.6, 0.6], TINTA),
    t(NERO, [-1.1, 0.4], [0.35, 0.4], [0.3, 5.3], [-0.05, 4.8], [-0.35, 5.5], [-0.75, 5.1], [-1.05, 5.6]), ...finestre(TINTA, -0.72, 1.3, 2, 5, 0.68, 0.72, 0.34, 0.36),
    t(NERO, [0.7, 0.3], [1.95, 0.3], [1.35, 3.9], [0.85, 4.3], [0.6, 3.9], [0.15, 4.2]),
    ...[0, 1, 2, 3].map((k) => t(CARTA, ...([[0.92, 1], [1.5, 1.06], [1.44, 1.4], [0.86, 1.34]] as const).map(([x, y]): P2 => [x - k * 0.12, y + k * 0.72]))),
    t(CARTA, [-4.3, 0.1], [-1.5, 0.35], [-1.5, 2.5], [-3, 2.75], [-4.3, 2.5]), t(NERO, [-4.4, 2.5], [-3, 2.75], [-1.4, 2.5], [-1.4, 2.85], [-3, 3.12], [-4.4, 2.86]),
    t(NERO, [-2.95, 2.8], [-2.6, 2.75], [-2.85, 2], [-2.35, 1.5], [-2.75, 0.9], [-2.6, 0.3], [-3.05, 1], [-2.65, 1.55], [-3.15, 2.1]),
    t(TINTA, [-4.15, -0.05], [-3.4, -0.35], [-3.45, -1.8], [-3.2, -3.6], [-3.7, -3], [-4.1, -3.8], [-4.05, -1.6]),
    tratto(NERO, [3.2, 0.1], [3.2, 4.5], 0.34), tratto(NERO, [1.2, 4.35], [4.6, 4.55], 0.26), tratto(NERO, [3.2, 5.2], [1.4, 4.45], 0.12),
    tratto(NERO, [3.2, 5.2], [4.5, 4.6], 0.12), tratto(NERO, [3.2, 4.4], [3.2, 5.3], 0.2),
    muro(NERO, 4.35, 3.95, 0.6, 0.6), tratto(NERO, [1.7, 4.3], [1.7, 3.1], 0.1), muro(NERO, 1.7, 2.75, 0.4, 0.42), muro(CARTA, 3.2, 3.55, 0.7, 0.5),
  ],
  // Liceo Spietato: la scuola con l'orologio, l'ampolla, il canestro.
  () => [
    ...zolla('liceo', 4.6, [0.4, 1.1, 1.6, 2.7, 0.8, 0.6]),
    muro(CARTA, 0.1, 0.3, 4.2, 2.1), muro(NERO, 1.85, 0.3, 0.7, 2.1), muro(NERO, 0.1, 2.3, 4.5, 0.26),
    ...finestre(NERO, -1.55, 0.75, 2, 2, 0.72, 0.8, 0.38, 0.5), muro(NERO, 1.1, 0.75, 0.38, 0.5), muro(NERO, 1.1, 1.55, 0.38, 0.5),
    muro(CARTA, 0.1, 0.3, 1.5, 3), t(NERO, [-0.95, 3.2], [1.15, 3.2], [0.1, 4.5]), tondo(NERO, 0.1, 2.55, 0.62), tondo(CARTA, 0.1, 2.55, 0.44),
    tratto(NERO, [0.1, 2.55], [0.1, 2.92], 0.11), tratto(NERO, [0.1, 2.55], [0.36, 2.45], 0.11),
    t(TINTA, [-0.35, 0.3], [0.55, 0.3], [0.55, 1.4], [-0.35, 1.4]), tratto(NERO, [0.1, 4.3], [0.1, 5.5], 0.12), t(TINTA, [0.1, 5.5], [1.2, 5.2], [0.1, 4.85]),
    ...[[-3.2, 3.6, 0.5], [-3.65, 4.35, 0.42], [-2.95, 4.85, 0.3]].map(([x, y, r]) => tondo(CARTA, x!, y!, r!)),
    t(NERO, [-4.3, 0], [-2.1, 0], [-2.2, 0.35], [-2.9, 1.7], [-2.9, 2.7], [-2.75, 2.95], [-3.65, 2.95], [-3.5, 2.7], [-3.5, 1.7], [-4.2, 0.35]),
    t(TINTA, [-3.95, 0.25], [-2.45, 0.25], [-2.8, 1], [-3.6, 1]), t(CARTA, [-3.32, 1.2], [-3.08, 1.2], [-3.08, 2.6], [-3.32, 2.6]),
    tratto(NERO, [3.75, 0], [3.75, 2.9], 0.24), muro(NERO, 3.5, 2.5, 1.9, 1.4), muro(CARTA, 3.5, 2.7, 1.5, 1), muro(NERO, 3.5, 2.8, 0.6, 0.5),
    muro(CARTA, 3.5, 2.92, 0.32, 0.26), t(TINTA, [3.05, 2.5], [3.95, 2.5], [3.75, 1.75], [3.25, 1.75]),
  ],
  // Ufficio Open Space: la sveglia, il grafico degli utili, la torre accesa.
  () => [
    ...zolla('ufficio', 4.7, [1.2, 2.4, 1.1, 1.7, 0.6, 1.1]),
    muro(NERO, 0.1, 0.4, 2, 4.6), t(NERO, [-0.9, 5], [-0.55, 5], [-0.72, 5.9]), t(NERO, [0.75, 5], [1.1, 5], [0.92, 5.9]),
    t(TINTA, [-0.4, 5], [0.6, 5], [0.1, 5.6]), ...finestre(CARTA, -0.5, 1, 3, 5, 0.6, 0.78, 0.32, 0.4),
    ...[[2.15, 4.55], [3.95, 4.55]].map(([x, y]) => tondo(NERO, x!, y!, 0.52, 0.42, 9)), tratto(NERO, [3.05, 4.5], [3.05, 5.05], 0.22),
    tratto(NERO, [2.3, 1.7], [1.9, 0.3], 0.26), tratto(NERO, [3.8, 1.7], [4.2, 0.3], 0.26),
    tondo(NERO, 3.05, 2.8, 1.8, 1.8, 18), tondo(CARTA, 3.05, 2.8, 1.42, 1.42, 18), tratto(NERO, [3.05, 2.8], [3.95, 3.35], 0.2, 0.12),
    tratto(NERO, [3.05, 2.8], [2.75, 2.05], 0.26, 0.16), tondo(NERO, 3.05, 2.8, 0.2, 0.2, 8),
    ...[0, 1, 2, 3].map((k) => muro(NERO, 3.05 + sin(k * PI / 2) * 1.2, 2.72 + cos(k * PI / 2) * 1.2, 0.16, 0.16)),
    tratto(NERO, [-3.9, 0], [-3.7, 0.8], 0.18), tratto(NERO, [-1.7, 0], [-1.9, 0.8], 0.18), t(NERO, [-4.4, 0.75], [-1.25, 0.75], [-1.25, 3.1], [-4.4, 3.1]),
    t(CARTA, [-4.15, 1], [-1.5, 1], [-1.5, 2.85], [-4.15, 2.85]),
    t(TINTA, [-4.15, 1], [-4.15, 2.1], [-3.5, 2.5], [-3, 1.9], [-2.5, 2.05], [-2.05, 1.35], [-1.5, 1.2], [-1.5, 1]), tratto(NERO, [-4.1, 2.15], [-3.5, 2.55], 0.14),
    tratto(NERO, [-3.5, 2.55], [-3, 1.95], 0.14), tratto(NERO, [-3, 1.95], [-2.5, 2.1], 0.14), tratto(NERO, [-2.5, 2.1], [-1.6, 1.25], 0.14),
  ],
  // La decima: solo la forma, come nel gioco. Insegne, antenne e navicelle dicono che è una città.
  () => [
    t(
      NERO,
      [-4.44, 1.51], [-4, 1.61], [-4, 1.77], [-2.84, 1.94], [-2.17, 2.15], [-2.17, 2.62], [-2.22, 3.29], [-1.99, 3.33], [-1.99, 3.66], [-1.73, 3.66],
      [-1.73, 3.36], [-1.51, 3.38], [-1.47, 2.88], [-1.23, 2.79], [-1.18, 3.05], [-0.92, 3], [-1.02, 2.7], [-0.76, 2.32], [-0.05, 2.32], [0.38, 2.6],
      [0.45, 3.24], [0.54, 4.02], [0.59, 4.47], [0.66, 4.07], [0.76, 3.48], [1.09, 3.29], [1.37, 3.26], [1.42, 3.76], [1.25, 3.88], [1.25, 4.85],
      [2.88, 4.78], [2.86, 4.26], [3.48, 4.11], [3.5, 4.61], [3.62, 4.61], [3.62, 4.09], [3.95, 3.97], [3.76, 1.73], [4.3, 1.73], [4.26, 0.83], [4.61, 0.78],
      [4.54, -0.35], [4.52, -1.11], [4.33, -1.73], [3.92, -2.01], [3.19, -2.34], [3.43, -2.62], [2.74, -3.22], [2.2, -3.85], [1.28, -4.33], [0.78, -4.28],
      [0.38, -3.88], [-0.09, -3.71], [-0.26, -3.76], [-1.09, -3.9], [-2.46, -4.21], [-2.81, -4.61], [-3.12, -3.57], [-3.95, -2.77], [-4.21, -2.1],
      [-4.21, -1.87], [-3.78, -1.7], [-4.3, -1.47], [-4.47, -0.33], [-4.61, 0.59], [-4.37, 0.64],
    ),
    // La fenditura risale dal fondo; a destra si vede il cielo tra i pilastri del molo.
    t(CARTA, [-0.09, -3.71], [-0.5, -2.86], [-0.85, -2], [-0.62, -1.8], [-0.52, -2.34], [-0.2, -2.91], [0.12, -3.76]),
    t(CARTA, [-0.9, -1.45], [-1.6, -0.5], [-1.36, -0.4], [-0.78, -1.05]), t(CARTA, [3, 0.75], [3.7, 1.35], [4.05, 1.35], [4.05, 0.75]),
    t(NERO, [-1.75, 4.5], [-0.7, 4.75], [-0.4, 4.5], [-1.4, 4.2]), t(NERO, [-0.75, 3.5], [0.05, 3.95], [0.3, 3.65], [-0.45, 3.25]),
    ...[[5.1, -1.1, 0.5], [4.5, -2.6, 0.62], [0.2, -4.75, 0.55]].map(([x, y, h]) => t(NERO, [x! - h! * 0.6, y!], [x! + h! * 0.5, y! + 0.12], [x! + 0.1, y! - h! * 1.3])),
  ],
];

/** I pezzi di ogni arena, nell'ordine di `ARENE` senza la home. */
export const ritagli = (): Taglio[][] => ISOLE.map((isola) => isola());
