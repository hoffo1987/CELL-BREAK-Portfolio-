/** Il filo fra la scheda e la scena: ciò che non passa già dai comandi dell'oggetto. */

/** Un `data-cue` che comincia così indica tutti i cubi di un tipo: dopo c'è il suo nome. */
export const CUBE_CUE = 'cubo:';

/** Una richiesta della scheda: la scena la raccoglie al fotogramma dopo. */
class Request {
  private isPending = false;
  readonly ask = (): void => {
    this.isPending = true;
  };
  take(): boolean {
    const was = this.isPending;
    this.isPending = false;
    return was;
  }
}
/** Una folata di vento. */
export const windRequest = new Request();
/** Una parola premuta: se era già l'ultima, per la scheda non è cambiato niente, ma intanto il dito può avere indicato altro nella scena. */
export const wordPress = new Request();

let pointed: string | null = null;
const listeners = new Set<() => void>();
/** La scena dice che cosa della scheda sta seguendo, e lì resta acceso: sul telefono il browser si dimentica subito di ciò che si è toccato. */
export function setPointed(cue: string | null): void {
  if (cue === pointed) return;
  pointed = cue;
  for (const listener of listeners) listener();
}
export const getPointed = (): string | null => pointed;
export function onPointed(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
