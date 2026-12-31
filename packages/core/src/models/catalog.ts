import { HardwareProfile, ModelCatalogEntry, ModelCompatibility } from '../types.js';

export const MODEL_CATALOG: ModelCatalogEntry[] = [
  {
    id: 'qwen2.5-coder:7b',
    name: 'Qwen 2.5 Coder 7B',
    provider: 'Alibaba Qwen',
    backend: 'ollama',
    parameterSize: '7.6B',
    quantization: 'Q4_K_M',
    fileSizeGB: 4.7,
    minRamGB: 8,
    recommendedRamGB: 16,
    contextWindow: 32768,
    supportsTools: true,
    supportsReasoning: false,
    supportedTasks: ['coding'],
    sinhalaSupport: 'weak',
    license: 'Apache 2.0',
    commercialUse: true,
    description:
      'Balanced local coding model with strong multi-file code generation, SQL, and reliable structured tool calling for 16 GB systems.',
  },
  {
    id: 'qwen2.5-coder:3b',
    name: 'Qwen 2.5 Coder 3B',
    provider: 'Alibaba Qwen',
    backend: 'ollama',
    parameterSize: '3.1B',
    quantization: 'Q4_K_M',
    fileSizeGB: 1.9,
    minRamGB: 4,
    recommendedRamGB: 8,
    contextWindow: 32768,
    supportsTools: true,
    supportsReasoning: false,
    supportedTasks: ['coding'],
    sinhalaSupport: 'weak',
    license: 'Apache 2.0',
    commercialUse: true,
    description:
      'Fast, lightweight coding model ideal for 8 GB laptops or rapid inline completions.',
  },
  {
    id: 'qwen2.5-coder:14b',
    name: 'Qwen 2.5 Coder 14B',
    provider: 'Alibaba Qwen',
    backend: 'ollama',
    parameterSize: '14.8B',
    quantization: 'Q4_K_M',
    fileSizeGB: 9.0,
    minRamGB: 16,
    recommendedRamGB: 24,
    contextWindow: 32768,
    supportsTools: true,
    supportsReasoning: false,
    supportedTasks: ['coding'],
    sinhalaSupport: 'weak',
    license: 'Apache 2.0',
    commercialUse: true,
    description:
      'Higher-capacity coding and architectural reasoning model. Tight on 16 GB RAM; optimal on 24–32 GB+ systems.',
  },
  {
    id: 'qwen2.5-coder:32b',
    name: 'Qwen 2.5 Coder 32B',
    provider: 'Alibaba Qwen',
    backend: 'ollama',
    parameterSize: '32.8B',
    quantization: 'Q4_K_M',
    fileSizeGB: 19.8,
    minRamGB: 32,
    recommendedRamGB: 48,
    contextWindow: 32768,
    supportsTools: true,
    supportsReasoning: false,
    supportedTasks: ['coding'],
    sinhalaSupport: 'weak',
    license: 'Apache 2.0',
    commercialUse: true,
    description:
      'Workstation-class open-weight coding model for complex enterprise refactoring and multi-file synthesis.',
  },
  {
    id: 'qwen3:8b',
    name: 'Qwen 3 8B',
    provider: 'Alibaba Qwen',
    backend: 'ollama',
    parameterSize: '8.2B',
    quantization: 'Q4_K_M',
    fileSizeGB: 5.2,
    minRamGB: 10,
    recommendedRamGB: 16,
    contextWindow: 40960,
    supportsTools: true,
    supportsReasoning: true,
    license: 'Apache 2.0',
    commercialUse: true,
    description:
      'Hybrid thinking/non-thinking model with strong tool calling and algorithmic reasoning for 16 GB machines.',
  },
  {
    id: 'deepseek-r1:8b',
    name: 'DeepSeek-R1 Distill 8B',
    provider: 'DeepSeek',
    backend: 'ollama',
    parameterSize: '8.0B',
    quantization: 'Q4_K_M',
    fileSizeGB: 4.9,
    minRamGB: 10,
    recommendedRamGB: 16,
    contextWindow: 32768,
    supportsTools: false,
    supportsReasoning: true,
    license: 'MIT',
    commercialUse: true,
    description:
      'Reasoning-focused model useful for planning, debugging, and algorithm analysis (no native tool calling).',
  },
  {
    id: 'devstral:24b',
    name: 'Devstral Small 24B',
    provider: 'Mistral AI',
    backend: 'ollama',
    parameterSize: '24B',
    quantization: 'Q4_K_M',
    fileSizeGB: 14.3,
    minRamGB: 24,
    recommendedRamGB: 32,
    contextWindow: 131072,
    supportsTools: true,
    supportsReasoning: false,
    supportedTasks: ['coding'],
    sinhalaSupport: 'weak',
    license: 'Apache 2.0',
    commercialUse: true,
    description:
      'Agentic software engineering model built for repository-level coding and tool execution. Requires 24–32 GB+ RAM.',
  },
  {
    id: 'glm4:9b',
    name: 'GLM-4 9B',
    provider: 'Zhipu AI',
    backend: 'ollama',
    parameterSize: '9.4B',
    quantization: 'Q4_K_M',
    fileSizeGB: 5.5,
    minRamGB: 12,
    recommendedRamGB: 16,
    contextWindow: 32768,
    supportsTools: true,
    supportsReasoning: false,
    license: 'GLM-4 License',
    commercialUse: true,
    description: 'Strong multilingual & structured function-calling model for 16 GB+ systems.',
  },
  {
    id: 'gemma3:4b',
    name: 'Gemma 3 4B',
    provider: 'Google',
    backend: 'ollama',
    parameterSize: '4.3B',
    quantization: 'Q4_K_M',
    fileSizeGB: 3.3,
    minRamGB: 6,
    recommendedRamGB: 8,
    contextWindow: 131072,
    supportsTools: false,
    supportsReasoning: false,
    supportedTasks: ['general_chat', 'multilingual', 'translation', 'creative_writing'],
    sinhalaSupport: 'strong',
    license: 'Gemma License',
    commercialUse: true,
    description:
      'Multilingual model trained on 140+ languages with strong Sinhala Unicode fluency, low repetition, and fast local inference.',
  },
  {
    id: 'gemma2:9b',
    name: 'Gemma 2 9B',
    provider: 'Google',
    backend: 'ollama',
    parameterSize: '9.2B',
    quantization: 'Q4_K_M',
    fileSizeGB: 5.4,
    minRamGB: 10,
    recommendedRamGB: 16,
    contextWindow: 8192,
    supportsTools: false,
    supportsReasoning: false,
    supportedTasks: ['general_chat', 'multilingual', 'translation', 'creative_writing'],
    sinhalaSupport: 'strong',
    license: 'Gemma License',
    commercialUse: true,
    description:
      'High-fluency 9B multilingual & creative writing model well suited for Sinhala grammar and translation on 16 GB RAM.',
  },
  {
    id: 'aya-expanse:8b',
    name: 'Aya Expanse 8B',
    provider: 'Cohere For AI',
    backend: 'ollama',
    parameterSize: '8.0B',
    quantization: 'Q4_K_M',
    fileSizeGB: 5.1,
    minRamGB: 10,
    recommendedRamGB: 16,
    contextWindow: 8192,
    supportsTools: true,
    supportsReasoning: false,
    supportedTasks: ['general_chat', 'multilingual', 'translation'],
    sinhalaSupport: 'moderate',
    license: 'CC-BY-NC-4.0',
    commercialUse: false,
    description:
      'Multilingual 8B model focused on 23+ languages (non-commercial research license).',
  },
  {
    id: 'nomic-embed-text',
    name: 'Nomic Embed Text',
    provider: 'Nomic AI',
    backend: 'ollama',
    parameterSize: '137M',
    quantization: 'F16',
    fileSizeGB: 0.27,
    minRamGB: 2,
    recommendedRamGB: 4,
    contextWindow: 8192,
    supportsTools: false,
    supportsReasoning: false,
    isEmbedding: true,
    license: 'Apache 2.0',
    commercialUse: true,
    description: 'Fast local text/code embedding model for semantic repository search and RAG.',
  },
];

export function evaluateModelCompatibility(
  model: ModelCatalogEntry,
  hw: HardwareProfile,
): ModelCompatibility {
  const estimatedMemoryGB = Math.round((model.fileSizeGB * 1.25 + 1.0) * 10) / 10;
  const availableBudgetGB = hw.gpu.unifiedMemory
    ? hw.totalRamGB
    : Math.max(hw.totalRamGB, hw.gpu.vramGB || 0);

  if (hw.diskFreeGB > 0 && hw.diskFreeGB < model.fileSizeGB + 2) {
    return {
      compatible: false,
      level: 'incompatible',
      estimatedMemoryGB,
      warning: `Insufficient disk space: needs ~${model.fileSizeGB} GB + 2 GB buffer, only ${hw.diskFreeGB} GB free.`,
    };
  }

  if (availableBudgetGB < model.minRamGB) {
    return {
      compatible: false,
      level: 'incompatible',
      estimatedMemoryGB,
      warning: `Insufficient memory: requires at least ${model.minRamGB} GB RAM/VRAM; detected ${availableBudgetGB} GB.`,
    };
  }

  if (availableBudgetGB < model.recommendedRamGB) {
    return {
      compatible: true,
      level: 'tight',
      estimatedMemoryGB,
      warning: `Memory will be tight (${availableBudgetGB} GB available vs ${model.recommendedRamGB} GB recommended). Close heavy apps or use a smaller quantisation.`,
    };
  }

  return {
    compatible: true,
    level: 'optimal',
    estimatedMemoryGB,
  };
}

export function recommendBestModel(hw: HardwareProfile): ModelCatalogEntry {
  const codingModels = MODEL_CATALOG.filter((m) => !m.isEmbedding && m.supportsTools && m.supportedTasks?.includes('coding'));
  // A suitable model that is already there beats a larger download.
  const installed = codingModels
    .filter((m) => hw.installedOllamaModels.includes(m.id) && evaluateModelCompatibility(m, hw).compatible)
    .sort((a, b) => b.fileSizeGB - a.fileSizeGB);
  if (installed.length > 0) return installed[0];
  const optimal = codingModels
    .filter((m) => evaluateModelCompatibility(m, hw).level === 'optimal')
    .sort((a, b) => b.fileSizeGB - a.fileSizeGB);
  if (optimal.length > 0) return optimal[0];

  const tight = codingModels
    .filter((m) => evaluateModelCompatibility(m, hw).compatible)
    .sort((a, b) => a.fileSizeGB - b.fileSizeGB);
  return tight[0] || codingModels[0];
}
