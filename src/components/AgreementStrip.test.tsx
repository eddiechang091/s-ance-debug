import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import AgreementStrip from './AgreementStrip';
import type { PersonaResult } from './GhostPanel';

const ghost = (name: string, suspectLines: number[]): PersonaResult => ({
  name,
  response: { diagnosis: `${name} diagnosis`, suspectLines, fix: 'fix' },
});
const silent = (name: string): PersonaResult => ({ name, response: null });

const summary = (): string => screen.getByTestId('agreement-summary').textContent ?? '';
const row = (line: number): HTMLElement =>
  screen.getByTestId('agreement-strip').querySelector(`li[data-line="${line}"]`) as HTMLElement;
const markers = (line: number): string[] =>
  Array.from(row(line).querySelectorAll('[data-marker]')).map(
    (m) => `${m.getAttribute('data-marker')}:${m.getAttribute('data-named')}`,
  );
const lineNumbers = (): number[] =>
  Array.from(screen.getByTestId('agreement-strip').querySelectorAll('li[data-line]')).map((li) =>
    Number(li.getAttribute('data-line')),
  );

describe('AgreementStrip', () => {
  it('gives a line named by all three ghosts the gold treatment and an "agree" summary', () => {
    render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', [4]), ghost('Compiler', [4]), ghost('Rubber Duck', [4])]}
      />,
    );

    expect(summary()).toBe('All three ghosts agree on line 4');
    expect(lineNumbers()).toEqual([4]);
    expect(row(4).getAttribute('data-unanimous')).toBe('true');
    expect(row(4).className).toContain('border-candle-400');
    expect(row(4).className).toContain('bg-candle-400');
    expect(markers(4)).toEqual(['sysadmin:true', 'compiler:true', 'duck:true']);
  });

  it('lists every unanimous line when there is more than one', () => {
    render(
      <AgreementStrip
        personas={[
          ghost('Old Sysadmin', [2, 9, 5]),
          ghost('Compiler', [9, 2]),
          ghost('Rubber Duck', [2, 9]),
        ]}
      />,
    );

    expect(summary()).toBe('All three ghosts agree on lines 2 and 9');
    expect(row(2).getAttribute('data-unanimous')).toBe('true');
    expect(row(9).getAttribute('data-unanimous')).toBe('true');
    expect(row(5).getAttribute('data-unanimous')).toBe('false');
  });

  it('lists three unanimous lines with commas and "and"', () => {
    const all = [1, 2, 3];
    render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', all), ghost('Compiler', all), ghost('Rubber Duck', all)]}
      />,
    );
    expect(summary()).toBe('All three ghosts agree on lines 1, 2 and 3');
  });

  it('shows a split vote as filled and hollow markers with an "N of 3" summary', () => {
    render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', [3]), ghost('Compiler', [3, 7]), ghost('Rubber Duck', [7, 12])]}
      />,
    );

    expect(lineNumbers()).toEqual([3, 7, 12]);
    expect(markers(3)).toEqual(['sysadmin:true', 'compiler:true', 'duck:false']);
    expect(markers(7)).toEqual(['sysadmin:false', 'compiler:true', 'duck:true']);
    expect(markers(12)).toEqual(['sysadmin:false', 'compiler:false', 'duck:true']);
    // Lines 3 and 7 tie on two votes; the smallest line number wins.
    expect(summary()).toBe('2 of 3 ghosts point at line 3');
    for (const line of [3, 7, 12]) expect(row(line).getAttribute('data-unanimous')).toBe('false');
    expect(row(3).className).not.toContain('bg-candle-400');
  });

  it('picks the line with the most votes, not the first line', () => {
    render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', [2, 8]), ghost('Compiler', [8]), silent('Rubber Duck')]}
      />,
    );
    expect(summary()).toBe('2 of 3 ghosts point at line 8');
  });

  it('breaks an all-different vote by the smallest line', () => {
    render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', [9]), ghost('Compiler', [4]), ghost('Rubber Duck', [6])]}
      />,
    );
    expect(lineNumbers()).toEqual([4, 6, 9]);
    expect(summary()).toBe('1 of 3 ghosts point at line 4');
  });

  it('keeps three markers for a silent ghost, and leaves its markers empty', () => {
    render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', [5]), silent('Compiler'), ghost('Rubber Duck', [5])]}
      />,
    );

    expect(row(5).querySelectorAll('[data-marker]')).toHaveLength(3);
    expect(markers(5)).toEqual(['sysadmin:true', 'compiler:false', 'duck:true']);
    expect(summary()).toBe('2 of 3 ghosts point at line 5');
    expect(row(5).getAttribute('data-unanimous')).toBe('false');
  });

  it('treats a ghost the API never returned like a silent one', () => {
    render(<AgreementStrip personas={[ghost('Old Sysadmin', [5]), ghost('Compiler', [5])]} />);
    expect(markers(5)).toEqual(['sysadmin:true', 'compiler:true', 'duck:false']);
  });

  it('names the ghosts in the same order as the terminal rows, in words for assistive tech', () => {
    render(
      <AgreementStrip personas={[ghost('Old Sysadmin', [5]), silent('Compiler'), ghost('Rubber Duck', [])]} />,
    );
    const labels = within(row(5))
      .getAllByRole('img')
      .map((m) => m.getAttribute('aria-label'));
    expect(labels).toEqual([
      'The Old Sysadmin named line 5',
      'The Compiler did not name line 5',
      'The Rubber Duck did not name line 5',
    ]);
  });

  it('deduplicates repeated line numbers within one ghost, and across ghosts', () => {
    render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', [3, 3, 3]), ghost('Compiler', [3, 3]), silent('Rubber Duck')]}
      />,
    );

    expect(lineNumbers()).toEqual([3]);
    // One ghost listing line 3 three times is still one vote.
    expect(summary()).toBe('2 of 3 ghosts point at line 3');
    expect(row(3).textContent).toContain('2 of 3');
  });

  it('sorts the union of lines ascending', () => {
    render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', [10, 2]), ghost('Compiler', [7]), ghost('Rubber Duck', [2])]}
      />,
    );
    expect(lineNumbers()).toEqual([2, 7, 10]);
  });

  it('ignores values that are not positive whole line numbers', () => {
    render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', [0, -1, 2.5, 4]), ghost('Compiler', []), silent('Rubber Duck')]}
      />,
    );
    expect(lineNumbers()).toEqual([4]);
  });

  it('renders nothing when no ghost named a line', () => {
    const { container } = render(
      <AgreementStrip
        personas={[ghost('Old Sysadmin', []), silent('Compiler'), ghost('Rubber Duck', [])]}
      />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing for an empty persona list', () => {
    const { container } = render(<AgreementStrip personas={[]} />);
    expect(container.innerHTML).toBe('');
  });
});
