import './panel.css';
import './comandi.css';
import type { CSSProperties } from 'react';
import { CueWord } from '../cues';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { useSignal } from './segnali';
import { Esplosa, LAVORAZIONI, Timbro } from './tavole';

/**
 * TODAY SAVER: la scheda è il foglio tecnico che accompagna le pellicole sul tavolo luminoso. Ha le sue quote, le sue tabelle
 * e una figura per ogni lavorazione; prende la luce del banco, e in fondo la pressa ci mette il timbro.
 */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  // Non solo in Flat Mode: il banco manca anche finché il suo mondo si prepara, o se non arriva.
  const isBenchHere = useSignal('--banco') > 0.5;
  const isFlat = controls.length === 0 || !isBenchHere;
  return (
    <>
      <div className="ts-window" data-window />
      <header className="ts-bar">
        <ExitButton dispatch={dispatch} className="ts-exit">
          Esci
        </ExitButton>
      </header>

      <div className="ts-desk" data-scroll tabIndex={-1}>
        <article className="ts-label">
          <span className="ts-riga" aria-hidden="true" />
          <header className="ts-head" data-shot="">
            <h2 data-text={project.title}>{project.title}</h2>
            <p>{project.kind}</p>
          </header>

          <dl className="ts-form ts-dati" data-reveal>
            <div>
              <dt>Data</dt>
              <dd>{project.period}</dd>
            </div>
            <div>
              <dt>Stato</dt>
              <dd>{project.status}</dd>
            </div>
            {controls.length > 0 && (
              <div>
                <dt>Uso</dt>
                <dd>{project.interactiveHint}</dd>
              </div>
            )}
            {project.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>
                  {fact.value}
                  <Tratti value={fact.value} />
                </dd>
              </div>
            ))}
          </dl>
          <p className="ts-scala" aria-hidden="true">
            Ogni trattino vale uno.
          </p>

          <p className="ts-lede">{project.summary}</p>

          <Esplosa />

          <section>
            <h3>Lavorazioni</h3>
            <ul className="ts-jobs">
              {project.features.map((feature, i) => {
                const { shot, Tavola } = LAVORAZIONI[i]!;
                return (
                  <li key={feature.title} data-shot={shot}>
                    <h4>{feature.title}</h4>
                    <p>{feature.text}</p>
                    <Tavola project={project} isFlat={isFlat} />
                  </li>
                );
              })}
            </ul>
          </section>

          <section data-shot="maniglia">
            <h3>Note di lavorazione</h3>
            <div className="ts-notes">
              {project.stories.map((story, i) => (
                <p key={story} data-reveal>
                  <Segno kind={i} />
                  <Detto text={story} />
                </p>
              ))}
            </div>
          </section>

          <p className="ts-aside" data-reveal>
            {project.aside}
          </p>

          <section data-shot="crocini">
            <h3>Chi e con cosa</h3>
            <dl className="ts-form ts-people">
              {project.credits.map((credit) => (
                <div key={credit.who} data-cue={credit.who.toLowerCase()}>
                  <dt>
                    <CueWord className="ts-cue">{credit.who}</CueWord>
                  </dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
              <div>
                <dt>Strumenti</dt>
                <dd>
                  <ul className="ts-tools" data-reveal>
                    {project.stack.map((tool) => (
                      <li key={tool}>{tool}</li>
                    ))}
                  </ul>
                </dd>
              </div>
            </dl>
          </section>

          <section data-shot="">
            <h3>Da sapere</h3>
            <ul className="ts-limits">
              {project.limits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
          </section>
          <Links project={project} />
          <footer className="ts-foot">
            <span className="ts-wedge" aria-hidden="true" />
            <Timbro date={project.period} isFlat={isFlat} />
          </footer>
        </article>
        {ask}
        <Pager project={project} dispatch={dispatch} />
        {isExploded && (
          <>
            {/* Sui telefoni la distinta sta in fondo al foglio e la scheda corre fin qui. Dove è già in vista, questo segno non c'è. */}
            <span className="ts-meta" data-pieces />
            <section className="ts-parts" aria-label="I pezzi della pressa">
              <dl>
                {project.explodedCallouts.map((part) => (
                  <div key={part.partId} data-cue={part.partId}>
                    <dt>
                      <CueWord className="ts-cue">{part.label}</CueWord>
                    </dt>
                    <dd>{part.detail}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </>
        )}
      </div>

      <div className="ts-keys">
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
  );
}

/** Lo stesso numero, contato: un trattino per ogni unità, in righe tutte piene. Zero è una casella vuota. */
function Tratti({ value }: { value: string }) {
  const count = Number(value.match(/\d+(?=\D*$)/)?.[0] ?? 0);
  if (count === 0) return <i className="ts-tratti" data-empty aria-hidden="true" />;
  const across = [51, 50].find((n) => count % n === 0) ?? count;
  return <i className="ts-tratti" style={{ '--col': across, '--row': count / across } as CSSProperties} aria-hidden="true" />;
}

/** Ciò che l'app dice con parole sue sta in un riquadro, come un messaggio di Android. */
function Detto({ text }: { text: string }) {
  const [before, said] = text.split(/[«»]/);
  return (
    <span>
      {before}
      {said && <q>{said}</q>}
    </span>
  );
}

/** Un segno per ogni nota: il collegamento fermo al bottone, la pellicola cifrata, la fila con un pezzo che non passa. */
function Segno({ kind }: { kind: number }) {
  return (
    <svg className="ts-segno" viewBox="0 0 72 48" aria-hidden="true">
      {kind === 0 && (
        <>
          <path className="ts-tratto" pathLength="1" d="M4 24H46" />
          <path className="ts-pieno" d="M38 16 50 24 38 32z" />
          <path className="ts-fermo" d="M56 8V40" />
        </>
      )}
      {kind === 1 && (
        <>
          <path className="ts-tratto" pathLength="1" d="M4 8H50V40H4z" />
          <path className="ts-fitto" d="M12 40 44 8M4 34 30 8M4 20 16 8M26 40 50 16M40 40 50 30" />
          <path className="ts-fermo" d="M60 8V40" />
        </>
      )}
      {kind === 2 && (
        <>
          <path className="ts-pieno" d="M4 16h12v16H4zM20 16h12v16H20z" />
          <path className="ts-guasto" d="M36 16h12v16H36z" />
          <path className="ts-tratto" pathLength="1" d="M52.8 16.8h14v14.4h-14z" />
        </>
      )}
    </svg>
  );
}
