import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import './panel.css';
import './pagine.css';
import './tavole.css';
import './viewer.css';
import './schermi.css';
import { CueWord } from '../cues';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import type { ShotName } from './copione';
import { Die, Facts } from './dadi';
import { BorderlessMap, CellSigns, CryptPlan, EMBLEMS, FileTags, Furniture, Glyph, PaintPot, SecretSeals, Story, TurnTrack } from './tavole';

/** Le icone sono quelle dell'app: 24 px, tratto sottile. */
const ICONS = {
  scheda: 'M6 3h9l4 4v14H6z M14 3v5h5 M9 12h7 M9 16h5',
  luoghi: 'm3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2z M9 3v16 M15 5v16',
  regole: 'm12 2 10 6v9l-10 5-10-5V8z M2 8l10 6 10-6 M12 14v8 M12 2v12 M2 17l10-3 10 3',
  registro: 'M5 4h14v17H5z M8 8h8 M8 12h8 M8 16h5 M3 7h4 M3 11h4 M3 15h4',
  gruppo: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M18 8a3 3 0 0 1 0 6 M22 21v-2a4 4 0 0 0-3-3 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  bottega: 'M12 3a2.6 2.6 0 1 1 0 5.2A2.6 2.6 0 0 1 12 3z M9.2 9.6h5.6l1.2 7.4H8z M5 19.5c0-1.1 3.1-2 7-2s7 .9 7 2-3.1 2-7 2-7-.9-7-2z',
  master: 'm3 7 4 4 5-7 5 7 4-4-2 12H5z M6 22h12',
} as const;
type PageId = keyof typeof ICONS;

/** Ogni pagina ha il suo posto sul tavolo: `shot` è l'inquadratura del copione. */
const PAGES: readonly { id: PageId; label: string; heading: string; shot: ShotName | '' }[] = [
  { id: 'scheda', label: 'Scheda', heading: 'Scheda', shot: '' },
  { id: 'luoghi', label: 'Luoghi', heading: 'Luoghi visitati', shot: 'strada' },
  { id: 'regole', label: 'Regole', heading: 'Come si gioca', shot: 'confine' },
  { id: 'registro', label: 'Registro', heading: 'Dal registro', shot: 'fuoco' },
  { id: 'gruppo', label: 'Gruppo', heading: 'Al tavolo', shot: 'gruppo' },
  { id: 'bottega', label: 'Bottega', heading: 'Ferri del mestiere', shot: 'vassoio' },
  { id: 'master', label: 'Master', heading: 'Note del master', shot: 'master' },
];

/** Dove va la camera a ogni regola. Alle ultime due si torna al tavolo, dove lavorano le mani. */
const RULE_SHOTS: readonly (ShotName | '' | undefined)[] = [undefined, 'cripta', 'dado', 'segreto', 'casa', ''];
/** Chi del progetto sta sotto quale miniatura: la parola che la scena riceve, e lo stemma. */
const SEATED = [['io', EMBLEMS.guerriera], ['claude', EMBLEMS.mago], ['codex', EMBLEMS.chierica]] as const;
/** I colori dei vasetti nel cassetto. */
const PAINTS = ['#4a3b9e', '#b8322f', '#d9a23a', '#3f7a4a', '#7d889a', '#6b4226'];

/** LANTERNARIA: la scheda è il tavolo dell'app. Barra in alto, ispettore a destra con le sue linguette, azioni in basso. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState<PageId>('scheda');
  /** La pagina più avanti a cui si è arrivati: fin lì le linguette restano brace. */
  const [reached, setReached] = useState(0);
  const isLive = controls.length > 0;

  useEffect(() => {
    const root = scroller.current!;
    const pages = [...root.querySelectorAll<HTMLElement>('[data-page]')];
    const mark = (): void => {
      // In fondo vince l'ultima pagina anche se è troppo corta per arrivare in cima.
      const isEnd = root.scrollTop + root.clientHeight >= root.scrollHeight - 4;
      // A metà altezza la camera sta già arrivando: la linguetta si accende con lei.
      const line = root.getBoundingClientRect().top + root.clientHeight * 0.5;
      const passed = pages.filter((page) => page.getBoundingClientRect().top <= line).length - 1;
      const index = isEnd ? pages.length - 1 : Math.max(0, passed);
      setCurrent(PAGES[index]!.id);
      setReached((last) => Math.max(last, index));
    };
    const sizes = new ResizeObserver(mark);
    sizes.observe(root);
    root.addEventListener('scroll', mark, { passive: true });
    return () => {
      sizes.disconnect();
      root.removeEventListener('scroll', mark);
    };
  }, []);

  // Sugli schermi bassi la fila delle linguette scorre: quella accesa resta in vista.
  useEffect(() => {
    tools.current!.querySelector('[aria-current="true"]')!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);

  const open = (id: PageId): void => scroller.current!.querySelector(`[data-page="${id}"]`)!.scrollIntoView({ block: 'start' });
  const page = (id: PageId, children: ReactNode): ReactNode => (
    <section className={`lan-page lan-${id}`} data-page={id} data-shot={PAGES.find((entry) => entry.id === id)!.shot}>
      <h3>{PAGES.find((entry) => entry.id === id)!.heading}</h3>
      {children}
    </section>
  );

  const figures = [<BorderlessMap isLive={isLive} />, <CryptPlan />, <CellSigns />, <SecretSeals isLive={isLive} />, isLive && <Furniture />, <TurnTrack />, <FileTags />];
  const hint = isLive && !isExploded && (
    <div className="lan-hint">
      <p>Prendi una miniatura e portala dove vuoi, anche in casa.</p>
      <p>Trascina la lanterna: nel buio c'è chi si vede solo con lei.</p>
    </div>
  );

  return (
    <>
      <div className="lan-window" data-window />

      <header className="lan-bar">
        <ExitButton dispatch={dispatch} className="lan-exit">
          <Glyph d="M15 3h5v18h-5 M15 12H3 m5-5-5 5 5 5" />
          Esci
        </ExitButton>
        <Logo />
        <p className="lan-brand" aria-hidden="true">
          Lanternaria
        </p>
        <p className="lan-status">{project.status}</p>
      </header>

      <div className="lan-heading">
        <h2>
          Lanternaria <em>{project.kind}</em>
        </h2>
        <p>{project.period}</p>
        {hint}
      </div>

      {/* Prima della scheda: con la tastiera si sceglie la pagina senza attraversarla tutta. */}
      <nav className="lan-tools" aria-label="Pagine della scheda" ref={tools}>
        {PAGES.map(({ id, label }, i) => (
          <button key={id} type="button" aria-current={current === id} data-ember={i <= reached} style={{ '--at': i } as CSSProperties} onClick={() => open(id)}>
            <Glyph d={ICONS[id]} />
            {label}
          </button>
        ))}
      </nav>

      <div className="lan-inspector">
        <div className="lan-scroll" data-scroll tabIndex={-1} ref={scroller}>
          {isExploded && (
            <section className="lan-page lan-parts" data-pieces>
              <h3>Pezzi sul tavolo</h3>
              <dl>
                {project.explodedCallouts.map((part) => (
                  <div key={part.partId} data-cue={part.partId}>
                    <dt>
                      <CueWord className="lan-cue">{part.label}</CueWord>
                    </dt>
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
              <Facts facts={project.facts} />
            </>,
          )}
          {page(
            'luoghi',
            <ul>
              {project.shots.map((shot, i) => (
                <li key={shot.src} data-reveal>
                  <div className="lan-view">
                    <ShotImage shots={project.shots} index={i} />
                  </div>
                  <p>{shot.alt}</p>
                </li>
              ))}
            </ul>,
          )}
          {page(
            'regole',
            <ul>
              {project.features.map((feature, i) => (
                <li key={feature.title} data-shot={RULE_SHOTS[i]} data-reveal>
                  <h4>{feature.title}</h4>
                  <p>{feature.text}</p>
                  {figures[i]}
                </li>
              ))}
            </ul>,
          )}
          {page(
            'registro',
            <ol>
              {project.stories.map((story, i) => (
                <li key={story} data-reveal>
                  <Story index={i} text={story} />
                </li>
              ))}
            </ol>,
          )}
          {page(
            'gruppo',
            <dl data-reveal>
              {project.credits.map((credit, i) => (
                <div key={credit.who} data-cue={SEATED[i]?.[0]}>
                  <dt>
                    {SEATED[i] && <Glyph d={SEATED[i][1]} />}
                    {SEATED[i] ? <CueWord className="lan-cue">{credit.who}</CueWord> : credit.who}
                  </dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>,
          )}
          {page(
            'bottega',
            <>
              <ul data-reveal>
                {project.stack.map((tool, i) => (
                  <li key={tool} style={{ '--at': i } as CSSProperties}>
                    <PaintPot color={PAINTS[i % PAINTS.length]!} />
                    {tool}
                  </li>
                ))}
              </ul>
              {isLive && <p className="lan-try">Nel cassetto ci sono miniature grezze: toccane una per dipingerla.</p>}
            </>,
          )}
          {page(
            'master',
            <div data-reveal>
              <ul>
                {project.limits.map((limit) => (
                  <li key={limit}>{limit}</li>
                ))}
              </ul>
              <p className="lan-aside">{project.aside}</p>
              <Links project={project} />
            </div>,
          )}
          <div data-shot="">
            {ask}
            <Pager project={project} dispatch={dispatch} />
          </div>
        </div>
      </div>

      <div className="lan-actions">
        {/* Senza 3D non c'è niente da tirare. */}
        {isLive && <Die />}
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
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
