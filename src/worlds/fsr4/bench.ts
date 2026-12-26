import { MODES } from './diorama';

/** La finestra di Minecraft delle misure: uno schermo 3440x1440 con la barra del titolo. Il mondo si disegna più piccolo, l'HUD sempre qui. */
export const WINDOW = { w: 3440, h: 1369 } as const;
/** A che risoluzione disegna una modalità, in quella finestra. */
export const renderedAt = (mode: number): string => `${Math.round(WINDOW.w / MODES[mode]!.ratio)}x${Math.round(WINDOW.h / MODES[mode]!.ratio)}`;
/** Quanto è piccolo il fotogramma, per lato: "1/1,5". */
export const nameOf = (mode: number): string => `1/${String(MODES[mode]!.ratio).replace('.', ',')}`;
/** Dimensioni visitate dal comando, errori trovati, ed errori al secondo della notte da cui è nato. */
export const TOUR = { stops: 26, errors: 0, perSecond: 1750 } as const;

/**
 * Le misure vere delle due mod. La scheda del progetto non ha un campo per le tabelle, quindi stanno qui, separate dal layout.
 * Minecraft: versione 0.2.0, con shader, finestra 3440x1369, RX 9060 XT.
 * FF7 Remake: versione 0.37c, scena ferma, 20 secondi per prova, stessa scheda, fotogrammi contati con PresentMon.
 * I nomi delle modalità sono quelli che si leggono nei due giochi: in italiano nella mod di Minecraft, in inglese nel menu di FF7 Remake.
 */

export interface BenchRow {
  mode: string;
  /** Posto in `MODES`, per accendere la riga scelta dal selettore. Senza = FSR spento. */
  index?: number;
  render: string;
  fps: number;
  /** Media dell'1% di fotogrammi peggiori. */
  low?: number;
}

export interface Bench {
  title: string;
  note: string;
  rows: readonly BenchRow[];
}

export const BENCHES: readonly Bench[] = [
  {
    title: 'Minecraft con shader',
    note: 'Finestra 3440x1369, RX 9060 XT.',
    rows: [
      { mode: 'Spento', render: '3440x1369', fps: 112 },
      { mode: MODES[0].name, index: 0, render: '3440x1369', fps: 87 },
      { mode: MODES[1].name, index: 1, render: '2293x913', fps: 136 },
      { mode: MODES[3].name, index: 3, render: '1720x685', fps: 169 },
    ],
  },
  {
    title: 'FF7 Remake a 1440p',
    note: 'Build 0.37c, scena ferma, 20 secondi per prova, stessa scheda. Con Off la mod resta caricata.',
    rows: [
      { mode: 'Off', render: '2560x1440', fps: 128.4, low: 111.1 },
      { mode: 'Native AA', index: 0, render: '2560x1440', fps: 99.7, low: 87.8 },
      { mode: 'Quality', index: 1, render: '1707x960', fps: 126.3, low: 109.1 },
      { mode: 'Balanced', index: 2, render: '1506x848', fps: 132.3, low: 113 },
      { mode: 'Performance', index: 3, render: '1280x720', fps: 138.5, low: 117.8 },
      { mode: 'Ultra Performance', index: 4, render: '854x480', fps: 150.1, low: 88 },
    ],
  },
  {
    title: 'FF7 Remake in 4K',
    note: 'Stesse condizioni. Lo schermo della prova è 3440x1440: il gioco riduce il 4K per mostrarlo.',
    rows: [
      { mode: 'Off', render: '3840x2160', fps: 74.6, low: 68.8 },
      { mode: 'Native AA', index: 0, render: '3840x2160', fps: 52.8, low: 49.2 },
      { mode: 'Quality', index: 1, render: '2560x1440', fps: 70.5, low: 65.3 },
      { mode: 'Balanced', index: 2, render: '2259x1271', fps: 74.6, low: 66.4 },
      { mode: 'Performance', index: 3, render: '1920x1080', fps: 79.8, low: 73 },
      { mode: 'Ultra Performance', index: 4, render: '1280x720', fps: 87.3, low: 79.3 },
    ],
  },
];

/** Le sei scelte nel menu di FF7 Remake, con le misure a 1440p. */
export const CHOICES = BENCHES[1]!.rows;
