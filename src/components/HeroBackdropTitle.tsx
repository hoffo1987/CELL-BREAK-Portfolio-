import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PortfolioMode, ProjectEntry } from '../types/project';

/** Metriche di Anybody Black, in em: altezza delle maiuscole. */
const CAP = 0.6875;
const STRETCH_MIN = 50;
const STRETCH_MAX = 150;
/** Aria tra due righe, in frazione dell'altezza disponibile. */
const LINE_GAP = 0.085;

interface FittedLine {
  text: string;
  size: number;
  stretch: number;
  y: number;
}

/** Larghezze a 1px di corpo con l'asse wdth al minimo e al massimo: in mezzo è lineare. */
type Measure = (text: string) => readonly [narrow: number, wide: number];

function fitLines(lines: string[], width: number, height: number, measure: Measure): { fitted: FittedLine[]; ink: number } {
  const gap = lines.length > 1 ? height * LINE_GAP : 0;
  const cap = (height - gap * (lines.length - 1)) / lines.length;
  let y = 0;
  let ink = 0;
  const fitted = lines.map((text) => {
    const [narrow, wide] = measure(text);
    let size = cap / CAP;
    const wanted = width / size;
    const stretch = STRETCH_MIN + ((wanted - narrow) / (wide - narrow)) * (STRETCH_MAX - STRETCH_MIN);
    // Più stretto di così il font non va: si rimpicciolisce il corpo.
    if (stretch < STRETCH_MIN) size = width / narrow;
    const line = { text, size, stretch: Math.min(STRETCH_MAX, Math.max(STRETCH_MIN, stretch)), y };
    y += size * CAP + gap;
    ink += size * CAP * Math.min(width, wide * size);
    return line;
  });
  return { fitted, ink };
}

/** Rumore stabile per lettera: la stessa parola è sempre storta nello stesso modo. */
const wildness = (text: string, index: number): number => {
  const seed = Math.sin((text.charCodeAt(index) + 1) * 12.9898 + index * 78.233) * 43758.5453;
  return Number(((seed - Math.floor(seed)) * 2 - 1).toFixed(3));
};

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
    // Una riga o due: vince la composizione che copre più superficie.
    const options = [[project.title], project.titleLines ?? [project.title]].map((option) =>
      fitLines(option, width, bounds.height, measure),
    );
    setLines(options.reduce((best, option) => (option.ink > best.ink * 1.02 ? option : best)).fitted);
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
