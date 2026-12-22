import type { SfxId } from '../../data/audioManifest';
import type { SlotName } from '../../engine/palette';

/** Quattro effetti presi da tre poteri della mod: ghiaccio e fuoco sono le due metà dello stesso. Li leggono l'oggetto, la tavola e la scheda. */
export interface Power {
  name: string;
  /** Tinta originale della mod: l'unico colore della tavola. */
  hex: string;
  /** La stessa tinta nella base. */
  slot: SlotName;
  /** Rumore stampato, inventato qui: piccolo durante la carica, grande allo scoppio. */
  hum: string;
  bang: string;
  sfx: { id: SfxId; rate: number };
  /** Il costo, come lo mostra la mod. */
  gauge: string;
  /** Icona a pixel, 11x11. */
  icon: readonly string[];
}

export const POWERS: readonly Power[] = [
  {
    name: 'Elettricità',
    hex: '#FFE600',
    slot: 'accent',
    hum: 'BZZ',
    bang: 'KRZAK',
    sfx: { id: 'wire_spark', rate: 1 },
    gauge: 'Voltaggio',
    icon: ['.......##..', '......##...', '.....##....', '....##.....', '...######..', '.....###...', '.....##....', '....##.....', '...##......', '..##.......', '..#........'],
  },
  {
    name: 'Ghiaccio',
    hex: '#6CE5FF',
    slot: 'tint2',
    hum: 'KRI',
    bang: 'KRISH',
    sfx: { id: 'crystal_break', rate: 1 },
    gauge: 'Temperatura',
    icon: ['.....#.....', '....##.....', '....##...#.', '.#..###..#.', '.#..###.##.', '.##.###.##.', '.##.###.##.', '.##.######.', '.#########.', '###########', '###########'],
  },
  {
    name: 'Fuoco',
    hex: '#FF5500',
    slot: 'tint1',
    hum: 'FFF',
    bang: 'VWAMP',
    sfx: { id: 'wind_gust', rate: 0.8 },
    gauge: 'Temperatura',
    icon: ['.....#.....', '.....##....', '....###....', '...####.#..', '..#####.##.', '.##.######.', '.##..#####.', '.##...####.', '.##...###..', '..##..##...', '...####....'],
  },
  {
    name: 'Gravità',
    hex: '#FF85C8',
    slot: 'tint3',
    hum: 'MMM',
    bang: 'DOMM',
    sfx: { id: 'bronze_bell', rate: 0.6 },
    gauge: 'Peso sostenuto',
    icon: ['..####.....', '..#..#.....', '..#..#..##.', '..####..##.', '...........', '.#..####...', '....#..#..#', '....#..#...', '....####...', '...........', '.#########.'],
  },
];

/** Stato della fiala, scritto dall'oggetto in `root.userData.plus` e letto dalla tavola. */
export interface VialState {
  power: number;
  /** 0-1. */
  charge: number;
  /** La seconda barra: scende in ritardo, come nella mod. */
  ghost: number;
  /** Secondi dallo scoppio, -1 se non sta scoppiando. */
  burst: number;
  /** 0-1: quanto si sta agitando. */
  shake: number;
}

/** Durata dello scoppio: un attimo per aprirsi, poi il fermo immagine. */
export const BURST_OPEN = 0.09;
export const BURST_HOLD = 1.35;
export const BURST_END = 1.75;

/** tan(12°), l'inclinazione dei pannelli della mod: tutto ciò che disegna a schermo pende così. */
export const SLANT = 0.2126;
