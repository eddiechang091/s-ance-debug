import { useEffect, useState } from 'react';
import type { SeanceResponse } from '../lib/api';
import { GHOSTS, findPersona, type GhostDef } from '../lib/ghosts';
import { prefersReducedMotion } from '../lib/motion';
import PixelFigure from './PixelFigure';

/** One persona entry as returned by POST /api/seance (`response: null` means silent). */
export type PersonaResult = SeanceResponse['personas'][number];

interface GhostPanelProps {
  /** Persona results that have arrived so far. May hold 0-3 entries while conjuring. */
  personas: PersonaResult[];
  /** True while the séance is still waiting on personas. Shows the summoning log until the first ghost speaks. */
  isConjuring?: boolean;
}

/** Gap between summoning-log lines while waiting for the response (400-600ms band). */
export const SUMMON_STEP_MS = 500;

type RowState =
  | { kind: 'silent' }
  | { kind: 'speaking'; diagnosis: string; suspectLines: number[]; fix: string };

interface Row {
  def: GhostDef;
  state: RowState;
}

/**
 * Rows to show, in ghost order. While conjuring, ghosts that have not spoken yet get no row
 * (they stream in). Once the séance is over, a ghost the API never returned counts as silent.
 */
function buildRows(personas: PersonaResult[], isConjuring: boolean): Row[] {
  const rows: Row[] = [];
  for (const def of GHOSTS) {
    const match = findPersona(personas, def);
    if (!match) {
      if (!isConjuring) rows.push({ def, state: { kind: 'silent' } });
    } else if (match.response === null) {
      rows.push({ def, state: { kind: 'silent' } });
    } else {
      rows.push({
        def,
        state: {
          kind: 'speaking',
          diagnosis: match.response.diagnosis,
          suspectLines: match.response.suspectLines,
          fix: match.response.fix,
        },
      });
    }
  }
  return rows;
}

/**
 * Block cursor. Inactive cursors stay in the layout (visibility: hidden) so moving the
 * cursor to a newer row never reflows an older one. Blinking is CSS only (see index.css).
 */
function Cursor({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-cursor={active ? 'active' : 'idle'}
      className={`terminal-cursor ${active ? '' : 'invisible'}`}
    />
  );
}

function TerminalRow({ def, state, isLatest }: Row & { isLatest: boolean }) {
  const prompt = (
    <span className="mr-2 select-none text-candle-400">{def.prompt}</span>
  );

  if (state.kind === 'silent') {
    return (
      <article
        aria-label={def.title}
        data-ghost={def.name}
        data-state="silent"
        className="terminal-row fade-rise flex items-start gap-3 opacity-60"
      >
        <PixelFigure ghost={def.id} className="opacity-50 grayscale" />
        <p className="min-w-0 flex-1 break-words text-sm italic leading-relaxed text-parchment-400">
          {prompt}✦ This spirit is silent. The others carry on.
          <Cursor active={isLatest} />
        </p>
      </article>
    );
  }

  // The cursor sits at the end of the row's last line of output.
  const hasSuspects = state.suspectLines.length > 0;
  const tail = state.fix ? 'fix' : hasSuspects ? 'suspects' : 'diagnosis';
  const cursor = <Cursor active={isLatest} />;

  return (
    <article
      aria-label={def.title}
      data-ghost={def.name}
      data-state="speaking"
      className="terminal-row fade-rise flex items-start gap-3"
    >
      <PixelFigure ghost={def.id} />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="break-words text-sm leading-relaxed text-parchment-100">
          {prompt}
          {state.diagnosis}
          {tail === 'diagnosis' && cursor}
        </p>
        {hasSuspects && (
          <p className="break-words text-xs text-parchment-300">
            Suspects line{state.suspectLines.length > 1 ? 's' : ''}:{' '}
            <span className="text-candle-300">{state.suspectLines.join(', ')}</span>
            {tail === 'suspects' && cursor}
          </p>
        )}
        {state.fix && (
          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded border border-crypt-600 bg-black/40 p-2 text-xs text-parchment-200">
            {state.fix}
            {tail === 'fix' && cursor}
          </pre>
        )}
      </div>
    </article>
  );
}

/**
 * `$ seance --summon` while waiting for the response: one line per ghost on a short timer.
 * Purely cosmetic; it never delays anything. Under reduced motion all lines show at once.
 */
function SummoningLog() {
  const [lit, setLit] = useState<number>(() => (prefersReducedMotion() ? GHOSTS.length : 0));

  useEffect(() => {
    if (lit >= GHOSTS.length) return;
    const id = window.setTimeout(() => setLit((n) => n + 1), SUMMON_STEP_MS);
    return () => window.clearTimeout(id);
  }, [lit]);

  return (
    <div data-terminal-stage="summoning" className="space-y-1 text-sm text-parchment-200">
      {GHOSTS.slice(0, lit).map((def, i) => (
        <p key={def.id} data-summon-line={def.id} className="fade-rise text-parchment-300">
          {`summoning ${def.summonLabel}... ok`}
          {i === lit - 1 && <Cursor active />}
        </p>
      ))}
      {lit === 0 && (
        <p aria-hidden="true">
          <Cursor active />
        </p>
      )}
    </div>
  );
}

export default function GhostPanel({ personas, isConjuring = false }: GhostPanelProps) {
  const summoning = isConjuring && personas.length === 0;
  const rows = summoning ? [] : buildRows(personas, isConjuring);

  return (
    <section aria-label="The ghosts" className="mx-auto w-full max-w-5xl">
      <div
        data-terminal=""
        data-terminal-state={summoning ? 'summoning' : 'debate'}
        className="candle-halo min-h-[17rem] overflow-hidden rounded-lg border border-crypt-600 bg-crypt-950 text-left font-mono"
      >
        <div role="log" aria-live="polite" className="space-y-4 p-4">
          <p className="text-sm text-candle-300">
            {summoning ? '$ seance --summon' : '$ seance --debug'}
          </p>
          {summoning ? (
            <SummoningLog />
          ) : (
            rows.map((row, i) => (
              <TerminalRow key={row.def.id} {...row} isLatest={i === rows.length - 1} />
            ))
          )}
        </div>
      </div>
    </section>
  );
}
