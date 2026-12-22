import type { AppState, Command, Dispatch } from './store';

/** Fotografia serializzabile dello stato: la stessa plancia vive nell'overlay, in PiP e sul secondo schermo. */
export type DeckSnapshot = Pick<
  AppState,
  | 'projectId'
  | 'mode'
  | 'filter'
  | 'muted'
  | 'levels'
  | 'flat'
  | 'quality'
  | 'exploded'
  | 'drawerOpen'
  | 'stage'
  | 'telemetry'
  | 'palette'
  | 'controls'
  | 'audio'
  | 'track'
  | 'pad'
  | 'dualsense'
  | 'pressure'
  | 'popout'
  | 'regia'
>;

export function snapshotOf(state: AppState): DeckSnapshot {
  const { overlayOpen: _overlay, notice: _notice, ...snapshot } = state;
  return snapshot;
}

type Message =
  /** Battito della regia: vale anche da richiesta di aggiornamento. `host` è null se cerca un palco qualsiasi. */
  | { kind: 'hello'; deck: string; host: string | null }
  | { kind: 'bye'; deck: string }
  | { kind: 'snapshot'; host: string; snapshot: DeckSnapshot }
  | { kind: 'command'; host: string; command: Command }
  /** Il palco congeda le sue regie: si chiudono da sole. */
  | { kind: 'dismiss'; host: string };

/** `crypto.randomUUID` esiste solo in HTTPS: per distinguere due finestre basta questo. */
export const windowId = (): string => Math.random().toString(36).slice(2, 12);

const CHANNEL = 'cell-break:deck';
const HEARTBEAT = 1000;
/** Oltre questo silenzio l'altra finestra si considera chiusa. */
const TIMEOUT = 3500;

function openChannel(): BroadcastChannel | null {
  try {
    return new BroadcastChannel(CHANNEL);
  } catch {
    return null;
  }
}

/** Lato palco: risponde alle regie aperte e ne esegue i comandi. */
export function createDeckHost(options: { id: string; snapshot(): DeckSnapshot; onCommand: Dispatch; onPresence(connected: boolean): void }) {
  const channel = openChannel();
  const decks = new Map<string, number>();
  let isConnected = false;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  let queued = false;

  const post = (message: Message): void => channel?.postMessage(message);
  const sendSnapshot = (): void => post({ kind: 'snapshot', host: options.id, snapshot: options.snapshot() });

  const refresh = (): void => {
    const now = performance.now();
    for (const [deck, seen] of decks) if (now - seen > TIMEOUT) decks.delete(deck);
    if (decks.size > 0 === isConnected) return;
    isConnected = decks.size > 0;
    clearInterval(watchdog);
    if (isConnected) watchdog = setInterval(refresh, HEARTBEAT);
    options.onPresence(isConnected);
  };

  channel?.addEventListener('message', ({ data }: MessageEvent<Message>) => {
    if (data.kind === 'hello' && (data.host === null || data.host === options.id)) {
      decks.set(data.deck, performance.now());
      refresh();
      sendSnapshot();
    } else if (data.kind === 'bye') {
      decks.delete(data.deck);
      refresh();
    } else if (data.kind === 'command' && data.host === options.id) options.onCommand(data.command);
  });

  return {
    /** Da chiamare a ogni cambio di stato: più cambi nello stesso istante partono in un messaggio solo. */
    publish(): void {
      if (!isConnected || queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        sendSnapshot();
      });
    },
    dismiss(): void {
      post({ kind: 'dismiss', host: options.id });
    },
    close(): void {
      clearInterval(watchdog);
      channel?.close();
    },
  };
}

/** Lato regia: segue un palco, e se quello viene ricaricato o chiuso ne cerca un altro. */
export function connectDeck(preferredHost: string | null, onSnapshot: (snapshot: DeckSnapshot | null) => void, onDismiss: () => void) {
  const channel = openChannel();
  const deck = windowId();
  let host = preferredHost;
  let lastSeen = performance.now();

  const post = (message: Message): void => channel?.postMessage(message);
  const beat = (): void => {
    if (host !== null && performance.now() - lastSeen > TIMEOUT) {
      host = null;
      onSnapshot(null);
    }
    post({ kind: 'hello', deck, host });
  };
  const leave = (): void => post({ kind: 'bye', deck });

  channel?.addEventListener('message', ({ data }: MessageEvent<Message>) => {
    if (data.kind === 'dismiss' && data.host === host) onDismiss();
    if (data.kind !== 'snapshot' || (host !== null && data.host !== host)) return;
    host = data.host;
    lastSeen = performance.now();
    onSnapshot(data.snapshot);
  });
  const timer = setInterval(beat, HEARTBEAT);
  window.addEventListener('pagehide', leave);
  beat();

  return {
    dispatch(command: Command): void {
      if (host !== null) post({ kind: 'command', host, command });
    },
    close(): void {
      leave();
      clearInterval(timer);
      window.removeEventListener('pagehide', leave);
      channel?.close();
    },
  };
}
