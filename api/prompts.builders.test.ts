/**
 * Task 4.1 unit tests for the prompt builders in api/prompts.ts that
 * api/prompts.test.ts does not cover: persona identity, the strict-JSON
 * contracts, the synthesis prompt's use of persona output, and line helpers.
 */

import { describe, expect, it } from 'vitest';
import {
  buildCompilerPrompt,
  buildOldSysadminPrompt,
  buildRubberDuckPrompt,
  buildSynthesisPrompt,
  countErrorLines,
  numberErrorLines,
  splitErrorLines,
  suspectLinesConvention,
  type PersonaInput,
} from './prompts';

const ERROR = 'TypeError: boom\n    at a (x.ts:24:1)\n    at b (y.ts:5:1)';

describe('line helpers', () => {
  it('splitErrorLines returns one empty entry for an empty string', () => {
    expect(splitErrorLines('')).toEqual(['']);
    expect(countErrorLines('')).toBe(1);
    expect(numberErrorLines('')).toBe('L1: ');
  });

  it('a trailing newline adds one empty numbered line', () => {
    expect(splitErrorLines('a\n')).toEqual(['a', '']);
    expect(countErrorLines('a\n')).toBe(2);
    expect(numberErrorLines('a\n')).toBe('L1: a\nL2: ');
  });

  it('a single line is line 1 of 1', () => {
    expect(countErrorLines('only')).toBe(1);
    expect(suspectLinesConvention('only')).toContain('within 1..1');
  });

  it('a CRLF pair is one break, not two', () => {
    expect(splitErrorLines('a\r\nb')).toEqual(['a', 'b']);
    expect(splitErrorLines('a\r\n\r\nb')).toEqual(['a', '', 'b']);
  });

  it('suspectLinesConvention states N and both worked-out constraints', () => {
    const text = suspectLinesConvention('a\nb\nc\nd');
    expect(text).toContain('within 1..4');
    expect(text).toContain('where 4 is the number of lines');
    expect(text).toContain('L1 is the first line');
    expect(text).toContain('Do NOT use line numbers from source files');
  });
});

describe('persona prompts', () => {
  it('each persona has its own voice', () => {
    expect(buildOldSysadminPrompt(ERROR)).toContain('1990s sysadmin');
    expect(buildCompilerPrompt(ERROR)).toContain('compiler ghost');
    expect(buildRubberDuckPrompt(ERROR)).toContain('rubber duck ghost');
  });

  it('the three prompts differ for the same input and do not borrow each other\'s identity', () => {
    const sysadmin = buildOldSysadminPrompt(ERROR);
    const compiler = buildCompilerPrompt(ERROR);
    const duck = buildRubberDuckPrompt(ERROR);
    expect(new Set([sysadmin, compiler, duck]).size).toBe(3);
    expect(sysadmin).not.toContain('compiler ghost');
    expect(compiler).not.toContain('rubber duck ghost');
    expect(duck).not.toContain('1990s sysadmin');
  });

  it.each([
    ['sysadmin', buildOldSysadminPrompt],
    ['compiler', buildCompilerPrompt],
    ['rubber duck', buildRubberDuckPrompt],
  ])('%s prompt demands strict JSON with diagnosis, suspectLines and fix', (_name, build) => {
    const prompt = build(ERROR);
    expect(prompt).toContain('Return ONLY valid JSON');
    expect(prompt).toContain('"diagnosis"');
    expect(prompt).toContain('"suspectLines"');
    expect(prompt).toContain('"fix"');
    expect(prompt).not.toContain('"summary"');
  });

  it.each([
    ['sysadmin', buildOldSysadminPrompt],
    ['compiler', buildCompilerPrompt],
    ['rubber duck', buildRubberDuckPrompt],
  ])('%s prompt ends with the JSON block (the answer format comes last)', (_name, build) => {
    const prompt = build(ERROR);
    expect(prompt.trimEnd().endsWith('}')).toBe(true);
    expect(prompt.indexOf('Return ONLY valid JSON')).toBeGreaterThan(prompt.indexOf('L3: '));
  });

  it('numbers CRLF input the same way as LF input', () => {
    expect(buildCompilerPrompt('a\r\nb\r\nc')).toBe(buildCompilerPrompt('a\nb\nc'));
  });

  it('handles an empty string without throwing and reports a range of 1..1', () => {
    const prompt = buildOldSysadminPrompt('');
    expect(prompt).toContain('L1: ');
    expect(prompt).toContain('within 1..1');
  });
});

describe('synthesis prompt', () => {
  const personas: PersonaInput[] = [
    { name: 'Old Sysadmin', response: { diagnosis: 'Env is wrong.', suspectLines: [2, 3], fix: 'Export PORT' } },
    { name: 'Compiler', response: null },
    { name: 'Rubber Duck', response: { diagnosis: 'Did you restart?', suspectLines: [], fix: 'Restart it' } },
  ];

  it('includes each answering ghost\'s diagnosis, suspect lines and fix', () => {
    const prompt = buildSynthesisPrompt(ERROR, personas);
    expect(prompt).toContain('Old Sysadmin:\n  Diagnosis: Env is wrong.\n  Suspect lines: 2, 3\n  Fix: Export PORT');
    expect(prompt).toContain('Rubber Duck:\n  Diagnosis: Did you restart?\n  Suspect lines: \n  Fix: Restart it');
  });

  it('marks a failed ghost as silent without inventing a diagnosis for it', () => {
    const prompt = buildSynthesisPrompt(ERROR, personas);
    expect(prompt).toContain('Compiler: (silent)');
    expect(prompt).not.toContain('Compiler:\n');
  });

  it('keeps the ghosts in the order given', () => {
    const prompt = buildSynthesisPrompt(ERROR, personas);
    const order = ['Old Sysadmin:', 'Compiler:', 'Rubber Duck:'].map((n) => prompt.indexOf(n));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(order.every((i) => i >= 0)).toBe(true);
  });

  it('still builds a prompt when every ghost is silent', () => {
    const prompt = buildSynthesisPrompt(ERROR, personas.map((p) => ({ name: p.name, response: null })));
    expect(prompt).toContain('Old Sysadmin: (silent)');
    expect(prompt).toContain('Compiler: (silent)');
    expect(prompt).toContain('Rubber Duck: (silent)');
    expect(prompt).not.toContain('Diagnosis:');
  });

  it('still builds a prompt for an empty ghost list', () => {
    const prompt = buildSynthesisPrompt(ERROR, []);
    expect(prompt).toContain('Ghost diagnoses:');
    expect(prompt).toContain('within 1..3');
  });

  it('demands strict JSON with summary, rootCause, diff and suspectLines', () => {
    const prompt = buildSynthesisPrompt(ERROR, personas);
    expect(prompt).toContain('Return ONLY valid JSON');
    for (const key of ['"summary"', '"rootCause"', '"diff"', '"suspectLines"']) {
      expect(prompt).toContain(key);
    }
  });

  it('asks for a unified diff with --- and +++ headers and @@ hunks', () => {
    const prompt = buildSynthesisPrompt(ERROR, personas);
    expect(prompt).toContain('unified diff');
    expect(prompt).toContain('--- and +++ headers and @@ hunks');
  });

  it('shows the pasted error with every line numbered, and the range follows its length', () => {
    const prompt = buildSynthesisPrompt(ERROR, personas);
    expect(prompt).toContain(numberErrorLines(ERROR));
    expect(prompt).toContain('Drop any ghost line number outside 1..3');
    expect(buildSynthesisPrompt('a\nb', personas)).toContain('Drop any ghost line number outside 1..2');
  });
});
