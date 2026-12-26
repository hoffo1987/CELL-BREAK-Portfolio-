import { useLayoutEffect, useRef, useState } from 'react';
import { type FittedLine, wildness } from '../engine/title/fit';
import { composeAround } from '../engine/title/shadow';
import type { ProjectEntry } from '../types/project';
import { restOn, titleBox, watchSpace } from './titlePlace';
import { createTitleRuler } from './titleRuler';

/**
 * Il titolo gigante. Riempie sempre la fascia e fa posto all'oggetto: a cambiare è la larghezza delle lettere, non lo spazio attorno.
 * Quando lo dipinge il palco (`isPainted`) qui restano il testo per chi non lo vede e il riquadro in cui metterlo.
 */
export function HeroBackdropTitle({ project, isPainted }: { project: ProjectEntry; isPainted: boolean }) {
  const box = useRef<HTMLHeadingElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const [{ measure, forget }] = useState(() => createTitleRuler(() => ruler.current!));
  const [isFontReady, setFontReady] = useState(false);
  const [lines, setLines] = useState<FittedLine[]>([]);

  useLayoutEffect(() => {
    let alive = true;
    document.fonts
      .load('900 100px Anybody')
      .catch(() => [])
      .then(() => {
        forget();
        if (alive) setFontReady(true);
      });
    return () => {
      alive = false;
    };
  }, [forget]);

  useLayoutEffect(() => {
    if (!isFontReady || isPainted) return;
    const element = box.current!;
    return watchSpace(element, () => {
      const at = titleBox();
      if (at) setLines(composeAround(project, { box: at, ...restOn(element, project.artifact) }, measure));
    });
  }, [project, isFontReady, isPainted, measure]);

  const isWild = project.mode === 'bsides';
  return (
    <h1 ref={box} className="hero-title" aria-label={project.title}>
      <span ref={ruler} className="hero-ruler" aria-hidden="true" />
      {!isPainted &&
        lines.map((line, i) => (
          <span
            key={i}
            className="hero-line"
            aria-hidden="true"
            style={{ '--size': `${line.size}px`, '--stretch': `${line.stretch}%`, '--x': `${line.x}px`, '--y': `${line.y}px`, '--air': `${line.tracking}em` } as React.CSSProperties}
          >
            {isWild
              ? [...line.text].map((letter, j) => (
                  <span key={j} style={{ '--wild': wildness(line.text, j) } as React.CSSProperties}>
                    {letter === ' ' ? '\u00a0' : letter}
                  </span>
                ))
              : line.text}
          </span>
        ))}
    </h1>
  );
}
