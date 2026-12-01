/**
 * Fallback polish (4.2 follow-up): suspect line from the first stack frame, diff target
 * from that frame's file, and the Python import-name / PyPI-package caveat. These call the
 * exported builders directly, plus the real handler with every model call failing.
 * No network is used.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { samples } from '../src/lib/samples';
import { splitErrorLines } from './prompts';
import { buildFallbackHints, clampSuspectLines, findFirstFrame, findFirstFrameLine } from './seance';

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<void>;

interface Consensus {
  summary: string;
  rootCause: string;
  diff: string;
  suspectLines: number[];
}

function sampleText(id: string): string {
  const found = samples.find((s) => s.id === id);
  if (!found) throw new Error(`sample ${id} missing`);
  return found.error;
}

/** Run the real handler with ./otari.js stubbed so every model call fails. */
async function runSilentSeance(errorText: string): Promise<Consensus> {
  vi.resetModules();
  vi.doMock('./otari.js', () => ({
    callOtari: async () => {
      throw new Error('stubbed model failure');
    },
    extractContent: () => '',
  }));
  const { default: handler } = (await import('./seance')) as { default: Handler };
  let body: { consensus: Consensus } | undefined;
  let code = 0;
  const req = {
    method: 'POST',
    body: { errorText },
    headers: { 'x-forwarded-for': '203.0.113.50' },
    socket: { remoteAddress: '203.0.113.50' },
  } as unknown as VercelRequest;
  const res = {
    status: (c: number) => {
      code = c;
      return {
        json: (payload: { consensus: Consensus }) => {
          body = payload;
        },
      };
    },
  } as unknown as VercelResponse;
  await handler(req, res);
  expect(code).toBe(200);
  if (!body) throw new Error('handler sent no body');
  return body.consensus;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.doUnmock('./otari.js');
  vi.restoreAllMocks();
});

describe('findFirstFrameLine (fix a)', () => {
  it('finds a Node frame with a parenthesised location', () => {
    expect(findFirstFrameLine('TypeError: x\n    at UserList (file:///app/src/UserList.tsx:24:15)')).toBe(2);
  });

  it('finds a Node frame with a bare location', () => {
    expect(findFirstFrameLine('Error: x\n    at /srv/app/index.js:10:5')).toBe(2);
  });

  it('finds a Python frame', () => {
    expect(findFirstFrameLine('Traceback (most recent call last):\n  File "/app/server.py", line 12, in <module>')).toBe(2);
  });

  it('accepts tabs and no indentation before the frame marker', () => {
    expect(findFirstFrameLine('Error: x\n\tat f (a.js:1:1)')).toBe(2);
    expect(findFirstFrameLine('Error: x\nat f (a.js:1:1)')).toBe(2);
    expect(findFirstFrameLine('Traceback\nFile "a.py", line 3, in f')).toBe(2);
  });

  it('numbers lines like splitErrorLines for CRLF, CR and LF breaks', () => {
    const frame = '    at f (src/a.ts:1:1)';
    for (const sep of ['\r\n', '\r', '\n']) {
      const text = ['Error: x', 'context', frame].join(sep);
      expect(findFirstFrameLine(text), JSON.stringify(sep)).toBe(3);
      expect(splitErrorLines(text)[2]).toBe(frame);
    }
  });

  it('numbers mixed line breaks with the same rule as splitErrorLines', () => {
    const text = 'Error: x\r\n\r\n\n\r    at f (src/a.ts:1:1)';
    const expected = splitErrorLines(text).findIndex((l) => l.trimStart().startsWith('at ')) + 1;
    expect(expected).toBe(5);
    expect(findFirstFrameLine(text)).toBe(expected);
  });

  it('prefers the first user-code frame over earlier node_modules frames', () => {
    const text = [
      'Error: x',
      '    at wrap (/app/node_modules/lib/index.js:5:1)',
      '    at run (/app/src/run.ts:7:3)',
      '    at later (/app/src/later.ts:9:3)',
    ].join('\n');
    expect(findFirstFrameLine(text)).toBe(3);
  });

  it('skips Node internals (internal/ and node: paths) in favour of user code', () => {
    const text = [
      'Error: x',
      '    at a (internal/timers.js:168:40)',
      '    at b (node:internal/process/task_queues:95:5)',
      '    at c (/app/src/c.js:2:2)',
    ].join('\n');
    expect(findFirstFrameLine(text)).toBe(4);
  });

  it('treats a user directory named internal as user code', () => {
    expect(findFirstFrameLine('Error: x\n    at db (/app/src/internal/db.ts:2:2)')).toBe(2);
  });

  it('skips Python site-packages in favour of user code', () => {
    const text = [
      'Traceback (most recent call last):',
      '  File "/usr/lib/python3/site-packages/flask/app.py", line 1, in wsgi',
      '  File "/app/main.py", line 4, in <module>',
    ].join('\n');
    expect(findFirstFrameLine(text)).toBe(3);
  });

  it('falls back to the first frame when every frame is a dependency or internal', () => {
    const text = [
      'Error: x',
      '    at a (/app/node_modules/x/a.js:1:1)',
      '    at b (node:internal/b:2:2)',
    ].join('\n');
    expect(findFirstFrameLine(text)).toBe(2);
  });

  it('returns null when there is no frame', () => {
    expect(findFirstFrameLine('KaboomError: something else')).toBeNull();
    expect(findFirstFrameLine('')).toBeNull();
  });

  it('does not read prose that starts with "at" as a frame', () => {
    expect(findFirstFrameLine('Error: x\nat the end of the day this failed')).toBeNull();
    expect(findFirstFrameLine('Error: x\nFile a was not found')).toBeNull();
  });

  it('findFirstFrame returns the line number and the frame text', () => {
    expect(findFirstFrame('E\n  at f (a.js:1:1)')).toEqual({ lineNumber: 2, text: '  at f (a.js:1:1)' });
  });
});

describe('fallback suspectLines (fix a)', () => {
  it('React sample: the first frame, line 2', () => {
    expect(buildFallbackHints(sampleText('react-undefined')).suspectLines).toEqual([2]);
  });

  it('Python sample: the first File frame, line 2', () => {
    expect(buildFallbackHints(sampleText('python-modulenotfound')).suspectLines).toEqual([2]);
  });

  it('EADDRINUSE sample keeps line 1 even though it has Node internal frames', () => {
    expect(findFirstFrameLine(sampleText('eaddrinuse'))).toBe(2);
    expect(buildFallbackHints(sampleText('eaddrinuse')).suspectLines).toEqual([1]);
  });

  it('keeps line 1 for the Cannot-read and ModuleNotFound hints when there is no frame', () => {
    expect(buildFallbackHints("Cannot read properties of undefined (reading 'x')").suspectLines).toEqual([1]);
    expect(buildFallbackHints("ModuleNotFoundError: No module named 'x'").suspectLines).toEqual([1]);
  });

  it('keeps line 1 for the generic hint', () => {
    expect(buildFallbackHints('KaboomError\n    at f (a.js:1:1)').suspectLines).toEqual([1]);
  });

  it('the value is always valid under clampSuspectLines', () => {
    for (const id of ['react-undefined', 'python-modulenotfound', 'eaddrinuse']) {
      const text = sampleText(id);
      const { suspectLines } = buildFallbackHints(text);
      expect(clampSuspectLines(suspectLines, splitErrorLines(text).length)).toEqual(suspectLines);
    }
  });
});

describe('handler: suspectLines when every persona fails (fix a)', () => {
  it('React sample answers [2]', async () => {
    expect((await runSilentSeance(sampleText('react-undefined'))).suspectLines).toEqual([2]);
  });

  it('Python sample answers [2]', async () => {
    expect((await runSilentSeance(sampleText('python-modulenotfound'))).suspectLines).toEqual([2]);
  });

  it('EADDRINUSE sample answers [1]', async () => {
    expect((await runSilentSeance(sampleText('eaddrinuse'))).suspectLines).toEqual([1]);
  });

  it('a CRLF paste is numbered the same way', async () => {
    const text = sampleText('react-undefined').replace(/\n/g, '\r\n');
    expect((await runSilentSeance(text)).suspectLines).toEqual([2]);
  });

  it('a frame cut off by the 8,000 character truncation is numbered in the truncated text', async () => {
    const text = `${'x'.repeat(8100)}\nTypeError: Cannot read properties of undefined (reading 'a')\n    at f (src/a.ts:1:1)`;
    const kept = text.slice(-8000);
    const expected = splitErrorLines(kept).findIndex((l) => l.startsWith('    at ')) + 1;
    expect(expected).toBe(3);
    expect((await runSilentSeance(text)).suspectLines).toEqual([expected]);
  });
});
