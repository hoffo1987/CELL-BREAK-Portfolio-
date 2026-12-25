interface MusicSwitchProps {
  isOn: boolean;
  /** Falso anche a musica accesa, finché il nastro non è arrivato. */
  isSounding: boolean;
  /** Falso se i tasti rapidi sono spenti. */
  hasKey: boolean;
  onToggle(): void;
}

/** La musica si sceglie: una cassetta, coi rocchetti che girano solo quando il nastro suona davvero. */
export function MusicSwitch({ isOn, isSounding, hasKey, onToggle }: MusicSwitchProps) {
  return (
    <button
      type="button"
      className="btn btn-icon music-switch"
      aria-label="Musica"
      aria-pressed={isOn}
      aria-busy={isOn && !isSounding}
      data-sounding={isSounding}
      title={hasKey ? 'Musica (P)' : 'Musica'}
      onClick={onToggle}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M2 5h20v14h-3.200l-1.600-3.400H6.800L5.200 19H2z" />
        <path className="reel" d="M7.800 7.400a2.900 2.900 0 1 0 2.900 2.900H7.800z" />
        <path className="reel" d="M16.200 7.400a2.900 2.900 0 1 0 2.900 2.900h-2.900z" />
      </svg>
    </button>
  );
}
