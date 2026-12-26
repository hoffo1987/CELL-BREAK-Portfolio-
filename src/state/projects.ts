import data from '../data/projects.json';
import type { PortfolioMode, ProjectEntry, ProjectsFile } from '../types/project';

/** Unico punto di lettura di projects.json: tutto il sito deriva da qui. Le schermate prendono già l'indirizzo giusto anche se il sito sta in una sottocartella. */
export const PROJECTS: readonly ProjectEntry[] = (data as unknown as ProjectsFile).projects.map((project) => ({
  ...project,
  shots: project.shots.map((shot) => ({ ...shot, src: `${import.meta.env.BASE_URL}${shot.src.replace(/^\//, '')}` })),
}));

const byId = new Map(PROJECTS.map((project) => [project.id, project]));

export function projectById(id: string): ProjectEntry {
  return byId.get(id) ?? PROJECTS[0]!;
}

/** Ogni lato ha i suoi progetti. */
export function railProjects(mode: PortfolioMode): ProjectEntry[] {
  return PROJECTS.filter((project) => project.mode === mode);
}

/** Il progetto prima e quello dopo sullo stesso lato, in giro continuo. */
export function neighbours(project: ProjectEntry): { previous: ProjectEntry; next: ProjectEntry } {
  const list = railProjects(project.mode);
  const index = list.indexOf(project);
  return { previous: list[(index - 1 + list.length) % list.length]!, next: list[(index + 1) % list.length]! };
}

/** Riconosce sia /#voxshow sia /projects/voxshow. */
export function projectFromUrl(): ProjectEntry | null {
  const fromPath = /\/projects\/([^/]+)\/?$/.exec(location.pathname)?.[1];
  const raw = location.hash.slice(1) || fromPath || '';
  let slug = raw;
  try {
    slug = decodeURIComponent(raw);
  } catch {
    // Indirizzo con un % spaiato: si confronta il testo così com'è.
  }
  return PROJECTS.find((project) => project.slug === slug || project.id === slug) ?? null;
}

export function writeProjectUrl(project: ProjectEntry): void {
  const path = /^(.*)\/projects\/[^/]+\/?$/.exec(location.pathname);
  const url = path ? `${path[1]}/projects/${project.slug}${location.search}` : `${location.pathname}${location.search}#${project.slug}`;
  // Lo stato della voce serve al tasto Indietro: qui cambia solo l'indirizzo.
  history.replaceState(history.state, '', url);
}
