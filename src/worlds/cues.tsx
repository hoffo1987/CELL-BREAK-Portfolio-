import { type ReactNode, use } from 'react';
import { FlatContext } from './parts';

/** Una frase della scheda e il nome della cosa che indica nella scena. */
export type Cues = Readonly<Record<string, string>>;

export interface CuePiece {
  text: string;
  cue?: string;
  /** Virgolette, punti e articoli attaccati alla frase: vanno a capo con lei, mai da soli. */
  before: string;
  after: string;
}

/** Divide un testo dove nomina qualcosa che nella scena si vede. Una frase che nel testo non c'è più viene ignorata. */
export function cutAtCues(text: string, cues: Cues): CuePiece[] {
  const phrases = Object.keys(cues).map((phrase) => phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (phrases.length === 0) return [{ text, before: '', after: '' }];
  // Ai posti pari c'è il testo in mezzo, ai dispari le frasi.
  const parts = text.split(new RegExp(`(${phrases.join('|')})`));
  /** Il testo in mezzo, senza ciò che è attaccato alla frase prima. */
  const between = (i: number): string => (i === 0 ? parts[0]! : parts[i]!.replace(/^\S+/, ''));
  return parts
    .map((part, i): CuePiece => {
      if (i % 2 === 0) return { text: i === parts.length - 1 ? between(i) : between(i).replace(/\S+$/, ''), before: '', after: '' };
      return { text: part, cue: cues[part], before: /\S*$/.exec(between(i - 1))![0], after: /^\S*/.exec(parts[i + 1]!)![0] };
    })
    .filter((piece) => piece.text !== '');
}

/**
 * Una parola che indica una cosa della scena: è un pulsante che resta parola, così ci si arriva anche da tastiera e col lettore di schermo
 * (vedi `followCues`). Senza `cue` parla per la riga in cui sta. Dove il 3D non c'è resta solo la parola.
 */
export function CueWord({ cue, className = '', children }: { cue?: string; className?: string; children: ReactNode }) {
  if (use(FlatContext)) return children;
  return (
    <button type="button" className={`w-cue ${className}`} data-cue={cue} aria-description="Si vede nella scena">
      <span>{children}</span>
    </button>
  );
}

/** Un testo con le sue parole che indicano la scena. */
export function CuedText({ text, cues, className }: { text: string; cues: Cues; className?: string }) {
  return cutAtCues(text, cues).map((piece, i) =>
    piece.cue ? (
      <span key={i} className="w-whole">
        {piece.before}
        <CueWord cue={piece.cue} className={className}>
          {piece.text}
        </CueWord>
        {piece.after}
      </span>
    ) : (
      piece.text
    ),
  );
}
