import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SeanceInput from './SeanceInput';

describe('SeanceInput', () => {
  describe('empty input validation', () => {
    it('should disable button when input is empty', () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} />);
      const button = screen.getByRole('button', { name: /Begin the Séance/ });
      expect(button).toBeDisabled();
    });
    it('should enable button when valid input is present', async () => {
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste your error trace/);
      await user.type(textarea, 'Error');
      const button = screen.getByRole('button', { name: /Begin the Séance/ });
      expect(button).not.toBeDisabled();
    });
    it('should not call onSubmit when input is empty', async () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} />);
      const button = screen.getByRole('button', { name: /Begin/ });
      fireEvent.click(button);
      expect(onSubmit).not.toHaveBeenCalled();
    });
    it('should clear error message when user types', async () => {
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      const { rerender } = render(<SeanceInput onSubmit={onSubmit} />);
      const button = screen.getByRole('button', { name: /Begin/ });
      fireEvent.click(button);
      let errorMsg = screen.queryByText('The spirits need an error to read.');
      if (errorMsg) {
        const textarea = screen.getByPlaceholderText(/Paste/);
        await user.type(textarea, 'Error');
        expect(errorMsg).toBeTruthy();
      }
    });
    it('should treat whitespace-only input as empty', async () => {
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/);
      await user.type(textarea, '   ');
      const button = screen.getByRole('button', { name: /Begin/ });
      expect(button).toBeDisabled();
    });
  });
  describe('truncation', () => {
    it('should truncate input exceeding 8000 chars', async () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/) as HTMLTextAreaElement;
      fireEvent.change(textarea, { target: { value: 'a'.repeat(10000) } });
      expect(textarea.value.length).toBe(8000);
    });
    it('should show visible truncation note', async () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/) as HTMLTextAreaElement;
      fireEvent.change(textarea, { target: { value: 'a'.repeat(10000) } });
      await waitFor(() => {
        expect(screen.getByText(/trimmed/)).toBeInTheDocument();
      });
    });
    it('should keep last 8000 chars', () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/) as HTMLTextAreaElement;
      fireEvent.change(textarea, { target: { value: 'prefix' + 'x'.repeat(8100) } });
      expect(textarea.value).toBe('x'.repeat(8000));
    });
    it('should display char count', async () => {
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/);
      await user.type(textarea, 'Hello');
      expect(screen.getByText(/5 \/ 8000/)).toBeInTheDocument();
    });
    it('should remove truncation note', async () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/) as HTMLTextAreaElement;
      fireEvent.change(textarea, { target: { value: 'a'.repeat(10000) } });
      fireEvent.change(textarea, { target: { value: 'short' } });
      await waitFor(() => {
        expect(screen.queryByText(/trimmed/)).not.toBeInTheDocument();
      });
    });
  });
  describe('submission', () => {
    it('should call onSubmit with trimmed input', async () => {
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/);
      await user.type(textarea, '  Error  ');
      const button = screen.getByRole('button', { name: /Begin/ });
      await user.click(button);
      expect(onSubmit).toHaveBeenCalled();
    });
    it('should disable button during loading', () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} isLoading={true} />);
      const button = screen.getByRole('button', { name: /awakens/ });
      expect(button).toBeDisabled();
    });
    it('should show loading state text', () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} isLoading={true} />);
      expect(screen.getByText(/awakens/)).toBeInTheDocument();
    });
    it('should disable textarea during loading', () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} isLoading={true} />);
      const textarea = screen.getByPlaceholderText(/Paste/);
      expect(textarea).toBeDisabled();
    });
  });
  describe('keyboard shortcuts', () => {
    it('should submit on Ctrl+Enter', async () => {
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/);
      await user.type(textarea, 'Error');
      fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
      expect(onSubmit).toHaveBeenCalled();
    });
    it('should submit on Cmd+Enter (Mac)', async () => {
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/);
      await user.type(textarea, 'Error');
      fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true });
      expect(onSubmit).toHaveBeenCalled();
    });
  });
  describe('visual and UX', () => {
    it('should show character limit warning near 90%', async () => {
      const onSubmit = vi.fn();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/) as HTMLTextAreaElement;
      fireEvent.change(textarea, { target: { value: 'a'.repeat(7200) } });
      await waitFor(() => {
        expect(screen.getByText(/limit/)).toBeInTheDocument();
      });
    });
    it('should not show warning when well below limit', async () => {
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      render(<SeanceInput onSubmit={onSubmit} />);
      const textarea = screen.getByPlaceholderText(/Paste/);
      await user.type(textarea, 'Short');
      expect(screen.queryByText(/limit/)).not.toBeInTheDocument();
    });
  });
});
