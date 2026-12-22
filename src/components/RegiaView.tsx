import { useEffect, useRef, useState } from 'react';
import { connectDeck, type DeckSnapshot } from '../state/deckLink';
import { modelName, projectById, railProjects, shareOf, SQUAD } from '../state/projects';
import { useShortcuts } from '../state/shortcuts';
import type { Dispatch } from '../state/store';
import { useThemeVariables } from '../state/theme';
import { DeckDevices } from './DeckDevices';
import { MiniPlayer } from './MiniPlayer';
import { ModeSwitch } from './ModeSwitch';
import { ControlButton } from './ProjectDrawer';
import { TelemetryDeck } from './TelemetryDeck';

/** `?view=deck`: telemetria, mixer e comandi del palco che gira in un'altra finestra. */
export function RegiaView() {
  const [snapshot, setSnapshot] = useState<DeckSnapshot | null>(null);
  const [isDismissed, setDismissed] = useState(false);
  const link = useRef<ReturnType<typeof connectDeck> | null>(null);
  const dispatch = useRef<Dispatch>((command) => link.current?.dispatch(command)).current;
  useShortcuts(dispatch, { isStage: false });

  useEffect(() => {
    document.title = 'Regia | CELL-BREAK';
    if (isDismissed) {
      // Le finestre aperte a mano dal browser non si possono chiudere da codice: resta il messaggio qui sotto.
      window.close();
      return;
    }
    const connection = connectDeck(new URLSearchParams(location.search).get('host'), setSnapshot, () => {
      setSnapshot(null);
      setDismissed(true);
    });
    link.current = connection;
    return () => connection.close();
  }, [isDismissed]);

  if (snapshot) return <RegiaDeck snapshot={snapshot} dispatch={dispatch} />;
  return (
    <main className="regia-wait">
      <h1>{isDismissed ? 'Regia chiusa' : 'Cerco il palco'}</h1>
      <p>
        {isDismissed
          ? 'Il palco è tornato ai suoi comandi. Puoi chiudere questa finestra.'
          : 'Tieni aperto CELL-BREAK in un’altra finestra di questo browser: la regia si collega da sola.'}
      </p>
      {isDismissed && (
        <button type="button" className="btn" onClick={() => setDismissed(false)}>
          Ricollega
        </button>
      )}
      <a className="btn is-accent" href={import.meta.env.BASE_URL}>
        Apri il palco qui
      </a>
    </main>
  );
}

function RegiaDeck({ snapshot, dispatch }: { snapshot: DeckSnapshot; dispatch: Dispatch }) {
  const { mode, filter, exploded, drawerOpen, controls, flat } = snapshot;
  const project = projectById(snapshot.projectId);
  useThemeVariables(project, snapshot.palette);
  const pressable = flat ? [] : controls.filter((control) => control.kind !== 'drag-y');

  return (
    <main className="regia">
      <TelemetryDeck snapshot={snapshot} dispatch={dispatch} title="Regia">
        <DeckDevices snapshot={snapshot} dispatch={dispatch} isRemote />
      </TelemetryDeck>
      <div className="regia-main">
        <header className="regia-top">
          <div>
            <h1>{project.title}</h1>
            <p lang="en">{project.subtitle}</p>
          </div>
          <ModeSwitch mode={mode} onToggle={() => dispatch({ type: 'mode' })} />
        </header>

        <section aria-label="Progetti" className="regia-grid">
          {railProjects(mode).map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="regia-card"
              aria-current={entry.id === project.id}
              style={{ '--card': entry.theme.accentOklch } as React.CSSProperties}
              onClick={() => dispatch({ type: 'open', id: entry.id })}
            >
              <img src={`${import.meta.env.BASE_URL}posters/${entry.artifact}.webp`} alt="" width="1280" height="1280" />
              <span>{entry.title}</span>
            </button>
          ))}
        </section>

        <section aria-labelledby="regia-palco">
          <h2 id="regia-palco">Sul palco</h2>
          <div className="regia-row">
            <button type="button" className="btn is-accent" aria-pressed={exploded} onClick={() => dispatch({ type: 'explode' })}>
              {exploded ? 'Ricomponi' : 'Esplodi'}
            </button>
            <button type="button" className="btn" aria-pressed={drawerOpen} onClick={() => dispatch({ type: 'drawer' })}>
              {drawerOpen ? 'Chiudi scheda' : 'Apri scheda'}
            </button>
            {pressable.map((control) => (
              <ControlButton key={control.id} control={control} dispatch={dispatch} />
            ))}
          </div>
        </section>

        <section aria-labelledby="regia-squadra">
          <h2 id="regia-squadra">Chi mettere in luce</h2>
          <div className="regia-row">
            {SQUAD.map((model) => (
              <button
                key={model.id}
                type="button"
                className="btn"
                data-model={model.id}
                aria-pressed={filter === model.id}
                onClick={() => dispatch({ type: 'filter', model: filter === model.id ? null : model.id })}
              >
                {modelName(model.id)} {shareOf(project, model.id)}%
              </button>
            ))}
          </div>
        </section>

        <MiniPlayer snapshot={snapshot} dispatch={dispatch} />
      </div>
    </main>
  );
}
