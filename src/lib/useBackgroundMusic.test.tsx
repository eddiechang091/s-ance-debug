import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { existsSync, readFileSync } from 'node:fs';
import { MUSIC_SRC, MUSIC_VOLUME, MUTE_STORAGE_KEY, useBackgroundMusic } from './useBackgroundMusic';
import MusicToggle from '../components/MusicToggle';

/**
 * jsdom has no media playback (play/pause are "not implemented"), so the two methods are
 * replaced with recorders. `autoplay` decides whether a play() call outside a user gesture
 * succeeds, the way a browser's autoplay policy would.
 */
let autoplayAllowed = false;
let inGesture = false;
let playCalls: HTMLMediaElement[] = [];
let pauseCalls: HTMLMediaElement[] = [];

beforeEach(() => {
  window.localStorage.clear();
  autoplayAllowed = false;
  inGesture = false;
  playCalls = [];
  pauseCalls = [];
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    playCalls.push(this);
    return autoplayAllowed || inGesture
      ? Promise.resolve()
      : Promise.reject(new DOMException('play() blocked', 'NotAllowedError'));
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    pauseCalls.push(this);
  });
});

afterEach(() => {
  // Unmount while play/pause are still stubbed (jsdom has no media playback).
  cleanup();
  vi.restoreAllMocks();
});

/** Let pending play() promises settle. */
async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function gesture(fire: () => void): void {
  inGesture = true;
  fire();
  inGesture = false;
}

describe('bundled track', () => {
  it('ships Ghost Story as a real MP3 in public/audio', () => {
    const path = 'public/audio/ghost-story.mp3';
    expect(existsSync(path)).toBe(true);
    const bytes = readFileSync(path);
    expect(bytes.length).toBeGreaterThan(1_000_000);
    const id3 = bytes.subarray(0, 3).toString('latin1') === 'ID3';
    const frameSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    expect(id3 || frameSync).toBe(true);
  });
});

describe('useBackgroundMusic', () => {
  it('creates one looping audio element for the bundled track at a low volume', async () => {
    renderHook(() => useBackgroundMusic());
    await flush();

    expect(MUSIC_SRC.endsWith('audio/ghost-story.mp3')).toBe(true);
    expect(playCalls).toHaveLength(1);
    const audio = playCalls[0] as HTMLAudioElement;
    expect(audio.src.endsWith('/audio/ghost-story.mp3')).toBe(true);
    expect(audio.loop).toBe(true);
    expect(audio.volume).toBe(MUSIC_VOLUME);
    expect(MUSIC_VOLUME).toBeCloseTo(0.3);
  });

  it('starts on the first pointerdown when autoplay is blocked, exactly once', async () => {
    renderHook(() => useBackgroundMusic());
    await flush();
    expect(playCalls).toHaveLength(1); // the blocked autoplay attempt

    gesture(() => fireEvent.pointerDown(document.body));
    await flush();
    expect(playCalls).toHaveLength(2);

    gesture(() => fireEvent.pointerDown(document.body));
    gesture(() => fireEvent.keyDown(document.body, { key: 'a' }));
    gesture(() => fireEvent.pointerDown(window));
    await flush();
    expect(playCalls).toHaveLength(2);
    expect(pauseCalls).toHaveLength(0);
  });

  it('also starts on a first keydown', async () => {
    renderHook(() => useBackgroundMusic());
    await flush();

    gesture(() => fireEvent.keyDown(document.body, { key: 'Tab' }));
    gesture(() => fireEvent.keyDown(document.body, { key: 'Tab' }));
    await flush();
    expect(playCalls).toHaveLength(2);
  });

  it('does not wait for an interaction when autoplay is allowed, and never replays', async () => {
    autoplayAllowed = true;
    renderHook(() => useBackgroundMusic());
    await flush();
    expect(playCalls).toHaveLength(1);

    gesture(() => fireEvent.pointerDown(document.body));
    gesture(() => fireEvent.keyDown(document.body, { key: 'Enter' }));
    await flush();
    expect(playCalls).toHaveLength(1);
  });

  it('mute pauses at once and persists; unmute resumes and persists', async () => {
    const { result } = renderHook(() => useBackgroundMusic());
    await flush();
    gesture(() => fireEvent.pointerDown(document.body));
    await flush();
    expect(result.current.muted).toBe(false);
    const playsBefore = playCalls.length;

    act(() => result.current.toggleMuted());
    expect(result.current.muted).toBe(true);
    expect(window.localStorage.getItem(MUTE_STORAGE_KEY)).toBe('true');
    expect(pauseCalls).toHaveLength(1);
    expect(playCalls).toHaveLength(playsBefore);

    inGesture = true;
    act(() => result.current.toggleMuted());
    inGesture = false;
    expect(result.current.muted).toBe(false);
    expect(window.localStorage.getItem(MUTE_STORAGE_KEY)).toBe('false');
    expect(playCalls).toHaveLength(playsBefore + 1);
  });

  it('remembers a muted choice from an earlier visit: no autoplay, no start on interaction', async () => {
    window.localStorage.setItem(MUTE_STORAGE_KEY, 'true');
    const { result } = renderHook(() => useBackgroundMusic());
    await flush();
    expect(result.current.muted).toBe(true);
    expect(playCalls).toHaveLength(0);

    gesture(() => fireEvent.pointerDown(document.body));
    await flush();
    expect(playCalls).toHaveLength(0);

    inGesture = true;
    act(() => result.current.toggleMuted());
    inGesture = false;
    expect(playCalls).toHaveLength(1);
    // The first interaction was already used up, so later ones still do not replay.
    gesture(() => fireEvent.pointerDown(document.body));
    await flush();
    expect(playCalls).toHaveLength(1);
  });

  it('stops the music and its listeners on unmount', async () => {
    const { unmount } = renderHook(() => useBackgroundMusic());
    await flush();
    unmount();
    expect(pauseCalls).toHaveLength(1);

    gesture(() => fireEvent.pointerDown(document.body));
    await flush();
    expect(playCalls).toHaveLength(1);
  });
});

describe('MusicToggle', () => {
  it('is a labelled button that flips between mute and unmute', () => {
    function Harness() {
      const music = useBackgroundMusic();
      return <MusicToggle muted={music.muted} onToggle={music.toggleMuted} />;
    }
    render(<Harness />);

    const button = screen.getByRole('button', { name: 'Mute music' });
    expect(button.querySelector('svg[data-icon="playing"]')).not.toBeNull();

    fireEvent.click(button);
    const unmute = screen.getByRole('button', { name: 'Unmute music' });
    expect(unmute.querySelector('svg[data-icon="muted"]')).not.toBeNull();
    expect(window.localStorage.getItem(MUTE_STORAGE_KEY)).toBe('true');

    fireEvent.click(unmute);
    expect(screen.getByRole('button', { name: 'Mute music' })).toBeTruthy();
    expect(window.localStorage.getItem(MUTE_STORAGE_KEY)).toBe('false');
  });
});
