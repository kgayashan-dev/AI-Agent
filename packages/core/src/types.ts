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
  | 'reviewer'
  | 'documentation';

export type OrchestrationStrategy = 'single' | 'multi' | 'auto';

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
  outputRootDir: string;
  taskModels: Partial<Record<TaskType, string>>;
  embeddingModel: string;
  permissionProfile: PermissionProfile;
  maxAgentSteps: number;
  maxRetries: number;
  orchestrationStrategy: OrchestrationStrategy;
  maxConcurrentInferences: number;
  maxTotalAgents: number;
  maxDelegationDepth: number;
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
  /** false turns hidden reasoning off on models that support it; undefined keeps the model default. */
  think?: boolean;
  /** Limits the answer to one JSON value, where the local runtime supports it. */
  format?: 'json';
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatMessage {
  id?: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  name?: string;
  timestamp?: string;
  /** Pictures the user added to this message. */
  pictures?: Array<{ id: string; description: string; role?: 'design' }>;
  /** Pictures for a model that can see, as base64. Never stored with the conversation. */
  images?: string[];
  /** Development task this reply reports on, with its outcome as decided by the application. */
  taskExecutionId?: string;
  taskStatus?: TaskStatus;
}

export interface StreamChunk {
  type: 'text' | 'thinking' | 'tool_call' | 'done' | 'error';
  text?: string;
  toolCall?: ToolCall;
  error?: string;
  /** Set on 'done' when the model ran out of output tokens, so the text is cut short. */
  truncated?: boolean;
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
  /** Set by the broker when the user explicitly approved this exact call. Never set by callers. */
  userApproved?: boolean;
  signal?: AbortSignal;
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
    | 'assistant_clean'
    | 'thinking'
    | 'tool_start'
    | 'tool_result'
    | 'approval_required'
    | 'approval_resolved'
    | 'diff'
    | 'checkpoint'
    | 'artifact'
    | 'agent_update'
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

export type ArtifactVerificationStatus = 'verified' | 'corrupted' | 'failed' | 'missing' | 'invalidated';

export type ArtifactLifecycleState =
  | 'current'
  | 'previous'
  | 'pending'
  | 'verified'
  | 'failed'
  | 'invalidated';

export type ConversationIntent =
  | 'greeting'
  | 'general_question'
  | 'technical_explanation'
  | 'creative_writing'
  | 'translation'
  | 'requirement_clarification'
  | 'new_project_creation'
  | 'existing_project_modification'
  | 'task_continuation'
  | 'debugging'
  | 'code_review'
  | 'artifact_export';

/** Lifecycle of one development task. Only trusted application code moves a task between states. */
export type TaskStatus =
  | 'understanding_requirements'
  | 'awaiting_clarification'
  | 'planned'
  | 'implementing'
  | 'testing'
  | 'correcting'
  | 'packaging'
  | 'completed'
  | 'incomplete'
  | 'failed'
  | 'cancelled';

export type ProjectKind = 'website' | 'software';

/** Behaviours the application knows how to verify on its own, in a real browser. */
export type SiteFeature =
  | 'contact_form'
  | 'category_filter'
  | 'shopping_cart'
  | 'checkout'
  | 'product_catalogue'
  | 'todo_list'
  | 'interactive_elements';

export interface SpecificationChange {
  at: string;
  /** Verbatim user message that caused the change. */
  message: string;
  summary: string[];
}

/**
 * Requirements accumulated over a whole conversation. Built only from what the user wrote, so a
 * model can neither drop nor invent a requirement.
 */
/** A picture the user added. It is copied into the project only when a page shows it. */
export interface ProjectPicture {
  /** Where it goes in the project, e.g. "assets/images/terrace.webp". */
  file: string;
  /** The copy in the local picture library. */
  source: string;
  /** What it shows, in the user's words. Empty when unknown. */
  description: string;
}

export type DesignLayout =
  | 'hero_picture' | 'hero_split' | 'hero_text' | 'products' | 'tiles' | 'cards' | 'picture_left' | 'picture_right' | 'steps' | 'numbers'
  | 'quotes' | 'prices' | 'questions' | 'logos' | 'gallery' | 'form' | 'newsletter' | 'banner' | 'text';

export interface DesignSection {
  heading: string;
  layout: DesignLayout;
  items: number;
  /** How many items stand side by side on a wide screen. */
  columns: number;
  /** Titles of the items, as far as they could be read. */
  labels: string[];
}

/** What was understood from a picture of a design. The picture itself never becomes part of a project. */
export interface DesignReference {
  subject: string;
  name: string;
  style: string[];
  /** Measured in the picture, as #rrggbb. */
  colours: { page: string; main: string; button: string };
  /** Colour of the menu bar, when it differs from the page. */
  bar?: string;
  serif: boolean;
  square: boolean;
  centred: boolean;
  navigation: string[];
  cart: boolean;
  filters: boolean;
  sections: DesignSection[];
  /** The model that read the picture. */
  readBy: string;
  /** The first version is finished. Later changes may move away from the picture. */
  built?: boolean;
}

export interface ProjectSpecification {
  id: string;
  projectId?: string;
  conversationId?: string;
  kind: ProjectKind;
  objective: string;
  projectName?: string;
  /** What the project is for, e.g. "clothing brand". */
  purpose?: string;
  functionalRequirements: string[];
  nonFunctionalRequirements: string[];
  features: SiteFeature[];
  techStack: string[];
  requiredPages: string[];
  requiredFiles: string[];
  requiredTests: string[];
  colors: string[];
  visualDesignPreferences: string[];
  requiredAssets: string[];
  /** The user's own pictures for this project. */
  pictures?: ProjectPicture[];
  /** A design the user wants to follow. */
  design?: DesignReference;
  userApprovedDecisions: string[];
  outstandingClarifications: string[];
  acceptanceCriteria: string[];
  /** User statements that carried requirements, oldest first. Later ones win on conflict. */
  statements: string[];
  singleFile: boolean;
  wantsZip: boolean;
  minProducts?: number;
  clarificationRounds: number;
  changes: SpecificationChange[];
  implementationState: TaskStatus;
  updatedAt: string;
}

export interface TaskRecord {
  taskExecutionId: string;
  conversationId: string;
  prompt: string;
  intent: ConversationIntent;
  model: string;
  status: TaskStatus;
  startedAt: string;
  finishedAt?: string;
  filesWritten: string[];
  verificationLevel?: string;
  /** Outstanding defects when the task did not complete. */
  remaining: string[];
  artifactIds: string[];
}

export interface ProjectRecord {
  projectId: string;
  slug: string;
  projectDir: string;
  exportsDir: string;
  createdAt: string;
  updatedAt?: string;
  objective: string;
  conversationIds?: string[];
  spec?: ProjectSpecification;
  tasks?: TaskRecord[];
  /** Files belonging to the project as of the last task, relative to projectDir. */
  fileManifest?: string[];
  lastVerifiedAt?: string;
}

export interface ArtifactMetadata {
  id: string;
  filename: string;
  fileType: string;
  category: ArtifactCategory;
  fileSize: number;
  filePath: string;
  sourceDir?: string;
  conversationId: string;
  taskExecutionId?: string;
  projectId?: string;
  workspaceRoot: string;
  createdAt: string;
  version: number;
  verificationStatus: ArtifactVerificationStatus;
  artifactState?: ArtifactLifecycleState;
  sha256?: string;
  fileCount?: number;
  entriesPreview?: string[];
  description?: string;
  missing?: boolean;
}

export type AgentExecutionStatus =
  | 'queued'
  | 'running'
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DagTaskNode {
  id: string;
  title: string;
  role: AgentRole;
  objective: string;
  dependencies: string[];
  ownedPaths: string[];
  priority?: number;
  modelOverride?: string;
  maxSteps?: number;
}

export interface AgentMessage {
  id: string;
  fromAgentId: string;
  toAgentId: string;
  type:
    | 'assignment'
    | 'finding'
    | 'summary'
    | 'interface_contract'
    | 'error_report'
    | 'test_result'
    | 'change_notification';
  content: string;
  timestamp: string;
  verified?: boolean;
}

export interface AgentInstance {
  id: string;
  name: string;
  role: AgentRole;
  objective: string;
  status: AgentExecutionStatus;
  dependencies: string[];
  ownedPaths: string[];
  model: string;
  maxSteps: number;
  depth: number;
  filesModified: string[];
  tokenUsage: { promptTokens: number; completionTokens: number };
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  resultSummary?: string;
  error?: string;
  conversationMessages: ChatMessage[];
}
