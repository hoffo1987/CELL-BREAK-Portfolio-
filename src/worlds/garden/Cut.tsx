import { type CSSProperties, useMemo, useRef, useState } from 'react';
import { elevationOf, isletBlock, paintElevation } from './elevation';
import { useIdle } from './Figures';
import { useArrival } from './firstSight';
import { Pixels } from './Pixels';

/** Fin dove arriva il taglio da solo: chioma e terra mostrano già il vuoto, tronco e ombrello stanno ancora in piedi. */
const REACH = 0.34;
const ARRIVAL_MS = 640;
/** Pixel del disegno per ogni cubo: abbastanza perché una casella vuota sembri vuota. */
const SIDE = 5;
const makeBlock = () => isletBlock('ciliegio');

/** Un isolotto che si taglia: il cursore sposta il piano, e dentro restano caselle vuote dove i cubi non vengono disegnati. */
export function Cut({ season, isNight }: { season: number; isNight: boolean }) {
  const figure = useRef<HTMLDivElement>(null);
  const block = useIdle(makeBlock, 6);
  const [cut, setCut] = useState(REACH);
  useArrival(figure, ARRIVAL_MS, (t) => setCut(REACH * (1 - (1 - t) ** 3)));
  const drawn = useMemo(() => block && elevationOf(block, cut), [block, cut]);
  const paint = useMemo(() => drawn && paintElevation(drawn, { season, isNight, side: SIDE, haze: 0.014 }), [drawn, season, isNight]);
  return (
    <div className="gd-cut" data-cue="nascosti" ref={figure}>
      <div className="gd-cut-view">{drawn && paint && <Pixels wide={drawn.wide * SIDE} tall={drawn.tall * SIDE} paint={paint} />}</div>
      <div>
        <ul aria-hidden="true">
          <li>Disegnato</li>
          <li>Nascosto, si salta</li>
        </ul>
        <label>
          Sposta il taglio
          <input
            type="range"
            min="0"
            max="1"
            step="0.02"
            value={cut}
            style={{ '--at': cut } as CSSProperties}
            aria-valuetext={`${Math.round(cut * 100)} per cento`}
            onChange={(event) => setCut(event.currentTarget.valueAsNumber)}
          />
        </label>
      </div>
    </div>
  );
}
