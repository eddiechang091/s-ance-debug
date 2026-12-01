# How Kiro was used on Séance Debug

This is the Kiro usage write-up for the Kiroween 2026 submission (Frankenstein category).
It separates two kinds of statement:

- **Repo record**: something the files or git history show. The source is named in the
  [Sources](#sources) section.
- **Author's account**: something the author reports that the repo cannot show. These are
  labelled "per the author".

The repo does not record Kiro credits used, elapsed time per task, or model names.
`tasks.meta.json` holds only task execution IDs, chat session IDs and timestamps. No such
figures appear below, and none are estimated. The "4,000 Kiro credits" in `tasks.md` task
0.4 is a hackathon credit request, not usage.

## At a glance

| Item | Value |
| --- | --- |
| Spec | `requirements.md` (REQ-1 to REQ-8), `design.md`, `tasks.md` (29 numbered tasks in phases 0 to 5) |
| Tasks checked in `tasks.md` (as committed with this file, including 5.3, which is this write-up) | 22 of 29 |
| Execution records in `tasks.meta.json` as of commit `d771403` (the file keeps gaining entries, so a later checkout has more) | 49 entries, 19 tasks, 27 distinct execution IDs, 15 distinct chat session IDs |
| Commits reachable from commit `d771403` | 86 |
| Merged pull requests as of commit `d771403` | 8 |
| Tests | 542 passing in 20 files (`npm run test`, run when this was written) |

## What Kiro was used for

- **Spec-first planning.** `requirements.md` (WHEN/SHALL statements with acceptance lines),
  `design.md` (architecture, data flow, prompts, error handling, test strategy) and
  `tasks.md` (ordered tasks, each citing a requirement). The whole `.kiro/` tree is in the
  initial commit of 26 Nov 2026, before any application code.
- **Implementation through the spec.** Phases 1 to 3 (backend endpoint, input and samples,
  the séance UI) were built task by task. Commit messages cite task numbers, for example
  `(4.1)`, `(4.2)`, `(4.4)`.
- **Tests and verification.** Vitest unit and fixture tests (tasks 4.1 and 4.2 and alongside
  earlier tasks), the `typecheck`, `build` and `test` scripts, and Playwright MCP browser checks.

## How it was used

**Tooling (per the author).** Kiro for VS Code, working from `tasks.md` with the "Start task"
action. The 49 execution records in `tasks.meta.json` as of commit `d771403` are consistent
with this: they are grouped per task title. In that commit the earliest recorded timestamp is
2026-11-30 15:43 UTC and the latest is 2026-12-01 18:21 UTC. The file keeps gaining entries
as tasks are run, so a later checkout has more. These are timestamps of recorded executions,
not durations.

**Models (per the author, not recorded in `tasks.meta.json`).** Sonnet 5.5 as the default
model, Haiku 4.5 or 5.5 for mechanical tasks, high effort setting.

**Branch and pull request flow.** After the first batch of commits, changes reached `main`
through 8 merged pull requests. The branches were `fix/vercel-build`, `phase-2-implementation`,
`phase-3-implementation`, `fix-bom-issue`, `wire-up-app`, `phase-3-copy-download-theme`,
`phase-4-implementing` and `fix-diff-download-issues`. Per the author, `main` has branch
protection; the repo does not contain those settings, so this is not verified here. The git
history also cannot tell which commits Kiro produced and which the author wrote by hand.

**Steering (`.kiro/steering/`).** Three files, all present since the initial commit:

- `product.md`: what the product is (one paste, one séance, one diff) and what it is not.
- `tech.md`: the stack, the Otari model chain, and the rules "TypeScript strict, no `any`",
  "`npm run typecheck` must pass before any task is marked done", "never log pasted error
  text". A "File encoding (Windows)" section was added later (see below).
- `structure.md`: the file layout, naming rules and "keep the API surface to one endpoint".

**Hook (`.kiro/hooks/on-save-typecheck.json`).** A `PostFileSave` hook matching `.ts` and
`.tsx` files. It runs `npx tsc -b && npx vitest run --related {{filePath}}` with a
120 second timeout. Its own description notes that it fires on edits made by the agent, not
on manual saves in the editor. The hook ran `tsc --noEmit` from the initial commit until it
was changed to `tsc -b` in the commit that follows `c326f13` on this branch, so its
type-check half now checks the three referenced projects, like `npm run typecheck`.

**MCP (`.kiro/settings/mcp.json`).** Playwright MCP, started with
`npx @playwright/mcp@latest --headless --browser chromium`. Local Playwright artifacts exist
in the working copy: 6 page snapshots in `.playwright-mcp/` (dated 2026-12-01) and 7
screenshots in `docs/screenshots/` (6 from the 390px mobile check, 1 of the sample picker).
Both folders are git-ignored, so they are not in the repository. Task 4.3 (a full Playwright
pass with a screenshot at each stage) is checked in `tasks.md`. Per the author, the full browser
acceptance (paste a sample, planchette settles, diff visible, copy works) was verified on the
production site on 1 Dec 2026, and the downloaded `.patch` file passed `git apply --check`. The
screenshots and snapshots are local and git-ignored, so the repository cannot show them. Task
5.1 (production deploy from `main`, smoke-tested on the public URL) is also checked; per the
author, this was done on 1 Dec 2026.

## What actually happened

### 1. Task summaries and failing tests

Per the author, Kiro's task summaries hid failing tests twice. The repo cannot show this:
summaries are not stored. Two commits fix tests soon after the commits that added them
(`ab4e7fd` and `b3364df`), which is consistent with that account but does not prove it.
Afterwards the author ran the full suite themselves with the npm script (`npm run test`,
which runs `vitest --run`) instead of relying on the summary.

### 2. The `typecheck` script checked nothing

Corroborated by git history.

- Commit `0e68ca5` (30 Nov) added `"typecheck": "tsc --noEmit"`. The root `tsconfig.json` is
  a solution file: `"files": []` plus references to three project configs. Plain `tsc` with
  that file has nothing to check.
- Commit `66db631` is the code state before the Vercel build fix. Re-running it today with
  the installed compiler: `tsc --noEmit --listFiles` lists no files and exits 0, while
  `tsc -b` exits 1 with three errors (TS2352 in `api/seance.test.ts`, TS6133 and TS2304 in
  `api/seance.ts`). `npm run build` runs `tsc -b`, and the commit message of the fix says
  these errors were breaking the Vercel build.
- Commit `85a95ed` ("fix: resolve tsc -b errors breaking Vercel build", branch
  `fix/vercel-build`, PR #1) fixed those three errors.
- Commit `ab9143c` changed the script to `tsc -b`. Its message calls this "incremental
  compilation"; the effect is that the script now checks the three referenced projects.

So at `66db631`, `npm run typecheck` passed on code that `npm run build` rejected, and the
`tech.md` rule "typecheck must pass before any task is marked done" could not catch anything
until `ab9143c`. Until the hook fix on this branch, the hook command contained
`tsc --noEmit`, which lists no files on this tree, so only its Vitest half did real work. The
hook now runs `tsc -b`.

### 3. UTF-8 byte order marks

Corroborated by git history, with one detail the history does not show.

- A scan of every commit on every ref for files starting with a BOM found exactly two files:
  `package.json` (added in `ab9143c`, removed in `26cc058`, "breaks Vercel JSON parser", PR #4
  on branch `fix-bom-issue`) and `src/components/SeanceInput.test.tsx` (added in `8f230cf`,
  removed inside `b3364df`, whose message mentions only a button name). This matches
  "twice" from the author's account.
- `a741a53` then added the "File encoding (Windows)" section to `tech.md`. It names
  PowerShell 5.1 `Set-Content -Encoding utf8` and `Out-File -Encoding utf8` as the cause.
  The history shows the BOMs, not the command that wrote them; the cause is the author's
  and the steering file's account.
- No BOM-prefixed file appears in any commit after `a741a53`, and none in the current tree.

### 4. The push to `main`

Per the author, the push to `main` was their own VS Code push, not Kiro's. What the repo
shows: `main` has 10 commits (`a65745f` to `66db631`, all dated 30 Nov between 12:40:52 and
12:41:45 -0400) that did not go through a pull request, on top of the 2 initial commits. Every
later change to `main` is a merge commit from PR #1 to #8. The git history does not record
which tool or client made a push, so it cannot confirm or contradict the author's account.

### 5. Fixes found in later phases

All visible in the git log.

- **Fallback hint bugs found by the 4.1 tests** (`3d70bbe`): a missing property name produced
  `obj.undefined`, the filename check was not anchored to the end of the name, hunk header
  counts were wrong, and port detection was unreliable.
- **Multi-file diffs** (`be36bbc`): the diff view now ends a hunk at the next file header.
- **Hunk counts from the live model** (`1f704c6`): per a comment in `api/seance.repair.test.ts`,
  a real model diff had wrong `@@` counts and the downloaded patch failed `git apply --check`
  with "corrupt patch". The commit repairs the hunk counts in the consensus diff and rejects
  count-wrong diffs.
- **Sample picker** (`33d6a7f`, `5f9d839`): the first version only filled the textarea; REQ-6
  also says clicking a sample starts the séance, so a later commit made it do both.
- **Mobile check** (`db423be`): the 390px check led to raising the copy and download buttons
  to a 44px touch target.

## What worked

- Each task cited a requirement, so tests could be written against stated acceptance lines.
  The sample fixture tests (4.2) check REQ-3 and REQ-6 directly.
- Writing the 4.1 tests found real bugs in code that had already been marked complete.
- The 390px mobile check left 6 screenshots (git-ignored), two of them named `after-fix`.

## What I would do differently

- Prove a verification script can fail before trusting it: add one deliberate type error and
  check that `npm run typecheck` goes red. The hook command was fixed on this branch (it now
  runs `npx tsc -b`), and the lesson stands. Afterwards, with one deliberate type error in a
  scratch file, `npx tsc -b` exited 1 with TS2322, and exited 0 once the file was deleted.
- Run the full test script independently after every task, and treat the agent's summary as
  a claim to check.
- Check for BOMs automatically (a hook or a CI step) instead of relying on a steering note.
- Use a branch and pull request from the first commit; Phase 1 went straight to `main`.
- Record the model, credits and time per task by hand, since `tasks.meta.json` keeps none
  of them.

## Sources

| Figure or statement | Where it came from |
| --- | --- |
| 29 tasks, 22 checked | `.kiro/specs/seance-debug/tasks.md` as committed with this file: the count is of `- [x]` lines (22), against 29 numbered task lines. Task 5.3 is this write-up and is one of the 22. |
| 49 entries, 19 tasks, 27 execution IDs, 15 session IDs, timestamps 2026-11-30 15:43 to 2026-12-01 18:21 UTC | `git show HEAD:.kiro/specs/seance-debug/tasks.meta.json` at commit `d771403`, parsed with `ConvertFrom-Json` in a PowerShell script (counting `executionHistory` entries, tasks with at least one entry, and distinct `executionId` and `chatSessionId` values); epoch milliseconds converted to UTC. The file keeps gaining entries as tasks are run, so a later checkout has more. |
| REQ-1 to REQ-8 | `requirements.md` headings |
| 86 commits as of `d771403` | `git rev-list --count d771403` |
| 8 merged PRs as of `d771403` | merge commits whose subject starts with "Merge pull request" (`git log d771403 --merges --format=%s`) |
| 10 direct commits on `main`, 2 initial commits | `git log main --first-parent --no-merges` |
| 542 tests in 20 files | `npm run test -- --reporter=verbose` (exit 0, "Test Files 20 passed", "Tests 542 passed") |
| `typecheck` history | `git log --follow -p -- package.json`, `git show` for `0e68ca5`, `85a95ed`, `ab9143c`, and a temporary worktree at `66db631` running `tsc --noEmit --listFiles` and `tsc -b` |
| BOM files | `git grep -P '^\x{FEFF}'` over every revision from `git rev-list --all`, plus a byte scan of tracked files in the working tree |
| Hook, MCP and steering contents | the files under `.kiro/` |
| 6 snapshots, 7 screenshots | directory listing of `.playwright-mcp/` and `docs/screenshots/` (both listed in `.gitignore`) |
| Model names, tool flow, branch protection, failing-test summaries, VS Code push | author's account only; not in the repo |
