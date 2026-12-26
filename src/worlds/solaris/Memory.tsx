import { useEffect, useMemo, useRef, useState } from 'react';
import { CuedText, type Cues, cutAtCues } from '../cues';
import { memories } from './filo';

/** Nel gioco il testo incastonato perde due parole ogni 60 millisecondi, a partire dalla fine. */
const EMBER_MS = 60;
/** Quante parole ardono prima di sparire. */
const HOT = 6;

export type Fate = 'aperto' | 'custodito' | 'brucia' | 'bruciato';

export const isCalm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

interface MemoryProps {
  id: string;
  /** L'inquadratura che lo accompagna. */
  shot: string;
  /** La prima frase è il titolo: è tutto ciò che resta dopo il fuoco. */
  story: string;
  cues: Cues;
  note: string;
  /** Senza 3D non suona niente: né le campane né la pagina. */
  isLive: boolean;
  onFate(fate: Fate): void;
}

/** Un ricordo del Cantario: si custodisce o si brucia. Bruciato, lascia vuoto il suo posto nella pagina: sotto non si muove niente. */
export function Memory({ id, shot, story, cues, note, isLive, onFate }: MemoryProps) {
  const cut = story.indexOf('. ');
  const text = story.slice(cut + 2);
  /** Le parole numerate: chi sparisce lo decide il numero. */
  const [parts, count] = useMemo(() => {
    let at = 0;
    const cuts = cutAtCues(text, cues).map((part) => ({ ...part, words: (part.text.match(/\S+\s*|\s+/g) ?? []).map((word) => ({ word, at: at++ })) }));
    return [cuts, at];
  }, [text, cues]);
  const [fate, setFate] = useState<Fate>('aperto');
  const [left, setLeft] = useState(count);
  const title = useRef<HTMLHeadingElement>(null);
  const recover = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  /** «Brucia» è stato premuto da tastiera: il pulsante se ne va, e il fuoco deve trovare quello dopo. */
  const isByKey = useRef(false);
  const isWhole = fate === 'aperto' || fate === 'custodito';

  const choose = (next: Fate): void => {
    setFate(next);
    onFate(next);
  };

  useEffect(() => {
    if (fate !== 'brucia') return;
    // Si misura sull'orologio, come nel gioco: se la pagina rallenta spariscono più parole per volta.
    const start = performance.now();
    const duration = EMBER_MS * Math.ceil(count / 2);
    memories.burning++;
    const timer = setInterval(() => {
      const done = Math.min(1, (performance.now() - start) / duration);
      setLeft(Math.ceil(count * (1 - done)));
      if (done === 1) setFate('bruciato');
    }, EMBER_MS);
    return () => {
      memories.burning--;
      clearInterval(timer);
    };
  }, [fate, count]);
  useEffect(() => {
    // Dopo il mouse Spazio e Invio sono scorciatoie (vedi `useShortcuts`): il fuoco non si tocca.
    if (!isByKey.current) return;
    // Mentre brucia i pulsanti sono spenti: si aspetta sul titolo, perché a fuoco perso Tab aprirebbe le impostazioni.
    if (fate === 'brucia') title.current?.focus({ preventScroll: true });
    // Chi intanto è andato altrove ci resta.
    const here = document.activeElement;
    if (fate === 'bruciato' && (here === title.current || here === document.body)) recover.current?.focus({ preventScroll: true });
  }, [fate]);

  const heat = (at: number): string | undefined => (at >= left ? 'cenere' : at >= left - 2 ? 'fiamma' : at >= left - HOT ? 'brace' : undefined);

  return (
    <article id={id} className="sf-win sf-memory" data-shot={shot} data-fate={fate} data-reveal>
      <span className="sf-ribbon" aria-hidden="true" />
      <h3 ref={title} tabIndex={-1}>
        {story.slice(0, cut)}
      </h3>
      <div className="sf-page" aria-live="polite" aria-busy={fate === 'brucia'}>
        <p className="sf-prose" aria-hidden={fate === 'bruciato' || undefined}>
          {isWhole ? (
            <CuedText text={text} cues={cues} className="sf-cue" />
          ) : (
            parts.map(({ cue, before, after, words }, i) => {
              const embers = words.map(({ word, at }) => (
                <span key={at} data-heat={heat(at)}>
                  {word}
                </span>
              ));
              // La frase che indicava la scena tiene il posto che aveva da pulsante: bruciando non deve muoversi niente.
              return cue ? (
                <span key={i} className="w-whole">
                  <span data-heat={heat(words[0]!.at)}>{before}</span>
                  <span className="w-cue sf-cue">{embers}</span>
                  <span data-heat={heat(words.at(-1)!.at)}>{after}</span>
                </span>
              ) : (
                embers
              );
            })
          )}
        </p>
        {fate === 'bruciato' && <p className="sf-fate">Bruciato nella campana del {note}. Ne resta il titolo.</p>}
      </div>
      <div className="sf-choices" inert={fate === 'brucia'}>
        {fate === 'bruciato' ? (
          <button
            type="button"
            ref={recover}
            onClick={({ detail }) => {
              setLeft(count);
              choose('aperto');
              if (detail === 0) requestAnimationFrame(() => keep.current?.focus({ preventScroll: true }));
            }}
          >
            <strong>Riprendilo.</strong> Nel gioco non si può, qui sì.
          </button>
        ) : (
          <>
            <button
              type="button"
              ref={keep}
              aria-pressed={fate === 'custodito'}
              onClick={() => {
                if (isLive && fate !== 'custodito') memories.kept++;
                choose(fate === 'custodito' ? 'aperto' : 'custodito');
              }}
            >
              <strong>Custodisci.</strong> Resta nel Cantario.
            </button>
            <button
              type="button"
              onClick={({ detail }) => {
                isByKey.current = detail === 0;
                if (isCalm()) setLeft(0);
                choose(isCalm() ? 'bruciato' : 'brucia');
              }}
            >
              <strong>Brucia.</strong> {isLive ? `Il testo sparisce e suona un ${note}.` : 'Il testo sparisce, resta il titolo.'}
            </button>
          </>
        )}
      </div>
    </article>
  );
}
