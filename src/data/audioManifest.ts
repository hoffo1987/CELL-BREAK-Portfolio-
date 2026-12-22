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
  | 'crt_switch'
  | 'crt_hit'
  | 'mic_switch'
  | 'mic_fader'
  | 'deck_eject'
  | 'deck_insert'
  | 'pcb_relay'
  | 'tape_clunk';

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
  crt_switch: { ...FOLEY, files: ['/audio/sfx/crt_switch.ogg'], gain: 0.75, expects: 'tasto canale del CRT' },
  crt_hit: { ...FOLEY, files: ['/audio/sfx/crt_hit.ogg'], gain: 1, expects: 'colpo su lamiera del case' },
  mic_switch: { ...FOLEY, files: ['/audio/sfx/mic_switch.ogg'], gain: 0.8, expects: 'interruttore ON AIR' },
  mic_fader: {
    ...FOLEY,
    files: ['/audio/sfx/mic_fader.ogg'],
    gain: 0.45,
    cooldownMs: 70,
    expects: 'scatto di fader del mixer (opzionale)',
  },
  deck_eject: { ...FOLEY, files: ['/audio/sfx/deck_eject.ogg'], gain: 0.9, expects: 'espulsione a molla della cartuccia' },
  deck_insert: {
    ...FOLEY,
    files: ['/audio/sfx/deck_insert.ogg'],
    gain: 0.85,
    fallback: 'deck_eject',
    expects: 'inserimento della cartuccia (opzionale)',
  },
  pcb_relay: { ...FOLEY, files: ['/audio/sfx/pcb_relay.ogg'], gain: 0.8, expects: 'scatto secco di un relè' },
  tape_clunk: { ...FOLEY, files: ['/audio/sfx/tape_clunk.ogg'], gain: 0.85, expects: 'tasto meccanico del mangianastri' },
};

export const BGM: Record<BgmId, { file: string; gain: number; expects: string }> = {
  main: { file: '/audio/bgm/main_theme.ogg', gain: 0.8, expects: 'loop strumentale stylish/arcade' },
  bsides: { file: '/audio/bgm/bsides_theme.ogg', gain: 0.8, expects: 'loop B-Sides / Chaos' },
};

export function isSfxId(value: string): value is SfxId {
  return Object.hasOwn(SFX, value);
}
