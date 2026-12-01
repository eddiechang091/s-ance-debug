import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import App from './App'
import { postSeance, type SeanceResponse } from './lib/api'

vi.mock('./lib/api', () => ({ postSeance: vi.fn() }))

const mockedPost = vi.mocked(postSeance)

const VALID_DIFF = '--- a/f.ts\n+++ b/f.ts\n@@ -1,1 +1,1 @@\n-a\n+b'

function makeResponse(overrides: Partial<SeanceResponse> = {}): SeanceResponse {
  const persona = (name: string, diagnosis: string) => ({
    name,
    response: { diagnosis, suspectLines: [3], fix: 'fix it' },
  })
  return {
    personas: [
      persona('Old Sysadmin', 'Sysadmin says the port is taken.'),
      persona('Compiler', 'Compiler says undefined access.'),
      persona('Rubber Duck', 'Duck asks what you changed.'),
    ],
    consensus: {
      summary: 'All three agree on the null check.',
      rootCause: 'Unvalidated fetch result.',
      diff: VALID_DIFF,
      suspectLines: [3],
    },
    ...overrides,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

function submit(text: string): void {
  fireEvent.change(screen.getByPlaceholderText(/Paste your error trace/i), {
    target: { value: text },
  })
  fireEvent.click(screen.getByRole('button', { name: /Begin the S.ance/i }))
}

const phase = (): string | null => document.querySelector('main')?.getAttribute('data-phase') ?? null
const speakingCount = (): number => document.querySelectorAll('[data-state="speaking"]').length
const conjuringCount = (): number => document.querySelectorAll('[data-state="conjuring"]').length

/** Step 100ms at a time until the verdict shows (or give up). Returns observations per step. */
async function runToVerdict(): Promise<{ phases: string[]; speaking: number[] }> {
  const phases: string[] = []
  const speaking: number[] = []
  for (let i = 0; i < 200 && phase() !== 'verdict'; i++) {
    await advance(100)
    phases.push(phase() ?? 'none')
    speaking.push(speakingCount())
  }
  return { phases, speaking }
}

describe('App flow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockedPost.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('starts idle with no ghosts, planchette or diff', () => {
    render(<App />)
    expect(phase()).toBe('idle')
    expect(screen.queryByLabelText('The ghosts')).toBeNull()
    expect(screen.queryByTestId('planchette-board')).toBeNull()
    expect(screen.queryByText(/Banishing Diff/i)).toBeNull()
    expect(screen.getByRole('button', { name: /Begin the S.ance/i }).hasAttribute('disabled')).toBe(true)
  })

  it('goes conjuring while the request is pending, with the input locked', async () => {
    const pending = deferred<SeanceResponse>()
    mockedPost.mockReturnValue(pending.promise)
    render(<App />)

    submit('TypeError: boom')
    await advance(0)

    expect(phase()).toBe('conjuring')
    expect(conjuringCount()).toBe(3)
    expect(speakingCount()).toBe(0)
    expect(screen.getByPlaceholderText(/Paste your error trace/i).hasAttribute('disabled')).toBe(true)
    expect(screen.queryByTestId('planchette-board')).toBeNull()
  })

  it('reveals ghosts one at a time, then debate, then verdict, in order', async () => {
    mockedPost.mockResolvedValue(makeResponse())
    render(<App />)

    submit('line one\nline two\nline three')
    const { phases, speaking } = await runToVerdict()

    // Ghosts appear one by one: the count never jumps by more than 1 and hits 1, 2 and 3.
    for (let i = 1; i < speaking.length; i++) {
      expect(speaking[i] - speaking[i - 1]).toBeLessThanOrEqual(1)
      expect(speaking[i]).toBeGreaterThanOrEqual(speaking[i - 1])
    }
    expect(speaking).toContain(1)
    expect(speaking).toContain(2)
    expect(speaking).toContain(3)

    // Phase order is conjuring -> debate -> verdict with no skipping or going back.
    const order = phases.filter((p, i) => i === 0 || p !== phases[i - 1])
    expect(order).toEqual(['conjuring', 'debate', 'verdict'])

    // Verdict: consensus, planchette and diff are all on screen.
    expect(screen.getByText('All three agree on the null check.')).toBeTruthy()
    expect(screen.getByTestId('planchette-board')).toBeTruthy()
    expect(screen.getByText(/Banishing Diff/i)).toBeTruthy()
  })

  it('does not show planchette or diff until the verdict', async () => {
    mockedPost.mockResolvedValue(makeResponse())
    render(<App />)

    submit('a\nb\nc')
    for (let i = 0; i < 200 && phase() !== 'verdict'; i++) {
      await advance(100)
      if (phase() !== 'verdict') {
        expect(screen.queryByTestId('planchette-board')).toBeNull()
        expect(screen.queryByText(/Banishing Diff/i)).toBeNull()
      }
    }
    expect(phase()).toBe('verdict')
  })

  it('sends the trimmed text and gives Planchette that exact same text', async () => {
    mockedPost.mockResolvedValue(makeResponse())
    render(<App />)

    const typed = '\n   TypeError: x\n    at a (f.ts:1:1)\n    at b (f.ts:2:2)   \n\n'
    const expected = 'TypeError: x\n    at a (f.ts:1:1)\n    at b (f.ts:2:2)'
    submit(typed)
    await runToVerdict()

    expect(mockedPost).toHaveBeenCalledTimes(1)
    expect(mockedPost).toHaveBeenCalledWith(expected)

    // Planchette shows exactly the lines the server numbered: 3 rows, not the 6 of the raw input.
    const board = screen.getByTestId('planchette-board')
    const rows = Array.from(board.querySelectorAll('[data-line]'))
    expect(rows).toHaveLength(3)
    const shownLines = rows.map((row) => (row.lastElementChild as HTMLElement).textContent)
    expect(shownLines).toEqual(expected.split('\n'))
    // suspectLines [3] points at the third line of the sent text.
    expect(board.getAttribute('data-target-line')).toBe('3')
  })

  it('caps long input the same way for the request and for Planchette', async () => {
    mockedPost.mockResolvedValue(makeResponse({ consensus: { summary: 's', rootCause: 'r', diff: VALID_DIFF, suspectLines: [1] } }))
    render(<App />)

    submit('a'.repeat(8100))
    await runToVerdict()

    const sent = mockedPost.mock.calls[0][0]
    expect(sent).toHaveLength(8000)
    const row = screen.getByTestId('planchette-board').querySelector('[data-line="1"]')
    expect((row?.lastElementChild as HTMLElement).textContent).toBe(sent)
  })

  it('labels a silent ghost and still reaches the verdict', async () => {
    const base = makeResponse()
    mockedPost.mockResolvedValue({
      ...base,
      personas: [base.personas[0], { name: 'Compiler', response: null }, base.personas[2]],
    })
    render(<App />)

    submit('a\nb\nc')
    await runToVerdict()

    expect(phase()).toBe('verdict')
    expect(screen.getAllByText(/This spirit is silent/)).toHaveLength(1)
    expect(speakingCount()).toBe(2)
  })

  it('shows the rate-limit message and returns to idle', async () => {
    mockedPost.mockRejectedValue({ type: 'rate-limit', message: 'The spirits are tired \u2014 wait a minute.' })
    render(<App />)

    submit('TypeError: boom')
    await advance(0)

    expect(screen.getByRole('alert').textContent).toContain('The spirits are tired')
    expect(phase()).toBe('idle')
    expect(screen.queryByLabelText('The ghosts')).toBeNull()
    expect(screen.getByPlaceholderText(/Paste your error trace/i).hasAttribute('disabled')).toBe(false)
  })

  it('shows a generic message for an error without one', async () => {
    mockedPost.mockRejectedValue(undefined)
    render(<App />)

    submit('TypeError: boom')
    await advance(0)

    expect(screen.getByRole('alert').textContent).toContain('could not be reached')
    expect(phase()).toBe('idle')
  })

  it('uses the new text, not the old, after a second submission', async () => {
    mockedPost.mockResolvedValue(makeResponse())
    render(<App />)

    submit('first one\nsecond line\nthird line')
    await runToVerdict()
    expect(screen.getByTestId('planchette-board').querySelectorAll('[data-line]')).toHaveLength(3)

    mockedPost.mockResolvedValue(makeResponse({ consensus: { summary: 's2', rootCause: 'r2', diff: VALID_DIFF, suspectLines: [2] } }))
    submit('only\ntwo')
    await runToVerdict()

    expect(mockedPost).toHaveBeenLastCalledWith('only\ntwo')
    const board = screen.getByTestId('planchette-board')
    expect(board.querySelectorAll('[data-line]')).toHaveLength(2)
    expect(board.getAttribute('data-target-line')).toBe('2')
  })

  it('clears its reveal timers when unmounted mid-debate', async () => {
    mockedPost.mockResolvedValue(makeResponse())
    const { unmount } = render(<App />)

    submit('a\nb\nc')
    // Past the first ghost, still inside the staggered reveal.
    await advance(600)
    expect(speakingCount()).toBe(1)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
  it('returns to idle when the spirits are dismissed', async () => {
    mockedPost.mockResolvedValue(makeResponse())
    render(<App />)

    submit('a\nb\nc')
    await runToVerdict()
    fireEvent.click(screen.getByRole('button', { name: /Dismiss the spirits/i }))

    expect(phase()).toBe('idle')
    expect(screen.queryByLabelText('The ghosts')).toBeNull()
    expect(screen.queryByTestId('planchette-board')).toBeNull()
  })

  it('skips the staged delays when the user prefers reduced motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    mockedPost.mockResolvedValue(makeResponse())
    render(<App />)

    submit('a\nb\nc')
    await advance(10)

    expect(phase()).toBe('verdict')
    expect(speakingCount()).toBe(3)
  })

  it('tells the user when there is no consensus at all', async () => {
    mockedPost.mockResolvedValue(makeResponse({ consensus: null }))
    render(<App />)

    submit('a\nb\nc')
    await runToVerdict()

    expect(screen.getByText(/could not reach a verdict/i)).toBeTruthy()
    expect(screen.queryByTestId('planchette-board')).toBeNull()
  })
})