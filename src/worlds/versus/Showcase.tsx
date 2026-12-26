import { useState } from 'react';
import type { ProjectEntry } from '../../types/project';
import { ShotImage } from '../Lightbox';
import './showcase.css';

/** La vetrina del caveau: una foto alla volta dietro al vetro, la targhetta d'ottone sotto, i provini in fila. */
export function Showcase({ shots }: { shots: ProjectEntry['shots'] }) {
  const [index, setIndex] = useState(0);
  const shot = shots[index];
  if (!shot) return null;
  return (
    <figure>
      <div className="vs-case" data-reveal>
        <div className="vs-glass">
          {/* La chiave rifà l'elemento: a ogni cambio il diaframma si riapre sulla foto nuova. */}
          <ShotImage key={shot.src} shots={shots} index={index} loading="eager" />
        </div>
        <Screws />
      </div>
      <figcaption aria-live="polite">{shot.alt}</figcaption>
      <div className="vs-thumbs">
        {shots.map((other, i) => (
          <button key={other.src} type="button" aria-label={`Foto ${i + 1}: ${other.alt}`} aria-pressed={i === index} onClick={() => setIndex(i)}>
            <img src={other.src} alt="" loading="lazy" />
          </button>
        ))}
      </div>
    </figure>
  );
}

/** Quattro viti agli angoli: si stringono quando il pezzo arriva. */
export const Screws = () => (
  <span className="vs-screws" aria-hidden="true">
    <i />
    <i />
    <i />
    <i />
  </span>
);
