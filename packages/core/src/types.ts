export type OperatingMode = 'chat' | 'ask' | 'plan' | 'agent' | 'autonomous' | 'review';

export type TaskType =
  | 'coding'
  | 'general_chat'
  | 'math_reasoning'
  | 'multilingual'
  | 'translation'
  | 'creative_writing';

export type InferenceProfileName =
  | 'coding'
  | 'reasoning'
  | 'general'
  | 'creative'
  | 'translation';

export type AgentRole =
  | 'orchestrator'
  | 'architect'
  | 'backend'
  | 'frontend'
  | 'database'
  | 'qa'
  | 'security'
  | 'devops'
  | 'reviewer';

export type PermissionProfile =
  | 'read-only'
  | 'workspace-rw'
  | 'workspace-rw-network'
  | 'restricted';

export type ApprovalScope =
  | 'allow_once'
  | 'allow_session'
  | 'allow_remember'
  | 'deny'
  | 'cancel_task';

export type InferenceBackendType =
  | 'ollama'
  | 'llamacpp'
  | 'mlx'
  | 'lmstudio'
  | 'vllm';

export interface AppConfig {
  appName: string;
  version: string;
  offlineMode: boolean;
  cloudProvidersEnabled: boolean;
  defaultBackend: InferenceBackendType;
  defaultModel: string;
  autoModelRouting: boolean;
  autoExportZip: boolean;
  taskModels: Partial<Record<TaskType, string>>;
  embeddingModel: string;
  permissionProfile: PermissionProfile;
  maxAgentSteps: number;
  maxRetries: number;
  dataDir: string;
}

export interface GpuInfo {
  vendor: 'apple' | 'nvidia' | 'amd' | 'intel' | 'unknown';
  name: string;
  vramGB: number | null;
  unifiedMemory: boolean;
  cores?: number;
  acceleration: ('metal' | 'cuda' | 'rocm' | 'vulkan' | 'cpu')[];
}

export interface RuntimeAvailability {
  python: string | null;
  node: string | null;
  dotnet: string | null;
  git: string | null;
  docker: string | null;
  ollama: string | null;
  llamaCpp: string | null;
  mlx: string | null;
  playwright: boolean;
  vscode: boolean;
}

export interface HardwareProfile {
  os: NodeJS.Platform;
  osVersion: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  totalRamGB: number;
  freeRamGB: number;
  diskFreeGB: number;
  gpu: GpuInfo;
  runtimes: RuntimeAvailability;
  online: boolean;
  ollamaRunning: boolean;
  installedOllamaModels: string[];
  recommendedTier: 'compact' | 'standard' | 'workstation' | 'server';
}

export interface ModelCatalogEntry {
  id: string;
  name: string;
  provider: string;
  backend: InferenceBackendType;
  parameterSize: string;
  quantization: string;
  fileSizeGB: number;
  minRamGB: number;
  recommendedRamGB: number;
  contextWindow: number;
  supportsTools: boolean;
  supportsReasoning: boolean;
  isEmbedding?: boolean;
  supportedTasks?: TaskType[];
  sinhalaSupport?: 'strong' | 'moderate' | 'weak';
  license: string;
  commercialUse: boolean;
  description: string;
  downloadUrl?: string;
  sha256?: string;
}

export interface ModelCompatibility {
  compatible: boolean;
  level: 'optimal' | 'tight' | 'incompatible';
  warning?: string;
  estimatedMemoryGB: number;
}

export interface InferenceSettings {
  model: string;
  backend: InferenceBackendType;
  endpoint?: string;
  profile?: InferenceProfileName;
  contextWindow: number;
  temperature: number;
  topP?: number;
  topK?: number;
  repeatPenalty?: number;
  maxTokens: number;
  threads: number;
  gpuLayers: number;
  quantization?: string;
  reasoningEffort?: 'low' | 'medium' | 'high';
  stream: boolean;
  promptCaching: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  name?: string;
  timestamp?: string;
}

export interface StreamChunk {
  type: 'text' | 'thinking' | 'tool_call' | 'done' | 'error';
  text?: string;
  toolCall?: ToolCall;
  error?: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    tokensPerSecond?: number;
    durationMs?: number;
  };
}

export interface ToolParameterSchema {
  type: 'object';
  properties: Record<
    string,
    {
      type: string;
      description: string;
      enum?: string[];
      items?: { type: string };
    }
  >;
  required?: string[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  category: 'filesystem' | 'terminal' | 'git' | 'database' | 'search' | 'browser' | 'mcp';
  parameters: ToolParameterSchema;
  requiresApprovalByDefault?: boolean;
  mutating: boolean;
  networkAccess?: boolean;
  timeoutMs?: number;
}

export interface ToolExecutionContext {
  workspaceRoot: string;
  sessionId: string;
  mode: OperatingMode;
  profile: PermissionProfile;
  offlineMode: boolean;
  requestApproval: (req: Omit<ApprovalRequest, 'id' | 'timestamp'>) => Promise<ApprovalDecision>;
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void;
}

export interface ToolResult {
  ok: boolean;
  output: string;
  data?: unknown;
  error?: string;
  durationMs: number;
  filesModified?: string[];
}

export interface ApprovalRequest {
  id: string;
  timestamp: string;
  operation: string;
  toolName: string;
  commandOrAction: string;
  affectedPaths: string[];
  workingDirectory: string;
  reason: string;
  expectedChanges: string;
  networkAccess: boolean;
  securityImplications: string;
  reversible: boolean;
  category: string;
}

export interface ApprovalDecision {
  scope: ApprovalScope;
  rememberPattern?: string;
  decidedBy: 'policy' | 'user';
  reason?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  sessionId: string;
  toolName: string;
  action: string;
  affectedPaths: string[];
  decision: ApprovalScope | 'auto_allowed' | 'blocked_by_sandbox';
  decidedBy: 'policy' | 'user' | 'sandbox';
  reason: string;
}

export interface PlanStep {
  id: string;
  title: string;
  description: string;
  role?: AgentRole;
  status: 'pending' | 'in_progress' | 'done' | 'failed' | 'skipped';
  files?: string[];
}

export interface TaskPlan {
  id: string;
  objective: string;
  architecture: string;
  dependencies: string[];
  databaseConsiderations: string;
  risks: string[];
  testingStrategy: string;
  steps: PlanStep[];
  approved: boolean;
  createdAt: string;
}

export interface FileDiff {
  path: string;
  action: 'create' | 'modify' | 'delete' | 'rename';
  beforeContent?: string;
  afterContent?: string;
  unifiedDiff: string;
}

export interface Checkpoint {
  id: string;
  sessionId: string;
  timestamp: string;
  label: string;
  files: Array<{
    path: string;
    existed: boolean;
    content: string | null;
  }>;
}

export interface AgentEvent {
  type:
    | 'status'
    | 'plan'
    | 'token'
    | 'thinking'
    | 'tool_start'
    | 'tool_result'
    | 'approval_required'
    | 'approval_resolved'
    | 'diff'
    | 'checkpoint'
    | 'artifact'
    | 'error'
    | 'complete';
  payload: unknown;
  timestamp: string;
}

export type ArtifactCategory =
  | 'project'
  | 'zip'
  | 'code'
  | 'web'
  | 'image'
  | 'document'
  | 'spreadsheet'
  | 'data'
  | 'sql'
  | 'other';

export type ArtifactVerificationStatus = 'verified' | 'corrupted' | 'failed' | 'missing';

export interface ArtifactMetadata {
  id: string;
  filename: string;
  fileType: string;
  category: ArtifactCategory;
  fileSize: number;
  filePath: string;
  sourceDir?: string;
  conversationId: string;
  workspaceRoot: string;
  createdAt: string;
  version: number;
  verificationStatus: ArtifactVerificationStatus;
  sha256?: string;
  fileCount?: number;
  entriesPreview?: string[];
  description?: string;
  missing?: boolean;
}
