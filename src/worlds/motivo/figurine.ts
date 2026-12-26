import andare from './figurine/andare.webp';
import ardere from './figurine/ardere.webp';
import chiamare from './figurine/chiamare.webp';
import corona from './figurine/corona.webp';
import figura from './figurine/figura.webp';
import altra from './figurine/figura-altra.webp';
import spalle from './figurine/figura-spalle.webp';
import luna from './figurine/luna.webp';
import manovella from './figurine/manovella.webp';
import pietra from './figurine/pietra.webp';
import restare from './figurine/restare.webp';

/** I pezzi del gioco stampati su carta e ritagliati con le forbici: sono gli attori della scheda. */
export const FIGURINE = { ardere, andare, restare, chiamare, corona, figura, altra, spalle, luna, manovella, pietra } as const;
export type NomeFigurina = keyof typeof FIGURINE;
