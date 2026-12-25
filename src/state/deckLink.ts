import type { AppState, Command, Dispatch } from './store';

/** Fotografia serializzabile dello stato: la stessa plancia vive nell'overlay, in PiP e sul secondo schermo. */
export type DeckSnapshot = Pick<
  AppState,
  | 'projectId'
  | 'mode'
  | 'muted'
  | 'music'
  | 'levels'
  | 'hotkeys'
  | 'flat'
  | 'quality'
  | 'exploded'
  | 'drawerOpen'
  | 'indexOpen'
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
  const { overlayOpen: _overlay, notice: _notice, scene: _scene, isMissing: _missing, ...snapshot } = state;
  return snapshot;
}

type Message =
  /** Battito della regia: vale anche da richiesta di aggiornamento. `host` è null se cerca un palco qualsiasi. */
  | { kind: 'hello'; deck: string; host: string | null; hidden: boolean }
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
/** Una finestra nascosta batte al massimo una volta al minuto: i browser rallentano i suoi timer. */
const HIDDEN_TIMEOUT = 130_000;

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
  /** Per ogni regia, l'istante oltre il quale si considera chiusa. */
  const decks = new Map<string, number>();
  let isConnected = false;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  let queued = false;

  const post = (message: Message): void => channel?.postMessage(message);
  const sendSnapshot = (): void => post({ kind: 'snapshot', host: options.id, snapshot: options.snapshot() });

  const refresh = (): void => {
    const now = performance.now();
    for (const [deck, deadline] of decks) if (now > deadline) decks.delete(deck);
    if (decks.size > 0 === isConnected) return;
    isConnected = decks.size > 0;
    clearInterval(watchdog);
    if (isConnected) watchdog = setInterval(refresh, HEARTBEAT);
    options.onPresence(isConnected);
  };

  channel?.addEventListener('message', ({ data }: MessageEvent<Message>) => {
    if (data.kind === 'hello' && (data.host === null || data.host === options.id)) {
      decks.set(data.deck, performance.now() + (data.hidden ? HIDDEN_TIMEOUT : TIMEOUT));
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
    /** Il HUD torna subito, anche se una regia si è bloccata e non può più rispondere. */
    dismiss(): void {
      post({ kind: 'dismiss', host: options.id });
      decks.clear();
      refresh();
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
  let isLeaving = false;

  const post = (message: Message): void => channel?.postMessage(message);
  const greet = (): void => post({ kind: 'hello', deck, host, hidden: document.hidden });
  const beat = (): void => {
    if (isLeaving) return;
    if (host !== null && performance.now() - lastSeen > (document.hidden ? HIDDEN_TIMEOUT : TIMEOUT)) {
      host = null;
      onSnapshot(null);
    }
    greet();
  };
  // Tornando visibile la regia ricomincia a contare da adesso: il silenzio di prima era dei timer, non del palco.
  const onVisibility = (): void => {
    if (isLeaving) return;
    lastSeen = performance.now();
    greet();
  };
  // Dopo il congedo la finestra può vivere ancora qualche istante: un altro saluto lo annullerebbe.
  const leave = (): void => {
    isLeaving = true;
    post({ kind: 'bye', deck });
  };
  const comeBack = (): void => {
    isLeaving = false;
    beat();
  };

  channel?.addEventListener('message', ({ data }: MessageEvent<Message>) => {
    if (data.kind === 'dismiss' && data.host === host) onDismiss();
    if (data.kind !== 'snapshot' || (host !== null && data.host !== host)) return;
    host = data.host;
    lastSeen = performance.now();
    onSnapshot(data.snapshot);
  });
  const timer = setInterval(beat, HEARTBEAT);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', comeBack);
  document.addEventListener('visibilitychange', onVisibility);
  beat();

  return {
    dispatch(command: Command): void {
      if (host !== null) post({ kind: 'command', host, command });
    },
    close(): void {
      leave();
      clearInterval(timer);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', comeBack);
      document.removeEventListener('visibilitychange', onVisibility);
      channel?.close();
    },
  };
}
