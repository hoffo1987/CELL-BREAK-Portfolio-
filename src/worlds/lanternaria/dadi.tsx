import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { detectCapabilities } from '../../capabilities/detectCapabilities';
import type { ProjectEntry } from '../../types/project';

/** Cifre che passano mentre un dado rotola: sommate a quella vera, così non si ferma mai due volte sulla stessa. */
const TUMBLE = [3, 8, 5, 1, 6];
/** Il dado della barra quando sul disco è uscito un numero nuovo. */
const SPIN: Keyframe[] = [{ rotate: '-200deg', scale: 0.8 }, { rotate: '16deg', scale: 1.08, offset: 0.65 }, { rotate: '0deg', scale: 1 }];

/** Un numero vero, una cifra per dado a dieci facce. `from` è quanti dadi sono già partiti prima. */
function Dice({ value, from }: { value: string; from: number }) {
  return [...value].map((digit, i) => (
    <span className="lan-d10" key={i} style={{ '--at': from + i } as CSSProperties}>
      <svg viewBox="0 0 34 38">
        <path d="M17 1 33 15v8L17 37 1 23v-8z" />
        <path d="M17 1 28 20 17 27 6 20z M28 20l5-5 M28 20l5 3 M6 20l-5-5 M6 20l-5 3 M17 27v10" />
      </svg>
      <span className="lan-digits">
        <span>{[...TUMBLE.map((n) => (Number(digit) + n) % 10), digit].join('\n')}</span>
      </span>
    </span>
  ));
}

/** I numeri del progetto, come sulla scheda di un personaggio. I dadi rotolano una volta e si fermano sul valore vero. */
export function Facts({ facts }: { facts: ProjectEntry['facts'] }) {
  let thrown = 0;
  return (
    <dl className="lan-stats" data-reveal>
      {facts.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <span className="visually-hidden">{value}</span>
            <span className="lan-roll" aria-hidden="true">
              {value.split(/(\d+)/).map((part, i) => {
                if (!/\d/.test(part)) return part.replace(/^, /, '');
                thrown += part.length;
                return (
                  <span className="lan-number" key={i}>
                    <Dice value={part} from={thrown - part.length} />
                  </span>
                );
              })}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** L'ultimo tiro, letto dal dado sul disco. Il numero lo scrive il CSS da `--tiro`; per chi ascolta lo dice una riga nascosta. */
export function Die() {
  const face = useRef<HTMLSpanElement>(null);
  const [result, setResult] = useState('');

  useEffect(() => {
    const world = face.current!.closest<HTMLElement>('.world')!;
    const read = (): number => Math.round(Number(world.style.getPropertyValue('--tiro')) * 20);
    let last = read();
    const observer = new MutationObserver(() => {
      const value = read();
      if (value === last) return;
      // Da zero si parte: è la faccia che il dado mostra entrando, non un tiro.
      if (last > 0 && value > 0) {
        setResult(`È uscito ${value}`);
        if (!detectCapabilities().reducedMotion) face.current!.animate(SPIN, { duration: 420, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' });
      }
      last = value;
    });
    observer.observe(world, { attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <span className="lan-die" aria-hidden="true" ref={face}>
        <svg viewBox="0 0 48 48">
          <path d="M24 3 42 13.5v21L24 45 6 34.5v-21z" />
          <path d="M24 9.5 9 34h30z M24 3v6.5 M6 13.5l18-4 18 4 M9 34l-3 .5 M39 34l3 .5 M9 34 6 13.5 M39 34l3-20.5 M9 34l15 11 15-11" />
        </svg>
      </span>
      <span className="visually-hidden" role="status">
        {result}
      </span>
    </>
  );
}
