/** Un testo sulle sue strisce scure, una per riga. Le ultime parole vanno a capo insieme: una sola, su una striscia sua, sembra un'etichetta. */
export function Strip({ text, last = 3 }: { text: string; last?: number }) {
  const words = text.split(' ');
  // Poche parole restano come sono: legate quasi tutte, potrebbero non entrare in una riga.
  if (words.length <= last + 1) return <span>{text}</span>;
  return (
    <span>
      {words.slice(0, -last).join(' ')} <span className="fs4-last">{words.slice(-last).join(' ')}</span>
    </span>
  );
}
