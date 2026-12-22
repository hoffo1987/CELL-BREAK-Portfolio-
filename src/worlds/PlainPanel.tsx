import { ExitButton, Links, Pager } from './parts';
import type { PanelProps } from './types';

/** Scheda semplice: si vede solo se il pannello del mondo non si è scaricato. */
export function PlainPanel({ project, dispatch }: PanelProps) {
  return (
    <article className="plain on-paper" data-scroll tabIndex={-1}>
      <ExitButton dispatch={dispatch} className="btn">
        Torna indietro
      </ExitButton>
      <h2>{project.title}</h2>
      <p>{project.summary}</p>
      <ul>
        {project.features.map((feature) => (
          <li key={feature.title}>
            <b>{feature.title}.</b> {feature.text}
          </li>
        ))}
      </ul>
      <Links project={project} />
      <Pager project={project} dispatch={dispatch} />
    </article>
  );
}
