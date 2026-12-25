import { Cover, type CoverBlow, type CoverDress, type CoverStep } from './Cover';

/** Il worker della copertina: riceve il canvas e i passi del caricamento, restituisce il foglio tagliato. */

export type ToCover =
  | { type: 'open'; canvas: OffscreenCanvas; width: number; height: number; ratio: number }
  | { type: 'resize'; width: number; height: number; ratio: number }
  | { type: 'reach'; step: CoverStep }
  | { type: 'wear'; dress: CoverDress }
  | { type: 'arm' | 'leave' | 'slide' };

export type FromCover = { type: 'sheet'; sheet: ImageBitmap; blow: CoverBlow } | { type: 'leaving' | 'gone' };

const post = (message: FromCover, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(message, transfer);
let cover: Cover | null = null;

self.onmessage = ({ data }: MessageEvent<ToCover>) => {
  switch (data.type) {
    case 'open': {
      const { canvas, width, height, ratio } = data;
      cover = new Cover(canvas, {
        onSheet: (blow) => void createImageBitmap(canvas).then((sheet) => post({ type: 'sheet', sheet, blow }, [sheet])),
        onLeaving: () => post({ type: 'leaving' }),
        onGone: () => post({ type: 'gone' }),
      });
      cover.resize(width, height, ratio);
      cover.start();
      break;
    }
    case 'resize':
      cover?.resize(data.width, data.height, data.ratio);
      break;
    case 'reach':
      cover?.reach(data.step);
      break;
    case 'wear':
      void cover?.wear(data.dress);
      break;
    default:
      cover?.[data.type]();
  }
};
