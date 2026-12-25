import { useEffect, useRef, useState } from 'react';
import './panel.css';
import { ShotImage } from '../Lightbox';
import { ControlButton, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';

/** Le parti della scheda, sulla linea dei trenta secondi. */
const SCENES = ['Soggetto', 'Numeri', 'Foto', 'Scene', 'Note', 'Titoli'] as const;
const SECONDS = 30;
const FPS = 60;

/** L'ALBERO AL TRAMONTO: il monitor di una macchina da presa. Le bande nere del formato portano letture e comandi. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const reel = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLElement>(null);
  const [scene, setScene] = useState(0);

  // Scorrere la scheda è far girare la pellicola: il timecode segue la lettura.
  const follow = (): void => {
    const page = reel.current;
    if (!page || !line.current) return;
    const read = Math.min(1, page.scrollTop / Math.max(1, page.scrollHeight - page.clientHeight));
    line.current.style.setProperty('--letto', String(read));
    const [time, frame] = line.current.querySelectorAll('output');
    const seconds = read * SECONDS;
    if (time) time.textContent = `00:${seconds.toFixed(2).padStart(5, '0')}`;
    if (frame) frame.textContent = `F${String(Math.round(seconds * FPS)).padStart(4, '0')}`;
    const sections = [...page.querySelectorAll<HTMLElement>('[data-scena]')];
    const passed = sections.filter((section) => section.offsetTop <= page.scrollTop + page.clientHeight * 0.4).length;
    setScene(read > 0.995 ? sections.length - 1 : Math.max(0, passed - 1));
  };

  const goTo = (index: number): void => {
    const section = reel.current?.querySelectorAll<HTMLElement>('[data-scena]')[index];
    const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    reel.current?.scrollTo({ top: index === 0 ? 0 : (section?.offsetTop ?? 0) - 24, behavior: isCalm ? 'auto' : 'smooth' });
  };

  // I nomi dei pezzi stanno in cima alla scheda: smontando si torna lì a leggerli.
  useEffect(() => {
    if (isExploded) reel.current?.scrollTo({ top: 0 });
  }, [isExploded]);

  // A che punto sono le ghiere lo sa l'oggetto, che lo scrive nel CSS della scheda: si rilegge da lì per dirlo anche a voce.
  const [isOnTree, setOnTree] = useState(false);
  const [isInFork, setInFork] = useState(false);
  useEffect(() => {
    const sheet = reel.current?.closest<HTMLElement>('#scheda');
    if (!sheet) return;
    const read = (): void => {
      setOnTree(Number(sheet.style.getPropertyValue('--fuoco')) > 0.5);
      setInFork(Number(sheet.style.getPropertyValue('--sole')) > 0.5);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(sheet, { attributes: true, attributeFilter: ['style'] });
    return () => watch.disconnect();
  }, []);

  /** I numeri delle ghiere sono quelli scritti nella nota del pezzo, partenza e arrivo. */
  const readings = (partId: string): readonly string[] => project.explodedCallouts.find((piece) => piece.partId === partId)?.detail.match(/\d+,\d+/g) ?? [];
  const [near, far] = readings('spiga');
  const [high, low] = readings('sole');
  /** Ogni lettura è «nome valore», come sul monitor originale. */
  const camera = project.facts.find((fact) => fact.label === 'Macchina da presa')?.value.split(', ') ?? [];

  const control = (id: string) => controls.find((entry) => entry.id === id);
  const gust = control('raffica');
  const focus = control('fuoco');
  const sun = control('sole');

  return (
    <>
      <div className="al-window" data-window />
      <div className="al-frame" aria-hidden="true">
        <i />
      </div>

      <header className="al-top">
        <ExitButton dispatch={dispatch} className="al-exit">
          Esci
        </ExitButton>
        <p className="al-play">{project.status}</p>
        <dl className="al-camera" aria-label="Impostazioni della ripresa">
          {camera.map((reading) => {
            const [name = '', ...value] = reading.split(' ');
            return (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value.join(' ')}</dd>
              </div>
            );
          })}
        </dl>
      </header>

      <div ref={reel} className="al-reel" data-scroll tabIndex={-1} onScroll={follow}>
        {isExploded && (
          <section className="al-pieces" aria-label="Pezzi smontati">
            <dl>
              {project.explodedCallouts.map((piece) => (
                <div key={piece.partId}>
                  <dt>{piece.label}</dt>
                  <dd>{piece.detail}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section data-scena>
          <h2>{project.title}</h2>
          <p className="al-kind">
            {project.kind}, {project.period}
          </p>
          <p className="al-lede">{project.summary}</p>
          <Links project={project} />
        </section>

        <section data-scena>
          <h3>In numeri</h3>
          <dl className="al-report">
            {project.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
            <div>
              <dt>Strumenti</dt>
              <dd>{project.stack.join(', ')}</dd>
            </div>
          </dl>
        </section>

        <section data-scena>
          <h3>Dalla ripresa originale</h3>
          <div className="al-shots">
            {project.shots.map((shot, i) => (
              <figure key={shot.src}>
                <ShotImage shots={project.shots} index={i} />
                <figcaption>{shot.alt}</figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section data-scena>
          <h3>Che cosa succede</h3>
          <dl className="al-action">
            {project.features.map((feature) => (
              <div key={feature.title}>
                <dt>{feature.title}</dt>
                <dd>{feature.text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section data-scena>
          <h3>Note di regia</h3>
          {project.stories.map((story) => (
            <p key={story}>{story}</p>
          ))}
          <p className="al-aside">{project.aside}</p>
        </section>

        <section data-scena>
          <h3>Titoli di coda</h3>
          <dl className="al-credits">
            {project.credits.map((credit) => (
              <div key={credit.who}>
                <dt>{credit.who}</dt>
                <dd>{credit.did}</dd>
              </div>
            ))}
          </dl>
          <h3>Cosa manca</h3>
          <ul className="al-limits">
            {project.limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </section>
        {ask}
        <Pager project={project} dispatch={dispatch} />
      </div>

      <nav ref={line} className="al-line" aria-label="Parti della scheda">
        <p aria-hidden="true">
          <output>00:00.00</output>
          <output>F0000</output>
        </p>
        <ol>
          {SCENES.map((name, index) => (
            <li key={name}>
              <button type="button" aria-current={scene === index ? 'true' : undefined} onClick={() => goTo(index)}>
                {name}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="al-deck">
        {gust && <ControlButton control={gust} dispatch={dispatch} className="al-key al-gust" />}
        {focus && (
          <button
            type="button"
            className="al-key al-ring al-focus"
            aria-label={`${focus.label}, ora a ${isOnTree ? far : near} metri`}
            onClick={() => dispatch({ type: 'control', id: focus.id, phase: 'down' })}
          >
            <span>{focus.label}</span>
            <small>
              <span>{near} m</span>
              <i aria-hidden="true" />
              <span>{far} m</span>
            </small>
          </button>
        )}
        {sun && (
          <button
            type="button"
            className="al-key al-ring al-sun"
            aria-label={`${sun.label}, ora a ${isInFork ? low : high} gradi`}
            onClick={() => dispatch({ type: 'control', id: sun.id, phase: 'down' })}
          >
            <span>{sun.label}</span>
            <small>
              <span>{high}°</span>
              <i aria-hidden="true" />
              <span>{low}°</span>
            </small>
          </button>
        )}
        <button type="button" className="al-key" aria-pressed={isExploded} onClick={() => dispatch({ type: 'explode' })}>
          {isExploded ? 'Ricomponi' : 'Smonta'}
        </button>
      </div>
    </>
  );
}
