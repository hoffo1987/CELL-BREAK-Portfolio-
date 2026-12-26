import { type CSSProperties, Fragment, type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { arrivalAt } from './calendar';
import { KIND_NAMES, type KindName, tonesOf } from './colors';
import { garden, HOUR, LAWN, lawnOf, skyOf, STAR_HEIGHT, TILE, VIEW, type ViewName, view } from './drawings';
import { type Elevation, elevationOf, greatPagoda, isletBlock, paintElevation, smallPagoda } from './elevation';
import type { IsletName } from './islets';
import { type Painter, Pixels } from './Pixels';
import { HOURS, SEASONS } from './state';
import { CUBE_CUE, getPointed, onPointed, wordPress } from './wire';

/** Le figure della scheda: quasi tutte si premono, e ciò che si indica si accende nel giardino. */

interface MomentProps {
  season: number;
  hour: number;
  goTo(season: number | null, hour: number | null): void;
}
const style = (values: Record<string, string | number>): CSSProperties => values as CSSProperties;

/** Vero finché la scena segue questa cosa, che la si indichi col mouse, col dito o con la tastiera. */
export const useLit = (cue: string): true | undefined => useSyncExternalStore(onPointed, () => getPointed() === cue) || undefined;

// ------------------------------------------------------------------ i sedici giardini

const TILES: readonly (readonly Painter[])[] = SEASONS.map((_, s) => HOURS.map((__, h) => garden(s, h)));

export function Sixteen({ season, hour, goTo }: MomentProps) {
  return (
    <table className="gd-sixteen" data-reveal="">
      <caption>I sedici giardini, da premere</caption>
      <thead>
        <tr>
          <td />
          {HOURS.map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {SEASONS.map((row, s) => (
          <tr key={row}>
            <th scope="row">{row}</th>
            {HOURS.map((column, h) => (
              <td key={column}>
                <button
                  type="button"
                  aria-label={`${row}, ${column}`}
                  aria-pressed={s === season && h === hour}
                  style={style({ '--i': s + h })}
                  onClick={() => goTo(s, h)}
                >
                  <Pixels {...TILE} paint={TILES[s]![h]!} />
                </button>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ------------------------------------------------------------------ la griglia

/** Lo spigolo di un parallelepipedo visto di tre quarti, con le tacche ogni dieci cubi e le tre misure accanto. */
export function GridBox({ value }: { value: string }) {
  const [wide, tall, deep] = (value.match(/\d+/g) ?? []).map(Number) as [number, number, number];
  // Assonometria: la larghezza va a destra in giù, la profondità a sinistra in giù, l'altezza dritta.
  const at = (x: number, y: number, z: number): [number, number] => [(x - z) * 0.866, (x + z) * 0.5 - y];
  const line = (a: [number, number], b: [number, number]): string => `M${a.map((v) => v.toFixed(1)).join(' ')}L${b.map((v) => v.toFixed(1)).join(' ')}`;
  const edges = [
    line(at(0, 0, deep), at(wide, 0, deep)) + line(at(wide, 0, deep), at(wide, 0, 0)),
    line(at(0, 0, deep), at(0, tall, deep)) + line(at(wide, 0, deep), at(wide, tall, deep)) + line(at(wide, 0, 0), at(wide, tall, 0)),
    [at(0, tall, 0), at(wide, tall, 0), at(wide, tall, deep), at(0, tall, deep)].map((p, i, all) => line(p, all[(i + 1) % 4]!)).join(''),
  ];
  const ticks: string[] = [];
  for (let i = 10; i < wide; i += 10) ticks.push(line(at(i, 0, deep), at(i, tall, deep)));
  for (let i = 10; i < deep; i += 10) ticks.push(line(at(wide, 0, i), at(wide, tall, i)));
  for (let i = 10; i < tall; i += 10) ticks.push(line(at(0, i, deep), at(wide, i, deep)) + line(at(wide, i, deep), at(wide, i, 0)));
  const label = (value: number, [x, y]: [number, number], anchor: 'start' | 'middle' | 'end'): ReactNode => (
    <text x={x} y={y} textAnchor={anchor}>
      {value}
    </text>
  );
  const [left, right] = [at(wide / 2, 0, deep), at(wide, 0, deep / 2)];
  return (
    <svg className="gd-box" data-reveal="" viewBox="-150 -150 306 306" aria-hidden="true">
      <path className="gd-box-ticks" d={ticks.join('')} />
      {edges.map((d, i) => (
        <path key={d} className="gd-box-edge" d={d} pathLength="1" style={style({ '--i': i })} />
      ))}
      {label(wide, [left[0] - 8, left[1] + 24], 'end')}
      {label(deep, [right[0] + 8, right[1] + 24], 'start')}
      {label(tall, [at(wide, 0, 0)[0] + 8, at(wide, tall / 2, 0)[1]], 'start')}
    </svg>
  );
}

// ------------------------------------------------------------------ la cartella dei cubi

/** Da `tegolaTurchese` a «tegola turchese». */
const spoken = (name: string): string => name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);

/** I 52 tipi di cubo: una colonna per tipo, una riga per stagione. Indicando una tinta si accendono nel giardino tutti i cubi di quel tipo. */
export function CubeChart({ season, goTo, isLive }: MomentProps & { isLive: boolean }) {
  const [pointed, setPointed] = useState<KindName | null>(null);
  const invitation = isLive ? 'Indica un colore: nel giardino si accendono i suoi cubi.' : 'Indica un colore per sapere di che cubo è.';
  const read = (target: EventTarget): void => {
    const cue = target instanceof Element ? target.closest<SVGElement>('[data-cue]')?.dataset.cue : undefined;
    setPointed(cue ? (cue.slice(CUBE_CUE.length) as KindName) : null);
  };
  return (
    <figure className="gd-chart" data-reveal="">
      <figcaption>La cartella dei cubi: una colonna per ogni tipo, una riga per ogni stagione.</figcaption>
      <div onPointerOver={(event) => read(event.target)} onPointerLeave={(event) => event.pointerType === 'mouse' && setPointed(null)}>
        {SEASONS.map((row, s) => (
          <button key={row} type="button" aria-pressed={s === season} onClick={() => goTo(s, null)}>
            <span>{row}</span>
            <Swatches season={s} />
          </button>
        ))}
      </div>
      <p aria-hidden="true">{pointed ? spoken(pointed) : invitation}</p>
    </figure>
  );
}

function Swatches({ season }: { season: number }) {
  return (
    <svg viewBox={`0 0 ${KIND_NAMES.length} 3`} preserveAspectRatio="none" shapeRendering="crispEdges" aria-hidden="true">
      {KIND_NAMES.map((name, x) => {
        const tones = tonesOf(name, season);
        return (
          <g key={name} data-cue={`${CUBE_CUE}${name}`}>
            {[0, 1, 2].map((y) => (
              <rect key={y} x={x} y={y} width="1" height="1" fill={`#${tones[y % tones.length]!}`} />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

// ------------------------------------------------------------------ la giornata

/** Quattro cieli in fila: l'astro corre da uno all'altro e sulla notte diventa la luna. */
export function DayStrip({ season, hour, goTo }: MomentProps) {
  const skies = useMemo(() => HOURS.map((_, h) => skyOf(season, h)), [season]);
  return (
    <div className="gd-day" data-reveal="" data-hour={hour} style={style({ '--at': hour, '--high': STAR_HEIGHT[hour]! })} role="group" aria-label="Ora del giorno">
      {HOURS.map((name, h) => (
        <button key={name} type="button" aria-pressed={h === hour} style={style({ '--i': h })} onClick={() => goTo(null, h)}>
          <i className="gd-day-sky">
            <Pixels {...HOUR} paint={skies[h]!} />
          </i>
          <span>{name}</span>
        </button>
      ))}
      <i aria-hidden="true" />
    </div>
  );
}

// ------------------------------------------------------------------ i prospetti

/** I prospetti si calcolano dai cubi veri: si fa a pagina già aperta, uno alla volta (`turn`), senza fermare chi scorre. */
export function useIdle<T>(make: () => T, turn: number): T | null {
  const [made, setMade] = useState<T | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setMade(make()), 900 + turn * 220);
    return () => clearTimeout(timer);
  }, [make, turn]);
  return made;
}

interface DrawnProps extends Pick<MomentProps, 'season' | 'hour'> {
  cue: string;
  make: () => Elevation;
  turn: number;
  /** A che punto della fila arriva. */
  order?: number;
}

function Drawn({ cue, make, turn, order = 0, season, hour }: DrawnProps) {
  const drawn = useIdle(make, turn);
  const isNight = hour > 1;
  const paint = useMemo(() => drawn && paintElevation(drawn, { season, isNight }), [drawn, season, isNight]);
  return (
    <div data-cue={cue} data-lit={useLit(cue)} style={style({ '--i': order })}>
      {drawn && paint && <Pixels wide={drawn.wide} tall={drawn.tall} paint={paint} />}
    </div>
  );
}

/** Le due pagode di fronte, alla stessa scala: salgono dal basso, una fila di cubi alla volta. */
export function Pagodas({ season, hour }: Pick<MomentProps, 'season' | 'hour'>) {
  const lawn = useMemo(() => lawnOf(season, hour), [season, hour]);
  return (
    <div className="gd-pagodas" data-reveal="" aria-hidden="true">
      <Drawn cue="grande" make={greatPagoda} turn={0} season={season} hour={hour} />
      <Drawn cue="piccola" make={smallPagoda} turn={1} season={season} hour={hour} />
      <Pixels {...LAWN} paint={lawn} className="gd-lawn" />
    </div>
  );
}

const ISLET_NAMES = ['ciliegio', 'pino', 'acero', 'santuario'] as const satisfies readonly IsletName[];
const ISLET_MAKERS = ISLET_NAMES.map((name) => () => elevationOf(isletBlock(name)));

export function Islets({ season, hour }: Pick<MomentProps, 'season' | 'hour'>) {
  return (
    <div className="gd-islets" data-reveal="" aria-hidden="true">
      {ISLET_NAMES.map((name, i) => (
        <Drawn key={name} cue={name} make={ISLET_MAKERS[i]!} turn={2 + i} order={i} season={season} hour={hour} />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ le sei inquadrature

/** Le sei dell'originale, con la stagione e l'ora che si trovano andandoci. */
const VIEWS: readonly { name: ViewName; label: string }[] = [
  { name: 'isola', label: "L'isola intera" },
  { name: 'pagoda', label: 'La grande pagoda' },
  { name: 'torii', label: 'Il torii' },
  { name: 'cascata', label: 'La cima della cascata' },
  { name: 'zen', label: 'Il giardino zen con la casa da tè' },
  { name: 'nuvole', label: 'Le nuvole' },
];
const VIEW_PAINTERS = VIEWS.map(({ name }) => {
  const { season, hour } = arrivalAt(name);
  return view(name, SEASONS.indexOf(season), HOURS.indexOf(hour));
});

export function Views({ visit }: { visit(shot: string): void }) {
  return (
    <ul className="gd-views" data-reveal="">
      {VIEWS.map(({ name, label }, i) => (
        <li key={name} style={style({ '--i': i })}>
          <button type="button" onClick={() => visit(name)}>
            <i className="gd-view">
              <Pixels {...VIEW} paint={VIEW_PAINTERS[i]!} />
            </i>
            <span>{label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ parole che indicano

/** Una parola che indica una cosa della scena. È un pulsante perché ci arrivino anche la tastiera e il dito; per la tastiera basta il fuoco. */
export function Word({ cue, children }: { cue: string; children: string }) {
  return (
    <button type="button" className="gd-word" data-cue={cue} data-lit={useLit(cue)} aria-description="Si vede nella scena" onClick={wordPress.ask}>
      {children}
    </button>
  );
}

/** Un testo in cui alcune parole indicano. */
export function Pointing({ text, cues }: { text: string; cues: Readonly<Record<string, string>> }) {
  const words = Object.keys(cues);
  if (words.length === 0) return text;
  const pieces = text.split(new RegExp(`(${words.join('|')})`));
  return pieces.map((piece, i) =>
    cues[piece] ? (
      <Word key={i} cue={cues[piece]}>
        {piece}
      </Word>
    ) : (
      <Fragment key={i}>{piece}</Fragment>
    ),
  );
}
