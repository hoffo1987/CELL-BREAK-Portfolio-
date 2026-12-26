import { useEffect, useRef } from 'react';
import { accentOf } from '../state/theme';
import type { ProjectEntry } from '../types/project';

interface ProjectRailProps {
  projects: ProjectEntry[];
  activeId: string;
  /** Sotto le impostazioni aperte. */
  isMute: boolean;
  onSelect(id: string): void;
  onHover(): void;
  /** Qualcuno ci si è fermato sopra, o lo sta premendo: probabilmente lo sceglierà. */
  onIntent(id: string): void;
}

/** Millisecondi di sosta oltre i quali un passaggio del mouse diventa un'intenzione. */
const DWELL = 90;

const PRINTS = `${import.meta.env.BASE_URL}stages/`;

/** Il ritaglio di un progetto: il suo set stampato e l'oggetto che esce dalla cornice. Si vede al passaggio e col fuoco (components.css). */
function Clipping({ project }: { project: ProjectEntry }) {
  const print = (part: string): string => `url("${PRINTS}${project.artifact}-${part}.webp")`;
  return (
    <span className="rail-clipping" aria-hidden="true" style={{ ...accentOf(project), '--set': print('panel'), '--figure': print('figure') } as React.CSSProperties}>
      <i />
      <em>{project.kind}</em>
    </span>
  );
}

/** I titoli lunghi si stringono, così la voce attiva non arriva mai sopra l'oggetto. */
const fitStretch = (title: string): number => Math.max(52, Math.min(96, 96 - (title.length - 9) * 7));

/** Menu diagonale: ogni voce arretra lungo l'angolo del taglio, quella attiva esce dal foglio. */
export function ProjectRail({ projects, activeId, isMute, onSelect, onHover, onIntent }: ProjectRailProps) {
  const list = useRef<HTMLUListElement>(null);
  const dwell = useRef(0);

  // Su schermi stretti il menu scorre in orizzontale: la voce attiva resta al centro, anche quando arriva il font o si gira il telefono.
  useEffect(() => {
    const track = list.current!;
    let isCurrent = true;
    const center = (): void => {
      const item = track.querySelector<HTMLElement>('[aria-current="true"]')?.closest('li');
      if (!isCurrent || !item || track.scrollWidth <= track.clientWidth) return;
      track.scrollTo({ left: item.offsetLeft - (track.clientWidth - item.offsetWidth) / 2, behavior: 'instant' });
    };
    center();
    void document.fonts.ready.then(center);
    const observer = new ResizeObserver(center);
    observer.observe(track);
    return () => {
      isCurrent = false;
      observer.disconnect();
    };
  }, [activeId, projects]);

  return (
    <nav className="rail" aria-label="Progetti" inert={isMute}>
      {/* Con la chiave, cambiando lato la striscia rifà la sua entrata. */}
      <ul ref={list} key={projects[0]?.mode} style={{ '--count': projects.length } as React.CSSProperties}>
        {projects.map((project, i) => (
          <li key={project.id} style={{ '--i': i, '--fit': `${fitStretch(project.title)}%` } as React.CSSProperties}>
            <button
              type="button"
              className="rail-item"
              aria-current={project.id === activeId}
              onClick={() => onSelect(project.id)}
              onPointerEnter={(event) => {
                if (event.pointerType !== 'mouse') return;
                onHover();
                clearTimeout(dwell.current);
                dwell.current = window.setTimeout(() => onIntent(project.id), DWELL);
              }}
              onPointerLeave={() => clearTimeout(dwell.current)}
              onPointerDown={() => onIntent(project.id)}
              onFocus={() => onIntent(project.id)}
            >
              <b aria-hidden="true">{String(i + 1).padStart(2, '0')}</b>
              <span>{project.title}</span>
            </button>
            {project.id !== activeId && <Clipping project={project} />}
          </li>
        ))}
      </ul>
    </nav>
  );
}
