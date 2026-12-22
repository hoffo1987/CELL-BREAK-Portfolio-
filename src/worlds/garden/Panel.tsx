import { type CSSProperties, useSyncExternalStore } from 'react';
import { ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { KIND_NAMES, SEASON_TINT, SKIES, SNOW, tonesOf } from './colors';
import { getMoment, HOUR_COMMAND, HOURS, onMoment, SEASON_COMMAND, SEASONS, setMoment } from './state';
import './panel.css';

/**
 * GARDEN ABOVE THE CLOUDS: la scheda è una nuvola di cubi al bordo del giardino, e prende il colore dell'ora.
 * I comandi stanno sulla lastra di vetro dell'originale; al posto delle schermate ci sono i suoi dati, da premere.
 */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const { season, hour } = useSyncExternalStore(onMoment, getMoment);
  const isLive = controls.length > 0;
  /** Con il 3D passa dall'oggetto, che ha anche il suono; senza, cambia solo la luce della pagina. */
  const goTo = (nextSeason: number | null, nextHour: number | null): void => {
    if (!isLive) {
      setMoment({ season: SEASONS[nextSeason ?? SEASONS.indexOf(season)]!, hour: HOURS[nextHour ?? HOURS.indexOf(hour)]! });
      return;
    }
    if (nextSeason !== null) dispatch({ type: 'control', id: `${SEASON_COMMAND}${nextSeason}`, phase: 'down' });
    if (nextHour !== null) dispatch({ type: 'control', id: `${HOUR_COMMAND}${nextHour}`, phase: 'down' });
  };
  const lift = controls.find((control) => control.id === 'guglia');

  return (
    <div className="gd" data-hour={hour} data-season={season} data-exploded={isExploded}>
      <div className="gd-window" data-window />
      <div className="gd-cloud" aria-hidden="true" />
      <ExitButton dispatch={dispatch} className="gd-exit gd-glass">
        Esci
      </ExitButton>

      <div className="gd-page" data-scroll tabIndex={-1}>
        <article>
          <header className="gd-head">
            <h2>{inTitleCase(project.title)}</h2>
            <p>{project.kind}</p>
          </header>
          <p className="gd-lede">{project.summary}</p>
          <p className="gd-status">
            {project.status}. {project.period}.
          </p>

          {isExploded && (
            <ol className="gd-floors">
              {project.explodedCallouts.map((callout) => (
                <li key={callout.partId}>
                  <strong>{callout.label}</strong> {callout.detail}
                </li>
              ))}
            </ol>
          )}

          <figure className="gd-skies">
            <table>
              <caption>I sedici giardini, da premere</caption>
              <thead>
                <tr>
                  <td />
                  {HOURS.map((name) => (
                    <th key={name} scope="col">
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SEASONS.map((row, s) => (
                  <tr key={row}>
                    <th scope="row">{row}</th>
                    {HOURS.map((column, h) => (
                      <td key={column}>
                        <button type="button" aria-label={`${row}, ${column}`} aria-pressed={row === season && column === hour} style={skyOf(s, h)} onClick={() => goTo(s, h)}>
                          <span />
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </figure>

          <dl className="gd-facts">
            {project.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>

          <section className="gd-features">
            <h3>Cosa c'è nell'originale</h3>
            <dl>
              {project.features.map((feature) => (
                <div key={feature.title}>
                  <dt>{feature.title}</dt>
                  <dd>{feature.text}</dd>
                </div>
              ))}
            </dl>
          </section>

          <figure className="gd-chart">
            <figcaption>La cartella dei cubi: una colonna per ogni tipo, una riga per ogni stagione.</figcaption>
            <div>
              {SEASONS.map((row, s) => (
                <button key={row} type="button" aria-pressed={row === season} onClick={() => goTo(s, null)}>
                  <span>{row}</span>
                  <Swatches season={s} />
                </button>
              ))}
            </div>
          </figure>

          <section className="gd-stories">
            <h3>Com'è fatto</h3>
            {project.stories.map((story) => (
              <p key={story}>{story}</p>
            ))}
            <p className="gd-aside">{project.aside}</p>
          </section>

          <section className="gd-end">
            <h3>Chi e con che cosa</h3>
            <dl>
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>
            <p>{project.stack.join(', ')}.</p>
            <h3>Cosa manca</h3>
            <ul>
              {project.limits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
            <Links project={project} />
          </section>
        </article>
        {ask}
        <Pager project={project} dispatch={dispatch} />
      </div>

      {isLive && (
        <div className="gd-dock gd-glass">
          <Choice label="Stagione" names={SEASONS} current={season} onPick={(i) => goTo(i, null)} />
          <Choice label="Ora del giorno" names={HOURS} current={hour} onPick={(i) => goTo(null, i)} />
          <div className="gd-hands">
            {lift && (
              <button type="button" onClick={() => dispatch({ type: 'control', id: lift.id, phase: 'down' })}>
                {lift.label}
              </button>
            )}
            <button type="button" aria-pressed={isExploded} onClick={() => dispatch({ type: 'explode' })}>
              {isExploded ? 'Ricomponi' : 'Smonta'}
            </button>
          </div>
        </div>
      )}

      {isExploded && (
        <ul className="gd-tags" aria-hidden="true">
          {project.explodedCallouts.map((callout, i) => (
            <li key={callout.partId} style={{ '--x': `var(--px${i})`, '--y': `var(--py${i})`, '--row': i - 2 } as CSSProperties}>
              <strong>{callout.label}</strong>
              <span>{callout.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface ChoiceProps {
  label: string;
  names: readonly string[];
  current: string;
  onPick(index: number): void;
}

function Choice({ label, names, current, onPick }: ChoiceProps) {
  return (
    <div className="gd-choice" role="group" aria-label={label}>
      {names.map((name, i) => (
        <button key={name} type="button" aria-pressed={name === current} onClick={() => onPick(i)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** I 52 tipi di cubo in una stagione: ogni colonna mostra le prime tinte della sua tavolozza. */
function Swatches({ season }: { season: number }) {
  return (
    <svg viewBox={`0 0 ${KIND_NAMES.length} 3`} preserveAspectRatio="none" shapeRendering="crispEdges" aria-hidden="true">
      {KIND_NAMES.flatMap((name, x) => {
        const tones = tonesOf(name, season);
        return [0, 1, 2].map((y) => <rect key={`${name}${y}`} x={x} y={y} width="1" height="1" fill={`#${tones[y % tones.length]!}`} />);
      })}
    </svg>
  );
}

/** Il cielo di quell'ora, tinto dalla stagione, con davanti un cubo di ciliegio. */
function skyOf(season: number, hour: number): CSSProperties {
  const sky = SKIES[hour]!;
  const { tint, amount } = SEASON_TINT[season]!;
  const leaf = `#${season === 3 ? SNOW[0]! : tonesOf('ciliegioRosa', season)[0]!}`;
  const weight = Math.round(amount * (hour === 3 ? 12 : 100));
  return { '--top': sky.top, '--low': `color-mix(in srgb, ${sky.horizon}, ${tint} ${weight}%)`, '--leaf': leaf } as CSSProperties;
}

/** I dati hanno il titolo tutto maiuscolo; con le grazie si legge meglio come nella pagina originale. */
const inTitleCase = (title: string): string => title.toLowerCase().replace(/(^|\s)(?!the\b)\p{L}/gu, (letter) => letter.toUpperCase());
