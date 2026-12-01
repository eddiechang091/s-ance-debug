/**
 * Task 4.1 follow-up: behaviour of the deterministic fallback hints and the
 * persona-fix fallback hunk in api/seance.ts. These call the exported builders
 * directly (no handler, no model, no network).
 */

import { describe, expect, it } from 'vitest';
import { buildDiffHunk, buildFallbackConsensus, buildFallbackHints } from './seance';

const GENERIC_ROOT_CAUSE = 'Unable to determine root cause without spirit guidance';

/** Every `@@ -a,b +c,d @@` header must match the lines that follow it. */
function expectHunkCountsMatchBody(diff: string): void {
  const lines = diff.split('\n');
  const headerAt = lines.findIndex((l) => l.startsWith('@@ '));
  expect(headerAt).toBeGreaterThan(1);
  const m = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(lines[headerAt]);
  expect(m, `malformed hunk header: ${lines[headerAt]}`).not.toBeNull();
  const body = lines.slice(headerAt + 1);
  const oldCount = body.filter((l) => l.startsWith(' ') || l.startsWith('-')).length;
  const newCount = body.filter((l) => l.startsWith(' ') || l.startsWith('+')).length;
  expect(body.every((l) => /^[ +-]/.test(l))).toBe(true);
  expect(Number(m![2])).toBe(oldCount);
  expect(Number(m![4])).toBe(newCount);
}

const personas = (fix: string, suspectLines: number[] = [1]) => [
  { name: 'Old Sysadmin', response: { diagnosis: 'Something broke.', suspectLines, fix } },
];

describe('Cannot read properties hint: property name (item 1)', () => {
  it('uses the property from the plural "(reading ...)" form', () => {
    const { diff } = buildFallbackHints("TypeError: Cannot read properties of undefined (reading 'map')");
    expect(diff).toContain('-const value = obj.map;');
    expect(diff).toContain('+const value = obj?.map;');
  });

  it('falls back to "property" when the message names none, never "undefined"', () => {
    for (const text of ['Cannot read properties of undefined', 'Cannot read properties of null', 'Cannot read property of null']) {
      const { diff } = buildFallbackHints(text);
      expect(diff, text).toContain('-const value = obj.property;');
      expect(diff, text).toContain('+const value = obj?.property;');
      expect(diff, text).not.toContain('obj.undefined');
      expect(diff, text).not.toContain('obj?.undefined');
    }
  });

  it("names the property from the singular form: Cannot read property 'value' of null", () => {
    const { diff } = buildFallbackHints("TypeError: Cannot read property 'value' of null");
    expect(diff).toContain('-const value = obj.value;');
    expect(diff).toContain('+const value = obj?.value;');
  });

  it('accepts double quotes in the singular form', () => {
    expect(buildFallbackHints('Cannot read property "id" of undefined').diff).toContain('obj?.id;');
  });

  it('keeps $ and _ identifiers as dot access', () => {
    expect(buildFallbackHints("Cannot read properties of null (reading '$el')").diff).toContain('-const value = obj.$el;');
    expect(buildFallbackHints("Cannot read properties of null (reading '_x1')").diff).toContain('-const value = obj._x1;');
  });

  it('uses bracket access for names that are not identifiers (hyphen, digit start, dot)', () => {
    const hyphen = buildFallbackHints("Cannot read properties of undefined (reading 'foo-bar')").diff;
    expect(hyphen).toContain("-const value = obj['foo-bar'];");
    expect(hyphen).toContain("+const value = obj?.['foo-bar'];");
    expect(buildFallbackHints("Cannot read properties of undefined (reading '0')").diff).toContain("obj?.['0'];");
    expect(buildFallbackHints("Cannot read properties of undefined (reading 'a.b')").diff).toContain("obj?.['a.b'];");
  });

  it('escapes a backslash in a bracketed name', () => {
    expect(buildFallbackHints("Cannot read properties of undefined (reading 'a\\b')").diff).toContain("obj['a\\\\b']");
  });

  it('reads the property from the same line as the error, not from later text', () => {
    const { diff } = buildFallbackHints("Cannot read properties of undefined\n    at x (reading 'later')");
    expect(diff).toContain('obj.property;');
  });
});

describe('fallback filename heuristic keeps the full extension (item 2)', () => {
  const fileFor = (error: string): string => {
    const { diff } = buildFallbackConsensus(
      [{ name: 'Old Sysadmin', response: { diagnosis: 'Broke.', suspectLines: [1], fix: 'fix' } }],
      error
    );
    return /^--- a\/(.+)$/m.exec(diff)![1];
  };

  it.each(['x.ts', 'x.js', 'x.tsx', 'x.jsx', 'x.py', 'x.java', 'x.cpp', 'x.c', 'x.go', 'x.rs', 'x.rb', 'src/a.test.ts'])(
    'keeps %s as is',
    (name) => {
      expect(fileFor(`Error\n    at ${name}:10:5`)).toBe(name);
    }
  );

  it.each(['x.json', 'x.jsonc', 'x.tsconfig', 'x.ts.map', 'x.jsx-old', 'x.javascript'])(
    'does not truncate %s into a shorter known extension',
    (name) => {
      expect(fileFor(`Error\n    at ${name}:10:5`)).toBe('code.txt');
    }
  );

  it('still finds a file at the end of the text and after "in"/"from"', () => {
    expect(fileFor('Error in app.tsx')).toBe('app.tsx');
    expect(fileFor('Error from lib.rs')).toBe('lib.rs');
  });

  it('does not take "at"/"in" from the middle of a word', () => {
    expect(fileFor('format x.ts')).toBe('code.txt');
  });
});

describe('hunk header counts come from the real line counts (item 3)', () => {
  it('EADDRINUSE hint: 2 old lines, 3 new lines', () => {
    const { diff } = buildFallbackHints('EADDRINUSE :::3000');
    expect(diff).toContain('@@ -1,2 +1,3 @@');
    expectHunkCountsMatchBody(diff);
  });

  it('ModuleNotFoundError hint: a pure addition to a new file is -0,0 +1,1 from /dev/null', () => {
    const { diff } = buildFallbackHints("ModuleNotFoundError: No module named 'numpy'");
    // Updated (4.2 follow-up, fix c): numpy is not in the known-mismatch map, so the diff adds a
    // `#` comment line above the package line asking the user to confirm the PyPI package name.
    expect(diff).toBe(
      "--- /dev/null\n+++ b/requirements.txt\n@@ -0,0 +1,2 @@\n+# NOTE: confirm the PyPI package name for the import 'numpy'\n+numpy"
    );
    expectHunkCountsMatchBody(diff);
  });

  it('Cannot read properties hint: 1 old line, 1 new line', () => {
    const { diff } = buildFallbackHints("Cannot read properties of undefined (reading 'map')");
    expect(diff).toContain('@@ -1,1 +1,1 @@');
    expectHunkCountsMatchBody(diff);
  });

  it('generic hint: 1 context line and 1 added line', () => {
    const { diff } = buildFallbackHints('KaboomError');
    expect(diff).toContain('@@ -1,1 +1,2 @@');
    expectHunkCountsMatchBody(diff);
  });

  it('persona fix hunk: one-line fix is -N,1 +N,2', () => {
    const diff = buildDiffHunk('code.txt', 'Check env vars', 4);
    expect(diff).toBe('--- a/code.txt\n+++ b/code.txt\n@@ -4,1 +4,2 @@\n // Existing code\n+// FIX: Check env vars');
    expectHunkCountsMatchBody(diff);
  });

  it('persona fix hunk: a multi-line fix gets one added line per fix line and matching counts', () => {
    const diff = buildDiffHunk('code.txt', 'First step\nSecond step\n\nFourth step', 2);
    expect(diff).toBe(
      [
        '--- a/code.txt',
        '+++ b/code.txt',
        '@@ -2,1 +2,5 @@',
        ' // Existing code',
        '+// FIX: First step',
        '+// Second step',
        '+//',
        '+// Fourth step',
      ].join('\n')
    );
    expectHunkCountsMatchBody(diff);
  });

  it('persona fix hunk: CRLF and bare CR line breaks in the fix never leave a raw carriage return', () => {
    for (const fix of ['a\r\nb\r\nc', 'a\rb\rc']) {
      const diff = buildDiffHunk('code.txt', fix, 1);
      expect(diff).not.toContain('\r');
      expect(diff).toContain('@@ -1,1 +1,4 @@');
      expectHunkCountsMatchBody(diff);
    }
  });

  it('persona fix hunk: surrounding blank lines of the fix are dropped', () => {
    const diff = buildDiffHunk('code.txt', '\n\nDo it\n\n', 1);
    expect(diff).toContain('@@ -1,1 +1,2 @@');
    expectHunkCountsMatchBody(diff);
  });

  it.each([0, -3, 2.5, Number.NaN, Number.POSITIVE_INFINITY])('persona fix hunk: unusable suspect line %s anchors at 1', (line) => {
    const diff = buildDiffHunk('code.txt', 'fix', line);
    expect(diff).toContain('@@ -1,1 +1,2 @@');
  });

  it('buildFallbackConsensus passes a multi-line fix through with correct counts', () => {
    const { diff } = buildFallbackConsensus(personas('one\ntwo', [3]), 'Error');
    expect(diff).toContain('@@ -3,1 +3,3 @@');
    expectHunkCountsMatchBody(diff);
  });
});

describe('EADDRINUSE port lookup (item 6)', () => {
  const portOf = (text: string): string | undefined => /\|\| (\d+);/.exec(buildFallbackHints(text).diff)?.[1];

  it.each([
    ['the built-in sample shape', 'Error: listen EADDRINUSE: address already in use :::3000'],
    ['IPv4', 'EADDRINUSE: address already in use 127.0.0.1:3000'],
    ['bracketed IPv6', 'EADDRINUSE: address already in use [::]:3000'],
    ['bare number after the token', 'EADDRINUSE 3000'],
    ['localhost', 'EADDRINUSE: address already in use localhost:3000'],
  ])('finds the port on the same line: %s', (_label, text) => {
    expect(portOf(text)).toBe('3000');
  });

  it('finds ":::3000" on a later line, past a stack frame with file:line:col', () => {
    const text = 'Error: listen EADDRINUSE: address already in use\n    at Server.setupListenHandle (net.js:1314:16)\n    at listenInCluster (net.js:1364:8)\n  address: :::3000';
    expect(portOf(text)).toBe('3000');
  });

  it('finds a labelled "port: 3000" on a later line', () => {
    const text = 'Error: listen EADDRINUSE: address already in use\n    at Server.setupListenHandle (net.js:1314:16)\n  port: 3000';
    expect(portOf(text)).toBe('3000');
  });

  it('finds "port 3000" in prose after the error', () => {
    expect(portOf('EADDRINUSE\nThe server tried to bind to port 3000.')).toBe('3000');
  });

  it('finds an address on a later line', () => {
    expect(portOf('Error: listen EADDRINUSE\n  at x\n  127.0.0.1:8081')).toBe('8081');
  });

  it('does not mistake file:line:col of a stack frame for a port', () => {
    const hint = buildFallbackHints('Error: listen EADDRINUSE\n    at Server.setupListenHandle (net.js:1314:16)');
    expect(hint.rootCause).toBe(GENERIC_ROOT_CAUSE);
  });

  it('does not look for a port in text before the EADDRINUSE token', () => {
    expect(buildFallbackHints('port 3000 ready\nError: listen EADDRINUSE').rootCause).toBe(GENERIC_ROOT_CAUSE);
  });

  it('the built-in sample still yields 3000', () => {
    const sample = `Error: listen EADDRINUSE: address already in use :::3000
    at Server.setupListenHandle [as _listen2] (net.js:1314:16)

Use 'lsof -i :3000' on macOS/Linux or 'netstat -ano | findstr :3000' on Windows.`;
    expect(portOf(sample)).toBe('3000');
  });
});

describe('EADDRINUSE port validity: ports are 1-65535 (item 7)', () => {
  // Choice: take the whole digit run (never a 5-digit prefix of a longer number). A run
  // above 65535 (or 0) is not a port, so it is skipped and the next candidate is tried;
  // with no valid candidate the EADDRINUSE hint does not apply and the generic hint is used.
  const portOf = (text: string): string | undefined => /\|\| (\d+);/.exec(buildFallbackHints(text).diff)?.[1];

  it('does not truncate a 6-digit number to its first 5 digits', () => {
    const hint = buildFallbackHints('EADDRINUSE: address already in use :::123456');
    expect(hint.diff).not.toContain('12345');
    expect(hint.rootCause).toBe(GENERIC_ROOT_CAUSE);
  });

  it('skips an out-of-range number and uses the next valid candidate', () => {
    expect(portOf('EADDRINUSE: address already in use :::123456\nThe app wanted port 8080.')).toBe('8080');
  });

  it('accepts the bounds 1 and 65535', () => {
    expect(portOf('EADDRINUSE :::65535')).toBe('65535');
    expect(portOf('EADDRINUSE :::1')).toBe('1');
  });

  it('rejects 65536 and 0', () => {
    expect(buildFallbackHints('EADDRINUSE :::65536').rootCause).toBe(GENERIC_ROOT_CAUSE);
    expect(buildFallbackHints('EADDRINUSE :::0').rootCause).toBe(GENERIC_ROOT_CAUSE);
  });

  it('falls through to the next pattern when the port is invalid', () => {
    const hint = buildFallbackHints("EADDRINUSE :::999999\nModuleNotFoundError: No module named 'x'");
    expect(hint.rootCause).toBe('Python module not found');
  });

  it('normalises leading zeros', () => {
    expect(portOf('EADDRINUSE :::03000')).toBe('3000');
  });
});
