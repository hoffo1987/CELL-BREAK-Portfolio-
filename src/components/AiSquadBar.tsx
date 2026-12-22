import { shareOf, SQUAD } from '../state/projects';
import type { AiModelId, ProjectEntry } from '../types/project';

interface AiSquadBarProps {
  project: ProjectEntry;
  filter: AiModelId | null;
  onFilter(model: AiModelId | null): void;
  onHover(): void;
}

/** Quanto ha lavorato ogni modello su questo progetto. Premuto, diventa un filtro su menu e callout. */
export function AiSquadBar({ project, filter, onFilter, onHover }: AiSquadBarProps) {
  return (
    <div className="squad" role="group" aria-label="Squadra AI: filtra per modello">
      {SQUAD.map((model) => {
        const share = shareOf(project, model.id);
        return (
          <button
            key={model.id}
            type="button"
            className="squad-chip"
            data-model={model.id}
            aria-pressed={filter === model.id}
            title={`Filtra ${model.name} (${model.key})`}
            style={{ '--share': `${share}%` } as React.CSSProperties}
            onClick={() => onFilter(filter === model.id ? null : model.id)}
            onPointerEnter={(event) => {
              if (event.pointerType === 'mouse') onHover();
            }}
          >
            <span>{model.name}</span>
            <b>{share}%</b>
            <i />
          </button>
        );
      })}
    </div>
  );
}
