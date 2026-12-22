import './panel.css';
import { useEffect, useState } from 'react';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';

/** VOXSHOW: la scheda è una pagina di copione sotto la lampada, i comandi stanno sulla consolle di metallo. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const isOnAir = useOnAir();
  // Come nel gioco: mentre si registra lo stesso tasto diventa STOP.
  const keys = isOnAir ? controls.map((control) => (control.id === 'registra' ? { ...control, label: 'Stop' } : control)) : controls;
  return (
    <>
      <div className="vx-window" data-window />
      <header className="vx-bar">
        <ExitButton dispatch={dispatch} className="vx-exit">
          Esci
        </ExitButton>
        <p>{project.status}</p>
      </header>

      <div className="vx-desk" data-scroll tabIndex={-1}>
        <article className="vx-page">
          <header className="vx-title">
            <h2 aria-label={project.title}>
              <span aria-hidden="true">V</span>
              <RecLight />
              <span aria-hidden="true">X</span>
              <small aria-hidden="true">SHOW</small>
            </h2>
            <p>{project.kind}</p>
            <p className="vx-date">{project.period}</p>
          </header>
          <p className="vx-lede">{project.summary}</p>

          <dl className="vx-cast">
            {project.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>

          <ul className="vx-film" aria-label="Fotogrammi dal gioco vero">
            {project.shots.map((shot) => (
              <li key={shot.src}>
                <figure>
                  <img src={shot.src} width={shot.width} height={shot.height} alt="" loading="lazy" />
                  <figcaption>{shot.alt}</figcaption>
                </figure>
              </li>
            ))}
          </ul>

          <ol className="vx-lines">
            {project.features.map((feature) => (
              <li key={feature.title}>
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
              </li>
            ))}
          </ol>

          <section className="vx-notes">
            <h3>Dietro le quinte</h3>
            {project.stories.map((story) => (
              <p key={story}>{story}</p>
            ))}
            <p className="vx-hand">{project.aside}</p>
          </section>

          <section className="vx-credits">
            <h3>Titoli di coda</h3>
            <dl>
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>
            <p className="vx-tools">Girato con {project.stack.join(', ')}.</p>
          </section>

          <section className="vx-todo">
            <h3>Da rifare</h3>
            <ul>
              {project.limits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
          </section>
          <Links project={project} />
        </article>
        {ask}
        <Pager project={project} dispatch={dispatch} />
        {isExploded && (
          <section className="vx-parts" aria-labelledby="vx-pezzi">
            <h3 id="vx-pezzi">Attrezzeria</h3>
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

      <div className="vx-console" data-on-air={isOnAir}>
        <Controls controls={keys} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
  );
}

/** Si registra anche toccando l'insegna o il microfono: la scena lo scrive in `--on-air`, qui lo si rilegge. */
function useOnAir(): boolean {
  const [isOnAir, setOnAir] = useState(false);
  useEffect(() => {
    const sheet = document.getElementById('scheda');
    if (!sheet) return;
    const read = (): void => setOnAir(Number(sheet.style.getPropertyValue('--on-air')) > 0.5);
    read();
    const observer = new MutationObserver(read);
    observer.observe(sheet, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, []);
  return isOnAir;
}

/** La O di VOX: anello rosso, quattro tacche da mirino, punto che respira. */
function RecLight() {
  return (
    <svg className="vx-rec" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="34" fill="none" strokeWidth="17" />
      <path d="M50 0v17M50 83v17M0 50h17M83 50h17" strokeWidth="6" />
      <circle className="vx-dot" cx="50" cy="50" r="12" stroke="none" />
    </svg>
  );
}
