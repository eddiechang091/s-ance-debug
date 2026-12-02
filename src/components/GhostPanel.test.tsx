import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import GhostPanel, { SUMMON_STEP_MS, type PersonaResult } from './GhostPanel';

const speaking = (name: string, diagnosis: string): PersonaResult => ({
  name,
  response: { diagnosis, suspectLines: [3, 4], fix: 'fix it' },
});

const bare = (name: string, diagnosis: string): PersonaResult => ({
  name,
  response: { diagnosis, suspectLines: [], fix: '' },
});

const THREE: PersonaResult[] = [
  speaking('Old Sysadmin', 'Port is taken.'),
  speaking('Compiler', 'Undefined access.'),
  speaking('Rubber Duck', 'Did you restart it?'),
];

const rowTitles = (): (string | null)[] =>
  Array.from(document.querySelectorAll('article[data-ghost]')).map((a) => a.getAttribute('aria-label'));
const activeCursors = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-cursor="active"]'));

describe('GhostPanel debate terminal', () => {
  it('renders the debate as a monospace terminal with a $ seance --debug title', () => {
    render(<GhostPanel personas={THREE} />);

    const terminal = document.querySelector('[data-terminal]') as HTMLElement;
    expect(terminal.className).toContain('font-mono');
    expect(terminal.className).toContain('bg-crypt-950');
    expect(terminal.getAttribute('data-terminal-state')).toBe('debate');
    expect(screen.getByLabelText('The ghosts')).toContainElement(terminal);
    expect(screen.getByText('$ seance --debug')).toBeTruthy();
  });

  it('renders one row per ghost: figure, prompt prefix and the unchanged diagnosis', () => {
    render(<GhostPanel personas={THREE} />);

    const expected: [string, string, string, string][] = [
      ['The Old Sysadmin', 'sysadmin>', 'Port is taken.', 'sysadmin'],
      ['The Compiler', 'compiler>', 'Undefined access.', 'compiler'],
      ['The Rubber Duck', 'duck>', 'Did you restart it?', 'duck'],
    ];
    for (const [title, prompt, diagnosis, figure] of expected) {
      const row = screen.getByLabelText(title);
      expect(row.getAttribute('data-state')).toBe('speaking');
      expect(row.textContent).toContain(prompt);
      expect(screen.getByText(diagnosis)).toBeTruthy();
      // The prompt and the diagnosis share one line of the row.
      expect(screen.getByText(diagnosis).textContent).toBe(`${prompt}${diagnosis}`);
      expect(row.querySelector(`svg[data-figure="${figure}"]`)).not.toBeNull();
    }
    expect(screen.queryByText(/silent/i)).toBeNull();
  });

  it('puts the pixel figure before the prompt in each row', () => {
    render(<GhostPanel personas={THREE} />);
    const row = screen.getByLabelText('The Compiler');
    const svg = row.querySelector('svg') as SVGElement;
    const text = screen.getByText('Undefined access.');
    expect(svg.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('still shows each ghost\u2019s suspect lines and fix beneath the diagnosis', () => {
    render(<GhostPanel personas={[speaking('Compiler', 'Undefined access.')]} />);
    const row = screen.getByLabelText('The Compiler');
    expect(row.textContent).toContain('Suspects lines:');
    expect(row.textContent).toContain('3, 4');
    expect(row.querySelector('pre')?.textContent).toContain('fix it');
  });

  it('shows a silent ghost as a dimmed row with the existing copy, and the others carry on', () => {
    render(
      <GhostPanel
        personas={[
          speaking('Old Sysadmin', 'Port is taken.'),
          { name: 'Compiler', response: null },
          speaking('Rubber Duck', 'Did you restart it?'),
        ]}
      />,
    );

    expect(screen.getByText('Port is taken.')).toBeTruthy();
    expect(screen.getByText('Did you restart it?')).toBeTruthy();
    const silentCopy = screen.getAllByText(/This spirit is silent/);
    expect(silentCopy).toHaveLength(1);
    expect(silentCopy[0].textContent).toBe('compiler>\u2726 This spirit is silent. The others carry on.');

    const row = screen.getByLabelText('The Compiler');
    expect(row.getAttribute('data-state')).toBe('silent');
    expect(row.className).toContain('opacity-60');
    expect(row.querySelector('svg[data-figure="compiler"]')).not.toBeNull();
  });

  it('treats a ghost missing from a finished séance as silent', () => {
    render(<GhostPanel personas={[speaking('Old Sysadmin', 'Port is taken.')]} />);
    expect(rowTitles()).toEqual(['The Old Sysadmin', 'The Compiler', 'The Rubber Duck']);
    expect(screen.getByLabelText('The Rubber Duck').getAttribute('data-state')).toBe('silent');
    expect(screen.getAllByText(/This spirit is silent/)).toHaveLength(2);
  });

  it('streams rows in as ghosts arrive, always in ghost order, with no placeholder cards', () => {
    const { rerender } = render(<GhostPanel personas={[]} isConjuring={false} />);
    rerender(<GhostPanel personas={THREE.slice(0, 1)} isConjuring />);
    expect(rowTitles()).toEqual(['The Old Sysadmin']);
    expect(screen.queryByText(/Conjuring/)).toBeNull();
    expect(screen.queryByText(/silent/i)).toBeNull();

    rerender(<GhostPanel personas={THREE.slice(0, 2)} isConjuring />);
    expect(rowTitles()).toEqual(['The Old Sysadmin', 'The Compiler']);

    rerender(<GhostPanel personas={THREE} isConjuring />);
    expect(rowTitles()).toEqual(['The Old Sysadmin', 'The Compiler', 'The Rubber Duck']);
    expect(screen.getByText('$ seance --debug')).toBeTruthy();
  });

  it('keeps ghost order even if personas arrive in another order', () => {
    render(<GhostPanel personas={[THREE[2], THREE[0], THREE[1]]} />);
    expect(rowTitles()).toEqual(['The Old Sysadmin', 'The Compiler', 'The Rubber Duck']);
  });
});

describe('GhostPanel blinking cursor', () => {
  it('has exactly one active cursor, at the end of the latest row', () => {
    render(<GhostPanel personas={THREE} />);

    const cursors = activeCursors();
    expect(cursors).toHaveLength(1);
    expect(screen.getByLabelText('The Rubber Duck')).toContainElement(cursors[0]);
    expect(cursors[0].className).toContain('terminal-cursor');
    expect(cursors[0].getAttribute('aria-hidden')).toBe('true');
  });

  it('follows the newest row as ghosts arrive, without removing it from earlier rows\u2019 layout', () => {
    const { rerender } = render(<GhostPanel personas={THREE.slice(0, 1)} isConjuring />);
    expect(screen.getByLabelText('The Old Sysadmin')).toContainElement(activeCursors()[0]);

    rerender(<GhostPanel personas={THREE.slice(0, 2)} isConjuring />);
    expect(activeCursors()).toHaveLength(1);
    expect(screen.getByLabelText('The Compiler')).toContainElement(activeCursors()[0]);

    // The earlier row keeps an invisible cursor of the same size, so it never reflows.
    const idle = screen.getByLabelText('The Old Sysadmin').querySelector('[data-cursor="idle"]');
    expect(idle).not.toBeNull();
    expect(idle?.className).toContain('invisible');
  });

  it('sits at the end of the last line of the row (after the fix when there is one)', () => {
    render(<GhostPanel personas={[speaking('Compiler', 'Undefined access.')]} isConjuring />);
    expect(screen.getByLabelText('The Compiler').querySelector('pre')).toContainElement(activeCursors()[0]);
  });

  it('sits at the end of the diagnosis when the ghost gave no suspects or fix', () => {
    render(<GhostPanel personas={[bare('Compiler', 'Undefined access.')]} isConjuring />);
    expect(screen.getByText('Undefined access.')).toContainElement(activeCursors()[0]);
  });

  it('can sit on a silent latest row', () => {
    render(
      <GhostPanel personas={[speaking('Old Sysadmin', 'Port is taken.'), { name: 'Compiler', response: null }]} isConjuring />,
    );
    expect(screen.getByLabelText('The Compiler')).toContainElement(activeCursors()[0]);
  });
});

describe('GhostPanel summoning log', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const tick = (ms: number): void => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };
  const summonLines = (): string[] =>
    Array.from(document.querySelectorAll('[data-summon-line]')).map((p) => p.textContent ?? '');

  it('shows a $ seance --summon terminal instead of Conjuring cards while waiting', () => {
    render(<GhostPanel personas={[]} isConjuring />);

    expect(screen.getByText('$ seance --summon')).toBeTruthy();
    expect(document.querySelector('[data-terminal]')?.getAttribute('data-terminal-state')).toBe('summoning');
    expect(document.querySelector('[data-terminal]')?.className).toContain('font-mono');
    expect(screen.queryByText(/Conjuring/)).toBeNull();
    expect(document.querySelectorAll('article[data-ghost]')).toHaveLength(0);
    expect(summonLines()).toEqual([]);
  });

  it('summons the ghosts one line at a time on a short timer', () => {
    render(<GhostPanel personas={[]} isConjuring />);
    expect(SUMMON_STEP_MS).toBeGreaterThanOrEqual(400);
    expect(SUMMON_STEP_MS).toBeLessThanOrEqual(600);

    tick(SUMMON_STEP_MS - 1);
    expect(summonLines()).toEqual([]);

    tick(1);
    expect(summonLines()).toEqual(['summoning the old sysadmin... ok']);

    tick(SUMMON_STEP_MS);
    expect(summonLines()).toEqual([
      'summoning the old sysadmin... ok',
      'summoning the compiler... ok',
    ]);

    tick(SUMMON_STEP_MS);
    expect(summonLines()).toEqual([
      'summoning the old sysadmin... ok',
      'summoning the compiler... ok',
      'summoning the rubber duck... ok',
    ]);

    // Nothing is left on a timer once all three are summoned.
    expect(vi.getTimerCount()).toBe(0);
    tick(5000);
    expect(summonLines()).toHaveLength(3);
  });

  it('keeps a single active cursor on the newest summoning line', () => {
    render(<GhostPanel personas={[]} isConjuring />);
    expect(activeCursors()).toHaveLength(1);
    tick(SUMMON_STEP_MS);
    tick(SUMMON_STEP_MS);
    expect(activeCursors()).toHaveLength(1);
    expect(document.querySelector('[data-summon-line="compiler"]')).toContainElement(activeCursors()[0]);
  });

  it('shows all three lines at once under prefers-reduced-motion, with no timers', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    render(<GhostPanel personas={[]} isConjuring />);

    expect(summonLines()).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears its timer when the log goes away (first ghost speaks, or unmount)', () => {
    const { rerender, unmount } = render(<GhostPanel personas={[]} isConjuring />);
    tick(SUMMON_STEP_MS);
    expect(vi.getTimerCount()).toBe(1);

    rerender(<GhostPanel personas={THREE.slice(0, 1)} isConjuring />);
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.queryByText('$ seance --summon')).toBeNull();

    rerender(<GhostPanel personas={[]} isConjuring />);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
