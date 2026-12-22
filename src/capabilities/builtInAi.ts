import { modelName } from '../state/projects';
import type { PortfolioMode, ProjectEntry } from '../types/project';
import { detectCapabilities } from './detectCapabilities';

/** `download` = il modello c'è ma va scaricato, e serve un clic. */
export type AskAvailability = 'ready' | 'download' | 'none';

/** Tutte le versioni dichiarano l'inglese, solo alcune l'italiano: si parte dal primo per non riempire la console di avvisi. */
const LANGUAGES = ['en', 'it'];

let language: string | null = null;

const expectations = (lang: string): Pick<LanguageModelCreateOptions, 'expectedInputs' | 'expectedOutputs'> => ({
  expectedInputs: [{ type: 'text', languages: [lang] }],
  expectedOutputs: [{ type: 'text', languages: [lang] }],
});

function systemPrompt(project: ProjectEntry, mode: PortfolioMode): string {
  const facts = [
    `Progetto: ${project.title} (${project.subtitle})`,
    `Descrizione: ${project.summary}`,
    `Costruito con: ${project.stack.join(', ')}`,
    ...project.metrics.map((metric) => `${metric.label}: ${metric.value}`),
    ...project.aiSquad.map((entry) => `${modelName(entry.model)} ha contribuito al ${entry.share}%. Ruolo: ${entry.role}. ${entry.highlight}`),
    ...project.explodedCallouts.map((callout) => `Pezzo "${callout.label}", curato da ${modelName(callout.owner)}: ${callout.detail}`),
  ].join('\n');
  const tone =
    mode === 'main'
      ? 'Tono: diretto e concreto, da sviluppatore a sviluppatore.'
      : `Tono: satirico e autoironico, prendi in giro il progetto ma non chi legge. Esempio di battuta: "${project.chaosComment}"`;
  return `Rispondi in italiano a domande su un solo progetto di un portfolio. Usa soltanto i fatti qui sotto: se la risposta non c'è, dillo. Massimo 60 parole, testo semplice, niente elenchi.\n${tone}\n\n${facts}`;
}

export interface AskSession {
  /** Chiama `onText` con il testo accumulato finora. */
  ask(question: string, onText: (text: string) => void, signal: AbortSignal): Promise<void>;
  destroy(): void;
}

/** "Ask the Build": domande sul progetto a un modello che gira sul computer di chi visita. */
export const builtInAi = {
  get isSupported(): boolean {
    return detectCapabilities().builtInAi;
  },

  async availability(): Promise<AskAvailability> {
    const model = window.LanguageModel;
    if (!model) return 'none';
    let best: AskAvailability = 'none';
    for (const lang of LANGUAGES) {
      try {
        const state = await model.availability(expectations(lang));
        if (state === 'unavailable') break;
        language = lang;
        best = state === 'available' ? 'ready' : 'download';
      } catch {
        // Lingua non riconosciuta da questa versione: resta valida quella trovata prima.
      }
    }
    return best;
  },

  /** `onProgress` va da 0 a 1 durante l'eventuale download. */
  async open(project: ProjectEntry, mode: PortfolioMode, onProgress: (loaded: number) => void, signal: AbortSignal): Promise<AskSession | null> {
    const model = window.LanguageModel;
    if (!model || !language) return null;
    try {
      const session = await model.create({
        ...expectations(language),
        initialPrompts: [{ role: 'system', content: systemPrompt(project, mode) }],
        monitor: (monitor) => monitor.addEventListener('downloadprogress', (event) => onProgress(event.loaded)),
        signal,
      });
      return {
        async ask(question, onText, askSignal) {
          const reader = session.promptStreaming(question, { signal: askSignal }).getReader();
          let text = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            // Le prime versioni ripetevano tutto il testo a ogni pezzo, quelle attuali mandano solo il nuovo.
            text = value.startsWith(text) && text.length > 0 ? value : text + value;
            onText(text);
          }
        },
        destroy: () => session.destroy(),
      };
    } catch (error) {
      if (!signal.aborted) console.warn('[cell-break] modello locale non disponibile', error);
      return null;
    }
  },
};
