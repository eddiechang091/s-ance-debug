import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { postSeance, type SeanceResponse, type SeanceError } from './api';

// Mock fetch globally
global.fetch = vi.fn();

describe('postSeance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('successfully posts and returns a valid response', async () => {
    const mockResponse: SeanceResponse = {
      personas: [
        {
          name: 'Old Sysadmin',
          response: {
            diagnosis: 'Port already in use',
            suspectLines: [1],
            fix: 'Kill the process or use a different port',
          },
        },
      ],
      consensus: {
        summary: 'Port conflict detected',
        rootCause: 'Another process holds port 3000',
        diff: '--- a/server.js\n+++ b/server.js\n@@ -1 @@',
        suspectLines: [1],
      },
    };

    (global.fetch as any).mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => mockResponse,
    });

    const result = await postSeance('Error: EADDRINUSE');
    expect(result).toEqual(mockResponse);
  });

  it('handles HTTP 429 rate limit error distinctly', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      status: 429,
      ok: false,
      json: async () => ({ error: 'The spirits are tired — wait a minute.' }),
    });

    try {
      await postSeance('Some error');
      expect.fail('Should have thrown');
    } catch (error) {
      const err = error as SeanceError;
      expect(err.type).toBe('rate-limit');
      expect(err.message).toBe('The spirits are tired — wait a minute.');
    }
  });

  it('handles validation errors (non-200 status)', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      status: 400,
      ok: false,
      json: async () => ({ error: 'The spirits need an error to read.' }),
    });

    try {
      await postSeance('');
      expect.fail('Should have thrown');
    } catch (error) {
      const err = error as SeanceError;
      expect(err.type).toBe('validation');
      expect(err.message).toContain('The spirits need an error to read');
    }
  });

  it('handles network errors', async () => {
    (global.fetch as any).mockRejectedValueOnce(
      new TypeError('Failed to fetch')
    );

    try {
      await postSeance('Some error');
      expect.fail('Should have thrown');
    } catch (error) {
      const err = error as SeanceError;
      expect(err.type).toBe('network');
      expect(err.message).toContain('Network request failed');
    }
  });

  it('handles timeouts', async () => {
    const abortError = new DOMException('Aborted', 'AbortError');
    (global.fetch as any).mockRejectedValueOnce(abortError);

    try {
      await postSeance('Some error');
      expect.fail('Should have thrown');
    } catch (error) {
      const err = error as SeanceError;
      expect(err.type).toBe('network');
      expect(err.message).toContain('timed out');
    }
  });

  it('handles invalid JSON response', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => {
        throw new Error('Invalid JSON');
      },
    });

    try {
      await postSeance('Some error');
      expect.fail('Should have thrown');
    } catch (error) {
      const err = error as SeanceError;
      expect(err.type).toBe('invalid-json');
      expect(err.message).toContain('invalid JSON response');
    }
  });

  it('handles response with missing required fields', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({
        personas: [], // Missing consensus
      }),
    });

    try {
      await postSeance('Some error');
      expect.fail('Should have thrown');
    } catch (error) {
      const err = error as SeanceError;
      expect(err.type).toBe('invalid-json');
      expect(err.message).toContain('missing required fields');
    }
  });

  it('sends correct request headers and body', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({
        personas: [],
        consensus: null,
      }),
    });

    const errorText = 'TypeError: Cannot read properties of undefined';
    await postSeance(errorText);

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/seance',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ errorText }),
      })
    );
  });

  it('handles error response without error field', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      status: 500,
      ok: false,
      statusText: 'Internal Server Error',
      json: async () => {
        throw new Error('Not JSON');
      },
    });

    try {
      await postSeance('Some error');
      expect.fail('Should have thrown');
    } catch (error) {
      const err = error as SeanceError;
      expect(err.type).toBe('validation');
      expect(err.message).toContain('Internal Server Error');
    }
  });

  it('extracts error message from JSON error response', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      status: 400,
      ok: false,
      json: async () => ({ error: 'Custom validation message' }),
    });

    try {
      await postSeance('Some error');
      expect.fail('Should have thrown');
    } catch (error) {
      const err = error as SeanceError;
      expect(err.message).toBe('Custom validation message');
    }
  });

  it('validates request body is JSON stringified', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({ personas: [], consensus: null }),
    });

    const errorText = 'Stack trace here';
    await postSeance(errorText);

    const callArgs = (global.fetch as any).mock.calls[0];
    expect(callArgs[1].body).toBe(JSON.stringify({ errorText }));
  });
});
