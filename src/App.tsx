export default function App() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-6 text-center">
      <p className="text-sm tracking-[0.3em] uppercase text-purple-300/70">
        Kiroween 2026 &middot; Frankenstein
      </p>
      <h1 className="mt-4 text-5xl font-serif">S&eacute;ance Debug</h1>
      <p className="mt-4 max-w-xl text-lg text-purple-100/80">
        Paste a stack trace and three ghosts &mdash; a 1990s sysadmin, the compiler,
        and a rubber duck &mdash; hold a s&eacute;ance and hand you one fix as a diff,
        while a ouija planchette points at the buggy line.
      </p>
      <p className="mt-8 text-sm text-purple-100/50">
        The s&eacute;ance is being conjured &mdash; built spec-first with Kiro.
        See <code>.kiro/specs/seance-debug/tasks.md</code>.
      </p>
    </main>
  )
}
