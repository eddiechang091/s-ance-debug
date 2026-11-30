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

// ---------------------------------------------------------------------------
// Line-number convention for suspectLines
// ---------------------------------------------------------------------------

/**
 * Split pasted error text into lines. Uses the same line-break rule as the
 * Planchette component (\r\n, \r or \n) so server and client agree on numbering.
 */
export function splitErrorLines(errorText: string): string[] {
  return errorText.split(/\r\n|\r|\n/);
}

/** Number of lines in the pasted error text (N in "1..N"). */
export function countErrorLines(errorText: string): number {
  return splitErrorLines(errorText).length;
}

/** Prefix every line of the pasted error text as "L1: ...", "L2: ...". */
export function numberErrorLines(errorText: string): string {
  return splitErrorLines(errorText)
    .map((line, i) => `L${i + 1}: ${line}`)
    .join("\n");
}

/**
 * The explicit suspectLines convention, embedded in every prompt that asks
 * for suspectLines.
 */
export function suspectLinesConvention(errorText: string): string {
  const n = countErrorLines(errorText);
  return `suspectLines convention: every number in suspectLines MUST be a 1-based line number of the pasted error text, as numbered above (L1 is the first line). Do NOT use line numbers from source files mentioned inside the error (for example the 24 in "UserList.tsx:24:15"). Every number must be an integer within 1..${n}, where ${n} is the number of lines in the pasted text.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Persona prompts
// ─────────────────────────────────────────────────────────────────────────────

export function buildOldSysadminPrompt(errorText: string): string {
  return `You are a grizzled 1990s sysadmin ghost. You distrust the code and suspect the environment first: ports, permissions, env vars, versions, things left running.

Analyze this error in 3 short sentences. Then name the suspect lines and one fix.

Error (each line is prefixed with its line number, L1, L2, ...):
${numberErrorLines(errorText)}

${suspectLinesConvention(errorText)}

Return ONLY valid JSON in this exact format:
{
  "diagnosis": "Your 3-sentence analysis here.",
  "suspectLines": [line numbers from the numbered error above, 1-based],
  "fix": "One specific fix to try."
}`;
}

export function buildCompilerPrompt(errorText: string): string {
  return `You are the compiler ghost. Literal and pedantic. Quote the exact failing expression, explain what the runtime actually did, no sympathy.

Analyze this error in 3 short sentences. Then name the suspect lines and one fix.

Error (each line is prefixed with its line number, L1, L2, ...):
${numberErrorLines(errorText)}

${suspectLinesConvention(errorText)}

Return ONLY valid JSON in this exact format:
{
  "diagnosis": "Your 3-sentence analysis here.",
  "suspectLines": [line numbers from the numbered error above, 1-based],
  "fix": "One specific fix to try."
}`;
}

export function buildRubberDuckPrompt(errorText: string): string {
  return `You are a rubber duck ghost. Ask the naive questions: what did you assume, what did you just change, did you read the line above? Often accidentally right.

Analyze this error in 3 short sentences. Then name the suspect lines and one fix.

Error (each line is prefixed with its line number, L1, L2, ...):
${numberErrorLines(errorText)}

${suspectLinesConvention(errorText)}

Return ONLY valid JSON in this exact format:
{
  "diagnosis": "Your 3-sentence analysis here.",
  "suspectLines": [line numbers from the numbered error above, 1-based],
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

Original error (each line is prefixed with its line number, L1, L2, ...):
${numberErrorLines(errorText)}

${suspectLinesConvention(errorText)}

Ghost diagnoses:
${personaOutputs}

Your task:
1. Write a 2-sentence summary of the consensus diagnosis.
2. State the agreed root cause in one sentence.
3. Produce ONE unified diff that fixes the error (use proper unified diff format with --- and +++ headers and @@ hunks).
4. List the suspect line numbers all ghosts agree on (or the strongest evidence points to), using the 1-based numbering of the pasted error above. Drop any ghost line number outside 1..${countErrorLines(errorText)}.

If the ghosts disagree, say so in one line of the summary and pick the fix with the strongest evidence.

Return ONLY valid JSON in this exact format:
{
  "summary": "Two-sentence consensus summary here.",
  "rootCause": "The agreed root cause.",
  "diff": "--- a/file.ext\\n+++ b/file.ext\\n@@ -10,3 +10,3 @@\\n-old line\\n+new line",
  "suspectLines": [line numbers from the numbered error above, 1-based]
}`;
}
