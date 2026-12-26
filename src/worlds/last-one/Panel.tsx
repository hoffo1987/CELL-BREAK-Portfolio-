import './panel.css';
import './coda.css';
import './voci.css';
import './molo.css';
import './visore.css';
import './stretti.css';
import type { CSSProperties } from 'react';
import { detectCapabilities } from '../../capabilities/detectCapabilities';
import { CueWord } from '../cues';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { ARENE } from './arene';
import { usePartita } from './partita';
import { NUMERI } from './regia';
import { Cifre, Crocino, DENTI, Due, SGORBIE } from './stampati';
import { Voci } from './voci';

/** LAST ONE STANDING: un manifesto a due inchiostri. Il testo è stampato sullo stesso foglio della scena, in basso c'è il contatore della partita. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  // Senza 3D non ci sono comandi né partita: la scheda resta com'è appena si entra, come l'immagine ferma che ha accanto.
  const isFerma = controls.length === 0;
  const { inPiedi, arena } = usePartita(isFerma);
  const parole = project.title.split(' ');
  const righe = [parole.slice(0, -1).join(' '), parole.at(-1)!];
  const isUltimo = inPiedi === 1;
  const comandi = controls.map((control) => (control.id === 'spegni' && isUltimo ? { ...control, label: 'Riaccendi tutti' } : control));
  return (
    <div className="lo" data-ferma={isFerma} data-notte={isUltimo} data-viola={ARENE[arena]?.tinta === 275} style={{ '--lo-denti': DENTI } as CSSProperties}>
      <div className="lo-finestra" data-window />
      {/* I nomi stanno già nella scheda, con la spiegazione. */}
      <ul className="lo-linguette" aria-hidden="true">
        {project.explodedCallouts.map(({ partId, label }) => (
          <li key={partId} data-pezzo={partId} style={{ '--x': `var(--x-${partId})`, '--y': `var(--y-${partId})` } as CSSProperties}>
            {label}
          </li>
        ))}
      </ul>
      <div className="lo-carta" aria-hidden="true">
        <svg className="lo-sgorbie" viewBox="0 0 100 1000" preserveAspectRatio="none">
          <path d={SGORBIE} />
        </svg>
        <Crocino />
      </div>
      <ExitButton dispatch={dispatch} className="lo-esci">
        Esci
      </ExitButton>

      <div className="lo-rotolo" data-scroll tabIndex={-1}>
        <article className="lo-foglio">
          <header className="lo-testata">
            <h2 aria-label={project.title}>
              {righe.map((riga) => (
                <span key={riga} className="lo-riga" aria-hidden="true">
                  <Due>{riga}</Due>
                </span>
              ))}
            </h2>
            <Crocino />
            <p className="lo-genere">{project.kind}</p>
            <p className="lo-testo">{project.summary}</p>
            <p className="lo-stato">
              {project.status}. {project.period}.
            </p>
            {!isFerma && <p className="lo-consegna">{project.interactiveHint}</p>}
          </header>

          <dl className="lo-conti">
            {project.facts.map((fact, i) => (
              <div key={fact.label} data-cue={NUMERI[i]}>
                <dt>
                  <CueWord>{fact.label}</CueWord>
                </dt>
                <dd>
                  <Cifre>{fact.value}</Cifre>
                </dd>
              </div>
            ))}
          </dl>

          <Voci voci={project.features} aperte={isFerma || detectCapabilities().reducedMotion} />

          <section className="lo-stampe" data-shot="largo" aria-label="Schermate dal gioco">
            {project.shots.map((shot, i) => (
              <figure key={shot.src} data-reveal>
                <div>
                  <ShotImage shots={project.shots} index={i} />
                </div>
                <figcaption>{shot.alt}</figcaption>
              </figure>
            ))}
          </section>

          <section className="lo-storie" data-shot="controluce" data-reveal>
            <h3>Come è andata</h3>
            {project.stories.map((story) => (
              <p key={story}>{story}</p>
            ))}
          </section>
          <p className="lo-regola" data-reveal>
            {project.aside}
          </p>

          <section className="lo-cast lo-pezzi" data-pieces data-shot="pezzi" data-reveal>
            <h3>
              <Due>Pezzo per pezzo</Due>
            </h3>
            <dl>
              {project.explodedCallouts.map((pezzo, i) => (
                <div key={pezzo.partId} data-cue={pezzo.partId} style={{ '--i': i } as CSSProperties}>
                  <dt>
                    <CueWord>{pezzo.label}</CueWord>
                  </dt>
                  <dd>{pezzo.detail}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="lo-cast" data-shot="sotto" data-reveal>
            <h3>
              <Due>Chi ha fatto cosa</Due>
            </h3>
            <dl>
              {project.credits.map((credit) => (
                <div key={credit.who}>
                  <dt>{credit.who}</dt>
                  <dd>{credit.did}</dd>
                </div>
              ))}
            </dl>
            <p>Fatto con {project.stack.join(', ')}.</p>
          </section>

          <section className="lo-manca" data-reveal>
            <h3>
              <Due>Cosa manca</Due>
            </h3>
            {project.limits.map((limit) => (
              <p key={limit}>{limit}</p>
            ))}
          </section>
          {/* In fondo si torna dov'era tutto cominciato. */}
          <div className="lo-fine" data-shot="">
            <Links project={project} />
            {ask}
            <Pager project={project} dispatch={dispatch} />
            <div className="lo-colophon" aria-hidden="true">
              <Crocino />
              <i />
              <i />
              <i />
              <i />
              <Crocino />
            </div>
          </div>
        </article>
      </div>

      {comandi.length > 0 && (
        <div className="lo-molo">
          <div className="lo-conto">
            <output>
              <b key={inPiedi}>{inPiedi}</b> <span>{isUltimo ? "l'ultimo in piedi" : 'in piedi'}</span>
            </output>
            {arena > 0 && (
              <p key={arena} className="lo-arena">
                {ARENE[arena]!.nome}
              </p>
            )}
            <div className="lo-tacche" aria-hidden="true">
              {Array.from({ length: 24 }, (_, i) => (
                <i key={i} data-su={i < inPiedi} />
              ))}
            </div>
          </div>
          <Controls controls={comandi} isExploded={isExploded} dispatch={dispatch} />
        </div>
      )}
    </div>
  );
}
