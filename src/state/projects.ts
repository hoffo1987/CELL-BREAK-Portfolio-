import data from '../data/projects.json';
import type { AiModelId, PortfolioMode, ProjectEntry, ProjectsFile } from '../types/project';

/** Unico punto di lettura di projects.json: tutto il sito deriva da qui. */
export const { squad: SQUAD, projects: PROJECTS } = data as unknown as ProjectsFile;

const byId = new Map(PROJECTS.map((project) => [project.id, project]));

export function projectById(id: string): ProjectEntry {
  return byId.get(id) ?? PROJECTS[0]!;
}

/** MAIN mostra solo il lato serio. B-SIDES apre con i suoi pezzi e ricommenta anche gli altri. */
export function railProjects(mode: PortfolioMode): ProjectEntry[] {
  const main = PROJECTS.filter((project) => project.mode === 'main');
  if (mode === 'main') return main;
  return [...PROJECTS.filter((project) => project.mode === 'bsides'), ...main];
}

export function shareOf(project: ProjectEntry, model: AiModelId): number {
  return project.aiSquad.find((entry) => entry.model === model)?.share ?? 0;
}

/** Il modello con la quota più alta: è lui che "guida" il progetto quando si filtra. */
export function leadModel(project: ProjectEntry): AiModelId {
  return project.aiSquad.reduce((best, entry) => (entry.share > best.share ? entry : best)).model;
}

export function modelName(id: AiModelId): string {
  return SQUAD.find((model) => model.id === id)?.name ?? id;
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
  history.replaceState(null, '', url);
}
