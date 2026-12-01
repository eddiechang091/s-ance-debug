/**
 * Hunk-count repair for the model's synthesis diff.
 *
 * A real model diff reached production with wrong hunk counts (`@@ -1,6 +1,12 @@` over a
 * body of 5 old / 10 new lines, `@@ -1,6 +1,14 @@` over 4 old / 14 new), so the downloaded
 * seance-fix.patch failed `git apply --check` with "corrupt patch". These tests cover
 * repairHunkCounts, the counts check and the composed gate, a real `git apply --check`
 * against a synthetic target, and the real handler with the LLM stubbed at the Otari
 * call boundary (same stub style as api/seance.fallbackpolish.test.ts).
 *
 * No network is used. The git test is skipped when `git` is not available.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  buildFallbackConsensus,
  buildFallbackHints,
  hasConsistentHunkCounts,
  isShippableDiff,
  isValidDiff,
  repairHunkCounts,
} from './seance';

/** Join lines with LF. */
function lf(...lines: string[]): string {
  return lines.join('\n');
}

function crlf(text: string): string {
  return text.replace(/\n/g, '\r\n');
}

// ---------------------------------------------------------------------------
// The two production shapes, built as real hunks.
// ---------------------------------------------------------------------------

/** Hunk 1: 5 old lines and 10 new lines (3 context, 2 removed, 7 added). */
const SERVER_BODY = [
  " const http = require('http');",
  " const app = require('./app');",
  '-const PORT = 3000;',
  '-const server = http.createServer(app);',
  '+const PORT = Number(process.env.PORT) || 3000;',
  '+const server = http.createServer(app);',
  "+server.on('error', (err) => {",
  "+  if (err.code === 'EADDRINUSE') {",
  '+    process.exit(1);',
  '+  }',
  '+});',
  ' server.listen(PORT);',
];

/** Hunk 2: 4 old lines and 14 new lines (2 context, 2 removed, 12 added). */
const CONFIG_BODY = [
  " 'use strict';",
  " const path = require('path');",
  "-const root = path.resolve('.');",
  '-module.exports = { root };',
  "+const root = path.resolve('.');",
  '+const env = process.env;',
  '+function num(name, fallback) {',
  '+  const value = Number(env[name]);',
  '+  return Number.isFinite(value) ? value : fallback;',
  '+}',
  '+module.exports = {',
  '+  root,',
  "+  port: num('PORT', 3000),",
  "+  host: env.HOST || '0.0.0.0',",
  "+  logLevel: env.LOG_LEVEL || 'info',",
  '+};',
];

const SERVER_FILE = lf(
  "const http = require('http');",
  "const app = require('./app');",
  'const PORT = 3000;',
  'const server = http.createServer(app);',
  'server.listen(PORT);',
  ''
);

const CONFIG_FILE = lf(
  "'use strict';",
  "const path = require('path');",
  "const root = path.resolve('.');",
  'module.exports = { root };',
  ''
);

function fileDiff(path: string, header: string, body: string[]): string {
  return lf(`--- a/${path}`, `+++ b/${path}`, header, ...body);
}

/** The production diffs, with the headers the model wrote (wrong) and the right ones. */
const SERVER_WRONG = fileDiff('server.js', '@@ -1,6 +1,12 @@', SERVER_BODY);
const SERVER_RIGHT = fileDiff('server.js', '@@ -1,5 +1,10 @@', SERVER_BODY);
const CONFIG_WRONG = fileDiff('config.js', '@@ -1,6 +1,14 @@', CONFIG_BODY);
const CONFIG_RIGHT = fileDiff('config.js', '@@ -1,4 +1,14 @@', CONFIG_BODY);
/** Both hunks wrong: the first file takes 15 lines, so the second file header sits at line 16. */
const TWO_FILES_WRONG = `${SERVER_WRONG}\n${CONFIG_WRONG}\n`;
const TWO_FILES_RIGHT = `${SERVER_RIGHT}\n${CONFIG_RIGHT}\n`;

// ---------------------------------------------------------------------------
// repairHunkCounts
// ---------------------------------------------------------------------------

describe('repairHunkCounts: correct counts are a byte-for-byte no-op', () => {
  const cases: Array<[string, string]> = [
    ['single hunk', lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2 @@', '-a', '+b', ' c')],
    [
      'single hunk with trailing newline',
      `${lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2 @@', '-a', '+b', ' c')}\n`,
    ],
    [
      'multi-hunk',
      lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b', '@@ -9,2 +9,3 @@', ' c', '-d', '+e', '+f'),
    ],
    ['two files', TWO_FILES_RIGHT],
    ['production shapes, repaired', SERVER_RIGHT],
    ['CRLF', crlf(`${lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2 @@', '-a', '+b', ' c')}\n`)],
    ['new-file -0,0 +1,N form', lf('--- /dev/null', '+++ b/n.txt', '@@ -0,0 +1,3 @@', '+a', '+b', '+c', '')],
    [
      'No newline at end of file markers',
      lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '\\ No newline at end of file', '+b', '\\ No newline at end of file'),
    ],
    ['omitted counts that mean 1', lf('--- a/f', '+++ b/f', '@@ -3 +3 @@', '-a', '+b', '')],
    ['section heading', lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2 @@ function foo() {', '-a', '+b', ' c')],
    ['blank context written as an empty line', lf('--- a/f', '+++ b/f', '@@ -1,3 +1,3 @@', '-a', '', '+b', ' c')],
    [
      'trailing empty line that the declared counts include',
      lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2 @@', '-a', '+b', '', ''),
    ],
    [
      'removed `--- ` and added `+++ ` lines inside a hunk (SQL comment)',
      lf('--- a/x.sql', '+++ b/x.sql', '@@ -1,2 +1,2 @@', '--- a comment', '+++ b', ' keep'),
    ],
    [
      'diff --git preamble',
      lf('diff --git a/f b/f', 'index 123..456 100644', '--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b', ''),
    ],
  ];

  it.each(cases)('%s', (_label, diff) => {
    expect(repairHunkCounts(diff)).toBe(diff);
  });
});

describe('repairHunkCounts: wrong counts are rewritten', () => {
  it('production shape 1: -1,6 +1,12 over 5 old / 10 new becomes -1,5 +1,10', () => {
    expect(repairHunkCounts(SERVER_WRONG)).toBe(SERVER_RIGHT);
    expect(repairHunkCounts(SERVER_WRONG)).toContain('@@ -1,5 +1,10 @@');
  });

  it('production shape 2: -1,6 +1,14 over 4 old / 14 new becomes -1,4 +1,14', () => {
    expect(repairHunkCounts(CONFIG_WRONG)).toBe(CONFIG_RIGHT);
    expect(repairHunkCounts(CONFIG_WRONG)).toContain('@@ -1,4 +1,14 @@');
  });

  it('a multi-hunk diff where both hunks are wrong (second file header at line 16)', () => {
    expect(TWO_FILES_WRONG.split('\n')[15]).toBe('--- a/config.js');
    expect(repairHunkCounts(TWO_FILES_WRONG)).toBe(TWO_FILES_RIGHT);
  });

  it('two hunks of one file, both wrong, keep their start numbers', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -4,9 +4,9 @@', '-a', '+b', '@@ -20,1 +20,1 @@', ' c', '-d', '+e', '+f');
    const right = lf('--- a/f', '+++ b/f', '@@ -4,1 +4,1 @@', '-a', '+b', '@@ -20,2 +20,3 @@', ' c', '-d', '+e', '+f');
    expect(repairHunkCounts(wrong)).toBe(right);
  });

  it('only the old count is wrong', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,5 +1,2 @@', '-a', '+b', ' c');
    expect(repairHunkCounts(wrong)).toBe(lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2 @@', '-a', '+b', ' c'));
  });

  it('only the new count is wrong', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,2 +1,9 @@', '-a', '+b', ' c');
    expect(repairHunkCounts(wrong)).toBe(lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2 @@', '-a', '+b', ' c'));
  });

  it('counts that are too small are raised, counts that are too large are lowered', () => {
    const small = lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '-b', '-c', '+d', '+e', ' f');
    expect(repairHunkCounts(small)).toBe(lf('--- a/f', '+++ b/f', '@@ -1,4 +1,3 @@', '-a', '-b', '-c', '+d', '+e', ' f'));
    const large = lf('--- a/f', '+++ b/f', '@@ -1,40 +1,50 @@', '-a', '+b');
    expect(repairHunkCounts(large)).toBe(lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b'));
  });

  it('omitted counts: `@@ -3 +3 @@` over 2 old / 3 new becomes -3,2 +3,3', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -3 +3 @@', '-a', ' c', '+b', '+d');
    expect(repairHunkCounts(wrong)).toBe(lf('--- a/f', '+++ b/f', '@@ -3,2 +3,3 @@', '-a', ' c', '+b', '+d'));
  });

  it('an omitted count that is right stays omitted while the other side is fixed', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -3 +3,9 @@', '-a', '+b', '+c');
    expect(repairHunkCounts(wrong)).toBe(lf('--- a/f', '+++ b/f', '@@ -3 +3,2 @@', '-a', '+b', '+c'));
  });

  it('new-file form keeps its shape: -0,0 stays, the new count is fixed', () => {
    const wrong = lf('--- /dev/null', '+++ b/n.txt', '@@ -0,0 +1,9 @@', '+a', '+b');
    expect(repairHunkCounts(wrong)).toBe(lf('--- /dev/null', '+++ b/n.txt', '@@ -0,0 +1,2 @@', '+a', '+b'));
    const oldWrong = lf('--- /dev/null', '+++ b/n.txt', '@@ -0,3 +1,2 @@', '+a', '+b');
    expect(repairHunkCounts(oldWrong)).toBe(lf('--- /dev/null', '+++ b/n.txt', '@@ -0,0 +1,2 @@', '+a', '+b'));
  });

  it('keeps CRLF line breaks', () => {
    const wrong = crlf(`${SERVER_WRONG}\n`);
    expect(repairHunkCounts(wrong)).toBe(crlf(`${SERVER_RIGHT}\n`));
  });

  it('keeps a missing or present trailing newline', () => {
    expect(repairHunkCounts(SERVER_WRONG)).toBe(SERVER_RIGHT);
    expect(repairHunkCounts(`${SERVER_WRONG}\n`)).toBe(`${SERVER_RIGHT}\n`);
    expect(repairHunkCounts(`${SERVER_WRONG}\r\n`)).toBe(`${SERVER_RIGHT}\r\n`);
  });

  it('keeps diff --git and index preamble lines', () => {
    const wrong = lf('diff --git a/f b/f', 'index 123..456 100644', '--- a/f', '+++ b/f', '@@ -1,9 +1,9 @@', '-a', '+b', '');
    expect(repairHunkCounts(wrong)).toBe(
      lf('diff --git a/f b/f', 'index 123..456 100644', '--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b', '')
    );
  });

  it('\\ No newline lines count for neither side', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,5 +1,5 @@', '-a', '\\ No newline at end of file', '+b', '\\ No newline at end of file');
    expect(repairHunkCounts(wrong)).toBe(
      lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '\\ No newline at end of file', '+b', '\\ No newline at end of file')
    );
  });
});

describe('repairHunkCounts: section headings', () => {
  it('keeps a function heading', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,6 +1,12 @@ function foo() {', '-a', '+b');
    expect(repairHunkCounts(wrong)).toBe(lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@ function foo() {', '-a', '+b'));
  });

  it('keeps a class heading', () => {
    const wrong = lf('--- a/f.py', '+++ b/f.py', '@@ -1,6 +1,12 @@ class A:', ' x', '+y');
    expect(repairHunkCounts(wrong)).toBe(lf('--- a/f.py', '+++ b/f.py', '@@ -1,1 +1,2 @@ class A:', ' x', '+y'));
  });

  it('keeps a heading that itself contains @@', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,6 +1,12 @@ see @@ -9 +9 @@ here', '-a', '+b');
    expect(repairHunkCounts(wrong)).toBe(lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@ see @@ -9 +9 @@ here', '-a', '+b'));
  });
});

describe('repairHunkCounts: blank lines, prose and body end', () => {
  it('an empty line inside a hunk counts as a blank context line', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '', '+b', ' c');
    expect(repairHunkCounts(wrong)).toBe(lf('--- a/f', '+++ b/f', '@@ -1,3 +1,3 @@', '-a', '', '+b', ' c'));
  });

  it('the newline at the end adds no phantom context line', () => {
    const wrong = `${lf('--- a/f', '+++ b/f', '@@ -1,5 +1,5 @@', '-a', '+b')}\n`;
    expect(repairHunkCounts(wrong)).toBe(`${lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b')}\n`);
  });

  it('empty lines that end the diff or separate hunks are not counted', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,9 +1,9 @@', '-a', '+b', '', '@@ -5,9 +5,9 @@', '-c', '+d', '', '');
    expect(repairHunkCounts(wrong)).toBe(
      lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b', '', '@@ -5,1 +5,1 @@', '-c', '+d', '', '')
    );
  });

  it('a non-empty line outside the body prefixes ends the body (prose after the diff)', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,9 +1,9 @@', '-a', '+b', 'This guards the call.', '+not part of the hunk');
    expect(repairHunkCounts(wrong)).toBe(
      lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b', 'This guards the call.', '+not part of the hunk')
    );
  });

  it('a second file header pair ends the body even when the declared counts are too large', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,9 +1,9 @@', '-a', '+b', '--- a/g', '+++ b/g', '@@ -1,9 +1,9 @@', '-c', '+d');
    expect(repairHunkCounts(wrong)).toBe(
      lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b', '--- a/g', '+++ b/g', '@@ -1,1 +1,1 @@', '-c', '+d')
    );
  });

  it('diff --git ends the body', () => {
    const wrong = lf('--- a/f', '+++ b/f', '@@ -1,9 +1,9 @@', '-a', '+b', 'diff --git a/g b/g', '--- a/g', '+++ b/g', '@@ -1 +1 @@', '-c', '+d');
    expect(repairHunkCounts(wrong)).toBe(
      lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b', 'diff --git a/g b/g', '--- a/g', '+++ b/g', '@@ -1 +1 @@', '-c', '+d')
    );
  });
});

describe('repairHunkCounts: unparseable diffs are returned unchanged', () => {
  const cases: Array<[string, string]> = [
    ['empty string', ''],
    ['only a newline', '\n'],
    ['prose', 'The ghosts say: add a null check before calling map.'],
    ['headers only', '--- a/f\n+++ b/f\n'],
    ['no hunks, body lines only', lf('--- a/f', '+++ b/f', '-a', '+b')],
    ['non-numeric hunk header', lf('--- a/f', '+++ b/f', '@@ -a,b +c,d @@', '-old', '+new')],
    ['hunk header without closing @@', lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2', '-old', '+new')],
    ['hunk header with a negative count', lf('--- a/f', '+++ b/f', '@@ -1,-2 +1,2 @@', '-old', '+new')],
    [
      'a good hunk followed by a malformed one',
      lf('--- a/f', '+++ b/f', '@@ -1,9 +1,9 @@', '-a', '+b', '@@ -x +y @@', '-c', '+d'),
    ],
    ['a hunk header with no body', lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2 @@')],
  ];

  it.each(cases)('%s', (_label, diff) => {
    expect(repairHunkCounts(diff)).toBe(diff);
  });

  it('never throws, even for a value that is not a string', () => {
    expect(() => repairHunkCounts(undefined as unknown as string)).not.toThrow();
    expect(() => repairHunkCounts(null as unknown as string)).not.toThrow();
    expect(() => repairHunkCounts(42 as unknown as string)).not.toThrow();
  });
});

describe('repairHunkCounts: idempotence', () => {
  const inputs = [
    SERVER_WRONG,
    CONFIG_WRONG,
    TWO_FILES_WRONG,
    crlf(TWO_FILES_WRONG),
    `${TWO_FILES_WRONG}\n\n`,
    lf('--- a/f', '+++ b/f', '@@ -3 +3 @@', '-a', ' c', '+b', '+d'),
    lf('--- a/f', '+++ b/f', '@@ -1,9 +1,9 @@', '-a', '', '+b', '', ''),
    lf('--- a/f', '+++ b/f', '@@ -a,b +c,d @@', '-old'),
    '',
    'prose',
  ];

  it.each(inputs.map((d, i) => [i, d] as const))('fixed input %i', (_i, diff) => {
    const once = repairHunkCounts(diff);
    expect(repairHunkCounts(once)).toBe(once);
  });

  it('holds for generated diffs, which also end up with consistent counts', () => {
    // Deterministic generator (LCG), so a failure is reproducible.
    let seed = 20260101;
    const next = (n: number): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed % n;
    };
    const bodyLines = [' ctx', '-del', '+add', '', '\\ No newline at end of file'];
    const eols = ['\n', '\r\n'];

    for (let run = 0; run < 200; run++) {
      const eol = eols[next(2)];
      const lines = ['--- a/f', '+++ b/f'];
      const hunkCount = 1 + next(3);
      for (let h = 0; h < hunkCount; h++) {
        lines.push(`@@ -${1 + next(30)},${next(12)} +${1 + next(30)},${next(12)} @@${next(2) === 0 ? '' : ' fn()'}`);
        lines.push([' ctx', '-del', '+add'][next(3)]); // a body always starts with a content line
        for (let n = next(8); n > 0; n--) lines.push(bodyLines[next(bodyLines.length)]);
      }
      const diff = lines.join(eol) + (next(2) === 0 ? eol : '');

      const once = repairHunkCounts(diff);
      expect(repairHunkCounts(once), JSON.stringify(diff)).toBe(once);
      expect(hasConsistentHunkCounts(once), JSON.stringify(diff)).toBe(true);
      // Only header lines may differ.
      const strip = (text: string): string[] => text.split(/\r\n|\r|\n/).filter((l) => !l.startsWith('@@ '));
      expect(strip(once)).toEqual(strip(diff));
    }
  });
});

// ---------------------------------------------------------------------------
// The counts check and the composed gate
// ---------------------------------------------------------------------------

describe('hasConsistentHunkCounts and isShippableDiff', () => {
  it('hasConsistentHunkCounts is true for correct diffs', () => {
    for (const diff of [SERVER_RIGHT, CONFIG_RIGHT, TWO_FILES_RIGHT, crlf(TWO_FILES_RIGHT)]) {
      expect(hasConsistentHunkCounts(diff)).toBe(true);
    }
  });

  it('hasConsistentHunkCounts is false when the old count is wrong', () => {
    expect(hasConsistentHunkCounts(lf('--- a/f', '+++ b/f', '@@ -1,5 +1,2 @@', '-a', '+b', ' c'))).toBe(false);
  });

  it('hasConsistentHunkCounts is false when the new count is wrong', () => {
    expect(hasConsistentHunkCounts(lf('--- a/f', '+++ b/f', '@@ -1,2 +1,5 @@', '-a', '+b', ' c'))).toBe(false);
  });

  it('hasConsistentHunkCounts is false when only the second hunk is wrong', () => {
    const diff = lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b', '@@ -9,1 +9,1 @@', '-c', '+d', '+e');
    expect(hasConsistentHunkCounts(diff)).toBe(false);
  });

  it('hasConsistentHunkCounts is false for the production shapes before repair, true after', () => {
    expect(hasConsistentHunkCounts(SERVER_WRONG)).toBe(false);
    expect(hasConsistentHunkCounts(CONFIG_WRONG)).toBe(false);
    expect(hasConsistentHunkCounts(TWO_FILES_WRONG)).toBe(false);
    expect(hasConsistentHunkCounts(repairHunkCounts(TWO_FILES_WRONG))).toBe(true);
  });

  it('hasConsistentHunkCounts is false for a diff without hunks or with a malformed header', () => {
    expect(hasConsistentHunkCounts('')).toBe(false);
    expect(hasConsistentHunkCounts('--- a/f\n+++ b/f\n')).toBe(false);
    expect(hasConsistentHunkCounts(lf('--- a/f', '+++ b/f', '@@ -1,2 +1,2', '-a', '+b'))).toBe(false);
    expect(hasConsistentHunkCounts(lf('--- a/f', '+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b', '@@ -x +y @@', '-c'))).toBe(false);
  });

  it('isValidDiff stays structural: it still accepts a count-wrong diff (parity with the client)', () => {
    expect(isValidDiff(SERVER_WRONG)).toBe(true);
    expect(isShippableDiff(SERVER_WRONG)).toBe(false);
  });

  it('isShippableDiff accepts a correct diff and a repaired diff', () => {
    expect(isShippableDiff(SERVER_RIGHT)).toBe(true);
    expect(isShippableDiff(repairHunkCounts(TWO_FILES_WRONG))).toBe(true);
  });

  it('isShippableDiff is false for structurally invalid diffs, even with right counts', () => {
    const invalid = [
      '',
      'prose',
      lf('--- a/f', '@@ -1,1 +1,1 @@', '-a', '+b'), // no +++ header
      lf('+++ b/f', '@@ -1,1 +1,1 @@', '-a', '+b'), // no --- header
      lf('@@ -1,1 +1,1 @@', '-a', '+b'), // no file headers
      lf('--- a/f', '+++ b/f', '@@ -a,b +c,d @@', '-a', '+b'), // malformed hunk header
      '--- a/f\n+++ b/f\n', // no hunks
    ];
    for (const diff of invalid) expect(isShippableDiff(diff), diff).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// git apply --check against a synthetic target
// ---------------------------------------------------------------------------

function gitAvailable(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

interface CheckResult {
  ok: boolean;
  output: string;
}

/** Write `files` (LF, UTF-8, no BOM) and the patch in a temp dir, run `git apply --check`, clean up. */
function gitApplyCheck(diff: string, files: Record<string, string>): CheckResult {
  const dir = mkdtempSync(join(tmpdir(), 'seance-repair-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const target = join(dir, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, { encoding: 'utf8' });
    }
    const patchPath = join(dir, 'seance-fix.patch');
    // Same as the UI download: LF endings and a trailing newline.
    writeFileSync(patchPath, diff.endsWith('\n') ? diff : `${diff}\n`, { encoding: 'utf8' });
    try {
      execFileSync('git', ['apply', '--check', patchPath], { cwd: dir, stdio: 'pipe' });
      return { ok: true, output: '' };
    } catch (error) {
      const stderr = (error as { stderr?: Buffer }).stderr?.toString() ?? String(error);
      return { ok: false, output: stderr };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const TARGET_FILES = { 'server.js': SERVER_FILE, 'config.js': CONFIG_FILE };

describe.skipIf(!gitAvailable())('repaired diffs pass `git apply --check`', () => {
  it('control: the production-shaped diff with wrong counts is rejected as corrupt', () => {
    const result = gitApplyCheck(TWO_FILES_WRONG, TARGET_FILES);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/corrupt patch/i);
  });

  it('control: each production shape alone is rejected with wrong counts', () => {
    expect(gitApplyCheck(SERVER_WRONG, TARGET_FILES).ok).toBe(false);
    expect(gitApplyCheck(CONFIG_WRONG, TARGET_FILES).ok).toBe(false);
  });

  it('control: the same diff with right counts applies (the target file really holds the old side)', () => {
    const result = gitApplyCheck(TWO_FILES_RIGHT, TARGET_FILES);
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });

  it('the wrong-count diff passes after repairHunkCounts', () => {
    for (const wrong of [SERVER_WRONG, CONFIG_WRONG, TWO_FILES_WRONG]) {
      const result = gitApplyCheck(repairHunkCounts(wrong), TARGET_FILES);
      expect(result.output).toBe('');
      expect(result.ok).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// The real handler, with the LLM stubbed at the Otari call boundary
// ---------------------------------------------------------------------------

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<void>;

interface Consensus {
  summary: string;
  rootCause: string;
  diff: string;
  suspectLines: number[];
}

interface PersonaJson {
  diagnosis: string;
  suspectLines: number[];
  fix: string;
}

const SYNTHESIS_MARKER = 'Three ghosts diagnosed this error';

const PERSONA: PersonaJson = {
  diagnosis: 'The port is already taken. Another process holds it.',
  suspectLines: [2],
  fix: 'Free the port or read it from the environment.',
};

const ERROR_TEXT = 'Error: listen EADDRINUSE: address already in use :::3000\n    at src/server.js:3:1';

/** Prompts the stubbed Otari boundary received, in call order. */
let prompts: string[] = [];

/**
 * POST { errorText } through the real handler. `respond` returns the content for a prompt;
 * null makes that call fail like a timeout.
 */
async function postSeance(
  respond: (prompt: string) => string | null
): Promise<{ status: number; consensus: Consensus; personas: Array<{ response: PersonaJson | null }> }> {
  vi.resetModules();
  vi.doMock('./otari.js', () => ({
    callOtari: async (messages: Array<{ content: string }>) => {
      const prompt = messages[0].content;
      prompts.push(prompt);
      const content = respond(prompt);
      if (content === null) throw new Error('Otari API timeout after 25 seconds (model: stub)');
      return { choices: [{ message: { role: 'assistant', content } }] };
    },
    extractContent: (r: { choices: Array<{ message: { content: string } }> }) => r.choices[0].message.content,
  }));
  const { default: handler } = (await import('./seance')) as { default: Handler };

  const sent: { status: number; body?: { consensus: Consensus; personas: Array<{ response: PersonaJson | null }> } } = {
    status: 0,
  };
  const req = {
    method: 'POST',
    body: { errorText: ERROR_TEXT },
    headers: { 'x-forwarded-for': '203.0.113.60' },
    socket: { remoteAddress: '203.0.113.60' },
  } as unknown as VercelRequest;
  const res = {
    status: (code: number) => {
      sent.status = code;
      return {
        json: (payload: NonNullable<typeof sent.body>) => {
          sent.body = payload;
        },
      };
    },
  } as unknown as VercelResponse;
  await handler(req, res);
  if (sent.body === undefined) throw new Error('handler sent no body');
  return { status: sent.status, consensus: sent.body.consensus, personas: sent.body.personas };
}

function synthesisJson(diff: string): string {
  return JSON.stringify({
    summary: 'The ghosts agree the server must read its port from the environment.',
    rootCause: 'Port 3000 is hard-coded.',
    diff,
    suspectLines: [2],
  });
}

describe('handler: hunk counts of the synthesis diff', () => {
  beforeEach(() => {
    prompts = [];
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.doUnmock('./otari.js');
    vi.restoreAllMocks();
  });

  it('ships the synthesis diff with its counts repaired and everything else unchanged', async () => {
    const { status, consensus, personas } = await postSeance((prompt) =>
      prompt.includes(SYNTHESIS_MARKER) ? synthesisJson(TWO_FILES_WRONG) : JSON.stringify(PERSONA)
    );

    expect(status).toBe(200);
    expect(prompts).toHaveLength(4);
    expect(personas.every((p) => p.response !== null)).toBe(true);
    expect(consensus.diff).toBe(TWO_FILES_RIGHT);
    expect(consensus.diff).toBe(repairHunkCounts(TWO_FILES_WRONG));
    // Only the two hunk headers differ from what the model wrote.
    const sentLines = consensus.diff.split('\n');
    const modelLines = TWO_FILES_WRONG.split('\n');
    expect(sentLines).toHaveLength(modelLines.length);
    expect(sentLines.filter((l, i) => l !== modelLines[i])).toEqual(['@@ -1,5 +1,10 @@', '@@ -1,4 +1,14 @@']);
    expect(isValidDiff(consensus.diff)).toBe(true);
    expect(hasConsistentHunkCounts(consensus.diff)).toBe(true);
    // The rest of the consensus is untouched.
    expect(consensus.summary).toContain('read its port from the environment');
    expect(consensus.rootCause).toBe('Port 3000 is hard-coded.');
    expect(consensus.suspectLines).toEqual([2]);

    if (gitAvailable()) {
      const result = gitApplyCheck(consensus.diff, TARGET_FILES);
      expect(result.output).toBe('');
      expect(result.ok).toBe(true);
    }
  });

  it('ships a synthesis diff whose counts are already right byte for byte', async () => {
    const { consensus } = await postSeance((prompt) =>
      prompt.includes(SYNTHESIS_MARKER) ? synthesisJson(TWO_FILES_RIGHT) : JSON.stringify(PERSONA)
    );
    expect(consensus.diff).toBe(TWO_FILES_RIGHT);
  });

  it('falls back to the persona consensus when the synthesis diff is broken beyond repair', async () => {
    const broken = lf('--- a/server.js', '+++ b/server.js', '@@ -1,6 +1,12', '-const PORT = 3000;', '+const PORT = 3001;');
    const { status, consensus } = await postSeance((prompt) =>
      prompt.includes(SYNTHESIS_MARKER) ? synthesisJson(broken) : JSON.stringify(PERSONA)
    );

    expect(status).toBe(200);
    expect(prompts).toHaveLength(4);
    const fallback = buildFallbackConsensus(
      [{ name: 'Old Sysadmin', response: PERSONA }],
      ERROR_TEXT
    );
    expect(consensus.diff).toBe(fallback.diff);
    expect(consensus.diff).not.toContain('@@ -1,6');
    expect(consensus.summary).toBe(fallback.summary);
    expect(isShippableDiff(consensus.diff)).toBe(true);
    expect(hasConsistentHunkCounts(consensus.diff)).toBe(true);
  });

  it('falls back to the persona consensus when the synthesis diff has no file headers', async () => {
    const headless = lf('@@ -1,6 +1,12 @@', '-a', '+b');
    const { consensus } = await postSeance((prompt) =>
      prompt.includes(SYNTHESIS_MARKER) ? synthesisJson(headless) : JSON.stringify(PERSONA)
    );
    const fallback = buildFallbackConsensus([{ name: 'Old Sysadmin', response: PERSONA }], ERROR_TEXT);
    expect(consensus.diff).toBe(fallback.diff);
    expect(isShippableDiff(consensus.diff)).toBe(true);
  });

  it('the all-personas-failed path ships the deterministic fallback diff unchanged (repair is a no-op)', async () => {
    const { status, consensus, personas } = await postSeance(() => null);

    expect(status).toBe(200);
    // Three persona calls and no synthesis call, so the wrong-count diff is never requested.
    expect(prompts).toHaveLength(3);
    expect(personas.map((p) => p.response)).toEqual([null, null, null]);
    const hints = buildFallbackHints(ERROR_TEXT);
    expect(consensus.diff).toBe(hints.diff);
    expect(repairHunkCounts(consensus.diff)).toBe(consensus.diff);
    expect(isShippableDiff(consensus.diff)).toBe(true);
  });
});
