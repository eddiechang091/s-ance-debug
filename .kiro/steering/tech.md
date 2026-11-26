# Tech

- Frontend: React 19 + Vite + TypeScript + Tailwind. No component library; hand-rolled
  séance styling so the theme stays coherent.
- Backend: one Vercel serverless function, `api/seance.ts`. No database, no auth.
- LLM: Otari chat-completions API, model chain in `OTARI_MODELS`
  (default `deepseek/deepseek-v4.1-flash-1017`). Key in `OTARI_API_KEY`, server-side only.
- Testing: Vitest for unit + fixture tests; Playwright MCP for browser verification.
- Rules: TypeScript strict, no `any` in new code; `npm run typecheck` must pass before
  any task is marked done; never commit secrets; never log pasted error text.
