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
    // Task 5.11: no particles and no reactions under reduced motion.
    expect(layer().querySelectorAll('.idle-particle, [data-mark]')).toHaveLength(0);
    for (const el of ghostEls()) expect(el.dataset.reaction).toBeUndefined();
  });
});

describe('IdleGhosts collisions (task 5.11)', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(672);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(96);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const particleEls = (): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>('.idle-particle'));
  const liveParticles = (): HTMLElement[] => particleEls().filter((el) => el.dataset.particle);
  const particleCount = (): number => Number(layer().dataset.particles ?? '0');

  it('roams an inset floor inside the decorative layer, with particles and marks inside it too', () => {
    stubFrames();
    render(<IdleGhosts active rng={seeded(6)} />);
    const floor = layer().querySelector<HTMLElement>('[data-wander-floor]');
    expect([floor?.style.left, floor?.style.top, floor?.style.right, floor?.style.bottom]).toEqual(['6px', '6px', '6px', '6px']);
    expect(floor?.querySelectorAll('[data-wander-ghost]')).toHaveLength(3);
    expect(floor?.querySelectorAll('.idle-particle')).toHaveLength(48);
    expect(Array.from(floor?.querySelectorAll('[data-mark]') ?? []).map((m) => m.textContent)).toEqual(['!', '?']);
  });

  it('shows a particle burst and a reaction on a collision, in the same single loop, then clears it', () => {
    const frames = stubFrames();
    render(<IdleGhosts active rng={seeded(7)} />);

    let t = 0;
    const tick = (): void => {
      frames.flush(t);
      t += 16;
      expect(frames.pending()).toBe(1);
    };
    for (let i = 0; i < 2000 && particleCount() === 0; i++) tick();
    expect(particleCount()).toBeGreaterThanOrEqual(8);

    const live = liveParticles();
    expect(live.length).toBe(particleCount());
    for (const el of live) {
      expect(el.style.transform).toMatch(/^translate3d\(.*scale\(/);
      expect(Number(el.style.opacity)).toBeGreaterThan(0);
      expect(el.style.left).toBe('');
      expect(el.style.top).toBe('');
    }
    expect(ghostEls().some((g) => g.dataset.reaction)).toBe(true);

    // Fading: the same particles are dimmer a few frames later.
    const before = new Map(live.map((el) => [el, Number(el.style.opacity)]));
    for (let i = 0; i < 6; i++) tick();
    const stillLive = Array.from(before.keys()).filter((el) => el.dataset.particle);
    expect(stillLive.length).toBeGreaterThan(0);
    for (const el of stillLive) expect(Number(el.style.opacity)).toBeLessThan(before.get(el) ?? 0);

    // Removed: eventually every particle is gone and its element hidden.
    for (let i = 0; i < 3000 && particleCount() > 0; i++) tick();
    expect(particleCount()).toBe(0);
    expect(liveParticles()).toHaveLength(0);
    for (const el of particleEls()) expect(el.style.opacity).toBe('0');
  });

  it('shows the "!" over an annoyed sysadmin', () => {
    const frames = stubFrames();
    render(<IdleGhosts active rng={seeded(8)} />);
    const mark = (): HTMLElement => layer().querySelector<HTMLElement>('[data-mark="sysadmin"]') as HTMLElement;
    let t = 0;
    for (let i = 0; i < 3000 && Number(mark().style.opacity) < 0.5; i++) {
      frames.flush(t);
      t += 16;
    }
    expect(Number(mark().style.opacity)).toBeGreaterThanOrEqual(0.5);
    expect(ghostEls()[0].dataset.reaction).toBe('annoyed');
    expect(mark().style.transform).toMatch(/^translate3d\(/);
  });

  it('stops collisions and particles with the loop when the séance is summoned', () => {
    const frames = stubFrames();
    const rng = seeded(7);
    const { rerender } = render(<IdleGhosts active rng={rng} />);
    let t = 0;
    for (let i = 0; i < 2000 && particleCount() === 0; i++) {
      frames.flush(t);
      t += 16;
    }
    expect(particleCount()).toBeGreaterThan(0);

    rerender(<IdleGhosts active={false} rng={rng} />);
    expect(frames.pending()).toBe(0);
    const frozen = particleEls().map((el) => el.style.transform + el.style.opacity);
    frames.flush(t + 16);
    expect(particleEls().map((el) => el.style.transform + el.style.opacity)).toEqual(frozen);
  });
});
