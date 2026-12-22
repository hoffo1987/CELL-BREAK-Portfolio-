import { useEffect, useRef } from 'react';
import { leadModel, modelName, shareOf } from '../state/projects';
import type { AiModelId, ProjectEntry } from '../types/project';

interface ProjectRailProps {
  projects: ProjectEntry[];
  activeId: string;
  filter: AiModelId | null;
  onSelect(id: string): void;
  onHover(): void;
}

/** I titoli lunghi si stringono, così la voce attiva non arriva mai sopra l'oggetto. */
const fitStretch = (title: string): number => Math.max(52, Math.min(96, 96 - (title.length - 9) * 7));

/** Menu diagonale: ogni voce arretra lungo l'angolo del taglio, quella attiva esce dal foglio. */
export function ProjectRail({ projects, activeId, filter, onSelect, onHover }: ProjectRailProps) {
  const list = useRef<HTMLUListElement>(null);

  // Su schermi stretti il menu scorre in orizzontale: la voce attiva resta al centro.
  useEffect(() => {
    const track = list.current;
    const item = track?.querySelector<HTMLElement>('[aria-current="true"]')?.closest('li');
    if (!track || !item || track.scrollWidth <= track.clientWidth) return;
    track.scrollTo({ left: item.offsetLeft - (track.clientWidth - item.offsetWidth) / 2, behavior: 'instant' });
  }, [activeId, projects, filter]);

  return (
    <nav className="rail" aria-label="Progetti">
      <ul ref={list} style={{ '--count': projects.length } as React.CSSProperties}>
        {projects.map((project, i) => {
          const isDim = filter !== null && leadModel(project) !== filter;
          return (
            <li key={project.id} style={{ '--i': i, '--fit': `${fitStretch(project.title)}%` } as React.CSSProperties}>
              <button
                type="button"
                className="rail-item"
                aria-current={project.id === activeId}
                data-dim={isDim}
                onClick={() => onSelect(project.id)}
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse') onHover();
                }}
              >
                <span>{project.title}</span>
                {filter && (
                  <span className="rail-share" data-model={filter}>
                    <span className="visually-hidden">{modelName(filter)} </span>
                    {shareOf(project, filter)}%
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
