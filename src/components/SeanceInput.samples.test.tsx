import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SeanceInput from './SeanceInput';
import { samples } from '../lib/samples';

const PLACEHOLDER = /Paste your error trace/;
const BEGIN = /Begin the Séance/;

function makeOnSubmit() {
  return vi.fn<(errorText: string) => Promise<void>>().mockResolvedValue(undefined);
}

function getTextarea(): HTMLTextAreaElement {
  return screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement;
}

function getSampleButton(name: string): HTMLButtonElement {
  return screen.getByRole('button', { name }) as HTMLButtonElement;
}

describe('SeanceInput sample picker', () => {
  it('renders the label and exactly one button per sample, labelled by sample name', () => {
    render(<SeanceInput onSubmit={makeOnSubmit()} />);
    expect(screen.getByText('Try a sample:')).toBeInTheDocument();

    const sampleButtons = document.querySelectorAll<HTMLButtonElement>('button[data-sample-id]');
    expect(sampleButtons).toHaveLength(samples.length);

    for (const sample of samples) {
      const button = getSampleButton(sample.name);
      expect(button).toHaveAttribute('type', 'button');
      expect(button).toHaveAttribute('data-sample-id', sample.id);
    }
  });

  it.each(samples.map((s) => [s.name, s] as const))(
    'fills the textarea with the "%s" error, updates the counter and enables Begin',
    async (_name, sample) => {
      const user = userEvent.setup();
      render(<SeanceInput onSubmit={makeOnSubmit()} />);
      expect(screen.getByRole('button', { name: BEGIN })).toBeDisabled();

      await user.click(getSampleButton(sample.name));

      expect(getTextarea().value).toBe(sample.error);
      expect(screen.getByText(`${sample.error.length} / 8000`)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: BEGIN })).toBeEnabled();
    },
  );

  it('clears the empty-input error when a sample is clicked', async () => {
    const user = userEvent.setup();
    render(<SeanceInput onSubmit={makeOnSubmit()} />);

    fireEvent.keyDown(getTextarea(), { key: 'Enter', ctrlKey: true });
    expect(screen.getByText(/The spirits need an error to read\./)).toBeInTheDocument();

    await user.click(getSampleButton(samples[0].name));

    expect(screen.queryByText(/The spirits need an error to read\./)).not.toBeInTheDocument();
  });

  it('replaces the previous sample text instead of appending', async () => {
    expect(samples.length).toBeGreaterThanOrEqual(2);
    const user = userEvent.setup();
    render(<SeanceInput onSubmit={makeOnSubmit()} />);

    await user.click(getSampleButton(samples[0].name));
    await user.click(getSampleButton(samples[1].name));

    expect(getTextarea().value).toBe(samples[1].error);
  });

  it('disables the sample buttons while loading and does not change the textarea', async () => {
    const user = userEvent.setup();
    render(<SeanceInput onSubmit={makeOnSubmit()} isLoading={true} />);

    for (const sample of samples) {
      const button = getSampleButton(sample.name);
      expect(button).toBeDisabled();
      await user.click(button);
    }

    expect(getTextarea().value).toBe('');
  });

  it.each(samples.map((s) => [s.name, s] as const))(
    'clicking the "%s" sample fills the textarea and submits the trimmed text once, like Begin',
    async (_name, sample) => {
      const user = userEvent.setup();
      const onSubmit = makeOnSubmit();
      render(<SeanceInput onSubmit={onSubmit} />);

      await user.click(getSampleButton(sample.name));

      expect(getTextarea().value).toBe(sample.error);
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit).toHaveBeenCalledWith(sample.error.trim());
    },
  );

  it('does not submit a second time after the click settles, and Begin is not needed', async () => {
    const user = userEvent.setup();
    const onSubmit = makeOnSubmit();
    render(<SeanceInput onSubmit={onSubmit} />);

    await user.click(getSampleButton(samples[0].name));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('does not call onSubmit when sample buttons are clicked while loading', async () => {
    const user = userEvent.setup();
    const onSubmit = makeOnSubmit();
    render(<SeanceInput onSubmit={onSubmit} isLoading={true} />);

    for (const sample of samples) {
      await user.click(getSampleButton(sample.name));
    }

    expect(onSubmit).not.toHaveBeenCalled();
  });
});
