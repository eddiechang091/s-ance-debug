import { describe, expect, it } from 'vitest';
import { classifyDiffLines, isValidUnifiedDiff, type DiffLineKind } from './DiffView';

const HEADERS = '--- a/app.js\n+++ b/app.js';
const HUNK = '@@ -1,2 +1,2 @@';
const VALID = `${HEADERS}\n${HUNK}\n-old\n+new\n context`;

const kinds = (diff: string): DiffLineKind[] => classifyDiffLines(diff).map((l) => l.kind);

describe('isValidUnifiedDiff', () => {
  it('accepts a diff with ---/+++ headers followed by a hunk header', () => {
    expect(isValidUnifiedDiff(VALID)).toBe(true);
  });

  it('rejects null, undefined, empty and whitespace-only input', () => {
    expect(isValidUnifiedDiff(null)).toBe(false);
    expect(isValidUnifiedDiff(undefined)).toBe(false);
    expect(isValidUnifiedDiff('')).toBe(false);
    expect(isValidUnifiedDiff('  \n\t\n')).toBe(false);
  });

  it('accepts CRLF and bare-CR line endings and a trailing newline', () => {
    expect(isValidUnifiedDiff(VALID.replace(/\n/g, '\r\n'))).toBe(true);
    expect(isValidUnifiedDiff(VALID.replace(/\n/g, '\r'))).toBe(true);
    expect(isValidUnifiedDiff(`${VALID}\n`)).toBe(true);
  });

  it('accepts a hunk header without line counts', () => {
    expect(isValidUnifiedDiff(`${HEADERS}\n@@ -1 +1 @@\n-a\n+b`)).toBe(true);
  });

  it('accepts a hunk header followed by a section heading', () => {
    expect(isValidUnifiedDiff(`${HEADERS}\n@@ -10,3 +10,3 @@ function main() {\n-a\n+b`)).toBe(true);
  });

  it('allows git preamble lines before the file headers', () => {
    expect(isValidUnifiedDiff(`diff --git a/app.js b/app.js\nindex 1..2 100644\n${VALID}`)).toBe(true);
  });

  it('rejects a diff without a hunk header', () => {
    expect(isValidUnifiedDiff(`${HEADERS}\n-old\n+new`)).toBe(false);
  });

  it('rejects headers only', () => {
    expect(isValidUnifiedDiff(HEADERS)).toBe(false);
  });

  it('rejects a missing +++ header', () => {
    expect(isValidUnifiedDiff(`--- a/app.js\n${HUNK}\n-old\n+new`)).toBe(false);
  });

  it('rejects a missing --- header', () => {
    expect(isValidUnifiedDiff(`+++ b/app.js\n${HUNK}\n-old\n+new`)).toBe(false);
  });

  it('requires +++ to immediately follow ---', () => {
    expect(isValidUnifiedDiff(`--- a/app.js\n\n+++ b/app.js\n${HUNK}\n-old\n+new`)).toBe(false);
  });

  it('requires a space after the --- and +++ markers', () => {
    expect(isValidUnifiedDiff(`---a/app.js\n+++b/app.js\n${HUNK}\n-old\n+new`)).toBe(false);
  });

  it('rejects a hunk header that appears only before the file headers', () => {
    expect(isValidUnifiedDiff(`${HUNK}\n${HEADERS}\n-old\n+new`)).toBe(false);
  });

  it('rejects malformed hunk headers', () => {
    expect(isValidUnifiedDiff(`${HEADERS}\n@@ -a,b +c,d @@\n-old\n+new`)).toBe(false);
    expect(isValidUnifiedDiff(`${HEADERS}\n@@ -1,2 +1,2\n-old\n+new`)).toBe(false);
    expect(isValidUnifiedDiff(`${HEADERS}\n @@ -1,2 +1,2 @@\n-old\n+new`)).toBe(false);
  });

  it('rejects plain prose and single lines', () => {
    expect(isValidUnifiedDiff('just some text without proper format')).toBe(false);
    expect(isValidUnifiedDiff('--- a/app.js')).toBe(false);
  });
});

describe('classifyDiffLines', () => {
  it('returns an empty list for an empty string', () => {
    expect(classifyDiffLines('')).toEqual([]);
  });

  it('classifies headers, hunk header, added, removed and context lines in order', () => {
    expect(kinds(VALID)).toEqual(['file-old', 'file-new', 'hunk', 'removed', 'added', 'context']);
  });

  it('keeps each line text verbatim', () => {
    expect(classifyDiffLines(VALID).map((l) => l.text)).toEqual([
      '--- a/app.js',
      '+++ b/app.js',
      '@@ -1,2 +1,2 @@',
      '-old',
      '+new',
      ' context',
    ]);
  });

  it('drops the single empty entry produced by a trailing newline', () => {
    expect(classifyDiffLines(`${VALID}\n`)).toHaveLength(6);
  });

  it('keeps a blank line in the middle of a hunk as context', () => {
    const result = classifyDiffLines(`${HEADERS}\n${HUNK}\n-a\n\n+b`);
    expect(result.map((l) => l.kind)).toEqual(['file-old', 'file-new', 'hunk', 'removed', 'context', 'added']);
    expect(result[4].text).toBe('');
  });

  it('splits CRLF and bare-CR input without leaving carriage returns in the text', () => {
    for (const eol of ['\r\n', '\r']) {
      const result = classifyDiffLines(VALID.replace(/\n/g, eol));
      expect(result).toHaveLength(6);
      expect(result.every((l) => !l.text.includes('\r'))).toBe(true);
      expect(result.map((l) => l.kind)).toEqual(['file-old', 'file-new', 'hunk', 'removed', 'added', 'context']);
    }
  });

  it('treats lines before the first hunk that are not headers as meta', () => {
    expect(kinds(`diff --git a/x b/x\nindex 1..2 100644\n${VALID}`)).toEqual([
      'meta',
      'meta',
      'file-old',
      'file-new',
      'hunk',
      'removed',
      'added',
      'context',
    ]);
  });

  it('does not treat +/- lines before the first hunk as added/removed', () => {
    expect(kinds('-stray\n+stray')).toEqual(['meta', 'meta']);
    expect(kinds('---a\n+++b')).toEqual(['meta', 'meta']);
  });

  it('classifies a removed line that starts with "--- " inside a hunk as removed, not a header', () => {
    const result = classifyDiffLines(`${HEADERS}\n${HUNK}\n--- a comment line\n+++ b increment`);
    expect(result.slice(3).map((l) => l.kind)).toEqual(['removed', 'added']);
  });

  it('classifies "---" and "+++" lines inside a hunk as removed/added', () => {
    const result = classifyDiffLines(`${HEADERS}\n${HUNK}\n---\n+++`);
    expect(result.slice(3).map((l) => l.kind)).toEqual(['removed', 'added']);
  });

  it('marks "\\ No newline at end of file" as meta inside a hunk', () => {
    const result = classifyDiffLines(`${HEADERS}\n${HUNK}\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file`);
    expect(result.map((l) => l.kind)).toEqual([
      'file-old',
      'file-new',
      'hunk',
      'removed',
      'meta',
      'added',
      'meta',
    ]);
  });

  it('classifies every hunk header and keeps the in-hunk state across several hunks', () => {
    const diff = `${HEADERS}\n@@ -1,1 +1,1 @@\n-a\n+b\n@@ -9,1 +9,1 @@\n-c\n+d`;
    expect(kinds(diff)).toEqual(['file-old', 'file-new', 'hunk', 'removed', 'added', 'hunk', 'removed', 'added']);
  });

  it('classifies a hunk header without counts and with a section heading as hunk', () => {
    expect(kinds('@@ -1 +1 @@\n-a')).toEqual(['hunk', 'removed']);
    expect(kinds('@@ -3,2 +3,2 @@ function f() {\n a')).toEqual(['hunk', 'context']);
  });

  it('does not recognise a malformed hunk header', () => {
    expect(kinds(`${HEADERS}\n@@ nonsense @@\n-a`)).toEqual(['file-old', 'file-new', 'meta', 'meta']);
  });

  it('treats everything as meta when there is no hunk header and no file headers', () => {
    expect(kinds('hello\nworld')).toEqual(['meta', 'meta']);
  });
});
