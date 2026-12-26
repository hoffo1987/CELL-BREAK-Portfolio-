import './fonts.css';
import './panel.css';
import './menabo.css';
import './tags.css';
import './vignettes.css';
import './figures.css';
import './measures.css';
import './closing.css';
import './viewer.css';
import './narrow.css';
import { useEffect, type CSSProperties, type ReactNode } from 'react';
import type { ProjectFeature } from '../../types/project';
import { CuedText } from '../cues';
import { ShotImage } from '../Lightbox';
import { ControlButton, ExitButton, Links, Pager, PiecesButton } from '../parts';
import type { PanelProps } from '../types';
import { Count } from './Counts';
import { Deals, Life, Odds, Pane, Plates, Rays, Ruler, TenBlocks } from './Figures';
import { PixelIcon } from './Marks';
import { Menabo } from './Menabo';
import { POWERS } from './powers';
import { followPages } from './sheet';
import { useSignal, writeSignal } from './signals';
import { StillInk } from './StillInk';

/** Le vignette della scheda nell'ordine di projects.json: che tavola aprono e quali loro parole indicano qualcosa in quella tavola. */
const MOVES: readonly { id: string; cues: Readonly<Record<string, string>> }[] = [
  { id: 'sorteggio', cues: { 'nessun potere': 'niente' } },
  { id: 'diagnosi', cues: { 'Una sola articolazione': 'una', Due: 'due' } },
  { id: 'fiala', cues: { 'Dieci parallelepipedi': 'dieci', 'il liquido ne prende il colore': 'colore' } },
  { id: 'patto', cues: {} },
  { id: 'costo', cues: { '-100': 'freddo', '+100': 'caldo', 'zona di cortocircuito': 'corto', 'pesi sollevati': 'pesi' } },
  { id: 'interfaccia', cues: { 'inclinati di 12 gradi': 'gradi', "bordo d'inchiostro": 'bordo', 'ombra rigida': 'ombra', 'retino a puntini': 'retino' } },
  { id: 'colpo', cues: { '48 linee cinetiche': 'linee', '60% della vita massima': 'vita' } },
];
const [MATERIAL, STORIES, NOTICE] = ['Materiale della mod', "Com'è andata", 'Avviso ai lettori'];

/** PLUS ULTRA: a sinistra la tavola con l'interfaccia della mod sotto, a destra la pagina che si legge. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const power = Math.min(POWERS.length - 1, Math.round(useSignal('--pu-power', 0)));
  // Senza 3D non c'è nessuna scena a scrivere i valori: li scrive la scheda, nello stesso posto.
  const isStill = controls.length === 0;
  useEffect(() => (isStill ? followPages((place) => writeSignal('--pu-page', place)) : undefined), [isStill]);
  const choose = (next: number): void => {
    dispatch({ type: 'control', id: `potere:${next}`, phase: 'down' });
    if (isStill) writeSignal('--pu-power', next);
  };
  const control = (id: string) => controls.find((one) => one.id === id);
  const charge = control('carica');
  const shake = control('scuoti');
  return (
    <>
      <div className="pu-window" data-window />
      {isStill && power > 0 && <StillInk power={power} />}
      <ExitButton dispatch={dispatch} className="pu-exit">
        <span>Esci</span>
      </ExitButton>

      <div className="pu-hud">
        <div className="pu-slots" role="group" aria-label="Effetto nella fiala">
          {POWERS.map(({ name, hex, icon }, i) => (
            <button
              key={name}
              type="button"
              className="pu-slot"
              aria-pressed={i === power}
              aria-label={name}
              title={name}
              style={{ '--pu-tint': hex } as CSSProperties}
              onClick={() => choose(i)}
            >
              <PixelIcon rows={icon} />
            </button>
          ))}
        </div>
        <div className="pu-gauge" data-power={power}>
          <p>
            <b>{POWERS[power]!.name}</b> {POWERS[power]!.gauge}
          </p>
          <div className="pu-bar" aria-hidden="true">
            <i className="pu-ghost" />
            <i className="pu-fill" />
          </div>
        </div>
        <div className="pu-keys">
          {charge && <ControlButton control={charge} dispatch={dispatch} className="pu-key pu-charge" />}
          {shake && <ControlButton control={shake} dispatch={dispatch} className="pu-key" />}
          <PiecesButton className="pu-key" isExploded={isExploded} dispatch={dispatch} />
        </div>
      </div>

      {isExploded && (
        <ul className="pu-tags">
          {project.explodedCallouts.map(({ partId, label, detail }) => (
            <li key={partId} data-part={partId}>
              <b>{label}</b>
              <span>{detail}</span>
            </li>
          ))}
        </ul>
      )}

      <Menabo names={['Copertina', ...project.features.map(({ title }) => title), MATERIAL, STORIES, NOTICE]} />
      <div className="pu-sheet" data-scroll tabIndex={-1}>
        <article>
          <header className="pu-vig pu-cover" data-shot="" data-reveal>
            <h2 aria-label={project.title}>
              {(project.titleLines ?? [project.title]).map((line) => (
                <span key={line} aria-hidden="true">
                  {line}
                </span>
              ))}
            </h2>
            <p className="pu-kind">{project.kind}</p>
          </header>
          <p className="pu-when">
            <span>{project.period}</span>
            <span>{project.status}</span>
          </p>
          <p className="pu-lede">{project.summary}</p>
          {!isStill && <p className="pu-try">{project.interactiveHint}</p>}

          {isExploded && (
            <dl className="pu-parts" data-pieces>
              {project.explodedCallouts.map(({ partId, label, detail }) => (
                <div key={partId}>
                  <dt>{label}</dt>
                  <dd>{detail}</dd>
                </div>
              ))}
            </dl>
          )}

          <dl className="pu-facts">
            {project.facts.map(({ label, value }, i) => {
              const [, count, rest] = /^([\d.]+)\s*,?\s*(.*)$/.exec(value) ?? [null, value, ''];
              return (
                <div key={label} className="pu-vig" data-reveal style={{ '--i': i } as CSSProperties}>
                  <dt>{label}</dt>
                  <dd>
                    <b>{count}</b> <span>{rest}</span>
                    <Count index={i} value={value} />
                  </dd>
                </div>
              );
            })}
          </dl>

          <section className="pu-moves" aria-label="Cosa c'è nella mod">
            {project.features.map((feature, i) => (
              <Move key={feature.title} {...feature} {...MOVES[i]!} isStill={isStill} />
            ))}
          </section>

          <section className="pu-shots" data-shot="materiale" aria-label={MATERIAL}>
            {project.shots.map((shot, i) => (
              <figure key={shot.src} className="pu-vig" data-reveal data-cue={`foto${i + 1}`}>
                <div className="pu-photo">
                  <ShotImage shots={project.shots} index={i} />
                </div>
                <figcaption>{shot.alt}</figcaption>
              </figure>
            ))}
          </section>

          <section className="pu-stories" data-shot="storie">
            <h3>{STORIES}</h3>
            {project.stories.map((story, i) => (
              <p key={story} data-reveal data-cue={`storia${i + 1}`}>
                {story}
              </p>
            ))}
          </section>
          <p className="pu-shout" data-reveal>
            <span>{project.aside}</span>
          </p>

          <section className="pu-vig pu-staff">
            <h3>Autori</h3>
            <dl>
              {project.credits.map(({ who, did }) => (
                <div key={who}>
                  <dt>{who}</dt>
                  <dd>{did}</dd>
                </div>
              ))}
            </dl>
            <p>Strumenti: {project.stack.join(', ')}.</p>
          </section>

          <section className="pu-vig pu-notice" data-shot="avviso" data-reveal>
            <h3>{NOTICE}</h3>
            {project.limits.map((limit) => (
              <p key={limit}>{limit}</p>
            ))}
          </section>

          <footer className="pu-end" data-shot="">
            <Links project={project} />
            {ask}
            <Pager project={project} dispatch={dispatch} />
          </footer>
        </article>
      </div>
    </>
  );
}

/** Il disegno di ogni vignetta. */
const ART: Readonly<Record<string, (text: string, isStill: boolean) => ReactNode>> = {
  sorteggio: (text) => <Odds text={text} />,
  diagnosi: (_, isStill) => <Plates isStill={isStill} />,
  fiala: () => <TenBlocks />,
  patto: (_, isStill) => <Deals isStill={isStill} />,
  costo: (_, isStill) => <Ruler isStill={isStill} />,
  interfaccia: () => <Pane />,
  colpo: () => <Rays />,
};

function Move({ title, text, id, cues, isStill }: ProjectFeature & (typeof MOVES)[number] & { isStill: boolean }) {
  return (
    <div className="pu-vig pu-move" data-move={id} data-shot={id} data-reveal>
      <div className="pu-text">
        <h3>{title}</h3>
        <p>
          <CuedText text={text} cues={cues} className="pu-cue" />
        </p>
        {id === 'colpo' && <Life text={text} />}
      </div>
      {ART[id]!(text, isStill)}
    </div>
  );
}
