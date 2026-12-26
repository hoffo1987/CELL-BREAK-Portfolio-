import './stanze.css';
import './figure.css';
import { type CSSProperties, type PointerEvent, type ReactNode, useState } from 'react';
import type { ProjectEntry } from '../../types/project';
import { EMOTIONS, FORM } from './forme';
import { wavePath } from './onde';
import { detourCue, DETOURS, PAPERS, send, waveCue } from './posta';
import { PaperForm } from './Segni';

/**
 * Le sette parti di «Dentro il sito». Ognuna è una pagina del rotolo, alta quanto basta perché la camera ci si fermi,
 * e porta con sé la cosa di cui parla: si tocca nella scheda, e la stanza risponde.
 */

interface RoomProps {
  text: string;
  project: ProjectEntry;
  /** C'è l'oggetto in 3D: senza, le forme non si premono. */
  isLive: boolean;
  form: number;
  /** Ciò che dice la stanza, come in `TapeState`: quando vale zero, il tasto risponde da sé. */
  paper: number;
  power: number;
}

const ROOMS: readonly { shot: string; Body: (props: RoomProps) => ReactNode }[] = [
  { shot: 'righe', Body: Forms },
  { shot: 'filigrana', Body: Watermark },
  { shot: 'onde', Body: Sparks },
  { shot: 'foglio', Body: Sheet },
  { shot: 'podio', Body: Podium },
  { shot: 'consegna', Body: Delivery },
  { shot: 'accensione', Body: PowerKey },
];

export function Rooms(props: Omit<RoomProps, 'text'>) {
  return (
    <dl className="ci-rooms">
      {props.project.features.map(({ title, text }, i) => {
        const { shot, Body } = ROOMS[i] ?? { shot: undefined, Body: ({ text: only }: RoomProps) => <dd>{only}</dd> };
        return (
          <div key={title} className="ci-room" data-shot={shot}>
            <dt>{title}</dt>
            <Body {...props} text={text} />
          </div>
        );
      })}
    </dl>
  );
}

/** Le forme nominate nella frase, nello stesso ordine. */
const NAMED = [FORM.vortice, FORM.righe, FORM.libro, FORM.coccarde] as const;

/** La frase è già un elenco di forme: ogni pezzo si preme, e la carta ci va. Senza stanza resta un elenco illustrato. */
function Forms({ text, isLive, form }: RoomProps) {
  const end = text.indexOf('. ');
  const names = text.slice(0, end).split(', ');
  if (names.length !== DETOURS.length) return <dd>{text}</dd>;
  return (
    <dd>
      <ul className="ci-forms" data-reveal>
        {names.map((name, i) => {
          const strip = (
            <>
              <PaperForm name={DETOURS[i]!} />
              {name[0]!.toUpperCase() + name.slice(1)}
            </>
          );
          return (
            <li key={name}>
              {isLive ? (
                <button type="button" data-cue={detourCue(DETOURS[i]!)} aria-current={form === NAMED[i]} onClick={() => send('forma', i)}>
                  {strip}
                </button>
              ) : (
                <span>{strip}</span>
              )}
            </li>
          );
        })}
      </ul>
      <p>{text.slice(end + 2)}</p>
    </dd>
  );
}

/** Parole che si vedono solo con la lampada dietro: segue il puntatore, e da ferma ne lascia leggere un pezzo. */
function Watermark({ text, project }: RoomProps) {
  const light = ({ currentTarget, clientX, clientY }: PointerEvent<HTMLElement>): void => {
    const box = currentTarget.getBoundingClientRect();
    const words = currentTarget.lastElementChild!.getBoundingClientRect();
    // La lampada sta dietro alle parole: dietro al testo qui sopra, di notte, non lo lascerebbe leggere.
    const y = Math.max(clientY, words.top + words.height * 0.4);
    currentTarget.style.setProperty('--x', `${clientX - box.left}px`);
    currentTarget.style.setProperty('--y', `${y - box.top}px`);
  };
  return (
    <dd className="ci-water" data-reveal onPointerMove={light}>
      <p>{text}</p>
      <div className="ci-words" aria-hidden="true">
        {project.tagline.split(', ').map((line) => (
          <span key={line}>{line}</span>
        ))}
      </div>
    </dd>
  );
}

/** Le quattro onde passano da parte a parte del foglio. Toccandone una parte una scintilla, qui e nella stanza. */
function Sparks({ text }: RoomProps) {
  const [sent, setSent] = useState([0, 0, 0, 0]);
  const spark = (i: number): void => {
    setSent((now) => now.map((count, k) => (k === i ? count + 1 : count)));
    send('scintilla', i);
  };
  return (
    <dd>
      <p>{text}</p>
      <ul className="ci-sparks ci-wide" data-reveal>
        {EMOTIONS.map((emotion, i) => (
          <li key={emotion}>
            <button type="button" data-cue={waveCue(i)} data-onda={emotion} aria-label={`Accendi ${ORDINALS[i]} onda`} onClick={() => spark(i)}>
              <svg viewBox="0 0 384 40" preserveAspectRatio="none" aria-hidden="true">
                <g>
                  <path pathLength={1} d={WAVES[i]} transform="translate(0 4.5)" />
                  <path pathLength={1} d={WAVES[i]} />
                  <path pathLength={1} d={WAVES[i]} transform="translate(0 -4.5)" />
                  {sent[i]! > 0 && <path key={sent[i]} className="ci-spark" pathLength={1} d={WAVES[i]} />}
                </g>
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </dd>
  );
}
const WAVES = EMOTIONS.map((emotion) => wavePath(emotion, 384, 20, 11));
const ORDINALS = ['la prima', 'la seconda', 'la terza', 'la quarta'];

const PAPER_NAMES = ['A quadretti', 'A righe', 'Bianca'];

/** Questa pagina è il foglio di cui parla, ed è lo stesso della stanza: la carta si sceglie per tutti e due. */
function Sheet({ text, paper }: RoomProps) {
  const [own, setOwn] = useState(0);
  const kind = PAPERS[paper > 0 ? paper - 1 : own];
  const choose = (i: number): void => {
    setOwn(i);
    send('carta', i);
  };
  return (
    <dd className="ci-page ci-wide" data-carta={kind} data-reveal>
      <p>{text}</p>
      <div role="group" aria-label="Carta del foglio">
        {PAPERS.map((id, i) => (
          <button key={id} type="button" className="ci-tab" data-carta={id} aria-pressed={kind === id} onClick={() => choose(i)}>
            {PAPER_NAMES[i]}
          </button>
        ))}
      </div>
    </dd>
  );
}

const CUP = 'M-17-36h34c0 17-6 26-13 29v7h9v5h-26v-5h9v-7c-7-3-13-12-13-29ZM-17-31c-11 0-10 15 4 18M17-31c11 0 10 15-4 18';
/** I tre piedistalli: centro, cima, mezza larghezza. */
const STEPS = [
  [300, 104, 64],
  [142, 140, 58],
  [458, 154, 58],
] as const;

const vein = (x: number, y: number, w: number): string => {
  const h = 209 - y;
  return `M${x - w * 0.7} ${y + 1}q${w * 0.3} ${h * 0.2} ${w * 0.1} ${h * 0.42}t${w * 0.4} ${h * 0.5}M${x + w * 0.5} ${y + 1}q${-w * 0.2} ${h * 0.15} ${w * 0.12} ${h * 0.35}`;
};

/** Il telo posa sulle coppe e sugli spigoli dei piedistalli, e tra l'uno e l'altro pende: si indovina che cosa c'è sotto. */
const CLOTH =
  'M54 213C60 190 63 160 69 134Q70 128 76 126C102 118 116 106 121 90Q123 84 130 84H154Q161 84 163 90C168 106 182 119 206 123C216 122 221 108 223 97Q224 90 231 88C260 80 272 64 279 47Q281 42 288 42H312Q319 42 321 47' +
  'C328 64 340 80 369 88Q376 90 377 97C379 114 384 130 396 136C420 131 434 118 439 103Q441 98 448 98H468Q475 98 477 103C482 118 496 131 522 138Q528 140 530 146C536 172 540 194 546 213' +
  'q-12 7-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-24 0t-12 0Z';
/** Le pieghe: fessure che nascono a punta dove il telo tocca, e si aprono verso l'orlo. */
const FOLDS = [
  [80, 128, 78], [112, 116, 102], [126, 92, 126], [158, 92, 160], [186, 120, 184], [212, 122, 208], [228, 96, 232], [262, 84, 256], [284, 50, 280], [316, 50, 320],
  [338, 82, 344], [372, 96, 368], [390, 134, 392], [416, 130, 416], [444, 106, 440], [472, 106, 478], [500, 134, 504], [524, 142, 528],
].map(([x, y, foot]) => `M${x} ${y}L${foot! - 5} 210Q${foot} 214 ${foot! + 4} 210Z`).join('');

/** La sala coperta: il telo si alza, e di là le coccarde si mettono a girare. */
function Podium({ text }: RoomProps) {
  const [isOpen, setOpen] = useState(false);
  return (
    <dd>
      <p>{text}</p>
      <button
        type="button"
        className="ci-play ci-hall ci-wide"
        data-aperto={isOpen}
        onClick={() => {
          setOpen(!isOpen);
          if (!isOpen) send('telo');
        }}
      >
        <svg viewBox="0 0 600 220" aria-hidden="true">
          <path className="ci-light" d="M176 24l100-18v88l-100 18ZM286 4l100-18v88l-100 18ZM176 122l100-18v62l-100 18ZM286 102l100-18v62l-100 18Z" />
          <path className="ci-floor" d="M0 210H600" />
          {STEPS.map(([x, y, w]) => (
            <g key={x}>
              <path className="ci-marble" d={`M${x - w - 8} ${y - 9}h${w * 2 + 16}v10h-8V210H${x - w}V${y + 1}h-8Z`} />
              <path className="ci-vein" d={vein(x, y, w)} />
              <path className="ci-cup" d={CUP} transform={`translate(${x} ${y - 9})`} />
            </g>
          ))}
          <g className="ci-cloth">
            <path d={CLOTH} />
            <path className="ci-folds" d={FOLDS} />
          </g>
        </svg>
        <span className="ci-tag">{isOpen ? 'Rimetti il telo' : 'Alza il telo'}</span>
      </button>
    </dd>
  );
}

/** Sette stelle filanti che partono dal rullo. */
const STREAMERS = Array.from({ length: 7 }, (_, k) => {
  const way = Math.PI * (0.94 - (k / 6) * 0.88);
  const long = 210 + (k % 3) * 40;
  let path = '';
  for (let i = 0; i <= 64; i++) {
    const t = i / 64;
    const curl = 3 + t * 11;
    const a = t * Math.PI * (9 + (k % 2) * 3);
    const [x, y] = [300 + Math.cos(way) * long * t + Math.cos(a) * curl, 26 + Math.sin(way) * long * t * 0.72 + t * t * 26 + Math.sin(a) * curl];
    path += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return path;
});

/** La pagina da mandare: si arrotola insieme a quella della stanza, e scoppia con lei. */
function Delivery({ text }: RoomProps) {
  const [sent, setSent] = useState(0);
  return (
    <dd>
      <p>{text}</p>
      <button
        type="button"
        className="ci-play ci-post"
        onClick={() => {
          setSent(sent + 1);
          send('manda');
        }}
      >
        {/* Una chiave nuova a ogni invio: l'animazione riparte da capo. */}
        <span key={sent} className="ci-letter" data-parte={sent > 0} aria-hidden="true">
          <i />
          <svg viewBox="0 0 600 220">
            {STREAMERS.map((d) => (
              <path key={d} pathLength={1} d={d} />
            ))}
          </svg>
          <b />
        </span>
        <span className="ci-tag">Manda la pagina</span>
      </button>
    </dd>
  );
}

/** Quanti secondi dura il film dell'accesso: una tacca per secondo. */
const FILM = 15;
/** Una tacca: un arco dell'anello, con un po' d'aria fino a quella dopo. */
const TICK = `M0-54A54 54 0 0 1 ${(54 * Math.sin((Math.PI * 2) / FILM - 0.1)).toFixed(2)} ${(-54 * Math.cos((Math.PI * 2) / FILM - 0.1)).toFixed(2)}`;

/** Il tasto. Nella stanza la corrente parte da sola se nessuno preme: qui lo si sa da `power`. */
function PowerKey({ text, power }: RoomProps) {
  const [isOn, setOn] = useState(false);
  const isRunning = power > 0 ? power === 2 : isOn;
  return (
    <dd>
      <p>{text}</p>
      <button
        type="button"
        className="ci-play ci-power"
        data-acceso={isRunning}
        onClick={() => {
          setOn(!isRunning);
          send('accendi');
        }}
      >
        <svg viewBox="-60 -60 120 120" aria-hidden="true">
          {Array.from({ length: FILM }, (_, i) => (
            <path key={i} d={TICK} transform={`rotate(${i * (360 / FILM)})`} style={{ '--i': i } as CSSProperties} />
          ))}
          <circle r="42" />
          <path className="ci-shine" d="M-33-14A36 36 0 0 1 -6-35.5" />
          <circle className="ci-node" r="18" />
          <path className="ci-shine" d="M-12-4A12.5 12.5 0 0 1 -2-12.3" />
        </svg>
        <span className="ci-tag">{isRunning ? 'Spegni' : 'Accendi'}</span>
      </button>
    </dd>
  );
}
