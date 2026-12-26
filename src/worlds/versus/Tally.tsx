import type { CSSProperties } from 'react';

/** Il numero gira sui rulli del contatore, il resto della frase gli sta accanto. */
export function Tally({ label, value }: { label: string; value: string }) {
  const [, figure = value, note = ''] = /^([\d.]+)[,:]?\s*(.*)$/.exec(value) ?? [];
  // Quando la nota dice una percentuale, la si vede: la lancetta si ferma lì fra le due squadre.
  const share = /([\d,]+)%/.exec(note)?.[1]?.replace(',', '.');
  return (
    <div data-reveal>
      <dt>{label}</dt>
      <dd>
        <b>
          <span className="visually-hidden">{figure}</span>
          <Rollers figure={figure} />
        </b>{' '}
        {note && <span>{note}</span>}
        {share && <i className="vs-share" style={{ '--share': share } as CSSProperties} aria-hidden="true" />}
      </dd>
    </div>
  );
}

const DIGITS = '0123456789';

function Rollers({ figure }: { figure: string }) {
  const last = figure.length - 1;
  return (
    <span className="vs-rollers" aria-hidden="true">
      {[...figure].map((sign, i) =>
        DIGITS.includes(sign) ? (
          // Le unità si fermano per ultime, come in un contachilometri.
          <span key={i} className="vs-roller" style={{ '--n': sign, '--i': i / last } as CSSProperties}>
            <span>
              {[...DIGITS].map((digit) => (
                <span key={digit}>{digit}</span>
              ))}
            </span>
          </span>
        ) : (
          <span key={i} className="vs-point">
            {sign}
          </span>
        ),
      )}
    </span>
  );
}
