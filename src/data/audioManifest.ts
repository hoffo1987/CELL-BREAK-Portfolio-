/**
 * Mappa semantica evento -> sample reali in public/audio.
 * Nessun suono è sintetizzato: se il file manca, lo slot resta muto.
 * L'estensione è indicativa: a parità di nome vanno bene .ogg, .opus, .mp3, .wav, .m4a e .flac.
 */
export type SfxId =
  | 'ui_hover'
  | 'ui_click'
  | 'ui_confirm'
  | 'ui_back'
  | 'part_tap'
  | 'impact_cut'
  | 'explode_open'
  | 'explode_close'
  | 'mode_chaos'
  | 'mic_switch'
  | 'paper_slide'
  | 'dial_click'
  | 'crystal_break'
  | 'mask_swap'
  | 'crown_tick'
  | 'moon_fall'
  | 'wire_spark'
  | 'bone_crack'
  | 'lantern_door'
  | 'plate_slide'
  | 'medal_ring'
  | 'bronze_bell'
  | 'wind_gust'
  | 'wood_block'
  | 'glass_clink'
  | 'press_stamp';

export type BgmId = 'main' | 'bsides';

export interface SfxSlot {
  /** Varianti reali, scelte in round-robin senza ripetizioni consecutive. */
  files: string[];
  gain: number;
  /** Variazione casuale di intonazione, in cent (±). */
  detune: number;
  /** Variazione casuale di volume (±). */
  gainJitter: number;
  /** Intervallo minimo tra due riproduzioni, in ms. */
  cooldownMs: number;
  /** true = passa dal PannerNode HRTF alla posizione dell'artefatto o del cursore. */
  spatial: boolean;
  /** Slot da usare se questo non ha nessun file su disco. */
  fallback?: SfxId;
  /** Descrizione del sample atteso (usata nel riepilogo in console). */
  expects: string;
}

const UI = { detune: 20, gainJitter: 0.08, cooldownMs: 30, spatial: false } as const;
const FOLEY = { detune: 45, gainJitter: 0.08, cooldownMs: 40, spatial: true } as const;

export const SFX: Record<SfxId, SfxSlot> = {
  ui_hover: {
    ...UI,
    files: ['/audio/sfx/ui_hover_01.ogg', '/audio/sfx/ui_hover_02.ogg', '/audio/sfx/ui_hover_03.ogg'],
    gain: 0.35,
    expects: 'micro-switch meccanico, 3 varianti',
  },
  ui_click: {
    ...UI,
    files: ['/audio/sfx/ui_click_01.ogg', '/audio/sfx/ui_click_02.ogg'],
    gain: 0.6,
    fallback: 'ui_confirm',
    expects: 'tasto tattile, 2 varianti (opzionale)',
  },
  ui_confirm: { ...UI, files: ['/audio/sfx/ui_confirm.ogg'], gain: 0.7, expects: 'click console deciso' },
  ui_back: { ...UI, files: ['/audio/sfx/ui_back.ogg'], gain: 0.6, expects: 'ritorno, più grave del confirm' },
  part_tap: {
    ...FOLEY,
    files: ['/audio/sfx/part_tap_01.ogg', '/audio/sfx/part_tap_02.ogg', '/audio/sfx/part_tap_03.ogg'],
    gain: 0.65,
    fallback: 'ui_confirm',
    expects: 'colpetto su plastica o metallo, 3 varianti (opzionale)',
  },
  impact_cut: {
    ...UI,
    files: ['/audio/sfx/impact_cut.ogg'],
    gain: 0.9,
    cooldownMs: 90,
    expects: 'taglio anime / sub-hit secco per il cambio progetto',
  },
  explode_open: {
    ...FOLEY,
    files: ['/audio/sfx/explode_open.ogg'],
    gain: 0.8,
    detune: 20,
    expects: 'servomotore o pneumatico in apertura',
  },
  explode_close: {
    ...FOLEY,
    files: ['/audio/sfx/explode_close.ogg'],
    gain: 0.8,
    detune: 20,
    expects: 'servomotore o pneumatico in chiusura',
  },
  mode_chaos: {
    ...UI,
    files: ['/audio/sfx/mode_chaos.ogg'],
    gain: 0.95,
    cooldownMs: 200,
    expects: 'leva pesante o tape glitch per MAIN // B-SIDES',
  },
  // Un gesto per progetto: lo slot è quello di `audio.interactSfxId` in projects.json.
  mic_switch: { ...FOLEY, files: ['/audio/sfx/mic_switch.ogg'], gain: 0.8, expects: 'VOXSHOW: interruttore della spia ON AIR' },
  paper_slide: {
    ...FOLEY,
    files: ['/audio/sfx/paper_slide_01.ogg', '/audio/sfx/paper_slide_02.ogg'],
    gain: 0.55,
    expects: 'foglio di carta che scivola su un altro, 2 varianti (opzionale)',
  },
  dial_click: { ...FOLEY, files: ['/audio/sfx/dial_click.ogg'], gain: 0.75, expects: "VERSUS: scatto della ghiera sulla tacca" },
  crystal_break: { ...FOLEY, files: ['/audio/sfx/crystal_break.ogg'], gain: 0.75, expects: "LAST ONE STANDING: lume di cristallo che si rompe" },
  mask_swap: {
    ...FOLEY,
    files: ['/audio/sfx/mask_swap_01.ogg', '/audio/sfx/mask_swap_02.ogg', '/audio/sfx/mask_swap_03.ogg'],
    gain: 0.8,
    expects: "MOTIVO: la maschera si stacca, vola e si posa sul legno, 3 varianti",
  },
  crown_tick: {
    ...FOLEY,
    files: ['/audio/sfx/crown_tick_01.ogg', '/audio/sfx/crown_tick_02.ogg', '/audio/sfx/crown_tick_03.ogg'],
    gain: 0.75,
    expects: "MOTIVO: un dente della corona, 3 varianti",
  },
  moon_fall: { ...FOLEY, files: ['/audio/sfx/moon_fall.ogg'], gain: 0.95, expects: "MOTIVO: la luna che tocca la corona" },
  wire_spark: { ...FOLEY, files: ['/audio/sfx/wire_spark.ogg'], gain: 0.75, expects: "IL CIRCUITO: scintilla sul filo di rame" },
  bone_crack: { ...FOLEY, files: ['/audio/sfx/bone_crack.ogg'], gain: 0.75, expects: "BEYOND THE FOG: anello che si spezza" },
  lantern_door: { ...FOLEY, files: ['/audio/sfx/lantern_door.ogg'], gain: 0.75, expects: "LANTERNARIA: sportello della lanterna" },
  plate_slide: { ...FOLEY, files: ['/audio/sfx/plate_slide.ogg'], gain: 0.75, expects: "FSR 4: lastra che scorre sulla guida" },
  medal_ring: { ...FOLEY, files: ['/audio/sfx/medal_ring.ogg'], gain: 0.75, expects: "WII U ACHIEVEMENTS: medaglia colpita" },
  // Intonata: niente variazione casuale, altrimenti Mi, Sol e La stonano tra loro.
  bronze_bell: { ...FOLEY, detune: 0, files: ['/audio/sfx/bronze_bell.ogg'], gain: 0.75, expects: "SOLARIS FRACTA: campana di bronzo" },
  wind_gust: { ...FOLEY, files: ['/audio/sfx/wind_gust.ogg'], gain: 0.75, expects: "L'ALBERO AL TRAMONTO: raffica tra le foglie" },
  wood_block: { ...FOLEY, files: ['/audio/sfx/wood_block.ogg'], gain: 0.75, expects: "GARDEN ABOVE THE CLOUDS: blocco di legno" },
  glass_clink: { ...FOLEY, files: ['/audio/sfx/glass_clink.ogg'], gain: 0.75, expects: "PLUS ULTRA: vetro della fiala" },
  press_stamp: { ...FOLEY, files: ['/audio/sfx/press_stamp.ogg'], gain: 0.75, expects: "TODAY SAVER: pressa che scende" },
};

export const BGM: Record<BgmId, { file: string; gain: number; expects: string }> = {
  main: { file: '/audio/bgm/main_theme.ogg', gain: 0.8, expects: 'loop strumentale stylish/arcade' },
  bsides: { file: '/audio/bgm/bsides_theme.ogg', gain: 0.8, expects: 'loop B-Sides / Chaos' },
};

export function isSfxId(value: string): value is SfxId {
  return Object.hasOwn(SFX, value);
}
