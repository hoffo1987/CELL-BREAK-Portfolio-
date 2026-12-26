import { opfsStore, type Preferences } from '../capabilities/opfsStore';
import type { MixerLevels, RenderQuality, ThemeOverride } from '../types/project';
import { type AppState, store } from './store';

const QUALITIES: readonly RenderQuality[] = ['auto', 'sharp', 'performance'];
const SAVE_DELAY = 400;

const isLevel = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1;

function isLevels(value: Partial<MixerLevels> | undefined): value is MixerLevels {
  return isLevel(value?.master) && isLevel(value.sfx) && isLevel(value.bgm);
}

function isPalette(value: ThemeOverride | null | undefined): value is ThemeOverride {
  return (
    /^#[\da-f]{6}$/i.test(value?.accentHex ?? '') &&
    [value?.accentOklch, value?.secondaryOklch, value?.bgOklch].every((color) => /^oklch\([\d. ]+\)$/.test(color ?? '')) &&
    value?.hdrRimRgb?.length === 3 &&
    value.hdrRimRgb.every(Number.isFinite)
  );
}

/** Il file può venire da una versione vecchia del sito: passa solo ciò che ha la forma giusta. */
function readable(saved: Partial<Preferences>): Partial<AppState> {
  const patch: Partial<AppState> = {};
  if (isLevels(saved.levels)) patch.levels = saved.levels;
  if (typeof saved.muted === 'boolean') patch.muted = saved.muted;
  if (typeof saved.music === 'boolean') patch.music = saved.music;
  if (typeof saved.hotkeys === 'boolean') patch.hotkeys = saved.hotkeys;
  patch.hasCut = saved.hasCut === true;
  if (typeof saved.flat === 'boolean') patch.flat = saved.flat;
  if (saved.quality && QUALITIES.includes(saved.quality)) patch.quality = saved.quality;
  if (isPalette(saved.palette)) patch.palette = saved.palette;
  return patch;
}

const pick = ({ levels, muted, music, hotkeys, hasCut, flat, quality, palette }: AppState): Preferences => ({ levels, muted, music, hotkeys, hasCut, flat, quality, palette });

/**
 * Carica le preferenze e poi salva ogni cambiamento. `apply` riceve solo i valori validi.
 * Restituisce la funzione che interrompe il salvataggio.
 */
export function syncPreferences(apply: (patch: Partial<AppState>) => void): () => void {
  let isStopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe = (): void => undefined;

  void opfsStore.readPreferences().then((saved) => {
    if (isStopped) return;
    apply(readable(saved));
    let last = pick(store.get());
    // Se il 3D non parte, si ferma o non si scarica, Flat Mode è un ripiego: si salva l'ultima scelta vera.
    let flat = typeof saved.flat === 'boolean' ? saved.flat : false;
    unsubscribe = store.subscribe(() => {
      const state = store.get();
      if (state.stage !== 'failed' && !state.isMissing) flat = state.flat;
      const next = { ...pick(state), flat };
      const isSame = (Object.keys(next) as (keyof Preferences)[]).every((key) => next[key] === last[key]);
      if (isSame) return;
      last = next;
      clearTimeout(timer);
      timer = setTimeout(() => void opfsStore.writePreferences(next), SAVE_DELAY);
    });
  });
  return () => {
    isStopped = true;
    unsubscribe();
  };
}
