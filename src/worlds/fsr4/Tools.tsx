import './tools.css';
import type { CSSProperties, ReactNode } from 'react';
import { CHOICES, nameOf, renderedAt, TOUR } from './bench';
import { FALSE } from './colors';
import { MODES } from './diorama';
import { change, choiceNow, choose, TRIES, useSettings } from './settings';

/**
 * Gli strumenti della scheda: sotto ogni voce, la cosa di cui parla da provare con le mani.
 * Fanno gli stessi gesti della scena, dalla tastiera e con il dito.
 */

/** Lo stesso disco disegnato con i pixel di ogni modalità. */
const DISCS = MODES.map(({ ratio }) => {
  const side = Math.round(12 / ratio);
  let path = '';
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) if (Math.hypot((x + 0.5) / side - 0.5, (y + 0.5) / side - 0.5) < 0.5) path += `M${x} ${y}h1v1h-1z`;
  }
  return { side, path };
});

export function Modes() {
  const { isOn, mode, wanted } = useSettings();
  const now = isOn ? (wanted ?? mode) : -1;
  return (
    <fieldset className="fs4-tool fs4-choices" data-reveal>
      <legend className="visually-hidden">Modalità in uso</legend>
      {MODES.map(({ name, code }, i) => (
        <label key={code} data-cue={`modo-${i}`}>
          <input type="radio" name="fs4-modalita" checked={now === i} onChange={() => change({ isOn: true, wanted: i })} />
          <svg viewBox={`0 0 ${DISCS[i]!.side} ${DISCS[i]!.side}`} aria-hidden="true">
            <path d={DISCS[i]!.path} />
          </svg>
          <span>{name}</span>
          <span>{nameOf(i)}</span>
          <span>{renderedAt(i)}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** La linea di confronto della scena, da spostare anche senza puntatore. */
export function Compare() {
  const { split } = useSettings();
  const percent = Math.round((split ?? 0.5) * 100);
  return (
    <div className="fs4-tool fs4-compare" data-reveal style={{ '--at': percent / 100 } as CSSProperties}>
      <label htmlFor="fs4-confronto">Sposta la linea di confronto</label>
      <input
        id="fs4-confronto"
        type="range"
        min={0}
        max={100}
        value={percent}
        aria-valuetext={`${percent}% disegnato, ${100 - percent}% ricostruito`}
        onChange={(event) => change({ split: Number(event.target.value) / 100, isOn: true })}
      />
      <p aria-hidden="true">
        <span>disegnato</span>
        <span>ricostruito</span>
      </p>
    </div>
  );
}

const WAYS = [
  ['sinistra', FALSE.left, 180],
  ['destra', FALSE.right, 0],
  ['alto', FALSE.up, -90],
  ['basso', FALSE.down, 90],
] as const;

/** Che cosa dicono i falsi colori. */
export function Legend() {
  return (
    <div className="fs4-tool fs4-legend" data-reveal>
      <p>Il colore dice verso dove si è spostato ogni punto:</p>
      <ul>
        {WAYS.map(([way, color, turn]) => (
          <li key={way}>
            <svg viewBox="0 0 11 11" aria-hidden="true" style={{ background: color }}>
              <path d="M2 5h4V3h1v1h1v1h1v1H8v1H7v1H6V6H2z" transform={`rotate(${turn} 5.5 5.5)`} />
            </svg>
            {way}
          </li>
        ))}
      </ul>
    </div>
  );
}

const SIDES = [
  { name: 'OpenGL', work: 'disegna' },
  { name: 'DirectX 12', work: 'ricostruisce' },
] as const;

/** Chi lavora e chi aspetta, con la memoria in mezzo. */
export function Turns() {
  const { turn, turns } = useSettings();
  return (
    <div className="fs4-tool fs4-turns" data-reveal data-turn={turn}>
      {SIDES.map(({ name, work }, i) => (
        <p key={name} data-on={turn === i || undefined}>
          <b>{name}</b> <span>{turn === i ? work : 'aspetta'}</span>
        </p>
      ))}
      <span aria-hidden="true" />
      <button type="button" onClick={() => change({ turns: turns + 1 })}>
        Passa il turno
      </button>
    </div>
  );
}

/** La pagina nelle opzioni di Minecraft. */
export function Options() {
  const { isOn, mode, wanted, sharpness } = useSettings();
  return (
    <div className="fs4-tool fs4-options" data-reveal>
      <button type="button" role="switch" aria-checked={isOn} onClick={() => change({ isOn: !isOn })}>
        <span>FSR</span> <b>{isOn ? 'acceso' : 'spento'}</b>
      </button>
      <button
        type="button"
        aria-label={`Cambia modalità: ora ${MODES[mode]!.name}`}
        onClick={() => change({ isOn: true, wanted: ((wanted ?? mode) + 1) % MODES.length })}
      >
        <span>Modalità</span> <b>{isOn ? MODES[mode]!.name : '-'}</b>
      </button>
      <label>
        <span>Nitidezza</span>
        <input
          type="range"
          min={0}
          max={4}
          value={sharpness}
          style={{ '--at': sharpness / 4 } as CSSProperties}
          aria-valuetext={`${sharpness} su 4`}
          onChange={(event) => change({ sharpness: Number(event.target.value) })}
        />
      </label>
      <p>
        si disegna a <b>{renderedAt(isOn ? mode : 0)}</b>
      </p>
    </div>
  );
}

/** Le sei scelte del menu di FF7 Remake. */
export function Choices() {
  const now = choiceNow(useSettings());
  return (
    <fieldset className="fs4-tool fs4-choices" data-reveal>
      <legend>Risoluzione 2560x1440</legend>
      {CHOICES.map(({ mode, render }, i) => (
        <label key={mode}>
          <input type="radio" name="fs4-scelta" checked={now === i} onChange={() => change(choose(i))} />
          <i aria-hidden="true" />
          <span>{mode}</span>
          <span>{render}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Una casella per dimensione: si accendono al passo del comando nella scena. */
export function Cells() {
  const { launches } = useSettings();
  return (
    <div className="fs4-tool fs4-cells" data-reveal>
      <ol aria-hidden="true">
        {Array.from({ length: TOUR.stops }, (_, i) => (
          <li key={i} style={{ '--i': i } as CSSProperties}>
            {String(i + 1).padStart(2, '0')}
          </li>
        ))}
      </ol>
      <p aria-hidden="true">
        <span /> <b>errori {TOUR.errors}</b>
      </p>
      <button type="button" onClick={() => change({ launches: launches + 1 })}>
        Rilancia il comando
      </button>
    </div>
  );
}

/** Cinque correzioni che non servono, poi quella giusta. */
export function Tries() {
  const { tries } = useSettings();
  const isFixed = tries > TRIES;
  return (
    <Outcome
      action={tries < TRIES ? 'Prova una correzione' : isFixed ? 'Rifai il fantasma' : 'Usa le misure giuste'}
      onAction={() => change({ tries: isFixed ? 0 : tries + 1 })}
      isGood={isFixed}
    >
      <span className="fs4-tries" aria-hidden="true">
        {Array.from({ length: TRIES + 1 }, (_, i) => (
          <i key={i} data-on={i < tries || undefined} />
        ))}
      </span>
      {isFixed ? 'Il fantasma non c’è più' : tries === 0 ? 'Il fantasma c’è' : `Correzione ${tries} di ${TRIES}, 0 errori: il fantasma resta`}
    </Outcome>
  );
}

export function Version() {
  const { isDropped } = useSettings();
  return (
    <Outcome action={isDropped ? 'Rimetti la 0.24' : 'Scarta la 0.24'} onAction={() => change({ isDropped: !isDropped })} isGood={isDropped}>
      {isDropped ? '0.24 scartata: l’immagine è intera' : '0.24 in uso: 0 errori, immagine rotta'}
    </Outcome>
  );
}

export function Command() {
  const { launches, isLaunched } = useSettings();
  return (
    <div className="fs4-tool fs4-outcome" data-reveal>
      <button type="button" onClick={() => change({ launches: launches + 1 })}>
        {isLaunched ? 'Rilancia' : 'Lancia'} il comando
      </button>
    </div>
  );
}

/** Uno stato e l'azione che lo cambia. */
function Outcome({ children, action, onAction, isGood }: { children: ReactNode; action: string; onAction(): void; isGood: boolean }) {
  return (
    <div className="fs4-tool fs4-outcome" data-reveal>
      <p role="status" data-good={isGood || undefined}>
        {children}
      </p>
      <button type="button" onClick={onAction}>
        {action}
      </button>
    </div>
  );
}
