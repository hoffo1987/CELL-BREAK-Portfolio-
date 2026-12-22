import { detectCapabilities } from './detectCapabilities';

/** Copia gli stili vivi della pagina, con indirizzi assoluti: la nuova finestra parte da about:blank. */
function adoptStyles(target: Document): void {
  target.head.append(Object.assign(target.createElement('base'), { href: document.baseURI }));
  for (const node of document.head.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]')) {
    const copy = target.importNode(node, true);
    if (node instanceof HTMLLinkElement) copy.setAttribute('href', node.href);
    target.head.append(copy);
  }
}

/**
 * Finestra di sistema sempre in primo piano. React ci disegna con un portale: lo stato è lo stesso
 * della pagina, quindi non c'è nulla da sincronizzare a mano.
 */
export const documentPip = {
  get isSupported(): boolean {
    return detectCapabilities().documentPip;
  },

  /** Va chiamato da un clic nella pagina principale. null se il browser rifiuta. */
  async open(width: number, height: number): Promise<Window | null> {
    if (!window.documentPictureInPicture) return null;
    try {
      const pip = await window.documentPictureInPicture.requestWindow({ width, height });
      adoptStyles(pip.document);
      pip.document.documentElement.lang = document.documentElement.lang;
      pip.document.body.classList.add('is-popout');
      return pip;
    } catch (error) {
      console.warn('[cell-break] finestra in primo piano rifiutata', error);
      return null;
    }
  },

  /** Il tema vive nelle variabili inline di <html>: va rispecchiato a ogni cambio progetto. */
  syncTheme(pip: Window): void {
    pip.document.documentElement.style.cssText = document.documentElement.style.cssText;
  },
};
