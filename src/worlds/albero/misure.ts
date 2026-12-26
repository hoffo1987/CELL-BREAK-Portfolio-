/** Ciò che la ripresa misura e la scheda disegna: l'istogramma dell'immagine che si sta guardando. */

export const COLUMNS = 48;

class Misure {
  /** Quanti punti cadono in ogni gradino di luce, da nero a bianco; il più alto vale 1. */
  readonly bins = new Float32Array(COLUMNS);
  private readonly counts = new Uint16Array(COLUMNS);
  private readonly watchers = new Set<() => void>();

  get isWatched(): boolean {
    return this.watchers.size > 0;
  }

  watch(watcher: () => void): () => void {
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  }

  /** `pixels` in RGBA, un byte per canale, luce lineare. */
  count(pixels: Uint8Array): void {
    const { bins, counts } = this;
    counts.fill(0);
    for (let i = 0; i + 3 < pixels.length; i += 4) {
      const light = (pixels[i]! * 0.2126 + pixels[i + 1]! * 0.7152 + pixels[i + 2]! * 0.0722) / 255;
      counts[Math.min(COLUMNS - 1, Math.floor(light * COLUMNS))]!++;
    }
    const top = Math.max(1, ...counts);
    // La radice alza le colonne basse: le alte luci sono poche ma sono quelle che si cercano.
    for (let i = 0; i < COLUMNS; i++) bins[i] = Math.sqrt(counts[i]! / top);
    for (const watcher of this.watchers) watcher();
  }
}

export const misure = new Misure();
