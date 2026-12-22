import { useLayoutEffect } from 'react';
import { fitGamut, linearToHex, parseOklch } from '../engine/palette';
import type { ProjectEntry, ThemeOverride } from '../types/project';
import { SQUAD } from './projects';

const hasOklch = CSS.supports('color', 'oklch(0 0 0)');
const hasRelativeColors = CSS.supports('color', 'oklch(from red l c h)');

/** I browser senza OKLCH ricevono lo stesso colore in sRGB. */
const color = (oklch: string): string => (hasOklch ? oklch : linearToHex(fitGamut(parseOklch(oklch), false)));

/** Porta i colori del progetto (o della palette rubata) nelle variabili CSS di un documento, che può essere quello di un'altra finestra. */
export function applyTheme({ documentElement }: Document, project: ProjectEntry, palette: ThemeOverride | null): void {
  const theme = palette ?? project.theme;
  const { style } = documentElement;
  style.setProperty('--accent', hasOklch ? theme.accentOklch : theme.accentHex);
  style.setProperty('--secondary', color(theme.secondaryOklch));
  style.setProperty('--bg', color(theme.bgOklch));
  style.setProperty('--ink', project.theme.inkHex);
  for (const model of SQUAD) style.setProperty(`--${model.id}`, hasOklch ? model.oklch : model.hex);
  // Dove il CSS sa derivarlo da solo, il colore del testo sull'accento non va fissato da qui.
  if (!hasRelativeColors) style.setProperty('--on-accent', parseOklch(theme.accentOklch).l > 0.6 ? '#000' : '#fff');
}

export function useThemeVariables(project: ProjectEntry, palette: ThemeOverride | null): void {
  useLayoutEffect(() => {
    applyTheme(document, project, palette);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color((palette ?? project.theme).bgOklch));
  }, [project, palette]);
}
