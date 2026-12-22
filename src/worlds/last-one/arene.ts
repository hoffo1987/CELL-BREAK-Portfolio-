import type * as THREE from 'three/webgpu';

/** Le arene del gioco con la loro tinta (`src/data-themes.js`). La prima voce è la home: nessuna arena, tinta 162. */
export const ARENE: readonly { nome: string; tinta: number }[] = [
  { nome: 'Isola del marchio', tinta: 162 },
  { nome: 'Arena Classica', tinta: 38 },
  { nome: 'Reame Incantato', tinta: 275 },
  { nome: 'Stazione Orbitale', tinta: 190 },
  { nome: 'Città degli Infetti', tinta: 95 },
  { nome: 'Isola Battle Royale', tinta: 210 },
  { nome: 'Villa Maledetta', tinta: 350 },
  { nome: 'Terre Desolate', tinta: 25 },
  { nome: 'Liceo Spietato', tinta: 330 },
  { nome: 'Ufficio Open Space', tinta: 160 },
  // La decima si riconosce solo dalla forma.
  { nome: 'Decima arena', tinta: 305 },
];
/** Come con «Gioca subito» nel gioco, dalla home si finisce in un'arena vera: il mondo si apre in questa. */
export const PRIMA_ARENA = 1;

/** Lo stato della partita: lo scrive l'oggetto, lo leggono il mondo e il pannello. Sta in `rig.root.userData.partita`. */
export interface Partita {
  /** 1 = acceso, 0 = spento, uno per lume. */
  vivi: Float32Array;
  inPiedi: number;
  /** Indice in `ARENE`. */
  arena: number;
  /** Forza del vento 0-1 e strada che ha fatto. */
  folata: number;
  corsa: number;
  tempo: number;
  /** L'arena scelta, in toni di grigio e trasparenza. */
  stampa: THREE.Texture;
  inMondo: boolean;
  entra(): void;
  ricomincia(): void;
}

const hsl = (h: number, s: number, l: number): string => {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const canale = (n: number): string => {
    const k = (n + h / 30) % 12;
    return Math.round((l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${canale(0)}${canale(8)}${canale(4)}`;
};

export type Tono = 'nero' | 'scuro' | 'tinta' | 'chiaro' | 'carta' | 'cielo';

/** La formula di `tavolozza()` nel gioco: una tinta sola, giorno e notte sono due stampe della stessa lastra. */
export function tavolozza(h: number): Record<'giorno' | 'notte', Record<Tono, string>> {
  return {
    giorno: { nero: '#0a0a0c', scuro: hsl(h, 88, 25), tinta: hsl(h, 92, 54), chiaro: hsl(h, 96, 74), carta: '#f7f5f0', cielo: hsl(h, 92, 54) },
    notte: { nero: '#0a0a0c', scuro: hsl(h, 78, 9), tinta: hsl(h, 82, 29), chiaro: hsl(h, 78, 49), carta: hsl(h, 38, 72), cielo: hsl(h, 62, 6) },
  };
}

export const coloreArena = (arena: number, tono: Tono): string => tavolozza(ARENE[arena]!.tinta).giorno[tono];
