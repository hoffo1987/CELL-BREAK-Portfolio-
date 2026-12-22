import { ExternalLink, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import type { ArtifactControl } from '../engine/artifacts/types';
import { modelName } from '../state/projects';
import type { Dispatch } from '../state/store';
import type { AiModelId, PortfolioMode, ProjectEntry, ProjectStatus } from '../types/project';
import { invokerProps, useInvokerTarget } from './invoker';

const STATUS: Record<ProjectStatus, string> = {
  SHIPPED: 'Pubblicato',
  IN_DEV: 'In sviluppo',
  PROTOTYPE: 'Prototipo',
  EXPERIMENT: 'Esperimento',
};

const monthFormat = new Intl.DateTimeFormat('it', { month: 'long', year: 'numeric', timeZone: 'UTC' });

interface ProjectDrawerProps {
  open: boolean;
  project: ProjectEntry;
  mode: PortfolioMode;
  filter: AiModelId | null;
  controls: readonly ArtifactControl[];
  dispatch: Dispatch;
  /** "Ask the Build": terminale locale se il browser ha un modello, altrimenti note statiche. */
  children: ReactNode;
}

/** Scheda tecnica: la scena resta viva a sinistra, i comandi dell'oggetto sono anche qui. */
export function ProjectDrawer({ open, project, mode, filter, controls, dispatch, children }: ProjectDrawerProps) {
  const panel = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useInvokerTarget(panel, (command) => dispatch({ type: 'drawer', open: command === '--show' ? true : command === '--hide' ? false : undefined }));

  useEffect(() => {
    // Il fuoco va sulla parte che scorre: le frecce su e giù funzionano subito.
    if (open) scroll.current?.focus({ preventScroll: true });
    else panel.current?.querySelector('video')?.pause();
  }, [open]);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [project]);

  const { videoUrl, repoUrl, liveUrl } = project.media ?? {};

  return (
    <aside ref={panel} id="scheda" className="drawer on-paper" aria-label={`Scheda di ${project.title}`} inert={!open}>
      <div className="drawer-bar">
        <button type="button" className="btn btn-icon" aria-label="Chiudi scheda" {...invokerProps('scheda', '--hide', () => dispatch({ type: 'drawer', open: false }))}>
          <X aria-hidden="true" />
        </button>
        <p className="drawer-status">
          <b>{STATUS[project.status]}</b>
          <time dateTime={project.yearMonth}>{monthFormat.format(new Date(`${project.yearMonth}-01T00:00:00Z`))}</time>
        </p>
      </div>
      <div ref={scroll} className="drawer-scroll" tabIndex={-1}>
        <header>
          <h2>{project.title}</h2>
          <p lang="en">{project.subtitle}</p>
        </header>

        {mode === 'bsides' && <p className="chaos-quote">{project.chaosComment}</p>}
        <p className="drawer-lede">{project.summary}</p>

        <dl className="metrics">
          {project.metrics.slice(0, 4).map((metric) => (
            <div key={metric.label}>
              <dt>{metric.label}</dt>
              <dd>{metric.value}</dd>
            </div>
          ))}
        </dl>

        {controls.length > 0 && (
          <section aria-labelledby="scheda-comandi">
            <h3 id="scheda-comandi">Prova l’oggetto</h3>
            <p className="drawer-note">{project.interactiveHint}</p>
            <div className="drawer-row">
              {controls.map((control) => (
                <ControlButton key={control.id} control={control} dispatch={dispatch} />
              ))}
            </div>
          </section>
        )}

        <section aria-labelledby="scheda-squadra">
          <h3 id="scheda-squadra">Chi ha fatto cosa</h3>
          <ul className="loadout">
            {project.aiSquad.map((entry) => (
              <li key={entry.model} data-model={entry.model} data-dim={filter !== null && filter !== entry.model}>
                <div className="loadout-share">{entry.share}%</div>
                <h4>
                  {modelName(entry.model)}, <span>{entry.role}</span>
                </h4>
                <div className="loadout-bar" aria-hidden="true">
                  {Array.from({ length: 20 }, (_, i) => (
                    <i key={i} data-on={i < Math.round(entry.share / 5)} />
                  ))}
                </div>
                <p>{entry.highlight}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="scheda-stack">
          <h3 id="scheda-stack">Costruito con</h3>
          <ul className="tags">
            {project.stack.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        {videoUrl && (
          <section aria-labelledby="scheda-video">
            <h3 id="scheda-video">Guardalo in azione</h3>
            <video src={videoUrl} controls playsInline preload="metadata" aria-label={`Video di ${project.title}`} />
          </section>
        )}
        {(liveUrl || repoUrl) && (
          <div className="drawer-row">
            {liveUrl && (
              <a className="btn is-accent" href={liveUrl} target="_blank" rel="noreferrer">
                Apri il progetto <ExternalLink aria-hidden="true" />
              </a>
            )}
            {repoUrl && (
              <a className="btn" href={repoUrl} target="_blank" rel="noreferrer">
                Leggi il codice <ExternalLink aria-hidden="true" />
              </a>
            )}
          </div>
        )}

        {children}
      </div>
    </aside>
  );
}

/** Quanto dura, in ms, una pressione fatta con un semplice clic. */
const TAP_HOLD = 600;

/** Stesso comando dell'oggetto 3D, raggiungibile da tastiera, touch e lettore di schermo. */
export function ControlButton({ control, dispatch }: { control: ArtifactControl; dispatch: Dispatch }) {
  const send = (phase: 'down' | 'up'): void => dispatch({ type: 'control', id: control.id, phase });
  /** Il gesto ha già mandato il suo `down`: il clic che lo segue non deve ripeterlo. */
  const isHandled = useRef(false);
  const release = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(release.current), []);
  if (control.kind !== 'hold') {
    return (
      <button type="button" className="btn" title={control.kind === 'drag-y' ? 'Alza di un quarto' : undefined} onClick={() => send('down')}>
        {control.label}
      </button>
    );
  }
  const isPressKey = (key: string): boolean => key === ' ' || key === 'Enter';
  return (
    <button
      type="button"
      className="btn"
      title="Tieni premuto"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        isHandled.current = true;
        send('down');
      }}
      onPointerUp={() => send('up')}
      onPointerCancel={() => send('up')}
      onKeyDown={(event) => {
        if (!isPressKey(event.key) || event.repeat) return;
        isHandled.current = true;
        send('down');
      }}
      onClick={() => {
        // Le tecnologie assistive mandano solo il clic: vale una pressione breve.
        if (!isHandled.current) {
          send('down');
          clearTimeout(release.current);
          release.current = setTimeout(() => send('up'), TAP_HOLD);
        }
        isHandled.current = false;
      }}
      onKeyUp={(event) => {
        if (isPressKey(event.key)) send('up');
      }}
      onBlur={() => send('up')}
      onContextMenu={(event) => event.preventDefault()}
    >
      {control.label}
    </button>
  );
}

/** Versione senza modello locale: gli appunti di costruzione, pezzo per pezzo. */
export function BuildNotes({ project }: { project: ProjectEntry }) {
  return (
    <section aria-labelledby="scheda-note">
      <h3 id="scheda-note">Dentro l’oggetto</h3>
      <dl className="build-notes">
        {project.explodedCallouts.map((callout) => (
          <div key={callout.partId} data-model={callout.owner}>
            <dt>
              {callout.label} <span>{modelName(callout.owner)}</span>
            </dt>
            <dd>{callout.detail}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
