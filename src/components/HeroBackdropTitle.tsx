import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { composeTitle, type FittedLine, type Measure, STRETCH_MAX, STRETCH_MIN, wildness } from '../engine/title/fit';
import type { PortfolioMode, ProjectEntry } from '../types/project';

/** Il titolo riempie sempre la fascia: è la larghezza delle lettere a cambiare, non lo spazio attorno. */
export function HeroBackdropTitle({ project, mode }: { project: ProjectEntry; mode: PortfolioMode }) {
  const box = useRef<HTMLHeadingElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const cache = useRef(new Map<string, readonly [number, number]>());
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [fontReady, setFontReady] = useState(false);

  useLayoutEffect(() => {
    const element = box.current!;
    const read = (): void => setBounds({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(read);
    observer.observe(element);
    read();
    let alive = true;
    document.fonts
      .load('900 100px Anybody')
      .catch(() => [])
      .then(() => {
        cache.current.clear();
        if (alive) setFontReady(true);
      });
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, []);

  const isWild = mode === 'bsides';
  const [lines, setLines] = useState<FittedLine[]>([]);
  useLayoutEffect(() => {
    if (!fontReady || bounds.width === 0) return;
    const measure: Measure = (text) => {
      const known = cache.current.get(text);
      if (known) return known;
      const span = ruler.current!;
      span.textContent = text;
      span.style.fontStretch = `${STRETCH_MIN}%`;
      const narrow = span.getBoundingClientRect().width / 100;
      span.style.fontStretch = `${STRETCH_MAX}%`;
      const result = [narrow, span.getBoundingClientRect().width / 100] as const;
      cache.current.set(text, result);
      return result;
    };
    const width = bounds.width * (isWild ? 0.97 : 0.995);
    setLines(composeTitle(project.title, project.titleLines, width, bounds.height, measure));
  }, [project, bounds, fontReady, isWild]);

  const letters = useMemo(() => lines.map((line) => (isWild ? [...line.text] : [])), [lines, isWild]);

  return (
    <h1 ref={box} className="hero-title" aria-label={project.title}>
      <span ref={ruler} className="hero-ruler" aria-hidden="true" />
      {lines.map((line, i) => (
        <span
          key={line.text}
          className="hero-line"
          aria-hidden="true"
          style={{ '--size': `${line.size}px`, '--stretch': `${line.stretch}%`, '--y': `${line.y}px` } as React.CSSProperties}
        >
          {isWild
            ? letters[i]!.map((letter, j) => (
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
