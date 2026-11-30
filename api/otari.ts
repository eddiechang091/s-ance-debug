/**
 * Otari chat-completions client with model fallback chain and timeout support.
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  response_format?: { type: 'json_object' };
}

export interface ChatCompletionResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string;
    };
    finish_reason: string;
  }>;
}

/**
 * Parse model chain from environment variable.
 * Default to deepseek/deepseek-v4.1-flash-1017 if OTARI_MODELS is not set.
 */
function getModelChain(): string[] {
  const modelsEnv = process.env.OTARI_MODELS;
  if (!modelsEnv) {
    return ['deepseek/deepseek-v4.1-flash-1017'];
  }
  return modelsEnv.split(',').map((m) => m.trim()).filter(Boolean);
}

/**
 * Call Otari chat-completions API with a single model and 25-second timeout.
 */
async function callOtariWithModel(
  model: string,
  messages: ChatMessage[],
  options?: {
    temperature?: number;
    max_tokens?: number;
    response_format?: { type: 'json_object' };
  }
): Promise<ChatCompletionResponse> {
  const apiKey = process.env.OTARI_API_KEY;
  if (!apiKey) {
    throw new Error('OTARI_API_KEY environment variable is not set');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000); // 25-second timeout

  try {
    const response = await fetch('https://api.otari.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: options?.temperature,
        max_tokens: options?.max_tokens,
        response_format: options?.response_format,
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorText = await response.text().catch(() => 'Unknown error');
      throw new Error(`Otari API error (${response.status}): ${errorText}`);
    }

    return await response.json() as ChatCompletionResponse;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Otari API timeout after 25 seconds (model: ${model})`);
    }
    throw error;
  }
}

/**
 * Call Otari chat-completions API with model fallback.
 * Tries each model in the chain until one succeeds.
 * Throws if all models fail.
 */
export async function callOtari(
  messages: ChatMessage[],
  options?: {
    temperature?: number;
    max_tokens?: number;
    response_format?: { type: 'json_object' };
  }
): Promise<ChatCompletionResponse> {
  const modelChain = getModelChain();
  const errors: Error[] = [];

  for (const model of modelChain) {
    try {
      return await callOtariWithModel(model, messages, options);
    } catch (error) {
      errors.push(error instanceof Error ? error : new Error(String(error)));
      // Continue to next model in chain
    }
  }

  // All models failed
  throw new Error(
    `All models in chain failed. Tried: ${modelChain.join(', ')}. ` +
    `Errors: ${errors.map((e) => e.message).join('; ')}`
  );
}

/**
 * Extract the assistant's message content from a chat completion response.
 */
export function extractContent(response: ChatCompletionResponse): string {
  if (!response.choices || response.choices.length === 0) {
    throw new Error('No choices in response');
  }
  return response.choices[0].message.content;
}
