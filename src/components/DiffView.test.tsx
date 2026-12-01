import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DiffView, { type Consensus } from './DiffView';

const DIFF = '--- a/server.js\n+++ b/server.js\n@@ -1,2 +1,2 @@\n-listen(3000)\n+listen(3001)\n context';

const consensus: Consensus = {
  summary: 'Port clash.',
  rootCause: 'Port 3000 is taken.',
  diff: DIFF,
  suspectLines: [1],
};

function stubClipboard(writeText: (t: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

describe('DiffView copy / download (REQ-5)', () => {
  it('copies the exact diff text and confirms', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    render(<DiffView consensus={consensus} />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy diff' }));

    await waitFor(() =>
      expect(screen.getByTestId('copy-status').textContent).toBe('Diff copied — go banish it.'),
    );
    expect(writeText).toHaveBeenCalledWith(DIFF);
  });

  it('shows a failure message when the clipboard is unavailable', async () => {
    Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true });
    render(<DiffView consensus={consensus} />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy diff' }));

    await waitFor(() => expect(screen.getByTestId('copy-status').textContent).toMatch(/clipboard is sealed/));
    expect(screen.getByTestId('copy-status').textContent).not.toMatch(/Diff copied/);
  });

  it('downloads a .patch file containing the diff and revokes the URL', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let blob: Blob | undefined;
    const create = vi.fn((b: Blob) => {
      blob = b;
      return 'blob:fake';
    });
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    let downloadName = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadName = this.download;
    });
    render(<DiffView consensus={consensus} />);

    fireEvent.click(screen.getByRole('button', { name: 'Download .patch' }));

    expect(downloadName.endsWith('.patch')).toBe(true);
    expect(blob).toBeDefined();
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob as Blob);
    });
    expect(text.startsWith(DIFF)).toBe(true);
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:fake');
  });

  it('offers no copy/download buttons when there is no valid diff', () => {
    render(<DiffView consensus={{ ...consensus, diff: '' }} />);
    expect(screen.queryByRole('button', { name: 'Copy diff' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download .patch' })).toBeNull();
  });
});
