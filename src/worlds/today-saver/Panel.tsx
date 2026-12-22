import './panel.css';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';

/** TODAY SAVER: la scheda è l'etichetta di lavorazione che accompagna i fogli sul tavolo luminoso. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  return (
    <>
      <div className="ts-window" data-window />
      <header className="ts-bar">
        <ExitButton dispatch={dispatch} className="ts-exit">
          Esci
        </ExitButton>
        <p>{project.status}</p>
      </header>

      <div className="ts-desk" data-scroll tabIndex={-1}>
        <article className="ts-label">
          <header className="ts-head">
            <h2 data-text={project.title}>{project.title}</h2>
            <p>{project.kind}</p>
          </header>

          <dl className="ts-form">
            <div>
              <dt>Data</dt>
              <dd>{project.period}</dd>
            </div>
            {project.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>

          <p className="ts-lede">{project.summary}</p>

          <Proof />

          <section>
            <h3>Lavorazioni</h3>
            <ul className="ts-jobs">
              {project.features.map((feature) => (
                <li key={feature.title}>
                  <h4>{feature.title}</h4>
                  <p>{feature.text}</p>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h3>Note di lavorazione</h3>
            <div className="ts-notes">
              {project.stories.map((story) => (
                <p key={story}>{story}</p>
              ))}
            </div>
          </section>

          <p className="ts-aside">{project.aside}</p>

          <section>
            <h3>Chi e con cosa</h3>
            <dl className="ts-form ts-people">
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
              <div>
                <dt>Strumenti</dt>
                <dd>{project.stack.join(', ')}</dd>
              </div>
            </dl>
          </section>

          <section>
            <h3>Da sapere</h3>
            <ul className="ts-limits">
              {project.limits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
          </section>
          <Links project={project} />
          <div className="ts-wedge" aria-hidden="true" />
        </article>
        {ask}
        <Pager project={project} dispatch={dispatch} />
        {isExploded && (
          <section className="ts-parts" aria-label="I pezzi della pressa">
            <dl>
              {project.explodedCallouts.map((part) => (
                <div key={part.partId}>
                  <dt>{part.label}</dt>
                  <dd>{part.detail}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </div>

      <div className="ts-keys">
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
  );
}

/** Le forme esatte dell'icona dell'app, un livello per foglio. */
const GROUND = 'M0 0h48v48H0z';
const LEVELS = [GROUND, 'M9 37h30v5H9z', 'M21 8h6v17h-6z', 'M13 25h22L24 36z'];

/** La prova di stampa: i livelli restano separati, in fila sulla scacchiera della trasparenza. Interi sembrerebbero un tasto. */
function Proof() {
  return (
    <figure className="ts-proof">
      <svg viewBox="0 0 176 68" aria-hidden="true">
        {LEVELS.map((level, i) => (
          <g key={level} transform={`matrix(.8 .24 0 1 ${20 + i * 33} ${3 + i})`}>
            <path className="ts-film" d={GROUND} />
            <path d={level} />
          </g>
        ))}
      </svg>
      <figcaption>I livelli dell'icona dell'app, uno per foglio: fondo, vassoio, asta, punta.</figcaption>
    </figure>
  );
}
