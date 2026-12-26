import type { CSSProperties } from 'react';
import { Figurina } from './carta';
import { PASSI } from './notte';

/**
 * Il filo della luna, alto quanto la finestra. Lei scende di un nodo a ogni passo; l'oro invece segue chi legge,
 * e quando arriva in fondo si accende la pietra dove lei cadrebbe.
 */
export function Filo({ passi, isAlba }: { passi: number; isAlba: boolean }) {
  const scesi = isAlba ? 0 : passi;
  return (
    <div className="mo-filo" style={{ '--scesi': scesi, '--pende': scesi % 2 ? '5deg' : '-5deg' } as CSSProperties} aria-hidden="true">
      <i className="mo-corda" />
      <i className="mo-corda mo-oro" />
      {Array.from({ length: PASSI }, (_, i) => (
        <i key={i} className="mo-nodo" style={{ '--n': i + 1 } as CSSProperties} data-passato={i < scesi} />
      ))}
      <Figurina nome="pietra" className="mo-casetta" />
      <span className="mo-tonda">
        <Figurina nome="luna" />
      </span>
    </div>
  );
}
