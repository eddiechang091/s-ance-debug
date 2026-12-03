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
- [x] 3.6 `App.tsx` integration: idle → conjuring → debate → verdict state machine, staged ghost reveal, exact-text Planchette. (REQ-2, REQ-3, REQ-4)

## Phase 4 — Hardening
- [x] 4.1 Vitest unit tests: truncation, diff wrapping, rate limit, fallback regexes, prompt builders. (Design)
- [x] 4.2 Fixture tests: all 3 samples produce a diff hunk with the LLM stubbed. (REQ-3, REQ-6)
- [x] 4.3 Playwright MCP verification pass: paste sample → planchette settles → diff visible → copy works; screenshot each stage. (Design)
- [x] 4.4 390px mobile check: no horizontal scroll, no clipped buttons. (REQ-8)
- [x] 4.5 Verify no pasted error text appears in server logs; verify 429 after 21 rapid requests. (REQ-7)

## Phase 5 — Ship (Dec 3–4, submit by Dec 4 6:00 PM Halifax)
- [x] 5.1 Production deploy from `main`; smoke-test the public URL in desktop Chrome. (REQ-8)
- [ ] 5.2 Record the demo video (<3 min, public YouTube): sample error → séance → planchette → diff → copy. (Submission rule)
- [x] 5.3 Write the Kiro usage write-up (specs, hook, steering, MCP — see `HOW-KIRO-WAS-USED.md`). (Submission rule)
- [ ] 5.4 Devpost submission: Frankenstein category, GitHub URL, demo URL, video, write-up. Save as draft early, submit before the deadline.
- [ ] 5.5 Optional bonus: public blog post about the build (top-100 submissions with a blog post earn 2,000 bonus Kiro credits).
- [x] 5.6 Make the ghosts' deliberation visible, as a CLI session: (a) `AgreementStrip.tsx` shows which ghost named which suspect line (gold for unanimous lines, plus a one-line summary) in the verdict stage; (b) a 16x16 pixel-art SVG figure per ghost; (c) the debate stage is a terminal panel (`$ seance --debug`, `sysadmin>` / `compiler>` / `duck>` rows, blinking cursor) and the conjuring stage a summoning log (`$ seance --summon`). CSS-only animation, off under prefers-reduced-motion, no layout shift, no horizontal scroll at 390px, no API change. (Design)
- [x] 5.7 Upgrade the planchette area into a ouija board (SVG/CSS only, candlelit palette): A-Z alphabet arc, numbers 0-9, YES/NO, sun and moon, GOOD BYE, with the pasted error lines in the centre and the existing planchette gliding to the settled line. Settle behaviour, caption and highlight unchanged (first valid consensus suspect line, under 3s, transform only, no layout shift, instant under prefers-reduced-motion); no horizontal scroll at 390px. (REQ-4, Design)
- [x] 5.8 Fix the diff whitespace bug: the model sometimes writes one spurious space after the `-`/`+` marker (`- from database import query_users`), which passes the hunk-count gate but makes `patch` fail. `normalizeDiffWhitespace` in `api/seance.ts` (run before `repairHunkCounts` and the `isShippableDiff` gate, via `repairDiff`) strips that space from the `-`/`+` lines of a hunk only when a removed line is found in the pasted error text at an indentation one above what the paste allows; real indentation (JSX, Python bodies), unanchored lines and clean diffs are returned byte for byte. Validated with GNU `patch --dry-run -p1` on the Python and React samples. (REQ-3, REQ-5)
- [x] 5.9 Idle ghost wander: in the pre-summon idle state only, the three ghosts (reusing the existing 16x16 `PixelFigure` SVGs) wander like Snake inside a dedicated idle area around the input, driven by one shared requestAnimationFrame loop and moved with `transform: translate(...)` only (no layout thrash). Each ghost must be recognisable by movement alone: the Sysadmin patrol-marches in straight lines, fastest of the three, sharp 90° left/right turns only, randomised 300–600 ms inspection pauses (not on a fixed timer), a small quick vertical stomp dip per step, no side sway, no head bob; the Compiler moves like a machine, positions snapped to a fixed grid cell (e.g. 16px), horizontal/vertical only, exact 90° turns, constant speed and identical step length, linear interpolation with no easing, no drift/wobble/bob/sway, and a pause of exactly equal duration (e.g. 400 ms) every N steps; the Duck waddles, slowest, with smooth curving direction changes (no sharp turns), gentle drift with frequent heading changes, a clearly visible sine head bob tied to step phase plus a gentle side-to-side rock, and occasional pauses to peck (quick head dip) or look around. Ghosts stay inside the wander bounds (bounce/turn at edges) and never cover the textarea, summon button or sample buttons; the wander layer is `pointer-events: none` and sits behind interactive elements. Under prefers-reduced-motion the ghosts are static at fixed positions and no loop runs. On summon the loop stops; conjuring/debate behaviour, `AgreementStrip`, `Planchette` and `DiffView` are unchanged; no new dependencies, no API change. Verify with unit tests for each ghost's turn/direction rule, bounds containment, reduced-motion disabling the wander, and summon stopping the loop; `npx tsc -b`, `npm run build` and the full `npx vitest run` suite green (report totals); Playwright visual check at desktop and 390px (all three visible and wandering, none covering the input or buttons, styles distinguishable). Git: branch `feature/idle-ghost-wander` off `main`, one atomic commit, push the branch, no PR. (REQ-1, Design)
- [x] 5.10 Background music: a slow, spooky, mysterious ambient loop playing throughout the app as a background layer only. Track: "Ghost Story" by Kevin MacLeod (incompetech.com), Horror, ~5:20, CC BY 3.0 (commercial use allowed, attribution required); download the MP3 from the official source https://incompetech.com/music/royalty-free/mp3-royaltyfree/Ghost%20Story.mp3 (~12 MB), bundle it as `public/audio/ghost-story.mp3` and verify it is a valid MP3 that plays. Do NOT use George Streicher's "The Séance" (mood reference only) or any other copyrighted track, and do NOT rip audio from YouTube. Playback: try to play on load (blocked by browser autoplay policy in most browsers; expected, not a bug); start playback on the first user interaction anywhere on the page (pointerdown/keydown), exactly once, never restarted or re-triggered by later interactions; `loop` on; low ambient volume (~0.3). A visible mute/unmute toggle button (clear icon + label, keyboard accessible) whose choice persists in localStorage across visits; muting stops the sound immediately, unmuting resumes it. Attribution credit line in the app (e.g. footer): `Ghost Story — Kevin MacLeod (incompetech.com), licensed under CC BY 3.0`. Must not interfere with the séance flow, debate, planchette or diff; no API change, no new dependencies. Verify with unit tests that the audio element is created with the bundled track, the mute toggle flips state and persists it, and the first-interaction handler starts playback exactly once; `npx tsc -b`, `npm run build` and the full `npx vitest run` suite green (report totals); Playwright visual check at desktop and 390px (mute toggle visible and not overlapping the input, summon button or ghosts; attribution credit visible). Git: branch `feature/background-music` off `main`, one atomic commit, push the branch, no PR; do not touch `HOW-KIRO-WAS-USED.md` (pinned to commit d771403). (Design)
