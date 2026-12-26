import { useLayoutEffect } from 'react';
import { fitGamut, formatOklch, linearToHex, parseOklch, recede } from '../engine/palette';
import type { ProjectEntry, ThemeOverride } from '../types/project';

const hasOklch = CSS.supports('color', 'oklch(0 0 0)');
const hasRelativeColors = CSS.supports('color', 'oklch(from red l c h)');

/** I browser senza OKLCH ricevono lo stesso colore in sRGB. */
const color = (oklch: string): string => (hasOklch ? oklch : linearToHex(fitGamut(parseOklch(oklch), false)));

/** L'accento di un progetto e il colore che ci si legge sopra, per un pezzo di pagina che parla di lui mentre in scena c'è altro. */
export function accentOf({ theme }: ProjectEntry): { '--accent': string; '--on-accent': string } {
  return { '--accent': hasOklch ? theme.accentOklch : theme.accentHex, '--on-accent': parseOklch(theme.accentOklch).l > 0.6 ? '#000' : '#fff' };
}

/** Porta i colori del progetto (o della palette rubata) nelle variabili CSS di un documento, che può essere quello di un'altra finestra. */
export function applyTheme({ documentElement }: Document, project: ProjectEntry, palette: ThemeOverride | null): void {
  const theme = palette ?? project.theme;
  const { style } = documentElement;
  style.setProperty('--accent', hasOklch ? theme.accentOklch : theme.accentHex);
  style.setProperty('--secondary', color(theme.secondaryOklch));
  // Le tinte del titolo quando arretra: sul palco 3D le calcola `TitleRig` con la stessa regola.
  style.setProperty('--far', color(formatOklch(recede(parseOklch(theme.accentOklch)))));
  style.setProperty('--far-secondary', color(formatOklch(recede(parseOklch(theme.secondaryOklch)))));
  style.setProperty('--bg', color(theme.bgOklch));
  style.setProperty('--ink', project.theme.inkHex);
  // Dove il CSS sa derivarlo da solo, il colore del testo sull'accento non va fissato da qui.
  if (!hasRelativeColors) style.setProperty('--on-accent', parseOklch(theme.accentOklch).l > 0.6 ? '#000' : '#fff');
}

/** Lo stesso colore di `--paper`, per la barra del browser: lì le variabili CSS non arrivano. */
export const PAPER = '#f0ece4';

/** `ground`: che colore ha il bordo alto della pagina quando non è il palco. Sui telefoni la barra del browser gli va dietro. */
export function useThemeVariables(project: ProjectEntry, palette: ThemeOverride | null, ground?: string): void {
  useLayoutEffect(() => applyTheme(document, project, palette), [project, palette]);
  useLayoutEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ground ?? color((palette ?? project.theme).bgOklch));
  }, [project, palette, ground]);
}
