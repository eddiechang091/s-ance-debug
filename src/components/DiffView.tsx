import type { SeanceResponse } from '../lib/api';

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
 * Classify each diff line. State matters: before the first hunk, `---`/`+++` are file
 * headers; inside a hunk, a line starting with `---` is a removed line whose content
 * begins with `--`.
 */
export function classifyDiffLines(diff: string): ClassifiedDiffLine[] {
  let inHunk = false;
  return splitLines(diff).map((text): ClassifiedDiffLine => {
    if (HUNK_HEADER.test(text)) {
      inHunk = true;
      return { kind: 'hunk', text };
    }
    if (!inHunk) {
      if (text.startsWith('--- ')) return { kind: 'file-old', text };
      if (text.startsWith('+++ ')) return { kind: 'file-new', text };
      return { kind: 'meta', text };
    }
    if (text.startsWith('\\')) return { kind: 'meta', text };
    if (text.startsWith('+')) return { kind: 'added', text };
    if (text.startsWith('-')) return { kind: 'removed', text };
    return { kind: 'context', text };
  });
}

const LINE_STYLES: Record<DiffLineKind, string> = {
  meta: 'text-purple-300/50 italic',
  'file-old': 'text-purple-200/80 font-semibold',
  'file-new': 'text-purple-200/80 font-semibold',
  hunk: 'bg-sky-900/20 text-sky-300/90',
  added: 'bg-emerald-900/30 text-emerald-200',
  removed: 'bg-red-900/30 text-red-200',
  context: 'text-purple-100/70',
};

export default function DiffView({ consensus }: DiffViewProps) {
  const { summary, rootCause, diff } = consensus;
  const valid = isValidUnifiedDiff(diff);

  return (
    <section aria-label="The verdict" className="w-full max-w-5xl mx-auto space-y-4 text-left">
      <div className="rounded-lg border border-amber-700/40 bg-purple-950/40 p-4">
        <h3 className="mb-2 font-serif text-lg text-amber-300/90">The Spirits Agree</h3>
        <p className="text-sm leading-relaxed text-purple-50/90">{summary}</p>
      </div>

      <div className="rounded-lg border border-purple-800/40 bg-purple-950/40 p-4">
        <h3 className="mb-2 font-serif text-lg text-amber-300/90">Root Cause</h3>
        <p className="text-sm leading-relaxed text-purple-50/90">{rootCause}</p>
      </div>

      <div className="rounded-lg border border-purple-800/40 bg-purple-950/40 p-4">
        <h3 className="mb-2 font-serif text-lg text-amber-300/90">The Banishing Diff</h3>
        {valid ? (
          <pre
            aria-label="Unified diff"
            data-testid="diff-body"
            className="overflow-x-auto rounded border border-purple-800/40 bg-black/40 py-2 font-mono text-xs leading-relaxed"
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
        ) : (
          <p role="status" className="font-serif italic text-purple-300/60">
            ✦ The spirits could not agree on a diff. No diff could be produced.
          </p>
        )}
      </div>
    </section>
  );
}
