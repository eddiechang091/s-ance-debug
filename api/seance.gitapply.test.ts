/**
 * Task 4.1 follow-up: the deterministic fallback diffs must be well-formed enough
 * for `git apply --check`. Each diff is applied (check only) in a throwaway temp
 * directory that holds a synthetic file matching the diff's context lines. Real
 * user files will differ, so this proves the patch syntax and hunk counts, not
 * that the hint applies to the user's own code.
 *
 * Skipped when `git` is not available. The temp dir is removed after each test.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDiffHunk, buildFallbackHints } from './seance';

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

describe.skipIf(!gitAvailable())('fallback diffs pass `git apply --check`', () => {
  let dir = '';

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'seance-apply-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Write `files` (LF, UTF-8, no BOM) and the patch, then run `git apply --check`. */
  function check(diff: string, files: Record<string, string>): CheckResult {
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
  }

  it('EADDRINUSE hint applies to a server.js with the matching context', () => {
    const { diff } = buildFallbackHints('Error: listen EADDRINUSE: address already in use :::3000');
    const result = check(diff, { 'server.js': 'const PORT = process.env.PORT || 3000;\napp.listen(PORT);\n' });
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });

  it('control: the old EADDRINUSE header (-1,3 +1,4) is rejected as a corrupt patch', () => {
    const { diff } = buildFallbackHints('EADDRINUSE :::3000');
    const old = diff.replace('@@ -1,2 +1,3 @@', '@@ -1,3 +1,4 @@');
    const result = check(old, { 'server.js': 'const PORT = process.env.PORT || 3000;\napp.listen(PORT);\n' });
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/corrupt patch/i);
  });

  it('ModuleNotFoundError hint creates requirements.txt when it does not exist yet', () => {
    const { diff } = buildFallbackHints("ModuleNotFoundError: No module named 'numpy'");
    const result = check(diff, {});
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });

  it('ModuleNotFoundError hint is refused when requirements.txt already exists (it is a new-file patch)', () => {
    const { diff } = buildFallbackHints("ModuleNotFoundError: No module named 'numpy'");
    const result = check(diff, { 'requirements.txt': 'flask\n' });
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/already exists/i);
  });

  it('Cannot read properties hint applies to code.txt (no frame, so no file name) with the matching line', () => {
    const { diff } = buildFallbackHints("TypeError: Cannot read properties of undefined (reading 'map')");
    const result = check(diff, { 'code.txt': 'const value = obj.map;\n' });
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });

  it('Cannot read property hint with a bracketed name applies', () => {
    const { diff } = buildFallbackHints("Cannot read properties of undefined (reading 'foo-bar')");
    const result = check(diff, { 'code.txt': "const value = obj['foo-bar'];\n" });
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });

  it('generic hint applies to code.txt with the matching first line', () => {
    const { diff } = buildFallbackHints('KaboomError: something else');
    const result = check(diff, { 'code.txt': '// Review the first line of your stack trace\n' });
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });

  it('persona fix hunk (one-line fix) applies at the suspect line', () => {
    const diff = buildDiffHunk('code.txt', 'Check env vars', 4);
    // The hunk has leading but no trailing context, so git requires its context line to be the
    // last line of the file; the placeholder context is a guess in any real file anyway.
    const file = ['one', 'two', 'three', '// Existing code'].join('\n') + '\n';
    const result = check(diff, { 'code.txt': file });
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });

  it('persona fix hunk (multi-line fix) applies', () => {
    const diff = buildDiffHunk('src/app.ts', 'Step one\nStep two\n\nStep four', 2);
    const result = check(diff, { 'src/app.ts': 'first\n// Existing code\n' });
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });

  it('persona fix hunk anchored at line 1 applies', () => {
    const diff = buildDiffHunk('code.txt', 'fix', 1);
    const result = check(diff, { 'code.txt': '// Existing code\n' });
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  });
});
