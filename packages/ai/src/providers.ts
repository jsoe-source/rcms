/**
 * Provider adapter (ADR 0014, ADR 0032). The gateway talks to one small
 * interface; each provider turns it into its own API call. Credentials come
 * from server environment variables only, never from the database or a user.
 *
 * - anthropic: Claude API (ANTHROPIC_API_KEY).
 * - openai_compatible: a self-hosted open model behind an OpenAI-compatible
 *   endpoint (AI_OPENAI_COMPAT_BASE_URL, optional AI_OPENAI_COMPAT_API_KEY),
 *   for private installs that must not call outside services.
 *
 * Amazon Bedrock and Google Vertex AI slot in here as further providers when a
 * dedicated or on-premises client needs them (ADR 0032).
 */
import Anthropic from '@anthropic-ai/sdk';
import type { AiProvider } from '@rcms/core';
import type { Effort } from './prompts';

export interface ModelRequest {
  model: string;
  system: string;
  user: string;
  /** JSON schema the answer must follow. The gateway still validates it with Zod. */
  jsonSchema: Record<string, unknown>;
  maxTokens: number;
  effort?: Effort;
}

export interface ModelResponse {
  /** The model that actually answered (a fallback model after a refusal). */
  model: string;
  text: string;
  stop: 'end' | 'refusal' | 'max_tokens' | 'other';
  inputTokens: number;
  outputTokens: number;
}

export interface ModelClient {
  complete(request: ModelRequest): Promise<ModelResponse>;
}

/** A provider failure with a short code for the call log (no message text is logged). */
export class ProviderError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** The provider is chosen but its credentials are not set on the server. */
export class ProviderNotConfiguredError extends Error {
  constructor(readonly provider: AiProvider) {
    super(`AI provider "${provider}" has no credentials on this server`);
    this.name = 'ProviderNotConfiguredError';
  }
}

export function providerConfigured(provider: AiProvider, env = process.env): boolean {
  if (provider === 'anthropic') return Boolean(env.ANTHROPIC_API_KEY);
  return Boolean(env.AI_OPENAI_COMPAT_BASE_URL);
}

export function createModelClient(provider: AiProvider, env = process.env): ModelClient {
  if (!providerConfigured(provider, env)) throw new ProviderNotConfiguredError(provider);
  if (provider === 'anthropic') return anthropicClient(env.ANTHROPIC_API_KEY as string);
  return openAiCompatibleClient(
    env.AI_OPENAI_COMPAT_BASE_URL as string,
    env.AI_OPENAI_COMPAT_API_KEY,
  );
}

function anthropicClient(apiKey: string): ModelClient {
  const client = new Anthropic({ apiKey });
  return {
    async complete(req) {
      try {
        // Streaming keeps long document requests clear of HTTP timeouts.
        // Server-side fallback: if the chosen model declines, Anthropic
        // re-runs the same request on a fallback model in the same call.
        const message = await client.beta.messages
          .stream({
            model: req.model,
            max_tokens: req.maxTokens,
            system: req.system,
            messages: [{ role: 'user', content: req.user }],
            output_config: {
              format: { type: 'json_schema', schema: req.jsonSchema },
              ...(req.effort ? { effort: req.effort } : {}),
            },
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
          })
          .finalMessage();
        const text = message.content
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('');
        const usage = message.usage;
        return {
          model: message.model,
          text,
          stop:
            message.stop_reason === 'end_turn'
              ? 'end'
              : message.stop_reason === 'refusal'
                ? 'refusal'
                : message.stop_reason === 'max_tokens'
                  ? 'max_tokens'
                  : 'other',
          inputTokens:
            usage.input_tokens +
            (usage.cache_creation_input_tokens ?? 0) +
            (usage.cache_read_input_tokens ?? 0),
          outputTokens: usage.output_tokens,
        };
      } catch (error) {
        throw toProviderError(error);
      }
    },
  };
}

function toProviderError(error: unknown): ProviderError {
  if (error instanceof Anthropic.AuthenticationError) {
    return new ProviderError('auth', 'The AI provider rejected the API key');
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return new ProviderError('forbidden', 'The API key may not use this model');
  }
  if (error instanceof Anthropic.NotFoundError) {
    return new ProviderError('model_not_found', 'The model was not found');
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new ProviderError('rate_limited', 'The AI provider is rate limiting requests');
  }
  if (error instanceof Anthropic.BadRequestError) {
    return new ProviderError('bad_request', 'The AI provider rejected the request');
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new ProviderError('unreachable', 'The AI provider could not be reached');
  }
  if (error instanceof Anthropic.APIError) {
    return new ProviderError(
      `http_${error.status ?? 'unknown'}`,
      'The AI provider returned an error',
    );
  }
  return new ProviderError('unknown', 'The AI call failed');
}

const openAiAnswer = {
  parse(body: unknown): {
    text: string;
    finish: string;
    model?: string;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  } {
    const b = body as {
      model?: string;
      choices?: { message?: { content?: string | null }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const choice = b.choices?.[0];
    return {
      text: choice?.message?.content ?? '',
      finish: choice?.finish_reason ?? 'other',
      model: b.model,
      usage: b.usage,
    };
  },
};

function openAiCompatibleClient(baseUrl: string, apiKey?: string): ModelClient {
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  return {
    async complete(req) {
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: req.model,
            max_tokens: req.maxTokens,
            messages: [
              { role: 'system', content: req.system },
              { role: 'user', content: req.user },
            ],
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'answer', schema: req.jsonSchema, strict: true },
            },
          }),
        });
      } catch {
        throw new ProviderError('unreachable', 'The AI provider could not be reached');
      }
      if (!response.ok) {
        throw new ProviderError(
          response.status === 401 ? 'auth' : `http_${response.status}`,
          'The AI provider returned an error',
        );
      }
      const answer = openAiAnswer.parse(await response.json());
      return {
        model: answer.model ?? req.model,
        text: answer.text,
        stop:
          answer.finish === 'stop' ? 'end' : answer.finish === 'length' ? 'max_tokens' : 'other',
        inputTokens: answer.usage?.prompt_tokens ?? 0,
        outputTokens: answer.usage?.completion_tokens ?? 0,
      };
    },
  };
}
