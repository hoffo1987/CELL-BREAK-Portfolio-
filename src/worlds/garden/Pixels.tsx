import { useLayoutEffect, useRef } from 'react';

/** Colora una casella, o un rettangolo di caselle. */
export type Dot = (x: number, y: number, color: string, wide?: number, tall?: number) => void;
export type Painter = (dot: Dot) => void;

interface PixelsProps {
  wide: number;
  tall: number;
  /** Deve restare lo stesso finché il disegno non cambia. */
  paint: Painter;
  className?: string;
}

/** Un disegno a cubi: una casella per pixel, poi il CSS lo ingrandisce senza sfumarlo. Lo descrive sempre il testo che ha accanto. */
export function Pixels({ wide, tall, paint, className = '' }: PixelsProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const pen = canvas.current?.getContext('2d');
    if (!pen) return;
    pen.clearRect(0, 0, wide, tall);
    paint((x, y, color, w = 1, h = 1) => {
      pen.fillStyle = color;
      pen.fillRect(x, y, w, h);
    });
  }, [wide, tall, paint]);
  return (
    <canvas
      ref={canvas}
      width={wide}
      height={tall}
      className={`gd-pixels ${className}`}
      style={{ '--wide': wide, '--tall': tall } as React.CSSProperties}
      aria-hidden="true"
    />
  );
}
