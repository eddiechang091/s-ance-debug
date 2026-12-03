import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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
    window.localStorage.clear()
    // jsdom cannot play media; behave like a browser that blocks autoplay.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() =>
      Promise.reject(new DOMException('blocked', 'NotAllowedError')),
    )
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  })

  afterEach(() => {
    // Unmount while play/pause are still stubbed (jsdom has no media playback).
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('shows the music toggle and the track credit (task 5.10)', () => {
    render(<App />)
    const toggle = screen.getByRole('button', { name: 'Mute music' })
    // The toggle is not part of the input area.
    const textarea = screen.getByPlaceholderText(/Paste your error trace/i)
    expect(toggle.compareDocumentPosition(textarea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('idle-ghosts').contains(toggle)).toBe(false)
    expect(screen.getByTestId('music-credit').textContent).toBe(
      'Ghost Story \u2014 Kevin MacLeod (incompetech.com), licensed under CC BY 3.0',
    )
  })

  it('runs the séance unchanged while the music is muted', async () => {
    mockedPost.mockResolvedValue(makeResponse())
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Mute music' }))
    expect(screen.getByRole('button', { name: 'Unmute music' })).toBeTruthy()

    submit('a\nb\nc')
    await runToVerdict()
    expect(phase()).toBe('verdict')
    expect(screen.getByText(/Banishing Diff/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Unmute music' })).toBeTruthy()
  })

  it('starts idle with no ghosts, planchette or diff', () => {
    render(<App />)
    expect(phase()).toBe('idle')
    expect(screen.queryByLabelText('The ghosts')).toBeNull()
    expect(screen.queryByTestId('planchette-board')).toBeNull()
    expect(screen.queryByText(/Banishing Diff/i)).toBeNull()
    expect(screen.getByRole('button', { name: /Begin the S.ance/i }).hasAttribute('disabled')).toBe(true)
  })

  it('lets the ghosts wander above the input only while idle (task 5.9)', async () => {
    const pending = deferred<SeanceResponse>()
    mockedPost.mockReturnValue(pending.promise)
    render(<App />)

    const area = screen.getByTestId('idle-ghosts')
    expect(area.getAttribute('data-wander')).toBe('running')
    expect(area.querySelectorAll('[data-wander-ghost]')).toHaveLength(3)
    // The wander layer holds none of the controls, and comes before them in the page.
    const textarea = screen.getByPlaceholderText(/Paste your error trace/i)
    expect(area.contains(textarea)).toBe(false)
    expect(area.querySelectorAll('button')).toHaveLength(0)
    expect(area.compareDocumentPosition(textarea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    submit('TypeError: boom')
    await advance(0)

    expect(phase()).toBe('conjuring')
    expect(screen.getByTestId('idle-ghosts').getAttribute('data-wander')).toBe('stopped')
    // The summoning log is unchanged by the wander.
    expect(screen.getByText('$ seance --summon')).toBeTruthy()
  })

  it('goes conjuring while the request is pending, with the input locked', async () => {
    const pending = deferred<SeanceResponse>()
    mockedPost.mockReturnValue(pending.promise)
    render(<App />)

    submit('TypeError: boom')
    await advance(0)

    expect(phase()).toBe('conjuring')
    // The "Conjuring..." cards are replaced by the summoning log terminal.
    expect(conjuringCount()).toBe(0)
    expect(screen.queryByText(/Conjuring/)).toBeNull()
    expect(screen.getByText('$ seance --summon')).toBeTruthy()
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

  describe('CLI séance (task 5.6)', () => {
    const rowCount = (): number => document.querySelectorAll('article[data-ghost]').length
    const figureIds = (): (string | null)[] =>
      Array.from(document.querySelectorAll('article[data-ghost] svg[data-figure]')).map((s) =>
        s.getAttribute('data-figure'),
      )
    const summonCount = (): number => document.querySelectorAll('[data-summon-line]').length

    it('logs the summoning while waiting for the response, then no figures yet', async () => {
      const pending = deferred<SeanceResponse>()
      mockedPost.mockReturnValue(pending.promise)
      render(<App />)

      submit('TypeError: boom')
      await advance(0)
      expect(summonCount()).toBe(0)

      await advance(500)
      expect(summonCount()).toBe(1)
      await advance(500)
      expect(summonCount()).toBe(2)
      await advance(500)
      expect(summonCount()).toBe(3)
      expect(screen.getByText('summoning the rubber duck... ok')).toBeTruthy()
      expect(rowCount()).toBe(0)
      expect(figureIds()).toEqual([])
    })

    it('keeps the staged reveal timing: 500ms, then 1.2s apart, then a 1.5s debate hold', async () => {
      mockedPost.mockResolvedValue(makeResponse())
      render(<App />)

      submit('a\nb\nc')
      await advance(0)
      await advance(499)
      expect(rowCount()).toBe(0)
      expect(screen.getByText('$ seance --summon')).toBeTruthy()

      await advance(1)
      expect(rowCount()).toBe(1)
      expect(screen.queryByText('$ seance --summon')).toBeNull()
      expect(screen.getByText('$ seance --debug')).toBeTruthy()

      await advance(1199)
      expect(rowCount()).toBe(1)
      await advance(1)
      expect(rowCount()).toBe(2)

      await advance(1199)
      expect(rowCount()).toBe(2)
      await advance(1)
      expect(rowCount()).toBe(3)
      expect(phase()).toBe('debate')

      await advance(1499)
      expect(phase()).toBe('debate')
      await advance(1)
      expect(phase()).toBe('verdict')
    })

    it('renders the debate stage as terminal rows with a figure and prompt per ghost, in order', async () => {
      mockedPost.mockResolvedValue(makeResponse())
      render(<App />)

      submit('a\nb\nc')
      for (let i = 0; i < 200 && phase() !== 'debate'; i++) await advance(100)

      expect(phase()).toBe('debate')
      const terminal = document.querySelector('[data-terminal]') as HTMLElement
      expect(terminal.className).toContain('font-mono')
      expect(figureIds()).toEqual(['sysadmin', 'compiler', 'duck'])
      const rows = Array.from(document.querySelectorAll('article[data-ghost]'))
      expect(rows.map((r) => r.textContent)).toEqual([
        expect.stringContaining('sysadmin>Sysadmin says the port is taken.'),
        expect.stringContaining('compiler>Compiler says undefined access.'),
        expect.stringContaining('duck>Duck asks what you changed.'),
      ])
      // Latest row holds the live cursor.
      expect(rows[2].querySelector('[data-cursor="active"]')).not.toBeNull()
      expect(document.querySelectorAll('[data-cursor="active"]')).toHaveLength(1)
      // Verdict-only things stay hidden during the debate.
      expect(screen.queryByTestId('agreement-strip')).toBeNull()
      expect(screen.queryByTestId('planchette-board')).toBeNull()
    })

    it('shows a silent ghost as a dimmed row in the terminal', async () => {
      const base = makeResponse()
      mockedPost.mockResolvedValue({
        ...base,
        personas: [base.personas[0], { name: 'Compiler', response: null }, base.personas[2]],
      })
      render(<App />)

      submit('a\nb\nc')
      await runToVerdict()

      const row = screen.getByLabelText('The Compiler')
      expect(row.getAttribute('data-state')).toBe('silent')
      expect(row.textContent).toContain('This spirit is silent. The others carry on.')
      expect(figureIds()).toEqual(['sysadmin', 'compiler', 'duck'])
    })

    it('shows the agreement strip in the verdict, between the planchette and the diff', async () => {
      mockedPost.mockResolvedValue(makeResponse())
      render(<App />)

      submit('a\nb\nc')
      await runToVerdict()

      const strip = screen.getByTestId('agreement-strip')
      expect(screen.getByTestId('agreement-summary').textContent).toBe('All three ghosts agree on line 3')
      expect(strip.querySelector('li[data-line="3"]')?.getAttribute('data-unanimous')).toBe('true')

      const board = screen.getByTestId('planchette-board')
      const diff = screen.getByText(/Banishing Diff/i)
      expect(board.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(strip.compareDocumentPosition(diff) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('renders the verdict on a ouija board that holds the pasted error, only at the verdict', async () => {
      mockedPost.mockResolvedValue(makeResponse())
      render(<App />)

      submit('a\nb\nc')
      for (let i = 0; i < 200 && phase() !== 'verdict'; i++) {
        await advance(100)
        if (phase() !== 'verdict') expect(screen.queryByTestId('ouija-board')).toBeNull()
      }

      const board = screen.getByTestId('ouija-board')
      expect(board.querySelectorAll('[data-board-letter]')).toHaveLength(26)
      expect(board.querySelectorAll('[data-board-number]')).toHaveLength(10)
      expect(board.querySelector('[data-board="yes"]')).not.toBeNull()
      expect(board.querySelector('[data-board="goodbye"]')).not.toBeNull()
      // The pasted lines and the planchette sit in the middle of the board.
      expect(board).toContainElement(screen.getByTestId('planchette-board'))
      expect(board).toContainElement(screen.getByTestId('planchette'))
      // Board stays between the debate terminal and the agreement strip.
      const strip = screen.getByTestId('agreement-strip')
      expect(board.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

      await advance(2500)
      expect(screen.getByTestId('planchette-board').getAttribute('data-settled')).toBe('true')
    })

    it('shows no board when the spirits reach no verdict', async () => {
      mockedPost.mockResolvedValue(makeResponse({ consensus: null }))
      render(<App />)

      submit('a\nb\nc')
      await runToVerdict()
      expect(screen.queryByTestId('ouija-board')).toBeNull()
    })

    it('shows a split vote and a silent ghost in the strip', async () => {
      const lines = (suspectLines: number[]) => ({ diagnosis: 'd', suspectLines, fix: 'f' })
      mockedPost.mockResolvedValue(
        makeResponse({
          personas: [
            { name: 'Old Sysadmin', response: lines([2, 3]) },
            { name: 'Compiler', response: null },
            { name: 'Rubber Duck', response: lines([3]) },
          ],
        }),
      )
      render(<App />)

      submit('a\nb\nc')
      await runToVerdict()

      expect(screen.getByTestId('agreement-summary').textContent).toBe('2 of 3 ghosts point at line 3')
      expect(screen.getByTestId('agreement-strip').querySelectorAll('[data-marker]')).toHaveLength(6)
    })

    it('renders no strip when no ghost named a line', async () => {
      const none = { diagnosis: 'd', suspectLines: [], fix: 'f' }
      mockedPost.mockResolvedValue(
        makeResponse({
          personas: [
            { name: 'Old Sysadmin', response: none },
            { name: 'Compiler', response: none },
            { name: 'Rubber Duck', response: none },
          ],
        }),
      )
      render(<App />)

      submit('a\nb\nc')
      await runToVerdict()

      expect(phase()).toBe('verdict')
      expect(screen.queryByTestId('agreement-strip')).toBeNull()
      expect(screen.getByText(/Banishing Diff/i)).toBeTruthy()
    })

    it('removes the terminal and the strip when the spirits are dismissed', async () => {
      mockedPost.mockResolvedValue(makeResponse())
      render(<App />)

      submit('a\nb\nc')
      await runToVerdict()
      expect(screen.getByTestId('agreement-strip')).toBeTruthy()

      fireEvent.click(screen.getByRole('button', { name: /Dismiss the spirits/i }))
      expect(screen.queryByTestId('agreement-strip')).toBeNull()
      expect(document.querySelector('[data-terminal]')).toBeNull()
    })

    it('skips the summoning stagger and shows every row at once under reduced motion', async () => {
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
      expect(rowCount()).toBe(3)
      expect(screen.getByTestId('agreement-strip')).toBeTruthy()
    })
  })

  it('still shows the agreement strip when the synthesis failed but the ghosts named lines', async () => {
    mockedPost.mockResolvedValue(makeResponse({ consensus: null }))
    render(<App />)

    submit('a\nb\nc')
    await runToVerdict()

    expect(screen.getByText(/could not reach a verdict/i)).toBeTruthy()
    expect(screen.getByTestId('agreement-summary').textContent).toBe('All three ghosts agree on line 3')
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