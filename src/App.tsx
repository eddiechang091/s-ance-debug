import { useCallback, useEffect, useRef, useState } from 'react'
import SeanceInput from './components/SeanceInput'
import GhostPanel from './components/GhostPanel'
import Planchette from './components/Planchette'
import DiffView from './components/DiffView'
import { postSeance, type SeanceResponse } from './lib/api'

/**
 * idle -> conjuring (waiting for / receiving ghosts) -> debate (all ghosts shown)
 * -> verdict (consensus + planchette + diff) -> idle
 */
type Phase = 'idle' | 'conjuring' | 'debate' | 'verdict'

/** Same cap the server applies (`api/seance.ts`) and SeanceInput enforces. */
const MAX_CHARS = 8000

interface RevealTiming {
  /** Pause after the response arrives, before the first ghost speaks. */
  firstGhostMs: number
  /** Gap between ghosts. The API returns them all at once; the reveal is staged here. */
  ghostStaggerMs: number
  /** How long the full debate stays up before the verdict (planchette + diff). */
  debateMs: number
}

const NORMAL_TIMING: RevealTiming = { firstGhostMs: 500, ghostStaggerMs: 1200, debateMs: 1500 }
const REDUCED_MOTION_TIMING: RevealTiming = { firstGhostMs: 0, ghostStaggerMs: 0, debateMs: 0 }

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function errorMessage(err: unknown): string {
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message: unknown }).message === 'string' &&
    (err as { message: string }).message !== ''
  ) {
    return (err as { message: string }).message
  }
  return 'The spirits could not be reached. Try again.'
}

export default function App() {
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [response, setResponse] = useState<SeanceResponse | null>(null)
  const [revealed, setRevealed] = useState<number>(0)
  /**
   * The exact text sent to the API. Planchette must receive this same string:
   * the server numbers lines in the text it receives (after its own truncation),
   * so any other text (e.g. the untrimmed textarea value) would shift line numbers.
   */
  const [submittedText, setSubmittedText] = useState<string>('')

  const runIdRef = useRef<number>(0)
  const timersRef = useRef<number[]>([])

  const clearTimers = useCallback((): void => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const later = useCallback((fn: () => void, ms: number): void => {
    timersRef.current.push(window.setTimeout(fn, ms))
  }, [])

  const handleSubmit = useCallback(
    async (text: string): Promise<void> => {
      // SeanceInput already trims and caps at MAX_CHARS. Re-applying both here is a
      // no-op in that case and guarantees that what we send is what we display.
      const trimmed = text.trim()
      const submitted = trimmed.length > MAX_CHARS ? trimmed.slice(-MAX_CHARS) : trimmed

      clearTimers()
      const runId = ++runIdRef.current
      setError(null)
      setResponse(null)
      setRevealed(0)
      setSubmittedText(submitted)
      setPhase('conjuring')

      let result: SeanceResponse
      try {
        result = await postSeance(submitted)
      } catch (err) {
        if (runId !== runIdRef.current) return
        setSubmittedText('')
        setPhase('idle')
        setError(errorMessage(err))
        return
      }
      if (runId !== runIdRef.current) return

      setResponse(result)

      const timing = prefersReducedMotion() ? REDUCED_MOTION_TIMING : NORMAL_TIMING
      const total = result.personas.length

      const finishDebate = (): void => {
        setPhase('debate')
        later(() => setPhase('verdict'), timing.debateMs)
      }
      const revealGhost = (index: number): void => {
        setRevealed(index + 1)
        if (index + 1 < total) {
          later(() => revealGhost(index + 1), timing.ghostStaggerMs)
        } else {
          finishDebate()
        }
      }

      if (total === 0) later(finishDebate, timing.firstGhostMs)
      else later(() => revealGhost(0), timing.firstGhostMs)
    },
    [clearTimers, later],
  )

  const handleReset = useCallback((): void => {
    clearTimers()
    runIdRef.current += 1
    setPhase('idle')
    setResponse(null)
    setRevealed(0)
    setSubmittedText('')
    setError(null)
  }, [clearTimers])

  const visiblePersonas = response ? response.personas.slice(0, revealed) : []
  const isBusy = phase === 'conjuring' || phase === 'debate'
  const consensus = response?.consensus ?? null

  return (
    <main
      data-phase={phase}
      className="min-h-screen flex flex-col items-center px-6 py-12 text-center"
    >
      <p className="text-sm tracking-[0.3em] uppercase text-purple-300/70">
        Kiroween 2026 &middot; Frankenstein
      </p>
      <h1 className="mt-4 text-5xl font-serif">S&eacute;ance Debug</h1>
      <p className="mt-4 max-w-xl text-lg text-purple-100/80">
        Paste a stack trace and three ghosts &mdash; a 1990s sysadmin, the compiler,
        and a rubber duck &mdash; hold a s&eacute;ance and hand you one fix as a diff,
        while a ouija planchette points at the buggy line.
      </p>

      <div className="mt-10 w-full max-w-2xl">
        <SeanceInput onSubmit={handleSubmit} isLoading={isBusy} />
      </div>

      {error && (
        <div
          role="alert"
          className="mt-6 w-full max-w-2xl rounded border border-rose-700/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-300/90"
        >
          &#10022; {error}
        </div>
      )}

      {phase !== 'idle' && (
        <div className="mt-10 w-full space-y-8">
          <GhostPanel personas={visiblePersonas} isConjuring={phase === 'conjuring'} />

          {phase === 'verdict' && (
            <section aria-label="The verdict" className="mx-auto w-full max-w-5xl space-y-6">
              {consensus ? (
                <>
                  <Planchette errorText={submittedText} suspectLines={consensus.suspectLines} />
                  <DiffView consensus={consensus} />
                </>
              ) : (
                <p role="status" className="font-serif italic text-purple-200/70">
                  &#10022; The spirits could not reach a verdict.
                </p>
              )}
              <button
                type="button"
                onClick={handleReset}
                className="rounded-lg border-2 border-purple-500/50 bg-purple-900/40 px-6 py-2 font-serif text-purple-100 transition-colors hover:border-purple-400/70 hover:bg-purple-800/50 focus:outline-none focus:ring-2 focus:ring-purple-500/50"
              >
                Dismiss the spirits
              </button>
            </section>
          )}
        </div>
      )}
    </main>
  )
}