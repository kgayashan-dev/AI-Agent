import {
  AppConfig,
  ChatMessage,
  InferenceBackendType,
  InferenceSettings,
  StreamChunk,
  ToolCall,
  ToolDefinition,
} from '../types.js';

export interface InstalledModelInfo {
  name: string;
  sizeBytes?: number;
  quantization?: string;
  parameterSize?: string;
  backend: InferenceBackendType;
  /** Listed by the local runtime but executed on someone else's server. */
  remote?: boolean;
}

export interface ModelProvider {
  readonly backend: InferenceBackendType;
  readonly endpoint: string;
  isAvailable(): Promise<boolean>;
  listModels(): Promise<InstalledModelInfo[]>;
  chatStream(
    messages: ChatMessage[],
    tools: ToolDefinition[],
    settings: InferenceSettings,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamChunk>;
  embed(text: string, model: string): Promise<number[]>;
  pullModel?(
    modelName: string,
    onProgress?: (status: string, completed?: number, total?: number) => void,
    signal?: AbortSignal,
  ): Promise<void>;
  deleteModel?(modelName: string): Promise<void>;
  /** Whether an installed model can look at pictures. */
  canSee?(modelName: string): Promise<boolean>;
  unloadModel?(modelName: string): Promise<void>;
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0']);

export function assertLocalEndpointAllowed(endpoint: string, config: AppConfig): void {
  const url = new URL(endpoint);
  const isLocal = LOCAL_HOSTS.has(url.hostname);
  if (!isLocal && (config.offlineMode || !config.cloudProvidersEnabled)) {
    throw new Error(
      `Security policy blocked non-local inference endpoint "${endpoint}". Offline mode is active and cloud providers are disabled by default.`,
    );
  }
}

/** Ollama serves its cloud models through the local port, so the endpoint check alone is not enough. */
export function isRemoteModelName(model: string): boolean {
  return /(?::|-)cloud$/i.test(model.trim());
}

const THINKING_MODEL = /^(?:qwen3|deepseek-r1|gpt-oss|glm|magistral|phi4-reasoning)/i;

function toOllamaTools(tools: ToolDefinition[]) {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

function toOllamaMessages(messages: ChatMessage[]) {
  return messages.map((m) => {
    const base: Record<string, unknown> = {
      role: m.role,
      content: m.content,
    };
    if (m.toolCalls && m.toolCalls.length > 0) {
      base.tool_calls = m.toolCalls.map((tc) => ({
        function: {
          name: tc.name,
          arguments: tc.arguments,
        },
      }));
    }
    if (m.name) base.name = m.name;
    if (m.images?.length) base.images = m.images;
    return base;
  });
}

export class OllamaProvider implements ModelProvider {
  readonly backend: InferenceBackendType = 'ollama';
  readonly endpoint: string;

  constructor(endpoint = 'http://127.0.0.1:11434', private readonly allowRemoteModels = false) {
    this.endpoint = endpoint.replace(/\/$/, '');
  }

  private readonly remoteModels = new Map<string, boolean>();

  /** Fails closed: conversation content never leaves the machine through a proxied cloud model. */
  private async assertLocalModel(model: string): Promise<void> {
    if (this.allowRemoteModels) return;
    if (!this.remoteModels.has(model) && !isRemoteModelName(model)) {
      const listed = await this.listModels().catch(() => []);
      for (const m of listed) this.remoteModels.set(m.name, Boolean(m.remote));
    }
    if (isRemoteModelName(model) || this.remoteModels.get(model)) {
      throw new Error(`Security policy blocked "${model}": it runs on a remote server. Offline mode is active and cloud providers are disabled.`);
    }
  }

  async canSee(modelName: string): Promise<boolean> {
    const res = await fetch(`${this.endpoint}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelName }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    const json = res?.ok ? ((await res.json().catch(() => null)) as { capabilities?: string[] } | null) : null;
    return Boolean(json?.capabilities?.includes('vision'));
  }

  async isAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.endpoint}/api/tags`, {
        signal: AbortSignal.timeout(2000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async listModels(): Promise<InstalledModelInfo[]> {
    const res = await fetch(`${this.endpoint}/api/tags`);
    if (!res.ok) throw new Error(`Ollama /api/tags failed: ${res.status}`);
    const json = (await res.json()) as {
      models?: Array<{
        name: string;
        size?: number;
        remote_host?: string;
        details?: { quantization_level?: string; parameter_size?: string };
      }>;
    };
    return (json.models || []).map((m) => ({
      name: m.name,
      sizeBytes: m.size,
      quantization: m.details?.quantization_level,
      parameterSize: m.details?.parameter_size,
      backend: 'ollama',
      remote: Boolean(m.remote_host) || isRemoteModelName(m.name),
    }));
  }

  async *chatStream(
    messages: ChatMessage[],
    tools: ToolDefinition[],
    settings: InferenceSettings,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamChunk> {
    await this.assertLocalModel(settings.model);
    const body: Record<string, unknown> = {
      model: settings.model,
      messages: toOllamaMessages(messages),
      stream: settings.stream,
      options: {
        temperature: settings.temperature,
        top_p: settings.topP,
        top_k: settings.topK,
        repeat_penalty: settings.repeatPenalty,
        num_ctx: settings.contextWindow,
        num_predict: settings.maxTokens,
        num_thread: settings.threads > 0 ? settings.threads : undefined,
        num_gpu: settings.gpuLayers >= 0 ? settings.gpuLayers : undefined,
      },
    };
    if (settings.think !== undefined && THINKING_MODEL.test(settings.model)) body.think = settings.think;
    if (settings.format) body.format = settings.format;
    if (tools.length > 0) {
      body.tools = toOllamaTools(tools);
    }

    const res = await fetch(`${this.endpoint}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => res.statusText);
      yield { type: 'error', error: `Ollama chat error (${res.status}): ${errText}` };
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let toolIndex = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let parsed: {
          message?: {
            content?: string;
            thinking?: string;
            tool_calls?: Array<{
              id?: string;
              function?: { name: string; arguments: Record<string, unknown> | string };
            }>;
          };
          done?: boolean;
          done_reason?: string;
          prompt_eval_count?: number;
          eval_count?: number;
          eval_duration?: number;
          total_duration?: number;
          error?: string;
        };
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          continue;
        }

        if (parsed.error) {
          yield { type: 'error', error: parsed.error };
          return;
        }

        if (parsed.message?.thinking) {
          yield { type: 'thinking', text: parsed.message.thinking };
        }

        if (parsed.message?.content) {
          yield { type: 'text', text: parsed.message.content };
        }

        if (parsed.message?.tool_calls) {
          for (const tc of parsed.message.tool_calls) {
            if (!tc.function) continue;
            let args: Record<string, unknown> = {};
            if (typeof tc.function.arguments === 'string') {
              try {
                args = JSON.parse(tc.function.arguments);
              } catch {
                args = { raw: tc.function.arguments };
              }
            } else {
              args = tc.function.arguments || {};
            }
            const call: ToolCall = {
              id: tc.id || `tc_${Date.now()}_${++toolIndex}`,
              name: tc.function.name,
              arguments: args,
            };
            yield { type: 'tool_call', toolCall: call };
          }
        }

        if (parsed.done) {
          const evalCount = parsed.eval_count || 0;
          const evalSec = parsed.eval_duration ? parsed.eval_duration / 1e9 : 0;
          yield {
            type: 'done',
            truncated: parsed.done_reason === 'length',
            usage: {
              promptTokens: parsed.prompt_eval_count || 0,
              completionTokens: evalCount,
              tokensPerSecond: evalSec > 0 ? Math.round((evalCount / evalSec) * 10) / 10 : undefined,
              durationMs: parsed.total_duration ? Math.round(parsed.total_duration / 1e6) : undefined,
            },
          };
        }
      }
    }
  }

  async embed(text: string, model = 'nomic-embed-text'): Promise<number[]> {
    await this.assertLocalModel(model);
    const res = await fetch(`${this.endpoint}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: text }),
    });
    if (!res.ok) {
      throw new Error(`Ollama embeddings failed: ${res.status}`);
    }
    const json = (await res.json()) as { embedding?: number[] };
    return json.embedding || [];
  }

  async pullModel(
    modelName: string,
    onProgress?: (status: string, completed?: number, total?: number) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const res = await fetch(`${this.endpoint}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: modelName, stream: true }),
      signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`Failed to pull model ${modelName}: ${res.statusText}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const item = JSON.parse(line) as { status?: string; completed?: number; total?: number };
          onProgress?.(item.status || 'downloading', item.completed, item.total);
        } catch {
          // ignore malformed progress line
        }
      }
    }
  }

  async deleteModel(modelName: string): Promise<void> {
    const res = await fetch(`${this.endpoint}/api/delete`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: modelName }),
    });
    if (!res.ok) throw new Error(`Failed to delete model ${modelName}: ${res.statusText}`);
  }

  async unloadModel(modelName: string): Promise<void> {
    await fetch(`${this.endpoint}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelName, keep_alive: 0 }),
    }).catch(() => {});
  }
}

/**
 * Supports llama.cpp server, LM Studio, MLX-LM server, and vLLM via OpenAI-compatible local API.
 */
export class OpenAICompatibleLocalProvider implements ModelProvider {
  readonly backend: InferenceBackendType;
  readonly endpoint: string;

  constructor(backend: InferenceBackendType, endpoint: string) {
    this.backend = backend;
    this.endpoint = endpoint.replace(/\/$/, '');
  }

  async isAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.endpoint}/v1/models`, {
        signal: AbortSignal.timeout(2000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async listModels(): Promise<InstalledModelInfo[]> {
    const res = await fetch(`${this.endpoint}/v1/models`);
    if (!res.ok) throw new Error(`${this.backend} /v1/models failed: ${res.status}`);
    const json = (await res.json()) as { data?: Array<{ id: string }> };
    return (json.data || []).map((m) => ({
      name: m.id,
      backend: this.backend,
    }));
  }

  async *chatStream(
    messages: ChatMessage[],
    tools: ToolDefinition[],
    settings: InferenceSettings,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamChunk> {
    const body: Record<string, unknown> = {
      model: settings.model,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.content,
        tool_call_id: m.toolCallId,
        name: m.name,
      })),
      temperature: settings.temperature,
      top_p: settings.topP,
      max_tokens: settings.maxTokens,
      stream: true,
    };
    if (tools.length > 0) {
      body.tools = toOllamaTools(tools);
    }

    const res = await fetch(`${this.endpoint}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok || !res.body) {
      yield { type: 'error', error: `${this.backend} chat error: ${res.status}` };
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const partialToolCalls = new Map<number, { id: string; name: string; args: string }>();
    let truncated = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') {
          for (const [, tc] of partialToolCalls) {
            let parsedArgs: Record<string, unknown> = {};
            try {
              parsedArgs = JSON.parse(tc.args || '{}');
            } catch {
              parsedArgs = { raw: tc.args };
            }
            yield {
              type: 'tool_call',
              toolCall: { id: tc.id, name: tc.name, arguments: parsedArgs },
            };
          }
          yield { type: 'done', truncated };
          return;
        }
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{
              finish_reason?: string | null;
              delta?: {
                content?: string;
                tool_calls?: Array<{
                  index: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
          };
          if (parsed.choices?.[0]?.finish_reason === 'length') truncated = true;
          const delta = parsed.choices?.[0]?.delta;
          if (delta?.content) yield { type: 'text', text: delta.content };
          if (delta?.tool_calls) {
            for (const tc of delta.tool_calls) {
              const existing = partialToolCalls.get(tc.index) || {
                id: tc.id || `tc_${Date.now()}_${tc.index}`,
                name: tc.function?.name || '',
                args: '',
              };
              if (tc.function?.name) existing.name = tc.function.name;
              if (tc.function?.arguments) existing.args += tc.function.arguments;
              partialToolCalls.set(tc.index, existing);
            }
          }
        } catch {
          // ignore keepalive
        }
      }
    }
  }

  async embed(text: string, model: string): Promise<number[]> {
    const res = await fetch(`${this.endpoint}/v1/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: text }),
    });
    if (!res.ok) throw new Error(`${this.backend} embeddings failed: ${res.status}`);
    const json = (await res.json()) as { data?: Array<{ embedding: number[] }> };
    return json.data?.[0]?.embedding || [];
  }
}

export class ModelRegistry {
  private providers = new Map<InferenceBackendType, ModelProvider>();

  constructor(private readonly config: AppConfig) {
    this.register(new OllamaProvider(process.env.NEXORA_OLLAMA_URL || 'http://127.0.0.1:11434', config.cloudProvidersEnabled && !config.offlineMode));
    this.register(new OpenAICompatibleLocalProvider('llamacpp', 'http://127.0.0.1:8080'));
    this.register(new OpenAICompatibleLocalProvider('lmstudio', 'http://127.0.0.1:1234'));
    this.register(new OpenAICompatibleLocalProvider('mlx', 'http://127.0.0.1:8081'));
    this.register(new OpenAICompatibleLocalProvider('vllm', 'http://127.0.0.1:8000'));
  }

  register(provider: ModelProvider): void {
    assertLocalEndpointAllowed(provider.endpoint, this.config);
    this.providers.set(provider.backend, provider);
  }

  getProvider(backend: InferenceBackendType): ModelProvider {
    const p = this.providers.get(backend);
    if (!p) throw new Error(`No provider registered for backend: ${backend}`);
    assertLocalEndpointAllowed(p.endpoint, this.config);
    return p;
  }

  async detectAvailableBackends(): Promise<
    Array<{ backend: InferenceBackendType; endpoint: string; available: boolean; models: InstalledModelInfo[] }>
  > {
    const results = [];
    for (const [backend, provider] of this.providers.entries()) {
      const available = await provider.isAvailable();
      const models = available ? await provider.listModels().catch(() => []) : [];
      results.push({ backend, endpoint: provider.endpoint, available, models });
    }
    return results;
  }
}
