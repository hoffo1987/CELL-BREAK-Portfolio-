import './panel.css';
import type { CSSProperties } from 'react';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { type Bench, BENCHES } from './bench';
import { MODES } from './diorama';

const WINDOW = { w: 3440, h: 1369 };
const style = (values: Record<`--${string}`, number>): CSSProperties => values as CSSProperties;

/** Una striscia per frase: in verticale ne resta solo una. */
const strips = (text: string) => text.split(/(?<=\.) /).map((sentence) => <span key={sentence}>{sentence} </span>);

/** FSR 4: la scheda è la sovrimpressione che si legge mentre si prova il gioco. Ogni riga ha la sua striscia scura. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  return (
    <>
      <div className="fs4-window" data-window />
      <header className="fs4-hud">
        <Readout />
      </header>
      <ExitButton dispatch={dispatch} className="fs4-exit">
        Esci
      </ExitButton>
      <div className="fs4-keys">
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
      {/* Senza 3D non c'è niente da muovere: dell'invito resta l'avvertenza. */}
      <p className="fs4-hint">{strips(project.interactiveHint).slice(controls.length > 0 ? 0 : -1)}</p>
      {/* Acceso l'interruttore, la nota lascia il posto al difetto vero: è il primo dei tre raccontati sotto. */}
      <p className="fs4-hint fs4-ghost">{strips(project.stories[0]!).slice(0, 2)}</p>

      <div className="fs4-scroll" data-scroll tabIndex={-1}>
        <header className="fs4-title">
          <h2 data-text={project.title}>{project.title}</h2>
          <p>
            <span>{project.kind}</span>
          </p>
          <p>
            <span>{project.status}</span>
          </p>
          <p>
            <span>{project.period}</span>
          </p>
        </header>
        <p className="fs4-lede">
          <span>{project.summary}</span>
        </p>

        <dl className="fs4-facts">
          {project.facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>

        <section>
          <h3>Le misure</h3>
          {BENCHES.map((bench) => (
            <BenchTable key={bench.title} bench={bench} />
          ))}
          <p className="fs4-aside">
            <span>{project.aside}</span>
          </p>
        </section>

        <section>
          <h3>Cosa fa</h3>
          <dl className="fs4-features">
            {project.features.map((feature) => (
              <div key={feature.title}>
                <dt>{feature.title}</dt>
                <dd>{feature.text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section>
          <h3>Tre difetti veri</h3>
          <ul className="fs4-log">
            {project.stories.map((story) => (
              <li key={story}>
                <span>{story}</span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h3>Cosa manca</h3>
          <ul className="fs4-log fs4-limits">
            {project.limits.map((limit) => (
              <li key={limit}>
                <span>{limit}</span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h3>Chi ha fatto cosa</h3>
          <dl className="fs4-features">
            {project.credits.map((credit) => (
              <div key={credit.who}>
                <dt>{credit.who}</dt>
                <dd>{credit.did}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section>
          <h3>Strumenti</h3>
          <ul className="fs4-stack">
            {project.stack.map((tool) => (
              <li key={tool}>{tool}</li>
            ))}
          </ul>
        </section>

        <Links project={project} />
        {ask}
        <Pager project={project} dispatch={dispatch} />
      </div>
    </>
  );
}

/** La riga che la mod scrive nella schermata F3 di Minecraft, per la modalità scelta, e le fasi raccolte dallo schermo. */
function Readout() {
  return (
    <>
      <p className="fs4-line">
        <span className="fs4-reel" aria-hidden="true">
          <span>
            {MODES.map((mode) => (
              <span key={mode.code}>
                <em>FSR 4.1.2: </em>
                {Math.round(WINDOW.w / mode.ratio)}x{Math.round(WINDOW.h / mode.ratio)} {'->'} {WINDOW.w}x{WINDOW.h} <b>({mode.code})</b>
              </span>
            ))}
          </span>
        </span>
      </p>
      <p className="fs4-line fs4-phase" aria-hidden="true">
        <span>
          <i /> <b />
        </span>
      </p>
    </>
  );
}

function BenchTable({ bench }: { bench: Bench }) {
  const top = Math.max(...bench.rows.map((row) => row.fps));
  const hasLow = bench.rows.some((row) => row.low !== undefined);
  const show = (value: number): string => value.toLocaleString('it-IT', { minimumFractionDigits: hasLow ? 1 : 0 });
  return (
    <table className="fs4-bench">
      <caption>
        <strong>{bench.title}</strong> <span>{bench.note}</span>
      </caption>
      <thead>
        <tr>
          <th scope="col">Modalità</th>
          <th scope="col">Disegna a</th>
          <th scope="col">fps</th>
          {hasLow && <th scope="col">1% low</th>}
        </tr>
      </thead>
      <tbody>
        {bench.rows.map((row) => (
          <tr key={row.mode} data-off={row.index === undefined || undefined} style={style({ '--i': row.index ?? 9, '--long': row.fps / top, '--px': row.index === undefined ? 1 : MODES[row.index]!.ratio })}>
            <th scope="row">{row.mode}</th>
            <td>{row.render}</td>
            <td>{show(row.fps)}</td>
            {hasLow && <td>{row.low !== undefined && show(row.low)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
