/**
 * POST /api/seance
 * 
 * Accepts { errorText: string }, validates input, applies rate limiting,
 * and orchestrates the three-persona séance workflow.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { splitErrorLines } from './prompts.js';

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
      
      // Validate the synthesis response structure. The model's hunk counts are often
      // wrong, so they are repaired first; a diff that is still structurally broken or
      // count-inconsistent after repair is not shipped (the persona fallback is used).
      if (
        typeof parsed.summary === 'string' &&
        typeof parsed.rootCause === 'string' &&
        typeof parsed.diff === 'string' &&
        Array.isArray(parsed.suspectLines)
      ) {
        const repairedDiff = repairDiff(parsed.diff, errorText);
        if (!isShippableDiff(repairedDiff)) {
          throw new Error('Invalid synthesis response structure or diff format');
        }
        consensus = { ...parsed, diff: repairedDiff };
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
  // The same single assembly point repairs the diff (whitespace, then hunk counts), so every
  // path (synthesis, persona fallback, regex hints) ships a diff with counts that match its
  // body. Repair is idempotent, so an already repaired synthesis diff is unchanged.
  if (consensus) {
    consensus = {
      ...consensus,
      diff: repairDiff(consensus.diff, errorText),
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

// A JS/Node stack frame: `at` after leading whitespace, then something, and the line
// carries a location (`:<digit>`), `<anonymous>` or `native`. The location requirement
// keeps prose such as "at the end of the file" from being read as a frame.
const JS_FRAME = /^[ \t]*at[ \t]+\S.*(?::\d|<anonymous>|\bnative\b)/;

// A Python frame: `File "<path>", line N`, after leading whitespace.
const PY_FRAME = /^[ \t]*File[ \t]+"[^"]*",[ \t]*line[ \t]+\d+/;

// Frames that are not the user's code: dependencies, Node internals and Python
// site-packages. `internal/` must not follow a path character, so a user directory
// such as `src/internal/db.ts` still counts as user code.
const NON_USER_FRAME = /node_modules|(?<![\w./\\-])internal[\\/]|(?<!\w)node:|site-packages|dist-packages/;

// Source file extensions the fallback recognises, and the rule that ends a file name:
// the extension must end the name (`x.jsx` stays `x.jsx`; `x.json`, `x.tsconfig` and
// `x.ts.map` do not match a shorter extension). Shared by the persona-fix filename
// heuristic and the stack-frame file lookup.
const SOURCE_EXTENSIONS = 'tsx|jsx|ts|js|py|java|cpp|c|go|rs|rb';
const FILE_NAME_END = '(?![\\w-]|\\.\\w)';

// A location string such as `file:///app/src/a.tsx:24:15`, `C:\proj\a.ts:3:1`,
// `https://host:3000/src/a.js:1:1` or `src/a.py`. The optional prefix (scheme or drive)
// is dropped; group 1 is the path.
const FRAME_LOCATION = new RegExp(
  `^(?:file:\\/\\/(?:\\/(?=[A-Za-z]:))?(?:[A-Za-z]:)?|https?:\\/\\/[^\\/\\s]+\\/|[A-Za-z]:)?([^:()"'\\r\\n]+\\.(?:${SOURCE_EXTENSIONS}))${FILE_NAME_END}`,
  'i'
);

/**
 * Turn a path from a stack frame into a diff target relative to the project root.
 * Drops the scheme and drive (done by FRAME_LOCATION), converts backslashes to
 * slashes, drops a leading `/app/` (the usual container workdir), drops the leading
 * `/`, and drops empty, `.` and `..` segments so the target can never leave the
 * project. A relative `app/page.tsx` is kept as is. Returns null when nothing usable
 * remains or the path holds control characters.
 */
function normaliseFramePath(path: string): string | null {
  if (/[\u0000-\u001f\u007f]/.test(path)) return null;
  const slashed = path.replace(/\\/g, '/').replace(/^\/app\//, '/');
  const segments = slashed.split('/').filter((s) => s !== '' && s !== '.' && s !== '..');
  return segments.length > 0 ? segments.join('/') : null;
}

/** The file named by a stack frame line, as a project-relative path, or null. */
function frameFile(text: string): string | null {
  let location: string | undefined;
  const python = /^[ \t]*File[ \t]+"([^"]*)"/.exec(text);
  if (python) {
    location = python[1];
  } else {
    // `at fn (location)` or `at location`; the location is the last parenthesised group.
    const parenthesised = /\(([^()]*)\)[ \t]*$/.exec(text);
    location = parenthesised ? parenthesised[1] : text.replace(/^[ \t]*at[ \t]+(?:async[ \t]+)?/, '').trim();
  }
  const match = FRAME_LOCATION.exec(location);
  return match ? normaliseFramePath(match[1]) : null;
}

export interface StackFrame {
  /** 1-based line of the frame in the pasted text (same numbering as splitErrorLines). */
  lineNumber: number;
  /** The frame line as pasted. */
  text: string;
  /**
   * Project-relative path of the file the frame names (for example
   * `src/components/UserList.tsx`), or null when the frame names no recognised source file.
   */
  file: string | null;
}

/**
 * Find the frame the fallback hints should point at. Frames are scanned in text order.
 * The first frame in user code wins; when every frame is a dependency or a runtime
 * internal, the first frame of any kind is used. Returns null when the text has no
 * stack frame. Lines are numbered with splitErrorLines, the rule used by the prompts,
 * the clamp and the Planchette.
 */
export function findFirstFrame(errorText: string): StackFrame | null {
  let firstAny: StackFrame | null = null;
  const lines = splitErrorLines(errorText);
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    if (!JS_FRAME.test(text) && !PY_FRAME.test(text)) continue;
    const frame: StackFrame = { lineNumber: i + 1, text, file: frameFile(text) };
    if (!NON_USER_FRAME.test(text)) return frame;
    firstAny ??= frame;
  }
  return firstAny;
}

/** The 1-based line of the frame chosen by findFirstFrame, or null when there is none. */
export function findFirstFrameLine(errorText: string): number | null {
  return findFirstFrame(errorText)?.lineNumber ?? null;
}

const HINT_SUMMARY = 'The spirits are silent, but the signs point to a common issue.';

// Well-known Python imports whose PyPI package has a different name. Keys are the
// import name exactly as written (case-sensitive). Lookup uses the top-level import
// (before the first dot); `google.protobuf` is the one dotted entry, because `google`
// alone belongs to many unrelated packages. A Map, so names such as `constructor`
// or `__proto__` can never resolve to an inherited object member.
const PYPI_PACKAGE_BY_IMPORT: ReadonlyMap<string, string> = new Map([
  ['PIL', 'Pillow'],
  ['cv2', 'opencv-python'],
  ['yaml', 'PyYAML'],
  ['sklearn', 'scikit-learn'],
  ['bs4', 'beautifulsoup4'],
  ['dotenv', 'python-dotenv'],
  ['dateutil', 'python-dateutil'],
  ['jwt', 'PyJWT'],
  ['serial', 'pyserial'],
  ['OpenSSL', 'pyOpenSSL'],
  ['Crypto', 'pycryptodome'],
  ['attr', 'attrs'],
  ['magic', 'python-magic'],
  ['MySQLdb', 'mysqlclient'],
  ['psycopg2', 'psycopg2-binary'],
  ['git', 'GitPython'],
  ['usb', 'pyusb'],
  ['zmq', 'pyzmq'],
  ['skimage', 'scikit-image'],
  ['google.protobuf', 'protobuf'],
]);

/**
 * The PyPI package to list for a Python import. `mapped` is false when the import is not
 * in the known-mismatch map: the import name is then used as is, as a guess the user
 * must confirm.
 */
export function pypiPackageFor(importName: string): { packageName: string; mapped: boolean } {
  const [top, second] = importName.split('.');
  const packageName =
    (second === undefined ? undefined : PYPI_PACKAGE_BY_IMPORT.get(`${top}.${second}`)) ??
    PYPI_PACKAGE_BY_IMPORT.get(top);
  return packageName === undefined ? { packageName: importName, mapped: false } : { packageName, mapped: true };
}

// The quoted module name. It ends up as a line of requirements.txt and in the summary,
// so it is restricted to [A-Za-z0-9_.-] and must start with a letter, digit or underscore
// (a leading `-` would be read by pip as an option). Anything else (whitespace, newline,
// `;`, `+++`, quotes) does not match, so the hint does not apply.
const MODULE_NAME = /ModuleNotFoundError[:\s]+.*?['"]([A-Za-z0-9_][A-Za-z0-9_.-]*)['"]/i;

function extractModuleName(errorText: string): string | null {
  return MODULE_NAME.exec(errorText)?.[1] ?? null;
}

/**
 * Build fallback hints using regex patterns when all personas fail.
 * Detects common errors and provides actionable advice.
 */
export function buildFallbackHints(errorText: string): {
  summary: string;
  rootCause: string;
  diff: string;
  suspectLines: number[];
} {
  // Each pattern resolves its value once; a null result means "does not apply",
  // so the next pattern (and finally the generic hint) is tried.
  const patterns: Array<{
    rootCause: string;
    extract: (errorText: string) => string | null;
    diffTemplate: (value: string, frame: StackFrame | null) => string;
    /** Optional sentence appended to the summary. */
    summaryNote?: (value: string) => string;
    /**
     * Where the suspect line points. 'header' is line 1 (the error message itself);
     * 'frame' is the first stack frame, falling back to line 1 when there is none.
     */
    suspect: 'header' | 'frame';
  }> = [
    {
      rootCause: 'Port already in use',
      // The diagnosis is a port conflict, not a frame in user code (the frames of an
      // EADDRINUSE trace are Node internals), so the error header is the suspect.
      suspect: 'header',
      extract: extractPort,
      diffTemplate: (port) =>
        buildFileDiff('a/server.js', 'b/server.js', 1, [
          { op: '+', text: `// FIX: Kill the process on port ${port}, or change to a different port` },
          { op: ' ', text: `const PORT = process.env.PORT || ${port};` },
          { op: ' ', text: 'app.listen(PORT);' },
        ]),
    },
    {
      rootCause: 'Python module not found',
      suspect: 'frame',
      extract: extractModuleName,
      // Pure addition to a new file: the old side is empty, so `-0,0`.
      diffTemplate: (module) => {
        const { packageName, mapped } = pypiPackageFor(module);
        const lines: DiffLine[] = [];
        // pip ignores `#` lines. An unmapped import is a guess, so the diff says so.
        if (!mapped) {
          lines.push({ op: '+', text: `# NOTE: confirm the PyPI package name for the import '${module}'` });
        }
        lines.push({ op: '+', text: packageName });
        return buildFileDiff('/dev/null', 'b/requirements.txt', 1, lines);
      },
      summaryNote: (module) => {
        const { packageName, mapped } = pypiPackageFor(module);
        return mapped
          ? `The import '${module}' is installed by the PyPI package '${packageName}', so '${packageName}' is added to requirements.txt.`
          : `The PyPI package name may differ from the import name '${module}'. Confirm the package name before installing it.`;
      },
    },
    {
      rootCause: 'Attempting to access property of undefined or null',
      suspect: 'frame',
      extract: extractProperty,
      diffTemplate: (property, frame) => {
        const access = propertyAccess(property);
        // The file of the same frame the suspect line points at; code.txt when it names none.
        const file = frame?.file ?? 'code.txt';
        return buildFileDiff(`a/${file}`, `b/${file}`, 1, [
          { op: '-', text: `const value = obj${access.plain};` },
          { op: '+', text: `const value = obj${access.optional}; // or check if (obj) first` },
        ]);
      },
    },
  ];

  // One frame for both the suspect line and the diff target, so they always agree.
  const frame = findFirstFrame(errorText);

  for (const pattern of patterns) {
    const value = pattern.extract(errorText);
    if (value !== null) {
      return {
        summary: pattern.summaryNote
          ? `${HINT_SUMMARY} ${pattern.summaryNote(value)}`
          : HINT_SUMMARY,
        rootCause: pattern.rootCause,
        diff: pattern.diffTemplate(value, frame),
        suspectLines: [pattern.suspect === 'frame' ? (frame?.lineNumber ?? 1) : 1]
      };
    }
  }

  // No pattern matched - return generic message
  return {
    summary: 'The spirits are silent. Check the first frame of your stack trace for clues.',
    rootCause: 'Unable to determine root cause without spirit guidance',
    diff: buildFileDiff('a/code.txt', 'b/code.txt', 1, [
      { op: ' ', text: '// Review the first line of your stack trace' },
      { op: '+', text: '// Consider: null checks, missing imports, type mismatches, or environment issues' },
    ]),
    suspectLines: [1]
  };
}

type DiffLine = { op: ' ' | '+' | '-'; text: string };

/**
 * Build `--- old`/`+++ new` headers plus one hunk whose `@@ -a,b +c,d @@` counts
 * are computed from the actual lines: b = context + removed, d = context + added.
 * `start` is the 1-based first line of the hunk. When a side has no lines (a pure
 * addition into a new file) its start is 0, the unified-diff form `-0,0 +1,N`.
 */
function buildFileDiff(oldPath: string, newPath: string, start: number, lines: DiffLine[]): string {
  const oldCount = lines.filter((l) => l.op !== '+').length;
  const newCount = lines.filter((l) => l.op !== '-').length;
  const oldStart = oldCount === 0 ? Math.max(start - 1, 0) : start;
  const newStart = newCount === 0 ? Math.max(start - 1, 0) : start;
  return [
    `--- ${oldPath}`,
    `+++ ${newPath}`,
    `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
    ...lines.map((l) => `${l.op}${l.text}`),
  ].join('\n');
}

const MAX_PORT = 65535;

// A port directly after the EADDRINUSE token, e.g. `EADDRINUSE 3000`.
const PORT_AFTER_TOKEN = /^[: \t]*(\d+)(?![\w.:])/;

// A port in an address (`:::3000`, `[::]:8080`, `127.0.0.1:5000`, `localhost:3000`),
// after `-i :`, or labelled (`port: 3000`). File locations such as `net.js:1314:16`
// are not matched: the colon must not follow a word character or a dot, and the
// digits must not be followed by another colon.
const PORT_CANDIDATE =
  /(?<![\w.])(?:(?:\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]*\]|localhost|\*)?:+|port[ \t]*[:=]?[ \t]*)(\d+)(?![\d:])/gi;

/**
 * Find the port in an EADDRINUSE error. The port may be on a later line than the
 * EADDRINUSE token. Candidates are read in text order; the full digit run is taken
 * (never truncated) and a candidate outside 1..65535 is skipped in favour of the
 * next one. Returns null when the text has no EADDRINUSE or no valid port.
 */
function extractPort(errorText: string): string | null {
  const token = /EADDRINUSE/i.exec(errorText);
  if (!token) return null;
  const rest = errorText.slice(token.index + token[0].length);

  const candidates: string[] = [];
  const bare = PORT_AFTER_TOKEN.exec(rest);
  if (bare) candidates.push(bare[1]);
  for (const m of rest.matchAll(PORT_CANDIDATE)) candidates.push(m[1]);

  for (const digits of candidates) {
    const port = Number(digits);
    if (port >= 1 && port <= MAX_PORT) return String(port);
  }
  return null;
}

/**
 * Resolve the property named by a "Cannot read propert(y|ies)" error, once.
 * Handles `Cannot read properties of undefined (reading 'x')` and the older
 * `Cannot read property 'x' of null`. Returns 'property' when the message does
 * not name one, and null when the text is not this error.
 */
function extractProperty(errorText: string): string | null {
  const start = errorText.search(/Cannot read propert(?:y|ies)/i);
  if (start === -1) return null;
  const line = errorText.slice(start).split(/\r\n|\r|\n/, 1)[0];
  const singular = /^Cannot read property\s+['"]([^'"]+)['"]/i.exec(line);
  const plural = /\(reading ['"]([^'"]+)['"]\)/i.exec(line);
  return singular?.[1] ?? plural?.[1] ?? 'property';
}

/** Dot access for plain identifiers, bracket access otherwise (`a-b` is not valid after a dot). */
function propertyAccess(property: string): { plain: string; optional: string } {
  if (/^[A-Za-z_$][\w$]*$/.test(property)) {
    return { plain: `.${property}`, optional: `?.${property}` };
  }
  const quoted = `'${property.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return { plain: `[${quoted}]`, optional: `?.[${quoted}]` };
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;

function splitDiffLines(diff: string): string[] {
  const lines = diff.split(/\r\n|\r|\n/);
  // A trailing newline produces one empty trailing entry that is not a diff line.
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Validate that a diff string has proper unified diff format: a `--- ` header
 * immediately followed by a `+++ ` header, and a well-formed `@@ -a,b +c,d @@`
 * hunk header after them.
 *
 * This MUST stay in step with `isValidUnifiedDiff` in src/components/DiffView.tsx
 * (the UI refuses to render a diff this function would accept otherwise). The logic
 * is duplicated because api/ is a Vercel function bundle and must not import from
 * the Vite src/ tree; api/seance.diff.test.ts runs one corpus through both.
 */
export function isValidDiff(diff: string): boolean {
  if (typeof diff !== 'string' || diff.trim() === '') return false;
  const lines = splitDiffLines(diff);
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].startsWith('--- ') && lines[i + 1].startsWith('+++ ')) {
      return lines.slice(i + 2).some((l) => HUNK_HEADER.test(l));
    }
  }
  return false;
}

// `@@ -a[,b] +c[,d] @@[ section heading]`. Groups: 1 old start, 2 old count (optional),
// 3 new start, 4 new count (optional), 5 everything after the closing `@@` (the section
// heading, kept as is). The first ` @@` after the counts closes the header, so a heading
// that itself contains `@@` stays in group 5.
const HUNK_HEADER_PARTS = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

/** One diff line with the line break that followed it ('' for an unterminated last line). */
interface SourceLine {
  text: string;
  eol: string;
}

/** What scanHunks learned about one hunk. Counts exclude the trailing blank lines. */
interface ScannedHunk {
  /** Index of the `@@` header in the SourceLine array. */
  headerIndex: number;
  header: RegExpExecArray;
  /** Declared counts; an omitted count means 1. */
  declaredOld: number;
  declaredNew: number;
  /** Actual counts of the body, not counting the trailing run of empty lines. */
  oldCount: number;
  newCount: number;
  /** Length of the run of empty lines at the end of the body. */
  trailingBlanks: number;
  /** Index of the last body line that is not an empty line (the header's own index when there is none). */
  lastBodyIndex: number;
  /** Body lines other than empty lines (context, `-`, `+`, `\`). */
  contentLines: number;
}

/**
 * Split on the same line breaks as splitDiffLines (CRLF, CR, LF) but keep each line's own
 * break, so the text can be joined back byte for byte. The empty entry that a trailing
 * newline leaves at the end is not a line: the previous line keeps its break instead.
 */
function splitKeepingEol(diff: string): SourceLine[] {
  const parts = diff.split(/(\r\n|\r|\n)/);
  const lines: SourceLine[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    lines.push({ text: parts[i], eol: parts[i + 1] ?? '' });
  }
  const last = lines[lines.length - 1];
  if (last !== undefined && last.text === '' && last.eol === '') lines.pop();
  return lines;
}

/**
 * Read every hunk of a diff and count its body lines. Returns null when a line that
 * starts a hunk header (`@@ `) is malformed (non-numeric, no closing `@@`), because the
 * diff cannot then be read reliably.
 *
 * Body rules: ' ' is context (old and new), '-' is old only, '+' is new only, '\' counts
 * for neither, and an empty line is a blank context line (a model often drops the single
 * leading space). An empty line is not counted when it is part of the run of empty lines
 * that ends the body: that run is a separator or trailing newline noise, not code.
 *
 * A body ends at the next `@@ ` header, at `diff --git `, at a `--- `/`+++ ` file header
 * pair, at a non-empty line whose first character is not one of ' ', '+', '-', '\'
 * (prose after the diff, an `index` line), or at the end of the input. A `--- `/`+++ `
 * pair is a file header when both declared counts are used up (same rule as
 * classifyDiffLines in DiffView.tsx) or when a hunk header follows it; otherwise it is a
 * removed line followed by an added line (`--- a comment`, `+++ b`), as in SQL or Lua.
 */
function scanHunks(lines: SourceLine[]): ScannedHunk[] | null {
  const hunks: ScannedHunk[] = [];
  let current: ScannedHunk | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  let pendingBlanks = 0;

  const finish = (): void => {
    if (current !== null) current.trailingBlanks = pendingBlanks;
    current = null;
    pendingBlanks = 0;
  };

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].text;

    if (text.startsWith('@@ ')) {
      const match = HUNK_HEADER_PARTS.exec(text);
      if (match === null) return null;
      finish();
      const declaredOld = match[2] === undefined ? 1 : Number(match[2]);
      const declaredNew = match[4] === undefined ? 1 : Number(match[4]);
      current = {
        headerIndex: i,
        header: match,
        declaredOld,
        declaredNew,
        oldCount: 0,
        newCount: 0,
        trailingBlanks: 0,
        lastBodyIndex: i,
        contentLines: 0,
      };
      hunks.push(current);
      oldLeft = declaredOld;
      newLeft = declaredNew;
      continue;
    }

    if (current === null) continue;

    if (text.startsWith('diff --git ')) {
      finish();
      continue;
    }
    if (text.startsWith('--- ') && lines[i + 1]?.text.startsWith('+++ ')) {
      const countsUsedUp = oldLeft === 0 && newLeft === 0;
      if (countsUsedUp || lines[i + 2]?.text.startsWith('@@ ')) {
        finish();
        continue;
      }
    }

    if (text === '') {
      pendingBlanks++;
      oldLeft = Math.max(oldLeft - 1, 0);
      newLeft = Math.max(newLeft - 1, 0);
      continue;
    }

    const op = text[0];
    if (op !== ' ' && op !== '+' && op !== '-' && op !== '\\') {
      finish();
      continue;
    }

    // A content line: the blank lines before it were inside the body, so they count.
    current.oldCount += pendingBlanks;
    current.newCount += pendingBlanks;
    pendingBlanks = 0;
    current.contentLines++;
    current.lastBodyIndex = i;
    if (op === ' ') {
      current.oldCount++;
      current.newCount++;
      oldLeft = Math.max(oldLeft - 1, 0);
      newLeft = Math.max(newLeft - 1, 0);
    } else if (op === '-') {
      current.oldCount++;
      oldLeft = Math.max(oldLeft - 1, 0);
    } else if (op === '+') {
      current.newCount++;
      newLeft = Math.max(newLeft - 1, 0);
    }
  }
  finish();
  return hunks;
}

/**
 * True when the declared counts equal the body counts. The trailing empty lines of a
 * body are ambiguous (blank context or separator), so declared counts that include any
 * number of them are accepted: a diff that git already reads correctly stays untouched.
 */
function declaredCountsMatch(hunk: ScannedHunk): boolean {
  for (let blanks = 0; blanks <= hunk.trailingBlanks; blanks++) {
    if (hunk.declaredOld === hunk.oldCount + blanks && hunk.declaredNew === hunk.newCount + blanks) {
      return true;
    }
  }
  return false;
}

/**
 * Rewrite the `@@ -a,b +c,d @@` counts of every hunk from the actual body lines. Models
 * often miscount (a header `-1,6 +1,12` over a body of 5 old and 10 new lines), and
 * `git apply` rejects such a patch as corrupt.
 *
 * Only the counts change. The start numbers, the section heading after the closing `@@`,
 * the file headers, the other lines, each line's own CRLF/LF break and the presence of a
 * trailing newline are kept. A side whose count is already right keeps its original text
 * (an omitted count stays omitted), so a correct diff is returned byte for byte. A hunk
 * with no body lines is left alone. A diff that cannot be read (no hunk, malformed `@@`
 * header) is returned unchanged. Never throws; repairing twice gives the same string.
 */
export function repairHunkCounts(diff: string): string {
  if (typeof diff !== 'string') return diff;
  try {
    const lines = splitKeepingEol(diff);
    const hunks = scanHunks(lines);
    if (hunks === null) return diff;

    let changed = false;
    for (const hunk of hunks) {
      if (hunk.contentLines === 0 || declaredCountsMatch(hunk)) continue;
      const { header } = hunk;
      const oldPart = hunk.declaredOld === hunk.oldCount ? countPart(header[2]) : `,${hunk.oldCount}`;
      const newPart = hunk.declaredNew === hunk.newCount ? countPart(header[4]) : `,${hunk.newCount}`;
      lines[hunk.headerIndex].text = `@@ -${header[1]}${oldPart} +${header[3]}${newPart} @@${header[5]}`;
      changed = true;
    }
    return changed ? lines.map((l) => l.text + l.eol).join('') : diff;
  } catch {
    return diff;
  }
}

/** The `,n` text of a header count as written, or '' when the count was omitted. */
function countPart(written: string | undefined): string {
  return written === undefined ? '' : `,${written}`;
}

// ---------------------------------------------------------------------------
// Whitespace repair: the spurious space after `-` / `+`
// ---------------------------------------------------------------------------

/** Anchors shorter than this (`}`, `)`, `else:`) match too many pasted lines to be evidence. */
const MIN_ANCHOR_LENGTH = 4;

/**
 * Traceback formats put a source line this far to the right of where it sits in the file:
 * CPython prints the stripped line after 4 spaces, pytest-style short tracebacks after 2,
 * and an excerpt copied from a file or a Node code frame after 0.
 */
const PASTE_INDENT_OFFSETS = [0, 2, 4] as const;

/** Number of leading spaces, or null when a tab comes before the first other character. */
function leadingSpaces(text: string): number | null {
  let n = 0;
  while (n < text.length && text[n] === ' ') n++;
  return text[n] === '\t' ? null : n;
}

/**
 * Indentations the pasted error text allows for a line of source code, keyed by the line's
 * trimmed text. A pasted line indented p spaces could be a file line indented p, p-2 or p-4
 * (see PASTE_INDENT_OFFSETS); the result holds those values, never negative.
 */
function allowedIndents(errorText: string): Map<string, Set<number>> {
  const byText = new Map<string, Set<number>>();
  for (const line of splitErrorLines(errorText)) {
    const text = line.trim();
    const p = leadingSpaces(line);
    if (text.length < MIN_ANCHOR_LENGTH || p === null) continue;
    let set = byText.get(text);
    if (set === undefined) byText.set(text, (set = new Set()));
    for (const offset of PASTE_INDENT_OFFSETS) if (p - offset >= 0) set.add(p - offset);
  }
  return byText;
}

/**
 * Remove the one spurious space a model sometimes writes between the `-`/`+` marker and the
 * code (`- from database import x`, which means the line ` from database import x`, so
 * `patch` cannot find it). The marker column is not part of the code, so the first space of
 * every changed line is dropped, but only when the evidence says the model did that.
 *
 * Evidence is the pasted error text. A removed (`-`) line that also appears in the pasted
 * text (compared by trimmed content) must sit at one of the indentations that line could have
 * in the file (allowedIndents). Source indentation moves in whole steps and the spurious space
 * shifts it by exactly one, so an indentation one above an allowed value is spurious, and an
 * allowed value is real. A line the pasted text does not contain proves nothing either way.
 *
 * A hunk is rewritten only when at least one removed line is spurious by that test, none is
 * real, and every non-empty `-`/`+` line of the hunk starts with a space (the habit is
 * systematic, and the paired `+` lines carry it too). Then one leading space is removed from
 * each of them. Context lines, headers, hunk counts and line breaks are never touched, so
 * the counts stay correct. Anything else (genuine indentation, a line that is not in the
 * pasted text, a mixed hunk, a clean diff) is returned byte for byte. Never throws; running
 * it twice gives the same string.
 */
export function normalizeDiffWhitespace(diff: string, errorText: string): string {
  if (typeof diff !== 'string' || typeof errorText !== 'string') return diff;
  try {
    const lines = splitKeepingEol(diff);
    const hunks = scanHunks(lines);
    if (hunks === null) return diff;
    const allowed = allowedIndents(errorText);

    let changed = false;
    for (const hunk of hunks) {
      const edited: number[] = [];
      let spurious = 0;
      let real = 0;
      let systematic = true;

      for (let i = hunk.headerIndex + 1; i <= hunk.lastBodyIndex; i++) {
        const { text } = lines[i];
        const op = text[0];
        if (op !== '-' && op !== '+') continue;
        const code = text.slice(1);
        if (code !== '' && code[0] !== ' ') {
          systematic = false;
          break;
        }
        if (code !== '') edited.push(i);

        if (op !== '-') continue;
        const indent = leadingSpaces(code);
        const set = allowed.get(code.trim());
        if (indent === null || set === undefined) continue;
        if (set.has(indent)) real++;
        else if (set.has(indent - 1)) spurious++;
      }

      if (!systematic || spurious === 0 || real > 0) continue;
      for (const i of edited) lines[i].text = lines[i].text[0] + lines[i].text.slice(2);
      changed = true;
    }
    return changed ? lines.map((l) => l.text + l.eol).join('') : diff;
  } catch {
    return diff;
  }
}

/**
 * The repair applied to every diff before it is shipped: whitespace first (it needs the
 * pasted text), then the hunk counts. The result is what the isShippableDiff gate checks.
 */
export function repairDiff(diff: string, errorText: string): string {
  return repairHunkCounts(normalizeDiffWhitespace(diff, errorText));
}
/**
 * True when every hunk's declared counts match its body (same counting rules as
 * repairHunkCounts). False when the diff has no hunk or a malformed hunk header.
 */
export function hasConsistentHunkCounts(diff: string): boolean {
  if (typeof diff !== 'string') return false;
  try {
    const hunks = scanHunks(splitKeepingEol(diff));
    return hunks !== null && hunks.length > 0 && hunks.every(declaredCountsMatch);
  } catch {
    return false;
  }
}

/**
 * The gate for a diff about to be shipped: structurally valid (isValidDiff) and every
 * hunk's counts match its body. isValidDiff itself stays structural so that it keeps
 * agreeing with the client's isValidUnifiedDiff.
 */
export function isShippableDiff(diff: string): boolean {
  return isValidDiff(diff) && hasConsistentHunkCounts(diff);
}

/**
 * Build a fallback consensus from the best persona fix.
 * Uses the first successful persona's output.
 */
export function buildFallbackConsensus(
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
  // The extension must end the name (see SOURCE_EXTENSIONS / FILE_NAME_END).
  const fileMatch = errorText.match(new RegExp(`\\b(?:at|in|from)\\s+([^\\s:]+\\.(?:${SOURCE_EXTENSIONS}))${FILE_NAME_END}`, 'i'));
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
export function buildDiffHunk(filename: string, fix: string, suspectLine: number): string {
  // Hunk starts must be positive integers; the model can return anything.
  const lineNum = Number.isInteger(suspectLine) && suspectLine >= 1 ? suspectLine : 1;

  // One comment line per line of the fix, so a multi-line fix stays inside the hunk.
  const fixLines = fix.trim().split(/\r\n|\r|\n/);
  const added: DiffLine[] = fixLines.map((text, i) => ({
    op: '+',
    text: (i === 0 ? `// FIX: ${text}` : `// ${text}`).trimEnd(),
  }));

  return buildFileDiff(`a/${filename}`, `b/${filename}`, lineNum, [
    { op: ' ', text: '// Existing code' },
    ...added,
  ]);
}
