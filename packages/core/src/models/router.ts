import { AppConfig, ConversationIntent, InferenceProfileName, OperatingMode, TaskType } from '../types.js';
import { MODEL_CATALOG } from './catalog.js';
import { profileForTask } from './profiles.js';
import { isRemoteModelName } from './provider.js';
import { classifyIntent, isEngineeringIntent, taskTypeForIntent } from '../agent/intent.js';

export function isToolCapableModel(modelName: string): boolean {
  const entry = MODEL_CATALOG.find((m) => m.id === modelName);
  if (entry) return entry.supportsTools;
  // Assume unknown/custom coder/qwen/llama/mistral models may support tools, while gemma/deepseek-r1 do not
  return !/^(gemma|deepseek-r1)/i.test(modelName);
}

export interface RoutingDecision {
  intent: ConversationIntent;
  taskType: TaskType;
  detectedLanguage: 'sinhala' | 'english' | 'multilingual';
  profile: InferenceProfileName;
  selectedModel: string;
  overriddenByUser: boolean;
  isEngineeringTask: boolean;
  reason: string;
}

const SINHALA_REGEX = /[\u0D80-\u0DFF]/;

export function detectLanguage(prompt: string): 'sinhala' | 'english' | 'multilingual' {
  if (SINHALA_REGEX.test(prompt) || /\bsinhala\b|\bsinhalese\b/i.test(prompt)) {
    return 'sinhala';
  }
  if (/[^\x00-\x7F]/.test(prompt)) {
    return 'multilingual';
  }
  return 'english';
}

export function classifyTask(prompt: string, mode: OperatingMode, intent?: ConversationIntent): TaskType {
  const task = taskTypeForIntent(prompt, intent ?? classifyIntent(prompt), detectLanguage(prompt));
  return mode === 'chat' && task === 'coding' ? 'general_chat' : task;
}

const DEFAULT_TASK_PREFERENCES: Record<TaskType, string[]> = {
  coding: ['qwen2.5-coder:7b', 'qwen2.5-coder:14b', 'qwen3:8b'],
  math_reasoning: ['qwen3:8b', 'deepseek-r1:8b', 'gemma3:4b', 'qwen2.5-coder:7b'],
  multilingual: ['gemma3:4b', 'gemma2:9b', 'aya-expanse:8b', 'qwen3:8b'],
  translation: ['gemma3:4b', 'gemma2:9b', 'aya-expanse:8b', 'qwen3:8b'],
  creative_writing: ['gemma3:4b', 'gemma2:9b', 'qwen3:8b'],
  general_chat: ['gemma3:4b', 'qwen3:8b', 'gemma2:9b', 'qwen2.5-coder:7b'],
};

export function routeModelAndProfile(options: {
  prompt: string;
  mode: OperatingMode;
  config: AppConfig;
  installedModels: string[];
  manualModel?: string;
  hasActiveProject?: boolean;
  hasProjectSpec?: boolean;
  /** Already resolved intent; without it the rules decide. */
  intent?: ConversationIntent;
}): RoutingDecision {
  const { prompt, mode, config, manualModel, hasActiveProject, hasProjectSpec } = options;
  // Never auto-route to a model that runs on a remote server.
  const installedModels = config.cloudProvidersEnabled && !config.offlineMode
    ? options.installedModels
    : options.installedModels.filter((m) => !isRemoteModelName(m));
  const detectedLanguage = detectLanguage(prompt);
  const intent = options.intent ?? classifyIntent(prompt, { hasActiveProject, hasProjectSpec });
  const taskType = classifyTask(prompt, mode, intent);
  const profile = profileForTask(taskType);
  const isEngineeringTask = isEngineeringIntent(intent);

  const isManualOverride = Boolean(manualModel && manualModel !== 'auto');
  if (isManualOverride && manualModel) {
    return {
      intent,
      taskType,
      detectedLanguage,
      profile,
      selectedModel: manualModel,
      overriddenByUser: true,
      isEngineeringTask,
      reason: `Manual model override (${manualModel}) with ${profile} profile [${intent}]`,
    };
  }

  // 1. Check user-configured task model preference
  const configured = config.taskModels?.[taskType];
  if (configured && (installedModels.length === 0 || installedModels.includes(configured))) {
    return {
      intent,
      taskType,
      detectedLanguage,
      profile,
      selectedModel: configured,
      overriddenByUser: false,
      isEngineeringTask,
      reason: `Configured ${taskType} model (${configured}) [${intent}]`,
    };
  }

  // 2. Pick best installed model for the task
  const candidates = DEFAULT_TASK_PREFERENCES[taskType] || [];
  const matched = candidates.find((c) => installedModels.includes(c));
  const chatModel = installedModels.find((m) => !/embed|minilm|bge-/i.test(m));
  const selectedModel = matched || chatModel || config.defaultModel;

  return {
    intent,
    taskType,
    detectedLanguage,
    profile,
    selectedModel,
    overriddenByUser: false,
    isEngineeringTask,
    reason: `Auto-routed [${intent}/${taskType}/${detectedLanguage}] -> ${selectedModel} (${profile})`,
  };
}
