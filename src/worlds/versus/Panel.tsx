import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { ProjectEntry } from '../../types/project';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import './panel.css';

/** I divisori del cassetto, nell'ordine in cui si sfogliano. */
const TABS = ['Gioco', 'Regole', 'Numeri', 'Foto', 'Storie', 'Autori', 'Limiti'] as const;
type Tab = (typeof TABS)[number];

/** VERSUS // ARCHIVE: un cassetto dello schedario aperto a sinistra, la pulsantiera della consolle sotto le lastre. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const files = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<Tab>('Gioco');

  useEffect(() => {
    const drawer = files.current;
    if (!drawer) return;
    const sections = [...drawer.querySelectorAll<HTMLElement>('[data-tab]')];
    // Il divisore alzato è quello della scheda che passa nel terzo alto del cassetto; in fondo è sempre l'ultimo.
    const follow = (): void => {
      const line = drawer.scrollTop + drawer.clientHeight / 3;
      const isAtEnd = drawer.scrollTop + drawer.clientHeight >= drawer.scrollHeight - 2;
      const section = isAtEnd ? sections.at(-1) : sections.findLast(({ offsetTop }) => offsetTop <= line);
      setCurrent((section?.dataset.tab as Tab | undefined) ?? 'Gioco');
    };
    drawer.addEventListener('scroll', follow, { passive: true });
    return () => drawer.removeEventListener('scroll', follow);
  }, []);

  const pull = (tab: Tab): void => {
    const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
    files.current?.querySelector(`[data-tab="${tab}"]`)?.scrollIntoView({ behavior: isStill ? 'auto' : 'smooth' });
  };
  const [name, ...rest] = project.titleLines ?? [project.title];

  return (
    <>
      <div className="vs-window" data-window />

      <div className="vs-drawer">
        <div className="vs-files" data-scroll tabIndex={-1} ref={files}>
          <h2 className="vs-plaque" aria-label={project.title}>
            <span aria-hidden="true">{name}</span>
            <small aria-hidden="true">{rest.join(' ')}</small>
          </h2>

          <nav className="vs-tabs" aria-label="Divisori del cassetto">
            {TABS.map((tab) => (
              <button key={tab} type="button" aria-current={tab === current || undefined} onClick={() => pull(tab)}>
                {tab}
              </button>
            ))}
          </nav>

          {isExploded && (
            <section className="vs-file vs-parts" ref={showParts}>
              <h3>Smontata in {project.explodedCallouts.length} pezzi</h3>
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

          <File tab="Gioco" className="vs-card">
            <p className="vs-kind">{project.kind}</p>
            <p className="vs-lede">{project.summary}</p>
            <dl className="vs-record">
              <div>
                <dt>Periodo</dt>
                <dd>{project.period}</dd>
              </div>
              <div>
                <dt>Stato</dt>
                <dd>{project.status}</dd>
              </div>
            </dl>
          </File>

          <File tab="Regole" className="vs-board">
            <h3>Come si gioca</h3>
            <ul>
              {project.features.map((feature) => (
                <li key={feature.title}>
                  <h4>{feature.title}</h4>
                  <p>{feature.text}</p>
                </li>
              ))}
            </ul>
          </File>

          <File tab="Numeri" className="vs-count">
            <h3>Il tabellone</h3>
            <dl>
              {project.facts.map((fact) => (
                <Count key={fact.label} {...fact} />
              ))}
            </dl>
          </File>

          <File tab="Foto" className="vs-screen">
            <h3>Dentro il Caveau 07</h3>
            <Viewer shots={project.shots} />
          </File>

          <File tab="Storie" className="vs-card">
            <h3>Dal registro</h3>
            {project.stories.map((story) => (
              <p key={story} className="vs-story">
                {story}
              </p>
            ))}
            <p className="vs-stamp">{project.aside}</p>
          </File>

          <File tab="Autori" className="vs-card">
            <h3>Chi ha fatto cosa</h3>
            <dl className="vs-hands">
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>
            <h4>Costruito con</h4>
            <p>{project.stack.join(', ')}.</p>
          </File>

          <File tab="Limiti" className="vs-card">
            <h3>Cosa manca</h3>
            <ul className="vs-limits">
              {project.limits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
            <Links project={project} />
          </File>
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </div>

        <div className="vs-front">
          <ExitButton dispatch={dispatch} className="vs-pull">
            Esci dal caveau
          </ExitButton>
        </div>
      </div>

      <div className="vs-deck">
        <Gauge side="rossa" />
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
        <Gauge side="blu" />
      </div>
    </>
  );
}

/** Appena la consolle si apre, il cassetto scorre sulla distinta dei pezzi. */
const showParts = (section: HTMLElement | null): void => section?.scrollIntoView({ block: 'start' });

function File({ tab, className, children }: { tab: Tab; className: string; children: ReactNode }) {
  return (
    <section data-tab={tab} className={`vs-file ${className}`}>
      {children}
    </section>
  );
}

/** Il numero gira sulle palette del tabellone, il resto della frase gli sta accanto. */
function Count({ label, value }: { label: string; value: string }) {
  const [, figure = value, note = ''] = /^([\d.]+)[,:]?\s*(.*)$/.exec(value) ?? [];
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <b>{figure}</b> {note && <span>{note}</span>}
      </dd>
    </div>
  );
}

function Viewer({ shots }: { shots: ProjectEntry['shots'] }) {
  const [index, setIndex] = useState(0);
  const shot = shots[index];
  if (!shot) return null;
  return (
    <figure>
      <div className="vs-glass">
        <ShotImage key={shot.src} shots={shots} index={index} loading="eager" />
      </div>
      <figcaption aria-live="polite">{shot.alt}</figcaption>
      <div className="vs-thumbs">
        {shots.map((other, i) => (
          <button key={other.src} type="button" aria-label={`Foto ${i + 1}: ${other.alt}`} aria-pressed={i === index} onClick={() => setIndex(i)}>
            <img src={other.src} alt="" loading="lazy" />
          </button>
        ))}
      </div>
    </figure>
  );
}

const DEGREES = 15;

/** Un lato del punteggio: la lancetta sulla scala da 0 a 7 e, sotto, lo stesso numero scritto. Lo muovono i duelli della consolle. */
function Gauge({ side }: { side: 'rossa' | 'blu' }) {
  const points = usePoints(side);
  return (
    <p className="vs-gauge" data-side={side} role="status">
      <svg viewBox="0 17 120 67" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => {
          const angle = ((i - 3.5) * DEGREES * Math.PI) / 180;
          const [x, y] = [Math.sin(angle), -Math.cos(angle)];
          const isEnd = i === 0 || i === 7;
          return (
            <g key={i}>
              <path d={`M${60 + x * (isEnd ? 45 : 49)} ${78 + y * (isEnd ? 45 : 49)}L${60 + x * 57} ${78 + y * 57}`} />
              {isEnd && (
                <text x={60 + x * 66} y={78 + y * 66 + 7}>
                  {i}
                </text>
              )}
            </g>
          );
        })}
        <path className="vs-needle" d="M60 78V26" />
        <circle cx="60" cy="78" r="5" />
      </svg>
      <span>
        {side === 'rossa' ? 'Rossa' : 'Blu'} {points}
      </span>
    </p>
  );
}

/** I punti di un lato li tiene l'oggetto: la scena li scrive nel CSS della scheda, come frazione di sette. */
function usePoints(side: 'rossa' | 'blu'): number {
  const [points, setPoints] = useState(0);
  useEffect(() => {
    const sheet = document.getElementById('scheda');
    if (!sheet) return;
    const read = (): void => setPoints(Math.round(Number(sheet.style.getPropertyValue(`--${side}`)) * 7));
    read();
    const observer = new MutationObserver(read);
    observer.observe(sheet, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [side]);
  return points;
}
