# Séance Debug — Tasks

Build order. Each task cites the requirement it satisfies. Check off as Kiro completes it.

## Phase 0 — Scaffold (Nov 26–27)
- [ ] 0.1 Create public GitHub repo `seance-debug`, MIT license, Vite + React 19 + TS + Tailwind scaffold. (REQ-8)
- [ ] 0.2 Copy this `.kiro/` tree to the repo root. Confirm `.kiro/` is NOT in `.gitignore`. (Submission rule)
- [ ] 0.3 Set Vercel project, link repo, add `OTARI_API_KEY` in dashboard (never in code). (Design)
- [ ] 0.4 Request the 4,000 Kiro credits (deadline Dec 1, 12:00 PM PT) and redeem the code before Dec 4.

## Phase 1 — Backend: the séance endpoint
- [x] 1.1 `api/seance.ts`: validate input (non-empty, truncate >8,000 chars), in-memory rate limit 20/min/IP with HTTP 429. (REQ-1, REQ-7)
- [x] 1.2 `api/prompts.ts`: the 3 persona prompts + synthesis prompt, strict-JSON contracts. (REQ-2, REQ-3)
- [x] 1.3 `api/otari.ts`: Otari chat-completions call with model fallback chain over `OTARI_MODELS`, 25s timeout per call. (Design)
- [x] 1.4 Persona fan-out: 3 parallel calls; a failed/timeout persona becomes "silent", flow continues. (REQ-2)
- [x] 1.5 Synthesis call → `{ summary, rootCause, diff, suspectLines }`; unparseable output falls back to a diff hunk built from the best persona fix. (REQ-3)
- [x] 1.6 Deterministic fallback hints (regex) for EADDRINUSE / ModuleNotFoundError / Cannot-read-properties when all personas fail. (REQ-3)

## Phase 2 — Frontend: input and samples
- [x] 2.1 `SeanceInput.tsx`: textarea + "Begin the Séance" button, empty-input message, truncation note. (REQ-1)
- [x] 2.2 `lib/samples.ts`: the 3 sample errors (React TypeError, Python ModuleNotFoundError, EADDRINUSE). Clicking one fills the input and starts. (REQ-6)
- [x] 2.3 `lib/api.ts`: POST client with loading/error states for 429 and network failure. (REQ-7)

## Phase 3 — The séance UI
- [x] 3.1 `GhostPanel.tsx`: three ghost cards (Sysadmin / Compiler / Duck) rendering progressively as persona results arrive; silent ghosts labelled. (REQ-2)
- [x] 3.2 `Planchette.tsx`: ouija planchette over the pasted error, CSS transform to `suspectLines[0]` within 3s, line highlight, no layout shift after settling. (REQ-4)
- [x] 3.3 `DiffView.tsx`: consensus summary + root cause + syntax-highlighted unified diff. (REQ-3)
- [x] 3.4 Copy-diff (clipboard + "Diff copied — go banish it.") and Download `.patch`. (REQ-5)
- [x] 3.5 Séance visual theme: dark candlelit palette, serif display type, restrained animation. No jump-scares, no copyrighted assets. (Design)
- [ ] 3.6 `App.tsx` integration: idle → conjuring → debate → verdict state machine, staged ghost reveal, exact-text Planchette. (REQ-2, REQ-3, REQ-4)

## Phase 4 — Hardening
- [x] 4.1 Vitest unit tests: truncation, diff wrapping, rate limit, fallback regexes, prompt builders. (Design)
- [ ] 4.2 Fixture tests: all 3 samples produce a diff hunk with the LLM stubbed. (REQ-3, REQ-6)
- [ ] 4.3 Playwright MCP verification pass: paste sample → planchette settles → diff visible → copy works; screenshot each stage. (Design)
- [ ] 4.4 390px mobile check: no horizontal scroll, no clipped buttons. (REQ-8)
- [ ] 4.5 Verify no pasted error text appears in server logs; verify 429 after 21 rapid requests. (REQ-7)

## Phase 5 — Ship (Dec 3–4, submit by Dec 4 6:00 PM Halifax)
- [ ] 5.1 Production deploy from `main`; smoke-test the public URL in desktop Chrome. (REQ-8)
- [ ] 5.2 Record the demo video (<3 min, public YouTube): sample error → séance → planchette → diff → copy. (Submission rule)
- [ ] 5.3 Write the Kiro usage write-up (specs, hook, steering, MCP — see `HOW-KIRO-WAS-USED.md`). (Submission rule)
- [ ] 5.4 Devpost submission: Frankenstein category, GitHub URL, demo URL, video, write-up. Save as draft early, submit before the deadline.
- [ ] 5.5 Optional bonus: public blog post about the build (top-100 submissions with a blog post earn 2,000 bonus Kiro credits).
