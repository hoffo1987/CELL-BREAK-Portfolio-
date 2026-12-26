import './panel.css';
import './barra.css';
import './schermi.css';
import './gesti.css';
import './visore.css';
import { type CSSProperties, useEffect, useRef } from 'react';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';
import { Conto } from './conti';
import { RICUCI } from './luna';
import { alPassato, isCalma, SEGNATE, Segnato, Segno, useLuogo, useMutazioni } from './pagina';

/** Il posto del Santuario di cui parla ogni voce, nello stesso ordine del testo. */
const POSTI = ['cartello', 'impronte', 'faro', 'altari', 'volto', 'taglio', 'teatro'] as const;
/** Che cosa possono fare le mani in ogni posto. Altrove vale il suggerimento del progetto. */
const MANI: Readonly<Record<string, string>> = {
  cartello: 'Trascina il cartello: gira sul palo.',
  impronte: 'Porta il lume sulle lastre.',
  faro: 'Tieni premuto sul Faro finché non prende.',
  altari: 'Accendi i tre altari.',
  teatro: 'Tocca una finestra per chiuderla.',
  viale: "Tocca l'acqua.",
};
/** E che cosa vuol dire, quando ci si è riusciti: compare al posto del suggerimento finché dura (`--fatto`). */
const RIUSCITO: Readonly<Record<string, string>> = {
  faro: 'Finché è acceso, la copia non compare.',
  altari: 'Nel Reame si entra da 1 a 8 giocatori.',
  teatro: 'Tutte chiuse. Nessun dato viene inviato.',
};
const nth = (n: number): CSSProperties => ({ '--n': n }) as CSSProperties;

/**
 * BEYOND THE FOG: la scheda è una pagina strappata del diario che si trova nel gioco, con i suoi disegni.
 * Come nel Santuario, ciò che esce dalla vista può cambiare: vedi `useMutazioni`.
 * Sopra la Luna sta la barra di pietra della mod: `--anelli` la svuota a ogni rintocco.
 */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  const pagina = useRef<HTMLDivElement>(null);
  const pezzi = useRef<HTMLHeadingElement>(null);
  const eraSmontata = useRef(isExploded);
  const luogo = useLuogo(pagina);
  useMutazioni(pagina);
  // Smontando la Luna la pagina scorre fino ai nomi dei pezzi.
  useEffect(() => {
    if (isExploded && !eraSmontata.current) pezzi.current?.scrollIntoView({ block: 'start', behavior: isCalma() ? 'instant' : 'smooth' });
    eraSmontata.current = isExploded;
  }, [isExploded]);
  const isTagliata = controls.some(({ label }) => label === RICUCI);
  const mano = MANI[luogo] ?? (isTagliata ? 'Ricuci la Luna: tornano anche i sette anelli.' : project.interactiveHint);
  const riuscito = RIUSCITO[luogo];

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
            <i key={ring} style={nth(ring)} />
          ))}
        </span>
      </div>

      <div className="fg-sheet">
        <div ref={pagina} className="fg-text" data-scroll tabIndex={-1}>
          <header className="fg-title">
            <h2 aria-label={project.title} data-muta="resta">
              {project.title.split(' ').map((word) => (
                <span key={word} aria-hidden="true">
                  {word.toLowerCase()}
                </span>
              ))}
            </h2>
            <p className="fg-line" data-muta="resta">
              <span>{project.tagline}</span>
              <span>{alPassato(project.tagline)}</span>
            </p>
            <p className="fg-kind">{project.kind}</p>
            <p className="fg-date">
              {project.period}. {project.status}.
            </p>
          </header>

          <p className="fg-lede" data-reveal data-muta>
            {project.summary}
          </p>

          <dl className="fg-tally">
            {project.facts.map((fact, i) => (
              <div key={fact.label} data-reveal style={nth(i)}>
                <dt>{fact.label}</dt>
                <dd>
                  <span>{fact.value}</span>
                  <Conto quale={i} valore={fact.value} />
                </dd>
              </div>
            ))}
          </dl>

          <h3 data-reveal>Cosa succede</h3>
          <ul className="fg-omens">
            {project.features.map((feature, i) => (
              <li key={feature.title} data-shot={POSTI[i]}>
                <span className="fg-drawing" data-reveal data-muta style={nth(i)} aria-hidden="true" />
                <h4>{feature.title}</h4>
                <p>
                  <Segnato testo={feature.text} parole={SEGNATE[i]} />
                </p>
              </li>
            ))}
          </ul>

          <h3 ref={pezzi} className="fg-pieces" data-shot="pezzi" data-reveal>
            La Luna, pezzo per pezzo
          </h3>
          <dl className="fg-hands">
            {project.explodedCallouts.map((part) => (
              <div key={part.partId} data-cue={part.partId}>
                <dt>
                  <Segno frase={part.label} cosa={part.partId} />
                </dt>
                <dd>{part.detail}</dd>
              </div>
            ))}
          </dl>

          <h3 data-shot="viale" data-reveal>
            Viste in gioco
          </h3>
          <ul className="fg-sights">
            {project.shots.map((shot, i) => (
              <li key={shot.src} data-reveal>
                <ShotImage shots={project.shots} index={i} />
                <p>{shot.alt}</p>
              </li>
            ))}
          </ul>

          <h3 data-shot="" data-reveal>
            Come è andata
          </h3>
          <div className="fg-stories">
            {project.stories.map((story) => (
              <p key={story}>{story}</p>
            ))}
          </div>
          <p className="fg-aside">{project.aside}</p>

          <h3 data-reveal>Chi ha fatto cosa</h3>
          <dl className="fg-hands">
            {project.credits.map((credit) => (
              <div key={credit.who}>
                <dt>{credit.who}</dt>
                <dd>{credit.did}</dd>
              </div>
            ))}
          </dl>
          <p>Strumenti: {project.stack.join(', ')}.</p>

          <h3 data-reveal>Cosa manca</h3>
          <ul className="fg-gaps">
            {project.limits.map((limit) => (
              <li key={limit} data-reveal>
                {limit}
              </li>
            ))}
          </ul>
          <Links project={project} />
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </div>
        <div className="fg-candle" aria-hidden="true">
          <i />
        </div>
      </div>
      <ExitButton dispatch={dispatch} className="fg-exit">
        Esci
      </ExitButton>

      <div className="fg-altar">
        {controls.length > 0 && (
          <p key={mano} data-cambia={riuscito ? '' : undefined}>
            <span>{mano}</span>
            {riuscito && <span>{riuscito}</span>}
          </p>
        )}
        <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
      </div>
    </>
  );
}
