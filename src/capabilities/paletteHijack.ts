import { detectCapabilities } from './detectCapabilities';

/** Chrome restituisce #rrggbb, altri motori rgb(...) o rgba(...): si normalizza tutto a esadecimale. */
function toHex(color: string): string | null {
  if (/^#[\da-f]{6}$/i.test(color)) return color.toUpperCase();
  const channels = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color);
  if (!channels) return null;
  return `#${channels
    .slice(1, 4)
    .map((channel) => Math.round(Number(channel)).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();
}

/** Contagocce su tutto il desktop. Da quel pixel `themeFromHex` ricava accento, ombre, sfondo e rim HDR in OKLCH. */
export const paletteHijack = {
  get isSupported(): boolean {
    return detectCapabilities().eyeDropper;
  },

  /** null se chi usa il contagocce annulla con Esc. */
  async pick(): Promise<string | null> {
    if (!window.EyeDropper) return null;
    try {
      const { sRGBHex } = await new window.EyeDropper().open();
      return toHex(sRGBHex);
    } catch {
      return null;
    }
  },
};
