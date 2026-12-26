import type { CSSProperties } from 'react';

/** I pezzi della scheda che nascono dalla tipografia: caratteri battuti due volte, cifre a punzone, crocini di registro. */

const caso = (n: number): number => Math.abs(Math.sin(n * 127.1) * 43758.5453) % 1;

/**
 * Il bordo tra il foglio e la stampa: non una linea, i colpi di sgorbia che hanno pulito la lastra.
 * In un riquadro 100 x 1000 il foglio sta a sinistra e ogni colpo entra nella stampa a punta.
 */
export const SGORBIE = (() => {
  let bordo = 'M0 0';
  let schegge = '';
  for (let i = 0, y = 0; y < 1000; i++) {
    const alto = 9 + caso(i) * 15;
    const lungo = 14 + caso(i + 0.3) ** 1.7 * 78;
    const mezzo = y + alto * (0.35 + caso(i + 0.6) * 0.3);
    bordo += `L${caso(i + 0.1) * 15} ${y}Q${lungo * 0.6} ${y} ${lungo} ${mezzo}Q${lungo * 0.55} ${y + alto} ${caso(i + 0.2) * 15} ${y + alto - 2}`;
    // Qualche colpo più in là, staccato dagli altri.
    if (i % 4 === 1) schegge += `M${lungo + 4} ${mezzo}Q${lungo + 12} ${mezzo - 5} ${lungo + 24} ${mezzo + 1}Q${lungo + 12} ${mezzo + 5} ${lungo + 4} ${mezzo}Z`;
    y += alto;
  }
  return `${bordo}L0 1000Z${schegge}`;
})();

/** Gli stessi colpi, corti, in fondo al margine di «Esci»: il testo che ci scorre sotto viene scavato via. È una maschera da ripetere. */
export const DENTI = (() => {
  let bordo = 'M0 20V0';
  let x = 0;
  for (let i = 0; x < 480; i++) {
    const largo = 6 + caso(i + 0.45) * 9;
    bordo += `H${x.toFixed(1)}l${(largo * (0.3 + caso(i + 0.15) * 0.4)).toFixed(1)} ${(4 + caso(i + 0.75) ** 1.6 * 15).toFixed(1)}L${(x + largo).toFixed(1)} 0`;
    x += largo + 0.8;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x.toFixed(1)} 20" preserveAspectRatio="none"><path d="${bordo}H${x.toFixed(1)}V20Z"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
})();

/** Un titolo passato due volte sotto il torchio: la lastra di tinta e, un filo fuori posto, quella nera. */
export function Due({ children }: { children: string }) {
  return (
    <span className="lo-due" data-due={children}>
      <span>{children}</span>
    </span>
  );
}

/** Un numero battuto a mano: ogni cifra è un punzone suo, e nessuno è sceso dritto. */
export function Cifre({ children }: { children: string }) {
  return (
    <>
      <span className="visually-hidden">{children}</span>
      <span className="lo-cifre" aria-hidden="true">
        {[...children].map((cifra, i) => {
          const seme = i * 5.3 + Number(cifra) * 1.7 + children.length;
          const [storto, giu] = [(caso(seme) - 0.5) * 5, (caso(seme + 0.4) - 0.5) * 0.05];
          return (
            <b key={i} className="lo-due" data-due={cifra} style={{ '--n': i, '--storto': `${storto.toFixed(2)}deg`, '--giu': `${giu.toFixed(3)}em` } as CSSProperties}>
              <span>{cifra}</span>
            </b>
          );
        })}
      </span>
    </>
  );
}

/** Il segno con cui si mettono a registro le due lastre: finché la croce nera non copre quella tinta, la stampa è storta. */
export function Crocino() {
  const croce = <path d="M12 0V24M0 12H24M12 5.5A6.5 6.5 0 1 1 12 18.5A6.5 6.5 0 1 1 12 5.5" />;
  return (
    <svg className="lo-crocino" viewBox="-3 -3 30 30" aria-hidden="true">
      <g>{croce}</g>
      <g>{croce}</g>
    </svg>
  );
}
