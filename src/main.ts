import { cover, openCover } from './cover';

// Il primissimo codice è piccolo: disegna la copertina mentre il resto del sito, che pesa cento volte tanto, sta arrivando.
openCover();

import('./mount').catch((error: unknown) => {
  console.error('[cell-break] il sito non si è scaricato', error);
  cover?.remove();
  document.getElementById('root')!.innerHTML = '<p class="offline">Il sito non si è scaricato fino in fondo. Controlla la connessione e <a href="">riprova</a>.</p>';
});
