import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { AppConfig } from './types.js';

export function getDefaultConfig(): AppConfig {
  return {
    appName: 'NEXORA AI ENGINEER',
    version: '0.1.0',
    offlineMode: true,
    cloudProvidersEnabled: false,
    defaultBackend: 'ollama',
    defaultModel: 'qwen2.5-coder:7b',
    autoModelRouting: true,
    autoExportZip: false,
    outputRootDir: process.env.NEXORA_WORKSPACE_DIR || path.join(os.homedir(), 'NEXORA-Workspace'),
    taskModels: {
      coding: 'qwen2.5-coder:7b',
      math_reasoning: 'qwen3:8b',
      multilingual: 'gemma3:4b',
      translation: 'gemma3:4b',
      creative_writing: 'gemma3:4b',
      general_chat: 'gemma3:4b',
    },
    embeddingModel: 'nomic-embed-text',
    permissionProfile: 'workspace-rw',
    maxAgentSteps: 20,
    maxRetries: 3,
    orchestrationStrategy: 'auto',
    maxConcurrentInferences: 1,
    maxTotalAgents: 6,
    maxDelegationDepth: 2,
    dataDir: process.env.NEXORA_DATA_DIR || path.join(os.homedir(), '.nexora'),
  };
}

export async function loadConfig(configPath?: string): Promise<AppConfig> {
  const defaults = getDefaultConfig();
  const target = configPath || path.join(defaults.dataDir, 'config.json');
  try {
    const raw = await fs.readFile(target, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    // Explicit environment overrides exist for isolated test runs and must win over the saved file.
    if (process.env.NEXORA_DATA_DIR) parsed.dataDir = defaults.dataDir;
    if (process.env.NEXORA_WORKSPACE_DIR) parsed.outputRootDir = defaults.outputRootDir;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export async function saveConfig(config: AppConfig, configPath?: string): Promise<void> {
  const target = configPath || path.join(config.dataDir, 'config.json');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, JSON.stringify(config, null, 2), 'utf-8');
}
