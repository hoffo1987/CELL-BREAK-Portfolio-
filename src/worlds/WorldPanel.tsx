import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { detectCapabilities } from '../capabilities/detectCapabilities';
import { useInvokerTarget } from '../components/invoker';
import type { ArtifactControl } from '../engine/artifacts/types';
import type { Dispatch } from '../state/store';
import type { ProjectEntry } from '../types/project';
import { ShotViewer } from './Lightbox';
import { PlainPanel } from './PlainPanel';
import { usePanel } from './panels';
import { FlatContext } from './parts';
import { followCues, followReading, followReveals, type OnRead } from './reading';

/** Tempo lasciato all'uscita del pannello prima di toglierlo dal DOM. */
const EXIT_MS = 700;

interface WorldPanelProps {
  open: boolean;
  project: ProjectEntry;
  controls: readonly ArtifactControl[];
  isFlat: boolean;
  isExploded: boolean;
  dispatch: Dispatch;
  /** Il riquadro lasciato all'oggetto è cambiato: la camera deve riposizionarsi. */
  onLayout(): void;
  /** Dove si sta leggendo: le sezioni marcate con `data-shot`. */
  onRead: OnRead;
  /** Quale cosa della scena si sta indicando: gli elementi marcati con `data-cue`. */
  onCue(name: string | null): void;
  ask: ReactNode;
}

/**
 * Cornice comune dei mondi: occupa tutto lo schermo ma lascia passare il puntatore,
 * così l'oggetto si afferra ovunque il pannello non abbia scritto qualcosa.
 */
export function WorldPanel({ open, project, controls, isFlat, isExploded, dispatch, onLayout, onRead, onCue, ask }: WorldPanelProps) {
  const root = useRef<HTMLElement>(null);
  useInvokerTarget(root, (command) => dispatch({ type: 'drawer', open: command === '--show' ? true : command === '--hide' ? false : undefined }));

  // Acceso già mentre si apre e spento solo a uscita finita: il pannello resta lo stesso elemento per tutta l'animazione.
  const [isShown, setShown] = useState(open);
  if (open && !isShown) setShown(true);
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => setShown(false), EXIT_MS);
    return () => clearTimeout(timer);
  }, [open]);

  const loaded = usePanel(project.artifact, isShown);
  const Panel = loaded === 'missing' ? PlainPanel : loaded;

  /** Il progetto già entrato: prima di lui il pannello è nella posa chiusa, da cui parte l'animazione. */
  const [entered, setEntered] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!open || !Panel) {
      setEntered(null);
      return;
    }
    // Leggere una misura obbliga il browser a registrare la posa chiusa.
    root.current?.getBoundingClientRect();
    setEntered(project.id);
  }, [open, Panel, project]);

  const latest = useRef({ onLayout, onRead, onCue });
  useLayoutEffect(() => {
    latest.current = { onLayout, onRead, onCue };
  });
  useLayoutEffect(() => {
    const element = root.current;
    if (!open || !Panel || !element) return;
    const observer = new ResizeObserver(() => latest.current.onLayout());
    observer.observe(element);
    const opening = element.querySelector('[data-window]');
    if (opening) observer.observe(opening);
    const stops = [() => observer.disconnect(), followCues(element, (name) => latest.current.onCue(name))];
    const scroller = element.querySelector<HTMLElement>('[data-scroll]');
    if (scroller) {
      stops.push(
        followReading(scroller, (marks, progress) => latest.current.onRead(marks, progress)),
        followReveals(scroller, detectCapabilities().reducedMotion),
      );
    }
    return () => stops.forEach((stop) => stop());
  }, [open, Panel, project]);

  useEffect(() => {
    // Il fuoco va sulla parte che scorre: le frecce su e giù funzionano subito.
    if (open) root.current?.querySelector<HTMLElement>('[data-scroll]')?.focus({ preventScroll: true });
  }, [open, Panel, project]);

  return (
    <aside ref={root} id="scheda" className="world" data-world={project.artifact} data-open={open && entered === project.id} aria-label={`Dentro ${project.title}`} inert={!open}>
      {isShown && Panel && (
        <FlatContext value={isFlat}>
          <ShotViewer key={project.id} world={project.artifact}>
            <Panel project={project} controls={controls} isExploded={isExploded} dispatch={dispatch} ask={ask} />
          </ShotViewer>
        </FlatContext>
      )}
    </aside>
  );
}
