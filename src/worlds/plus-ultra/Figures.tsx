import { type CSSProperties, useEffect, useRef } from 'react';
import { ICON_OF_POWER, ICONS } from './icons';
import { asked } from './link';
import { Symbol } from './Marks';
import { useSignal, writeSignal } from './signals';

/**
 * I disegni delle sette vignette della scheda: ognuno dice con le sue figure ciò che c'è scritto sotto. Quelli che si toccano parlano
 * con la tavola attraverso i `data-cue`; con `isStill` la tavola non c'è, e il numero lo scrivono da soli.
 */

// ---------------------------------------------------------------- il sorteggio

/** Il biglietto mentre la ruota gira: i simboli passano così in fretta che restano solo righe. */
const RUSH = [-1.05, -0.82, -0.7, -0.4, -0.28, 0.02, 0.3, 0.4, 0.68, 0.92, 1.06].map((y, i) => `M${-2.2 + ((i * 7) % 5) * 0.18} ${y}H${2.2 - ((i * 3) % 4) * 0.22}`).join('');

/** Le probabilità scritte grandi quanto pesano, un biglietto su venti che non vince, e il biglietto uscito dalla ruota della tavola. */
export function Odds({ text }: { text: string }) {
  const [common, rare] = text.match(/\d+%/g) ?? [];
  const drawn = useSignal('--pu-draw', ICON_OF_POWER[0]);
  return (
    <div className="pu-art pu-odds" aria-hidden="true">
      <p>
        <b>{common}</b> <span>poteri comuni</span>
      </p>
      <p>
        <b>{rare}</b> <span>i più rari</span>
      </p>
      <svg className="pu-twenty" viewBox="0 0 200 14" preserveAspectRatio="none">
        {Array.from({ length: 20 }, (_, i) => (
          <path key={i} d={`M${i * 10 + 1.6} 1h8l-2.6 12h-8z`} data-ink={i === 13 ? 'vuoto' : undefined} />
        ))}
      </svg>
      <div className="pu-ticket">
        {/* Cambiando chiave il disegno riparte da capo: ogni biglietto nuovo si timbra. */}
        <svg key={drawn} viewBox="-1.25 -1.25 2.5 2.5" data-draw={drawn === -2 ? 'gira' : drawn < 0 ? 'niente' : 'uscito'}>
          {drawn >= 0 ? <Symbol marks={ICONS[drawn]!} /> : <path d={drawn === -2 ? RUSH : 'M-.7 .8L.7 -.8'} />}
        </svg>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- la diagnosi

/** Un osso del dito visto di fianco, coricato: due capi grossi e il gambo stretto. */
const bone = (a: number, b: number): string =>
  [
    `M${a} 47C${a + 14} 44 ${a + 13} 56 ${a + 24} 56L${b - 22} 56C${b - 13} 56 ${b - 14} 46 ${b} 47`,
    `C${b + 9} 49 ${b + 8} 60 ${b + 3} 65C${b + 8} 70 ${b + 9} 81 ${b} 83C${b - 14} 84 ${b - 13} 74 ${b - 22} 74`,
    `L${a + 24} 74C${a + 13} 74 ${a + 14} 86 ${a} 83C${a - 9} 81 ${a - 8} 70 ${a - 3} 65C${a - 8} 60 ${a - 9} 49 ${a} 47Z`,
  ].join('');
/** Dove cadono le ossa e le articolazioni nelle due lastre, dalla base alla punta. */
const TOES = [
  { bones: [[-40, 88], [114, 172]], joints: [101] },
  { bones: [[-40, 52], [78, 114], [140, 176]], joints: [65, 127] },
] as const;

/** Le due lastre: si scelgono qui o sul piede della tavola, e valgono per tutt'e due. Il tempo è quello della striscia nella tavola. */
export function Plates({ isStill }: { isStill: boolean }) {
  const joints = useSignal('--pu-joints', 1);
  const tenths = useSignal('--pu-tenths', 35);
  return (
    <div className="pu-art pu-xray">
      <p className="pu-count" aria-hidden="true">
        <b>{(tenths / 10).toFixed(1).replace('.', ',')}</b> <span>secondi</span>
      </p>
      <div className="pu-plates" role="group" aria-label="Lastre del dito">
        {TOES.map(({ bones, joints: knuckles }, i) => (
          <button
            key={i}
            type="button"
            className="pu-plate"
            data-cue={i === 0 ? 'una' : 'due'}
            aria-pressed={joints === i + 1}
            onClick={() => isStill && writeSignal('--pu-joints', i + 1)}
          >
            <svg viewBox="-34 -8 154 200" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
              {/* Il dito è disegnato coricato e messo in piedi qui. */}
              <g transform="matrix(0 -1 1 0 0 216)">
                <path className="pu-flesh" d="M-30 14C60 10 120 22 168 24C206 26 214 48 212 66C208 96 184 106 150 108C100 112 60 110 -30 122Z" />
                {bones.map(([from, to]) => (
                  <path key={to} className="pu-bone" d={bone(from, to)} />
                ))}
                {knuckles.map((x) => (
                  <circle key={x} cx={x} cy="65" r="10" />
                ))}
              </g>
            </svg>
            <span>
              {i === 0 ? 'Una' : 'Due'}
              <span className="visually-hidden"> {i === 0 ? 'articolazione' : 'articolazioni'}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- la fiala

/** Il numero dieci fatto con dieci parallelepipedi, contati: angolo, misure e inchiostro. In ordine di caduta, che è anche chi copre chi. */
const BLOCKS = [
  [56, 236, 160, 42, 'carta'],
  [282, 236, 200, 42, 'carta'],
  [110, 84, 60, 148, 'vetro'],
  [282, 160, 42, 72, 'nero'],
  [282, 80, 42, 72, 'nero'],
  [328, 124, 108, 108, 'colore'],
  [440, 160, 42, 72, 'nero'],
  [440, 80, 42, 72, 'nero'],
  [64, 34, 106, 42, 'carta'],
  [282, 30, 200, 42, 'carta'],
] as const;
const [DEEP_X, DEEP_Y] = [24, -17];
/** I pixel chiari del liquido, sul blocco colorato. */
const FOAM = [[12, 14], [24, 26], [72, 52], [84, 40], [36, 82]] as const;

export function TenBlocks() {
  return (
    <svg className="pu-art pu-ten" viewBox="12 -8 520 304" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <pattern id="pu-punti" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <circle cx="3.5" cy="3.5" r="1.9" />
        </pattern>
      </defs>
      {BLOCKS.map(([x, y, w, h, ink], i) => (
        <g key={i} data-ink={ink} style={{ '--i': i } as CSSProperties}>
          <path className="pu-top" d={`M${x} ${y}l${DEEP_X} ${DEEP_Y}h${w}l${-DEEP_X} ${-DEEP_Y}z`} />
          <path className="pu-side" d={`M${x + w} ${y}l${DEEP_X} ${DEEP_Y}v${h}l${-DEEP_X} ${-DEEP_Y}z`} />
          <path className="pu-shade" d={`M${x + w} ${y}l${DEEP_X} ${DEEP_Y}v${h}l${-DEEP_X} ${-DEEP_Y}z`} />
          <path className="pu-front" d={`M${x} ${y}h${w}v${h}h${-w}z`} />
          {ink === 'vetro' && <path className="pu-glint" d={`M${x + 12} ${y + 88}L${x + 44} ${y + 26}M${x + 14} ${y + 108}L${x + 46} ${y + 46}`} />}
          {ink === 'nero' && <path className="pu-glint" d={`M${x + 12} ${y + 10}v${h - 20}`} />}
          {ink === 'colore' && <path className="pu-foam" d={FOAM.map(([dx, dy]) => `M${x + dx} ${y + dy}h12v12h-12z`).join('')} />}
        </g>
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------- il patto

const DEALS = [
  { cue: 'ritenta', label: 'Ritenta la sorte' },
  { cue: 'scegli', label: 'Scegli fra tre' },
  { cue: 'passa', label: 'Passa la fiala' },
] as const;

/** Le tre schede della schermata: ognuna apre la sua vignetta nella tavola. */
export function Deals({ isStill }: { isStill: boolean }) {
  const open = useSignal('--pu-open', -1);
  return (
    <div className="pu-art pu-deals" role="group" aria-label="Le tre scelte">
      {DEALS.map(({ cue, label }, i) => (
        <button key={cue} type="button" className="pu-card" data-cue={cue} aria-pressed={open === i} onClick={() => isStill && writeSignal('--pu-open', i)}>
          <svg viewBox="-1.5 -1.9 3 3.8" aria-hidden="true">
            {i === 0 && (
              <>
                <path className="pu-line" d="M.98 .52A1.12 1.12 0 1 1 1.08 -.34" />
                <path d="M1.5 -.72L1.1 .12L.5 -.5Z" />
                <path className="pu-line" d="M-.34 -.36A.36 .34 0 1 1 .14 -.05Q0 .04 0 .26" />
                <path className="pu-line" d="M0 .62h0" />
              </>
            )}
            {i === 1 &&
              [ICON_OF_POWER[1], ICON_OF_POWER[3], ICON_OF_POWER[2]].map((icon, k) => (
                <g key={icon} transform={`rotate(${(k - 1) * 17} 0 2.2) translate(${(k - 1) * 0.12} ${k === 1 ? -0.12 : 0})`}>
                  <path className="pu-paper" d="M-.52 -.95h1.04v1.66h-1.04z" />
                  <Symbol marks={ICONS[icon]!} y={-0.12} size={0.36} />
                </g>
              ))}
            {i === 2 && (
              <g transform="skewX(-12)">
                <path className="pu-paper" d="M-.36 -.86h.72v1.5h-.72z" />
                <path className="pu-dye" d="M-.36 -.2h.72v.84h-.72z" />
                <path className="pu-line" d="M-.36 -.86h.72v1.5h-.72z" />
                <path d="M-.52 -1.16h1.04v.34h-1.04zM-.2 -1.42h.4v.3h-.4zM-.56 .6h1.12v.46h-1.12z" />
                <path className="pu-line" d="M-1.02 1.44h1.9" />
                <path d="M.72 1.1L1.3 1.44L.72 1.78Z" />
              </g>
            )}
          </svg>
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- il costo

/** Il termometro da trascinare: muove quello della tavola, e lo segue quando a muoversi è l'altro. */
export function Ruler({ isStill }: { isStill: boolean }) {
  const heat = Math.round(useSignal('--pu-heat', -35));
  const input = useRef<HTMLInputElement>(null);
  const isHeld = useRef(false);
  useEffect(() => {
    if (!isHeld.current) input.current!.value = String(heat);
  }, [heat]);
  const set = (value: number): void => {
    if (isStill) writeSignal('--pu-heat', value);
    else asked.heat = value / 100;
  };
  return (
    <div className="pu-art pu-ruler" style={{ '--at': (heat + 100) / 200 } as CSSProperties}>
      <div className="pu-scale" aria-hidden="true">
        {[-100, -50, 0, 50, 100].map((mark) => (
          <span key={mark} style={{ '--at': (mark + 100) / 200 } as CSSProperties}>
            {mark > 0 ? `+${mark}` : mark}
          </span>
        ))}
      </div>
      <p className="pu-degrees" aria-hidden="true">
        <b>{heat > 0 ? `+${heat}` : heat}</b>
      </p>
      <input
        ref={input}
        type="range"
        min={-100}
        max={100}
        defaultValue={heat}
        aria-label="Temperatura"
        onChange={(event) => set(event.currentTarget.valueAsNumber)}
        onPointerDown={() => (isHeld.current = true)}
        onPointerUp={() => (isHeld.current = false)}
        onPointerCancel={() => (isHeld.current = false)}
      />
    </div>
  );
}

// ---------------------------------------------------------------- l'interfaccia

/** Un pannello montato con le quattro regole del renderer, quotato come un disegno tecnico: l'angolo a sinistra, il bordo sotto la lente a destra. */
export function Pane() {
  return (
    <div className="pu-art pu-pane" aria-hidden="true">
      <i data-layer="ombra" />
      <i data-layer="faccia" />
      <i data-layer="retino" />
      <i data-layer="bordo" />
      <svg viewBox="0 0 620 310">
        <g data-layer="gradi">
          <path d="M70 290V54M70 290L120 54" />
          <path className="pu-arc" d="M70 94A196 196 0 0 1 110.700 98.300" />
          <text x="96" y="42">
            12°
          </text>
        </g>
        <g data-layer="bordo">
          <circle cx="470" cy="66" r="44" />
          <path className="pu-close" d="M430 50H484L471.500 108.500" />
          <path d="M443 82H463M456 75L463 82L456 89M508 82H490M497 75L490 82L497 89" />
          <text x="566" y="80">
            2 px
          </text>
        </g>
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------- il colpo

/** Le quarantotto linee, una per una: base sul bordo della vignetta e punta verso il centro. */
const RAYS = Array.from({ length: 48 }, (_, i) => {
  const roll = (seed: number): number => (((Math.sin(i * 127.1 + seed * 311.7) * 43758.5453) % 1) + 1) % 1;
  const turn = ((i + roll(1) * 0.5) / 48) * Math.PI * 2;
  const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
  const edge = Math.min(56 / Math.abs(dx || 1e-6), 56 / Math.abs(dy || 1e-6));
  const thick = 1 + roll(2) * 2.3;
  const tip = edge * (0.52 + roll(3) * 0.3);
  const at = (r: number, side: number): string => `${(50 + dx * r - dy * side).toFixed(2)} ${(50 + dy * r + dx * side).toFixed(2)}`;
  return `M${at(edge, thick)}L${at(tip, 0)}L${at(edge, -thick)}Z`;
}).join('');

export const Rays = () => (
  <svg className="pu-art pu-rays" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <path d={RAYS} />
  </svg>
);

/** La vita di chi prende i colpi: nella tavola nessuno ne toglie più del 60%. */
export function Life({ text }: { text: string }) {
  return (
    <div className="pu-life" aria-hidden="true">
      <i />
      <b>{text.match(/\d+%/)?.[0]}</b>
    </div>
  );
}
