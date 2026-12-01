/**
 * POST /api/seance
 * 
 * Accepts { errorText: string }, validates input, applies rate limiting,
 * and orchestrates the three-persona séance workflow.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';

type PersonaResponse = {
  diagnosis: string;
  suspectLines: number[];
  fix: string;
};

// In-memory rate limiter: 20 requests per minute per IP
interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

/**
 * Check rate limit for a given IP address.
 * Returns true if the request should be allowed, false if rate limited.
 */
function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = rateLimitStore.get(ip);

  // Clean up expired entries periodically
  if (Math.random() < 0.1) {
    for (const [key, value] of rateLimitStore.entries()) {
      if (value.resetAt < now) {
        rateLimitStore.delete(key);
      }
    }
  }

  if (!entry || entry.resetAt < now) {
    // First request or window expired
    rateLimitStore.set(ip, {
      count: 1,
      resetAt: now + 60000, // 1 minute from now
    });
    return true;
  }

  if (entry.count >= 20) {
    // Rate limit exceeded
    return false;
  }

  // Increment count
  entry.count++;
  return true;
}

/**
 * Extract client IP from request headers.
 */
function getClientIP(req: VercelRequest): string {
  // Vercel provides the real IP in x-forwarded-for or x-real-ip
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded.split(',')[0];
    return ip.trim();
  }
  
  const realIp = req.headers['x-real-ip'];
  if (realIp) {
    return Array.isArray(realIp) ? realIp[0] : realIp;
  }

  // Fallback to connection remote address
  return req.socket?.remoteAddress || 'unknown';
}

/**
 * Main handler for POST /api/seance
 */
export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  // Only accept POST requests
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  // Check rate limit
  const clientIP = getClientIP(req);
  if (!checkRateLimit(clientIP)) {
    res.status(429).json({ 
      error: 'The spirits are tired — wait a minute.' 
    });
    return;
  }

  // Parse and validate request body
  let errorText: string;
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }

    errorText = body.errorText;
    if (typeof errorText !== 'string') {
      res.status(400).json({ error: 'errorText must be a string' });
      return;
    }

    // Check for empty input
    if (errorText.trim().length === 0) {
      res.status(400).json({ error: 'The spirits need an error to read.' });
      return;
    }

    // Truncate to last 8,000 chars if longer
    if (errorText.length > 8000) {
      errorText = errorText.slice(-8000);
    }
  } catch (error) {
    res.status(400).json({ 
      error: 'Failed to parse request body',
      details: error instanceof Error ? error.message : String(error)
    });
    return;
  }

  // Import persona prompt builders and Otari client
  const { 
    buildOldSysadminPrompt, 
    buildCompilerPrompt, 
    buildRubberDuckPrompt,
    countErrorLines
  } = await import('./prompts.js');
  const { callOtari, extractContent } = await import('./otari.js');
  

  // Define persona configurations
  const personaConfigs = [
    { name: 'Old Sysadmin', promptBuilder: buildOldSysadminPrompt },
    { name: 'Compiler', promptBuilder: buildCompilerPrompt },
    { name: 'Rubber Duck', promptBuilder: buildRubberDuckPrompt }
  ];

  // Execute three parallel persona calls
  const personaPromises = personaConfigs.map(async (config) => {
    try {
      const prompt = config.promptBuilder(errorText);
      const response = await callOtari(
        [{ role: 'user', content: prompt }],
        { 
          temperature: 0.7,
          response_format: { type: 'json_object' }
        }
      );
      
      const content = extractContent(response);
      const parsed = JSON.parse(content) as PersonaResponse;
      
      // Validate the response structure
      if (
        typeof parsed.diagnosis !== 'string' ||
        !Array.isArray(parsed.suspectLines) ||
        typeof parsed.fix !== 'string'
      ) {
        throw new Error('Invalid persona response structure');
      }
      
      return { name: config.name, response: parsed };
    } catch (error) {
      // Persona failed or timed out - mark as silent
      console.error(`Persona ${config.name} failed:`, error instanceof Error ? error.message : String(error));
      return { name: config.name, response: null };
    }
  });

  // Wait for all personas to settle (don't fail if some fail)
  const personaResults = await Promise.all(personaPromises);

  // Count successful personas
  const successfulPersonas = personaResults.filter(p => p.response !== null);

  // Run synthesis call if at least one persona returned
  let consensus: {
    summary: string;
    rootCause: string;
    diff: string;
    suspectLines: number[];
  } | null = null;

  if (successfulPersonas.length === 0) {
    // All personas failed - provide deterministic fallback hints
    consensus = buildFallbackHints(errorText);
  } else if (successfulPersonas.length > 0) {
    try {
      const { buildSynthesisPrompt } = await import('./prompts.js');
      
      const synthesisPrompt = buildSynthesisPrompt(
        errorText,
        personaResults.map(p => ({ name: p.name, response: p.response }))
      );
      
      const synthesisResponse = await callOtari(
        [{ role: 'user', content: synthesisPrompt }],
        { 
          temperature: 0.7,
          response_format: { type: 'json_object' }
        }
      );
      
      const content = extractContent(synthesisResponse);
      const parsed = JSON.parse(content);
      
      // Validate the synthesis response structure
      if (
        typeof parsed.summary === 'string' &&
        typeof parsed.rootCause === 'string' &&
        typeof parsed.diff === 'string' &&
        Array.isArray(parsed.suspectLines) &&
        isValidDiff(parsed.diff)
      ) {
        consensus = parsed;
      } else {
        throw new Error('Invalid synthesis response structure or diff format');
      }
    } catch (error) {
      console.error('Synthesis failed, building fallback diff:', error instanceof Error ? error.message : String(error));
      // Fall back to building a diff from the best persona fix
      consensus = buildFallbackConsensus(successfulPersonas, errorText);
    }
  }

  // Deterministic clamp: whatever produced the consensus (synthesis, persona
  // fallback or regex hints), keep only suspect lines that exist in the
  // (possibly truncated) pasted text. N is counted with the same rule the
  // prompts and the Planchette use.
  if (consensus) {
    consensus = {
      ...consensus,
      suspectLines: clampSuspectLines(consensus.suspectLines, countErrorLines(errorText))
    };
  }

  // Return persona results and consensus
  res.status(200).json({
    personas: personaResults,
    consensus
  });
}

/**
 * Keep only valid 1-based line numbers: integers within 1..lineCount.
 * Anything else (out of range, non-integer, non-number) is dropped.
 * Order is preserved. Never throws; a non-array input yields [].
 */
export function clampSuspectLines(suspectLines: unknown, lineCount: number): number[] {
  if (!Array.isArray(suspectLines)) return [];
  return suspectLines.filter(
    (n): n is number =>
      typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= lineCount
  );
}

/**
 * Build fallback hints using regex patterns when all personas fail.
 * Detects common errors and provides actionable advice.
 */
function buildFallbackHints(errorText: string): {
  summary: string;
  rootCause: string;
  diff: string;
  suspectLines: number[];
} {
  // Regex patterns for common errors
  const patterns = [
    {
      regex: /EADDRINUSE[:\s]+(?:.*?[:\[])?(\d{2,5})/i,
      rootCause: 'Port already in use',
      fix: (match: RegExpMatchArray) => {
        const port = match[1];
        return `Check if another process is using port ${port}. Try: lsof -i :${port} or netstat -ano | findstr ${port}`;
      },
      diffTemplate: (port: string) => 
`--- a/server.js
+++ b/server.js
@@ -1,3 +1,4 @@
+// FIX: Kill the process on port ${port}, or change to a different port
 const PORT = process.env.PORT || ${port};
 app.listen(PORT);`
    },
    {
      regex: /ModuleNotFoundError[:\s]+.*?['"]([^'"]+)['"]/i,
      rootCause: 'Python module not found',
      fix: (match: RegExpMatchArray) => {
        const module = match[1];
        return `Install the missing module: pip install ${module}`;
      },
      diffTemplate: (module: string) =>
`--- a/requirements.txt
+++ b/requirements.txt
@@ -1,0 +1,1 @@
+${module}`
    },
    {
      regex: /Cannot read propert(?:y|ies) (?:of |['"])?(?:undefined|null)?(?: \(reading ['"](\w+)['"]\))?/i,
      rootCause: 'Attempting to access property of undefined or null',
      fix: (match: RegExpMatchArray) => {
        const property = match[1] || 'property';
        return `Add null check before accessing property '${property}'. Use optional chaining (?.) or validate the object exists.`;
      },
      diffTemplate: (property: string) =>
`--- a/code.js
+++ b/code.js
@@ -1,2 +1,2 @@
-const value = obj.${property};
+const value = obj?.${property}; // or check if (obj) first`
    },
  ];

  // Try each pattern
  for (const pattern of patterns) {
    const match = errorText.match(pattern.regex);
    if (match) {
      const diff = pattern.diffTemplate(match[1]);
      
      return {
        summary: 'The spirits are silent, but the signs point to a common issue.',
        rootCause: pattern.rootCause,
        diff,
        suspectLines: [1] // Generic line since we can't reliably extract from all errors
      };
    }
  }

  // No pattern matched - return generic message
  return {
    summary: 'The spirits are silent. Check the first frame of your stack trace for clues.',
    rootCause: 'Unable to determine root cause without spirit guidance',
    diff: `--- a/code.txt
+++ b/code.txt
@@ -1,1 +1,2 @@
 // Review the first line of your stack trace
+// Consider: null checks, missing imports, type mismatches, or environment issues`,
    suspectLines: [1]
  };
}

/**
 * Validate that a diff string has proper unified diff format.
 * Must contain ---, +++, and at least one @@ hunk marker.
 */
function isValidDiff(diff: string): boolean {
  return (
    diff.includes('---') &&
    diff.includes('+++') &&
    diff.includes('@@')
  );
}

/**
 * Build a fallback consensus from the best persona fix.
 * Uses the first successful persona's output.
 */
function buildFallbackConsensus(
  successfulPersonas: Array<{ name: string; response: PersonaResponse }>,
  errorText: string
): {
  summary: string;
  rootCause: string;
  diff: string;
  suspectLines: number[];
} {
  const bestPersona = successfulPersonas[0];
  const { diagnosis, suspectLines, fix } = bestPersona.response;
  
  // Extract filename from error text if possible (simple heuristic)
  let filename = 'code.txt';
  const fileMatch = errorText.match(/(?:at|in|from)\s+([^\s:]+\.(?:ts|js|tsx|jsx|py|java|cpp|c|go|rs|rb))/i);
  if (fileMatch) {
    filename = fileMatch[1];
  }
  
  // Build a unified diff hunk from the persona's fix
  const diff = buildDiffHunk(filename, fix, suspectLines[0] || 1);
  
  return {
    summary: `The spirits convened but could not reach full consensus. ${bestPersona.name} provided the strongest lead.`,
    rootCause: diagnosis.split('.')[0] + '.', // Take first sentence as root cause
    diff,
    suspectLines
  };
}

/**
 * Build a minimal unified diff hunk from a fix description.
 * This is a fallback when synthesis doesn't produce a proper diff.
 */
function buildDiffHunk(filename: string, fix: string, suspectLine: number): string {
  // Create a simple diff showing the fix as a comment/note
  const lineNum = suspectLine || 1;
  
  return `--- a/${filename}
+++ b/${filename}
@@ -${lineNum},1 +${lineNum},2 @@
 // Existing code
+// FIX: ${fix}`;
}
