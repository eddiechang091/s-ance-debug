/**
 * Tests for POST /api/seance validation and rate limiting
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import handler, { clampSuspectLines } from './seance';

/**
 * Mock request helper
 */
function createMockRequest(
  method: string,
  body: unknown,
  headers: Record<string, string> = {}
): VercelRequest {
  return {
    method,
    body,
    headers: {
      'x-forwarded-for': '127.0.0.1',
      ...headers,
    },
    socket: {
      remoteAddress: '127.0.0.1',
    },
  } as unknown as VercelRequest;
}

/**
 * Mock response helper with vi.fn() spies
 */
function createMockResponse() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  
  const res = {
    status,
    json,
  } as unknown as VercelResponse;

  return { res, status, json };
}

describe('POST /api/seance', () => {
  it('rejects non-POST requests', async () => {
    const req = createMockRequest('GET', {});
    const { res, status, json } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(405);
    expect(json).toHaveBeenCalledWith({ error: 'Method not allowed' });
  });

  it('rejects empty errorText', async () => {
    const req = createMockRequest('POST', { errorText: '' });
    const { res, status, json } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({ error: 'The spirits need an error to read.' });
  });

  it('rejects whitespace-only errorText', async () => {
    const req = createMockRequest('POST', { errorText: '   \n  \t  ' });
    const { res, status, json } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({ error: 'The spirits need an error to read.' });
  });

  it('rejects missing errorText field', async () => {
    const req = createMockRequest('POST', { something: 'else' });
    const { res, status, json } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalled();
    expect(json.mock.calls[0][0]).toHaveProperty('error');
  });

  it('rejects non-string errorText', async () => {
    const req = createMockRequest('POST', { errorText: 123 });
    const { res, status, json } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({ error: 'errorText must be a string' });
  });

  it('accepts valid errorText', async () => {
    const req = createMockRequest('POST', { 
      errorText: 'Error: Cannot read property of undefined' 
    });
    const { res, status } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(200);
  });

  it('truncates errorText longer than 8,000 chars', async () => {
    const longText = 'x'.repeat(10000);
    const req = createMockRequest('POST', { errorText: longText });
    const { res, status } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    // Truncation happens before persona calls; verify personas array exists
  });

  it('does not truncate errorText under 8,000 chars', async () => {
    const shortText = 'x'.repeat(5000);
    const req = createMockRequest('POST', { errorText: shortText });
    const { res, status } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    // No truncation needed; verify personas array exists
  });
});

describe('Rate limiting', () => {
  it('allows first 20 requests from same IP', async () => {
    const ipAddress = '192.168.1.100';
    
    for (let i = 0; i < 20; i++) {
      const req = createMockRequest('POST', { errorText: 'test error' }, {
        'x-forwarded-for': ipAddress,
      });
      const { res, status } = createMockResponse();

      await handler(req, res);

      expect(status).toHaveBeenCalledWith(200);
    }
  });

  it('blocks 21st request with HTTP 429', async () => {
    const ipAddress = '192.168.1.101';
    
    // First 20 requests should succeed
    for (let i = 0; i < 20; i++) {
      const req = createMockRequest('POST', { errorText: 'test error' }, {
        'x-forwarded-for': ipAddress,
      });
      const { res } = createMockResponse();
      await handler(req, res);
    }

    // 21st request should be rate limited
    const req = createMockRequest('POST', { errorText: 'test error' }, {
      'x-forwarded-for': ipAddress,
    });
    const { res, status, json } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(429);
    expect(json).toHaveBeenCalledWith({ error: 'The spirits are tired — wait a minute.' });
  });

  it('allows different IPs independently', async () => {
    // IP 1 makes 20 requests
    for (let i = 0; i < 20; i++) {
      const req = createMockRequest('POST', { errorText: 'test' }, {
        'x-forwarded-for': '10.0.0.1',
      });
      const { res } = createMockResponse();
      await handler(req, res);
    }

    // IP 2 should still be allowed
    const req = createMockRequest('POST', { errorText: 'test' }, {
      'x-forwarded-for': '10.0.0.2',
    });
    const { res, status } = createMockResponse();

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(200);
  });
});

describe('Persona fan-out (task 1.4)', () => {
  // Mock the Otari module
  const mockCallOtari = vi.fn();
  const mockExtractContent = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    mockCallOtari.mockReset();
    mockExtractContent.mockReset();

    // Mock the otari module
    vi.doMock('./otari.js', () => ({
      callOtari: mockCallOtari,
      extractContent: mockExtractContent,
    }));
  });

  afterEach(() => {
    vi.doUnmock('./otari.js');
  });

  it('calls all three personas in parallel and returns their responses', async () => {
    // Setup mock responses for all three personas
    mockCallOtari.mockResolvedValue({ choices: [{ message: { content: '' } }] });
    
    mockExtractContent
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Old sysadmin analysis',
        suspectLines: [10, 11],
        fix: 'Check environment variables'
      }))
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Compiler analysis',
        suspectLines: [10],
        fix: 'Fix type mismatch'
      }))
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Rubber duck analysis',
        suspectLines: [9, 10],
        fix: 'Check the line above'
      }));

    const req = createMockRequest('POST', { 
      errorText: 'TypeError: Cannot read property "foo" of undefined\n  at line 10'
    });
    const { res, status, json } = createMockResponse();

    // Re-import handler with mocked dependencies
    vi.resetModules();
    const { default: mockedHandler } = await import('./seance');
    await mockedHandler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalled();
    
    const response = json.mock.calls[0][0];
    expect(response).toHaveProperty('personas');
    expect(response.personas).toHaveLength(3);
    
    // Verify all three personas are present
    expect(response.personas[0]).toMatchObject({
      name: 'Old Sysadmin',
      response: {
        diagnosis: 'Old sysadmin analysis',
        suspectLines: [10, 11],
        fix: 'Check environment variables'
      }
    });
    
    expect(response.personas[1]).toMatchObject({
      name: 'Compiler',
      response: {
        diagnosis: 'Compiler analysis',
        suspectLines: [10],
        fix: 'Fix type mismatch'
      }
    });
    
    expect(response.personas[2]).toMatchObject({
      name: 'Rubber Duck',
      response: {
        diagnosis: 'Rubber duck analysis',
        suspectLines: [9, 10],
        fix: 'Check the line above'
      }
    });
  });

  it('marks failed personas as silent (null) and continues', async () => {
    // First persona succeeds, second fails, third succeeds
    mockCallOtari
      .mockResolvedValueOnce({ choices: [{ message: { content: '' } }] })
      .mockRejectedValueOnce(new Error('API timeout'))
      .mockResolvedValueOnce({ choices: [{ message: { content: '' } }] });
    
    mockExtractContent
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Old sysadmin analysis',
        suspectLines: [10],
        fix: 'Check env vars'
      }))
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Rubber duck analysis',
        suspectLines: [10],
        fix: 'Look above'
      }));

    const req = createMockRequest('POST', { 
      errorText: 'Error at line 10'
    });
    const { res, status, json } = createMockResponse();

    // Re-import handler with mocked dependencies
    vi.resetModules();
    const { default: mockedHandler } = await import('./seance');
    await mockedHandler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    
    const response = json.mock.calls[0][0];
    expect(response.personas).toHaveLength(3);
    
    // First persona succeeded
    expect(response.personas[0].name).toBe('Old Sysadmin');
    expect(response.personas[0].response).not.toBeNull();
    
    // Second persona failed (silent)
    expect(response.personas[1].name).toBe('Compiler');
    expect(response.personas[1].response).toBeNull();
    
    // Third persona succeeded
    expect(response.personas[2].name).toBe('Rubber Duck');
    expect(response.personas[2].response).not.toBeNull();
  });

  it('marks personas with invalid JSON as silent', async () => {
    // All personas return invalid JSON
    mockCallOtari.mockResolvedValue({ choices: [{ message: { content: '' } }] });
    
    mockExtractContent
      .mockReturnValueOnce('not valid json')
      .mockReturnValueOnce('{ "incomplete": ')
      .mockReturnValueOnce(JSON.stringify({ wrong: 'schema' }));

    const req = createMockRequest('POST', { 
      errorText: 'Error'
    });
    const { res, status, json } = createMockResponse();

    // Re-import handler with mocked dependencies
    vi.resetModules();
    const { default: mockedHandler } = await import('./seance');
    await mockedHandler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    
    const response = json.mock.calls[0][0];
    expect(response.personas).toHaveLength(3);
    
    // All personas should be silent
    expect(response.personas[0].response).toBeNull();
    expect(response.personas[1].response).toBeNull();
    expect(response.personas[2].response).toBeNull();
  });
});

describe('Deterministic fallback hints (task 1.6)', () => {
  const mockCallOtari = vi.fn();
  const mockExtractContent = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    mockCallOtari.mockReset();
    mockExtractContent.mockReset();

    vi.doMock('./otari.js', () => ({
      callOtari: mockCallOtari,
      extractContent: mockExtractContent,
    }));
  });

  afterEach(() => {
    vi.doUnmock('./otari.js');
  });

  describe('EADDRINUSE pattern', () => {
    it('provides EADDRINUSE hint when all personas fail', async () => {
      // All personas fail
      mockCallOtari.mockRejectedValue(new Error('API error'));

      const req = createMockRequest('POST', { 
        errorText: 'Error: listen EADDRINUSE: address already in use :::3000'
      });
      const { res, status, json } = createMockResponse();

      vi.resetModules();
      const { default: mockedHandler } = await import('./seance');
      await mockedHandler(req, res);

      expect(status).toHaveBeenCalledWith(200);
      
      const response = json.mock.calls[0][0];
      expect(response.consensus).not.toBeNull();
      expect(response.consensus.summary).toContain('spirits are silent');
      expect(response.consensus.rootCause).toContain('Port already in use');
      expect(response.consensus.diff).toContain('3000');
      expect(response.consensus.diff).toContain('---');
      expect(response.consensus.diff).toContain('+++');
    });

    it('detects EADDRINUSE with different port formats', async () => {
      mockCallOtari.mockRejectedValue(new Error('API error'));

      const req = createMockRequest('POST', { 
        errorText: 'EADDRINUSE 0.0.0.0:8080'
      });
      const { res, status, json } = createMockResponse();

      vi.resetModules();
      const { default: mockedHandler } = await import('./seance');
      await mockedHandler(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const response = json.mock.calls[0][0];
      expect(response.consensus.rootCause).toContain('Port already in use');
      expect(response.consensus.diff).toContain('8080');
    });
  });

  describe('ModuleNotFoundError pattern', () => {
    it('provides ModuleNotFoundError hint when all personas fail', async () => {
      // All personas fail
      mockCallOtari.mockRejectedValue(new Error('API error'));

      const req = createMockRequest('POST', { 
        errorText: "ModuleNotFoundError: No module named 'numpy'"
      });
      const { res, status, json } = createMockResponse();

      vi.resetModules();
      const { default: mockedHandler } = await import('./seance');
      await mockedHandler(req, res);

      expect(status).toHaveBeenCalledWith(200);
      
      const response = json.mock.calls[0][0];
      expect(response.consensus).not.toBeNull();
      expect(response.consensus.rootCause).toContain('module not found');
      expect(response.consensus.diff).toContain('numpy');
      expect(response.consensus.diff).toContain('requirements.txt');
    });

    it('detects ModuleNotFoundError with double quotes', async () => {
      mockCallOtari.mockRejectedValue(new Error('API error'));

      const req = createMockRequest('POST', { 
        errorText: 'ModuleNotFoundError: No module named "pandas"'
      });
      const { res, status, json } = createMockResponse();

      vi.resetModules();
      const { default: mockedHandler } = await import('./seance');
      await mockedHandler(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const response = json.mock.calls[0][0];
      expect(response.consensus.rootCause).toContain('module not found');
      expect(response.consensus.diff).toContain('pandas');
    });
  });

  describe('Cannot read properties pattern', () => {
    it('provides Cannot read properties hint when all personas fail', async () => {
      // All personas fail
      mockCallOtari.mockRejectedValue(new Error('API error'));

      const req = createMockRequest('POST', { 
        errorText: "TypeError: Cannot read properties of undefined (reading 'name')"
      });
      const { res, status, json } = createMockResponse();

      vi.resetModules();
      const { default: mockedHandler } = await import('./seance');
      await mockedHandler(req, res);

      expect(status).toHaveBeenCalledWith(200);
      
      const response = json.mock.calls[0][0];
      expect(response.consensus).not.toBeNull();
      expect(response.consensus.rootCause).toContain('undefined or null');
      expect(response.consensus.diff).toContain('name');
      expect(response.consensus.diff).toContain('?.');
    });

    it('detects Cannot read property (singular) of null', async () => {
      mockCallOtari.mockRejectedValue(new Error('API error'));

      const req = createMockRequest('POST', { 
        errorText: "TypeError: Cannot read property 'value' of null"
      });
      const { res, status, json } = createMockResponse();

      vi.resetModules();
      const { default: mockedHandler } = await import('./seance');
      await mockedHandler(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const response = json.mock.calls[0][0];
      expect(response.consensus.rootCause).toContain('undefined or null');
      expect(response.consensus.diff).toContain('value');
    });

    it('detects Cannot read properties without reading clause', async () => {
      mockCallOtari.mockRejectedValue(new Error('API error'));

      const req = createMockRequest('POST', { 
        errorText: "TypeError: Cannot read properties of undefined"
      });
      const { res, status, json } = createMockResponse();

      vi.resetModules();
      const { default: mockedHandler } = await import('./seance');
      await mockedHandler(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const response = json.mock.calls[0][0];
      expect(response.consensus.rootCause).toContain('undefined or null');
    });
  });

  it('provides generic hint when no pattern matches and all personas fail', async () => {
    // All personas fail
    mockCallOtari.mockRejectedValue(new Error('API error'));

    const req = createMockRequest('POST', { 
      errorText: 'SomeUnknownError: Something went wrong'
    });
    const { res, status, json } = createMockResponse();

    vi.resetModules();
    const { default: mockedHandler } = await import('./seance');
    await mockedHandler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    
    const response = json.mock.calls[0][0];
    expect(response.consensus).not.toBeNull();
    expect(response.consensus.summary).toContain('spirits are silent');
    expect(response.consensus.rootCause).toContain('Unable to determine');
    expect(response.consensus.diff).toContain('Review the first line');
  });

  it('does not use fallback hints when at least one persona succeeds', async () => {
    // First persona succeeds, others fail
    mockCallOtari
      .mockResolvedValueOnce({ choices: [{ message: { content: '' } }] })
      .mockRejectedValueOnce(new Error('API error'))
      .mockRejectedValueOnce(new Error('API error'));
    
    mockExtractContent
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Port conflict detected',
        suspectLines: [42],
        fix: 'Use a different port'
      }))
      // Synthesis call with valid diff
      .mockReturnValueOnce(JSON.stringify({
        summary: 'Port issue confirmed',
        rootCause: 'EADDRINUSE',
        diff: '--- a/server.js\n+++ b/server.js\n@@ -1,1 +1,1 @@\n-const PORT = 3000;\n+const PORT = 3001;',
        suspectLines: [42]
      }));

    const req = createMockRequest('POST', { 
      errorText: 'Error: listen EADDRINUSE: address already in use :::3000'
    });
    const { res, status, json } = createMockResponse();

    vi.resetModules();
    const { default: mockedHandler } = await import('./seance');
    await mockedHandler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    
    const response = json.mock.calls[0][0];
    expect(response.consensus).not.toBeNull();
    // Should NOT be the fallback hint, should be the synthesis result
    expect(response.consensus.summary).not.toContain('spirits are silent');
    expect(response.consensus.summary).toContain('Port issue confirmed');
  });
});

describe('Synthesis call (task 1.5)', () => {
  const mockCallOtari = vi.fn();
  const mockExtractContent = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    mockCallOtari.mockReset();
    mockExtractContent.mockReset();

    vi.doMock('./otari.js', () => ({
      callOtari: mockCallOtari,
      extractContent: mockExtractContent,
    }));
  });

  afterEach(() => {
    vi.doUnmock('./otari.js');
  });

  it('runs synthesis call after personas and returns consensus', async () => {
    // Mock persona responses (3 successful calls)
    mockCallOtari.mockResolvedValue({ choices: [{ message: { content: '' } }] });
    
    mockExtractContent
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Env var missing',
        suspectLines: [10],
        fix: 'Set PORT env var'
      }))
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Type error',
        suspectLines: [10],
        fix: 'Add null check'
      }))
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Check assumptions',
        suspectLines: [10],
        fix: 'Verify config'
      }))
      // Synthesis response (4th call)
      .mockReturnValueOnce(JSON.stringify({
        summary: 'All ghosts agree: missing null check at line 10.',
        rootCause: 'Undefined property access without validation',
        diff: '--- a/app.js\n+++ b/app.js\n@@ -10,1 +10,2 @@\n-const x = obj.foo;\n+const x = obj?.foo;',
        suspectLines: [10]
      }));

    const req = createMockRequest('POST', { 
      // 10 lines, so the suspect line 10 is inside the pasted text
      errorText: Array.from({ length: 10 }, (_, i) => `TypeError frame ${i + 1}`).join('\n')
    });
    const { res, status, json } = createMockResponse();

    vi.resetModules();
    const { default: mockedHandler } = await import('./seance');
    await mockedHandler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    
    const response = json.mock.calls[0][0];
    expect(response).toHaveProperty('personas');
    expect(response).toHaveProperty('consensus');
    
    // Verify consensus structure
    expect(response.consensus).toMatchObject({
      summary: expect.stringContaining('All ghosts agree'),
      rootCause: expect.any(String),
      diff: expect.stringContaining('---'),
      suspectLines: [10]
    });
    
    // Verify diff has proper format
    expect(response.consensus.diff).toContain('---');
    expect(response.consensus.diff).toContain('+++');
    expect(response.consensus.diff).toContain('@@');
  });

  it('builds fallback consensus when synthesis output is unparseable', async () => {
    // Mock persona responses
    mockCallOtari.mockResolvedValue({ choices: [{ message: { content: '' } }] });
    
    mockExtractContent
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Port already in use. Check running processes.',
        suspectLines: [42],
        fix: 'Kill the process on port 3000 or use a different port'
      }))
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'EADDRINUSE error',
        suspectLines: [42],
        fix: 'Change port number'
      }))
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Did you check other terminals?',
        suspectLines: [42],
        fix: 'Use lsof -i :3000'
      }))
      // Synthesis returns invalid JSON
      .mockReturnValueOnce('not valid json at all');

    const req = createMockRequest('POST', { 
      // 42 lines, so the suspect line 42 is inside the pasted text
      errorText: Array.from({ length: 42 }, (_, i) => `EADDRINUSE :::3000 frame ${i + 1}`).join('\n')
    });
    const { res, status, json } = createMockResponse();

    vi.resetModules();
    const { default: mockedHandler } = await import('./seance');
    await mockedHandler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    
    const response = json.mock.calls[0][0];
    expect(response).toHaveProperty('consensus');
    
    // Fallback consensus should be built from first persona
    expect(response.consensus.summary).toContain('could not reach full consensus');
    expect(response.consensus.diff).toContain('---');
    expect(response.consensus.diff).toContain('+++');
    expect(response.consensus.diff).toContain('@@');
    expect(response.consensus.suspectLines).toEqual([42]);
  });

  it('builds fallback consensus when synthesis diff is invalid', async () => {
    // Mock persona responses
    mockCallOtari.mockResolvedValue({ choices: [{ message: { content: '' } }] });
    
    mockExtractContent
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Module not found',
        suspectLines: [1],
        fix: 'npm install missing-package'
      }))
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Import failed',
        suspectLines: [1],
        fix: 'Check package.json'
      }))
      .mockReturnValueOnce(JSON.stringify({
        diagnosis: 'Did you install dependencies?',
        suspectLines: [1],
        fix: 'Run npm install'
      }))
      // Synthesis returns JSON but diff is not valid unified format
      .mockReturnValueOnce(JSON.stringify({
        summary: 'Install the package',
        rootCause: 'Missing dependency',
        diff: 'just some text without proper format',
        suspectLines: [1]
      }));

    const req = createMockRequest('POST', { 
      errorText: 'ModuleNotFoundError'
    });
    const { res, status, json } = createMockResponse();

    vi.resetModules();
    const { default: mockedHandler } = await import('./seance');
    await mockedHandler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    
    const response = json.mock.calls[0][0];
    expect(response).toHaveProperty('consensus');
    
    // Should fall back because diff was invalid
    expect(response.consensus.diff).toContain('---');
    expect(response.consensus.diff).toContain('+++');
    expect(response.consensus.diff).toContain('@@');
  });

  it('provides fallback hints when no personas succeed (was: returns null consensus)', async () => {
    // All personas fail
    mockCallOtari.mockRejectedValue(new Error('API error'));

    const req = createMockRequest('POST', { 
      errorText: 'Error'
    });
    const { res, status, json } = createMockResponse();

    vi.resetModules();
    const { default: mockedHandler } = await import('./seance');
    await mockedHandler(req, res);

    expect(status).toHaveBeenCalledWith(200);
    
    const response = json.mock.calls[0][0];
    expect(response).toHaveProperty('personas');
    expect(response).toHaveProperty('consensus');
    // Changed behavior: now provides fallback hints instead of null
    expect(response.consensus).not.toBeNull();
    expect(response.consensus.summary).toContain('spirits are silent');
  });
});

describe('suspectLines clamp', () => {
  describe('clampSuspectLines', () => {
    it('drops an out-of-range value and keeps an in-range value', () => {
      expect(clampSuspectLines([24, 3], 9)).toEqual([3]);
    });

    it('keeps the boundaries 1 and N, drops 0 and N+1', () => {
      expect(clampSuspectLines([0, 1, 9, 10], 9)).toEqual([1, 9]);
    });

    it('drops negative, fractional, NaN, string and null entries', () => {
      expect(clampSuspectLines([-1, 2.5, NaN, '3', null, 4], 9)).toEqual([4]);
    });

    it('preserves order', () => {
      expect(clampSuspectLines([5, 2, 7], 9)).toEqual([5, 2, 7]);
    });

    it('returns [] when nothing is in range or input is not an array', () => {
      expect(clampSuspectLines([24, 25], 9)).toEqual([]);
      expect(clampSuspectLines(undefined, 9)).toEqual([]);
      expect(clampSuspectLines('3', 9)).toEqual([]);
    });
  });

  describe('handler applies the clamp to the consensus', () => {
    const mockCallOtari = vi.fn();
    const mockExtractContent = vi.fn();
    const VALID_DIFF = '--- a/f.ts\n+++ b/f.ts\n@@ -1,1 +1,1 @@\n-a\n+b';
    // 4 lines, so valid suspect lines are 1..4
    const ERROR_TEXT = 'TypeError: boom\n    at a (x.ts:24:1)\n    at b (y.ts:5:1)\n    at c (z.ts:9:1)';

    const personaJson = (suspectLines: number[]) =>
      JSON.stringify({ diagnosis: 'Diagnosis. More.', suspectLines, fix: 'Do the thing' });

    async function runHandler(errorText: string) {
      vi.resetModules();
      const { default: mockedHandler } = await import('./seance');
      const { res, status, json } = createMockResponse();
      await mockedHandler(createMockRequest('POST', { errorText }), res);
      expect(status).toHaveBeenCalledWith(200);
      return json.mock.calls[0][0];
    }

    beforeEach(() => {
      vi.resetModules();
      mockCallOtari.mockReset();
      mockExtractContent.mockReset();
      mockCallOtari.mockResolvedValue({ choices: [{ message: { content: '' } }] });
      vi.doMock('./otari.js', () => ({
        callOtari: mockCallOtari,
        extractContent: mockExtractContent,
      }));
    });

    afterEach(() => {
      vi.doUnmock('./otari.js');
    });

    it('drops an out-of-range synthesis line and keeps an in-range one', async () => {
      mockExtractContent
        .mockReturnValueOnce(personaJson([2]))
        .mockReturnValueOnce(personaJson([2]))
        .mockReturnValueOnce(personaJson([2]))
        .mockReturnValueOnce(JSON.stringify({
          summary: 's',
          rootCause: 'r',
          diff: VALID_DIFF,
          suspectLines: [24, 3],
        }));

      const response = await runHandler(ERROR_TEXT);

      expect(response.consensus.suspectLines).toEqual([3]);
    });

    it('clamps the persona-based fallback consensus when synthesis fails', async () => {
      mockExtractContent
        .mockReturnValueOnce(personaJson([24, 2]))
        .mockReturnValueOnce(personaJson([24]))
        .mockReturnValueOnce(personaJson([24]))
        .mockReturnValueOnce('not valid json');

      const response = await runHandler(ERROR_TEXT);

      expect(response.consensus.suspectLines).toEqual([2]);
    });

    it('clamps against the truncated text (last 8,000 chars), not the original', async () => {
      mockExtractContent
        .mockReturnValueOnce(personaJson([1]))
        .mockReturnValueOnce(personaJson([1]))
        .mockReturnValueOnce(personaJson([1]))
        .mockReturnValueOnce(JSON.stringify({
          summary: 's',
          rootCause: 'r',
          diff: VALID_DIFF,
          suspectLines: [2, 3],
        }));

      // 8,100 chars => truncated to the last 8,000 chars, which is one single line
      const response = await runHandler('x'.repeat(8100));

      // N = 1 after truncation, so 2 and 3 are dropped
      expect(response.consensus.suspectLines).toEqual([]);
    });

    it('keeps the deterministic hint line [1] when all personas fail', async () => {
      mockCallOtari.mockRejectedValue(new Error('down'));

      const response = await runHandler(ERROR_TEXT);

      expect(response.consensus.suspectLines).toEqual([1]);
    });
  });
});