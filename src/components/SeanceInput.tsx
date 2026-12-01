import { useState, useCallback } from 'react';
import { samples } from '../lib/samples';

interface SeanceInputProps {
  onSubmit: (errorText: string) => Promise<void>;
  isLoading?: boolean;
}

export default function SeanceInput({ onSubmit, isLoading = false }: SeanceInputProps) {
  const [input, setInput] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [isTruncated, setIsTruncated] = useState<boolean>(false);

  const MAX_CHARS = 8000;

  // Keep only the last MAX_CHARS characters (the rule the textarea applies).
  const clampToLimit = (value: string): string =>
    value.length > MAX_CHARS ? value.slice(-MAX_CHARS) : value;

  const handleInputChange = (value: string): void => {
    if (value.length > MAX_CHARS) {
      // Truncate to last MAX_CHARS
      const truncated = clampToLimit(value);
      setInput(truncated);
      setIsTruncated(true);
    } else {
      setInput(value);
      // Only keep truncated flag if we're still at or above the limit
      if (value.length >= MAX_CHARS) {
        setIsTruncated(true);
      } else {
        setIsTruncated(false);
      }
    }
    // Clear error when user types
    if (error) {
      setError('');
    }
  };

  // Takes the text explicitly so callers that have just called setInput
  // (the sample buttons) do not read a stale `input` from the closure.
  const submitText = useCallback(
    async (text: string): Promise<void> => {
      const trimmedInput = text.trim();

      if (!trimmedInput) {
        setError('The spirits need an error to read.');
        return;
      }

      try {
        await onSubmit(trimmedInput);
      } catch (err) {
        // Error handling is delegated to the parent component
        // but we ensure we don't swallow it
        throw err;
      }
    },
    [onSubmit],
  );

  const handleSubmit = useCallback(async (): Promise<void> => {
    await submitText(input);
  }, [input, submitText]);

  const handleSampleClick = (sampleError: string): void => {
    // Fill through the normal state path, then submit exactly what the
    // textarea will hold after the truncation rule.
    handleInputChange(sampleError);
    void submitText(clampToLimit(sampleError));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // Allow Cmd+Enter (Mac) or Ctrl+Enter (Windows/Linux) to submit
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      handleSubmit();
    }
  };

  const charCount = input.length;
  const isNearLimit = charCount >= MAX_CHARS * 0.9;

  return (
    <div className="w-full max-w-2xl mx-auto space-y-4">
      {/* Sample picker: click fills the textarea and starts the seance */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-parchment-400">Try a sample:</span>
        {samples.map((sample) => (
          <button
            key={sample.id}
            type="button"
            data-sample-id={sample.id}
            onClick={() => handleSampleClick(sample.error)}
            disabled={isLoading}
            className={`
              min-h-[44px] px-3 text-xs font-serif tracking-wide
              bg-crypt-800 text-parchment-200 border border-crypt-600 rounded-lg
              hover:border-candle-600/70 hover:text-parchment-50
              transition-colors duration-200
              focus:outline-none focus-visible:ring-2 focus-visible:ring-candle-400/70
              disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-crypt-600 disabled:hover:text-parchment-200
            `}
          >
            {sample.name}
          </button>
        ))}
      </div>

      <div className="relative">
        <textarea
          value={input}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Paste your error trace here. The spirits await."
          disabled={isLoading}
          className={`
            w-full h-48 p-4 font-mono text-sm
            bg-crypt-900 border-2 border-crypt-600
            rounded-lg text-parchment-100 placeholder-parchment-400
            focus:outline-none focus:border-candle-500 focus:ring-1 focus:ring-candle-500/50
            disabled:opacity-50 disabled:cursor-not-allowed
            transition-colors duration-200
            resize-none
          `}
        />
        <div className="absolute bottom-3 right-3 text-xs text-parchment-400">
          {charCount} / {MAX_CHARS}
        </div>
      </div>

      {/* Truncation note */}
      {isTruncated && (
        <div className="text-xs text-candle-300 bg-candle-700/15 border border-candle-700/40 rounded px-3 py-2">
          ✦ The spirits trimmed your message to the last {MAX_CHARS} characters.
        </div>
      )}

      {/* Error message */}
      {error && (
        <div className="text-sm text-rose-200 bg-rose-950/40 border border-rose-700/40 rounded px-3 py-2">
          ✦ {error}
        </div>
      )}

      {/* Character count warning */}
      {isNearLimit && !isTruncated && (
        <div className="text-xs text-parchment-300">
          ✦ Approaching the spirits' limit ({MAX_CHARS} characters).
        </div>
      )}

      {/* Submit button */}
      <button
        onClick={handleSubmit}
        disabled={isLoading || !input.trim()}
        className={`
          w-full py-3 px-6 font-serif text-lg tracking-wide
          rounded-lg transition-all duration-300
          ${
            !input.trim() || isLoading
              ? 'bg-crypt-800 text-parchment-400 cursor-not-allowed border-crypt-600'
              : 'candle-halo bg-candle-700/40 hover:bg-candle-600/50 text-parchment-50 border-candle-600/70 hover:border-candle-400/80'
          }
          border-2
          focus:outline-none focus-visible:ring-2 focus-visible:ring-candle-400/70
        `}
      >
        {isLoading ? (
          <span className="flex items-center justify-center space-x-2">
            <span className="inline-block w-4 h-4 border-2 border-candle-300/40 border-t-candle-200 rounded-full motion-safe:animate-spin" />
            <span>The séance awakens...</span>
          </span>
        ) : (
          'Begin the Séance'
        )}
      </button>

      <p className="text-xs text-parchment-400 text-center pt-2">
        or press <code className="bg-crypt-700 text-parchment-200 px-1 py-0.5 rounded">Ctrl+Enter</code> to begin
      </p>
    </div>
  );
}
