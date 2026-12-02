/**
 * Whitespace repair for the model's synthesis diff.
 *
 * Production bug (Dec 2): the Python sample produced
 *
 *   @@ -9,1 +9,1 @@
 *   - from database import query_users
 *   + from app.database import query_users
 *
 * with ONE spurious space after each `-` / `+` marker. The hunk counts were right, so the
 * count repair and the shippable gate passed it, but `patch` could not find the removed line.
 *
 * normalizeDiffWhitespace uses the pasted error text as evidence and must not touch real
 * indentation. The patch tests run GNU `patch --dry-run -p1` and are skipped when `patch`
 * is not installed. No network is used.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { samples } from '../src/lib/samples';
import {
  hasConsistentHunkCounts,
  isShippableDiff,
  normalizeDiffWhitespace,
  repairDiff,
  repairHunkCounts,
} from './seance';

const lf = (...lines: string[]): string => lines.join('\n');

function sampleText(id: string): string {
  const sample = samples.find((s) => s.id === id);
  if (sample === undefined) throw new Error(`no sample ${id}`);
  return sample.error;
}

const PYTHON_ERROR = sampleText('python-modulenotfound');
const REACT_ERROR = sampleText('react-undefined');

// ---------------------------------------------------------------------------
// GNU patch, the validator for this fix
// ---------------------------------------------------------------------------

/** `patch` from PATH, or the copy that ships with Git for Windows. Null when there is none. */
function findPatch(): string | null {
  const candidates = ['patch'];
  try {
    const execPath = execFileSync('git', ['--exec-path'], { stdio: 'pipe' }).toString().trim();
    candidates.push(join(execPath, '..', '..', '..', 'usr', 'bin', 'patch.exe'));
  } catch {
    // no git: PATH only
  }
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' });
      return candidate;
    } catch {
      // try the next one
    }
  }
  return null;
}

const PATCH = findPatch();

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'seance-ws-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Write `files`, then run `patch --dry-run -p1` with `diff` as the patch. */
function dryRun(diff: string, files: Record<string, string>): { ok: boolean; output: string } {
  for (const [name, content] of Object.entries(files)) {
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, { encoding: 'utf8' });
  }
  const patchPath = join(dir, 'seance-fix.patch');
  // Same as the UI download: LF endings and a trailing newline.
  writeFileSync(patchPath, diff.endsWith('\n') ? diff : `${diff}\n`, { encoding: 'utf8' });
  try {
    const out = execFileSync(PATCH as string, ['--dry-run', '-p1', '-i', patchPath], { cwd: dir, stdio: 'pipe' });
    return { ok: true, output: out.toString() };
  } catch (error) {
    const e = error as { stdout?: Buffer; stderr?: Buffer };
    return { ok: false, output: `${e.stdout?.toString() ?? ''}${e.stderr?.toString() ?? ''}` };
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** The exact production diff (122 bytes): one spurious space after `-` and `+`. */
const PY_SPURIOUS = lf(
  '--- a/server.py',
  '+++ b/server.py',
  '@@ -9,1 +9,1 @@',
  '- from database import query_users',
  '+ from app.database import query_users',
  ''
);

const PY_CLEAN = lf(
  '--- a/server.py',
  '+++ b/server.py',
  '@@ -9,1 +9,1 @@',
  '-from database import query_users',
  '+from app.database import query_users',
  ''
);

/** server.py reconstructed so that line 9 is the top-level import. */
const SERVER_PY = `${[
  'import os',
  'import sys',
  '',
  'from flask import Flask',
  '',
  'app = Flask(__name__)',
  '',
  '# data layer',
  'from database import query_users',
  '',
  'def main():',
  '    users = query_users()',
  '    print(users)',
].join('\n')}\n`;

/**
 * The React sample's clean hunk: `@@ -18,13 +18,17 @@` (11 context + 2 removed, 11 context + 6 added)
 * with real JSX indentation on every changed line.
 */
const REACT_CLEAN = lf(
  '--- a/src/components/UserList.tsx',
  '+++ b/src/components/UserList.tsx',
  '@@ -18,13 +18,17 @@',
  ' import { useEffect, useState } from "react";',
  ' ',
  ' export function UserList() {',
  '   const [data, setData] = useState<{ users: User[] } | undefined>();',
  ' ',
  '   useEffect(() => {',
  '-    const { users } = data;',
  '-      {users.map((user) => <li key={user.id}>{user.name}</li>)}',
  '+  if (!data || !Array.isArray(data.users)) {',
  '+    return <p>No users yet.</p>;',
  '+  }',
  '+  const { users } = data;',
  '+      {users.map((user) => (',
  '+        <li key={user.id}>{user.name}</li>',
  '   }, []);',
  ' ',
  '   return (',
  '   );',
  ' }',
  ''
);

const REACT_FILE = `${[
  'import { useEffect, useState } from "react";',
  '',
  'export function UserList() {',
  '  const [data, setData] = useState<{ users: User[] } | undefined>();',
  '',
  '  useEffect(() => {',
  '    const { users } = data;',
  '      {users.map((user) => <li key={user.id}>{user.name}</li>)}',
  '  }, []);',
  '',
  '  return (',
  '  );',
  '}',
].join('\n')}\n`;

// ---------------------------------------------------------------------------
// (a) Python top-level import with a spurious space
// ---------------------------------------------------------------------------

describe('(a) a Python top-level import with a spurious space', () => {
  it('strips the one space from the removed and the added line, and nothing else', () => {
    const fixed = normalizeDiffWhitespace(PY_SPURIOUS, PYTHON_ERROR);
    expect(fixed).toBe(PY_CLEAN);
    expect(fixed.split('\n').filter((l, i) => l !== PY_SPURIOUS.split('\n')[i])).toEqual([
      '-from database import query_users',
      '+from app.database import query_users',
    ]);
  });

  it('reproduces the 122-byte production patch, and the fix is 2 bytes shorter', () => {
    expect(Buffer.byteLength(PY_SPURIOUS)).toBe(122);
    expect(Buffer.byteLength(normalizeDiffWhitespace(PY_SPURIOUS, PYTHON_ERROR))).toBe(120);
  });

  it.skipIf(PATCH === null)('the broken patch FAILS patch --dry-run and the normalized one PASSES', () => {
    const before = dryRun(PY_SPURIOUS, { 'server.py': SERVER_PY });
    expect(before.ok).toBe(false);
    expect(before.output).toContain('FAILED');

    const after = dryRun(normalizeDiffWhitespace(PY_SPURIOUS, PYTHON_ERROR), { 'server.py': SERVER_PY });
    expect(after.output).not.toContain('FAILED');
    expect(after.ok).toBe(true);
  });

  it('works when the removed line is only in the pytest-style block (2-space paste)', () => {
    const error = ['/app/server.py:12: in <module>', '  from database import query_users'].join('\n');
    expect(normalizeDiffWhitespace(PY_SPURIOUS, error)).toBe(PY_CLEAN);
  });

  it('strips every changed line of a multi-line hunk, including blank added lines', () => {
    const spurious = lf(
      '--- a/server.py',
      '+++ b/server.py',
      '@@ -9,2 +9,3 @@',
      '- from database import query_users',
      '- import sqlite3',
      '+ from app.database import query_users',
      '+',
      '+ import sqlite3',
      ''
    );
    const error = [PYTHON_ERROR, '    import sqlite3'].join('\n');
    expect(normalizeDiffWhitespace(spurious, error)).toBe(
      lf(
        '--- a/server.py',
        '+++ b/server.py',
        '@@ -9,2 +9,3 @@',
        '-from database import query_users',
        '-import sqlite3',
        '+from app.database import query_users',
        '+',
        '+import sqlite3',
        ''
      )
    );
  });

  it('also fixes an indented body line that carries the spurious space (5 spaces become 4)', () => {
    const error = 'Traceback (most recent call last):\n  File "/app/s.py", line 3, in f\n    result = compute()\nNameError: x';
    const spurious = lf('--- a/s.py', '+++ b/s.py', '@@ -3,1 +3,1 @@', '-     result = compute()', '+     result = compute(1)', '');
    expect(normalizeDiffWhitespace(spurious, error)).toBe(
      lf('--- a/s.py', '+++ b/s.py', '@@ -3,1 +3,1 @@', '-    result = compute()', '+    result = compute(1)', '')
    );
  });
});

// ---------------------------------------------------------------------------
// (b) real JSX indentation, (c) real Python body indentation
// ---------------------------------------------------------------------------

describe('(b) a React JSX line with real indentation is unchanged', () => {
  it('leaves the React sample hunk byte for byte', () => {
    expect(normalizeDiffWhitespace(REACT_CLEAN, REACT_ERROR)).toBe(REACT_CLEAN);
    expect(repairDiff(REACT_CLEAN, REACT_ERROR)).toBe(REACT_CLEAN);
  });

  it('keeps the @@ -18,13 +18,17 @@ hunk valid and shippable', () => {
    expect(REACT_CLEAN).toContain('@@ -18,13 +18,17 @@');
    expect(hasConsistentHunkCounts(REACT_CLEAN)).toBe(true);
    expect(isShippableDiff(repairDiff(REACT_CLEAN, REACT_ERROR))).toBe(true);
  });

  it.skipIf(PATCH === null)('still applies with patch --dry-run', () => {
    const result = dryRun(repairDiff(REACT_CLEAN, REACT_ERROR), { 'src/components/UserList.tsx': REACT_FILE });
    expect(result.output).not.toContain('FAILED');
    expect(result.ok).toBe(true);
  });

  it('leaves a JSX line alone even when the pasted text contains that same line (indent matches)', () => {
    const error = [REACT_ERROR, '      {users.map((user) => <li key={user.id}>{user.name}</li>)}'].join('\n');
    expect(normalizeDiffWhitespace(REACT_CLEAN, error)).toBe(REACT_CLEAN);
  });

  it('leaves 4-space JSX indentation alone when the paste shows the line at the same depth', () => {
    const error = 'SyntaxError: unexpected token\n    <li key={user.id}>{user.name}</li>';
    const diff = lf('--- a/a.tsx', '+++ b/a.tsx', '@@ -5,1 +5,1 @@', '-    <li key={user.id}>{user.name}</li>', '+    <li key={user.id}>{user.title}</li>', '');
    expect(normalizeDiffWhitespace(diff, error)).toBe(diff);
  });
});

describe('(c) a Python function-body line with real 4-space indentation is unchanged', () => {
  const body = lf(
    '--- a/server.py',
    '+++ b/server.py',
    '@@ -12,1 +12,1 @@',
    '-    users = query_users()',
    '+    users = query_users(limit=10)',
    ''
  );

  it('is not touched when the traceback shows that line', () => {
    const error = 'Traceback (most recent call last):\n  File "/app/server.py", line 12, in main\n    users = query_users()\nTypeError: x';
    expect(normalizeDiffWhitespace(body, error)).toBe(body);
    expect(repairDiff(body, error)).toBe(body);
  });

  it.skipIf(PATCH === null)('still applies with patch --dry-run', () => {
    const error = 'Traceback (most recent call last):\n  File "/app/server.py", line 12, in main\n    users = query_users()\nTypeError: x';
    const result = dryRun(repairDiff(body, error), {
      'server.py': `${Array.from({ length: 11 }, (_, i) => `# ${i + 1}`).join('\n')}\n    users = query_users()\n`,
    });
    expect(result.output).not.toContain('FAILED');
    expect(result.ok).toBe(true);
  });

  it('is not mistaken for the top-level import when both appear in one hunk', () => {
    const mixed = lf(
      '--- a/server.py',
      '+++ b/server.py',
      '@@ -9,3 +9,3 @@',
      '-from database import query_users',
      '-    users = query_users()',
      '+from app.database import query_users',
      '+    users = query_users(limit=10)',
      ''
    );
    const error = [PYTHON_ERROR, '    users = query_users()'].join('\n');
    // A removed line already sits at an allowed indent, so the hunk is not rewritten.
    expect(normalizeDiffWhitespace(mixed, error)).toBe(mixed);
  });
});

// ---------------------------------------------------------------------------
// (d) hunk counts, (e) clean diffs
// ---------------------------------------------------------------------------

describe('(d) hunk counts are still correct after normalization', () => {
  it('keeps the counts of the Python fix at 1/1 and consistent', () => {
    const fixed = repairDiff(PY_SPURIOUS, PYTHON_ERROR);
    expect(fixed).toContain('@@ -9,1 +9,1 @@');
    expect(hasConsistentHunkCounts(fixed)).toBe(true);
    expect(isShippableDiff(fixed)).toBe(true);
  });

  it('does not change a single header line', () => {
    const headers = (d: string): string[] => d.split('\n').filter((l) => l.startsWith('@@') || /^(---|\+\+\+) [ab/]/.test(l));
    expect(headers(normalizeDiffWhitespace(PY_SPURIOUS, PYTHON_ERROR))).toEqual(headers(PY_SPURIOUS));
  });

  it('repairs the whitespace and the counts together when both are wrong', () => {
    const bothWrong = lf(
      '--- a/server.py',
      '+++ b/server.py',
      '@@ -9,4 +9,7 @@',
      '- from database import query_users',
      '+ from app.database import query_users',
      ''
    );
    expect(hasConsistentHunkCounts(bothWrong)).toBe(false);
    const fixed = repairDiff(bothWrong, PYTHON_ERROR);
    expect(fixed).toBe(PY_CLEAN);
    expect(isShippableDiff(fixed)).toBe(true);
  });

  it('is order independent: counts repair first gives the same result', () => {
    expect(normalizeDiffWhitespace(repairHunkCounts(PY_SPURIOUS), PYTHON_ERROR)).toBe(
      repairDiff(PY_SPURIOUS, PYTHON_ERROR)
    );
  });
});

describe('(e) a diff that is already clean is unchanged', () => {
  it('returns the clean Python diff byte for byte', () => {
    expect(normalizeDiffWhitespace(PY_CLEAN, PYTHON_ERROR)).toBe(PY_CLEAN);
    expect(repairDiff(PY_CLEAN, PYTHON_ERROR)).toBe(PY_CLEAN);
  });

  it('is idempotent', () => {
    const once = normalizeDiffWhitespace(PY_SPURIOUS, PYTHON_ERROR);
    expect(normalizeDiffWhitespace(once, PYTHON_ERROR)).toBe(once);
  });

  it('returns every sample fallback diff unchanged', async () => {
    const { buildFallbackHints } = await import('./seance');
    for (const sample of samples) {
      const { diff } = buildFallbackHints(sample.error);
      expect(normalizeDiffWhitespace(diff, sample.error)).toBe(diff);
    }
  });
});

// ---------------------------------------------------------------------------
// Guards: when the evidence is not there, do nothing
// ---------------------------------------------------------------------------

describe('guards', () => {
  it('does nothing when the removed line is not in the pasted text (no evidence)', () => {
    expect(normalizeDiffWhitespace(PY_SPURIOUS, 'Some unrelated error\n    at foo (a.js:1:1)')).toBe(PY_SPURIOUS);
  });

  it('does nothing for a removed line that is too short to be evidence', () => {
    const diff = lf('--- a/a.js', '+++ b/a.js', '@@ -3,1 +3,1 @@', '- }', '+ })', '');
    expect(normalizeDiffWhitespace(diff, 'Error\n}\n')).toBe(diff);
  });

  it('does nothing when any changed line lacks the leading space (not a systematic habit)', () => {
    const diff = lf('--- a/server.py', '+++ b/server.py', '@@ -9,1 +9,2 @@', '- from database import query_users', '+from app.database import query_users', '+ import os', '');
    expect(normalizeDiffWhitespace(diff, PYTHON_ERROR)).toBe(diff);
  });

  it('does nothing when the removed line starts with a tab', () => {
    const diff = lf('--- a/server.py', '+++ b/server.py', '@@ -9,1 +9,1 @@', '-\tfrom database import query_users', '+\tfrom app.database import query_users', '');
    expect(normalizeDiffWhitespace(diff, PYTHON_ERROR)).toBe(diff);
  });

  it('leaves context lines alone, even ones that start with extra spaces', () => {
    const diff = lf(
      '--- a/server.py',
      '+++ b/server.py',
      '@@ -8,3 +8,3 @@',
      '  # data layer',
      '- from database import query_users',
      '+ from app.database import query_users',
      ' ',
      ''
    );
    expect(normalizeDiffWhitespace(diff, PYTHON_ERROR)).toBe(
      lf(
        '--- a/server.py',
        '+++ b/server.py',
        '@@ -8,3 +8,3 @@',
        '  # data layer',
        '-from database import query_users',
        '+from app.database import query_users',
        ' ',
        ''
      )
    );
  });

  it('rewrites only the hunk with the evidence in a multi-file diff', () => {
    const other = lf('--- a/other.py', '+++ b/other.py', '@@ -1,1 +1,1 @@', '- unrelated_thing = 1', '+ unrelated_thing = 2', '');
    const both = PY_SPURIOUS + other;
    expect(normalizeDiffWhitespace(both, PYTHON_ERROR)).toBe(PY_CLEAN + other);
  });

  it('keeps CRLF line breaks and a missing trailing newline', () => {
    const crlf = PY_SPURIOUS.replace(/\n/g, '\r\n');
    expect(normalizeDiffWhitespace(crlf, PYTHON_ERROR)).toBe(PY_CLEAN.replace(/\n/g, '\r\n'));
    const noEol = PY_SPURIOUS.trimEnd();
    expect(normalizeDiffWhitespace(noEol, PYTHON_ERROR)).toBe(PY_CLEAN.trimEnd());
  });

  it('never throws on odd input', () => {
    for (const diff of ['', 'not a diff', '@@ -x @@', '--- a/x\n+++ b/x\n']) {
      expect(normalizeDiffWhitespace(diff, PYTHON_ERROR)).toBe(diff);
    }
    expect(normalizeDiffWhitespace(PY_SPURIOUS, '')).toBe(PY_SPURIOUS);
    expect(normalizeDiffWhitespace(undefined as unknown as string, PYTHON_ERROR)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The real handler, with the LLM stubbed at the Otari call boundary
// ---------------------------------------------------------------------------

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<void>;

const PERSONA = {
  diagnosis: 'The module database is not installed or not on the import path.',
  suspectLines: [3],
  fix: 'Import it from the app package.',
};

async function postSeance(errorText: string, synthesisDiff: string): Promise<{ diff: string; summary: string }> {
  vi.resetModules();
  vi.doMock('./otari.js', () => ({
    callOtari: async (messages: Array<{ content: string }>) => {
      const prompt = messages[0].content;
      const content = prompt.includes('Three ghosts diagnosed this error')
        ? JSON.stringify({ summary: 'Import from the app package.', rootCause: 'Wrong import path.', diff: synthesisDiff, suspectLines: [3] })
        : JSON.stringify(PERSONA);
      return { choices: [{ message: { role: 'assistant', content } }] };
    },
    extractContent: (r: { choices: Array<{ message: { content: string } }> }) => r.choices[0].message.content,
  }));
  const { default: handler } = (await import('./seance')) as { default: Handler };

  let body: { consensus: { diff: string; summary: string } } | undefined;
  const req = {
    method: 'POST',
    body: { errorText },
    headers: { 'x-forwarded-for': '203.0.113.77' },
    socket: { remoteAddress: '203.0.113.77' },
  } as unknown as VercelRequest;
  const res = {
    status: () => ({
      json: (payload: typeof body) => {
        body = payload;
      },
    }),
  } as unknown as VercelResponse;
  await handler(req, res);
  if (body === undefined) throw new Error('handler sent no body');
  return body.consensus;
}

describe('handler: the Python sample ships a clean diff', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.doUnmock('./otari.js');
    vi.restoreAllMocks();
  });

  it('strips the spurious space from the synthesis diff before it is shipped', async () => {
    const consensus = await postSeance(PYTHON_ERROR, PY_SPURIOUS);
    expect(consensus.diff).toBe(PY_CLEAN);
    expect(consensus.summary).toBe('Import from the app package.');
    expect(isShippableDiff(consensus.diff)).toBe(true);
  });

  it.skipIf(PATCH === null)('ships a patch that applies with patch --dry-run', async () => {
    const consensus = await postSeance(PYTHON_ERROR, PY_SPURIOUS);
    const result = dryRun(consensus.diff, { 'server.py': SERVER_PY });
    expect(result.output).not.toContain('FAILED');
    expect(result.ok).toBe(true);
  });

  it('ships the React sample diff unchanged', async () => {
    const consensus = await postSeance(REACT_ERROR, REACT_CLEAN);
    expect(consensus.diff).toBe(REACT_CLEAN);
  });
});