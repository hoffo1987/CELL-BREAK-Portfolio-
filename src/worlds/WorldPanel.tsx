import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { detectCapabilities } from '../capabilities/detectCapabilities';
import { useInvokerTarget } from '../components/invoker';
import type { ArtifactControl } from '../engine/artifacts/types';
import type { Dispatch } from '../state/store';
import type { ProjectEntry } from '../types/project';
import { ShotViewer } from './Lightbox';
import { PlainPanel } from './PlainPanel';
import { usePanel } from './panels';
import { ExitButton, FlatContext } from './parts';
import { followCues, followReading, followReveals, type OnRead } from './reading';

/** Tempo lasciato all'uscita del pannello prima di toglierlo dal DOM. */
const EXIT_MS = 700;
/** Quanto può durare la corsa fino ai nomi dei pezzi: chi ricompone prima non ha ancora letto altro. */
const RUN_MS = 900;

interface WorldPanelProps {
  open: boolean;
  /** Sotto le impostazioni aperte. */
  isMute: boolean;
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
export function WorldPanel({ open, isMute, project, controls, isFlat, isExploded, dispatch, onLayout, onRead, onCue, ask }: WorldPanelProps) {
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

  /** Dove si sta leggendo, e da dove la scheda è partita per mostrare i nomi dei pezzi. */
  const reading = useRef(0);
  const left = useRef<{ scroller: HTMLElement; width: number; from: number; to: number; at: number } | null>(null);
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
      const onScroll = (): void => void (reading.current = scroller.scrollTop);
      /** Ciò che cambia man mano che si legge: riceve `--letto`, da 0 a 1, anche senza 3D. */
      const gauge = element.querySelector<HTMLElement>('[data-letto]');
      onScroll();
      scroller.addEventListener('scroll', onScroll, { passive: true });
      stops.push(
        () => scroller.removeEventListener('scroll', onScroll),
        followReading(scroller, (marks, progress) => {
          gauge?.style.setProperty('--letto', progress.toFixed(3));
          latest.current.onRead(marks, progress);
        }),
        followReveals(scroller, detectCapabilities().reducedMotion),
      );
    }
    return () => stops.forEach((stop) => stop());
  }, [open, Panel, project]);

  useEffect(() => {
    // Il fuoco va sulla parte che scorre: le frecce su e giù funzionano subito.
    if (open) root.current?.querySelector<HTMLElement>('[data-scroll]')?.focus({ preventScroll: true });
  }, [open, Panel, project]);

  // Smontando l'oggetto la scheda corre ai nomi dei pezzi (`data-pieces`). Ricomponendolo torna dov'era, se intanto non si è letto altro.
  const wasExploded = useRef(isExploded);
  useEffect(() => {
    const isChanged = wasExploded.current !== isExploded;
    wasExploded.current = isExploded;
    const scroller = root.current?.querySelector<HTMLElement>('[data-scroll]');
    const trip = left.current;
    left.current = null;
    if (!open || !isChanged || !scroller) return;
    const behavior = detectCapabilities().reducedMotion ? 'instant' : 'smooth';
    if (isExploded) {
      const pieces = scroller.querySelector<HTMLElement>('[data-pieces]');
      // Dove i nomi stanno già accanto ai pezzi, nella scena, l'elenco è nascosto e la scheda resta ferma.
      if (!pieces?.getClientRects().length) return;
      const margin = parseFloat(getComputedStyle(pieces).scrollMarginTop) + (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
      const top = scroller.scrollTop + pieces.getBoundingClientRect().top - scroller.getBoundingClientRect().top - margin;
      const to = Math.max(0, Math.min(top, scroller.scrollHeight - scroller.clientHeight));
      left.current = { scroller, width: scroller.clientWidth, from: reading.current, to, at: performance.now() };
      scroller.scrollTo({ top: to, behavior });
      // Se intanto si è girato il telefono, la strada di ritorno è quella di un'altra impaginazione.
    } else if (trip?.scroller === scroller && trip.width === scroller.clientWidth) {
      // Un elenco in fondo, andandosene, accorcia la scheda: ci si ritrova alla nuova fine.
      const end = Math.min(trip.to, scroller.scrollHeight - scroller.clientHeight);
      const isThere = Math.abs(scroller.scrollTop - end) < scroller.clientHeight * 0.6;
      if (isThere || performance.now() - trip.at < RUN_MS) scroller.scrollTo({ top: trip.from, behavior });
    }
  }, [open, isExploded]);

  return (
    <aside ref={root} id="scheda" className="world" data-world={project.artifact} data-open={open && entered === project.id} aria-label={`Dentro ${project.title}`} inert={!open || isMute}>
      {open && !Panel && (
        <div className="w-wait">
          <ExitButton dispatch={dispatch} className="btn">
            Esci
          </ExitButton>
          <p role="status">Scarico la scheda</p>
        </div>
      )}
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
