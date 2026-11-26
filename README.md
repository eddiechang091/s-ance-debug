# Séance Debug

Paste a stack trace and three ghosts — a 1990s sysadmin, the compiler, and a
rubber duck — hold a séance and hand you one fix as a diff, while a ouija
planchette points at the buggy line.

Built for **Kiroween 2026** (Frankenstein category) on Devpost. Submission deadline:
Friday, December 4, 2026, 2:00 PM PT (6:00 PM Halifax).

## Stack

- React 19 + Vite + TypeScript + Tailwind CSS
- Vercel serverless function (`api/seance.ts`) proxying the Otari LLM API
- No login, no database, no stored errors

## Develop

```bash
npm install
npm run dev
```

Set `OTARI_API_KEY` in your environment (or in the Vercel dashboard) for the
`/api/seance` endpoint. Never commit the key.

## Kiro

This repo is built spec-first with Kiro:

- `.kiro/specs/seance-debug/` — `requirements.md`, `design.md`, `tasks.md`
- `.kiro/steering/` — product, tech, and structure notes
- `.kiro/hooks/on-save-typecheck.json` — typecheck + related tests on save
- `.kiro/settings/mcp.json` — Playwright MCP for browser verification

`.kiro/` is committed on purpose — the hackathon requires it at the repo root
and it must NOT be in `.gitignore`.

## License

MIT — see [LICENSE](LICENSE).
