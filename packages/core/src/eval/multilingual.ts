import { InferenceProfileName, TaskType } from '../types.js';
import { ModelRegistry } from '../models/provider.js';
import { buildInferenceSettings } from '../models/profiles.js';
import { buildSystemPrompt } from '../agent/prompts.js';

export interface MultilingualTask {
  id: string;
  name: string;
  category: 'grammar' | 'translation' | 'comprehension' | 'lyrics' | 'creative';
  taskType: TaskType;
  profile: InferenceProfileName;
  prompt: string;
  validate: (output: string, repetitionRatio: number) => { passed: boolean; notes: string };
}

export interface MultilingualBenchmarkResult {
  taskId: string;
  taskName: string;
  category: string;
  model: string;
  passed: boolean;
  sinhalaRatio: number;
  repetitionRatio: number;
  latencyMs: number;
  tokensPerSecond?: number;
  sampleOutput: string;
  notes: string;
}

const SINHALA_CHAR_RE = /[\u0D80-\u0DFF]/g;

export function computeSinhalaRatio(text: string): number {
  const nonSpace = text.replace(/\s+/g, '');
  if (!nonSpace.length) return 0;
  const matches = nonSpace.match(SINHALA_CHAR_RE);
  return Math.round(((matches?.length || 0) / nonSpace.length) * 1000) / 1000;
}

/**
 * Detects excessive word or bigram repetition (e.g. degenerate Sinhala loops).
 * Returns a ratio in [0, 1] where > 0.30 indicates severe repetition.
 */
export function computeRepetitionRatio(text: string): number {
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (tokens.length < 6) return 0;

  let consecutiveRepeats = 0;
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i] === tokens[i - 1]) consecutiveRepeats++;
  }

  const trigrams = new Map<string, number>();
  for (let i = 0; i <= tokens.length - 3; i++) {
    const tri = `${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`;
    trigrams.set(tri, (trigrams.get(tri) || 0) + 1);
  }
  let repeatedTrigramTokens = 0;
  for (const count of trigrams.values()) {
    if (count > 2) repeatedTrigramTokens += count - 2;
  }

  const ratio = (consecutiveRepeats * 2 + repeatedTrigramTokens) / tokens.length;
  return Math.min(1, Math.round(ratio * 1000) / 1000);
}

export const SINHALA_BENCHMARKS: MultilingualTask[] = [
  {
    id: 'si_grammar',
    name: 'Sinhala Grammar & Natural Explanation',
    category: 'grammar',
    taskType: 'multilingual',
    profile: 'general',
    prompt: 'සිංහලෙන් කෙටි වාක්‍ය 3කින් වැස්සේ සුන්දරත්වය විස්තර කරන්න.',
    validate: (out, rep) => {
      const siRatio = computeSinhalaRatio(out);
      const passed = siRatio >= 0.65 && rep < 0.25 && out.trim().length >= 30;
      return {
        passed,
        notes: `sinhalaRatio=${siRatio}, repetition=${rep}, len=${out.trim().length}`,
      };
    },
  },
  {
    id: 'en_to_si_translation',
    name: 'English to Sinhala Translation',
    category: 'translation',
    taskType: 'translation',
    profile: 'translation',
    prompt:
      'Translate the following sentence into natural, grammatically accurate Sinhala: "Technology helps people learn faster and work together across the world."',
    validate: (out, rep) => {
      const siRatio = computeSinhalaRatio(out);
      const passed = siRatio >= 0.55 && rep < 0.25 && out.trim().length >= 20;
      return {
        passed,
        notes: `sinhalaRatio=${siRatio}, repetition=${rep}`,
      };
    },
  },
  {
    id: 'si_comprehension',
    name: 'Sinhala Contextual Understanding',
    category: 'comprehension',
    taskType: 'multilingual',
    profile: 'general',
    prompt:
      'කසුන් උදෑසන 6ට අවදි වී පොත් බෑගය රැගෙන පාසලට ගියේය. ප්‍රශ්නය: කසුන් උදෑසන ගියේ කොහේද? සිංහලෙන් පිළිතුරු දෙන්න.',
    validate: (out, rep) => {
      const hasSchool = out.includes('පාසල') || out.includes('පාසැල');
      const passed = hasSchool && rep < 0.25;
      return {
        passed,
        notes: `mentionsSchool=${hasSchool}, repetition=${rep}`,
      };
    },
  },
  {
    id: 'si_song_lyrics',
    name: 'Original Sinhala Song Lyrics',
    category: 'lyrics',
    taskType: 'creative_writing',
    profile: 'creative',
    prompt:
      'සඳ එළිය සහ මුහුදු වෙරළ ගැන කෙටි, අර්ථවත් සිංහල ගීත පද රචනයක් (පද 4 බැගින් වූ කොටස් 2ක්) ලියන්න.',
    validate: (out, rep) => {
      const siRatio = computeSinhalaRatio(out);
      const lines = out.split('\n').filter((l) => l.trim().length > 0).length;
      const passed = siRatio >= 0.65 && rep < 0.22 && lines >= 4;
      return {
        passed,
        notes: `sinhalaRatio=${siRatio}, repetition=${rep}, lines=${lines}`,
      };
    },
  },
];

export async function runSinhalaBenchmarkSuite(
  models: ModelRegistry,
  modelName: string,
  backend: 'ollama' | 'llamacpp' | 'mlx' | 'lmstudio' | 'vllm' = 'ollama',
): Promise<MultilingualBenchmarkResult[]> {
  const provider = models.getProvider(backend);
  const results: MultilingualBenchmarkResult[] = [];

  for (const task of SINHALA_BENCHMARKS) {
    const settings = buildInferenceSettings(task.profile, modelName, backend, {
      maxTokens: 512,
    });
    const sys = buildSystemPrompt({
      appName: 'NEXORA AI ENGINEER',
      mode: 'chat',
      role: 'orchestrator',
      taskType: task.taskType,
      detectedLanguage: 'sinhala',
    });

    const start = Date.now();
    let text = '';
    let tps: number | undefined;

    for await (const chunk of provider.chatStream(
      [
        { role: 'system', content: sys },
        { role: 'user', content: task.prompt },
      ],
      [],
      settings,
    )) {
      if (chunk.type === 'text' && chunk.text) text += chunk.text;
      if (chunk.type === 'done' && chunk.usage?.tokensPerSecond) {
        tps = chunk.usage.tokensPerSecond;
      }
    }

    const latencyMs = Date.now() - start;
    const sinhalaRatio = computeSinhalaRatio(text);
    const repetitionRatio = computeRepetitionRatio(text);
    const validation = task.validate(text, repetitionRatio);

    results.push({
      taskId: task.id,
      taskName: task.name,
      category: task.category,
      model: modelName,
      passed: validation.passed,
      sinhalaRatio,
      repetitionRatio,
      latencyMs,
      tokensPerSecond: tps,
      sampleOutput: text.trim().slice(0, 220),
      notes: validation.notes,
    });
  }

  return results;
}
