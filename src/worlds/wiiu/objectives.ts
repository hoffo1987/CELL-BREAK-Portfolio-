/** Cinque obiettivi veri del catalogo, scelti tra quelli il cui motivo di riserva non è legato alla saga. */

export type Tier = 'bronzo' | 'argento' | 'oro';
export type Motif = 'faro' | 'carta' | 'foglia' | 'casa' | 'chiave';

export interface Objective {
  motif: Motif;
  tier: Tier;
  title: string;
  points: number;
  /** Indirizzo in memoria e bit controllato: base del salvataggio 0x145B7B80 più lo scarto di WindWakerProgression.cs. */
  address: string;
  mask: number;
  /** Per chi chiede più di un bit: quanti sono già accesi, sull'etichetta accanto alle caselle e nel cartellino. */
  others?: { label: string; note: string };
}

export const OBJECTIVES: readonly Objective[] = [
  { motif: 'foglia', tier: 'bronzo', title: 'Il primo volo', points: 5, address: '145B7BD7', mask: 0x01 },
  { motif: 'casa', tier: 'argento', title: 'Una villa tutta mia', points: 10, address: '145B81C0', mask: 0x08 },
  { motif: 'chiave', tier: 'bronzo', title: 'Una seconda possibilità', points: 5, address: '145B81B2', mask: 0x08 },
  // L'altro bit sta nel byte prima.
  {
    motif: 'faro',
    tier: 'bronzo',
    title: 'Un faro nella notte',
    points: 10,
    address: '145B81C0',
    mask: 0x02,
    others: { label: '+1 acceso', note: "Qui i bit sono due. L'altro è già acceso: alza il secondo." },
  },
  // L'ultimo dei 49 settori della carta.
  {
    motif: 'carta',
    tier: 'oro',
    title: 'Il mare non ha segreti',
    points: 25,
    address: '145B7CB4',
    mask: 0x01,
    others: { label: '+48 accesi', note: "Qui i bit sono 49, uno per settore del mare. Gli altri 48 sono già accesi: alza l'ultimo." },
  },
];

/** Dove sta la levetta: 0 = il bit più a sinistra. */
export const cellOf = (mask: number): number => 7 - Math.log2(mask);

/** Quanto resta a schermo la notifica, come in Notification.cs. */
export const TOAST_SECONDS = 5.6;

/** Ciò che il mondo legge dall'oggetto. Lo tiene aggiornato `createWiiU`, in `root.userData.wiiu`. */
export interface MedalState {
  objective: Objective;
  /** Fase del mare, in secondi di moto: ferma durante i controlli. */
  sea: number;
  /** 0 = mare fermo, 1 = moto normale, di più con la manovella. */
  swell: number;
  /** Conferme arrivate, 0-3. */
  checks: number;
  isUnlocked: boolean;
  /** Secondi dallo sblocco, -1 se la notifica non è in corso. */
  toast: number;
}

/** Ciò che la scheda dice della medaglia: lo pubblica `createWiiU` quando cambia, lo legge `Panel`. */
export interface MedalNews {
  objective: Objective;
  isUnlocked: boolean;
  /** La notifica è a schermo: il cartellino le lascia il posto. */
  isNoticeUp: boolean;
}

let news: MedalNews = { objective: OBJECTIVES[0]!, isUnlocked: false, isNoticeUp: false };
const readers = new Set<() => void>();

export const readNews = (): MedalNews => news;
export function followNews(reader: () => void): () => void {
  readers.add(reader);
  return () => readers.delete(reader);
}
export function tellNews(next: MedalNews): void {
  news = next;
  for (const reader of readers) reader();
}
