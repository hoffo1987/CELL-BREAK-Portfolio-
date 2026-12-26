import './panel.css';
import './contents.css';
import './sketches.css';
import './controls.css';
import './gestures.css';
import { type CSSProperties, type ReactNode, useSyncExternalStore } from 'react';
import type { ProjectShot } from '../../types/project';
import { CueWord } from '../cues';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { followNews, type MedalNews, readNews } from './objectives';
import { Badge, Blow, countTiers, Dial, Tiers, Waves } from './ornaments';
import { Confirmations, Flag, Layer, Nested, Readings, Route, Shore, States } from './sketches';

/** Che cosa si va a vedere leggendo ogni funzione e che disegno la spiega, nell'ordine in cui il progetto le racconta. */
const FEATURES: readonly { shot?: string; sketch?: ReactNode; picture?: number }[] = [
  { shot: 'bit', sketch: <Readings /> },
  { shot: 'conferme', sketch: <Confirmations /> },
  { shot: 'notifica', picture: 1 },
  { sketch: <States /> },
  { shot: 'fondali', picture: 0 },
  { sketch: <Route /> },
  { shot: 'quinte', sketch: <Nested /> },
];
/** I disegni di riserva stanno coi pezzi della medaglia, dove se ne parla. */
const SPARE_ART = 2;

/** WII U ACHIEVEMENTS: la finestra del programma, pergamena e cornice blu e oro, appesa nel teatrino come il cartiglio. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const { shots } = project;
  const news = useSyncExternalStore(followNews, readNews);
  return (
    <>
      <div className="wu-window" data-window />
      {/* Qui scende il cartiglio della notifica: la scena legge misura e posto da questo riquadro. */}
      <div className="wu-sky">{controls.length > 0 && <Ticket news={news} hint={project.interactiveHint} isAway={news.isNoticeUp || isExploded} />}</div>
      {/* I nomi stanno già nella scheda, con la spiegazione. Finché c'è la notifica le lasciano il posto; senza 3D non c'è chi li sposti. */}
      {controls.length > 0 && isExploded && !news.isNoticeUp && (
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
            <header className="wu-head" data-shot="">
              <h2>{project.title}</h2>
              <div>
                <p>{project.kind}</p>
                <p className="wu-status">
                  {project.status}. {project.period}.
                </p>
              </div>
              {controls.length > 0 && <Blow />}
            </header>
            <p className="wu-lede">{project.summary}</p>

            <section className="wu-chart" aria-label="I numeri" data-shot="carta">
              <Dial tiers={countTiers(project.facts.map((fact) => fact.value))} />
              <dl>
                {project.facts.map((fact) => (
                  <div key={fact.label}>
                    <dt>{fact.label}</dt>
                    <dd>
                      <Tiers text={fact.value} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="wu-pieces" data-pieces data-shot="strati">
              <h3>La medaglia, pezzo per pezzo</h3>
              <dl data-reveal>
                {project.explodedCallouts.map((piece, i) => (
                  <div key={piece.partId} data-cue={piece.partId} style={{ '--i': i } as CSSProperties}>
                    <dt>
                      <Layer id={piece.partId} />
                      <CueWord className="wu-cue">{piece.label}</CueWord>
                    </dt>
                    <dd>{piece.detail}</dd>
                  </div>
                ))}
              </dl>
              <Picture shots={shots} index={SPARE_ART} />
            </section>

            <section>
              <h3>Come lavora</h3>
              <ul className="wu-goals">
                {project.features.map((feature, i) => {
                  const { shot, sketch, picture } = FEATURES[i] ?? {};
                  return (
                    <li key={feature.title} data-shot={shot}>
                      <Badge index={i} />
                      <h4>{feature.title}</h4>
                      <p>{feature.text}</p>
                      {sketch}
                      {picture !== undefined && <Picture shots={shots} index={picture} isStyled={shot === 'fondali'} />}
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="wu-log" data-shot="barca">
              <Waves />
              <h3>Diario di bordo</h3>
              {project.stories.map((story) => (
                <p key={story}>{story}</p>
              ))}
              <p className="wu-aside">{project.aside}</p>
            </section>

            <section data-shot="isola">
              <h3>L'equipaggio</h3>
              <dl className="wu-crew" data-reveal>
                {project.credits.map((credit, i) => (
                  <div key={credit.who} data-cue={`chi-${i}`} style={{ '--i': i } as CSSProperties}>
                    <dt>
                      <Flag index={i} />
                      <CueWord className="wu-cue">{credit.who}</CueWord>
                    </dt>
                    <dd>{credit.did}</dd>
                  </div>
                ))}
              </dl>
              <p className="wu-stack">Fatto con {project.stack.join(', ')}.</p>
            </section>

            <section data-shot="orizzonte">
              <h3>Mare ancora da esplorare</h3>
              <ul className="wu-limits" data-reveal>
                {project.limits.map((limit, i) => (
                  <li key={limit} data-cue={`mare-${i}`} style={{ '--i': i } as CSSProperties}>
                    <Shore index={i} />
                    {limit}
                  </li>
                ))}
              </ul>
              <Links project={project} />
            </section>
            <div data-shot="">
              {ask}
              <Pager project={project} dispatch={dispatch} />
            </div>
          </article>
        </div>
        <div className="wu-frame" aria-hidden="true">
          <span className="wu-roll" />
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

/** Una schermata vera, fermata col nastro. `isStyled`: nasce grigia come il catalogo e prende lo stile del gioco. */
function Picture({ shots, index, isStyled = false }: { shots: readonly ProjectShot[]; index: number; isStyled?: boolean }) {
  const shot = shots[index];
  if (!shot) return null;
  return (
    <figure className="wu-shot" data-reveal data-styled={isStyled || undefined}>
      <div>
        <ShotImage shots={shots} index={index} />
      </div>
      <figcaption>{shot.alt}</figcaption>
    </figure>
  );
}
