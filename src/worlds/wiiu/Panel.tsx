import './panel.css';
import { type CSSProperties, useEffect, useRef, useSyncExternalStore } from 'react';
import type { ProjectShot } from '../../types/project';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { followNews, type MedalNews, readNews } from './objectives';
import { gust, PITCH, type Pt, waveRow } from './shapes';

/** WII U ACHIEVEMENTS: la finestra del programma, pergamena e cornice blu e oro, appesa nel teatrino come il cartiglio. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const { shots } = project;
  const news = useSyncExternalStore(followNews, readNews);
  const pieces = useRef<HTMLElement>(null);
  const wasExploded = useRef(isExploded);
  useEffect(() => {
    // Chi smonta la medaglia vuole sapere cosa sta guardando: la scheda si porta sui pezzi.
    if (isExploded && !wasExploded.current) pieces.current?.scrollIntoView({ block: 'start' });
    wasExploded.current = isExploded;
  }, [isExploded]);
  return (
    <>
      <div className="wu-window" data-window />
      {/* Qui scende il cartiglio della notifica: la scena legge misura e posto da questo riquadro. */}
      <div className="wu-sky">{controls.length > 0 && <Ticket news={news} hint={project.interactiveHint} isAway={news.isNoticeUp || isExploded} />}</div>
      {/* I nomi stanno già nella scheda, con la spiegazione. Finché c'è la notifica le lasciano il posto. */}
      {isExploded && !news.isNoticeUp && (
        <ul className="wu-names" aria-hidden="true">
          {project.explodedCallouts.map(({ partId, label }) => (
            <li key={partId} data-part={partId} style={{ '--x': `var(--x-${partId})`, '--y': `var(--y-${partId})` } as CSSProperties}>
              {label}
            </li>
          ))}
        </ul>
      )}
      <ExitButton dispatch={dispatch} className="wu-pill wu-exit">
        Esci
      </ExitButton>

      <div className="wu-sheet">
        <div className="wu-scroll" data-scroll tabIndex={-1}>
          <article className="wu-page">
            <header className="wu-head">
              <Wind />
              <h2>{project.title}</h2>
              <p>{project.kind}</p>
              <p className="wu-status">{project.status}</p>
            </header>
            <p className="wu-lede">{project.summary}</p>

            <section className="wu-chart" aria-label="I numeri">
              <Dial values={project.facts.map((fact) => fact.value)} />
              <dl>
                {project.facts.map((fact) => (
                  <div key={fact.label}>
                    <dt>{fact.label}</dt>
                    <dd>{fact.value}</dd>
                  </div>
                ))}
                <div>
                  <dt>Quando</dt>
                  <dd>{project.period}</dd>
                </div>
              </dl>
            </section>

            <section ref={pieces} className="wu-pieces">
              <h3>La medaglia, pezzo per pezzo</h3>
              <dl>
                {project.explodedCallouts.map((piece) => (
                  <div key={piece.partId}>
                    <dt>{piece.label}</dt>
                    <dd>{piece.detail}</dd>
                  </div>
                ))}
              </dl>
            </section>

            {shots.length > 0 && <Shot shots={shots} index={0} />}

            <section>
              <h3>Come lavora</h3>
              <ul className="wu-goals">
                {project.features.map((feature, i) => (
                  <li key={feature.title}>
                    <Badge index={i} />
                    <h4>{feature.title}</h4>
                    <p>{feature.text}</p>
                  </li>
                ))}
              </ul>
            </section>
            {shots.slice(1).map((shot, i) => (
              <Shot key={shot.src} shots={shots} index={i + 1} />
            ))}

            <section className="wu-log">
              <Waves />
              <h3>Diario di bordo</h3>
              {project.stories.map((story) => (
                <p key={story}>{story}</p>
              ))}
              <p className="wu-aside">{project.aside}</p>
            </section>

            <section>
              <h3>L'equipaggio</h3>
              <dl className="wu-crew">
                {project.credits.map((credit) => (
                  <div key={credit.who}>
                    <dt>{credit.who}</dt>
                    <dd>{credit.did}</dd>
                  </div>
                ))}
              </dl>
              <p className="wu-stack">Fatto con {project.stack.join(', ')}.</p>
            </section>

            <section>
              <h3>Mare ancora da esplorare</h3>
              <ul className="wu-limits">
                {project.limits.map((limit) => (
                  <li key={limit}>{limit}</li>
                ))}
              </ul>
            </section>
            <Links project={project} />
            {ask}
            <Pager project={project} dispatch={dispatch} />
          </article>
        </div>
        <div className="wu-frame" aria-hidden="true">
          <Waves />
        </div>
      </div>

      <div className="wu-bar">
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
  );
}

/** Il cartellino dell'obiettivo in corso. Sale quando nel suo posto scende la notifica o arrivano i nomi dei pezzi. */
function Ticket({ news: { objective, isUnlocked }, hint, isAway }: { news: MedalNews; hint: string; isAway: boolean }) {
  return (
    <div className="wu-ticket" role="status" data-away={isAway}>
      <p>
        <b>{objective.title}</b> <span className={`wu-tier wu-${objective.tier}`}>{objective.tier}</span>
      </p>
      <p>{isUnlocked ? 'Sbloccato. Abbassa il bit per riprovare, oppure cambia obiettivo.' : (objective.others?.note ?? hint)}</p>
    </div>
  );
}

const trace = (points: readonly Pt[]): string => `M${points.map(([x, y]) => `${x.toFixed(2)} ${(-y).toFixed(2)}`).join('L')}Z`;

/** Una tessera larga una cresta, con due file delle stesse onde che stanno in scena. Si ripete senza giunte. */
const WAVES = ((): string => {
  const { body, foam } = waveRow(5, 1, -1);
  const row = (shift: string, color: string): string =>
    `<g transform='translate(${shift})'><path fill='${color}' d='${trace(body)}'/><path fill='#FCF2D6' d='${foam.map(trace).join('')}'/></g>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 -1.14 ${PITCH} 1.5'>${row('.9 -.12', '#2EAAB0')}${row('0 0', '#0D6CAE')}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
})();

function Waves() {
  return <div className="wu-waves" style={{ backgroundImage: WAVES }} />;
}

const GUST = trace(gust(5.2, 0.62, 0.075));

/** Le volute di vento in testa alla finestra del programma. */
function Wind() {
  return (
    <svg className="wu-wind" viewBox="-6 -1.4 12 2.6" aria-hidden="true">
      <path d={GUST} transform="translate(4.6 -.1)" />
      <path d={GUST} transform="translate(1.2 .5) scale(.62)" />
    </svg>
  );
}

function Shot({ shots, index }: { shots: readonly ProjectShot[]; index: number }) {
  return (
    <figure className="wu-shot">
      <ShotImage shots={shots} index={index} />
      <figcaption>{shots[index]!.alt}</figcaption>
    </figure>
  );
}

const TIERS = /(\d+) d(?:i |['’])(bronzo|argento|oro)/g;

/** Il quadrante a bussola dei progressi: una tacca per ogni obiettivo, colorata secondo la rarità. */
function Dial({ values }: { values: readonly string[] }) {
  const tiers = [...values.join(' ').matchAll(TIERS)].map(([, count, name]) => ({ count: Number(count), name: name! }));
  const total = tiers.reduce((sum, tier) => sum + tier.count, 0);
  if (total === 0) return null;
  let done = 0;
  return (
    <svg className="wu-dial" viewBox="-100 -100 200 200" aria-hidden="true">
      <circle className="wu-dial-rim" r="95" />
      <circle className="wu-dial-face" r="87" />
      {tiers.map(({ count, name }) => {
        const start = done;
        done += count;
        const marks = Array.from({ length: count }, (_, i) => {
          const a = ((start + i + 0.5) / total) * Math.PI * 2;
          const at = (r: number): string => `${(Math.sin(a) * r).toFixed(1)} ${(-Math.cos(a) * r).toFixed(1)}`;
          return `M${at(66)}L${at(81)}`;
        });
        return <path key={name} className={`wu-${name}`} d={marks.join('')} />;
      })}
      <g className="wu-rose">
        {[45, 135, 225, 315, 0, 90, 180, 270].map((turn, i) => (
          <path key={turn} d={i < 4 ? 'M0-40L9 0H-9Z' : 'M0-60L10 0H-10Z'} transform={`rotate(${turn})`} className={turn === 0 ? 'wu-north' : undefined} />
        ))}
      </g>
      <circle className="wu-hub" r="29" />
      <text y="10">{total}</text>
    </svg>
  );
}

/** Un segno per ogni funzione, nell'ordine in cui il progetto le racconta. */
const BADGES = [
  ['M2 12q10-11 20 0q-10 11-20 0z', 'M12 9a3 3 0 1 0 .01 0z'],
  ['M3 7l2 2 4-4', 'M3 14l2 2 4-4', 'M3 21l2 2 4-4', 'M13 8h8', 'M13 15h8', 'M13 22h8'],
  ['M12 3a7 7 0 1 0 .01 0z', 'M8 16l-2 6 6-3 6 3-2-6'],
  ['M7 3a4 4 0 1 0 .01 0z', 'M14 3h7v7h-7z', 'M7 14l4 7H3z', 'M14 17.5h7'],
  ['M2 18q4-12 12-11q6 1 5 6q-1 3-4 2.5q-2.5-.8-1-3', 'M2 22h20'],
  ['M6 3h12v18l-6-5-6 5z'],
  ['M3 4h18v16H3z', 'M8 9h13v11H8z'],
] as const;

function Badge({ index }: { index: number }) {
  return (
    <svg className="wu-badge" viewBox="0 0 24 24" aria-hidden="true">
      {BADGES[index % BADGES.length]!.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
