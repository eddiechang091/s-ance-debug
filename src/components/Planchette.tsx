import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { OuijaFooter, OuijaHeader } from './OuijaBoardArt';

interface PlanchetteProps {
  /** The pasted error text, exactly as submitted. Rendered line by line. */
  errorText: string;
  /**
   * Suspect lines named by the consensus, as 1-based line numbers into `errorText`.
   * The planchette settles on the first entry that points at a real line.
   */
  suspectLines: readonly number[] | null | undefined;
}

/** Fixed row height. Planchette travel is `rowIndex * ROW_HEIGHT_REM`, so no measuring is needed. */
const ROW_HEIGHT_REM = 1.5;
/** Must match the animation duration of `.planchette-glide` in index.css (REQ-4: under 3s). */
const GLIDE_MS = 2400;

/**
 * Pick the 0-based row the planchette should settle on.
 * Returns the first suspect line that is an integer inside 1..lineCount, or null
 * when none is usable (the planchette is then not shown).
 */
export function resolveSuspectRow(
  suspectLines: readonly number[] | null | undefined,
  lineCount: number,
): number | null {
  if (!Array.isArray(suspectLines) || lineCount < 1) return null;
  for (const n of suspectLines) {
    if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= lineCount) {
      return n - 1;
    }
  }
  return null;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function PlanchetteGlyph() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 24"
      className="h-6 w-8 text-candle-200 drop-shadow-[0_0_6px_rgba(251,191,36,0.45)]"
    >
      <path
        d="M2 12 C 8 2, 22 2, 30 12 C 22 22, 8 22, 2 12 Z"
        fill="rgba(42,31,23,0.92)"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <circle cx="22" cy="12" r="4.5" fill="rgba(251,191,36,0.15)" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

interface SettledFor {
  text: string;
  row: number;
}

export default function Planchette({ errorText, suspectLines }: PlanchetteProps) {
  const lines = useMemo(() => errorText.split(/\r\n|\r|\n/), [errorText]);
  const targetRow = resolveSuspectRow(suspectLines, lines.length);
  const [reducedMotion] = useState<boolean>(prefersReducedMotion);
  const [settledFor, setSettledFor] = useState<SettledFor | null>(null);

  useEffect(() => {
    if (targetRow === null || reducedMotion) return;
    const timer = window.setTimeout(
      () => setSettledFor({ text: errorText, row: targetRow }),
      GLIDE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [errorText, targetRow, reducedMotion]);

  const hasTarget = targetRow !== null;
  const settled =
    hasTarget &&
    (reducedMotion || (settledFor?.text === errorText && settledFor.row === targetRow));
  const targetY = hasTarget ? `${targetRow * ROW_HEIGHT_REM}rem` : '0rem';

  // The settle logic, rows, planchette and caption live in this panel; the board art frames it.
  const errorPanel = (
    <div
      data-testid="planchette-board"
      data-target-line={targetRow !== null ? targetRow + 1 : undefined}
      data-settled={settled ? 'true' : 'false'}
      className="w-full overflow-x-auto rounded-lg border border-crypt-600 bg-black/40"
    >
      <pre
        aria-label="Pasted error"
        className="m-0 p-3 font-mono text-xs text-parchment-200"
        style={{ lineHeight: `${ROW_HEIGHT_REM}rem` }}
      >
        {/* min-w-max keeps rows (and the highlight) as wide as the longest line. */}
        <span className="relative block min-w-max">
          {lines.map((line, i) => {
            const highlighted = settled && i === targetRow;
            return (
              <span
                // Rows are positional and never reorder.
                key={i}
                data-line={i + 1}
                data-highlighted={highlighted ? 'true' : undefined}
                className={`flex whitespace-pre transition-colors duration-500 ${
                  highlighted
                    ? 'planchette-line-highlight bg-candle-400/15 text-candle-200 shadow-[inset_3px_0_0_0_rgba(251,191,36,0.8)]'
                    : ''
                }`}
                style={{ height: `${ROW_HEIGHT_REM}rem` }}
              >
                {/* Fixed gutters: planchette lane, then line number. Reserved up front so settling shifts nothing. */}
                <span aria-hidden="true" className="w-10 shrink-0" />
                <span aria-hidden="true" className="w-8 shrink-0 select-none pr-2 text-right text-parchment-400">
                  {i + 1}
                </span>
                <span>{line}</span>
              </span>
            );
          })}

          {hasTarget && (
            <span
              // Re-key so a new error or target restarts the glide.
              key={`${targetRow}:${errorText.length}`}
              aria-hidden="true"
              data-testid="planchette"
              className={`pointer-events-none absolute left-0 top-0 flex items-center ${
                reducedMotion ? '' : 'planchette-glide'
              }`}
              style={
                {
                  height: `${ROW_HEIGHT_REM}rem`,
                  // Used by the keyframes and as the resting position.
                  '--planchette-y': targetY,
                  transform: `translate3d(0, ${targetY}, 0)`,
                  willChange: settled ? undefined : 'transform',
                } as CSSProperties
              }
            >
              <PlanchetteGlyph />
            </span>
          )}
        </span>
      </pre>

      <p role="status" className="sr-only">
        {settled && targetRow !== null ? `The planchette settles on line ${targetRow + 1}.` : ''}
      </p>
    </div>
  );

  return (
    <div
      data-testid="ouija-board"
      className="candle-halo mx-auto w-full max-w-3xl rounded-xl border-2 border-candle-700/60 bg-gradient-to-b from-crypt-800 to-crypt-900 p-2 sm:p-3"
    >
      <div className="rounded-lg border border-candle-700/30 p-2 text-parchment-200 sm:p-3">
        <OuijaHeader />
        <div className="my-2 min-w-0">{errorPanel}</div>
        <OuijaFooter />
      </div>
    </div>
  );
}
