# Structure

```
seance-debug/
  api/
    seance.ts      # POST /api/seance — validation, rate limit, persona fan-out, synthesis
    prompts.ts     # the 3 persona prompts + synthesis prompt
    otari.ts       # Otari client with model fallback chain
  src/
    App.tsx
    components/
      SeanceInput.tsx
      GhostPanel.tsx
      Planchette.tsx
      DiffView.tsx
    lib/
      api.ts       # POST client
      samples.ts   # the 3 built-in sample errors
  .kiro/
    specs/seance-debug/   # requirements.md, design.md, tasks.md
    steering/             # product.md, tech.md, structure.md
    hooks/                # on-save-typecheck.json
    settings/mcp.json     # Playwright MCP
```

Naming: components PascalCase, files match component names, hooks prefixed `use`.
Keep the API surface to one endpoint. If a second endpoint seems needed, stop and
reconsider the design first.
