/**
 * Le onde delle scintille (`src/onde.ts` nel sito): risonanza, fioritura, rimbalzo, tremito.
 * Si ripetono identiche ogni 96 punti e alle estremità si posano sullo zero.
 */
export type Emotion = 'riconosco' | 'bellissima' | 'ridere' | 'commosso';

const TAU = Math.PI * 2;

function height(emotion: Emotion, x: number): number {
  switch (emotion) {
    case 'riconosco':
      return Math.sin((TAU * x) / 24);
    case 'bellissima':
      return Math.sin((TAU * x) / 16) * (0.22 + 0.78 * Math.sin((Math.PI * x) / 48) ** 2);
    case 'ridere':
      return 2 * Math.abs(Math.sin((Math.PI * x) / 12)) - 1;
    case 'commosso': {
      const f = (x % 48) / 48;
      return Math.sin((TAU * x) / 6) * Math.exp(-2.4 * f) * Math.min(1, f * 14);
    }
  }
}

/** Tracciato SVG lungo `width`, centrato su `y`. */
export function wavePath(emotion: Emotion, width: number, y: number, amplitude: number): string {
  const step = emotion === 'ridere' || emotion === 'commosso' ? 0.75 : 1.25;
  const count = Math.ceil(width / step);
  let path = '';
  for (let i = 0; i <= count; i++) {
    const x = (width * i) / count;
    const t = Math.min(1, x / 10, (width - x) / 10);
    path += `${i ? 'L' : 'M'}${x.toFixed(1)} ${(y - amplitude * t * t * (3 - 2 * t) * height(emotion, x)).toFixed(1)}`;
  }
  return path;
}
