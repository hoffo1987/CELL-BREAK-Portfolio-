import { detectCapabilities } from './detectCapabilities';

/** Quante scintille concedere a ogni livello di carico. */
export const PARTICLE_BUDGET: Record<PressureState, number> = {
  nominal: 1,
  fair: 0.75,
  serious: 0.4,
  critical: 0.15,
};

/** Carico reale di CPU e temperatura, letto dal sistema operativo. Passivo: non chiede permessi. */
export const pressureMonitor = {
  get isSupported(): boolean {
    return detectCapabilities().computePressure;
  },

  /** Restituisce la funzione che lo spegne. */
  watch(onChange: (state: PressureState) => void): () => void {
    if (!window.PressureObserver) return () => undefined;
    try {
      const observer = new window.PressureObserver((records) => {
        const last = records.at(-1);
        if (last) onChange(last.state);
      });
      observer.observe('cpu', { sampleInterval: 2000 }).catch(() => undefined);
      return () => observer.disconnect();
    } catch {
      return () => undefined;
    }
  },
};
