import { type Measure, STRETCH_MAX, STRETCH_MIN } from '../engine/title/fit';

export interface TitleRuler {
  measure: Measure;
  /** Il font vero è arrivato: le misure prese col ripiego non valgono più. */
  forget(): void;
}

/** Misura le parole alle due larghezze estreme del font, su un elemento invisibile (`.hero-ruler`) con corpo 100px. */
export function createTitleRuler(ruler: () => HTMLElement): TitleRuler {
  const known = new Map<string, readonly [number, number]>();
  return {
    measure(text) {
      const cached = known.get(text);
      if (cached) return cached;
      const element = ruler();
      element.textContent = text;
      element.style.fontStretch = `${STRETCH_MIN}%`;
      const narrow = element.getBoundingClientRect().width / 100;
      element.style.fontStretch = `${STRETCH_MAX}%`;
      const result = [narrow, element.getBoundingClientRect().width / 100] as const;
      known.set(text, result);
      return result;
    },
    forget: () => known.clear(),
  };
}
