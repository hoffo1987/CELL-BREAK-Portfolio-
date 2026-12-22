import { type FormEvent, useEffect, useRef, useState } from 'react';
import { type AskAvailability, type AskSession, builtInAi } from '../capabilities/builtInAi';
import type { PortfolioMode, ProjectEntry } from '../types/project';

interface Line {
  from: 'user' | 'build';
  text: string;
}

const SUGGESTIONS = ['Chi ha fatto cosa?', 'Perché questi strumenti?', 'Qual è il pezzo più difficile?'];
const FAILED = 'Il modello di questo browser non ha risposto. Riprova tra poco.';

interface AskTheBuildProps {
  project: ProjectEntry;
  mode: PortfolioMode;
  availability: Exclude<AskAvailability, 'none'>;
  /** Il modello è arrivato: da qui in poi vale per tutti i progetti. */
  onReady(): void;
}

/** Micro-terminale su un modello locale: le domande non lasciano mai il computer. */
export function AskTheBuild({ project, mode, availability, onReady }: AskTheBuildProps) {
  const [lines, setLines] = useState<Line[]>([]);
  const [question, setQuestion] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const session = useRef<AskSession | null>(null);
  const abort = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    if (builtInAi.isDownloading) void download();
    return () => {
      controller.abort();
      session.current?.destroy();
      session.current = null;
    };
  }, []);
  useEffect(() => {
    log.current?.scrollTo(0, log.current.scrollHeight);
  }, [lines]);

  const connect = async (): Promise<AskSession | null> => {
    session.current ??= await builtInAi.open(project, mode, abort.current!.signal);
    return session.current;
  };

  const ask = async (text: string): Promise<void> => {
    const { signal } = abort.current!;
    if (isBusy || text.trim() === '') return;
    const answer = (value: string): void => setLines((old) => [...old.slice(0, -1), { from: 'build', text: value }]);
    setBusy(true);
    setQuestion('');
    setLines((old) => [...old, { from: 'user', text: text.trim() }, { from: 'build', text: 'Ci penso…' }]);
    try {
      const open = await connect();
      if (open) await open.ask(text.trim(), answer, signal);
      else if (!signal.aborted) answer(FAILED);
    } catch {
      // Una sessione andata storta non si recupera: la prossima domanda ne apre una nuova.
      session.current?.destroy();
      session.current = null;
      if (!signal.aborted) answer(FAILED);
    }
    if (!signal.aborted) setBusy(false);
  };

  const download = async (): Promise<void> => {
    const { signal } = abort.current!;
    setBusy(true);
    const isReady = await builtInAi.download(setProgress, signal);
    if (isReady) onReady();
    if (signal.aborted) return;
    setBusy(false);
    setProgress(null);
    if (!isReady) setLines([{ from: 'build', text: FAILED }]);
  };

  return (
    <section className="ask" aria-labelledby="scheda-ask">
      <h3 id="scheda-ask">Chiedi del progetto</h3>
      <p className="ask-note">Fai una domanda su com'è fatto. Risponde il modello AI del tuo browser e niente esce da questo computer.</p>
      <div ref={log} className="ask-log" role="log" aria-label="Conversazione">
        {lines.map((line, i) => (
          <p key={i} data-from={line.from}>
            {line.text}
          </p>
        ))}
      </div>
      {availability === 'download' ? (
        <button type="button" className="btn" disabled={isBusy} onClick={() => void download()}>
          {progress === null ? 'Attiva il modello AI (il browser lo scarica una volta, qualche GB)' : `Il browser scarica il modello AI: ${Math.round(progress * 100)}%`}
        </button>
      ) : (
        <>
          {lines.length === 0 && (
            <div className="ask-ideas">
              {SUGGESTIONS.map((idea) => (
                <button key={idea} type="button" onClick={() => void ask(idea)}>
                  {idea}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void ask(question);
            }}
          >
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              aria-label={`Domanda su ${project.title}`}
              placeholder="Chiedi qualcosa sul progetto"
              maxLength={300}
              autoComplete="off"
            />
            <button type="submit" className="btn" disabled={isBusy}>
              Chiedi
            </button>
          </form>
        </>
      )}
    </section>
  );
}
