import { detectCapabilities } from '../capabilities/detectCapabilities';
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

interface DeckDevicesProps {
  snapshot: DeckSnapshot;
  dispatch: Dispatch;
  /** In regia mancano le voci che il browser accetta solo da un clic nella finestra del palco. */
  isRemote?: boolean;
}

/** Finestre staccate e controller: compaiono solo le voci che questo browser sa eseguire. */
export function DeckDevices({ snapshot, dispatch, isRemote = false }: DeckDevicesProps) {
  const { popout, regia, dualsense, pad, mode, audio } = snapshot;
  const capabilities = detectCapabilities();
  const canPopOut = documentPip.isSupported && !isRemote;
  const canDirect = multiScreenDeck.isSupported && !isRemote;
  const canLink = dualsenseHid.isSupported && !isRemote;

  return (
    <>
      {(canPopOut || canDirect) && <h3 className="deck-group">Finestre</h3>}
      {canPopOut && (
        <DeckAction
          label="Stacca questo pannello"
          note="Resta in una finestra sua, sempre in primo piano"
          value={popout === 'deck' ? 'Chiudi' : 'Stacca'}
          pressed={popout === 'deck'}
          onPress={() => dispatch({ type: 'popout', view: 'deck' })}
        />
      )}
      {canPopOut && mode === 'bsides' && audio.hasMusic && (
        <DeckAction
          label="Stacca la musica"
          note="Solo il lettore, sempre in primo piano"
          value={popout === 'player' ? 'Chiudi' : 'Stacca'}
          pressed={popout === 'player'}
          onPress={() => dispatch({ type: 'popout', view: 'player' })}
        />
      )}
      {canDirect && (
        <DeckAction
          label="Regia"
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
          label="Luce del DualSense"
          note="Prende il colore del progetto, via USB"
          value={DUALSENSE[dualsense]}
          pressed={dualsense === 'linked'}
          onPress={() => dispatch({ type: 'dualsense' })}
        />
      )}
    </>
  );
}
