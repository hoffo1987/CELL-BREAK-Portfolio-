import { detectCapabilities } from './detectCapabilities';

const NAME = 'cell-break-regia';
let deckWindow: Window | null = null;

/** Il secondo schermo, se esiste e il permesso c'è. Altrimenti la finestra si apre dove capita e la si trascina. */
async function findOtherScreen(): Promise<ScreenDetailed | null> {
  if (!window.getScreenDetails) return null;
  try {
    const details = await window.getScreenDetails();
    return details.screens.find((screen) => screen !== details.currentScreen) ?? null;
  } catch {
    return null;
  }
}

/** Regia Mode: palco pulito sullo schermo principale, telemetria e comandi sul secondo. */
export const multiScreenDeck = {
  get isSupported(): boolean {
    return detectCapabilities().windowManagement;
  },
  get hasSecondScreen(): boolean {
    return window.screen.isExtended === true;
  },

  /** Va chiamato da un clic. false se il browser ha bloccato la finestra. */
  async open(hostId: string): Promise<boolean> {
    if (deckWindow && !deckWindow.closed) {
      deckWindow.focus();
      return true;
    }
    const target = await findOtherScreen();
    const box = target
      ? `left=${target.availLeft},top=${target.availTop},width=${target.availWidth},height=${target.availHeight}`
      : 'width=1100,height=760';
    const url = new URL(location.href);
    url.search = `?view=deck&host=${hostId}`;
    url.hash = '';
    deckWindow = window.open(url, NAME, `popup,${box}`);
    return deckWindow !== null;
  },
};
