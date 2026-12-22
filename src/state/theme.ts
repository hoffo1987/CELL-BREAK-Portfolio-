import { useLayoutEffect } from 'react';
import type { ProjectEntry, ThemeOverride } from '../types/project';

/** Porta i colori del progetto (o della palette rubata) nelle variabili CSS della pagina. */
export function useThemeVariables(project: ProjectEntry, palette: ThemeOverride | null): void {
  const theme = palette ?? project.theme;
  const { inkHex } = project.theme;
  useLayoutEffect(() => {
    const { style } = document.documentElement;
    style.setProperty('--accent', theme.accentOklch);
    style.setProperty('--secondary', theme.secondaryOklch);
    style.setProperty('--bg', theme.bgOklch);
    style.setProperty('--ink', inkHex);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.bgOklch);
  }, [theme, inkHex]);
}
