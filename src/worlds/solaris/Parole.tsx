/** Una frase della scheda e il nome della cosa che indica nel mondo. */
export type Cues = Readonly<Record<string, string>>;

/** Spezza un testo dove nomina qualcosa che nella scena si vede. */
export function cutAt(text: string, cues: Cues): { text: string; cue: string | undefined }[] {
  const phrases = Object.keys(cues);
  if (phrases.length === 0) return [{ text, cue: undefined }];
  return text
    .split(new RegExp(`(${phrases.join('|')})`))
    .filter((part) => part !== '')
    .map((part) => ({ text: part, cue: cues[part] }));
}

/** Le parole in oro: passandoci sopra, il cursore del menu si posa sulla cosa che nominano. */
export function Cued({ text, cues }: { text: string; cues: Cues }) {
  return cutAt(text, cues).map((part, i) =>
    part.cue ? (
      <span key={i} className="sf-cue" data-cue={part.cue}>
        {part.text}
      </span>
    ) : (
      part.text
    ),
  );
}
