import type { CSSProperties } from 'react';
import { FIGURINE, type NomeFigurina } from './figurine';

/** Di quanto un foglio è storto e spostato: a mano, ma ogni volta uguale a sé stesso. */
export const storta = (gradi: number, sposta = 0): CSSProperties => ({ '--storta': `${gradi}deg`, '--sposta': `${sposta}rem` }) as CSSProperties;

/** Lo spago che va dall'occhiello di un cartiglio all'anello infilato sul filo della luna. */
export function Laccio() {
  return <i className="mo-laccio" aria-hidden="true" />;
}

export function Figurina({ nome, className = '' }: { nome: NomeFigurina; className?: string }) {
  return <img className={`mo-figurina ${className}`} src={FIGURINE[nome]} alt="" draggable={false} decoding="async" />;
}
