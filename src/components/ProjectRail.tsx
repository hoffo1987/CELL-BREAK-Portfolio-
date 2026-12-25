import { useEffect, useRef } from 'react';
import type { ProjectEntry } from '../types/project';

interface ProjectRailProps {
  projects: ProjectEntry[];
  activeId: string;
  onSelect(id: string): void;
  onHover(): void;
}

/** I titoli lunghi si stringono, così la voce attiva non arriva mai sopra l'oggetto. */
const fitStretch = (title: string): number => Math.max(52, Math.min(96, 96 - (title.length - 9) * 7));

/** Menu diagonale: ogni voce arretra lungo l'angolo del taglio, quella attiva esce dal foglio. */
export function ProjectRail({ projects, activeId, onSelect, onHover }: ProjectRailProps) {
  const list = useRef<HTMLUListElement>(null);

  // Su schermi stretti il menu scorre in orizzontale: la voce attiva resta al centro.
  useEffect(() => {
    const track = list.current;
    const item = track?.querySelector<HTMLElement>('[aria-current="true"]')?.closest('li');
    if (!track || !item || track.scrollWidth <= track.clientWidth) return;
    track.scrollTo({ left: item.offsetLeft - (track.clientWidth - item.offsetWidth) / 2, behavior: 'instant' });
  }, [activeId, projects]);

  return (
    <nav className="rail" aria-label="Progetti">
      <ul ref={list} style={{ '--count': projects.length } as React.CSSProperties}>
        {projects.map((project, i) => (
          <li key={project.id} style={{ '--i': i, '--fit': `${fitStretch(project.title)}%` } as React.CSSProperties}>
            <button
              type="button"
              className="rail-item"
              aria-current={project.id === activeId}
              onClick={() => onSelect(project.id)}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') onHover();
              }}
            >
              <b aria-hidden="true">{String(i + 1).padStart(2, '0')}</b>
              <span>{project.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
