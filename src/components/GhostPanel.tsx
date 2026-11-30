import type { SeanceResponse } from '../lib/api';

/** One persona entry as returned by POST /api/seance (`response: null` means silent). */
export type PersonaResult = SeanceResponse['personas'][number];

interface GhostPanelProps {
  /** Persona results that have arrived so far. May hold 0-3 entries while conjuring. */
  personas: PersonaResult[];
  /** True while the séance is still waiting on personas. Missing ghosts show "conjuring". */
  isConjuring?: boolean;
}

interface GhostDef {
  /** Must match the `name` the API returns for this persona. */
  name: string;
  title: string;
  epithet: string;
  glyph: string;
  border: string;
  accent: string;
}

const GHOSTS: readonly GhostDef[] = [
  {
    name: 'Old Sysadmin',
    title: 'The Old Sysadmin',
    epithet: 'Distrusts the environment first',
    glyph: '☎',
    border: 'border-amber-700/40',
    accent: 'text-amber-300/90',
  },
  {
    name: 'Compiler',
    title: 'The Compiler',
    epithet: 'Literal, pedantic, unsympathetic',
    glyph: '⌘',
    border: 'border-sky-700/40',
    accent: 'text-sky-300/90',
  },
  {
    name: 'Rubber Duck',
    title: 'The Rubber Duck',
    epithet: 'Asks the naive questions',
    glyph: '❦',
    border: 'border-emerald-700/40',
    accent: 'text-emerald-300/90',
  },
];

type GhostState =
  | { kind: 'conjuring' }
  | { kind: 'silent' }
  | { kind: 'speaking'; diagnosis: string; suspectLines: number[]; fix: string };

function resolveState(
  def: GhostDef,
  personas: PersonaResult[],
  isConjuring: boolean,
): GhostState {
  const match = personas.find(
    (p) => p.name.trim().toLowerCase() === def.name.toLowerCase(),
  );
  if (!match) {
    return isConjuring ? { kind: 'conjuring' } : { kind: 'silent' };
  }
  if (match.response === null) {
    return { kind: 'silent' };
  }
  return {
    kind: 'speaking',
    diagnosis: match.response.diagnosis,
    suspectLines: match.response.suspectLines,
    fix: match.response.fix,
  };
}

function GhostCard({ def, state }: { def: GhostDef; state: GhostState }) {
  return (
    <article
      aria-label={def.title}
      data-ghost={def.name}
      data-state={state.kind}
      className={`
        flex flex-col rounded-lg border bg-purple-950/40 p-4 text-left
        transition-opacity duration-700
        ${def.border}
        ${state.kind === 'speaking' ? 'opacity-100' : 'opacity-70'}
      `}
    >
      <header className="mb-3 flex items-center gap-3">
        <span
          aria-hidden="true"
          className={`text-2xl ${def.accent} ${
            state.kind === 'conjuring' ? 'motion-safe:animate-pulse' : ''
          }`}
        >
          {def.glyph}
        </span>
        <div>
          <h3 className={`font-serif text-lg leading-tight ${def.accent}`}>{def.title}</h3>
          <p className="text-xs text-purple-300/60">{def.epithet}</p>
        </div>
      </header>

      {state.kind === 'conjuring' && (
        <p role="status" className="font-serif italic text-purple-200/60 motion-safe:animate-pulse">
          Conjuring…
        </p>
      )}

      {state.kind === 'silent' && (
        <p className="font-serif italic text-purple-300/50">
          ✦ This spirit is silent. The others carry on.
        </p>
      )}

      {state.kind === 'speaking' && (
        <div className="space-y-3 motion-safe:animate-[fadeIn_700ms_ease-out]">
          <p className="text-sm leading-relaxed text-purple-50/90">{state.diagnosis}</p>
          {state.suspectLines.length > 0 && (
            <p className="text-xs text-purple-300/70">
              Suspects line{state.suspectLines.length > 1 ? 's' : ''}:{' '}
              <span className={`font-mono ${def.accent}`}>
                {state.suspectLines.join(', ')}
              </span>
            </p>
          )}
          {state.fix && (
            <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded border border-purple-800/40 bg-black/30 p-2 font-mono text-xs text-purple-100/80">
              {state.fix}
            </pre>
          )}
        </div>
      )}
    </article>
  );
}

export default function GhostPanel({ personas, isConjuring = false }: GhostPanelProps) {
  return (
    <section aria-label="The ghosts" className="w-full max-w-5xl mx-auto">
      <div className="grid gap-4 md:grid-cols-3">
        {GHOSTS.map((def) => (
          <GhostCard key={def.name} def={def} state={resolveState(def, personas, isConjuring)} />
        ))}
      </div>
    </section>
  );
}
