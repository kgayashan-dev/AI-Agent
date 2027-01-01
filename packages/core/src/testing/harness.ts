import zlib from 'node:zlib';
import { after } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AgentEvent, AgentOrchestrator, ArtifactManager, AssetManager, buildInferenceSettings, ChatMessage, ExecutionBroker, FEATURE_CONTRACTS, getDefaultConfig,
  MemoryStore, ModelProvider, ModelRegistry, OperatingMode, OrchestratorResult, PermissionManager, ProjectRegistry, registerAssetTools, registerBuiltinTools,
  RepositoryIndexer, runWebsiteBrowserQa, SessionState, StreamChunk,
} from '../index.js';

/**
 * Acceptance scenarios A-H against the real orchestrator, broker, disk, ZIP code and Chromium.
 * Only the language model is scripted, which makes failures reproducible. Live-model runs are
 * recorded separately under docs/acceptance.
 */
type Reply = string | ((prompt: string, messages: ChatMessage[]) => string | StreamChunk[]);

export const para = 'We are a family-run firm that has advised local companies on planning, budgets and growth since 2004.';
const HOME = `\`\`\`html
<!DOCTYPE html><html lang="en"><head><title>Home</title></head><body>
<header class="site-header"><a class="logo" href="#">Maroon Partners</a><nav><a href="/">Home</a></nav></header>
<main><section class="hero"><h1>Advice that moves companies forward</h1><p>${para}</p><a class="btn" href="services">See our services</a><img src="https://images.example.com/hero.jpg" alt="Team meeting"></section>
<section><h2>Why clients stay</h2><p>${para}</p></section><section><h2>How we work</h2><p>${para}</p></section></main>
<footer class="site-footer"><p>Maroon Partners, 12 Lake Road</p></footer></body></html>
\`\`\``;
export const page = (title: string, extra = '') => `\`\`\`html
<main><section class="page-hero"><h1>${title}</h1><p>${para}</p></section><section><h2>${title} in detail</h2><p>${para}</p>${extra}</section></main>
\`\`\``;
/** A page whose own class the base stylesheet does not know, so the model is asked for a rule. */
export const ownBox = () => page('About', `<div class="promise-box"><h3>Our promise</h3><p>${para}</p></div>`);
export const FORM = '<form id="contact-form" novalidate><label for="name">Name</label><input id="name" name="name" type="text" required><label for="email">Email</label><input id="email" name="email" type="email" required><label for="message">Message</label><textarea id="message" name="message" required></textarea><button type="submit" class="btn">Send Message</button><p id="form-status" role="status" aria-live="polite"></p></form>';
export const CSS = '```css\n:root{--m:#800000;--w:#ffffff}\nbody{margin:0;font-family:sans-serif;color:#222;background:var(--w)}\n.site-header,.hero,.page-hero,.site-footer{background:var(--m);color:var(--w);padding:24px}\n.site-header a,.site-footer a,.hero h1{color:var(--w)}\n.btn{background:var(--m);color:var(--w);border:1px solid var(--w);padding:10px 16px;display:inline-block}\nsection{padding:24px}\nimg{max-width:100%}\nlabel{display:block}\n```';
const JS = '```js\n' + FEATURE_CONTRACTS.contact_form!.js + '\n```';

/** Answers like a competent but unremarkable local model. */
export function siteModel(overrides: (prompt: string, messages: ChatMessage[]) => Reply | undefined = () => undefined): Reply {
  return (prompt, messages) => {
    const special = overrides(prompt, messages);
    if (special !== undefined) return typeof special === 'function' ? special(prompt, messages) : special;
    if (prompt.startsWith('Write the complete file index.html')) return HOME;
    const inner = prompt.match(/^Write the main content of the "([^"]+)" page/);
    if (inner) return page(inner[1], inner[1] === 'Contact' ? FORM : '');
    if (prompt.startsWith('Write the complete stylesheet')) return CSS;
    if (prompt.startsWith('Write the complete script')) return JS;
    if (prompt.startsWith('Classify the latest user message')) return '{"intent":"general_question"}';
    return 'Great! The website is now complete and verified. Download website.zip.';
  };
}

export interface Harness {
  root: string;
  prompts: string[];
  /** Which model was asked, and how many pictures it was given. */
  calls: Array<{ model: string; images: number; format?: string }>;
  session: SessionState;
  memory: MemoryStore;
  artifacts: ArtifactManager;
  projects: ProjectRegistry;
  events: AgentEvent[];
  approvals: string[];
  say: (prompt: string, o?: { mode?: OperatingMode; signal?: AbortSignal; session?: SessionState; pictures?: Array<{ id: string; source: string; description: string; role?: 'design' }> }) => Promise<OrchestratorResult>;
  restart: (reply?: Reply) => Promise<Harness>;
}

export const roots: string[] = [];
after(() => Promise.all(roots.map((r) => fs.rm(r, { recursive: true, force: true }))));

export async function harness(reply: Reply, existing?: { root: string; sessionId: string; workspace?: string }, browserQa?: typeof runWebsiteBrowserQa, seeing = ['gemma3:4b', 'big-eyes:cloud']): Promise<Harness> {
  const root = existing?.root ?? (await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'nexora-acc-')));
  if (!existing) roots.push(root);
  const workspace = existing?.workspace ?? path.resolve(process.cwd(), '../..');
  const cfg = { ...getDefaultConfig(), outputRootDir: path.join(root, 'ws'), dataDir: path.join(root, 'data'), maxAgentSteps: 6 };
  const permissions = new PermissionManager(cfg.dataDir);
  await permissions.init();
  const memory = new MemoryStore(cfg.dataDir);
  const artifacts = new ArtifactManager(cfg.dataDir);
  const indexer = new RepositoryIndexer(workspace);
  const broker = new ExecutionBroker(permissions, memory);
  registerBuiltinTools(broker, undefined, artifacts);
  registerAssetTools(broker, new AssetManager(cfg.outputRootDir));
  const prompts: string[] = [];
  const calls: Harness['calls'] = [];
  const provider: ModelProvider = {
    backend: 'ollama', endpoint: 'http://127.0.0.1:11434', isAvailable: async () => true, embed: async () => [],
    listModels: async () => ['qwen2.5-coder:7b', 'gemma3:4b', 'big-eyes:cloud'].map((name) => ({ name, backend: 'ollama' as const, remote: name.endsWith('cloud') })),
    // The remote model can see as well. It must never be asked.
    canSee: async (name) => seeing.includes(name),
    async *chatStream(messages, _tools, settings, signal) {
      signal?.throwIfAborted();
      const prompt = messages.at(-1)!.content;
      prompts.push(prompt);
      calls.push({ model: settings.model, images: messages.at(-1)!.images?.length ?? 0, format: settings.format });
      const r = typeof reply === 'string' ? reply : reply(prompt, messages);
      if (typeof r === 'string') yield { type: 'text', text: r };
      else yield* r;
      signal?.throwIfAborted();
      if (typeof r === 'string') yield { type: 'done' };
    },
  };
  const models = new ModelRegistry(cfg);
  models.register(provider);
  const orchestrator = new AgentOrchestrator(cfg, models, broker, memory, indexer, artifacts, browserQa);
  const session = existing ? (await memory.getSession(existing.sessionId))! : await memory.createSession(workspace);
  const h: Harness = {
    root, prompts, calls, session, memory, artifacts, projects: new ProjectRegistry(cfg.outputRootDir), events: [], approvals: [],
    say: async (prompt, o = {}) => {
      h.events = [];
      return orchestrator.run({
        session: o.session ?? session, userPrompt: prompt, pictures: o.pictures, mode: o.mode ?? 'agent', settings: buildInferenceSettings('coding', 'qwen2.5-coder:7b'), signal: o.signal,
        requestApproval: async (req) => {
          h.approvals.push(req.commandOrAction);
          return { scope: 'deny', decidedBy: 'user' };
        },
        onEvent: (e) => h.events.push(e),
      });
    },
    restart: (next = reply) => harness(next, { root, sessionId: session.id, workspace }),
  };
  return h;
}

export const projectsIn = (h: Harness) => fs.readdir(path.join(h.root, 'ws', 'Projects')).catch(() => [] as string[]);
export const toolsUsed = (h: Harness) => h.events.filter((e) => e.type === 'tool_start').map((e) => (e.payload as { name: string }).name);
export const read = (h: Harness, f: string) => fs.readFile(path.join(h.session.activeProjectRoot!, f), 'utf-8');

export const TEST_B = [
  'Can you develop a website?',
  'It is a business website.',
  'Use a maroon and white colour scheme with Home, About, Services and Contact pages.',
  'Include an interactive contact form and provide the completed project as a ZIP.',
];

/** A real PNG of one colour. */
export function png(width = 800, height = 600): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height, 120);
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
