# Séance Debug — Design

## Overview
A single-page app. The user pastes an error; three LLM personas debate it in parallel;
one synthesis call merges them into a consensus fix rendered as a unified diff, while a
ouija planchette animates to the implicated line. No login, no database, no stored errors.

## Architecture
```
Browser (React 19 + Vite + TS, Tailwind)
  │  POST /api/seance  { errorText }
  ▼
Vercel serverless function api/seance.ts
  │  3 parallel persona calls + 1 synthesis call
  │  Otari API (Bearer OTARI_API_KEY, server-side only)
  │  Model chain OTARI_MODELS, default deepseek/deepseek-v4.1-flash-1017
  ▼
JSON { personas[], consensus { summary, rootCause, diff, suspectLines[] } }
```
- Frontend: `src/` — `App.tsx`, `components/SeanceInput.tsx`, `components/GhostPanel.tsx`,
  `components/Planchette.tsx`, `components/DiffView.tsx`, `lib/samples.ts`, `lib/api.ts`.
- Backend: `api/seance.ts` only. No other routes. API key never leaves the server;
  the browser never sees `OTARI_API_KEY`.
- No persistence: pasted text lives in memory for the single request, then is dropped.
  Rate limit: 20 req/min per IP, in-memory counter, HTTP 429 beyond it.

## Data flow
1. User pastes text (or picks a sample) → client validates non-empty, truncates >8,000 chars.
2. Client POSTs `{ errorText }` → `api/seance.ts` validates length and rate limit.
3. Server fires 3 persona prompts in parallel (25s timeout each, one model-fallback step
   to the next model in `OTARI_MODELS` on failure).
4. Server fires 1 synthesis prompt with the persona outputs.
5. Server returns `{ personas, consensus }`; client streams the ghosts in as they arrive
   (personas render progressively; consensus replaces the "deliberating" state).
6. Client animates the planchette to `consensus.suspectLines[0]`.

## Persona prompts (verbatim intent; full text in `api/prompts.ts`)
- **The Old Sysadmin** — "You are a grizzled 1990s sysadmin. You distrust the code and
  suspect the environment first: ports, permissions, env vars, versions, things left
  running. Answer in 3 short sentences, then name the suspect lines and one fix."
- **The Compiler** — "You are the compiler. Literal and pedantic. Quote the exact failing
  expression, explain what the runtime actually did, no sympathy. 3 sentences, then suspect
  lines and one fix."
- **The Rubber Duck** — "You are a rubber duck. Ask the naive questions: what did you
  assume, what did you just change, did you read the line above? Often accidentally right.
  3 sentences, then suspect lines and one fix."
- **Synthesis** — "Three ghosts diagnosed this error. Merge them: one root cause, one
  consensus summary (2 sentences), and one unified diff fixing it. If they disagree, say
  so in one line and pick the fix with the strongest evidence. Output JSON only."

All persona calls request strict JSON: `{ diagnosis, suspectLines: number[], fix }`.
The synthesis call requests strict JSON: `{ summary, rootCause, diff, suspectLines }`.
Any unparseable output → that persona is "silent" (REQ-2); unparseable synthesis →
  fallback diff from the best persona fix, wrapped as a diff hunk by the server.

## UI state machine
`idle → conjuring (personas arriving) → debate (all personas shown) → verdict
(consensus + planchette + diff) → idle`. Error states: `input-error`, `all-silent`
(fallback hint), `rate-limited`. The planchette is a CSS-transformed element positioned
over the pasted-error `<pre>`; it translates to the suspect line's offset within 3s
and the line gets a highlight class. No layout shift after settling.

## Error handling
- Empty input: inline message, no request (REQ-1).
- >8,000 chars: truncate to last 8,000, show note (REQ-1).
- Persona timeout/failure: ghost marked silent, flow continues (REQ-2).
- All personas fail: deterministic fallback — regex hints for `EADDRINUSE`,
  `ModuleNotFoundError`, `Cannot read properties of undefined`, else a generic
  "the spirits are silent, check the first frame" message (REQ-3).
- Synthesis unparseable: build a diff hunk from the best persona fix (REQ-3).
- Rate limit: HTTP 429, UI shows "The spirits are tired — wait a minute." (REQ-7).

## Testing strategy
- Vitest unit: truncation, diff-hunk wrapping, rate-limit counter, prompt builders,
  fallback-hint regexes.
- Fixture tests: the 3 samples in `lib/samples.ts` run through the synthesis path
  (LLM stubbed) and assert a diff hunk is produced.
- E2E via Playwright MCP: paste sample → planchette settles → diff visible → copy
  button writes to clipboard; screenshot each stage for the demo video.
- Manual: 390px viewport check, no horizontal scroll, buttons unclipped (REQ-8).

## Deployment
Vercel, production from `main`. Env vars set in the Vercel dashboard (never committed):
`OTARI_API_KEY` (required), `OTARI_MODELS` (optional, comma-separated fallback chain).
No build-time secrets. Repo is public GitHub with MIT license; `.kiro/` is committed
and NOT in `.gitignore`.

## Security / privacy
- API key server-side only; browser never sees it.
- Pasted errors are never logged or stored; server logs only request counts and timings.
- No cookies, no analytics, no third-party trackers.
