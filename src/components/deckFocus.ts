const ROWS = 'button.deck-row:not(:disabled), summary.deck-row, .deck-row input, .deck-row select:not(:disabled)';

/** Sposta il cursore della plancia di una voce, ricominciando dall'altro capo. */
export function stepDeckFocus(root: HTMLElement, step: 1 | -1): void {
  const rows = [...root.querySelectorAll<HTMLElement>(ROWS)];
  if (rows.length === 0) return;
  const index = rows.indexOf(root.ownerDocument.activeElement as HTMLElement);
  const next = index < 0 ? (step > 0 ? 0 : rows.length - 1) : (index + step + rows.length) % rows.length;
  rows[next]!.focus({ focusVisible: true } as FocusOptions);
  rows[next]!.scrollIntoView({ block: 'nearest' });
}

/** Gamepad: sinistra e destra regolano la voce scelta. Restituisce false se non è un valore regolabile. */
export function adjustDeckValue(root: HTMLElement, step: 1 | -1): boolean {
  const field = root.ownerDocument.activeElement;
  if (!field || !root.contains(field)) return false;
  if (field instanceof HTMLInputElement) {
    if (step > 0) field.stepUp();
    else field.stepDown();
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  if (field instanceof HTMLSelectElement) {
    const { length } = field.options;
    field.selectedIndex = (field.selectedIndex + step + length) % length;
    field.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  return false;
}
