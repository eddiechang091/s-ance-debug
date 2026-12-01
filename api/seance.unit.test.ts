/**
 * Task 4.1 unit tests for api/seance.ts: truncation, rate limit, deterministic
 * fallback regexes and the fallback diff hunk. These complement api/seance.test.ts.
 *
 * Every test loads a fresh copy of the handler (so the in-memory rate-limit store
 * starts empty) with ./otari.js replaced by a recording stub. No network is used.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { samples } from '../src/lib/samples';

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<void>;

interface ChatMessageLike {
  role: string;
  content: string;
}

interface Consensus {
  summary: string;
  rootCause: string;
  diff: string;
  suspectLines: number[];
}

interface SeanceBody {
  personas: Array<{ name: string; response: { diagnosis: string; suspectLines: number[]; fix: string } | null }>;
  consensus: Consensus;
}

/** Decides what the stubbed model returns for a prompt; null means "fail the call". */
type Responder = (prompt: string) => string | null;

const SYNTHESIS_MARKER = 'Three ghosts diagnosed this error';
const VALID_DIFF = '--- a/f.ts\n+++ b/f.ts\n@@ -1,1 +1,1 @@\n-a\n+b';

let prompts: string[] = [];
let responder: Responder = () => null;

function stubOtari(): void {
  vi.doMock('./otari.js', () => ({
    callOtari: async (messages: ChatMessageLike[]) => {
      const prompt = messages[0].content;
      prompts.push(prompt);
      const content = responder(prompt);
      if (content === null) throw new Error('stubbed model failure');
      return { choices: [{ message: { content } }] };
    },
    extractContent: (r: { choices: Array<{ message: { content: string } }> }) => r.choices[0].message.content,
  }));
}

async function loadHandler(): Promise<Handler> {
  vi.resetModules();
  stubOtari();
  const mod = (await import('./seance')) as { default: Handler };
  return mod.default;
}

function makeRequest(
  body: unknown,
  headers: Record<string, string | string[]> = { 'x-forwarded-for': '203.0.113.1' },
  socket: { remoteAddress?: string } | null = { remoteAddress: '198.51.100.9' },
  method = 'POST'
): VercelRequest {
  return { method, body, headers, socket } as unknown as VercelRequest;
}

function makeResponse() {
  const json = vi.fn();
  const status = vi.fn((_code: number) => ({ json }));
  return { res: { status, json } as unknown as VercelResponse, status, json };
}

async function call(handler: Handler, req: VercelRequest) {
  const { res, status, json } = makeResponse();
  await handler(req, res);
  const code: number | undefined = status.mock.calls[0]?.[0];
  const payload = json.mock.calls[0]?.[0] as unknown;
  return { code, payload };
}

async function seance(errorText: string, ip = '203.0.113.1'): Promise<SeanceBody> {
  const handler = await loadHandler();
  const { code, payload } = await call(handler, makeRequest({ errorText }, { 'x-forwarded-for': ip }));
  expect(code).toBe(200);
  return payload as SeanceBody;
}

const personaJson = (over: Partial<{ diagnosis: string; suspectLines: number[]; fix: string }> = {}) =>
  JSON.stringify({ diagnosis: 'Diagnosis. More.', suspectLines: [1], fix: 'Do the thing', ...over });

beforeEach(() => {
  prompts = [];
  responder = () => null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock('./otari.js');
});

describe('request validation and truncation (REQ-1)', () => {
  it('rejects a null body and a non-object body with 400', async () => {
    const handler = await loadHandler();
    expect(await call(handler, makeRequest(null))).toEqual({ code: 400, payload: { error: 'Invalid request body' } });
    expect(await call(handler, makeRequest('errorText'))).toEqual({ code: 400, payload: { error: 'Invalid request body' } });
  });

  it('rejects a null errorText as not a string', async () => {
    const handler = await loadHandler();
    expect(await call(handler, makeRequest({ errorText: null }))).toEqual({
      code: 400,
      payload: { error: 'errorText must be a string' },
    });
  });

  it('does not call the model for rejected requests', async () => {
    const handler = await loadHandler();
    await call(handler, makeRequest({ errorText: '   ' }));
    expect(prompts).toHaveLength(0);
  });

  it('passes text of exactly 8,000 chars to the model unchanged', async () => {
    const text = 'H' + 'x'.repeat(7999);
    expect(text).toHaveLength(8000);
    await seance(text);
    expect(prompts[0]).toContain(`L1: ${text}`);
  });

  it('drops the first char of 8,001 chars (keeps the last 8,000)', async () => {
    const text = 'H' + 'x'.repeat(8000);
    expect(text).toHaveLength(8001);
    await seance(text);
    expect(prompts[0]).toContain(`L1: ${'x'.repeat(8000)}`);
    expect(prompts[0]).not.toContain('L1: H');
  });

  it('keeps the tail, not the head, of a long multi-line trace', async () => {
    const head = 'HEAD-MARKER\n' + 'a'.repeat(9000) + '\n';
    const tail = 'line-b\nTAIL-MARKER';
    await seance(head + tail);
    expect(prompts[0]).not.toContain('HEAD-MARKER');
    expect(prompts[0]).toContain('TAIL-MARKER');
  });

  it('counts the valid line range after truncation, not before', async () => {
    // 3 lines of 4,000 chars => 12,002 chars; the last 8,000 chars span the last line and part of the 2nd.
    const line = 'y'.repeat(4000);
    await seance([line, line, line].join('\n'));
    expect(prompts[0]).toContain('within 1..2');
  });

  it('does not trim surrounding whitespace of valid input before sending it', async () => {
    await seance('  indented error');
    expect(prompts[0]).toContain('L1:   indented error');
  });

  it('sends the same truncated text to all three personas', async () => {
    await seance('H' + 'x'.repeat(8000));
    expect(prompts).toHaveLength(3);
    for (const p of prompts) expect(p).toContain(`L1: ${'x'.repeat(8000)}`);
  });
});

describe('rate limit (REQ-7)', () => {
  const T0 = Date.UTC(2025, 0, 1, 12, 0, 0);

  async function hit(handler: Handler, ip: string): Promise<number | undefined> {
    return (await call(handler, makeRequest({ errorText: 'boom' }, { 'x-forwarded-for': ip }))).code;
  }

  it('allows exactly 20 requests per IP in a window, then answers 429 with the spirits message', async () => {
    const handler = await loadHandler();
    for (let i = 0; i < 20; i++) expect(await hit(handler, '10.1.0.1')).toBe(200);
    const blocked = await call(handler, makeRequest({ errorText: 'boom' }, { 'x-forwarded-for': '10.1.0.1' }));
    expect(blocked).toEqual({ code: 429, payload: { error: 'The spirits are tired — wait a minute.' } });
    expect(await hit(handler, '10.1.0.1')).toBe(429);
  });

  it('stays blocked at exactly 60,000 ms and unblocks just after the window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    const handler = await loadHandler();
    for (let i = 0; i < 20; i++) await hit(handler, '10.2.0.1');
    expect(await hit(handler, '10.2.0.1')).toBe(429);

    vi.setSystemTime(T0 + 60000);
    expect(await hit(handler, '10.2.0.1')).toBe(429);

    vi.setSystemTime(T0 + 60001);
    expect(await hit(handler, '10.2.0.1')).toBe(200);
  });

  it('starts a fresh count of 20 after the window rolls over', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    const handler = await loadHandler();
    for (let i = 0; i < 20; i++) await hit(handler, '10.3.0.1');

    vi.setSystemTime(T0 + 61000);
    for (let i = 0; i < 20; i++) expect(await hit(handler, '10.3.0.1')).toBe(200);
    expect(await hit(handler, '10.3.0.1')).toBe(429);
  });

  it('keeps counting inside the window (no reset at 59 s)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    const handler = await loadHandler();
    for (let i = 0; i < 10; i++) await hit(handler, '10.4.0.1');
    vi.setSystemTime(T0 + 59000);
    for (let i = 0; i < 10; i++) expect(await hit(handler, '10.4.0.1')).toBe(200);
    expect(await hit(handler, '10.4.0.1')).toBe(429);
  });

  it('isolates IPs: one blocked IP does not block another', async () => {
    const handler = await loadHandler();
    for (let i = 0; i < 21; i++) await hit(handler, '10.5.0.1');
    expect(await hit(handler, '10.5.0.1')).toBe(429);
    expect(await hit(handler, '10.5.0.2')).toBe(200);
  });

  it('expired-entry cleanup removes only expired IPs, never a live one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    const handler = await loadHandler();
    await hit(handler, '10.6.0.2'); // window ends at T0 + 60 s

    vi.setSystemTime(T0 + 40000);
    for (let i = 0; i < 20; i++) await hit(handler, '10.6.0.1'); // window ends at T0 + 100 s

    vi.setSystemTime(T0 + 70000);
    vi.spyOn(Math, 'random').mockReturnValue(0); // force the cleanup sweep
    expect(await hit(handler, '10.6.0.2')).toBe(200);
    expect(await hit(handler, '10.6.0.1')).toBe(429);
  });

  it('keys on the first address of x-forwarded-for', async () => {
    const handler = await loadHandler();
    const send = (xff: string) => call(handler, makeRequest({ errorText: 'boom' }, { 'x-forwarded-for': xff }));
    for (let i = 0; i < 20; i++) await send('10.7.0.1, 172.16.0.5');
    expect((await send('10.7.0.1, 172.16.0.99')).code).toBe(429);
    expect((await send('10.7.0.1')).code).toBe(429);
    expect((await send('10.7.0.2, 10.7.0.1')).code).toBe(200);
  });

  it('uses the first entry when x-forwarded-for arrives as an array', async () => {
    const handler = await loadHandler();
    const send = (xff: string[]) => call(handler, makeRequest({ errorText: 'boom' }, { 'x-forwarded-for': xff }));
    for (let i = 0; i < 20; i++) await send(['10.8.0.1', '10.8.0.2']);
    expect((await send(['10.8.0.1'])).code).toBe(429);
    expect((await send(['10.8.0.2'])).code).toBe(200);
  });

  it('falls back to x-real-ip, then to the socket address, then to "unknown"', async () => {
    const handler = await loadHandler();

    for (let i = 0; i < 20; i++) await call(handler, makeRequest({ errorText: 'boom' }, { 'x-real-ip': '10.9.0.1' }));
    expect((await call(handler, makeRequest({ errorText: 'boom' }, { 'x-real-ip': '10.9.0.1' }))).code).toBe(429);

    for (let i = 0; i < 20; i++) await call(handler, makeRequest({ errorText: 'boom' }, {}, { remoteAddress: '10.9.0.2' }));
    expect((await call(handler, makeRequest({ errorText: 'boom' }, {}, { remoteAddress: '10.9.0.2' }))).code).toBe(429);
    expect((await call(handler, makeRequest({ errorText: 'boom' }, {}, { remoteAddress: '10.9.0.3' }))).code).toBe(200);

    for (let i = 0; i < 20; i++) await call(handler, makeRequest({ errorText: 'boom' }, {}, null));
    expect((await call(handler, makeRequest({ errorText: 'boom' }, {}, {}))).code).toBe(429);
  });

  it('counts invalid requests toward the limit (429 is checked before validation)', async () => {
    const handler = await loadHandler();
    const bad = () => call(handler, makeRequest({ errorText: '' }, { 'x-forwarded-for': '10.10.0.1' }));
    for (let i = 0; i < 20; i++) expect((await bad()).code).toBe(400);
    expect((await bad()).code).toBe(429);
  });

  it('does not count rejected methods toward the limit', async () => {
    const handler = await loadHandler();
    const ip = { 'x-forwarded-for': '10.11.0.1' };
    for (let i = 0; i < 25; i++) expect((await call(handler, makeRequest({}, ip, null, 'GET'))).code).toBe(405);
    expect((await call(handler, makeRequest({ errorText: 'boom' }, ip))).code).toBe(200);
  });
});

describe('deterministic fallback hints when every persona fails (REQ-3)', () => {
  const sample = (id: string): string => {
    const found = samples.find((s) => s.id === id);
    if (!found) throw new Error(`sample ${id} missing`);
    return found.error;
  };

  it('EADDRINUSE: extracts the port from the built-in sample and builds a server.js hunk', async () => {
    const { consensus } = await seance(sample('eaddrinuse'));
    expect(consensus.rootCause).toBe('Port already in use');
    expect(consensus.suspectLines).toEqual([1]);
    expect(consensus.diff.startsWith('--- a/server.js\n+++ b/server.js\n@@ ')).toBe(true);
    expect(consensus.diff).toContain('Kill the process on port 3000');
    expect(consensus.diff).toContain('process.env.PORT || 3000');
  });

  it('EADDRINUSE: matches case-insensitively and handles IPv4, bracketed IPv6 and 5-digit ports', async () => {
    expect((await seance('eaddrinuse: address already in use 127.0.0.1:5000')).consensus.diff).toContain('|| 5000');
    expect((await seance('EADDRINUSE: address already in use [::]:8080')).consensus.diff).toContain('|| 8080');
    expect((await seance('EADDRINUSE 0.0.0.0:49152')).consensus.diff).toContain('|| 49152');
  });

  it('EADDRINUSE without a port number falls through to the generic hint', async () => {
    const { consensus } = await seance('Error: EADDRINUSE');
    expect(consensus.rootCause).toBe('Unable to determine root cause without spirit guidance');
  });

  it('ModuleNotFoundError: extracts the module from the built-in sample and builds a requirements.txt hunk', async () => {
    const { consensus } = await seance(sample('python-modulenotfound'));
    expect(consensus.rootCause).toBe('Python module not found');
    expect(consensus.suspectLines).toEqual([2]);
    // Updated (item 3 of the 4.1 follow-up): the old expectation `-1,0 +1,1` encoded the bad hunk header.
    // A pure addition into a new file is `--- /dev/null` with `-0,0 +1,N`.
    // Updated (4.2 follow-up, fix c): `database` is not a known import/package mismatch, so the diff
    // keeps the import name and adds a `#` comment line asking the user to confirm the package name.
    expect(consensus.diff).toBe(
      "--- /dev/null\n+++ b/requirements.txt\n@@ -0,0 +1,2 @@\n+# NOTE: confirm the PyPI package name for the import 'database'\n+database"
    );
  });

  it('ModuleNotFoundError: handles dotted names and is case-insensitive', async () => {
    expect((await seance("ModuleNotFoundError: No module named 'pkg.sub'")).consensus.diff).toContain('+pkg.sub');
    // Updated (4.2 follow-up, fix c): the import `yaml` is installed by the package PyYAML.
    expect((await seance('modulenotfounderror: no module named "yaml"')).consensus.diff).toContain('+PyYAML');
  });

  it('ModuleNotFoundError without a quoted module name falls through to the generic hint', async () => {
    const { consensus } = await seance('ModuleNotFoundError: No module named numpy');
    expect(consensus.rootCause).toBe('Unable to determine root cause without spirit guidance');
  });

  it('Cannot read properties: uses the property from the built-in React sample', async () => {
    const { consensus } = await seance(sample('react-undefined'));
    expect(consensus.rootCause).toBe('Attempting to access property of undefined or null');
    expect(consensus.suspectLines).toEqual([2]);
    expect(consensus.diff).toContain('-const value = obj.map;');
    expect(consensus.diff).toContain('+const value = obj?.map;');
  });

  it('Cannot read properties: accepts double quotes and "of null"', async () => {
    const { consensus } = await seance('TypeError: Cannot read properties of null (reading "items")');
    expect(consensus.diff).toContain('+const value = obj?.items;');
  });

  it('prefers EADDRINUSE over the other patterns when several match', async () => {
    const { consensus } = await seance("EADDRINUSE :::4000\nModuleNotFoundError: No module named 'x'\nCannot read properties of undefined (reading 'y')");
    expect(consensus.rootCause).toBe('Port already in use');
  });

  it('prefers ModuleNotFoundError over Cannot read properties when both match', async () => {
    const { consensus } = await seance("Cannot read properties of undefined (reading 'y')\nModuleNotFoundError: No module named 'x'");
    expect(consensus.rootCause).toBe('Python module not found');
  });

  it('returns the generic hint with a valid-looking hunk for unrecognised errors', async () => {
    const { consensus } = await seance('KaboomError: something else entirely');
    expect(consensus.summary).toBe('The spirits are silent. Check the first frame of your stack trace for clues.');
    expect(consensus.suspectLines).toEqual([1]);
    expect(consensus.diff.startsWith('--- a/code.txt\n+++ b/code.txt\n@@ -1,1 +1,2 @@')).toBe(true);
  });

  it('uses the "spirits are silent" summary for every matched pattern', async () => {
    const { consensus } = await seance('EADDRINUSE :::3000');
    expect(consensus.summary).toBe('The spirits are silent, but the signs point to a common issue.');
  });

  it('marks all three personas silent in the payload', async () => {
    const body = await seance('EADDRINUSE :::3000');
    expect(body.personas.map((p) => [p.name, p.response])).toEqual([
      ['Old Sysadmin', null],
      ['Compiler', null],
      ['Rubber Duck', null],
    ]);
  });

  it('does not run a synthesis call when all personas fail', async () => {
    await seance('EADDRINUSE :::3000');
    expect(prompts).toHaveLength(3);
    expect(prompts.some((p) => p.includes(SYNTHESIS_MARKER))).toBe(false);
  });
});

describe('persona-based fallback consensus and diff hunk wrapping (REQ-3)', () => {
  /** Personas answer per their prompt; synthesis fails unless `synthesis` is given. */
  function personasAnswer(
    byPersona: Partial<Record<'sysadmin' | 'compiler' | 'duck', string | null>>,
    synthesis: string | null = null
  ): void {
    responder = (prompt) => {
      if (prompt.includes(SYNTHESIS_MARKER)) return synthesis;
      if (prompt.includes('1990s sysadmin')) return byPersona.sysadmin ?? null;
      if (prompt.includes('compiler ghost')) return byPersona.compiler ?? null;
      if (prompt.includes('rubber duck ghost')) return byPersona.duck ?? null;
      return null;
    };
  }

  const FIVE_LINES = ['one', 'two', 'three', 'four', 'five'].join('\n');

  it('wraps the persona fix into a one-line-context hunk anchored at the first suspect line', async () => {
    personasAnswer({ sysadmin: personaJson({ suspectLines: [4], fix: 'Check env vars' }) });
    const { consensus } = await seance(FIVE_LINES);
    expect(consensus.diff).toBe(
      '--- a/code.txt\n+++ b/code.txt\n@@ -4,1 +4,2 @@\n // Existing code\n+// FIX: Check env vars'
    );
    expect(consensus.suspectLines).toEqual([4]);
  });

  it('anchors at line 1 when the persona gave no suspect lines', async () => {
    personasAnswer({ sysadmin: personaJson({ suspectLines: [] }) });
    const { consensus } = await seance(FIVE_LINES);
    expect(consensus.diff).toContain('@@ -1,1 +1,2 @@');
    expect(consensus.suspectLines).toEqual([]);
  });

  it('uses the first persona that answered when earlier ones are silent', async () => {
    personasAnswer({ compiler: personaJson({ fix: 'compiler fix' }), duck: personaJson({ fix: 'duck fix' }) });
    const { consensus } = await seance(FIVE_LINES);
    expect(consensus.summary).toBe(
      'The spirits convened but could not reach full consensus. Compiler provided the strongest lead.'
    );
    expect(consensus.diff).toContain('+// FIX: compiler fix');
    expect(consensus.diff).not.toContain('duck fix');
  });

  it('takes the first sentence of the diagnosis as the root cause', async () => {
    personasAnswer({ sysadmin: personaJson({ diagnosis: 'Port is taken. Another process owns it.' }) });
    expect((await seance(FIVE_LINES)).consensus.rootCause).toBe('Port is taken.');
  });

  it('appends a full stop when the diagnosis has none', async () => {
    personasAnswer({ sysadmin: personaJson({ diagnosis: 'Port is taken' }) });
    expect((await seance(FIVE_LINES)).consensus.rootCause).toBe('Port is taken.');
  });

  it('names the file after the first "at/in/from <file>" reference in the error', async () => {
    personasAnswer({ sysadmin: personaJson() });
    expect((await seance('Error: boom\n    at src/app.ts:10:5')).consensus.diff.startsWith('--- a/src/app.ts\n+++ b/src/app.ts\n')).toBe(true);
    expect((await seance('Traceback\n  File "x", line 3, in server.py')).consensus.diff).toContain('--- a/server.py\n');
    expect((await seance('at Main.java:12')).consensus.diff).toContain('--- a/Main.java\n');
  });

  it('defaults the file to code.txt when no file is referenced', async () => {
    personasAnswer({ sysadmin: personaJson() });
    expect((await seance('Error: boom')).consensus.diff).toContain('--- a/code.txt\n+++ b/code.txt\n');
  });

  it('tells the synthesis prompt which ghosts were silent and what the others said', async () => {
    personasAnswer({ compiler: personaJson({ diagnosis: 'Compiler saw it.', suspectLines: [2, 3], fix: 'compiler fix' }) });
    await seance(FIVE_LINES);
    const synthesis = prompts.find((p) => p.includes(SYNTHESIS_MARKER));
    expect(synthesis).toBeDefined();
    expect(synthesis).toContain('Old Sysadmin: (silent)');
    expect(synthesis).toContain('Rubber Duck: (silent)');
    expect(synthesis).toContain('Compiler:\n  Diagnosis: Compiler saw it.\n  Suspect lines: 2, 3\n  Fix: compiler fix');
  });

  describe('synthesis acceptance (server-side diff check)', () => {
    const synth = (over: Record<string, unknown>) =>
      JSON.stringify({ summary: 's', rootCause: 'r', diff: VALID_DIFF, suspectLines: [1], ...over });

    it('accepts a synthesis whose diff has ---, +++ and @@, and passes it through unchanged', async () => {
      personasAnswer({ sysadmin: personaJson() }, synth({}));
      const { consensus } = await seance(FIVE_LINES);
      expect(consensus).toEqual({ summary: 's', rootCause: 'r', diff: VALID_DIFF, suspectLines: [1] });
    });

    it.each([
      ['no @@ hunk marker', '--- a/f\n+++ b/f\n-a\n+b'],
      ['no +++ header', '--- a/f\n@@ -1 +1 @@\n-a\n+b'],
      ['no --- header', '+++ b/f\n@@ -1 +1 @@\n-a\n+b'],
      ['empty diff', ''],
    ])('falls back to the persona hunk when the synthesis diff has %s', async (_label, diff) => {
      personasAnswer({ sysadmin: personaJson({ fix: 'persona fix' }) }, synth({ diff }));
      const { consensus } = await seance(FIVE_LINES);
      expect(consensus.diff).toContain('+// FIX: persona fix');
      expect(consensus.summary).toContain('could not reach full consensus');
    });

    it.each([
      ['summary is not a string', { summary: 1 }],
      ['rootCause is missing', { rootCause: undefined }],
      ['suspectLines is not an array', { suspectLines: '1' }],
    ])('falls back when %s', async (_label, over) => {
      personasAnswer({ sysadmin: personaJson({ fix: 'persona fix' }) }, synth(over));
      const { consensus } = await seance(FIVE_LINES);
      expect(consensus.summary).toContain('could not reach full consensus');
    });

    it('falls back when the synthesis call itself fails', async () => {
      personasAnswer({ sysadmin: personaJson({ fix: 'persona fix' }) }, null);
      const { consensus } = await seance(FIVE_LINES);
      expect(consensus.diff).toContain('+// FIX: persona fix');
    });
  });
});
