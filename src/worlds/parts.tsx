import { createContext, type ReactNode, use, useEffect, useRef } from 'react';
import { invokerProps } from '../components/invoker';
import { piecesLabel } from '../components/pieces';
import type { ArtifactControl } from '../engine/artifacts/types';
import { neighbours } from '../state/projects';
import type { Dispatch } from '../state/store';
import type { ProjectEntry } from '../types/project';

/**
 * Pezzi senza stile: struttura, accessibilità e comportamento sono uguali in ogni mondo,
 * l'aspetto lo decide il CSS del mondo.
 */

/** Torna alla base cel shading. */
export function ExitButton({ dispatch, children, className = 'w-exit' }: { dispatch: Dispatch; children: ReactNode; className?: string }) {
  return (
    <button type="button" className={className} {...invokerProps('scheda', '--hide', () => dispatch({ type: 'drawer', open: false }))}>
      {children}
    </button>
  );
}

/** Da un mondo all'altro senza ripassare dalla base. */
export function Pager({ project, dispatch }: { project: ProjectEntry; dispatch: Dispatch }) {
  const { previous, next } = neighbours(project);
  if (previous === project) return null;
  return (
    <nav className="w-pager" aria-label="Altri progetti">
      <button type="button" onClick={() => dispatch({ type: 'step', direction: -1 })}>
        <small>Prima</small> {previous.title}
      </button>
      <button type="button" onClick={() => dispatch({ type: 'step', direction: 1 })}>
        <small>Dopo</small> {next.title}
      </button>
    </nav>
  );
}

/** true = il mondo si legge senza 3D. Lo dice la cornice comune. */
export const FlatContext = createContext(false);

/** Apre e chiude i pezzi. A cambiare è il nome: dire anche «premuto» lo contraddirebbe, e chi lo disegna acceso usa `data-on`. */
export function PiecesButton({ isExploded, dispatch, className }: { isExploded: boolean; dispatch: Dispatch; className?: string }) {
  return (
    <button type="button" className={className} data-on={isExploded} onClick={() => dispatch({ type: 'explode' })}>
      {piecesLabel(use(FlatContext), isExploded)}
    </button>
  );
}

/** Comandi fisici dell'oggetto, più l'apertura dei pezzi. */
export function Controls({ controls, isExploded, dispatch }: { controls: readonly ArtifactControl[]; isExploded: boolean; dispatch: Dispatch }) {
  return (
    <div className="w-controls">
      {controls.map((control) => (
        <ControlButton key={control.id} control={control} dispatch={dispatch} className="w-key" />
      ))}
      <PiecesButton className="w-key" isExploded={isExploded} dispatch={dispatch} />
    </div>
  );
}

export function Links({ project }: { project: ProjectEntry }) {
  if (project.links.length === 0) return null;
  return (
    <p className="w-links">
      {project.links.map((link) => (
        <a key={link.url} href={link.url} target="_blank" rel="noreferrer">
          {link.label}
        </a>
      ))}
    </p>
  );
}

/** Quanto dura, in ms, una pressione fatta con un semplice clic. */
const TAP_HOLD = 600;

/** Stesso comando dell'oggetto 3D, raggiungibile da tastiera, touch e lettore di schermo. */
export function ControlButton({ control, dispatch, className = 'btn' }: { control: ArtifactControl; dispatch: Dispatch; className?: string }) {
  const send = (phase: 'down' | 'up'): void => dispatch({ type: 'control', id: control.id, phase });
  /** Il gesto ha già mandato il suo `down`: il clic che lo segue non deve ripeterlo. */
  const isHandled = useRef(false);
  const release = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(release.current), []);
  if (control.kind !== 'hold') {
    return (
      <button type="button" className={className} aria-pressed={control.isOn} title={control.kind === 'drag-y' ? 'Sposta di un quarto' : undefined} onClick={() => send('down')}>
        {control.label}
      </button>
    );
  }
  const isPressKey = (key: string): boolean => key === ' ' || key === 'Enter';
  return (
    <button
      type="button"
      className={className}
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
