import { useEffect, useRef, useState } from 'react';
import type { SeanceResponse } from '../lib/api';
import {
  COPY_FAILURE_MESSAGE,
  COPY_SUCCESS_MESSAGE,
  copyText,
  downloadPatch,
} from '../lib/patch';

/** The consensus object as returned by POST /api/seance (non-null case). */
export type Consensus = NonNullable<SeanceResponse['consensus']>;

interface DiffViewProps {
  consensus: Consensus;
}

export type DiffLineKind = 'meta' | 'file-old' | 'file-new' | 'hunk' | 'added' | 'removed' | 'context';

export interface ClassifiedDiffLine {
  kind: DiffLineKind;
  text: string;
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;
// Same shape as HUNK_HEADER, capturing the old/new line counts (omitted count means 1).
const HUNK_COUNTS = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

function splitLines(diff: string): string[] {
  const lines = diff.split(/\r\n|\r|\n/);
  // A trailing newline produces one empty trailing entry that is not a diff line.
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * REQ-3: a diff is valid when it has a `---` header immediately followed by a `+++`
 * header, and at least one `@@ -a,b +c,d @@` hunk header after them.
 */
export function isValidUnifiedDiff(diff: string | null | undefined): boolean {
  if (typeof diff !== 'string' || diff.trim() === '') return false;
  const lines = splitLines(diff);
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].startsWith('--- ') && lines[i + 1].startsWith('+++ ')) {
      return lines.slice(i + 2).some((l) => HUNK_HEADER.test(l));
    }
  }
  return false;
}

/**
 * Classify each diff line. State matters: outside a hunk, `---`/`+++` are file headers;
 * inside a hunk, a line starting with `---` is a removed line whose content begins
 * with `--`.
 *
 * The hunk's declared line counts (`@@ -a,b +c,d @@`, count 1 when omitted) are
 * tracked so a following file's `--- `/`+++ ` headers are recognised again:
 * - `diff --git` always ends the hunk (no hunk body line can start with `d`).
 * - Once both counts are used up, a `--- ` line directly followed by a `+++ ` line is
 *   the next file's header and ends the hunk. Any other line after that point is still
 *   read as hunk body, so a diff with miscounted headers (common in model output)
 *   keeps rendering as added/removed/context instead of falling back to meta.
 */
export function classifyDiffLines(diff: string): ClassifiedDiffLine[] {
  const lines = splitLines(diff);
  let inHunk = false;
  let oldLeft = 0;
  let newLeft = 0;

  return lines.map((text, i): ClassifiedDiffLine => {
    const counts = HUNK_COUNTS.exec(text);
    if (counts) {
      inHunk = true;
      oldLeft = counts[1] === undefined ? 1 : Number(counts[1]);
      newLeft = counts[2] === undefined ? 1 : Number(counts[2]);
      return { kind: 'hunk', text };
    }
    if (inHunk && text.startsWith('diff --git ')) inHunk = false;
    if (inHunk && oldLeft === 0 && newLeft === 0 && text.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      inHunk = false;
    }
    if (!inHunk) {
      if (text.startsWith('--- ')) return { kind: 'file-old', text };
      if (text.startsWith('+++ ')) return { kind: 'file-new', text };
      return { kind: 'meta', text };
    }
    if (text.startsWith('\\')) return { kind: 'meta', text };
    if (text.startsWith('+')) {
      newLeft = Math.max(newLeft - 1, 0);
      return { kind: 'added', text };
    }
    if (text.startsWith('-')) {
      oldLeft = Math.max(oldLeft - 1, 0);
      return { kind: 'removed', text };
    }
    oldLeft = Math.max(oldLeft - 1, 0);
    newLeft = Math.max(newLeft - 1, 0);
    return { kind: 'context', text };
  });
}

const LINE_STYLES: Record<DiffLineKind, string> = {
  meta: 'text-parchment-400 italic',
  'file-old': 'text-parchment-100 font-semibold',
  'file-new': 'text-parchment-100 font-semibold',
  hunk: 'bg-sky-900/20 text-sky-300',
  added: 'bg-emerald-900/30 text-emerald-200',
  removed: 'bg-red-900/30 text-red-200',
  context: 'text-parchment-200',
};

const BUTTON_STYLE =
  'rounded border border-candle-700/60 bg-crypt-800 px-3 py-1.5 font-serif text-sm text-candle-200 ' +
  'transition-colors hover:bg-crypt-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-candle-400/70';

const FEEDBACK_MS = 4000;

type CopyState = 'idle' | 'copied' | 'failed';

export default function DiffView({ consensus }: DiffViewProps) {
  const { summary, rootCause, diff } = consensus;
  const valid = isValidUnifiedDiff(diff);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  async function handleCopy() {
    const ok = await copyText(diff);
    setCopyState(ok ? 'copied' : 'failed');
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopyState('idle'), FEEDBACK_MS);
  }

  return (
    <section aria-label="The verdict" className="w-full max-w-5xl mx-auto space-y-4 text-left">
      <div className="candle-halo rounded-lg border border-candle-700/50 bg-crypt-900 p-4">
        <h3 className="mb-2 font-serif text-lg text-candle-300">The Spirits Agree</h3>
        <p className="text-sm leading-relaxed text-parchment-100">{summary}</p>
      </div>

      <div className="rounded-lg border border-crypt-600 bg-crypt-900 p-4">
        <h3 className="mb-2 font-serif text-lg text-candle-300">Root Cause</h3>
        <p className="text-sm leading-relaxed text-parchment-100">{rootCause}</p>
      </div>

      <div className="rounded-lg border border-crypt-600 bg-crypt-900 p-4">
        <h3 className="mb-2 font-serif text-lg text-candle-300">The Banishing Diff</h3>
        {valid ? (
          <>
          <pre
            aria-label="Unified diff"
            data-testid="diff-body"
            className="overflow-x-auto rounded border border-crypt-600 bg-black/40 py-2 font-mono text-xs leading-relaxed"
          >
            <code className="block min-w-max">
              {classifyDiffLines(diff).map((line, i) => (
                <span
                  key={i}
                  data-kind={line.kind}
                  className={`block whitespace-pre px-3 ${LINE_STYLES[line.kind]}`}
                >
                  {line.text === '' ? '\u00a0' : line.text}
                </span>
              ))}
            </code>
          </pre>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" onClick={handleCopy} className={BUTTON_STYLE}>
              Copy diff
            </button>
            <button type="button" onClick={() => downloadPatch(diff)} className={BUTTON_STYLE}>
              Download .patch
            </button>
            <span
              role="status"
              aria-live="polite"
              data-testid="copy-status"
              className={`font-serif text-sm italic ${
                copyState === 'failed' ? 'text-red-300' : 'text-candle-300'
              }`}
            >
              {copyState === 'copied' ? COPY_SUCCESS_MESSAGE : copyState === 'failed' ? COPY_FAILURE_MESSAGE : ''}
            </span>
          </div>
          </>
        ) : (
          <p role="status" className="font-serif italic text-parchment-300">
            ✦ The spirits could not agree on a diff. No diff could be produced.
          </p>
        )}
      </div>
    </section>
  );
}
