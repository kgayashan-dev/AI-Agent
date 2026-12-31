import os from 'node:os';
import { InferenceBackendType, InferenceProfileName, InferenceSettings, TaskType } from '../types.js';

export interface InferenceProfileConfig {
  name: InferenceProfileName;
  description: string;
  temperature: number;
  topP: number;
  topK: number;
  repeatPenalty: number;
  contextWindow: number;
  maxTokens: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
}

// One context size for all profiles: changing it makes the runtime reload the model, and larger
// windows push a 7-9B model into swap on a 16 GB machine.
export const INFERENCE_PROFILES: Record<InferenceProfileName, InferenceProfileConfig> = {
  coding: {
    name: 'coding',
    description: 'Deterministic, precise settings for multi-file code generation, SQL, and tool calling.',
    temperature: 0.2,
    topP: 0.9,
    topK: 40,
    repeatPenalty: 1.05,
    contextWindow: 16384,
    maxTokens: 6000,
  },
  reasoning: {
    name: 'reasoning',
    description: 'Structured step-by-step mathematical, algorithmic, and architectural reasoning.',
    temperature: 0.3,
    topP: 0.95,
    topK: 40,
    repeatPenalty: 1.08,
    contextWindow: 16384,
    maxTokens: 8192,
    reasoningEffort: 'high',
  },
  general: {
    name: 'general',
    description: 'Balanced conversational settings with repetition suppression for natural dialogue.',
    temperature: 0.7,
    topP: 0.92,
    topK: 50,
    repeatPenalty: 1.15,
    contextWindow: 16384,
    maxTokens: 2048,
  },
  creative: {
    name: 'creative',
    description: 'Expressive settings for lyrics, poetry, and creative writing with strong anti-repetition.',
    temperature: 0.85,
    topP: 0.95,
    topK: 60,
    repeatPenalty: 1.22,
    contextWindow: 16384,
    maxTokens: 2048,
  },
  translation: {
    name: 'translation',
    description: 'Accurate, fluent cross-language translation without hallucinated additions.',
    temperature: 0.3,
    topP: 0.9,
    topK: 40,
    repeatPenalty: 1.12,
    contextWindow: 16384,
    maxTokens: 2048,
  },
};

export function profileForTask(task: TaskType): InferenceProfileName {
  switch (task) {
    case 'coding':
      return 'coding';
    case 'math_reasoning':
      return 'reasoning';
    case 'creative_writing':
      return 'creative';
    case 'translation':
      return 'translation';
    case 'multilingual':
    case 'general_chat':
    default:
      return 'general';
  }
}

export function buildInferenceSettings(
  profileName: InferenceProfileName,
  model: string,
  backend: InferenceBackendType = 'ollama',
  overrides?: Partial<InferenceSettings>,
): InferenceSettings {
  const p = INFERENCE_PROFILES[profileName] || INFERENCE_PROFILES.general;
  return {
    model,
    backend,
    profile: p.name,
    contextWindow: p.contextWindow,
    temperature: p.temperature,
    topP: p.topP,
    topK: p.topK,
    repeatPenalty: p.repeatPenalty,
    maxTokens: p.maxTokens,
    threads: os.cpus().length,
    gpuLayers: -1,
    reasoningEffort: p.reasoningEffort,
    stream: true,
    promptCaching: true,
    ...overrides,
  };
}
