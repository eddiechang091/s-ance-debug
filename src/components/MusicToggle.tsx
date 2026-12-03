interface MusicToggleProps {
  muted: boolean;
  onToggle: () => void;
}

/** Speaker icon; with `muted` it gets a cross instead of sound waves. Decorative only. */
function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg
      aria-hidden="true"
      data-icon={muted ? 'muted' : 'playing'}
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" stroke="none" />
      {muted ? (
        <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" />
      ) : (
        <>
          <path d="M16 9a4 4 0 0 1 0 6" />
          <path d="M18.5 6.5a7.5 7.5 0 0 1 0 11" />
        </>
      )}
    </svg>
  );
}

/**
 * Mute / unmute for the background music (task 5.10). A real <button>, so it is reachable
 * with Tab and works with Enter / Space. The visible label names the action it will take.
 */
export default function MusicToggle({ muted, onToggle }: MusicToggleProps) {
  const label = muted ? 'Unmute music' : 'Mute music';
  return (
    <button
      type="button"
      onClick={onToggle}
      data-testid="music-toggle"
      data-muted={muted ? 'true' : 'false'}
      title={label}
      className="inline-flex items-center gap-1.5 rounded-md border border-candle-700/50 bg-crypt-900/80 px-2.5 py-1 text-xs text-parchment-200 transition-colors hover:border-candle-500/70 hover:text-parchment-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-candle-400/70"
    >
      <SpeakerIcon muted={muted} />
      <span>{label}</span>
    </button>
  );
}
