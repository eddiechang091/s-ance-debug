/**
 * Task 4.1 follow-up: classifyDiffLines tracks the hunk's declared line counts so a
 * second file's headers are recognised, and the server-side `isValidDiff`
 * (api/seance.ts) agrees with the client-side `isValidUnifiedDiff`.
 */

import { describe, expect, it } from 'vitest';
import { isValidDiff } from '../../api/seance';
import { classifyDiffLines, isValidUnifiedDiff, type DiffLineKind } from './DiffView';

const kinds = (diff: string): DiffLineKind[] => classifyDiffLines(diff).map((l) => l.kind);

describe('classifyDiffLines: a second file header ends the hunk', () => {
  const TWO_FILES = [
    '--- a/one.js',
    '+++ b/one.js',
    '@@ -1,1 +1,1 @@',
    '-a',
    '+b',
    '--- a/two.js',
    '+++ b/two.js',
    '@@ -5,1 +5,2 @@',
    ' keep',
    '+added',
  ].join('\n');

  it('classes the second file --- / +++ lines as file headers, not removed/added', () => {
    expect(kinds(TWO_FILES)).toEqual([
      'file-old', 'file-new', 'hunk', 'removed', 'added',
      'file-old', 'file-new', 'hunk', 'context', 'added',
    ]);
  });

  it('treats `diff --git` and its extended header lines as meta between files', () => {
    const diff = [
      'diff --git a/one.js b/one.js',
      '--- a/one.js',
      '+++ b/one.js',
      '@@ -1,1 +1,1 @@',
      '-a',
      '+b',
      'diff --git a/two.js b/two.js',
      'index 1..2 100644',
      '--- a/two.js',
      '+++ b/two.js',
      '@@ -1,1 +1,1 @@',
      '-c',
      '+d',
    ].join('\n');
    expect(kinds(diff)).toEqual([
      'meta', 'file-old', 'file-new', 'hunk', 'removed', 'added',
      'meta', 'meta', 'file-old', 'file-new', 'hunk', 'removed', 'added',
    ]);
  });

  it('ends the hunk at `diff --git` even when the counts are not used up', () => {
    const diff = '--- a/x\n+++ b/x\n@@ -1,5 +1,5 @@\n-a\ndiff --git a/y b/y\n--- a/y\n+++ b/y';
    expect(kinds(diff)).toEqual(['file-old', 'file-new', 'hunk', 'removed', 'meta', 'file-old', 'file-new']);
  });

  it('handles several hunks in the first file before the second file header', () => {
    const diff = [
      '--- a/one.js', '+++ b/one.js',
      '@@ -1,1 +1,1 @@', '-a', '+b',
      '@@ -9,2 +9,2 @@', ' c', '-d', '+e',
      '--- a/two.js', '+++ b/two.js',
      '@@ -1,1 +1,1 @@', '-f', '+g',
    ].join('\n');
    expect(kinds(diff)).toEqual([
      'file-old', 'file-new', 'hunk', 'removed', 'added',
      'hunk', 'context', 'removed', 'added',
      'file-old', 'file-new', 'hunk', 'removed', 'added',
    ]);
  });

  it('defaults an omitted count to 1 (`@@ -1 +1 @@`)', () => {
    const diff = '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-c\n+d';
    expect(kinds(diff)).toEqual([
      'file-old', 'file-new', 'hunk', 'removed', 'added',
      'file-old', 'file-new', 'hunk', 'removed', 'added',
    ]);
  });

  it('counts a blank context line and ignores "\\ No newline" lines when tracking counts', () => {
    const diff = '--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-a\n\\ No newline at end of file\n\n+b\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-c\n+d';
    // old: -a, blank = 2; new: blank, +b = 2. Both used up, so `--- a/y` starts a new file.
    expect(kinds(diff)).toEqual([
      'file-old', 'file-new', 'hunk', 'removed', 'meta', 'context', 'added',
      'file-old', 'file-new', 'hunk', 'removed', 'added',
    ]);
  });
});

describe('classifyDiffLines: --- / +++ inside a hunk body stay removed/added', () => {
  it('while the declared counts are not used up', () => {
    // Removes a line whose text is "-- a comment" and adds one whose text is "++ b".
    const diff = '--- a/x.sql\n+++ b/x.sql\n@@ -1,2 +1,2 @@\n--- a comment\n+++ b\n keep';
    expect(kinds(diff)).toEqual(['file-old', 'file-new', 'hunk', 'removed', 'added', 'context']);
  });

  it('a `--- ` line directly followed by `+++ ` inside an unfinished hunk is still removed/added', () => {
    const diff = '--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n--- one\n+++ two\n-three\n+four\n keep';
    expect(kinds(diff)).toEqual(['file-old', 'file-new', 'hunk', 'removed', 'added', 'removed', 'added', 'context']);
  });

  it('keeps reading extra body lines as body when the header counts are too small', () => {
    const diff = '--- a/x\n+++ b/x\n@@ -1,1 +1,1 @@\n-a\n+b\n-extra\n+more\n tail';
    expect(kinds(diff)).toEqual(['file-old', 'file-new', 'hunk', 'removed', 'added', 'removed', 'added', 'context']);
  });

  it('a lone `--- ` line after the counts are used up is not mistaken for a file header', () => {
    const diff = '--- a/x\n+++ b/x\n@@ -1,1 +1,1 @@\n-a\n+b\n--- trailing';
    expect(kinds(diff).slice(-1)).toEqual(['removed']);
  });
});

describe('server isValidDiff agrees with client isValidUnifiedDiff (item 5)', () => {
  const HEADERS = '--- a/app.js\n+++ b/app.js';
  const HUNK = '@@ -1,2 +1,2 @@';
  const VALID = `${HEADERS}\n${HUNK}\n-old\n+new\n context`;

  const corpus: Array<[label: string, diff: string, valid: boolean]> = [
    ['plain valid diff', VALID, true],
    ['trailing newline', `${VALID}\n`, true],
    ['CRLF', VALID.replace(/\n/g, '\r\n'), true],
    ['bare CR', VALID.replace(/\n/g, '\r'), true],
    ['hunk without counts', `${HEADERS}\n@@ -1 +1 @@\n-a\n+b`, true],
    ['hunk with section heading', `${HEADERS}\n@@ -10,3 +10,3 @@ function main() {\n-a\n+b`, true],
    ['git preamble', `diff --git a/app.js b/app.js\nindex 1..2 100644\n${VALID}`, true],
    ['new file from /dev/null', '--- /dev/null\n+++ b/requirements.txt\n@@ -0,0 +1,1 @@\n+numpy', true],
    ['two files', `${VALID}\n--- a/b.js\n+++ b/b.js\n@@ -1 +1 @@\n-c\n+d`, true],
    ['no hunk header', `${HEADERS}\n-old\n+new`, false],
    ['headers only', HEADERS, false],
    ['missing +++ header', `--- a/app.js\n${HUNK}\n-old\n+new`, false],
    ['missing --- header', `+++ b/app.js\n${HUNK}\n-old\n+new`, false],
    ['+++ not directly after ---', `--- a/app.js\n\n+++ b/app.js\n${HUNK}\n-old\n+new`, false],
    ['no space after the markers', `---a/app.js\n+++b/app.js\n${HUNK}\n-old\n+new`, false],
    ['hunk header only before the file headers', `${HUNK}\n${HEADERS}\n-old\n+new`, false],
    ['non-numeric hunk header', `${HEADERS}\n@@ -a,b +c,d @@\n-old\n+new`, false],
    ['hunk header without closing @@', `${HEADERS}\n@@ -1,2 +1,2\n-old\n+new`, false],
    ['indented hunk header', `${HEADERS}\n @@ -1,2 +1,2 @@\n-old\n+new`, false],
    ['the markers merely appear inside prose', 'see --- and +++ and @@ somewhere in this sentence', false],
    ['markers mid-line, not at line start', 'x --- a\ny +++ b\nz @@ -1 +1 @@', false],
    ['empty', '', false],
    ['whitespace only', '  \n\t\n', false],
    ['plain prose', 'just some text without proper format', false],
  ];

  it.each(corpus)('%s', (_label, diff, valid) => {
    expect(isValidUnifiedDiff(diff)).toBe(valid);
    expect(isValidDiff(diff)).toBe(valid);
  });

  it('agrees on every entry of the corpus (single sweep)', () => {
    for (const [label, diff] of corpus) {
      expect(isValidDiff(diff), label).toBe(isValidUnifiedDiff(diff));
    }
  });
});
