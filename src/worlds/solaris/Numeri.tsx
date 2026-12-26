/** I due numeri che si capiscono meglio guardandoli. Sono disegni: il testo accanto dice le stesse cose. */

const COLUMNS = 57;

/** Un quadretto per ogni test. Gli ultimi, di un altro colore, sono quelli segnati «da fare». */
export function TestField({ count, open }: { count: number; open: number }) {
  const squares = (from: number, to: number): string =>
    Array.from({ length: to - from }, (_, i) => `M${((from + i) % COLUMNS) * 3} ${Math.floor((from + i) / COLUMNS) * 3}h2v2h-2z`).join('');
  return (
    <svg className="sf-tests" viewBox={`0 0 ${COLUMNS * 3 - 1} ${Math.ceil(count / COLUMNS) * 3 - 1}`} aria-hidden="true">
      <path d={squares(0, count - open)} />
      <path className="sf-open" d={squares(count - open, count)} />
    </svg>
  );
}

/** I minuti previsti, uno per tacca: quelli che si giocano sono pieni, gli altri solo disegnati a contorno come il ponte che manca. */
export function MinuteBar({ planned, played }: { planned: number; played: number }) {
  return (
    <svg className="sf-minutes" viewBox={`0 0 ${planned * 9 - 1} 7`} aria-hidden="true">
      {Array.from({ length: planned }, (_, i) =>
        i < played ? (
          <g key={i} style={{ '--n': i } as React.CSSProperties}>
            <path d={`M${i * 9} 0h8v7h-8z`} />
            <path className="sf-shine" d={`M${i * 9 + 1} 1h6v1h-6z`} />
          </g>
        ) : (
          <path key={i} className="sf-outline" d={`M${i * 9} 0h8v7h-8zM${i * 9 + 1} 1v5h6v-5z`} />
        ),
      )}
    </svg>
  );
}
