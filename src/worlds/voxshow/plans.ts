import { SCREEN } from './hall';
import type { Passage, StationPlan } from './stations';
import type { ProgramName } from './telo';

/** Il piano di lavorazione: che cosa si inquadra e che cosa si proietta per ogni parte della scheda. */

export type ShotName = 'platea' | 'fianco' | 'galleria' | 'leggio' | 'aderenza' | 'filtri' | 'proiezione' | 'montaggio' | 'casa' | 'rullo' | 'insegna' | 'coda';

/** Dove sta l'occhio per ogni parte della scheda. Le misure `inHall` partono dall'asse della sala. */
export const PLANS: Readonly<Record<ShotName, StationPlan>> = {
  // Le tre schermate vere: seduti sull'asse della sala, poi in piedi di lato, poi dall'alto.
  platea: { inHall: true, isLevel: true, eye: [0, -1.5, -7.4], target: [0, 0.3, SCREEN.z], half: [14.9, 9.4] },
  fianco: { inHall: true, eye: [-9.6, -0.9, -11.2], target: [-1.5, 0.2, SCREEN.z], half: [14.4, 8.6] },
  galleria: { inHall: true, eye: [13.4, 8.6, -4.5], target: [1.4, -1.6, -34], half: [15.4, 10.5] },
  leggio: { eye: [0.05, 1.75, 2.7], target: [-1.02, 0.05, -0.2], half: [0.84, 0.74] },
  aderenza: { inHall: true, eye: [5.5, -2.6, -19], target: [1.81, 0.82, SCREEN.z], half: [14.85, 8.95] },
  // Il fuoco sta tra la capsula e i fili della voce che le passano davanti: così sono nitidi tutti e due.
  filtri: { eye: [0.62, 1.28, 2.2], target: [0.33, 0.67, -0.01], half: [0.553, 0.479] },
  proiezione: { inHall: true, isLevel: true, eye: [0, -4.3, -14.6], target: [0, 0.2, SCREEN.z], half: [14.8, 9] },
  montaggio: { inHall: true, eye: [13.4, 0.2, -21.5], target: [-1.4, 0.5, SCREEN.z], half: [12.4, 7.4] },
  casa: { inHall: true, eye: [-22.4, -4.9, -25.4], target: [-20, -3.65, -35], half: [5, 4.6] },
  rullo: { inHall: true, eye: [3.4, 10.7, 21.3], target: [1.4, 9.8, 15.7], half: [3.46, 2.4] },
  // Dal basso, di fianco al leggio: davanti l'insegna, in fondo il telo che cambia tinta. Il fuoco sta un po' prima, per tenerci anche il leggio.
  insegna: { eye: [-2.6, -0.55, 2.5], target: [-1.43, 0.17, -0.5], half: [1.29, 1.165] },
  coda: { inHall: true, eye: [6.7, 0.02, -1.1], target: [0.3, 0.3, SCREEN.z], half: [14.6, 8.9] },
};

/** Da un posto all'altro si passa sopra il leggio e sopra le teste, e in cabina si entra e si esce dalla finestra. */
export const PASSAGES: readonly Passage<ShotName>[] = [
  { between: [null, 'platea'], by: [0, 2], upright: [0, 4.2] },
  { between: ['platea', 'fianco'], by: [0, 1] },
  { between: ['leggio', 'aderenza'], by: [0, 1] },
  { between: ['aderenza', 'filtri'], by: [0, 1.4] },
  { between: ['filtri', 'proiezione'], by: [0, 3.2] },
  { between: ['proiezione', 'montaggio'], by: [0, 2.6] },
  { between: ['montaggio', 'casa'], by: [0, 3] },
  { between: ['casa', 'rullo'], by: [5, 2.5] },
  { between: ['rullo', 'insegna'], by: [-1.2, 4.2], upright: [2, 4] },
  { between: ['insegna', 'coda'], by: [0, 0], upright: [0, 2.6] },
  { between: [null, 'coda'], by: [-1.2, 0.8] },
  // Da qui si torna a riposo solo smontando l'oggetto o risalendo in cima alla pagina: sempre sopra le teste, e dalla cabina di lato.
  ...(['fianco', 'galleria', 'aderenza', 'proiezione', 'montaggio', 'casa'] as const).map((name) => ({ between: [null, name], by: [-1, 3.5], upright: [2, 4] }) as const),
  { between: [null, 'rullo'], by: [5, 1.5], upright: [12, 1.75] },
  { between: [null, 'insegna'], by: [0, 0], upright: [0, 1.8] },
];

interface Direction {
  /** Che cosa passa sul telo, e quale schermata vera se sono le foto. */
  show: ProgramName | 'proiezione';
  still?: number;
  /** Quanto l'occhio si abitua al buio: moltiplica la luce che il telo manda in sala. */
  eye: number;
  /** Diaframma: 0 = tutto nitido. */
  aperture?: number;
}
export const DIRECTIONS: Readonly<Record<ShotName, Direction>> = {
  platea: { show: 'foto', still: 0, eye: 3.4 },
  fianco: { show: 'foto', still: 1, eye: 3 },
  galleria: { show: 'foto', still: 2, eye: 5.4 },
  leggio: { show: 'film', eye: 1.3, aperture: 0.03 },
  aderenza: { show: 'aderenza', eye: 3.4 },
  filtri: { show: 'film', eye: 1.6, aperture: 0.022 },
  proiezione: { show: 'proiezione', eye: 3.6 },
  montaggio: { show: 'montaggio', eye: 3 },
  casa: { show: 'film', eye: 2.4 },
  rullo: { show: 'film', eye: 3 },
  insegna: { show: 'tinte', eye: 2.6, aperture: 0.012 },
  coda: { show: 'coda', eye: 4 },
};
export const NAMES = Object.keys(PLANS) as ShotName[];
