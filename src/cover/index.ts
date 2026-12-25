import type { CoverBlow, CoverDress, CoverStep } from './Cover';
import type { FromCover, ToCover } from './cover.worker';
import CoverWorker from './cover.worker?worker&inline';

/**
 * La copertina vista dalla pagina. `index.html` decide se c'è, prima ancora di dipingere; questo modulo accende il suo worker
 * col primissimo codice, e poi il sito le dice a che punto è e la manda via.
 */

export interface CoverStage {
  /** Colore e oggetto del progetto di apertura, misurati sulla pagina di adesso. */
  dress(): CoverDress;
  /** Rompe il foglio. Null se il palco non può: allora le due metà scivolano via. */
  shatter(sheet: ImageBitmap, blow: CoverBlow): Promise<void> | null;
  /** Il foglio se ne sta andando: i comandi del sito possono entrare. */
  onOpen(): void;
}

/** Una volta per visita. */
const SEEN = 'cell-break:cover';
/** Oltre questi millisecondi il sito si apre comunque, anche se il 3D non è pronto: intanto c'è la sua immagine. */
const PATIENCE = 5000;
/** Dopo questa pausa, in millisecondi, la rotella è un gesto nuovo e non l'inerzia di quello di prima. */
const WHEEL_REST = 200;

class CoverHost {
  private readonly worker = new CoverWorker({ name: 'copertina' });
  private readonly aborter = new AbortController();
  private stage: CoverStage | null = null;
  private wantsOut = false;
  private patience = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const { signal } = this.aborter;
    const surface = canvas.transferControlToOffscreen();
    this.post({ type: 'open', canvas: surface, ...this.size() }, [surface]);
    this.worker.onmessage = ({ data }: MessageEvent<FromCover>) => this.receive(data);
    // Se il worker non parte, la pagina non deve restare di carta.
    this.worker.onerror = () => this.remove();
    addEventListener(
      'resize',
      () => {
        this.post({ type: 'resize', ...this.size() });
        if (this.stage) this.post({ type: 'wear', dress: this.stage.dress() });
      },
      { signal },
    );
    // Chi ha fretta la salta.
    canvas.addEventListener('pointerdown', () => this.leave(), { signal });
    this.listen();
  }

  /** Il gesto che la manda via finisce lì, anche col tasto ancora premuto o la rotella che scorre per inerzia: sotto non deve cambiare progetto né aprirsi l'indice. */
  private listen(): void {
    let lastWheel = -Infinity;
    const onKey = (event: KeyboardEvent): void => {
      if (cover !== this && !event.repeat) return removeEventListener('keydown', onKey, true);
      event.stopPropagation();
      if (cover === this) this.leave();
    };
    const onWheel = (event: WheelEvent): void => {
      if (cover !== this && event.timeStamp - lastWheel > WHEEL_REST) return removeEventListener('wheel', onWheel, true);
      lastWheel = event.timeStamp;
      event.stopPropagation();
      if (cover === this) this.leave();
    };
    addEventListener('keydown', onKey, true);
    addEventListener('wheel', onWheel, { capture: true, passive: true });
  }

  private size(): { width: number; height: number; ratio: number } {
    return { width: innerWidth, height: innerHeight, ratio: Math.min(devicePixelRatio, 2) };
  }

  private post(message: ToCover, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  private receive(message: FromCover): void {
    if (message.type === 'sheet') {
      const broken = this.stage?.shatter(message.sheet, message.blow);
      if (!broken) this.post({ type: 'slide' });
      else {
        this.stage!.onOpen();
        void broken.then(() => this.remove());
      }
    } else if (message.type === 'leaving') this.stage?.onOpen();
    else this.remove();
  }

  /** Il sito è montato sotto la copertina: da qui in poi si può aprire. */
  board(stage: CoverStage): void {
    this.stage = stage;
    this.post({ type: 'wear', dress: stage.dress() });
    this.reach('app');
    this.patience = window.setTimeout(() => this.leave(), PATIENCE);
    if (this.wantsOut) this.leave();
  }

  reach(step: CoverStep): void {
    this.post({ type: 'reach', step });
  }

  /** Il progetto è in scena e disegnato: finita la pagina, si taglia. */
  arm(): void {
    clearTimeout(this.patience);
    this.post({ type: 'arm' });
  }

  leave(): void {
    if (this.stage) this.post({ type: 'leave' });
    else this.wantsOut = true;
  }

  remove(): void {
    if (cover !== this) return;
    cover = null;
    clearTimeout(this.patience);
    this.aborter.abort();
    this.worker.terminate();
    this.canvas.remove();
    delete document.documentElement.dataset.cover;
    this.stage?.onOpen();
    try {
      sessionStorage.setItem(SEEN, '1');
    } catch {
      // Senza memoria di sessione la si rivede alla prossima visita: poco male.
    }
  }
}

/** La copertina in scena, se c'è. */
export let cover: CoverHost | null = null;

export function openCover(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#cover');
  if (!canvas || document.documentElement.dataset.cover === undefined) return;
  cover = new CoverHost(canvas);
}
