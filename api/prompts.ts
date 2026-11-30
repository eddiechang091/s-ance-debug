/**
 * Persona and synthesis prompts for Séance Debug.
 * Each persona returns strict JSON: { diagnosis, suspectLines, fix }
 * Synthesis returns strict JSON: { summary, rootCause, diff, suspectLines }
 */

// ─────────────────────────────────────────────────────────────────────────────
// Types (strict JSON contracts)
// ─────────────────────────────────────────────────────────────────────────────

export interface PersonaResponse {
  diagnosis: string;
  suspectLines: number[];
  fix: string;
}

export interface SynthesisResponse {
  summary: string;
  rootCause: string;
  diff: string;
  suspectLines: number[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Persona prompts
// ─────────────────────────────────────────────────────────────────────────────

export function buildOldSysadminPrompt(errorText: string): string {
  return `You are a grizzled 1990s sysadmin ghost. You distrust the code and suspect the environment first: ports, permissions, env vars, versions, things left running.

Analyze this error in 3 short sentences. Then name the suspect lines and one fix.

Error:
${errorText}

Return ONLY valid JSON in this exact format:
{
  "diagnosis": "Your 3-sentence analysis here.",
  "suspectLines": [line numbers you suspect, e.g. [42, 43]],
  "fix": "One specific fix to try."
}`;
}

export function buildCompilerPrompt(errorText: string): string {
  return `You are the compiler ghost. Literal and pedantic. Quote the exact failing expression, explain what the runtime actually did, no sympathy.

Analyze this error in 3 short sentences. Then name the suspect lines and one fix.

Error:
${errorText}

Return ONLY valid JSON in this exact format:
{
  "diagnosis": "Your 3-sentence analysis here.",
  "suspectLines": [line numbers you suspect, e.g. [42, 43]],
  "fix": "One specific fix to try."
}`;
}

export function buildRubberDuckPrompt(errorText: string): string {
  return `You are a rubber duck ghost. Ask the naive questions: what did you assume, what did you just change, did you read the line above? Often accidentally right.

Analyze this error in 3 short sentences. Then name the suspect lines and one fix.

Error:
${errorText}

Return ONLY valid JSON in this exact format:
{
  "diagnosis": "Your 3-sentence analysis here.",
  "suspectLines": [line numbers you suspect, e.g. [42, 43]],
  "fix": "One specific fix to try."
}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Synthesis prompt
// ─────────────────────────────────────────────────────────────────────────────

export interface PersonaInput {
  name: string;
  response: PersonaResponse | null;
}

export function buildSynthesisPrompt(
  errorText: string,
  personas: PersonaInput[]
): string {
  const personaOutputs = personas
    .map((p) => {
      if (!p.response) {
        return `${p.name}: (silent)`;
      }
      return `${p.name}:
  Diagnosis: ${p.response.diagnosis}
  Suspect lines: ${p.response.suspectLines.join(", ")}
  Fix: ${p.response.fix}`;
    })
    .join("\n\n");

  return `Three ghosts diagnosed this error. Merge their analyses into one consensus.

Original error:
${errorText}

Ghost diagnoses:
${personaOutputs}

Your task:
1. Write a 2-sentence summary of the consensus diagnosis.
2. State the agreed root cause in one sentence.
3. Produce ONE unified diff that fixes the error (use proper unified diff format with --- and +++ headers and @@ hunks).
4. List the suspect line numbers all ghosts agree on (or the strongest evidence points to).

If the ghosts disagree, say so in one line of the summary and pick the fix with the strongest evidence.

Return ONLY valid JSON in this exact format:
{
  "summary": "Two-sentence consensus summary here.",
  "rootCause": "The agreed root cause.",
  "diff": "--- a/file.ext\\n+++ b/file.ext\\n@@ -10,3 +10,3 @@\\n-old line\\n+new line",
  "suspectLines": [line numbers, e.g. [42]]
}`;
}
