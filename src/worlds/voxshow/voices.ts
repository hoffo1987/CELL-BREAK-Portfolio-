/**
 * Le undici forme della voce, una per filtro, nell'ordine in cui la scheda le nomina: dalla caverna al megafono.
 * Quelle in mezzo non hanno un nome nel progetto: sono disegnate qui, in modo che due vicine non si somiglino.
 */
export const VOICES = 11;

const TAU = Math.PI * 2;

/** Una forma per riga: `t` 0-1 lungo un giro, che deve chiudersi su sé stesso. */
export const SHAPES: readonly ((t: number) => number)[] = [
  // Caverna: un colpo e tutti i suoi ritorni, sempre più deboli.
  (t) => [0, 0.21, 0.4, 0.57, 0.72, 0.86].reduce((sum, at, i) => sum + Math.sin((t - at) * TAU * 14) * Math.exp(-(((t - at - 0.05) / 0.042) ** 2)) * 0.98 * 0.66 ** i, 0),
  // Liscia, com'è.
  (t) => 0.72 * Math.sin(t * TAU * 5) * (0.72 + 0.28 * Math.cos(t * TAU * 2)),
  // Acuta: fitta e bassa.
  (t) => 0.46 * Math.sin(t * TAU * 17) * (0.8 + 0.2 * Math.sin(t * TAU * 3)),
  // Grave: poche onde, larghe.
  (t) => 0.95 * Math.sin(t * TAU * 2 + 0.5 * Math.sin(t * TAU * 2)),
  // Tremolo.
  (t) => 0.86 * Math.sin(t * TAU * 13) * Math.sin(t * TAU * 3) ** 2,
  // A gradini.
  (t) => Math.round(Math.sin(t * TAU * 3) * 3) / 3.4,
  // Sott'acqua: accelera e rallenta.
  (t) => 0.74 * Math.sin(t * TAU * 6 + 3.4 * Math.sin(t * TAU * 2)),
  // A impulsi.
  (t) => 1.05 * Math.abs(Math.sin(t * TAU * 4)) ** 9 * Math.sign(Math.sin(t * TAU * 4)),
  // Dente di sega.
  (t) => 0.78 * (((t * 7) % 1) * 2 - 1) * blunt((t * 7) % 1),
  // Sussurro: quasi solo fiato.
  (t) => 0.3 * (Math.sin(t * TAU * 31) + 0.7 * Math.sin(t * TAU * 47 + 1) + 0.6 * Math.sin(t * TAU * 23 + 2)) * (0.6 + 0.4 * Math.sin(t * TAU * 2)),
  // Megafono: tosata in alto e in basso, con la grana addosso.
  (t) => Math.max(-0.52, Math.min(0.52, 1.7 * Math.sin(t * TAU * 6))) + 0.13 * Math.sin(t * TAU * 43),
];

/** Toglie lo spigolo dove il dente ricomincia. */
function blunt(phase: number): number {
  return Math.min(1, phase * 9) * Math.min(1, (1 - phase) * 9);
}
