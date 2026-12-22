import { detectCapabilities, type Capabilities } from '../capabilities/detectCapabilities';
import { documentPip } from '../capabilities/documentPip';
import { dualsenseHid, type DualSenseStatus } from '../capabilities/dualsenseHid';
import { multiScreenDeck } from '../capabilities/multiScreenDeck';
import type { DeckSnapshot } from '../state/deckLink';
import type { Dispatch } from '../state/store';
import { DeckAction, DeckValue } from './TelemetryDeck';

const DUALSENSE: Record<DualSenseStatus, string> = {
  off: 'Collega',
  linked: 'Scollega',
  bluetooth: 'Solo via USB',
  failed: 'Riprova',
};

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

interface DeckDevicesProps {
  snapshot: DeckSnapshot;
  dispatch: Dispatch;
  /** In regia mancano le voci che il browser accetta solo da un clic nella finestra del palco. */
  isRemote?: boolean;
}

/** Finestre staccate, pad e stato delle API: compaiono solo le voci che questo browser sa eseguire. */
export function DeckDevices({ snapshot, dispatch, isRemote = false }: DeckDevicesProps) {
  const { popout, regia, dualsense, pad, mode } = snapshot;
  const capabilities = detectCapabilities();
  const canPopOut = documentPip.isSupported && !isRemote;
  const canDirect = multiScreenDeck.isSupported && !isRemote;
  const canLink = dualsenseHid.isSupported && !isRemote;

  return (
    <>
      {(canPopOut || canDirect) && <h3 className="deck-group">Finestre</h3>}
      {canPopOut && (
        <DeckAction
          label="Pop-Out Deck"
          note="Questa plancia, sempre in primo piano"
          value={popout === 'deck' ? 'Chiudi' : 'Stacca'}
          pressed={popout === 'deck'}
          onPress={() => dispatch({ type: 'popout', view: 'deck' })}
        />
      )}
      {canPopOut && mode === 'bsides' && (
        <DeckAction
          label="Mini-player B-Sides"
          note="Solo la musica, sempre in primo piano"
          value={popout === 'player' ? 'Chiudi' : 'Stacca'}
          pressed={popout === 'player'}
          onPress={() => dispatch({ type: 'popout', view: 'player' })}
        />
      )}
      {canDirect && (
        <DeckAction
          label="Dual-Screen Regia"
          note={multiScreenDeck.hasSecondScreen ? 'Palco pulito qui, comandi sul secondo monitor' : 'Un solo monitor: la regia si apre in una finestra'}
          value={regia ? 'Chiudi' : 'Apri'}
          pressed={regia}
          onPress={() => dispatch({ type: 'regia' })}
        />
      )}

      <h3 className="deck-group">Controller</h3>
      {capabilities.gamepad && <DeckValue label="Gamepad" value={pad ?? 'Nessuno'} />}
      {canLink && (
        <DeckAction
          label="Link DualSense"
          note="Barra LED nel colore del progetto, via USB"
          value={DUALSENSE[dualsense]}
          pressed={dualsense === 'linked'}
          onPress={() => dispatch({ type: 'dualsense' })}
        />
      )}

      <h3 className="deck-group">Cosa sa fare questo browser</h3>
      <ul className="deck-status">
        {APIS.map(({ key, label }) => (
          <li key={key} data-on={capabilities[key]}>
            {label}
            <span className="visually-hidden">{capabilities[key] ? ': disponibile' : ': assente'}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
