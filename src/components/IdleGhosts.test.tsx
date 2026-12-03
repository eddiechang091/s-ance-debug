import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import IdleGhosts from './IdleGhosts';

/** A hand-driven requestAnimationFrame so each test decides when frames happen. */
function stubFrames() {
  const callbacks = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const request = vi.fn((cb: FrameRequestCallback): number => {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  });
  const cancel = vi.fn((id: number): void => {
    callbacks.delete(id);
  });
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const flush = (now: number): void => {
    const due = Array.from(callbacks.values());
    callbacks.clear();
    for (const cb of due) cb(now);
  };
  return { request, cancel, flush, pending: (): number => callbacks.size };
}

function stubReducedMotion(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

/** A seeded RNG, fixed for the whole test so the effect does not restart on rerender. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

const layer = (): HTMLElement => screen.getByTestId('idle-ghosts');
const ghostEls = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-wander-ghost]'));

describe('IdleGhosts (task 5.9)', () => {
  beforeEach(() => {
    // jsdom has no layout; give the idle area the desktop size (672 x 96).
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(672);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(96);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders the three pixel ghosts in a decorative layer that takes no pointer events', () => {
    stubFrames();
    render(<IdleGhosts active rng={seeded(1)} />);

    expect(layer().className).toContain('pointer-events-none');
    expect(layer().getAttribute('aria-hidden')).toBe('true');
    expect(layer().getAttribute('data-wander')).toBe('running');
    expect(ghostEls().map((g) => g.querySelector('svg[data-figure]')?.getAttribute('data-figure'))).toEqual([
      'sysadmin',
      'compiler',
      'duck',
    ]);
    expect(layer().querySelectorAll('textarea, button, input')).toHaveLength(0);
  });

  it('drives all three ghosts from one shared loop that only writes transform', () => {
    const frames = stubFrames();
    render(<IdleGhosts active rng={seeded(2)} />);

    expect(frames.request).toHaveBeenCalledTimes(1);
    const first = ghostEls().map((g) => g.style.transform);

    for (let i = 0; i <= 60; i++) {
      frames.flush(i * 16);
      // Never more than one frame queued: one loop for all three ghosts.
      expect(frames.pending()).toBe(1);
    }
    expect(frames.request).toHaveBeenCalledTimes(62);

    const later = ghostEls().map((g) => g.style.transform);
    for (const el of ghostEls()) {
      expect(el.style.transform).toMatch(/^translate3d\(/);
      expect(el.style.left).toBe('');
      expect(el.style.top).toBe('');
    }
    // About a second in, every ghost has moved.
    later.forEach((t, i) => expect(t).not.toBe(first[i]));
  });

  it('stops the loop when the séance is summoned, and restarts it back in idle', () => {
    const frames = stubFrames();
    const rng = seeded(3);
    const { rerender } = render(<IdleGhosts active rng={rng} />);
    frames.flush(0);
    frames.flush(16);
    const lastId = frames.request.mock.results.at(-1)?.value as number;

    rerender(<IdleGhosts active={false} rng={rng} />);

    expect(frames.cancel).toHaveBeenCalledWith(lastId);
    expect(frames.pending()).toBe(0);
    expect(layer().getAttribute('data-wander')).toBe('stopped');
    expect(layer().className).toContain('opacity-0');
    const frozen = ghostEls().map((g) => g.style.transform);
    const calls = frames.request.mock.calls.length;
    frames.flush(32);
    expect(frames.request.mock.calls.length).toBe(calls);
    expect(ghostEls().map((g) => g.style.transform)).toEqual(frozen);

    rerender(<IdleGhosts active rng={rng} />);
    expect(frames.request.mock.calls.length).toBe(calls + 1);
    expect(layer().getAttribute('data-wander')).toBe('running');
  });

  it('cancels its frame when unmounted', () => {
    const frames = stubFrames();
    const { unmount } = render(<IdleGhosts active rng={seeded(4)} />);
    frames.flush(0);
    unmount();
    expect(frames.cancel).toHaveBeenCalled();
    expect(frames.pending()).toBe(0);
  });

  it('keeps the ghosts still at fixed spots and runs no loop under reduced motion', () => {
    stubReducedMotion();
    const frames = stubFrames();
    render(<IdleGhosts active rng={seeded(5)} />);

    expect(frames.request).not.toHaveBeenCalled();
    expect(layer().getAttribute('data-wander')).toBe('static');
    expect(ghostEls().map((g) => g.style.left)).toEqual(['12%', '50%', '88%']);
    for (const el of ghostEls()) expect(el.style.top).toBe('50%');
  });
});
