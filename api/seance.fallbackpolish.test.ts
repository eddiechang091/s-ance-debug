/**
 * Fallback polish (4.2 follow-up): suspect line from the first stack frame, diff target
 * from that frame's file, and the Python import-name / PyPI-package caveat. These call the
 * exported builders directly, plus the real handler with every model call failing.
 * No network is used.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { samples } from '../src/lib/samples';
import { splitErrorLines } from './prompts';
import { buildFallbackHints, clampSuspectLines, findFirstFrame, findFirstFrameLine, isValidDiff } from './seance';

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

  it('findFirstFrame returns the line number, the frame text and the file', () => {
    expect(findFirstFrame('E\n  at f (a.js:1:1)')).toEqual({ lineNumber: 2, text: '  at f (a.js:1:1)', file: 'a.js' });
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

/** Every `@@ -a,b +c,d @@` header must match the lines that follow it. */
function expectHunkCountsMatchBody(diff: string): void {
  const lines = diff.split('\n');
  const headerAt = lines.findIndex((l) => l.startsWith('@@ '));
  const m = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(lines[headerAt] ?? '');
  expect(m, `malformed hunk header: ${lines[headerAt]}`).not.toBeNull();
  const body = lines.slice(headerAt + 1);
  expect(body.every((l) => /^[ +-]/.test(l))).toBe(true);
  expect(Number(m![2])).toBe(body.filter((l) => l.startsWith(' ') || l.startsWith('-')).length);
  expect(Number(m![4])).toBe(body.filter((l) => l.startsWith(' ') || l.startsWith('+')).length);
}

/** The `--- ` and `+++ ` header lines of a diff. */
function headers(diff: string): [string, string] {
  const lines = diff.split('\n');
  return [lines[0], lines[1]];
}

const READING_MAP = "TypeError: Cannot read properties of undefined (reading 'map')";

describe('fallback diff target from the first frame (fix b)', () => {
  const targetOf = (frames: string[]): [string, string] =>
    headers(buildFallbackHints([READING_MAP, ...frames].join('\n')).diff);

  it('React sample: targets src/components/UserList.tsx, not code.js', () => {
    const { diff } = buildFallbackHints(sampleText('react-undefined'));
    expect(headers(diff)).toEqual(['--- a/src/components/UserList.tsx', '+++ b/src/components/UserList.tsx']);
    expect(diff).not.toContain('code.js');
    expectHunkCountsMatchBody(diff);
    expect(isValidDiff(diff)).toBe(true);
  });

  it('keeps the template lines unchanged', () => {
    const { diff } = buildFallbackHints(sampleText('react-undefined'));
    expect(diff.split('\n').slice(3)).toEqual([
      '-const value = obj.map;',
      '+const value = obj?.map; // or check if (obj) first',
    ]);
  });

  it('drops the file:// scheme and a leading /app/', () => {
    expect(findFirstFrame('E\n    at f (file:///app/src/a.tsx:24:15)')?.file).toBe('src/a.tsx');
  });

  it('drops the scheme and the leading slash of other absolute paths', () => {
    expect(findFirstFrame('E\n    at f (file:///srv/site/src/a.ts:1:1)')?.file).toBe('srv/site/src/a.ts');
    expect(findFirstFrame('E\n    at f (/home/me/proj/src/a.ts:1:1)')?.file).toBe('home/me/proj/src/a.ts');
  });

  it('keeps a relative app/ directory (only the absolute /app/ workdir is dropped)', () => {
    expect(findFirstFrame('E\n    at Page (app/page.tsx:3:1)')?.file).toBe('app/page.tsx');
  });

  it('removes the :line:col suffix and a ./ prefix', () => {
    expect(findFirstFrame('E\n    at f (./src/a.js:10:5)')?.file).toBe('src/a.js');
    expect(findFirstFrame('E\n    at ./src/a.js:10:5')?.file).toBe('src/a.js');
  });

  it('turns a Windows drive path into forward slashes without the drive', () => {
    expect(findFirstFrame('E\n    at f (C:\\proj\\src\\a.ts:3:1)')?.file).toBe('proj/src/a.ts');
    expect(findFirstFrame('E\n    at f (file:///C:/proj/src/a.ts:3:1)')?.file).toBe('proj/src/a.ts');
    expect(findFirstFrame('Traceback\n  File "C:\\Users\\Me\\proj\\main.py", line 4, in <module>')?.file).toBe(
      'Users/Me/proj/main.py'
    );
  });

  it('takes the path from an http(s) frame without the host', () => {
    expect(findFirstFrame('E\n    at f (http://localhost:5173/src/App.tsx:10:5)')?.file).toBe('src/App.tsx');
  });

  it('drops .. and . segments so the target cannot leave the project', () => {
    expect(findFirstFrame('E\n    at f (../../etc/a.js:1:1)')?.file).toBe('etc/a.js');
    expect(targetOf(['    at f (/app/../../x/a.js:1:1)'])[0]).toBe('--- a/x/a.js');
  });

  it('reads the Python frame path', () => {
    expect(findFirstFrame('Traceback\n  File "/app/server.py", line 12, in <module>')?.file).toBe('server.py');
  });

  it('is not fooled by a function name that ends like a file extension', () => {
    expect(findFirstFrame('E\n    at Object.go (/app/src/a.js:1:1)')?.file).toBe('src/a.js');
  });

  it.each(['x.jsx', 'x.tsx', 'x.ts', 'src/deep/dir/Widget.jsx'])('keeps the full extension of %s (4.1 anchor)', (name) => {
    expect(targetOf([`    at f (/app/${name}:1:1)`])).toEqual([`--- a/${name}`, `+++ b/${name}`]);
  });

  it.each(['x.json', 'x.jsonc', 'x.tsconfig', 'x.ts.map', 'x.jsx-old', 'x.javascript'])(
    'does not truncate %s into a shorter extension: code.txt',
    (name) => {
      expect(targetOf([`    at f (/app/${name}:1:1)`])).toEqual(['--- a/code.txt', '+++ b/code.txt']);
    }
  );

  it('uses code.txt when there is no frame at all', () => {
    expect(headers(buildFallbackHints(READING_MAP).diff)).toEqual(['--- a/code.txt', '+++ b/code.txt']);
  });

  it('uses code.txt when the frame names no file', () => {
    expect(targetOf(['    at f (<anonymous>)'])).toEqual(['--- a/code.txt', '+++ b/code.txt']);
    expect(targetOf(['    at new Promise (<anonymous>)'])).toEqual(['--- a/code.txt', '+++ b/code.txt']);
  });

  it('prefers the first user-code frame over node_modules frames', () => {
    const frames = [
      '    at a (file:///app/node_modules/react/dist/react.js:1:1)',
      '    at b (file:///app/node_modules/react-dom/dist/react-dom.js:2:2)',
      '    at Page (file:///app/src/Page.tsx:9:9)',
    ];
    expect(targetOf(frames)).toEqual(['--- a/src/Page.tsx', '+++ b/src/Page.tsx']);
    const hint = buildFallbackHints([READING_MAP, ...frames].join('\n'));
    expect(hint.suspectLines).toEqual([4]);
  });

  it('falls back to the first frame when every frame is in node_modules', () => {
    const frames = [
      '    at a (file:///app/node_modules/react/dist/react.js:1:1)',
      '    at b (file:///app/node_modules/react-dom/dist/react-dom.js:2:2)',
    ];
    expect(targetOf(frames)).toEqual([
      '--- a/node_modules/react/dist/react.js',
      '+++ b/node_modules/react/dist/react.js',
    ]);
    expect(buildFallbackHints([READING_MAP, ...frames].join('\n')).suspectLines).toEqual([2]);
  });

  it('suspect line and diff target come from the same frame', () => {
    const text = [
      READING_MAP,
      '    at x (/app/node_modules/a/b.js:1:1)',
      '    at user (/app/src/user.ts:5:5)',
      '    at other (/app/src/other.ts:6:6)',
    ].join('\n');
    const hint = buildFallbackHints(text);
    expect(hint.suspectLines).toEqual([3]);
    expect(headers(hint.diff)[0]).toBe('--- a/src/user.ts');
    expect(splitErrorLines(text)[hint.suspectLines[0] - 1]).toContain('src/user.ts');
  });

  it('never emits file:// URLs, drives, backslashes or a leading slash in the headers', () => {
    for (const frame of [
      '    at f (file:///app/src/a.tsx:1:1)',
      '    at f (C:\\proj\\a.ts:1:1)',
      '    at f (/abs/a.js:1:1)',
      '    at f (file:///C:/p/a.rb:1:1)',
    ]) {
      const [oldHeader, newHeader] = targetOf([frame]);
      for (const header of [oldHeader.slice(4), newHeader.slice(4)]) {
        expect(header, frame).toMatch(/^[ab]\/[^/\\:]/);
        expect(header, frame).not.toMatch(/file:|\\|^[ab]\/\/|:/);
      }
    }
  });

  it('leaves the EADDRINUSE and ModuleNotFoundError targets alone', () => {
    expect(headers(buildFallbackHints(sampleText('eaddrinuse')).diff)).toEqual(['--- a/server.js', '+++ b/server.js']);
    expect(headers(buildFallbackHints(sampleText('python-modulenotfound')).diff)).toEqual([
      '--- /dev/null',
      '+++ b/requirements.txt',
    ]);
  });

  it('handler: the React sample answers a diff for src/components/UserList.tsx', async () => {
    const consensus = await runSilentSeance(sampleText('react-undefined'));
    expect(headers(consensus.diff)).toEqual(['--- a/src/components/UserList.tsx', '+++ b/src/components/UserList.tsx']);
    expect(consensus.suspectLines).toEqual([2]);
    expect(isValidDiff(consensus.diff)).toBe(true);
  });
});

function gitAvailable(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!gitAvailable())('fallback diffs pass `git apply --check` (fix b)', () => {
  let dir = '';

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'seance-polish-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Write `files` (LF, UTF-8, no BOM) and the patch, then run `git apply --check`. */
  function check(diff: string, files: Record<string, string>): { ok: boolean; output: string } {
    for (const [name, content] of Object.entries(files)) {
      const target = join(dir, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, { encoding: 'utf8' });
    }
    const patchPath = join(dir, 'seance-fix.patch');
    writeFileSync(patchPath, diff.endsWith('\n') ? diff : `${diff}\n`, { encoding: 'utf8' });
    try {
      execFileSync('git', ['apply', '--check', patchPath], { cwd: dir, stdio: 'pipe' });
      return { ok: true, output: '' };
    } catch (error) {
      return { ok: false, output: (error as { stderr?: Buffer }).stderr?.toString() ?? String(error) };
    }
  }

  it('React sample diff applies to src/components/UserList.tsx with the matching line', () => {
    const { diff } = buildFallbackHints(sampleText('react-undefined'));
    const result = check(diff, { 'src/components/UserList.tsx': 'const value = obj.map;\n' });
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });

  it('the old code.js target would not apply to the real file (control)', () => {
    const { diff } = buildFallbackHints(sampleText('react-undefined'));
    const result = check(diff.replace(/src\/components\/UserList\.tsx/g, 'code.js'), {
      'src/components/UserList.tsx': 'const value = obj.map;\n',
    });
    expect(result.ok).toBe(false);
  });

  it('a diff for a Windows-path frame applies at the normalised path', () => {
    const { diff } = buildFallbackHints(`${READING_MAP}\n    at f (C:\\proj\\src\\a.ts:3:1)`);
    const result = check(diff, { 'proj/src/a.ts': 'const value = obj.map;\n' });
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });
});
