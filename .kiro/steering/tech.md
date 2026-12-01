# Tech

- Frontend: React 19 + Vite + TypeScript + Tailwind. No component library; hand-rolled
  séance styling so the theme stays coherent.
- Backend: one Vercel serverless function, `api/seance.ts`. No database, no auth.
- LLM: Otari chat-completions API, model chain in `OTARI_MODELS`
  (default `deepseek/deepseek-v4.1-flash-1017`). Key in `OTARI_API_KEY`, server-side only.
- Testing: Vitest for unit + fixture tests; Playwright MCP for browser verification.
- Rules: TypeScript strict, no `any` in new code; `npm run typecheck` must pass before
  any task is marked done; never commit secrets; never log pasted error text.

## File encoding (Windows)

- All source files are UTF-8 without BOM. Never write a UTF-8 BOM (EF BB BF) into any file.
- On Windows PowerShell 5.1, `Set-Content -Encoding utf8` and `Out-File -Encoding utf8` ADD a
  BOM; never use them to write source files. Use
  `[IO.File]::WriteAllText($path, $content, [Text.UTF8Encoding]::new($false))` or byte-level
  writes instead, or prefer Kiro's own file-edit tools.
- After any file write via PowerShell, verify the first bytes are not EF BB BF.
