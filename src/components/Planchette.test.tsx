import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import Planchette, { resolveSuspectRow } from './Planchette';
import { samples } from '../lib/samples';

const TRACE = ['Error: boom', '    at a (a.js:1:1)', '    at b (b.js:2:2)', '    at c (c.js:3:3)'].join('\n');

function stubMatchMedia(reduced: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({
      matches: reduced && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  );
}

describe('resolveSuspectRow', () => {
  it('returns the 0-based row of the first in-range suspect line', () => {
    expect(resolveSuspectRow([3, 1], 4)).toBe(2);
  });

  it('skips out-of-range or non-integer entries and falls back to the next valid one', () => {
    expect(resolveSuspectRow([99, 0, -2, 1.5, 2], 4)).toBe(1);
  });

  it('returns null for missing, empty, or fully out-of-range suspect lines', () => {
    expect(resolveSuspectRow(undefined, 4)).toBeNull();
    expect(resolveSuspectRow(null, 4)).toBeNull();
    expect(resolveSuspectRow([], 4)).toBeNull();
    expect(resolveSuspectRow([50], 4)).toBeNull();
  });
});

describe('Planchette', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    stubMatchMedia(false);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('glides and settles on suspectLines[0] within 3 seconds, then highlights that line', () => {
    render(<Planchette errorText={TRACE} suspectLines={[3, 2]} />);
    const board = screen.getByTestId('planchette-board');

    expect(board.getAttribute('data-target-line')).toBe('3');
    expect(board.getAttribute('data-settled')).toBe('false');
    expect(board.querySelector('[data-highlighted]')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(2999);
    });

    expect(board.getAttribute('data-settled')).toBe('true');
    const highlighted = board.querySelectorAll('[data-highlighted="true"]');
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0].getAttribute('data-line')).toBe('3');
    expect(screen.getByRole('status').textContent).toContain('line 3');
  });

  it('moves the planchette with transform only, ending at the target row', () => {
    render(<Planchette errorText={TRACE} suspectLines={[3]} />);
    const planchette = screen.getByTestId('planchette');
    expect(planchette.style.transform).toBe('translate3d(0, 3rem, 0)');
    expect(planchette.style.top).toBe('');
    expect(planchette.style.left).toBe('');
  });

  it('keeps every row at a fixed height so settling shifts nothing', () => {
    render(<Planchette errorText={TRACE} suspectLines={[2]} />);
    const heights = () =>
      Array.from(document.querySelectorAll('[data-line]')).map((el) => (el as HTMLElement).style.height);
    const before = heights();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(heights()).toEqual(before);
    expect(new Set(before)).toEqual(new Set(['1.5rem']));
  });

  it('settles immediately and skips the glide animation when reduced motion is preferred', () => {
    stubMatchMedia(true);
    render(<Planchette errorText={TRACE} suspectLines={[2]} />);
    expect(screen.getByTestId('planchette-board').getAttribute('data-settled')).toBe('true');
    expect(screen.getByTestId('planchette').className).not.toContain('planchette-glide');
    expect(document.querySelector('[data-highlighted="true"]')?.getAttribute('data-line')).toBe('2');
  });

  it('renders the error without a planchette when suspect lines are missing or out of range', () => {
    const { rerender } = render(<Planchette errorText={TRACE} suspectLines={[]} />);
    expect(screen.queryByTestId('planchette')).toBeNull();
    expect(screen.getByText('Error: boom')).toBeTruthy();

    rerender(<Planchette errorText={TRACE} suspectLines={[400]} />);
    expect(screen.queryByTestId('planchette')).toBeNull();
    expect(document.querySelector('[data-highlighted]')).toBeNull();

    rerender(<Planchette errorText={TRACE} suspectLines={undefined} />);
    expect(screen.queryByTestId('planchette')).toBeNull();
  });

  describe('ouija board (task 5.7)', () => {
    it('frames the error lines with the alphabet arc, numbers, YES/NO, sun/moon and GOOD BYE', () => {
      render(<Planchette errorText={TRACE} suspectLines={[2]} />);
      const frame = screen.getByTestId('ouija-board');

      expect(frame.querySelectorAll('[data-board-letter]')).toHaveLength(26);
      expect(frame.querySelectorAll('[data-board-number]')).toHaveLength(10);
      expect(frame.querySelector('[data-board="yes"]')?.textContent).toBe('YES');
      expect(frame.querySelector('[data-board="no"]')?.textContent).toBe('NO');
      expect(frame.querySelector('[data-board="sun"]')).not.toBeNull();
      expect(frame.querySelector('[data-board="moon"]')).not.toBeNull();
      expect(frame.querySelector('[data-board="goodbye"]')?.textContent).toBe('GOOD BYE');
    });

    it('puts the pasted error in the centre: arc above, numbers and GOOD BYE below', () => {
      render(<Planchette errorText={TRACE} suspectLines={[2]} />);
      const header = document.querySelector('[data-ouija="header"]') as Element;
      const lines = screen.getByTestId('planchette-board');
      const footer = document.querySelector('[data-ouija="footer"]') as Element;

      expect(screen.getByTestId('ouija-board')).toContainElement(lines);
      expect(header.compareDocumentPosition(lines) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(lines.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(lines.querySelectorAll('[data-line]')).toHaveLength(4);
    });

    it('keeps the error lines in their own horizontal scroll box inside the board', () => {
      render(<Planchette errorText={TRACE} suspectLines={[2]} />);
      expect(screen.getByTestId('planchette-board').className).toContain('overflow-x-auto');
      expect(screen.getByTestId('ouija-board').className).toContain('w-full');
    });

    it('still settles on the first valid consensus line within 3 seconds, skipping invalid ones', () => {
      render(<Planchette errorText={TRACE} suspectLines={[99, 0, 3, 2]} />);
      const board = screen.getByTestId('planchette-board');
      expect(board.getAttribute('data-target-line')).toBe('3');
      expect(board.getAttribute('data-settled')).toBe('false');

      act(() => {
        vi.advanceTimersByTime(2999);
      });

      expect(board.getAttribute('data-settled')).toBe('true');
      expect(screen.getByTestId('planchette').style.transform).toBe('translate3d(0, 3rem, 0)');
    });

    it('still shows the caption and the settled-line highlight once settled, and not before', () => {
      render(<Planchette errorText={TRACE} suspectLines={[2]} />);
      expect(screen.getByRole('status').textContent).toBe('');
      expect(document.querySelector('[data-highlighted]')).toBeNull();

      act(() => {
        vi.advanceTimersByTime(3000);
      });

      expect(screen.getByRole('status').textContent).toBe('The planchette settles on line 2.');
      const hit = document.querySelectorAll('[data-highlighted="true"]');
      expect(hit).toHaveLength(1);
      expect(hit[0].getAttribute('data-line')).toBe('2');
    });

    it('jumps straight to the line under prefers-reduced-motion: no glide, no timers, caption at once', () => {
      stubMatchMedia(true);
      render(<Planchette errorText={TRACE} suspectLines={[3]} />);

      const planchette = screen.getByTestId('planchette');
      expect(planchette.className).not.toContain('planchette-glide');
      expect(planchette.style.transform).toBe('translate3d(0, 3rem, 0)');
      expect(screen.getByTestId('planchette-board').getAttribute('data-settled')).toBe('true');
      expect(screen.getByRole('status').textContent).toBe('The planchette settles on line 3.');
      expect(document.querySelector('[data-highlighted="true"]')?.getAttribute('data-line')).toBe('3');
      expect(vi.getTimerCount()).toBe(0);
      // The board art is static: it adds no animation of its own.
      expect(screen.getByTestId('ouija-board').querySelectorAll('animate, animateTransform, .planchette-glide')).toHaveLength(0);
    });

    it('still draws the board when no suspect line is usable, with no planchette', () => {
      render(<Planchette errorText={TRACE} suspectLines={[]} />);
      expect(screen.getByTestId('ouija-board')).toBeTruthy();
      expect(screen.queryByTestId('planchette')).toBeNull();
    });
  });

  it('settles on a line named in the consensus for every sample trace', () => {
    for (const sample of samples) {
      const lineCount = sample.error.split(/\r\n|\r|\n/).length;
      const named = [1, Math.ceil(lineCount / 2), lineCount];
      for (const line of named) {
        const { unmount } = render(<Planchette errorText={sample.error} suspectLines={[line]} />);
        act(() => {
          vi.advanceTimersByTime(2500);
        });
        const hit = document.querySelector('[data-highlighted="true"]');
        expect(hit?.getAttribute('data-line')).toBe(String(line));
        unmount();
      }
    }
  });
});
