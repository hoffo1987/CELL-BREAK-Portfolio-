/** Il nome del comando che smonta l'oggetto. Senza 3D non si smonta niente: si legge quali sono i pezzi. */
export const piecesLabel = (isFlat: boolean, isExploded: boolean): string =>
  isFlat ? (isExploded ? 'Chiudi i pezzi' : 'Pezzi') : isExploded ? 'Ricomponi' : 'Smonta';
