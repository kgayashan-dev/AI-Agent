import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { ExecutionBroker } from '../tools/registry.js';

export interface McpServerConfig {
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  enabled: boolean;
}

interface JsonRpcResponse {
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
}

export class McpClientConnection {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private buffer = '';

  constructor(public readonly config: McpServerConfig) {}

  async connect(): Promise<void> {
    this.proc = spawn(this.config.command, this.config.args, {
      env: { ...process.env, ...this.config.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.proc.stdout.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString();
      const lines = this.buffer.split('\n');
      this.buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line) as JsonRpcResponse;
          if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message));
            else p.resolve(msg.result);
          }
        } catch {
          // ignore non-JSON lines
        }
      }
    });

    await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'nexora-ai-engineer', version: '0.1.0' },
    });
  }

  private request(method: string, params?: unknown): Promise<unknown> {
    if (!this.proc) return Promise.reject(new Error('MCP server not connected'));
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc!.stdin.write(payload);
    });
  }

  async listTools(): Promise<Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>> {
    const res = (await this.request('tools/list')) as {
      tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
    };
    return res.tools || [];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const res = (await this.request('tools/call', { name, arguments: args })) as {
      content?: Array<{ type: string; text?: string }>;
    };
    return (res.content || []).map((c) => c.text || '').join('\n');
  }

  disconnect(): void {
    this.proc?.kill();
    this.proc = null;
  }
}

export class McpManager {
  private connections = new Map<string, McpClientConnection>();

  async connectServer(config: McpServerConfig, broker: ExecutionBroker): Promise<number> {
    const conn = new McpClientConnection(config);
    await conn.connect();
    this.connections.set(config.name, conn);
    const tools = await conn.listTools();

    for (const tool of tools) {
      broker.register({
        definition: {
          name: `mcp_${config.name}_${tool.name}`,
          description: `[MCP:${config.name}] ${tool.description || tool.name}`,
          category: 'mcp',
          mutating: true,
          requiresApprovalByDefault: true,
          parameters: (tool.inputSchema as never) || { type: 'object', properties: {} },
        },
        describeAction: (args) => ({
          operation: `MCP Tool (${config.name}:${tool.name})`,
          commandOrAction: `${tool.name} ${JSON.stringify(args)}`,
          reason: `Execute external MCP tool ${tool.name} on server ${config.name}`,
          expectedChanges: 'External MCP server action',
          securityImplications: 'Runs via configured MCP server',
          reversible: false,
        }),
        handler: async (args) => {
          const out = await conn.callTool(tool.name, args);
          return {
            result: { ok: true, output: out, durationMs: 0 },
            untrustedSource: `mcp:${config.name}:${tool.name}`,
          };
        },
      });
    }

    return tools.length;
  }

  listConnected(): string[] {
    return Array.from(this.connections.keys());
  }

  disconnectAll(): void {
    for (const conn of this.connections.values()) {
      conn.disconnect();
    }
    this.connections.clear();
  }
}
