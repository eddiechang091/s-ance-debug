import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Background music (task 5.10): "Ghost Story" by Kevin MacLeod (incompetech.com),
 * licensed under CC BY 3.0. Bundled from public/audio, so it is served same-origin.
 */
export const MUSIC_SRC = `${import.meta.env.BASE_URL}audio/ghost-story.mp3`;
/** Low ambient level: a background layer, never louder than the page. */
export const MUSIC_VOLUME = 0.3;
/** localStorage key for the visitor's mute choice ('true' / 'false'). */
export const MUTE_STORAGE_KEY = 'seance-debug:music-muted';

/** Events that count as "the first user interaction anywhere on the page". */
const FIRST_INTERACTION_EVENTS = ['pointerdown', 'keydown'] as const;

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
  } catch {
    // Storage can be unavailable (privacy modes); fall back to unmuted for this visit.
    return false;
  }
}

function writeMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, String(muted));
  } catch {
    // Best effort only: the toggle still works for this visit.
  }
}

/** play() returns a promise in browsers (rejected when autoplay is blocked); swallow it. */
function tryPlay(audio: HTMLAudioElement): Promise<boolean> {
  try {
    const result = audio.play();
    if (result && typeof result.then === 'function') {
      return result.then(
        () => true,
        () => false,
      );
    }
    return Promise.resolve(true);
  } catch {
    return Promise.resolve(false);
  }
}

export interface BackgroundMusic {
  muted: boolean;
  toggleMuted: () => void;
}

/**
 * Plays the ambient loop for the whole app.
 *
 * - On load it tries to play once; browsers usually block that (autoplay policy), which is
 *   expected and silent.
 * - The first pointerdown/keydown anywhere on the page starts playback, exactly once. After
 *   that the listeners are gone, so later interactions never restart or re-trigger it.
 * - Muting pauses immediately; unmuting resumes from the same spot. The choice persists in
 *   localStorage across visits. A muted visitor's first interaction does not start the sound.
 */
export function useBackgroundMusic(): BackgroundMusic {
  const [muted, setMuted] = useState<boolean>(readMuted);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mutedRef = useRef<boolean>(muted);
  /** Set once the start attempt has been used up (autoplay worked, or first interaction). */
  const startedRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof Audio !== 'function') return;
    const audio = new Audio(MUSIC_SRC);
    audio.loop = true;
    audio.volume = MUSIC_VOLUME;
    audio.preload = 'auto';
    audioRef.current = audio;
    startedRef.current = false;
    let disposed = false;

    const removeListeners = (): void => {
      for (const type of FIRST_INTERACTION_EVENTS) {
        window.removeEventListener(type, onFirstInteraction, true);
      }
    };

    function onFirstInteraction(): void {
      removeListeners();
      if (startedRef.current) return;
      startedRef.current = true;
      if (!mutedRef.current) void tryPlay(audio);
    }

    for (const type of FIRST_INTERACTION_EVENTS) {
      window.addEventListener(type, onFirstInteraction, true);
    }

    // Autoplay attempt on load. If the browser allows it, the first interaction is not needed.
    if (!mutedRef.current) {
      void tryPlay(audio).then((played) => {
        if (disposed || !played || startedRef.current) return;
        startedRef.current = true;
        removeListeners();
      });
    }

    return () => {
      disposed = true;
      removeListeners();
      audio.pause();
      audioRef.current = null;
    };
  }, []);

  const toggleMuted = useCallback((): void => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    writeMuted(next);
    const audio = audioRef.current;
    if (!audio) return;
    if (next) {
      audio.pause();
    } else {
      // Unmuting is itself a user gesture, so it also counts as the start.
      startedRef.current = true;
      void tryPlay(audio);
    }
  }, []);

  return { muted, toggleMuted };
}
