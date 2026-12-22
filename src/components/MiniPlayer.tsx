import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { type RefObject, useEffect, useRef } from 'react';
import type { AudioBands } from '../engine/artifacts/types';
import type { DeckSnapshot } from '../state/deckLink';
import type { Dispatch } from '../state/store';

const BARS = 16;

/** Barre guidate dallo spettro vero. Usa il clock della finestra in cui si trova: una finestra PiP continua anche se la pagina è coperta. */
function useSpectrum(bars: RefObject<HTMLDivElement | null>, read: (() => AudioBands) | undefined): void {
  useEffect(() => {
    const row = bars.current;
    const view = row?.ownerDocument.defaultView;
    if (!row || !view || !read) return;
    let raf = 0;
    let last = 0;
    const draw = (now: number): void => {
      raf = view.requestAnimationFrame(draw);
      // A scatti da 12 al secondo, come i VU meter in 3D.
      if (now - last < 80) return;
      last = now;
      const { live, spectrum } = read();
      for (let i = 0; i < BARS; i++) {
        const level = live ? Math.round((spectrum[i] ?? 0) * 8) / 8 : 0;
        (row.children[i] as HTMLElement).style.setProperty('--h', String(level));
      }
    };
    raf = view.requestAnimationFrame(draw);
    return () => view.cancelAnimationFrame(raf);
  }, [bars, read]);
}

interface MiniPlayerProps {
  snapshot: DeckSnapshot;
  dispatch: Dispatch;
  /** Assente in regia: lo spettro vive nella finestra del palco. */
  bands?: () => AudioBands;
}

export function MiniPlayer({ snapshot, dispatch, bands }: MiniPlayerProps) {
  const { track, muted, levels, audio } = snapshot;
  const bars = useRef<HTMLDivElement>(null);
  useSpectrum(bars, bands);
  const isPlaying = track?.playing === true;

  return (
    <section className="mini" aria-label="Mini-player">
      {bands && (
        <div ref={bars} className="mini-bars" aria-hidden="true">
          {Array.from({ length: BARS }, (_, i) => (
            <i key={i} />
          ))}
        </div>
      )}
      <h2>{audio.found === 0 ? 'Nessun brano caricato' : (track?.title ?? 'In attesa')}</h2>
      <div className="mini-row">
        <button type="button" className="btn btn-icon" aria-label={isPlaying ? 'Pausa' : 'Riproduci'} disabled={audio.found === 0} onClick={() => dispatch({ type: 'playback' })}>
          {isPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </button>
        <button type="button" className="btn btn-icon" aria-label="Muto" aria-pressed={muted} onClick={() => dispatch({ type: 'mute' })}>
          {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
        </button>
        <input
          type="range"
          aria-label="Volume della musica"
          min="0"
          max="1"
          step="0.05"
          value={levels.bgm}
          style={{ '--v': levels.bgm } as React.CSSProperties}
          onChange={(event) => dispatch({ type: 'level', bus: 'bgm', value: Number(event.target.value) })}
        />
      </div>
    </section>
  );
}
