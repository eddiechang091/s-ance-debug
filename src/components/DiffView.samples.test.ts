/**
 * Task 4.2 fixture tests: each built-in sample from src/lib/samples.ts is POSTed through
 * the real handler in api/seance.ts. Only the Otari call boundary (callOtari in
 * api/otari.ts) is stubbed. Persona fan-out, synthesis, the fallback builders, the
 * suspect-line clamp and the diff validators all run for real.
 *
 * Scenario a: every model call fails (a timeout), so the deterministic fallback builds the diff.
 * Scenario b: persona and synthesis calls return well-formed JSON, so the synthesis diff is returned.
 *
 * The validator parity check sits in this file, next to DiffView.hunks.test.ts, because
 * the client validator isValidUnifiedDiff lives in a .tsx component. This is the same
 * pattern DiffView.hunks.test.ts uses to import isValidDiff from api/seance.
 *
 * Stub style follows api/seance.test.ts: vi.doMock of the otari module, then vi.resetModules
 * and a fresh dynamic import of the handler so the in-memory rate limiter starts empty.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { isValidDiff } from '../../api/seance';
import { samples } from '../lib/samples';
import { isValidUnifiedDiff } from './DiffView';

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<void>;

interface Consensus {
  summary: string;
  rootCause: string;
  diff: string;
  suspectLines: number[];
}

interface SeanceBody {
  personas: Array<{
    name: string;
    response: { diagnosis: string; suspectLines: number[]; fix: string } | null;
  }>;
  consensus: Consensus;
}

interface SampleFixture {
  sampleId: string;
  /** Scenario a: the deterministic fallback in api/seance.ts (buildFallbackHints). */
  fallback: {
    /** The first three lines of the returned diff, exact. */
    head: string[];
    /** Lines the hunk must contain, exact. */
    changedLines: string[];
    rootCause: string;
    /** The first stack frame of the sample (line 2); line 1 for EADDRINUSE, whose frames are Node internals. */
    suspectLines: number[];
  };
  /** Scenario b: the JSON each persona call returns. */
  persona: { diagnosis: string; suspectLines: number[]; fix: string };
  /** Scenario b: the JSON the synthesis call returns. */
  synthesis: {
    summary: string;
    rootCause: string;
    diff: string;
    /** Returned by the stub. The handler drops every value outside 1..lineCount. */
    suspectLines: number[];
    keptSuspectLines: number[];
    /** Text the first kept suspect line must contain in the pasted sample. */
    keptLineText: string;
    /** File and hunk start line the synthesis diff targets. */
    target: { file: string; line: number };
    /** `file:line` as the pasted sample names it, or null when the sample names no such line. */
    traceRef: string | null;
  };
}

const FIXTURES: SampleFixture[] = [
  {
    sampleId: 'react-undefined',
    fallback: {
      head: ['--- a/src/components/UserList.tsx', '+++ b/src/components/UserList.tsx', '@@ -1,1 +1,1 @@'],
      changedLines: [
        '-const value = obj.map;',
        '+const value = obj?.map; // or check if (obj) first',
      ],
      rootCause: 'Attempting to access property of undefined or null',
      suspectLines: [2],
    },
    persona: {
      diagnosis:
        'data was undefined when UserList rendered. The API result was never checked. Guard data.users before mapping.',
      suspectLines: [2],
      fix: 'Check that data.users is an array before calling map on it.',
    },
    synthesis: {
      summary:
        'All three ghosts blame an API result that was used without a check. The fix guards data.users before map.',
      rootCause: 'data.users was undefined when UserList rendered.',
      diff: [
        '--- a/src/components/UserList.tsx',
        '+++ b/src/components/UserList.tsx',
        '@@ -24,1 +24,1 @@',
        '-  {data.users.map((user) => (',
        '+  {(data?.users ?? []).map((user) => (',
      ].join('\n'),
      suspectLines: [2, 24],
      keptSuspectLines: [2],
      keptLineText: 'UserList.tsx:24:15',
      target: { file: 'src/components/UserList.tsx', line: 24 },
      traceRef: 'UserList.tsx:24',
    },
  },
  {
    sampleId: 'python-modulenotfound',
    fallback: {
      head: ['--- /dev/null', '+++ b/requirements.txt', '@@ -0,0 +1,2 @@'],
      changedLines: ["+# NOTE: confirm the PyPI package name for the import 'database'", '+database'],
      rootCause: 'Python module not found',
      suspectLines: [2],
    },
    persona: {
      diagnosis:
        'The database module is missing from the virtual environment. The import may not match the package name. Check the import path first.',
      suspectLines: [3],
      fix: 'Install the database package into the venv and list it in requirements.txt.',
    },
    synthesis: {
      summary:
        'The ghosts agree server.py imports a module the virtual environment does not provide. The fix points the import at the app package.',
      rootCause: 'The database import does not resolve to an installed module.',
      diff: [
        '--- a/server.py',
        '+++ b/server.py',
        '@@ -12,1 +12,1 @@',
        '-from database import query_users',
        '+from app.database import query_users',
      ].join('\n'),
      suspectLines: [3, 12],
      keptSuspectLines: [3],
      keptLineText: 'from database import query_users',
      target: { file: 'server.py', line: 12 },
      traceRef: 'server.py:12',
    },
  },
  {
    sampleId: 'eaddrinuse',
    fallback: {
      head: ['--- a/server.js', '+++ b/server.js', '@@ -1,2 +1,3 @@'],
      changedLines: [
        '+// FIX: Kill the process on port 3000, or change to a different port',
        ' const PORT = process.env.PORT || 3000;',
      ],
      rootCause: 'Port already in use',
      suspectLines: [1],
    },
    persona: {
      diagnosis:
        'Another process already holds port 3000. The old server probably did not exit cleanly. Check for it before changing code.',
      suspectLines: [1],
      fix: 'Stop the process listening on port 3000, or set PORT to a free port.',
    },
    synthesis: {
      summary:
        'The ghosts agree the server tried to bind port 3000 while another process held it. The fix reads the port from the environment and falls back to 3001.',
      rootCause: 'Port 3000 is already bound by another process.',
      diff: [
        '--- a/server.js',
        '+++ b/server.js',
        '@@ -1,1 +1,2 @@',
        '-app.listen(3000);',
        '+const PORT = process.env.PORT || 3001;',
        '+app.listen(PORT);',
      ].join('\n'),
      suspectLines: [1, 99],
      keptSuspectLines: [1],
      keptLineText: 'EADDRINUSE',
      target: { file: 'server.js', line: 1 },
      traceRef: null,
    },
  },
];

const SYNTHESIS_MARKER = 'Three ghosts diagnosed this error';
// Sorted key names of the consensus object: the shape from the handler contract.
const CONSENSUS_KEYS = ['diff', 'rootCause', 'summary', 'suspectLines'];

/** Prompts the stubbed Otari boundary received, in call order. */
let prompts: string[] = [];
/** Content the stub returns for a prompt. null makes that call fail like a timeout. */
let respond: (prompt: string) => string | null = () => null;

/** Fresh handler module with ./otari.js replaced by the stub (same style as api/seance.test.ts). */
async function loadHandler(): Promise<Handler> {
  vi.resetModules();
  vi.doMock('../../api/otari.js', () => ({
    callOtari: async (messages: Array<{ content: string }>) => {
      const prompt = messages[0].content;
      prompts.push(prompt);
      const content = respond(prompt);
      if (content === null) throw new Error('Otari API timeout after 25 seconds (model: stub)');
      return { choices: [{ message: { role: 'assistant', content } }] };
    },
    extractContent: (r: { choices: Array<{ message: { content: string } }> }) =>
      r.choices[0].message.content,
  }));
  const mod = (await import('../../api/seance')) as { default: Handler };
  return mod.default;
}

/** POST { errorText } through the real handler and return the status and JSON body. */
async function postSeance(errorText: string): Promise<{ status: number; body: SeanceBody }> {
  const handler = await loadHandler();
  const sent: { status: number; body?: SeanceBody } = { status: 0 };
  const req = {
    method: 'POST',
    body: { errorText },
    headers: { 'x-forwarded-for': '203.0.113.7' },
    socket: { remoteAddress: '203.0.113.7' },
  } as unknown as VercelRequest;
  const res = {
    status: (code: number) => {
      sent.status = code;
      return {
        json: (payload: SeanceBody) => {
          sent.body = payload;
        },
      };
    },
  } as unknown as VercelResponse;
  await handler(req, res);
  if (sent.body === undefined) throw new Error('handler did not send a JSON body');
  return { status: sent.status, body: sent.body };
}

function sampleById(id: string): { name: string; text: string } {
  const found = samples.find((s) => s.id === id);
  if (!found) throw new Error(`sample ${id} is missing from src/lib/samples.ts`);
  return { name: found.name, text: found.error };
}

/** Every `@@ -a,b +c,d @@` count must equal the old/new lines in the hunk body. */
function expectHunkCounts(diff: string): void {
  const lines = diff.split('\n');
  const headerAt = lines.findIndex((l) => l.startsWith('@@ '));
  const match = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(lines[headerAt] ?? '');
  if (!match) throw new Error('malformed hunk header');
  const body = lines.slice(headerAt + 1);
  const oldCount = body.filter((l) => l.startsWith(' ') || l.startsWith('-')).length;
  const newCount = body.filter((l) => l.startsWith(' ') || l.startsWith('+')).length;
  expect(Number(match[2])).toBe(oldCount);
  expect(Number(match[4])).toBe(newCount);
}

/** Server validator (api) and client validator (DiffView) must both accept the diff. */
function expectBothValidatorsAccept(diff: string): void {
  expect(isValidDiff(diff)).toBe(true);
  expect(isValidUnifiedDiff(diff)).toBe(true);
}

beforeEach(() => {
  prompts = [];
  respond = () => null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.doUnmock('../../api/otari.js');
  vi.restoreAllMocks();
});

for (const fx of FIXTURES) {
  const { name, text } = sampleById(fx.sampleId);
  const sampleLines = text.split('\n');
  // The numbered text the prompts must contain, so the sample reached the model unchanged.
  const numbered = sampleLines.map((line, i) => `L${i + 1}: ${line}`).join('\n');

  describe(`${name} (${fx.sampleId})`, () => {
    it('a: every persona call fails, so the deterministic fallback diff is returned', async () => {
      respond = () => null;

      const { status, body } = await postSeance(text);

      expect(status).toBe(200);
      // Three persona calls and no synthesis call, because every persona failed.
      expect(prompts).toHaveLength(3);
      for (const prompt of prompts) expect(prompt).toContain(numbered);
      expect(Object.keys(body).sort()).toEqual(['consensus', 'personas']);
      expect(body.personas.map((p) => p.response)).toEqual([null, null, null]);

      const { consensus } = body;
      expect(Object.keys(consensus).sort()).toEqual(CONSENSUS_KEYS);
      expect(consensus.rootCause).toBe(fx.fallback.rootCause);
      expect(consensus.suspectLines).toEqual(fx.fallback.suspectLines);
      const lines = consensus.diff.split('\n');
      expect(lines.slice(0, 3)).toEqual(fx.fallback.head);
      for (const changed of fx.fallback.changedLines) expect(lines).toContain(changed);
      expectHunkCounts(consensus.diff);
      expectBothValidatorsAccept(consensus.diff);
    });

    it('b: persona and synthesis JSON are well formed, so the synthesis diff is returned', async () => {
      const personaJson = JSON.stringify(fx.persona);
      const synthesisJson = JSON.stringify({
        summary: fx.synthesis.summary,
        rootCause: fx.synthesis.rootCause,
        diff: fx.synthesis.diff,
        suspectLines: fx.synthesis.suspectLines,
      });
      respond = (prompt) => (prompt.includes(SYNTHESIS_MARKER) ? synthesisJson : personaJson);

      const { status, body } = await postSeance(text);

      expect(status).toBe(200);
      expect(prompts).toHaveLength(4);
      expect(Object.keys(body).sort()).toEqual(['consensus', 'personas']);
      expect(body.personas.map((p) => p.name)).toEqual(['Old Sysadmin', 'Compiler', 'Rubber Duck']);
      expect(body.personas.every((p) => p.response !== null)).toBe(true);

      const { consensus } = body;
      expect(Object.keys(consensus).sort()).toEqual(CONSENSUS_KEYS);
      expect(consensus).toEqual({
        summary: fx.synthesis.summary,
        rootCause: fx.synthesis.rootCause,
        diff: fx.synthesis.diff,
        suspectLines: fx.synthesis.keptSuspectLines,
      });
      // The kept suspect line is the pasted-text line the fixture names, so line numbering agrees.
      expect(sampleLines[fx.synthesis.keptSuspectLines[0] - 1]).toContain(fx.synthesis.keptLineText);

      const lines = consensus.diff.split('\n');
      const { file, line } = fx.synthesis.target;
      expect(lines.slice(0, 2)).toEqual([`--- a/${file}`, `+++ b/${file}`]);
      expect(lines[2]).toMatch(new RegExp(`^@@ -${line},`));
      if (fx.synthesis.traceRef !== null) expect(text).toContain(fx.synthesis.traceRef);
      expectHunkCounts(consensus.diff);
      expectBothValidatorsAccept(consensus.diff);
    });
  });
}
