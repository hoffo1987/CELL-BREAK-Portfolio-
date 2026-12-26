import { type KeyboardEvent, type ReactNode, useEffect, useState } from 'react';
import { paletteHijack } from '../capabilities/paletteHijack';
import { type Capabilities, detectCapabilities } from '../capabilities/detectCapabilities';
import type { DeckSnapshot } from '../state/deckLink';
import type { Dispatch } from '../state/store';
import type { MixerLevels, RenderQuality } from '../types/project';
import { stepDeckFocus } from './deckFocus';

const BUSES: { id: keyof MixerLevels; label: string }[] = [
  { id: 'master', label: 'Volume generale' },
  { id: 'sfx', label: 'Volume degli effetti' },
  { id: 'bgm', label: 'Volume della musica' },
];
const QUALITY: { id: RenderQuality; label: string }[] = [
  { id: 'auto', label: 'Automatica' },
  { id: 'sharp', label: 'Massima nitidezza' },
  { id: 'performance', label: 'Risparmio' },
];
const PRESSURE: Record<PressureState, string> = { nominal: 'Basso', fair: 'Normale', serious: 'Alto', critical: 'Al limite' };
const APIS: { key: keyof Capabilities; label: string }[] = [
  { key: 'webgpu', label: 'WebGPU' },
  { key: 'hdr', label: 'Schermo HDR' },
  { key: 'viewTransitions', label: 'View Transitions' },
  { key: 'invokerCommands', label: 'Invoker Commands' },
  { key: 'paintWorklet', label: 'Houdini Paint' },
  { key: 'schedulerYield', label: 'scheduler.yield' },
  { key: 'gamepad', label: 'Gamepad' },
  { key: 'webHid', label: 'WebHID' },
  { key: 'documentPip', label: 'Document PiP' },
  { key: 'windowManagement', label: 'Multi-monitor' },
  { key: 'eyeDropper', label: 'EyeDropper' },
  { key: 'computePressure', label: 'Compute Pressure' },
  { key: 'builtInAi', label: 'AI nel browser' },
  { key: 'opfs', label: 'OPFS' },
];
const SPARK = 40;

const decimal = new Intl.NumberFormat('it', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Storico degli fps: un campione per ogni aggiornamento della telemetria. */
function useFpsHistory(fps: number | undefined, sample: unknown): number[] {
  const [history, setHistory] = useState<number[]>([]);
  useEffect(() => {
    if (fps !== undefined) setHistory((old) => [...old.slice(1 - SPARK), fps]);
  }, [sample, fps]);
  return history;
}

/** Su e giù scorrono le voci come nell'overlay Ultrahand; Tab resta quello del browser. */
export function moveDeckFocus(event: KeyboardEvent<HTMLElement>): void {
  // In un menu a tendina aperto le frecce scelgono la voce.
  if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || (event.target as Element).closest('option')) return;
  event.preventDefault();
  event.stopPropagation();
  stepDeckFocus(event.currentTarget, event.key === 'ArrowDown' ? 1 : -1);
}

export function DeckAction({ label, note, value, disabled, pressed, onPress }: { label: string; note?: string; value: string; disabled?: boolean; pressed?: boolean; onPress(): void }) {
  return (
    <button type="button" className="deck-row" disabled={disabled} aria-pressed={pressed} onClick={onPress}>
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <span>{value}</span>
    </button>
  );
}

export function DeckValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="deck-row">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

/** Una voce che si apre sul posto. */
export function DeckMore({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <details className="deck-more">
      <summary className="deck-row">
        <span>
          {label}
          {note && <small>{note}</small>}
        </span>
        {/* «Mostra» o «Nascondi» lo scrive il CSS: per chi ascolta lo stato lo dice già il browser. */}
        <span aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

/** Le funzioni nuove che il sito usa se ci sono. */
function BrowserSupport() {
  const capabilities = detectCapabilities();
  return (
    <DeckMore label="Cosa sa fare questo browser">
      <ul className="deck-status">
        {APIS.map(({ key, label }) => (
          <li key={key} data-on={capabilities[key]}>
            {label}
            <span className="visually-hidden">{capabilities[key] ? ': disponibile' : ': assente'}</span>
          </li>
        ))}
      </ul>
    </DeckMore>
  );
}

interface TelemetryDeckProps {
  snapshot: DeckSnapshot;
  dispatch: Dispatch;
  title?: ReactNode;
  /** In cima all'elenco: i comandi del palco. */
  guide?: ReactNode;
  /** Righe aggiuntive: finestre e controller. */
  children?: ReactNode;
  footer?: ReactNode;
}

export function TelemetryDeck({ snapshot, dispatch, title = 'Impostazioni', guide, children, footer }: TelemetryDeckProps) {
  const { telemetry, flat, muted, music, levels, hotkeys, quality } = snapshot;
  const history = useFpsHistory(flat ? undefined : telemetry?.fps, telemetry);
  const peak = Math.max(60, ...history);
  const backend = telemetry?.backend === 'webgpu' ? 'WebGPU' : 'WebGL2';

  return (
    <div className="deck" onKeyDown={moveDeckFocus}>
      <header>
        <h2>{title}</h2>
        <p>
          {snapshot.stage === 'failed'
            ? 'Grafica 3D non disponibile su questo browser'
            : flat || !telemetry
              ? 'Il 3D è fermo'
              : `Il 3D gira in ${backend}${telemetry.hdr ? ', con colori HDR' : ''}`}
        </p>
      </header>
      <div className="deck-list">
        {guide}
        <h3 className="deck-group">Audio</h3>
        {snapshot.audio.hasMusic && (
          <DeckAction label="Musica" note="Accesa, muove anche le scene" value={music ? 'Accesa' : 'Spenta'} pressed={music} onPress={() => dispatch({ type: 'playback' })} />
        )}
        {BUSES.filter((bus) => bus.id !== 'bgm' || snapshot.audio.hasMusic).map((bus) => (
          <label key={bus.id} className="deck-row">
            <span>{bus.label}</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={levels[bus.id]}
              style={{ '--v': levels[bus.id] } as React.CSSProperties}
              onChange={(event) => dispatch({ type: 'level', bus: bus.id, value: Number(event.target.value) })}
            />
          </label>
        ))}
        <DeckAction label="Muto" value={muted ? 'Attivo' : 'Spento'} pressed={muted} onPress={() => dispatch({ type: 'mute' })} />
        {snapshot.audio.found === 0 && <DeckValue label="Suoni del sito" value={snapshot.audio.isReadable ? 'Non ancora caricati' : 'Questo browser non sa leggerli'} />}
        {import.meta.env.DEV && snapshot.audio.found > 0 && <DeckValue label="Sample trovati" value={`${snapshot.audio.found} su ${snapshot.audio.total}`} />}

        <h3 className="deck-group">Grafica</h3>
        <DeckAction
          label="Senza 3D"
          note="Ferma il 3D e lascia le immagini"
          value={flat ? 'Attivo' : 'Spento'}
          pressed={flat}
          disabled={snapshot.stage === 'failed'}
          onPress={() => dispatch({ type: 'flat' })}
        />
        <label className="deck-row">
          <span>Risoluzione</span>
          <select value={quality} disabled={flat} onChange={(event) => dispatch({ type: 'quality', value: event.target.value as RenderQuality })}>
            {QUALITY.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {paletteHijack.isSupported && (
          <DeckAction
            label="Cambia i colori della base"
            note="Prendi una tinta da qualsiasi punto dello schermo"
            value="Contagocce"
            onPress={() => void paletteHijack.pick().then((hex) => hex && dispatch({ type: 'palette', hex }))}
          />
        )}
        {snapshot.palette && (
          <DeckAction label="Colori scelti da te" value="Ripristina" onPress={() => dispatch({ type: 'palette', hex: null })} />
        )}
        {children}

        <h3 className="deck-group">Tastiera</h3>
        <DeckAction
          label="Tasti rapidi"
          note="Lettere e numeri comandano il sito"
          value={hotkeys ? 'Accesi' : 'Spenti'}
          pressed={hotkeys}
          onPress={() => dispatch({ type: 'hotkeys' })}
        />

        <h3 className="deck-group">Dati tecnici</h3>
        <DeckValue label="Fotogrammi al secondo" value={flat || !telemetry ? 'Fermo' : String(Math.round(telemetry.fps))} />
        {!flat && (
          <div className="deck-spark" aria-hidden="true">
            {Array.from({ length: SPARK }, (_, i) => (
              <i key={i} style={{ '--h': (history[history.length - SPARK + i] ?? 0) / peak } as React.CSSProperties} />
            ))}
          </div>
        )}
        {telemetry && !flat && (
          <>
            {telemetry.gpuMs === null ? (
              <DeckValue label="Tempo per fotogramma" value={`${decimal.format(telemetry.frameMs)} ms`} />
            ) : (
              <DeckValue label="Tempo GPU" value={`${decimal.format(telemetry.gpuMs)} ms`} />
            )}
            <DeckValue label="Tempo CPU" value={`${decimal.format(telemetry.cpuMs)} ms`} />
            <DeckValue label="Oggetti disegnati" value={String(telemetry.drawCalls)} />
            <DeckValue label="Scintille disponibili" value={String(telemetry.particles)} />
          </>
        )}
        {snapshot.pressure && <DeckValue label="Carico della macchina" value={PRESSURE[snapshot.pressure]} />}
        <BrowserSupport />
      </div>
      {footer && <footer>{footer}</footer>}
    </div>
  );
}
