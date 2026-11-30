import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import GhostPanel, { type PersonaResult } from './GhostPanel';

const speaking = (name: string, diagnosis: string): PersonaResult => ({
  name,
  response: { diagnosis, suspectLines: [3, 4], fix: 'fix it' },
});

describe('GhostPanel', () => {
  it('renders all three ghosts speaking on a normal run', () => {
    render(
      <GhostPanel
        personas={[
          speaking('Old Sysadmin', 'Port is taken.'),
          speaking('Compiler', 'Undefined access.'),
          speaking('Rubber Duck', 'Did you restart it?'),
        ]}
      />,
    );
    expect(screen.getByText('Port is taken.')).toBeTruthy();
    expect(screen.getByText('Undefined access.')).toBeTruthy();
    expect(screen.getByText('Did you restart it?')).toBeTruthy();
    expect(screen.queryByText(/silent/i)).toBeNull();
  });

  it('labels a failed ghost silent while the other two still render', () => {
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
    expect(screen.getAllByText(/This spirit is silent/)).toHaveLength(1);
    expect(screen.getByLabelText('The Compiler').getAttribute('data-state')).toBe('silent');
  });

  it('shows conjuring for ghosts that have not arrived yet', () => {
    render(<GhostPanel personas={[speaking('Compiler', 'Undefined access.')]} isConjuring />);
    expect(screen.getAllByText(/Conjuring/)).toHaveLength(2);
    expect(screen.getByLabelText('The Compiler').getAttribute('data-state')).toBe('speaking');
  });
});
