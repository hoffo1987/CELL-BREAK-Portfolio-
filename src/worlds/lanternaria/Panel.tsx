import { type ReactNode, useEffect, useRef, useState } from 'react';
import './panel.css';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';

/** Le icone sono quelle dell'app: 24 px, tratto sottile. */
const ICONS = {
  scheda: 'M6 3h9l4 4v14H6z M14 3v5h5 M9 12h7 M9 16h5',
  luoghi: 'm3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2z M9 3v16 M15 5v16',
  regole: 'm12 2 10 6v9l-10 5-10-5V8z M2 8l10 6 10-6 M12 14v8 M12 2v12 M2 17l10-3 10 3',
  registro: 'M5 4h14v17H5z M8 8h8 M8 12h8 M8 16h5 M3 7h4 M3 11h4 M3 15h4',
  gruppo: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M18 8a3 3 0 0 1 0 6 M22 21v-2a4 4 0 0 0-3-3 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  bottega: 'M12 3a2.6 2.6 0 1 1 0 5.2A2.6 2.6 0 0 1 12 3z M9.2 9.6h5.6l1.2 7.4H8z M5 19.5c0-1.1 3.1-2 7-2s7 .9 7 2-3.1 2-7 2-7-.9-7-2z',
  master: 'm3 7 4 4 5-7 5 7 4-4-2 12H5z M6 22h12',
  esci: 'M9 3H4v18h5 M9 12h12 m-5-5 5 5-5 5',
} as const;
type PageId = Exclude<keyof typeof ICONS, 'esci'>;

const PAGES: readonly { id: PageId; label: string; heading: string }[] = [
  { id: 'scheda', label: 'Scheda', heading: 'Scheda' },
  { id: 'luoghi', label: 'Luoghi', heading: 'Luoghi visitati' },
  { id: 'regole', label: 'Regole', heading: 'Come si gioca' },
  { id: 'registro', label: 'Registro', heading: 'Dal registro' },
  { id: 'gruppo', label: 'Gruppo', heading: 'Al tavolo' },
  { id: 'bottega', label: 'Bottega', heading: 'Ferri del mestiere' },
  { id: 'master', label: 'Master', heading: 'Note del master' },
];

/** LANTERNARIA: la scheda è il tavolo dell'app. Barra in alto, ispettore a destra con le sue linguette, azioni in basso. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<PageId>('scheda');

  useEffect(() => {
    const root = scroller.current!;
    const pages = [...root.querySelectorAll<HTMLElement>('[data-page]')];
    const mark = (): void => {
      // In fondo vince l'ultima pagina anche se è troppo corta per arrivare in cima.
      const isEnd = root.scrollTop + root.clientHeight >= root.scrollHeight - 4;
      const line = root.getBoundingClientRect().top + root.clientHeight * 0.3;
      const reached = pages.filter((page) => page.getBoundingClientRect().top <= line);
      setCurrent((isEnd ? pages.at(-1)! : (reached.at(-1) ?? pages[0]!)).dataset.page as PageId);
    };
    root.addEventListener('scroll', mark, { passive: true });
    return () => root.removeEventListener('scroll', mark);
  }, []);

  useEffect(() => {
    if (isExploded) scroller.current!.scrollTo(0, 0);
  }, [isExploded]);

  const open = (id: PageId): void => scroller.current!.querySelector(`[data-page="${id}"]`)!.scrollIntoView({ block: 'start' });
  const page = (id: PageId, children: ReactNode): ReactNode => (
    <section className={`lan-page lan-${id}`} data-page={id}>
      <h3>{PAGES.find((entry) => entry.id === id)!.heading}</h3>
      {children}
    </section>
  );

  const hint = controls.length > 0 && !isExploded && <p className="lan-hint">{project.interactiveHint}</p>;

  return (
    <>
      <div className="lan-window" data-window />

      <header className="lan-bar">
        <Logo />
        <p className="lan-brand" aria-hidden="true">
          Lanternaria
        </p>
        <p className="lan-status">{project.status}</p>
        <ExitButton dispatch={dispatch} className="lan-exit">
          <Icon name="esci" />
          Esci
        </ExitButton>
      </header>

      <div className="lan-heading">
        <h2>
          Lanternaria <em>{project.kind}</em>
        </h2>
        <p>{project.period}</p>
        {hint}
      </div>

      <div className="lan-inspector">
        <div className="lan-scroll" data-scroll tabIndex={-1} ref={scroller}>
          {isExploded && (
            <section className="lan-page lan-parts">
              <h3>Pezzi sul tavolo</h3>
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
          {page(
            'scheda',
            <>
              <div className="lan-notes">
                <p>{project.status}</p>
                <p>{project.period}</p>
                {hint}
              </div>
              <p className="lan-summary">{project.summary}</p>
              <dl className="lan-stats">
                {project.facts.map((fact) => (
                  <div key={fact.label}>
                    <dt>{fact.label}</dt>
                    <dd>{fact.value}</dd>
                  </div>
                ))}
              </dl>
            </>,
          )}
          {page(
            'luoghi',
            <ul>
              {project.shots.map((shot, i) => (
                <li key={shot.src}>
                  <ShotImage shots={project.shots} index={i} />
                  <p>{shot.alt}</p>
                </li>
              ))}
            </ul>,
          )}
          {page(
            'regole',
            <ul>
              {project.features.map((feature) => (
                <li key={feature.title}>
                  <h4>{feature.title}</h4>
                  <p>{feature.text}</p>
                </li>
              ))}
            </ul>,
          )}
          {page(
            'registro',
            <ol>
              {project.stories.map((story) => (
                <li key={story}>{story}</li>
              ))}
            </ol>,
          )}
          {page(
            'gruppo',
            <dl>
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>,
          )}
          {page(
            'bottega',
            <ul>
              {project.stack.map((tool) => (
                <li key={tool}>{tool}</li>
              ))}
            </ul>,
          )}
          {page(
            'master',
            <>
              <ul>
                {project.limits.map((limit) => (
                  <li key={limit}>{limit}</li>
                ))}
              </ul>
              <p className="lan-aside">{project.aside}</p>
              <Links project={project} />
            </>,
          )}
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </div>
      </div>

      <nav className="lan-tools" aria-label="Pagine della scheda">
        {PAGES.map(({ id, label }) => (
          <button key={id} type="button" aria-current={current === id} onClick={() => open(id)}>
            <Icon name={id} />
            {label}
          </button>
        ))}
      </nav>

      <div className="lan-actions">
        <Die />
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
  );
}

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="lan-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Il marchio dell'app. La fiamma segue la lanterna vera, con `--luce`. */
function Logo() {
  return (
    <svg className="lan-logo" viewBox="14 2 36 52" aria-hidden="true">
      <path d="M32 4a4 4 0 0 1 4 4h-8a4 4 0 0 1 4-4z" fill="#8a7a55" />
      <path d="M24 12h16l-2 6H26z" fill="#6b5a3a" />
      <path d="M22 18h20l-2 30H24z" fill="#2a2f45" stroke="#f2b85b" strokeWidth="2" />
      <g className="lan-flame">
        <ellipse cx="32" cy="34" rx="7" ry="10" fill="#f2b85b" />
        <ellipse cx="32" cy="36" rx="3.5" ry="6" fill="#fff3c4" />
      </g>
      <path d="M22 48h20v4H22z" fill="#6b5a3a" />
    </svg>
  );
}

/** L'ultimo tiro, letto dal dado sul disco. Il numero lo scrive il CSS da `--tiro`; per chi ascolta lo dice una riga nascosta. */
function Die() {
  const face = useRef<HTMLSpanElement>(null);
  const [result, setResult] = useState('');

  useEffect(() => {
    const world = face.current!.closest<HTMLElement>('.world')!;
    const read = (): number => Math.round(Number(world.style.getPropertyValue('--tiro')) * 20);
    let last = read();
    const observer = new MutationObserver(() => {
      const value = read();
      if (value === last) return;
      // Da zero si parte: è la faccia che il dado mostra entrando, non un tiro.
      if (last > 0 && value > 0) setResult(`È uscito ${value}`);
      last = value;
    });
    observer.observe(world, { attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <span className="lan-die" aria-hidden="true" ref={face}>
        <svg viewBox="0 0 48 48">
          <path d="M24 3 42 13.5v21L24 45 6 34.5v-21z" />
          <path d="M24 9.5 9 34h30z M24 3v6.5 M6 13.5l18-4 18 4 M9 34l-3 .5 M39 34l3 .5 M9 34 6 13.5 M39 34l3-20.5 M9 34l15 11 15-11" />
        </svg>
      </span>
      <span className="visually-hidden" role="status">
        {result}
      </span>
    </>
  );
}
