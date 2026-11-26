# Séance Debug — Requirements

Project: Séance Debug (Frankenstein category, Kiroween 2026)
Stack: React 19 + Vite + TypeScript frontend, Vercel serverless proxy backend, Otari LLM API.
Audience: developers who paste a stack trace and want a second opinion with personality.

## REQ-1 — Paste an error
**User story:** As a developer, I paste a stack trace or error message so the séance has something to investigate.
- WHEN the user pastes error text (up to 8,000 chars) and clicks "Begin the Séance", THE SYSTEM SHALL send it to the backend for analysis.
- WHEN the input is empty, THE SYSTEM SHALL refuse to start and show "The spirits need an error to read."
- WHEN the input exceeds 8,000 chars, THE SYSTEM SHALL truncate to the last 8,000 chars and note the truncation.
- **Acceptance:** empty input blocks start; 10,000-char input is truncated with a visible note; a normal trace starts the flow.

## REQ-2 — Three ghost personas debate
**User story:** As a developer, I see three distinct ghosts argue about the root cause, so the diagnosis feels like a real second opinion rather than one model's guess.
- WHEN analysis starts, THE SYSTEM SHALL call the LLM once per persona (3 parallel calls): the Old Sysadmin, the Compiler, and the Rubber Duck.
- Each persona SHALL return a diagnosis, the lines it suspects, and one recommended fix.
- WHEN a persona call fails or times out (25s), THE SYSTEM SHALL mark that ghost "silent" and continue with the others.
- **Acceptance:** all three ghosts speak on a normal run; if one call fails, the other two still render and the silent ghost is labelled.

## REQ-3 — Consensus fix as a unified diff
**User story:** As a developer, I get one agreed fix as a diff I can apply, not three conflicting opinions.
- WHEN at least one persona returns, THE SYSTEM SHALL run one synthesis call that produces a consensus summary, the agreed root cause, and a unified diff.
- WHEN no persona returns, THE SYSTEM SHALL show a deterministic fallback (regex-based hint for common errors) and say the spirits are silent.
- The diff SHALL be valid unified-diff format with `---`/`+++` headers and at least one `@@` hunk, or the UI SHALL say no diff could be produced.
- **Acceptance:** on the 3 fixture errors, the consensus always contains a diff hunk; with all calls stubbed to fail, the fallback renders.

## REQ-4 — Ouija planchette points at the buggy line
**User story:** As a user, I watch the planchette glide to the implicated line, because that is the demo moment.
- WHEN the consensus names suspect lines, THE SYSTEM SHALL animate a planchette over the pasted error, settling on the top suspect line.
- The animation SHALL complete within 3 seconds and the settled line SHALL be highlighted.
- **Acceptance:** on every fixture, the planchette settles on a line named in the consensus; no layout shift after settling.

## REQ-5 — Copy / download the diff
**User story:** As a developer, I copy or download the fix so I can apply it in my editor.
- WHEN the consensus diff is shown, THE SYSTEM SHALL offer "Copy diff" (clipboard) and "Download .patch".
- After copying, THE SYSTEM SHALL confirm with "Diff copied — go banish it."
- **Acceptance:** copy writes the exact diff text to the clipboard; download produces a `.patch` file containing it.

## REQ-6 — Three built-in sample errors
**User story:** As a first-time visitor, I click one sample and immediately see a full séance, with no error of my own to paste.
- THE SYSTEM SHALL ship 3 sample errors: (a) React `TypeError: Cannot read properties of undefined`, (b) Python `ModuleNotFoundError`, (c) `EADDRINUSE: address already in use :::3000`.
- WHEN a sample is clicked, THE SYSTEM SHALL fill the input and start the séance.
- **Acceptance:** each sample runs end-to-end to a consensus diff.

## REQ-7 — No login, no stored errors
**User story:** As a user, I use the app without an account, and my pasted errors are not kept.
- THE SYSTEM SHALL require no login and store no pasted error text server-side (in-memory only for the request).
- THE SYSTEM SHALL rate-limit to 20 requests/minute per IP and return HTTP 429 with a plain message when exceeded.
- **Acceptance:** no auth UI exists; server logs contain no pasted error text; 21 rapid requests trigger a 429.

## REQ-8 — Public demo, fast load
**User story:** As a judge, I open the public URL and the app works with no setup.
- THE SYSTEM SHALL be deployed to a public URL and load its first paint in under 2 seconds on a broadband connection.
- THE SYSTEM SHALL work in desktop Chrome and at 390px mobile width.
- **Acceptance:** public URL loads with no login; 390px layout has no horizontal scroll or clipped buttons.
