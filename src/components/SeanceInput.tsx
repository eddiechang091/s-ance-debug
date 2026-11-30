import { useState, useCallback } from 'react';

interface SeanceInputProps {
  onSubmit: (errorText: string) => Promise<void>;
  isLoading?: boolean;
}

export default function SeanceInput({ onSubmit, isLoading = false }: SeanceInputProps) {
  const [input, setInput] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [isTruncated, setIsTruncated] = useState<boolean>(false);

  const MAX_CHARS = 8000;

  const handleInputChange = (value: string): void => {
    if (value.length > MAX_CHARS) {
      // Truncate to last MAX_CHARS
      const truncated = value.slice(-MAX_CHARS);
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

  const handleSubmit = useCallback(async (): Promise<void> => {
    const trimmedInput = input.trim();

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
  }, [input, onSubmit, error]);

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
      <div className="relative">
        <textarea
          value={input}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Paste your error trace here. The spirits await."
          disabled={isLoading}
          className={`
            w-full h-48 p-4 font-mono text-sm
            bg-purple-950/40 border-2 border-purple-700/50
            rounded-lg text-purple-50 placeholder-purple-400/50
            focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500/50
            disabled:opacity-50 disabled:cursor-not-allowed
            transition-colors duration-200
            resize-none
          `}
        />
        <div className="absolute bottom-3 right-3 text-xs text-purple-400/60">
          {charCount} / {MAX_CHARS}
        </div>
      </div>

      {/* Truncation note */}
      {isTruncated && (
        <div className="text-xs text-amber-400/70 bg-amber-950/30 border border-amber-700/30 rounded px-3 py-2">
          ✦ The spirits trimmed your message to the last {MAX_CHARS} characters.
        </div>
      )}

      {/* Error message */}
      {error && (
        <div className="text-sm text-rose-400/80 bg-rose-950/30 border border-rose-700/30 rounded px-3 py-2">
          ✦ {error}
        </div>
      )}

      {/* Character count warning */}
      {isNearLimit && !isTruncated && (
        <div className="text-xs text-purple-300/60">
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
              ? 'bg-purple-900/40 text-purple-300/50 cursor-not-allowed border-purple-700/30'
              : 'bg-purple-700/60 hover:bg-purple-600/70 text-purple-50 border-purple-500/50 hover:border-purple-400/70 active:scale-98'
          }
          border-2
          focus:outline-none focus:ring-2 focus:ring-purple-500/50
        `}
      >
        {isLoading ? (
          <span className="flex items-center justify-center space-x-2">
            <span className="inline-block w-4 h-4 border-2 border-purple-300/50 border-t-purple-50 rounded-full animate-spin" />
            <span>The séance awakens...</span>
          </span>
        ) : (
          'Begin the Séance'
        )}
      </button>

      <p className="text-xs text-purple-300/50 text-center pt-2">
        or press <code className="bg-purple-900/50 px-1 py-0.5 rounded">Ctrl+Enter</code> to begin
      </p>
    </div>
  );
}
