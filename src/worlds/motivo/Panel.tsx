import './panel.css';
import { type CSSProperties, type ReactNode, useSyncExternalStore } from 'react';
import { ShotImage } from '../Lightbox';
import { Controls, ExitButton, Links, Pager } from '../parts';
import type { PanelProps } from '../types';

const PASSI = 8;

/** I cinque volti, incisi come le icone del gioco: un tratto solo, mai simmetrico. */
const VOLTI: readonly { nome: string; tinta: string; segno: ReactNode }[] = [
  { nome: 'nessun volto', tinta: '#efe4cc', segno: <path d="M12 5q11-4 17 2 5 7 2 17-3 9-10 11-8-1-11-11-3-12 2-19M14 19q3 2 5 0M24 18q3 2 5 0M18 28q3 1 6 0" /> },
  {
    nome: 'ardere',
    tinta: '#ff9a3c',
    segno: <path d="M11 15 5 17l4 5-5 4 7 2-1 7 7-3 4 6 4-6 7 2-1-7 7-3-6-4 4-6-7 1 1-8-6 4-4-9-4 8-7-5zM13 20l6 3M29 19l-6 4M16 25h2M25 24h2M17 31q4-3 8 0" />,
  },
  {
    nome: 'andare',
    tinta: '#3fd3a6',
    segno: <path d="M20 38q-9-9-9-19L4 13l8 1-4-9 8 6 4-10 5 10 8-7-4 10 8-2-7 7q1 11-10 19M13 21l6 3M28 20l-5 4M20 25l1 8" />,
  },
  {
    nome: 'restare',
    tinta: '#8b9dff',
    segno: <path d="M8 13h24l1-7-26 1zM10 13l1 21q9 4 18-1l1-20M13 19h6M22 18l6 1M14 23h4M23 23h4M20 19v7M15 30h11M15 33l11-1" />,
  },
  {
    nome: 'chiamare',
    tinta: '#ff6f9c',
    segno: <path d="M20 4Q9 6 8 20q0 9-4 15l6-1 2 4 5-4 4 4 4-4 5 3 1-4 6 1q-4-6-4-14Q31 6 20 4M13 16l5 1M23 17l5-2M20 21q5 1 4 7-3 5-7 1-2-6 3-8" />,
  },
];

function Volto({ quale }: { quale: number }) {
  return (
    <svg className="mo-volto" viewBox="0 0 42 42" aria-hidden="true">
      {VOLTI[quale]!.segno}
    </svg>
  );
}

/** Un numero per riga: carta storta, ma ogni volta uguale a sé stessa. */
const storta = (gradi: number, sposta = 0): CSSProperties => ({ '--storta': `${gradi}deg`, '--sposta': `${sposta}rem` }) as CSSProperties;

/** MOTIVO: cartellini col filo, targhe di legno, la luna appesa che scende di un nodo a ogni passo. */
export function Panel({ project, controls, isExploded, dispatch, ask }: PanelProps) {
  // Senza 3D non c'è una notte in corso: resta l'immagine ferma, prima del primo volto.
  const isFerma = controls.length === 0;
  const { passi, volto, isAlba } = useNotte(isFerma);
  const restano = PASSI - passi;
  return (
    <div className="mo" data-ferma={isFerma} data-vicina={restano <= 3 && !isAlba}>
      <div className="mo-finestra" data-window />
      {/* I nomi stanno già nella scheda, con la spiegazione. */}
      <ul className="mo-cartigli" aria-hidden="true">
        {project.explodedCallouts.map(({ partId, label }) => (
          <li key={partId} data-pezzo={partId} style={{ '--x': `var(--x-${partId})`, '--y': `var(--y-${partId})` } as CSSProperties}>
            <span>{label}</span>
          </li>
        ))}
      </ul>

      <div className="mo-luna" style={{ '--scesi': isAlba ? 0 : passi } as CSSProperties} aria-hidden="true">
        <svg className="mo-nodi" viewBox="0 0 20 260" preserveAspectRatio="none">
          <path d="M10 0q2 60 0 120t0 140" />
        </svg>
        {Array.from({ length: PASSI }, (_, i) => (
          <i key={i} style={{ '--n': i + 1 } as CSSProperties} data-passato={!isAlba && i < passi} />
        ))}
        <svg className="mo-tonda" viewBox="0 0 48 48">
          <circle cx="24" cy="24" r="22" />
          <path className="mo-crateri" d="M9 15q3-4 6-2-1 4-6 2M35 33q4-2 5 1-2 4-5-1M31 8q3-1 4 2-3 2-4-2M12 34q3-1 4 2-3 2-4-2" />
          <path className="mo-ombra" d="M38 7q14 16 0 34-12 9-24 3 26 0 24-37z" />
          <path className="mo-faccia" d="M12 22q5-5 10 0M27 21q5-5 10 0M13 23q4 4 8 0M28 23q4 3 8-1M24 24l-2 8 4 1M19 38q6-2 11 0" />
          <path className="mo-crepa" d="M26 2l-3 6 4 4-4 5 2 5" />
        </svg>
      </div>

      <ExitButton dispatch={dispatch} className="mo-esci">
        Esci
      </ExitButton>

      <div className="mo-rotolo" data-scroll tabIndex={-1}>
        <article className="mo-foglio">
          <header>
            <p className="mo-genere">{project.kind}</p>
            <h2>{project.title}</h2>
            <p className="mo-stato">
              {project.status}. {project.period}.
            </p>
          </header>

          <div className="mo-carta mo-apre" style={storta(-0.7)}>
            <p className="mo-motto">{project.tagline}</p>
            <p>{project.summary}</p>
          </div>
          <Links project={project} />

          <dl className="mo-conti">
            {project.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>

          <section className="mo-carta mo-regole" aria-label="Come si gioca" style={storta(0.5, 0.6)}>
            <dl>
              {project.features.map((feature) => (
                <div key={feature.title}>
                  <dt>{feature.title}</dt>
                  <dd>{feature.text}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="mo-stampe" aria-label="Schermate dal gioco">
            {project.shots.map((shot, i) => (
              <figure key={shot.src} style={storta([-1.1, 0.8, -0.5, 1.2][i % 4]!, i % 2 ? 1.2 : 0)}>
                <ShotImage shots={project.shots} index={i} />
                <figcaption>{shot.alt}</figcaption>
              </figure>
            ))}
          </section>

          <section className="mo-storie">
            <h3>Perché è così</h3>
            {project.stories.map((story, i) => (
              <p key={story} className="mo-carta" style={storta([0.6, -0.8, 0.4][i % 3]!, [0, 1.6, 0.5][i % 3]!)}>
                {story}
              </p>
            ))}
            <p className="mo-regola">{project.aside}</p>
          </section>

          <section className="mo-elenco">
            <h3>Pezzo per pezzo</h3>
            <dl>
              {project.explodedCallouts.map((pezzo) => (
                <div key={pezzo.partId}>
                  <dt>{pezzo.label}</dt>
                  <dd>{pezzo.detail}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="mo-elenco">
            <h3>Chi ha fatto cosa</h3>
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

          <section className="mo-carta mo-manca" style={storta(-0.5, 0.3)}>
            <h3>Cosa manca</h3>
            {project.limits.map((limit) => (
              <p key={limit}>{limit}</p>
            ))}
          </section>
          {ask}
          <Pager project={project} dispatch={dispatch} />
        </article>
      </div>

      {!isFerma && (
        <div className="mo-listello">
          <p className="mo-addosso" style={{ '--verbo': VOLTI[volto]!.tinta } as CSSProperties}>
            <Volto key={volto} quale={volto} />
            <output>{VOLTI[volto]!.nome}</output>
            <span>{isAlba ? 'la luna si è fermata' : restano === 0 ? (volto === 3 ? 'va alla luna' : 'la luna cade') : restano === 1 ? 'un passo alla luna' : `${restano} passi alla luna`}</span>
          </p>
          <Controls controls={controls} isExploded={isExploded} dispatch={dispatch} />
        </div>
      )}
    </div>
  );
}

const cornice = (): HTMLElement | null => document.getElementById('scheda');

/** La notte vera, contata dalla scena: arriva come variabili CSS sulla cornice e qui diventa parola. */
function useNotte(isFerma: boolean): { passi: number; volto: number; isAlba: boolean } {
  const stato = useSyncExternalStore(segui, isFerma ? () => '0 0 0' : leggi);
  const [passi, volto, alba] = stato.split(' ').map(Number) as [number, number, number];
  return { passi, volto, isAlba: alba === 1 };
}

function leggi(): string {
  const stile = cornice()?.style;
  const numero = (nome: string): number => Number(stile?.getPropertyValue(nome) || 0);
  return `${Math.round(numero('--passi') * PASSI)} ${Math.round(numero('--volto') * 4)} ${numero('--alba') > 0.3 ? 1 : 0}`;
}

function segui(avvisa: () => void): () => void {
  const elemento = cornice();
  if (!elemento) return () => undefined;
  const osserva = new MutationObserver(avvisa);
  osserva.observe(elemento, { attributes: true, attributeFilter: ['style'] });
  return () => osserva.disconnect();
}
