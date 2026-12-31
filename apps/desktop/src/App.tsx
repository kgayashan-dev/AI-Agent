import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Edit3,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitFork,
  History,
  Lock,
  Moon,
  MoreHorizontal,
  PanelLeftOpen,
  PanelRightOpen,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Square,
  Sun,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { ConversationSidebar, SessionSummaryItem } from './components/ConversationSidebar.js';
import { ArtifactCard, ArtifactItem } from './components/ArtifactCard.js';
import { ArtifactsPanel } from './components/ArtifactsPanel.js';
import { MarkdownMessage } from './components/MarkdownMessage.js';
import { API } from './api.js';
import { applyEvent, ChatItem, restoreTimeline, TaskStatus } from './chatTimeline.js';
import { AgentActivityItem, AgentActivityPanel } from './components/AgentActivityPanel.js';


type OperatingMode = 'chat' | 'ask' | 'plan' | 'agent' | 'autonomous' | 'review';
type Tab = 'workspace' | 'models' | 'audit' | 'benchmarks' | 'settings';

interface ApprovalReq {
  id: string;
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
}

interface DiffEntry {
  path: string;
  action: string;
  unifiedDiff: string;
}

const STATUS_BADGE: Partial<Record<TaskStatus, { label: string; className: string }>> = {
  completed: { label: 'Completed', className: 'bg-emerald-500/15 text-emerald-500' },
  incomplete: { label: 'Not finished', className: 'bg-amber-500/15 text-amber-500' },
  failed: { label: 'Failed', className: 'bg-rose-500/15 text-rose-500' },
  cancelled: { label: 'Cancelled', className: 'bg-slate-500/15 text-slate-400' },
};

export default function App() {
  const [dark, setDark] = useState(true);
  const [tab, setTab] = useState<Tab>('workspace');
  const [mode, setMode] = useState<OperatingMode>('agent');
  const [appName, setAppName] = useState('NEXORA AI ENGINEER');
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [tree, setTree] = useState<Array<{ name: string; isDir: boolean }>>([]);
  const [selectedFile, setSelectedFile] = useState<{ path: string; content: string } | null>(null);
  const [diffs, setDiffs] = useState<DiffEntry[]>([]);

  const [hardware, setHardware] = useState<any>(null);
  const [modelsData, setModelsData] = useState<{ catalog: any[]; backends: any[] }>({
    catalog: [],
    backends: [],
  });
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    return localStorage.getItem('nexora.selectedModel') || 'auto';
  });
  const [pullingModel, setPullingModel] = useState<string | null>(null);
  const [pullProgress, setPullProgress] = useState('');

  const [sessions, setSessions] = useState<SessionSummaryItem[]>([]);
  const [sessionId, setSessionId] = useState<string>(() => localStorage.getItem('nexora.activeSessionId') || '');
  const [chatSidebarOpen, setChatSidebarOpen] = useState<boolean>(() => {
    const saved = localStorage.getItem('nexora.chatSidebarOpen');
    return saved === null ? true : saved === 'true';
  });
  const [chatSidebarWidth, setChatSidebarWidth] = useState<number>(() => {
    return Number(localStorage.getItem('nexora.chatSidebarWidth') || 268);
  });
  const [explorerOpen, setExplorerOpen] = useState<boolean>(() => {
    const saved = localStorage.getItem('nexora.explorerOpen');
    return saved === null ? true : saved === 'true';
  });
  const [artifactsOpen, setArtifactsOpen] = useState<boolean>(() => {
    const saved = localStorage.getItem('nexora.artifactsOpen');
    return saved === null ? false : saved === 'true';
  });
  const [agentsOpen, setAgentsOpen] = useState<boolean>(false);
  const [agents, setAgents] = useState<AgentActivityItem[]>([]);
  const [orchestrationStrategy, setOrchestrationStrategy] = useState<'auto' | 'single' | 'multi'>('auto');
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [copiedMsgIdx, setCopiedMsgIdx] = useState<number | null>(null);
  const [msgMenuIdx, setMsgMenuIdx] = useState<number | null>(null);
  const [editingMsg, setEditingMsg] = useState<{ id: string; content: string } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string; role: string; preview: string } | null>(null);
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [statusText, setStatusText] = useState('Ready');
  const [modeSuggestion, setModeSuggestion] = useState<string | null>(null);
  const [approval, setApproval] = useState<ApprovalReq | null>(null);

  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [checkpoints, setCheckpoints] = useState<any[]>([]);
  const [benchmarks, setBenchmarks] = useState<any[]>([]);
  const [benchRunning, setBenchRunning] = useState(false);
  const [config, setConfig] = useState<any>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);

  const refreshAll = async (archivedOverride?: boolean) => {
    try {
      const incArch = archivedOverride ?? showArchived;
      const [hRes, hwRes, mRes, tRes, sRes, cRes] = await Promise.all([
        fetch(`${API}/health`).then((r) => r.json()),
        fetch(`${API}/hardware`).then((r) => r.json()),
        fetch(`${API}/models`).then((r) => r.json()),
        fetch(`${API}/workspace/tree`).then((r) => r.json()),
        fetch(`${API}/sessions?includeArchived=${incArch}`).then((r) => r.json()),
        fetch(`${API}/config`).then((r) => r.json()),
      ]);
      setAppName(hRes.appName || 'NEXORA AI ENGINEER');
      setWorkspaceRoot(hRes.workspaceRoot || '');
      setHardware(hwRes);
      setModelsData(mRes);
      setTree(tRes.items || []);
      setSessions(sRes || []);
      setConfig(cRes);
    } catch {
      setStatusText('Waiting for the local NEXORA server...');
    }
  };

  const refreshArtifacts = async (convId?: string) => {
    const targetId = convId ?? sessionId;
    const qs = targetId ? `?conversationId=${encodeURIComponent(targetId)}` : '';
    const list = await fetch(`${API}/artifacts${qs}`).then((r) => r.json()).catch(() => []);
    setArtifacts(Array.isArray(list) ? list : []);
  };

  const selectSession = async (id: string) => {
    if (!id) return;
    const res = await fetch(`${API}/sessions/${id}`);
    if (!res.ok) return;
    const s = await res.json();
    setSessionId(s.id);
    localStorage.setItem('nexora.activeSessionId', s.id);
    const convArtifacts: ArtifactItem[] = await fetch(
      `${API}/artifacts?conversationId=${encodeURIComponent(s.id)}`,
    )
      .then((r) => r.json())
      .catch(() => []);
    const known = Array.isArray(convArtifacts) ? convArtifacts : [];
    setArtifacts(known);
    setMessages(restoreTimeline(s.messages || [], known));
    setDiffs(s.diffs || []);
    if (s.mode) setMode(s.mode);
    if (s.model) {
      setSelectedModel(s.model);
      localStorage.setItem('nexora.selectedModel', s.model);
    }
    setTab('workspace');
  };

  const startNewChat = () => {
    setSessionId('');
    localStorage.removeItem('nexora.activeSessionId');
    setMessages([]);
    setDiffs([]);
    setArtifacts([]);
    setTab('workspace');
    setStatusText('New independent conversation');
  };

  useEffect(() => {
    refreshAll().then(() => {
      const savedSession = localStorage.getItem('nexora.activeSessionId');
      if (savedSession) selectSession(savedSession);
    });
  }, []);

  useEffect(() => {
    localStorage.setItem('nexora.chatSidebarOpen', String(chatSidebarOpen));
  }, [chatSidebarOpen]);

  useEffect(() => {
    localStorage.setItem('nexora.chatSidebarWidth', String(chatSidebarWidth));
  }, [chatSidebarWidth]);

  useEffect(() => {
    localStorage.setItem('nexora.explorerOpen', String(explorerOpen));
  }, [explorerOpen]);

  useEffect(() => {
    localStorage.setItem('nexora.artifactsOpen', String(artifactsOpen));
  }, [artifactsOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setChatSidebarOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        startNewChat();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setExplorerOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleModelChange = (model: string) => {
    setSelectedModel(model);
    localStorage.setItem('nexora.selectedModel', model);
  };

  const openFolder = async () => {
    const picker = (window as any).nexoraDesktop?.selectFolder;
    const chosen = picker ? await picker() : window.prompt('Enter absolute workspace path:', workspaceRoot);
    if (!chosen) return;
    await fetch(`${API}/workspace/select`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: chosen }),
    });
    await refreshAll();
  };

  const viewFile = async (relPath: string) => {
    const res = await fetch(`${API}/workspace/file?path=${encodeURIComponent(relPath)}`);
    if (!res.ok) return;
    const data = await res.json();
    setSelectedFile(data);
  };

  const copyMessage = async (idx: number, text: string) => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedMsgIdx(idx);
    setTimeout(() => setCopiedMsgIdx((cur) => (cur === idx ? null : cur)), 1500);
  };

  const sendPrompt = async (overrideText?: string, overrideSessionId?: string) => {
    const rawText = overrideText ?? prompt;
    if (!rawText.trim() || running) return;
    const userText = rawText.trim();
    if (!overrideText) setPrompt('');
    setMessages((prev) => [...prev, { role: 'user', content: userText }, { role: 'assistant', content: '' }]);
    setRunning(true);
    setModeSuggestion(null);
    setStatusText(`Running in ${mode.toUpperCase()} mode...`);
    let activeSid = overrideSessionId ?? sessionId;
    let failed = false;

    try {
      const res = await fetch(`${API}/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSid,
          prompt: userText,
          mode,
          model: selectedModel,
          orchestrationStrategy,
        }),
      });

      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error || `Server error ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() ?? '';

        for (const block of lines) {
          if (!block.startsWith('data: ')) continue;
          const ev = JSON.parse(block.slice(6));
          if (ev.type === 'status' && ev.payload?.sessionId) {
            activeSid = ev.payload.sessionId;
            setSessionId(ev.payload.sessionId);
            localStorage.setItem('nexora.activeSessionId', ev.payload.sessionId);
          } else if (ev.type === 'status' && ev.payload?.phase === 'mode_suggestion') {
            setModeSuggestion(ev.payload.message);
          } else if (ev.type === 'status' && ev.payload?.message) {
            setStatusText(ev.payload.message);
          } else if (ev.type === 'diff') {
            setDiffs((prev) => [ev.payload, ...prev]);
          } else if (ev.type === 'artifact') {
            setArtifacts((prev) => [ev.payload as ArtifactItem, ...prev]);
          } else if (ev.type === 'agent_update') {
            const updated = ev.payload as AgentActivityItem;
            setAgentsOpen(true);
            setAgents((prev) => {
              const idx = prev.findIndex((a) => a.id === updated.id);
              if (idx === -1) return [...prev, updated];
              const copy = [...prev];
              copy[idx] = updated;
              return copy;
            });
          } else if (ev.type === 'approval_required') {
            setApproval(ev.payload);
          } else if (ev.type === 'approval_resolved') {
            setApproval(null);
          } else if (ev.type === 'error') {
            failed = true;
          }
          setMessages((prev) => applyEvent(prev, ev));
        }
      }
      await refreshAll();
      // After an error the stored conversation has no reply; reloading it would hide the message.
      if (activeSid && !failed) await selectSession(activeSid);
    } catch (err) {
      setMessages((prev) => applyEvent(prev, { type: 'error', payload: { message: (err as Error).message } }));
    } finally {
      setRunning(false);
      setApproval(null);
      setStatusText('Ready');
    }
  };

  const handleSaveEditedMessage = async (regenerate: boolean) => {
    if (!editingMsg || !sessionId) return;
    const { id, content } = editingMsg;
    setEditingMsg(null);
    await fetch(`${API}/sessions/${sessionId}/messages/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, truncateAfter: regenerate }),
    });
    if (regenerate) {
      // Remove edited message so sendPrompt appends it cleanly and runs inference
      await fetch(`${API}/sessions/${sessionId}/messages/${id}?scope=from_here`, { method: 'DELETE' });
      await selectSession(sessionId);
      await sendPrompt(content, sessionId);
    } else {
      await selectSession(sessionId);
    }
  };

  const handleRegenerateAssistant = async (idx: number) => {
    if (!sessionId || running) return;
    const question = messages.slice(0, idx).reverse().find((m) => m.role === 'user');
    if (!question?.id) return;
    const userPrompt = question.content;
    // The question goes too, because sending it again stores it again.
    await fetch(`${API}/sessions/${sessionId}/messages/${question.id}?scope=from_here`, {
      method: 'DELETE',
    });
    await selectSession(sessionId);
    await sendPrompt(userPrompt, sessionId);
  };

  const handleBranchFromMessage = async (msgId: string) => {
    if (!sessionId) return;
    const res = await fetch(`${API}/sessions/${sessionId}/branch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: msgId }),
    });
    if (!res.ok) return;
    const branched = await res.json();
    await refreshAll();
    await selectSession(branched.id);
  };

  const handleDeleteMessageConfirmed = async (scope: 'only' | 'pair' | 'from_here') => {
    if (!deleteConfirm || !sessionId) return;
    const msgId = deleteConfirm.id;
    setDeleteConfirm(null);
    await fetch(`${API}/sessions/${sessionId}/messages/${msgId}?scope=${scope}`, {
      method: 'DELETE',
    });
    await refreshAll();
    await selectSession(sessionId);
  };

  const resolveApproval = async (scope: 'allow_once' | 'allow_session' | 'allow_remember' | 'deny' | 'cancel_task') => {
    if (!approval) return;
    const id = approval.id;
    setApproval(null);
    await fetch(`${API}/agent/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, decision: { scope, decidedBy: 'user' } }),
    });
  };

  const cancelTask = async () => {
    if (!sessionId) return;
    await fetch(`${API}/agent/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    // The run ends its stream itself once it has stopped and saved its state.
    setStatusText('Stopping...');
  };

  const loadAuditAndCheckpoints = async () => {
    const [a, cp] = await Promise.all([
      fetch(`${API}/permissions/audit`).then((r) => r.json()),
      fetch(`${API}/checkpoints`).then((r) => r.json()),
    ]);
    setAuditLogs(a);
    setCheckpoints(cp);
  };

  const pullModel = async (modelId: string) => {
    setPullingModel(modelId);
    setPullProgress('Starting download...');
    const res = await fetch(`${API}/models/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelId }),
    });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = decoder.decode(value);
      const match = text.match(/data: (\{.*\})/);
      if (match) {
        const p = JSON.parse(match[1]);
        const pct = p.total ? ` (${Math.round(((p.completed || 0) / p.total) * 100)}%)` : '';
        setPullProgress(`${p.status}${pct}`);
      }
    }
    setPullingModel(null);
    setPullProgress('');
    await refreshAll();
  };

  const runBench = async () => {
    setBenchRunning(true);
    try {
      const targetModel = selectedModel === 'auto' ? 'qwen2.5-coder:7b' : selectedModel;
      const res = await fetch(`${API}/eval/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: targetModel }),
      });
      setBenchmarks(await res.json());
    } finally {
      setBenchRunning(false);
    }
  };

  return (
    <div className={dark ? 'dark' : ''}>
      <div className="h-screen w-screen overflow-hidden flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        {/* Top Bar */}
        <header className="w-full min-w-0 shrink-0 px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            {!chatSidebarOpen && (
              <button
                onClick={() => setChatSidebarOpen(true)}
                className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                title="Open Conversation History (Cmd/Ctrl+B)"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}
            <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white font-bold shrink-0">
              N
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-sm tracking-wide truncate">{appName}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                {workspaceRoot || 'No workspace'}
              </div>
            </div>
            <button
              onClick={openFolder}
              className="ml-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Open Project
            </button>
            <button
              onClick={() => setExplorerOpen((v) => !v)}
              className={`px-2 py-1 text-xs rounded border transition flex items-center gap-1 shrink-0 ${
                explorerOpen
                  ? 'border-indigo-500/40 bg-indigo-600/10 text-indigo-400'
                  : 'border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Toggle Project Explorer (Cmd/Ctrl+E)"
            >
              <PanelRightOpen className="w-3.5 h-3.5" /> Files
            </button>
            <button
              onClick={() => {
                setArtifactsOpen((v) => !v);
                refreshArtifacts();
              }}
              className={`px-2 py-1 text-xs rounded border transition flex items-center gap-1 shrink-0 ${
                artifactsOpen
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                  : 'border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Toggle Artifacts Panel"
            >
              <Archive className="w-3.5 h-3.5" /> Artifacts{artifacts.length > 0 ? ` (${artifacts.length})` : ''}
            </button>
            <button
              onClick={() => setAgentsOpen((v) => !v)}
              className={`px-2 py-1 text-xs rounded border transition flex items-center gap-1 shrink-0 ${
                agentsOpen
                  ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-400'
                  : 'border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Toggle Agent Activity Panel"
            >
              <Bot className="w-3.5 h-3.5" /> Agents{agents.length > 0 ? ` (${agents.length})` : ''}
            </button>
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            {(['chat', 'ask', 'plan', 'agent', 'autonomous', 'review'] as OperatingMode[]).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`px-2 py-1 rounded text-[11px] font-medium uppercase tracking-wider transition ${
                  mode === m
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs flex-wrap">
            <select
              value={orchestrationStrategy}
              onChange={(e) => setOrchestrationStrategy(e.target.value as 'auto' | 'single' | 'multi')}
              className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700"
              title="Agent Orchestration Strategy"
            >
              <option value="auto">Auto Agents</option>
              <option value="single">Single Agent</option>
              <option value="multi">Multi-Agent</option>
            </select>
            <select
              value={selectedModel}
              onChange={(e) => handleModelChange(e.target.value)}
              className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 max-w-[170px]"
            >
              <option value="auto">Auto (Intelligent Routing)</option>
              {(hardware?.installedOllamaModels || ['qwen2.5-coder:7b']).filter((m: string) => !/[:-]cloud$|embed/i.test(m)).map((m: string) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <span
              className={`flex items-center gap-1 px-2 py-1 rounded shrink-0 ${
                config?.offlineMode
                  ? 'bg-emerald-500/15 text-emerald-500'
                  : 'bg-amber-500/15 text-amber-500'
              }`}
            >
              {config?.offlineMode ? <WifiOff className="w-3.5 h-3.5" /> : <Wifi className="w-3.5 h-3.5" />}
              {config?.offlineMode ? 'Offline-First' : 'Online'}
            </span>

            {hardware && (
              <span className="hidden 2xl:flex items-center gap-1 text-slate-500 dark:text-slate-400 shrink-0">
                <Cpu className="w-3.5 h-3.5" /> {hardware.totalRamGB}GB · {hardware.gpu?.name}
              </span>
            )}

            <button
              onClick={() => setDark(!dark)}
              className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 shrink-0"
              title="Toggle theme"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
          {/* Left Nav Rail */}
          <nav className="w-14 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col items-center py-3 gap-3">
            {[
              { id: 'workspace', icon: Bot, label: 'Workspace & Agent' },
              { id: 'models', icon: Cpu, label: 'Models Dashboard' },
              { id: 'audit', icon: ShieldCheck, label: 'Checkpoints & Audit' },
              { id: 'benchmarks', icon: Activity, label: 'Benchmarks' },
              { id: 'settings', icon: Settings, label: 'Settings' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  title={item.label}
                  onClick={() => {
                    setTab(item.id as Tab);
                    if (item.id === 'audit') loadAuditAndCheckpoints();
                  }}
                  className={`p-2.5 rounded-lg transition ${
                    tab === item.id
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </button>
              );
            })}
          </nav>

          {/* Collapsible Conversation History Sidebar (independent of Project Explorer) */}
          <ConversationSidebar
            open={chatSidebarOpen}
            width={chatSidebarWidth}
            onWidthChange={setChatSidebarWidth}
            onClose={() => setChatSidebarOpen(false)}
            sessions={sessions}
            activeSessionId={sessionId}
            onSelectSession={selectSession}
            onNewChat={startNewChat}
            onRenameSession={async (id, title) => {
              await fetch(`${API}/sessions/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title }),
              });
              await refreshAll();
            }}
            onPinSession={async (id, pinned) => {
              await fetch(`${API}/sessions/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pinned }),
              });
              await refreshAll();
            }}
            onArchiveSession={async (id, archived) => {
              await fetch(`${API}/sessions/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ archived }),
              });
              await refreshAll();
            }}
            onDeleteSession={async (id) => {
              await fetch(`${API}/sessions/${id}`, { method: 'DELETE' });
              if (id === sessionId) startNewChat();
              await refreshAll();
            }}
            showArchived={showArchived}
            onToggleArchived={() => {
              const next = !showArchived;
              setShowArchived(next);
              refreshAll(next);
            }}
          />

          {/* Main Content */}
          {tab === 'workspace' && (
            <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
              {/* Project Explorer (independently collapsible) */}
              {explorerOpen && (
                <aside className="w-56 border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 flex flex-col">
                  <div className="p-3 text-xs font-semibold uppercase tracking-wider text-slate-500 flex justify-between items-center">
                    <span>Project Explorer</span>
                    <button onClick={() => refreshAll()} title="Refresh">
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto px-2 space-y-0.5 text-xs">
                    {tree.map((item) => (
                      <button
                        key={item.name}
                        onClick={() => !item.isDir && viewFile(item.name)}
                        className="w-full text-left px-2 py-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center gap-1.5 truncate"
                      >
                        {item.isDir ? (
                          <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        ) : (
                          <FileCode2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                        )}
                        <span className="truncate">{item.name}</span>
                      </button>
                    ))}
                  </div>
                </aside>
              )}

              {/* Conversation */}
              <section className="flex-1 flex flex-col min-w-0">
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {messages.length === 0 && (
                    <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 max-w-md mx-auto">
                      <Bot className="w-12 h-12 text-indigo-500 mb-3" />
                      <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-200">
                        {appName}
                      </h2>
                      <p className="text-sm mt-1">
                        100% local autonomous software engineering. Select a mode above and describe your task.
                      </p>
                    </div>
                  )}
                  {messages.map((m, i) =>
                    m.role === 'artifact' && m.artifact ? (
                      <div key={i} className="mr-8">
                        <ArtifactCard
                          artifact={m.artifact}
                          onRefresh={() => refreshArtifacts()}
                          onPreview={() => setArtifactsOpen(true)}
                        />
                      </div>
                    ) : (
                      <div
                        key={m.id || i}
                        onContextMenu={(e) => {
                          if (m.role === 'user' || m.role === 'assistant') {
                            e.preventDefault();
                            setMsgMenuIdx(msgMenuIdx === i ? null : i);
                          }
                        }}
                        className={`group relative p-3 pr-16 rounded-lg text-sm whitespace-pre-wrap ${
                          m.role === 'user'
                            ? 'bg-indigo-600 text-white ml-12'
                            : m.role === 'tool'
                              ? 'bg-slate-200/70 dark:bg-slate-800/80 font-mono text-xs border border-slate-300 dark:border-slate-700'
                              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 mr-8'
                        }`}
                      >
                        {m.content && (
                          <div className="absolute top-2 right-2 flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => copyMessage(i, m.content)}
                              className={`p-1.5 rounded-md text-xs transition ${
                                copiedMsgIdx === i
                                  ? 'opacity-100 bg-emerald-500/20 text-emerald-400'
                                  : m.role === 'user'
                                    ? 'opacity-0 group-hover:opacity-100 focus:opacity-100 bg-white/15 hover:bg-white/25 text-white'
                                    : 'opacity-0 group-hover:opacity-100 focus:opacity-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300'
                              }`}
                              title={copiedMsgIdx === i ? 'Copied' : 'Copy message'}
                              aria-label="Copy message"
                            >
                              {copiedMsgIdx === i ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {(m.role === 'user' || m.role === 'assistant') && m.id && (
                              <button
                                type="button"
                                onClick={() => setMsgMenuIdx(msgMenuIdx === i ? null : i)}
                                className={`p-1.5 rounded-md text-xs transition ${
                                  m.role === 'user'
                                    ? 'opacity-0 group-hover:opacity-100 focus:opacity-100 bg-white/15 hover:bg-white/25 text-white'
                                    : 'opacity-0 group-hover:opacity-100 focus:opacity-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300'
                                }`}
                                title="Message actions"
                              >
                                <MoreHorizontal className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}

                        {msgMenuIdx === i && m.id && (
                          <div
                            onMouseLeave={() => setMsgMenuIdx(null)}
                            className="absolute right-2 top-9 z-30 w-48 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-xl py-1 text-xs"
                          >
                            <button
                              onClick={() => {
                                copyMessage(i, m.content);
                                setMsgMenuIdx(null);
                              }}
                              className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                            >
                              <Copy className="w-3.5 h-3.5" /> Copy message
                            </button>
                            {m.role === 'user' && (
                              <button
                                onClick={() => {
                                  setEditingMsg({ id: m.id!, content: m.content });
                                  setMsgMenuIdx(null);
                                }}
                                className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                              >
                                <Edit3 className="w-3.5 h-3.5" /> Edit message
                              </button>
                            )}
                            {m.role === 'assistant' && (
                              <button
                                onClick={() => {
                                  setMsgMenuIdx(null);
                                  handleRegenerateAssistant(i);
                                }}
                                className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                              >
                                <RefreshCw className="w-3.5 h-3.5" /> Regenerate response
                              </button>
                            )}
                            <button
                              onClick={() => {
                                setMsgMenuIdx(null);
                                handleBranchFromMessage(m.id!);
                              }}
                              className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                            >
                              <GitFork className="w-3.5 h-3.5" /> Branch conversation
                            </button>
                            <button
                              onClick={() => {
                                setMsgMenuIdx(null);
                                setDeleteConfirm({ id: m.id!, role: m.role, preview: m.content.slice(0, 100) });
                              }}
                              className="w-full px-3 py-1.5 text-left text-rose-500 hover:bg-rose-500/10 flex items-center gap-2"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Delete message
                            </button>
                          </div>
                        )}

                        {editingMsg && m.id && editingMsg.id === m.id ? (
                          <div className="space-y-2">
                            <textarea
                              rows={3}
                              value={editingMsg.content}
                              onChange={(e) => setEditingMsg({ ...editingMsg, content: e.target.value })}
                              className="w-full p-2 rounded bg-slate-900/90 text-white border border-white/30 text-xs"
                            />
                            <div className="flex gap-2 text-xs">
                              <button
                                onClick={() => handleSaveEditedMessage(true)}
                                className="px-2.5 py-1 rounded bg-emerald-600 text-white font-medium"
                              >
                                Save & Regenerate
                              </button>
                              <button
                                onClick={() => handleSaveEditedMessage(false)}
                                className="px-2.5 py-1 rounded bg-white/20 text-white"
                              >
                                Save Only
                              </button>
                              <button
                                onClick={() => setEditingMsg(null)}
                                className="px-2.5 py-1 rounded bg-black/20 text-white"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : m.role === 'tool' ? (
                          <details className="cursor-pointer">
                            <summary className="font-semibold select-none">
                              {String(m.content || '').split('\n')[0]}
                            </summary>
                            {String(m.content || '').includes('\n') && (
                              <pre className="mt-1.5 text-[11px] overflow-x-auto opacity-85">
                                {String(m.content || '').split('\n').slice(1).join('\n')}
                              </pre>
                            )}
                          </details>
                        ) : m.role === 'assistant' ? (
                          <>
                            {m.isError ? (
                              <span className="text-rose-500">{m.content}</span>
                            ) : m.content ? (
                              <MarkdownMessage content={m.content} />
                            ) : (
                              <span className="text-slate-400">{running ? 'Working...' : ''}</span>
                            )}
                            {m.taskStatus && STATUS_BADGE[m.taskStatus] && (
                              <div className={`mt-2 inline-flex px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${STATUS_BADGE[m.taskStatus]!.className}`}>
                                {STATUS_BADGE[m.taskStatus]!.label}
                              </div>
                            )}
                          </>
                        ) : (
                          String(m.content || '')
                        )}
                      </div>
                    ),
                  )}
                  <div ref={chatEndRef} />
                </div>

                {/* Input bar */}
                <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  {modeSuggestion && (
                    <div className="mb-2 px-3 py-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 text-xs flex items-center justify-between gap-2">
                      <span>{modeSuggestion}</span>
                      <button
                        onClick={() => {
                          setMode('agent');
                          setModeSuggestion(null);
                        }}
                        className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 font-semibold shrink-0 hover:bg-amber-400"
                      >
                        Switch to AGENT Mode
                      </button>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1.5">
                    <span>{statusText}</span>
                    {running && (
                      <button
                        onClick={cancelTask}
                        className="text-rose-500 hover:underline flex items-center gap-1"
                      >
                        <Square className="w-3 h-3" /> Emergency Stop
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <textarea
                      rows={2}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          sendPrompt();
                        }
                      }}
                      placeholder={`Ask or instruct Nexora (${mode.toUpperCase()} mode)...`}
                      className="flex-1 px-3 py-2 text-sm rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      onClick={() => sendPrompt()}
                      disabled={running}
                      className="px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white flex items-center gap-1.5 text-sm font-medium"
                    >
                      <Send className="w-4 h-4" /> Send
                    </button>
                  </div>
                </div>
              </section>

              {/* Right Panel: File Viewer & Diffs */}
              <aside className="hidden lg:flex w-80 xl:w-96 shrink-0 min-w-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 flex-col overflow-hidden">
                <div className="p-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 shrink-0">
                  <GitBranch className="w-3.5 h-3.5" /> Diffs & Code Inspector
                </div>
                <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-3 min-w-0">
                  {diffs.length > 0 && (
                    <div className="space-y-2 min-w-0">
                      <div className="text-xs font-semibold text-emerald-500">
                        Modified Files ({diffs.length})
                      </div>
                      {diffs.map((d, idx) => (
                        <div
                          key={idx}
                          className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs min-w-0 overflow-hidden"
                        >
                          <div className="font-mono font-semibold mb-1 truncate">
                            [{d.action.toUpperCase()}] {d.path}
                          </div>
                          <pre className="overflow-x-auto text-[11px] font-mono text-slate-600 dark:text-slate-300">
                            {d.unifiedDiff || '(new file)'}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )}
                  {selectedFile && (
                    <div className="min-w-0 overflow-hidden">
                      <div className="text-xs font-mono font-semibold mb-1 truncate">{selectedFile.path}</div>
                      <pre className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono overflow-x-auto">
                        {selectedFile.content.slice(0, 8000)}
                      </pre>
                    </div>
                  )}
                  {diffs.length === 0 && !selectedFile && (
                    <div className="text-xs text-slate-500">
                      Select a file from the explorer or run an Agent task to inspect diffs here.
                    </div>
                  )}
                </div>
              </aside>

              {/* Dedicated Collapsible Artifacts Panel */}
              <ArtifactsPanel
                open={artifactsOpen}
                onClose={() => setArtifactsOpen(false)}
                artifacts={artifacts}
                onRefresh={() => refreshArtifacts()}
              />

              {/* Dedicated Collapsible Multi-Agent Activity Panel */}
              <AgentActivityPanel
                open={agentsOpen}
                onClose={() => setAgentsOpen(false)}
                agents={agents}
                onCancelAgent={async (id) => {
                  await fetch(`${API}/agents/${id}/cancel`, { method: 'POST' });
                }}
                onSendInstruction={async (id, text) => {
                  await fetch(`${API}/agents/${id}/message`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ content: text }),
                  });
                }}
              />
            </div>
          )}

          {tab === 'models' && (
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold">Local Model Management</h2>
                  <p className="text-sm text-slate-500">
                    Hardware-aware open-weight model catalog and runtime status
                  </p>
                </div>
                {pullingModel && (
                  <div className="px-3 py-1.5 rounded bg-indigo-600/20 text-indigo-400 text-xs">
                    Pulling {pullingModel}: {pullProgress}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {modelsData.catalog.map((m) => (
                  <div
                    key={m.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-sm">{m.name}</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded font-semibold uppercase ${
                            m.compatibility.level === 'optimal'
                              ? 'bg-emerald-500/15 text-emerald-500'
                              : m.compatibility.level === 'tight'
                                ? 'bg-amber-500/15 text-amber-500'
                                : 'bg-rose-500/15 text-rose-500'
                          }`}
                        >
                          {m.compatibility.level}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        {m.provider} · {m.parameterSize} · {m.quantization} · {m.fileSizeGB} GB · {m.license}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-2">{m.description}</p>
                      {m.compatibility.warning && (
                        <div className="mt-2 text-[11px] text-amber-500">{m.compatibility.warning}</div>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-[11px] text-slate-500">
                        Tools: {m.supportsTools ? 'Yes' : 'No'} · Ctx: {m.contextWindow}
                      </span>
                      {m.installed ? (
                        <div className="flex gap-2">
                          <button
                            onClick={() => setSelectedModel(m.id)}
                            className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs"
                          >
                            {selectedModel === m.id ? 'Active' : 'Activate'}
                          </button>
                          <button
                            onClick={async () => {
                              await fetch(`${API}/models/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
                              await refreshAll();
                            }}
                            className="p-1 text-rose-500 hover:bg-rose-500/10 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          disabled={!m.compatibility.compatible || Boolean(pullingModel)}
                          onClick={() => pullModel(m.id)}
                          className="px-2.5 py-1 rounded bg-indigo-600 disabled:opacity-40 text-white text-xs flex items-center gap-1"
                        >
                          <Download className="w-3.5 h-3.5" /> Download
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'audit' && (
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold">Checkpoints & Permission Audit Log</h2>
                <button
                  onClick={async () => {
                    await fetch(`${API}/permissions/revoke`, { method: 'POST' });
                    await loadAuditAndCheckpoints();
                  }}
                  className="px-3 py-1.5 rounded bg-rose-600 text-white text-xs font-medium"
                >
                  Revoke All Remembered Permissions
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <h3 className="font-semibold text-sm">File Checkpoints (Undo / Restore)</h3>
                  {checkpoints.map((cp) => (
                    <div
                      key={cp.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="font-medium">{cp.label}</div>
                        <div className="text-slate-500">{cp.timestamp}</div>
                      </div>
                      <button
                        onClick={async () => {
                          await fetch(`${API}/checkpoints/${cp.id}/restore`, { method: 'POST' });
                          await refreshAll();
                        }}
                        className="px-2.5 py-1 rounded bg-amber-600 text-white flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" /> Restore
                      </button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <h3 className="font-semibold text-sm">Security Audit Trail</h3>
                  {auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs"
                    >
                      <div className="flex justify-between font-semibold">
                        <span>{log.toolName}</span>
                        <span className="uppercase text-indigo-400">{log.decision}</span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 truncate">{log.action}</div>
                      <div className="text-slate-400 mt-0.5">{log.reason}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'benchmarks' && (
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold">Model Evaluation & Benchmarks</h2>
                  <p className="text-sm text-slate-500">
                    Objective local testing for SQL Server T-SQL, tool calling, and coding accuracy
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    disabled={benchRunning}
                    onClick={runBench}
                    className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Play className="w-4 h-4" /> {benchRunning ? 'Running...' : `Run Coding Suite (${selectedModel === 'auto' ? 'qwen2.5-coder:7b' : selectedModel})`}
                  </button>
                  <button
                    disabled={benchRunning}
                    onClick={async () => {
                      setBenchRunning(true);
                      try {
                        const targetModel = selectedModel === 'auto' ? 'gemma3:4b' : selectedModel;
                        const res = await fetch(`${API}/eval/sinhala`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ model: targetModel }),
                        });
                        setBenchmarks(await res.json());
                      } finally {
                        setBenchRunning(false);
                      }
                    }}
                    className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Play className="w-4 h-4" /> Run Sinhala Suite
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {benchmarks.map((b) => (
                  <div
                    key={b.taskId}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between text-sm"
                  >
                    <div className="flex items-center gap-3">
                      {b.passed ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                      ) : (
                        <XCircle className="w-5 h-5 text-rose-500" />
                      )}
                      <div>
                        <div className="font-semibold">{b.taskName}</div>
                        <div className="text-xs text-slate-500">{b.notes}</div>
                      </div>
                    </div>
                    <div className="text-xs font-mono text-slate-400">
                      {b.latencyMs}ms · {b.tokensPerSecond ? `${b.tokensPerSecond} tok/s` : '-'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'settings' && config && (
            <div className="flex-1 overflow-y-auto p-6 max-w-2xl space-y-4">
              <h2 className="text-xl font-bold">Platform Settings</h2>
              <div className="space-y-3 text-sm">
                <label className="block">
                  <span className="text-xs text-slate-500">Application Name</span>
                  <input
                    value={config.appName}
                    onChange={(e) => setConfig({ ...config, appName: e.target.value })}
                    className="mt-1 w-full px-3 py-2 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-slate-500">Persistent Output Directory (Projects & Exports)</span>
                  <div className="mt-1 flex gap-2">
                    <input
                      value={config.outputRootDir || ''}
                      onChange={(e) => setConfig({ ...config, outputRootDir: e.target.value })}
                      className="flex-1 px-3 py-2 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const picker = (window as any).nexoraDesktop?.selectFolder;
                        if (picker) {
                          const chosen = await picker();
                          if (chosen) setConfig({ ...config, outputRootDir: chosen });
                        }
                      }}
                      className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs"
                    >
                      Browse
                    </button>
                  </div>
                </label>
                <label className="block">
                  <span className="text-xs text-slate-500">Permission Profile</span>
                  <select
                    value={config.permissionProfile}
                    onChange={(e) => setConfig({ ...config, permissionProfile: e.target.value })}
                    className="mt-1 w-full px-3 py-2 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  >
                    <option value="read-only">Read-only</option>
                    <option value="workspace-rw">Workspace Read/Write (Recommended)</option>
                    <option value="workspace-rw-network">Workspace Read/Write + Approved Network</option>
                    <option value="restricted">Restricted (Approve every action)</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 pt-2">
                  <input
                    type="checkbox"
                    checked={config.offlineMode}
                    onChange={(e) => setConfig({ ...config, offlineMode: e.target.checked })}
                  />
                  <span>Strict Offline Mode (block all non-local inference & network tools)</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(config.autoExportZip)}
                    onChange={(e) => setConfig({ ...config, autoExportZip: e.target.checked })}
                  />
                  <span>Auto Export ZIP for completed software engineering tasks (never for ordinary chats)</span>
                </label>
                <button
                  onClick={async () => {
                    const updated = await fetch(`${API}/config`, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(config),
                    }).then((r) => r.json());
                    setConfig(updated);
                    setAppName(updated.appName);
                  }}
                  className="px-4 py-2 rounded bg-indigo-600 text-white font-medium"
                >
                  Save Settings
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Delete Message Confirmation Modal */}
        {deleteConfirm && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-rose-500 font-bold text-sm">
                <Trash2 className="w-4 h-4" /> Delete Message
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Choose how to delete this {deleteConfirm.role} message. Generated project files and artifacts will be preserved.
              </p>
              <div className="p-2 rounded bg-slate-100 dark:bg-slate-800 text-xs truncate">
                {deleteConfirm.preview}
              </div>
              <div className="space-y-2 text-xs">
                <button
                  onClick={() => handleDeleteMessageConfirmed('only')}
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-left font-medium"
                >
                  Delete only this message
                </button>
                <button
                  onClick={() => handleDeleteMessageConfirmed('pair')}
                  className="w-full px-3 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-500 text-left font-medium"
                >
                  Delete this message & its associated response
                </button>
                <button
                  onClick={() => handleDeleteMessageConfirmed('from_here')}
                  className="w-full px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 text-left font-medium"
                >
                  Delete this message & all subsequent messages
                </button>
                <button
                  onClick={() => setDeleteConfirm(null)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-center"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Graphical Approval Modal */}
        {approval && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-amber-500 font-bold text-base">
                <ShieldAlert className="w-5 h-5" /> Approval Required: {approval.operation}
              </div>
              <div className="space-y-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-500">Action:</span>{' '}
                  <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                    {approval.commandOrAction}
                  </code>
                </div>
                <div>
                  <span className="font-semibold text-slate-500">Affected Paths:</span>{' '}
                  {approval.affectedPaths.join(', ')}
                </div>
                <div>
                  <span className="font-semibold text-slate-500">Working Dir:</span> {approval.workingDirectory}
                </div>
                <div>
                  <span className="font-semibold text-slate-500">Reason:</span> {approval.reason}
                </div>
                <div>
                  <span className="font-semibold text-slate-500">Security:</span> {approval.securityImplications}
                </div>
                <div className="flex gap-4">
                  <span>Network: {approval.networkAccess ? 'Yes' : 'No'}</span>
                  <span>Reversible: {approval.reversible ? 'Yes' : 'No'}</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  onClick={() => resolveApproval('allow_once')}
                  className="px-3 py-1.5 rounded bg-emerald-600 text-white text-xs font-medium"
                >
                  Allow Once
                </button>
                <button
                  onClick={() => resolveApproval('allow_session')}
                  className="px-3 py-1.5 rounded bg-indigo-600 text-white text-xs font-medium"
                >
                  Allow Session
                </button>
                <button
                  onClick={() => resolveApproval('allow_remember')}
                  className="px-3 py-1.5 rounded bg-sky-600 text-white text-xs font-medium"
                >
                  Remember
                </button>
                <button
                  onClick={() => resolveApproval('deny')}
                  className="px-3 py-1.5 rounded bg-slate-600 text-white text-xs font-medium"
                >
                  Deny
                </button>
                <button
                  onClick={() => resolveApproval('cancel_task')}
                  className="px-3 py-1.5 rounded bg-rose-600 text-white text-xs font-medium ml-auto"
                >
                  Cancel Task
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
