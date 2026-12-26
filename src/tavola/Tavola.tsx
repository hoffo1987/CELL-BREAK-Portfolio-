import { Fragment, type PointerEvent as ReactPointerEvent, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { detectCapabilities, savesData } from '../capabilities/detectCapabilities';
import { createTitleRuler } from '../components/titleRuler';
import { wildness } from '../engine/title/fit';
import { PROJECTS } from '../state/projects';
import { accentOf } from '../state/theme';
import type { ProjectEntry } from '../types/project';
import { platesOf } from './PagePrinter';
import { type Lettering, Sheet, type SheetHooks } from './Sheet';
import './tavola.css';

export interface TavolaHandle {
  /** Dalla base alla tavola, uscendo dalla vignetta del progetto in scena. */
  open(projectId: string): void;
  /** Dentro la vignetta di un progetto; senza, si torna in quella da cui si era usciti. */
  enter(projectId?: string): void;
  /** Dentro la vignetta scelta adesso. */
  choose(): void;
  /** Un passo nella griglia. */
  move(dx: number, dy: number): void;
  /** Alla prima vignetta dell'altro lato. */
  flip(): void;
  /** Via la tavola senza passaggi. */
  dismiss(): void;
  /** Aperta o in apertura: falso mentre ci si tuffa in una vignetta. */
  readonly isOpen: boolean;
  readonly isCovering: boolean;
}

export type TavolaHooks = Omit<SheetHooks, 'measure' | 'stage' | 'onTitles' | 'onFocus'> & {
  /** Si è passati su un'altra vignetta, col puntatore o coi tasti. */
  onBrowse(): void;
};

interface TavolaProps {
  ref: Ref<TavolaHandle>;
  open: boolean;
  projectId: string;
  /** Il palco 3D dipinge ed è acceso: la vignetta scelta può prendere vita. */
  canLive: boolean;
  hooks: TavolaHooks;
}

const SIDES = [
  { mode: 'main', label: 'MAIN' },
  { mode: 'bsides', label: 'B-SIDES' },
] as const;
const FOLDER = `${import.meta.env.BASE_URL}stages/`;
const indexOf = (id: string): number => PROJECTS.findIndex((project) => project.id === id);
const numberOf = ({ id, mode }: ProjectEntry): string =>
  String(PROJECTS.filter((project) => project.mode === mode).findIndex((project) => project.id === id) + 1).padStart(2, '0');

/** Porta le stampe nella memoria del browser, una alla volta. */
export async function preloadTavola(): Promise<void> {
  if (savesData()) return;
  for (const { artifact } of PROJECTS) {
    for (const url of platesOf(FOLDER, artifact)) {
      try {
        await (await fetch(url, { priority: 'low' })).blob();
      } catch {
        // Senza rete se ne riparla quando si apre la tavola.
        return;
      }
    }
  }
}

function Title({ project, title }: { project: ProjectEntry; title: Lettering | undefined }) {
  const isWild = project.mode === 'bsides';
  return (
    <span className="panel-title" aria-hidden="true">
      {title?.lines.map(({ text, size, stretch, y }) => (
        <Fragment key={text}>
          {/* Non si vede, ma tiene separate le parole per chi legge il testo della pagina. */}{' '}
          <span style={{ '--size': `${size}px`, '--stretch': `${stretch}%`, '--y': `${y}px` } as React.CSSProperties}>
            {isWild
              ? [...text].map((letter, i) => (
                  <i key={i} style={{ '--wild': wildness(text, i) } as React.CSSProperties}>
                    {letter === ' ' ? '\u00a0' : letter}
                  </i>
                ))
              : text}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/** La tavola indice: tutti i progetti in una pagina di fumetto. La stampa `PagePrinter`, la muove `Sheet`; qui ci sono i pulsanti veri. */
export function Tavola({ ref, open, projectId, canLive, hooks }: TavolaProps) {
  const layer = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const items = useRef<HTMLButtonElement[]>([]);
  const tabs = useRef<HTMLElement[]>([]);
  const sheet = useRef<Sheet | null>(null);
  const latest = useRef(hooks);
  const press = useRef<{ id: number; x: number; y: number } | null>(null);
  const [focused, setFocused] = useState(() => indexOf(projectId));
  const [titles, setTitles] = useState<readonly Lettering[]>([]);
  const [isOver, setIsOver] = useState(false);

  useLayoutEffect(() => {
    latest.current = hooks;
  });

  useLayoutEffect(() => {
    const { measure, forget } = createTitleRuler(() => ruler.current!);
    const host = layer.current!;
    const instance = new Sheet(
      PROJECTS,
      { layer: host, canvas: canvas.current!, frame: frame.current!, page: page.current!, items: items.current, tabs: tabs.current },
      {
        measure,
        stage: () => document.querySelector<HTMLElement>('.layer-stage'),
        onTitles: setTitles,
        onFocus: (index, isChosen) => {
          setFocused(index);
          if (isChosen) latest.current.onBrowse();
        },
        prepare: (project) => latest.current.prepare(project),
        perform: (project, direction) => latest.current.perform(project, direction),
        onAlive: () => latest.current.onAlive(),
        onDive: () => latest.current.onDive(),
        onScale: (k) => latest.current.onScale(k),
        onLanding: (project) => latest.current.onLanding(project),
        onArrival: () => latest.current.onArrival(),
      },
      { folder: FOLDER, reducedMotion: detectCapabilities().reducedMotion },
    );
    sheet.current = instance;
    if (import.meta.env.DEV) Object.assign(window, { tavola: instance });
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(host);
    void document.fonts.load('900 100px Anybody').then(
      () => {
        forget();
        instance.resize();
      },
      // Chi blocca i caratteri scaricati tiene quello di ripiego, già misurato.
      () => undefined,
    );
    return () => {
      observer.disconnect();
      instance.dispose();
    };
  }, []);

  useEffect(() => {
    sheet.current?.setLive(canLive);
  }, [canLive]);

  useImperativeHandle(
    ref,
    (): TavolaHandle => ({
      open(id) {
        const index = indexOf(id);
        sheet.current?.open(index);
        // Il fuoco va sulla vignetta del progetto in scena: da lì frecce, Tab e Invio fanno il resto. Prima di aprirsi la pagina è nascosta e non può riceverlo.
        items.current[index]?.focus({ preventScroll: true });
      },
      enter: (id) => sheet.current?.enter(id === undefined ? undefined : indexOf(id)),
      choose: () => sheet.current?.enter(sheet.current.focused),
      move(dx, dy) {
        sheet.current?.move(dx, dy);
        // Con la tastiera il fuoco vero segue la vignetta scelta.
        const active = document.activeElement;
        if (active && page.current?.contains(active)) items.current[sheet.current!.focused]?.focus({ preventScroll: true });
      },
      flip() {
        const { mode } = PROJECTS[sheet.current!.focused]!;
        sheet.current!.select(PROJECTS.findIndex((project) => project.mode !== mode));
      },
      dismiss: () => sheet.current?.dismiss(),
      get isOpen() {
        return sheet.current?.isOpen ?? false;
      },
      get isCovering() {
        return sheet.current?.isCovering ?? false;
      },
    }),
    [],
  );

  const point = (event: ReactPointerEvent): number | null => {
    const index = sheet.current?.point(event.clientX, event.clientY) ?? null;
    setIsOver(index !== null);
    return index;
  };
  const chosen = PROJECTS[focused] ?? PROJECTS[0]!;

  return (
    <nav
      ref={layer}
      id="tavola"
      className="layer-index"
      aria-label="Indice dei progetti"
      inert={!open}
      data-over={isOver}
      onPointerMove={(event) => {
        if (event.pointerType !== 'touch' || press.current) point(event);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        press.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        sheet.current?.lift();
        point(event);
      }}
      onPointerUp={(event) => {
        const from = press.current;
        press.current = null;
        if (!from || from.id !== event.pointerId) return;
        const index = point(event);
        if (event.pointerType === 'touch') sheet.current?.lift();
        // Una pennellata lunga colora e basta; un tocco sceglie.
        if (index !== null && Math.hypot(event.clientX - from.x, event.clientY - from.y) < 12) sheet.current?.enter(index);
      }}
      onPointerCancel={() => {
        press.current = null;
        sheet.current?.lift();
      }}
      onPointerLeave={() => {
        sheet.current?.lift();
        setIsOver(false);
      }}
    >
      <canvas ref={canvas} className="index-canvas" aria-hidden="true" />
      <div ref={frame} className="index-frame" />
      <span ref={ruler} className="hero-ruler" aria-hidden="true" />
      <div ref={page} className="index-page">
        {SIDES.map(({ mode, label }, side) => (
          <section key={mode} aria-label={label}>
            <h2
              ref={(element) => {
                if (element) tabs.current[side] = element;
              }}
              className="index-tab"
            >
              <span>{label}</span>
            </h2>
            <ul>
              {PROJECTS.map((project, i) =>
                project.mode === mode ? (
                  <li key={project.id}>
                    <button
                      ref={(element) => {
                        if (element) items.current[i] = element;
                      }}
                      type="button"
                      className="panel"
                      style={accentOf(project) as React.CSSProperties}
                      data-mode={mode}
                      data-chosen={i === focused}
                      aria-current={project.id === projectId}
                      // Lo stesso testo stampato nella vignetta, numero compreso: chi detta a voce legge quello.
                      aria-label={`${numberOf(project)} ${titles[i]?.lines.map(({ text }) => text).join(' ') ?? project.title}: ${project.kind}`}
                      onClick={() => sheet.current?.enter(i)}
                      onFocus={(event) => {
                        // Il fuoco messo dalla pagina dopo un clic non è una scelta.
                        if (event.currentTarget.matches(':focus-visible')) sheet.current?.select(i);
                      }}
                    >
                      <span className="panel-still" style={{ '--still': `url("${FOLDER}${project.artifact}.webp")`, '--figure': `url("${FOLDER}${project.artifact}-figure.webp")` } as React.CSSProperties} aria-hidden="true" />
                      <b aria-hidden="true">{numberOf(project)}</b>
                      <Title project={project} title={titles[i]} />
                    </button>
                  </li>
                ) : null,
              )}
            </ul>
          </section>
        ))}
      </div>
      <footer className="index-caption">
        <p key={chosen.id}>
          <b>{chosen.kind}</b> <span>{chosen.tagline}</span>
        </p>
        <p className="index-keys" aria-hidden="true">
          <kbd>Invio</kbd> Entra <kbd>Esc</kbd> Torna
        </p>
      </footer>
    </nav>
  );
}
