/**
 * Client for POST /api/seance
 * 
 * Handles:
 * - Loading states (pending requests)
 * - HTTP 429 (rate limit: "The spirits are tired — wait a minute.")
 * - Network failures (connection errors, timeouts)
 * - Invalid JSON responses
 */

export interface PersonaResponse {
  diagnosis: string;
  suspectLines: number[];
  fix: string;
}

export interface SeanceResponse {
  personas: Array<{
    name: string;
    response: PersonaResponse | null;
  }>;
  consensus: {
    summary: string;
    rootCause: string;
    diff: string;
    suspectLines: number[];
  } | null;
}

export type SeanceError = 
  | { type: 'rate-limit'; message: string }
  | { type: 'network'; message: string }
  | { type: 'invalid-json'; message: string }
  | { type: 'validation'; message: string }
  | { type: 'unknown'; message: string };

const TIMEOUT_MS = 30000; // 30 second timeout
const RATE_LIMIT_MESSAGE = 'The spirits are tired — wait a minute.';

/**
 * Post an error to the séance endpoint.
 * 
 * @param errorText - The error stack trace or message to analyze
 * @returns Promise resolving to SeanceResponse on success
 * @throws SeanceError with type-specific error information
 */
export async function postSeance(errorText: string): Promise<SeanceResponse> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch('/api/seance', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ errorText }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    // Handle 429 rate limit
    if (response.status === 429) {
      throw {
        type: 'rate-limit',
        message: RATE_LIMIT_MESSAGE,
      } as SeanceError;
    }

    // Handle other HTTP errors
    if (!response.ok) {
      let errorMessage = `HTTP ${response.status}`;
      try {
        const errorData = await response.json() as Record<string, unknown>;
        if (typeof errorData.error === 'string') {
          errorMessage = errorData.error;
        }
      } catch {
        // If error response is not JSON, use status text
        errorMessage = response.statusText || errorMessage;
      }

      throw {
        type: 'validation',
        message: errorMessage,
      } as SeanceError;
    }

    // Parse successful response
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw {
        type: 'invalid-json',
        message: 'Server returned invalid JSON response',
      } as SeanceError;
    }

    // Validate response structure
    if (
      typeof data !== 'object' ||
      data === null ||
      !('personas' in data) ||
      !('consensus' in data)
    ) {
      throw {
        type: 'invalid-json',
        message: 'Server response missing required fields',
      } as SeanceError;
    }

    return data as SeanceResponse;
  } catch (error) {
    clearTimeout(timeoutId);

    // Re-throw our custom SeanceError types
    if (error && typeof error === 'object' && 'type' in error) {
      throw error as SeanceError;
    }

    // Handle AbortError (timeout)
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw {
        type: 'network',
        message: `Request timed out after ${TIMEOUT_MS / 1000} seconds`,
      } as SeanceError;
    }

    // Handle network errors
    if (error instanceof TypeError) {
      throw {
        type: 'network',
        message: 'Network request failed. Check your connection.',
      } as SeanceError;
    }

    // Unknown error
    throw {
      type: 'unknown',
      message: error instanceof Error ? error.message : 'An unknown error occurred',
    } as SeanceError;
  }
}
