import type { KeyboardEvent, ReactNode } from 'react';

const FIGURES = /(\d[\d.,:]*\d°?|\d°?)/;

/** I numeri di una frase, scritti in grande in mezzo alle parole. */
const withFigures = (text: string): ReactNode => text.split(FIGURES).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));

/** Invio e Spazio ripetono ciò che è successo arrivando sulla parola. Lasciati passare sarebbero scorciatoie del sito: uscire e smontare. */
const again = (event: KeyboardEvent<HTMLElement>): void => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  if (event.repeat) return;
  const word = event.currentTarget;
  word.blur();
  // La scena guarda che cosa si indica una volta per fotogramma: deve vedere che si è lasciata la parola.
  setTimeout(() => word.focus({ preventScroll: true }), 80);
};

/**
 * Il testo del progetto, parola per parola com'è. Quelle in `cues` indicano qualcosa nella scena: passandoci sopra, toccandole, o arrivandoci
 * con la tastiera, la scena risponde.
 */
export function Parole({ text, cues = {}, hasFigures = false }: { text: string; cues?: Readonly<Record<string, string>>; hasFigures?: boolean }) {
  const write = hasFigures ? withFigures : (part: string): ReactNode => part;
  const words = Object.keys(cues);
  if (words.length === 0) return write(text);
  return text.split(new RegExp(`(${words.join('|')})`)).map((part, i) =>
    Object.hasOwn(cues, part) ? (
      // Non un `button`: quello non va mai a capo, e una frase lunga lascerebbe un buco nella riga prima.
      <span key={i} role="button" tabIndex={0} className="al-parola" data-cue={cues[part]} aria-description="Si vede nella scena" onKeyDown={again}>
        {write(part)}
      </span>
    ) : (
      <span key={i}>{write(part)}</span>
    ),
  );
}
