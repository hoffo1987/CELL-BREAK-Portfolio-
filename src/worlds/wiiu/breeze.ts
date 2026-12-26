/** Il soffio chiesto dalla scheda: chi non può trascinare nell'aria ha lo stesso vento, con un pulsante. */
let asked = 0;

export const askBreeze = (): void => {
  asked++;
};

/** Vero una volta sola per ogni richiesta. */
export function takeBreeze(): boolean {
  if (asked === 0) return false;
  asked = 0;
  return true;
}
