import { pixels } from './Marks';
import { POWERS } from './powers';

/** Dove l'immagine ferma ha stampato la saetta: la faccia del selettore, nella vignetta grande e nel dettaglio. In pixel dell'immagine. */
const STILLS = [
  {
    shape: 'wide',
    viewBox: '0 0 1600 900',
    fit: 'xMinYMid slice',
    faces: [
      { cut: '287,556 431,603 415,700 273,650', icon: 'matrix(8.2 2.6 -0.5 8 306 569)' },
      { cut: '801,479 901,514 901,674 778,607', icon: 'matrix(10.9 3.7 -1.2 10.4 756 480)' },
    ],
  },
  {
    shape: 'tall',
    viewBox: '0 0 720 1507',
    fit: 'xMidYMin slice',
    faces: [
      { cut: '219,494 360,525 342,613 202,580', icon: 'matrix(7.8 1.7 -0.9 7.3 241 504)' },
      { cut: '627,440 704,465 704,591 610,540', icon: 'matrix(8.4 2.6 -0.7 8 592 443)' },
    ],
  },
] as const;

/** Il bianco della carta, lo stesso `--pu-paper` del CSS. */
const PAPER = [252 / 255, 251 / 255, 247 / 255] as const;

/** Senza 3D la tavola è un'immagine in nero e giallo: qui cambia inchiostro, e sul selettore va l'icona del potere scelto. */
export function StillInk({ power }: { power: number }) {
  const { hex, icon } = POWERS[power]!;
  // Il blu manca solo dove c'è il giallo: lì entra la tinta nuova, mentre carta e nero restano come sono.
  const rows = PAPER.map((paper, i) => {
    const ink = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return `${ink} 0 ${(paper - PAPER[0] * ink) / PAPER[2]} 0 0`;
  });
  return (
    <>
      <svg className="pu-still" aria-hidden="true">
        <filter id="pu-inchiostro" colorInterpolationFilters="sRGB">
          <feColorMatrix values={`${rows.join(' ')} 0 0 0 1 0`} />
        </filter>
      </svg>
      {STILLS.map(({ shape, viewBox, fit, faces }) => (
        <svg key={shape} className="pu-still" data-shape={shape} viewBox={viewBox} preserveAspectRatio={fit} aria-hidden="true">
          {faces.map(({ cut, icon: place }, i) => (
            <g key={cut} clipPath={`url(#pu-faccia-${shape}-${i})`}>
              <clipPath id={`pu-faccia-${shape}-${i}`}>
                <polygon points={cut} />
              </clipPath>
              <polygon points={cut} fill={hex} />
              <path d={pixels(icon)} transform={place} />
            </g>
          ))}
        </svg>
      ))}
    </>
  );
}
