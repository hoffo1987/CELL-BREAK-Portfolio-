import { useDeferredValue } from 'react';
import { projectById } from '../state/projects';
import { useApp } from '../state/store';

/** Dove porta un link, scritto come lo si ricopierebbe da un foglio. */
const printedUrl = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

/**
 * La scheda di un progetto per la carta. Sullo schermo non c'è mai: esce stampando la pagina, da qualunque punto del sito.
 * I mondi restano fuori, perché su un foglio il loro sfondo costerebbe inchiostro e le loro scene non si muovono.
 */
export function PrintSheet() {
  // Con calma: mentre si taglia da un progetto all'altro ogni millisecondo serve al palco.
  const projectId = useDeferredValue(useApp((state) => state.projectId));
  const { title, kind, period, status, summary, facts, features, stories, credits, limits, stack, links } = projectById(projectId);
  return (
    <article className="print-sheet">
      <header>
        <h1>{title}</h1>
        <p>
          {kind}. {period}. {status}.
        </p>
      </header>
      <p className="print-lead">{summary}</p>
      <dl className="print-facts">
        {facts.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <section>
        <h2>Cosa c’è dentro</h2>
        <ul>
          {features.map((feature) => (
            <li key={feature.title}>
              <b>{feature.title}.</b> {feature.text}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>Come è andata</h2>
        {stories.map((story) => (
          <p key={story}>{story}</p>
        ))}
      </section>
      <section>
        <h2>Chi ha fatto cosa</h2>
        <ul>
          {credits.map(({ who, did }) => (
            <li key={who}>
              <b>{who}.</b> {did}
            </li>
          ))}
        </ul>
        <p>Strumenti: {stack.join(', ')}.</p>
      </section>
      {limits.length > 0 && (
        <section>
          <h2>Cosa manca</h2>
          <ul>
            {limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </section>
      )}
      {links.length > 0 && (
        <ul className="print-links">
          {links.map(({ label, url }) => (
            <li key={url}>
              {label}: <a href={url}>{printedUrl(url)}</a>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
