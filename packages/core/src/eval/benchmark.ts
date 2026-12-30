import { InferenceSettings, ToolDefinition } from '../types.js';
import { ModelRegistry } from '../models/provider.js';

export interface BenchmarkTask {
  id: string;
  name: string;
  category: 'coding' | 'sql' | 'tool_calling' | 'reasoning';
  prompt: string;
  tools?: ToolDefinition[];
  validate: (response: string, toolCallsCount: number) => { passed: boolean; notes: string };
}

export interface BenchmarkResult {
  taskId: string;
  taskName: string;
  model: string;
  passed: boolean;
  latencyMs: number;
  tokensPerSecond?: number;
  toolCallsCount: number;
  notes: string;
}

export const DEFAULT_BENCHMARKS: BenchmarkTask[] = [
  {
    id: 'sql_xact_abort',
    name: 'SQL Server Stored Procedure Transaction Safety',
    category: 'sql',
    prompt:
      'Write a T-SQL stored procedure dbo.TransferFunds(@FromId INT, @ToId INT, @Amount DECIMAL(18,2)) using SET XACT_ABORT ON, BEGIN TRY / BEGIN CATCH, @@TRANCOUNT ownership check, and THROW.',
    validate: (res) => {
      const hasXact = /XACT_ABORT\s+ON/i.test(res);
      const hasTry = /BEGIN\s+TRY/i.test(res) && /BEGIN\s+CATCH/i.test(res);
      const hasTrancount = /@@TRANCOUNT/i.test(res);
      const passed = hasXact && hasTry && hasTrancount;
      return {
        passed,
        notes: `XACT_ABORT=${hasXact}, TRY/CATCH=${hasTry}, @@TRANCOUNT=${hasTrancount}`,
      };
    },
  },
  {
    id: 'tool_call_reliability',
    name: 'Structured Tool Call Invocation',
    category: 'tool_calling',
    prompt: 'List the files in the current directory using the list_dir tool.',
    tools: [
      {
        name: 'list_dir',
        description: 'List files and directories at a given path.',
        category: 'filesystem',
        mutating: false,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Directory path' },
          },
        },
      },
    ],
    validate: (_res, toolCallsCount) => ({
      passed: toolCallsCount > 0,
      notes: toolCallsCount > 0 ? `Emitted ${toolCallsCount} tool call(s)` : 'Failed to emit tool call',
    }),
  },
  {
    id: 'ts_algorithm',
    name: 'TypeScript Algorithm & Edge-Case Handling',
    category: 'coding',
    prompt:
      'Write a TypeScript function `parseSemanticVersion(v: string): { major: number; minor: number; patch: number } | null` that strictly validates semver strings.',
    validate: (res) => {
      const hasFn = /function\s+parseSemanticVersion|parseSemanticVersion\s*=/.test(res);
      const hasNull = /null/.test(res);
      return {
        passed: hasFn && hasNull,
        notes: `hasFunction=${hasFn}, handlesInvalidNull=${hasNull}`,
      };
    },
  },
];

export async function runBenchmarkSuite(
  models: ModelRegistry,
  settings: InferenceSettings,
  tasks: BenchmarkTask[] = DEFAULT_BENCHMARKS,
): Promise<BenchmarkResult[]> {
  const provider = models.getProvider(settings.backend);
  const results: BenchmarkResult[] = [];

  for (const task of tasks) {
    const start = Date.now();
    let text = '';
    let toolCallsCount = 0;
    let tps: number | undefined;

    for await (const chunk of provider.chatStream(
      [{ role: 'user', content: task.prompt }],
      task.tools || [],
      settings,
    )) {
      if (chunk.type === 'text' && chunk.text) text += chunk.text;
      if (chunk.type === 'tool_call') toolCallsCount++;
      if (chunk.type === 'done' && chunk.usage?.tokensPerSecond) {
        tps = chunk.usage.tokensPerSecond;
      }
    }

    const latencyMs = Date.now() - start;
    const validation = task.validate(text, toolCallsCount);
    results.push({
      taskId: task.id,
      taskName: task.name,
      model: settings.model,
      passed: validation.passed,
      latencyMs,
      tokensPerSecond: tps,
      toolCallsCount,
      notes: validation.notes,
    });
  }

  return results;
}
