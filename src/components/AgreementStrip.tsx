import { GHOSTS, findPersona } from '../lib/ghosts';
import type { PersonaResult } from './GhostPanel';
import PixelFigure from './PixelFigure';

interface AgreementStripProps {
  /** The `personas` array from the /api/seance response. */
  personas: PersonaResult[];
}

interface LineVotes {
  line: number;
  /** One flag per ghost, in GHOSTS order: did that ghost name this line? */
  named: boolean[];
  votes: number;
}

/** Suspect lines per ghost, in GHOSTS order. Deduplicated; a silent or missing ghost names none. */
function linesPerGhost(personas: PersonaResult[]): Set<number>[] {
  return GHOSTS.map((def) => {
    const lines = findPersona(personas, def)?.response?.suspectLines ?? [];
    return new Set(lines.filter((n) => Number.isInteger(n) && n > 0));
  });
}

function tally(personas: PersonaResult[]): LineVotes[] {
  const perGhost = linesPerGhost(personas);
  const union = new Set<number>();
  for (const set of perGhost) for (const n of set) union.add(n);

  return [...union]
    .sort((a, b) => a - b)
    .map((line) => {
      const named = perGhost.map((set) => set.has(line));
      return { line, named, votes: named.filter(Boolean).length };
    });
}

function joinLines(lines: number[]): string {
  if (lines.length <= 1) return lines.join('');
  return `${lines.slice(0, -1).join(', ')} and ${lines[lines.length - 1]}`;
}

function summarize(rows: LineVotes[]): string {
  const unanimous = rows.filter((r) => r.votes === GHOSTS.length).map((r) => r.line);
  if (unanimous.length > 0) {
    return `All three ghosts agree on line${unanimous.length > 1 ? 's' : ''} ${joinLines(unanimous)}`;
  }
  // Rows are sorted ascending and only a strictly higher count wins, so ties keep the smallest line.
  let best = rows[0];
  for (const row of rows) if (row.votes > best.votes) best = row;
  return `${best.votes} of ${GHOSTS.length} ghosts point at line ${best.line}`;
}

/**
 * Which ghost named which suspect line. Verdict stage only. Renders nothing when no ghost
 * named a line. Agreement is stated in the summary sentence; gold and marker fill are extra cues.
 */
export default function AgreementStrip({ personas }: AgreementStripProps) {
  const rows = tally(personas);
  if (rows.length === 0) return null;

  return (
    <section
      aria-label="Where the ghosts agree"
      data-testid="agreement-strip"
      className="mx-auto w-full max-w-5xl rounded-lg border border-crypt-600 bg-crypt-900 p-4 text-left"
    >
      <p data-testid="agreement-summary" className="font-serif text-base text-candle-300">
        {summarize(rows)}
      </p>

      {/* Column heads: the ghosts' own figures, same order as the terminal rows. */}
      <div aria-hidden="true" className="mt-3 flex items-end gap-3 text-xs text-parchment-400">
        <span className="w-16 shrink-0">Line</span>
        <span className="flex gap-3">
          {GHOSTS.map((def) => (
            <span key={def.id} className="flex w-6 justify-center">
              <PixelFigure ghost={def.id} size={24} />
            </span>
          ))}
        </span>
        <span className="ml-auto">Votes</span>
      </div>

      <ul className="mt-1 space-y-1">
        {rows.map(({ line, named, votes }) => {
          const unanimous = votes === GHOSTS.length;
          return (
            <li
              key={line}
              data-line={line}
              data-unanimous={unanimous ? 'true' : 'false'}
              className={`flex items-center gap-3 rounded border px-2 py-1 text-sm ${
                unanimous
                  ? 'border-candle-400 bg-candle-400/15 text-candle-200'
                  : 'border-transparent text-parchment-200'
              }`}
            >
              <span className="w-16 shrink-0 font-mono">Line {line}</span>
              <span className="flex gap-3">
                {GHOSTS.map((def, i) => (
                  <span key={def.id} className="flex w-6 justify-center">
                    <span
                      role="img"
                      data-marker={def.id}
                      data-named={named[i] ? 'true' : 'false'}
                      aria-label={`${def.title} ${named[i] ? 'named' : 'did not name'} line ${line}`}
                      className={`block h-3 w-3 rounded-full border-2 ${
                        named[i]
                          ? 'border-candle-400 bg-candle-400'
                          : 'border-crypt-500 bg-transparent opacity-50'
                      }`}
                    />
                  </span>
                ))}
              </span>
              <span className="ml-auto font-mono text-xs text-parchment-300">
                {votes} of {GHOSTS.length}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
