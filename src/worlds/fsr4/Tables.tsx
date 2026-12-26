import { type CSSProperties, useId } from 'react';
import { type Bench, BENCHES } from './bench';
import { MODES } from './diorama';
import { change, useSettings } from './settings';
import { Strip } from './Strip';

/** Le misure delle due mod, con la riga in uso accesa. Nella prima il nome di una modalità è un tasto: il selettore ci va da solo. */
export function Tables({ hasScene }: { hasScene: boolean }) {
  return BENCHES.map((bench, i) => <Table key={bench.title} bench={bench} hasScene={hasScene} hasKeys={hasScene && i === 0} />);
}

function Table({ bench, hasScene, hasKeys }: { bench: Bench; hasScene: boolean; hasKeys: boolean }) {
  const { isOn, mode, wanted } = useSettings();
  const note = useId();
  const now = isOn ? (wanted ?? mode) : undefined;
  const top = Math.max(...bench.rows.map(({ fps }) => fps));
  const hasLow = bench.rows.some(({ low }) => low !== undefined);
  const show = (value: number): string => value.toLocaleString('it-IT', { minimumFractionDigits: hasLow ? 1 : 0 });
  return (
    <>
      <table className="fs4-bench" aria-describedby={note} data-reveal>
        <caption>
          <span>{bench.title}</span>
        </caption>
        <thead>
          <tr>
            <th scope="col">Modalità</th>
            <th scope="col">Disegna a</th>
            <th scope="col">fps</th>
            {hasLow && <th scope="col">1% low</th>}
          </tr>
        </thead>
        <tbody>
          {bench.rows.map(({ mode: name, index, render, fps, low }, i) => (
            <tr
              key={name}
              data-cue={index === undefined ? undefined : `modo-${index}`}
              data-on={(hasScene && now === index) || undefined}
              style={{ '--row': i, '--long': fps / top, '--px': index === undefined ? 1 : MODES[index]!.ratio } as CSSProperties}
            >
              <th scope="row">
                {hasKeys ? (
                  <button
                    type="button"
                    aria-pressed={now === index}
                    onClick={() => change(index === undefined ? { isOn: false, wanted: null } : { isOn: true, wanted: index })}
                  >
                    {name}
                  </button>
                ) : (
                  name
                )}
              </th>
              <td>{render}</td>
              <td>{show(fps)}</td>
              {hasLow && <td>{low !== undefined && show(low)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <p id={note} className="fs4-note">
        <Strip text={bench.note} />
      </p>
    </>
  );
}
