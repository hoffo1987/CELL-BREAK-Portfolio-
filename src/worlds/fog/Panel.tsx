import './panel.css';
import { type CSSProperties, useEffect, useRef } from 'react';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { RICUCI } from './luna';

/**
 * BEYOND THE FOG: la scheda è una pagina strappata del diario che si trova nel gioco, con i suoi disegni.
 * Sopra la Luna sta la barra di pietra della mod: `--anelli` la svuota a ogni rintocco.
 */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const pezzi = useRef<HTMLHeadingElement>(null);
  const eraSmontata = useRef(isExploded);
  // Smontando la Luna la pagina scorre fino ai nomi dei pezzi.
  useEffect(() => {
    if (isExploded && !eraSmontata.current) {
      const isRidotto = matchMedia('(prefers-reduced-motion: reduce)').matches;
      pezzi.current?.scrollIntoView({ block: 'start', behavior: isRidotto ? 'instant' : 'smooth' });
    }
    eraSmontata.current = isExploded;
  }, [isExploded]);
  const isTagliata = controls.some(({ label }) => label === RICUCI);

  return (
    <>
      <div className="fg-window" data-window />

      <div className="fg-hud" aria-hidden="true">
        <span className="fg-eye" />
        <span className="fg-bar">
          <i />
        </span>
        <span className="fg-nodes">
          {[0, 1, 2, 3, 4, 5, 6].map((ring) => (
            <i key={ring} style={{ '--n': ring } as CSSProperties} />
          ))}
        </span>
      </div>

      <div className="fg-sheet">
        <div className="fg-text" data-scroll tabIndex={-1}>
          <header className="fg-title">
            <h2 aria-label={project.title}>
              {project.title.split(' ').map((word) => (
                <span key={word} aria-hidden="true">
                  {word.toLowerCase()}
                </span>
              ))}
            </h2>
            <p>{project.kind}</p>
            <p className="fg-date">
              {project.period}. {project.status}.
            </p>
          </header>

          <p className="fg-lede">{project.summary}</p>

          <dl className="fg-tally">
            {project.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>

          <h3>Cosa succede</h3>
          <ul className="fg-omens">
            {project.features.map((feature, i) => (
              <li key={feature.title}>
                <span className="fg-drawing" style={{ '--n': i } as CSSProperties} aria-hidden="true" />
                <h4>{feature.title}</h4>
                <p>{feature.text}</p>
              </li>
            ))}
          </ul>

          <h3 ref={pezzi} className="fg-pieces">
            La Luna, pezzo per pezzo
          </h3>
          <dl className="fg-hands">
            {project.explodedCallouts.map((part) => (
              <div key={part.partId}>
                <dt>{part.label}</dt>
                <dd>{part.detail}</dd>
              </div>
            ))}
          </dl>

          <h3>Viste in gioco</h3>
          <ul className="fg-sights">
            {project.shots.map((shot, i) => (
              <li key={shot.src}>
                <ShotImage shots={project.shots} index={i} />
                <p>{shot.alt}</p>
              </li>
            ))}
          </ul>

          <h3>Come è andata</h3>
          <div className="fg-stories">
            {project.stories.map((story) => (
              <p key={story}>{story}</p>
            ))}
          </div>
          <p className="fg-aside">{project.aside}</p>

          <h3>Chi ha fatto cosa</h3>
          <dl className="fg-hands">
            {project.credits.map((credit) => (
              <div key={credit.who}>
                <dt>{credit.who}</dt>
                <dd>{credit.did}</dd>
              </div>
            ))}
          </dl>
          <p>Strumenti: {project.stack.join(', ')}.</p>

          <h3>Cosa manca</h3>
          <ul className="fg-gaps">
            {project.limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
          <Links project={project} />
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </div>
      </div>
      <ExitButton dispatch={dispatch} className="fg-exit">
        Esci
      </ExitButton>

      <div className="fg-altar">
        {controls.length > 0 && <p>{isTagliata ? 'Ricuci la Luna: tornano anche i sette anelli.' : project.interactiveHint}</p>}
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
  );
}
