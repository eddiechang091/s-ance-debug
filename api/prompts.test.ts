/**
 * Tests for the suspectLines line-number convention in the prompt builders.
 */

import { describe, it, expect } from 'vitest';
import {
  buildOldSysadminPrompt,
  buildCompilerPrompt,
  buildRubberDuckPrompt,
  buildSynthesisPrompt,
  countErrorLines,
  numberErrorLines,
  type PersonaInput,
} from './prompts';
import { samples } from '../src/lib/samples';

const reactSample = samples.find((s) => s.id === 'react-undefined');
if (!reactSample) throw new Error('react-undefined sample missing');
const REACT_ERROR = reactSample.error;

const personas: PersonaInput[] = [
  {
    name: 'Old Sysadmin',
    response: { diagnosis: 'd', suspectLines: [24], fix: 'f' },
  },
  { name: 'Compiler', response: null },
];

const builders: Array<[string, (errorText: string) => string]> = [
  ['old sysadmin', buildOldSysadminPrompt],
  ['compiler', buildCompilerPrompt],
  ['rubber duck', buildRubberDuckPrompt],
  ['synthesis', (e) => buildSynthesisPrompt(e, personas)],
];

describe('line counting and numbering helpers', () => {
  it('counts the 9 lines of the React sample', () => {
    expect(countErrorLines(REACT_ERROR)).toBe(9);
  });

  it('prefixes each line with L<n>: starting at 1', () => {
    expect(numberErrorLines('a\nb\nc')).toBe('L1: a\nL2: b\nL3: c');
  });

  it('keeps blank lines numbered', () => {
    expect(numberErrorLines('a\n\nb')).toBe('L1: a\nL2: \nL3: b');
  });

  it('treats \\r\\n, \\r and \\n as one line break each (same rule as Planchette)', () => {
    expect(countErrorLines('a\r\nb\rc\nd')).toBe(4);
    expect(numberErrorLines('a\r\nb')).toBe('L1: a\nL2: b');
  });
});

describe.each(builders)('%s prompt: suspectLines convention', (_name, build) => {
  it('states that suspectLines are 1-based lines of the pasted text as numbered', () => {
    const prompt = build(REACT_ERROR);
    expect(prompt).toContain('1-based line number of the pasted error text');
    expect(prompt).toContain('as numbered above');
  });

  it('states the valid range 1..N using the real line count', () => {
    const prompt = build(REACT_ERROR);
    expect(prompt).toContain('within 1..9');
    expect(prompt).toContain('where 9 is the number of lines in the pasted text');
  });

  it('forbids using source-file line numbers from inside the error', () => {
    const prompt = build(REACT_ERROR);
    expect(prompt).toContain('Do NOT use line numbers from source files');
  });

  it('range follows the length of the pasted text', () => {
    const prompt = build('line one\nline two\nline three');
    expect(prompt).toContain('within 1..3');
    expect(prompt).not.toContain('within 1..9');
  });

  it('contains the pasted error with every line numbered', () => {
    const prompt = build(REACT_ERROR);
    expect(prompt).toContain(numberErrorLines(REACT_ERROR));
    const lines = REACT_ERROR.split(/\r\n|\r|\n/);
    expect(lines).toHaveLength(9);
    lines.forEach((line, i) => {
      expect(prompt).toContain(`L${i + 1}: ${line}`);
    });
  });

  it('does not include the pasted error un-numbered', () => {
    const prompt = build(REACT_ERROR);
    // The raw multi-line text (without L<n>: prefixes) must not appear verbatim.
    expect(prompt).not.toContain(REACT_ERROR);
  });
});

describe('synthesis prompt', () => {
  it('tells the model to use the numbered-error convention for the final suspectLines', () => {
    const prompt = buildSynthesisPrompt(REACT_ERROR, personas);
    expect(prompt).toContain('1-based numbering of the pasted error above');
    expect(prompt).toContain('Drop any ghost line number outside 1..9');
  });
});