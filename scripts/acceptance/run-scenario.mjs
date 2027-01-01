#!/usr/bin/env node
/**
 * Live acceptance driver. Talks to a running NEXORA server exactly as the desktop app does
 * (POST /api/v1/agent/run, SSE) and records reproducible evidence for every turn.
 *
 *   node scripts/acceptance/run-scenario.mjs <scenario.json> <evidence-out.json> [--port 4343]
 *
 * A scenario is { name, mode, model, sessionId?, turns: [string | {prompt, cancelAfterMs, pictures}] }.
 * `pictures` is a list of { file, description?, role? }; role "design" marks a design to follow.
 * Nothing here decides pass/fail on the model's word: files, ZIP entries and hashes are read
 * from disk after each turn.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const [scenarioPath, outPath, ...rest] = process.argv.slice(2);
if (!scenarioPath || !outPath) {
  console.error('usage: run-scenario.mjs <scenario.json> <evidence-out.json> [--port N]');
  process.exit(2);
}
const portIdx = rest.indexOf('--port');
const port = portIdx >= 0 ? Number(rest[portIdx + 1]) : 4343;
const API = `http://127.0.0.1:${port}/api/v1`;
const scenario = JSON.parse(await fs.readFile(scenarioPath, 'utf-8'));

async function listFiles(root, prefix = '') {
  if (!root) return [];
  const out = [];
  for (const e of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (e.name === '.DS_Store') continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await listFiles(path.join(root, e.name), rel)));
    else {
      const buf = await fs.readFile(path.join(root, e.name));
      out.push({ path: rel, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16) });
    }
  }
  return out;
}

async function runTurn(sessionId, turn) {
  const prompt = typeof turn === 'string' ? turn : turn.prompt;
  const started = Date.now();
  const pictures = [];
  for (const { file, description = '', role } of turn.pictures ?? []) {
    const sent = await fetch(`${API}/assets/pictures?${new URLSearchParams({ name: path.basename(file), description })}`, { method: 'POST', body: await fs.readFile(file) });
    if (!sent.ok) throw new Error(`${file}: ${(await sent.json()).error}`);
    pictures.push({ id: (await sent.json()).id, description, role });
  }
  const res = await fetch(`${API}/agent/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId,
      prompt,
      mode: scenario.mode || 'agent',
      model: scenario.model || 'auto',
      orchestrationStrategy: scenario.strategy || 'auto',
      pictures,
    }),
  });
  const statuses = [];
  const tools = [];
  const artifacts = [];
  const approvals = [];
  let reply = '';
  let complete = null;
  let error = null;
  let sid = sessionId;
  let cancelTimer;
  if (typeof turn === 'object' && turn.cancelAfterMs) {
    cancelTimer = setTimeout(() => {
      fetch(`${API}/agent/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid }),
      }).catch(() => {});
    }, turn.cancelAfterMs);
  }

  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    const parts = buf.split('\n\n');
    buf = parts.pop() ?? '';
    for (const p of parts) {
      if (!p.startsWith('data: ')) continue;
      const ev = JSON.parse(p.slice(6));
      const at = Math.round((Date.now() - started) / 100) / 10;
      if (ev.type === 'status') {
        if (ev.payload?.sessionId) sid = ev.payload.sessionId;
        if (ev.payload?.message) {
          statuses.push({ at, phase: ev.payload.phase, message: ev.payload.message });
          console.log(`   ${String(at).padStart(6)}s [${ev.payload.phase}] ${String(ev.payload.message).slice(0, 170)}`);
        }
      } else if (ev.type === 'token') reply += ev.payload.text;
      else if (ev.type === 'tool_start') tools.push({ at, name: ev.payload.name, label: ev.payload.label });
      else if (ev.type === 'tool_result') {
        const t = tools.findLast((x) => x.name === ev.payload.name && x.ok === undefined);
        if (t) Object.assign(t, { ok: ev.payload.result?.ok, error: ev.payload.result?.error });
      } else if (ev.type === 'artifact') artifacts.push(ev.payload);
      else if (ev.type === 'error') error = ev.payload?.message;
      else if (ev.type === 'complete') complete = ev.payload;
      else if (ev.type === 'approval_required' && ev.payload.id) {
        approvals.push(ev.payload.commandOrAction);
        // Acceptance runs never grant extra authority: anything needing approval is denied.
        await fetch(`${API}/agent/approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: ev.payload.id, decision: { scope: 'deny', decidedBy: 'user', reason: 'acceptance run' } }),
        });
      }
    }
  }
  clearTimeout(cancelTimer);

  const session = await fetch(`${API}/sessions/${sid}`).then((r) => r.json());
  const zips = artifacts
    .filter((a) => a.category === 'zip')
    .map((a) => ({
      id: a.id,
      filePath: a.filePath,
      sha256: a.sha256,
      taskExecutionId: a.taskExecutionId,
      entries: execFileSync('unzip', ['-Z1', a.filePath], { encoding: 'utf-8' }).trim().split('\n'),
    }));
  const evidence = {
    prompt,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    intent: complete?.intent,
    model: complete?.model,
    taskStatus: complete?.taskStatus,
    verified: complete?.verified,
    verificationLevel: complete?.verificationLevel,
    error,
    reply: reply.slice(0, 4000),
    finalReply: complete?.reply?.slice(0, 4000),
    activeProjectRoot: session.activeProjectRoot ?? null,
    projectSpec: session.projectSpec ?? null,
    requirementMatrix: complete?.requirementMatrix ?? null,
    browserQa: complete?.browserQa ?? null,
    projectFiles: await listFiles(session.activeProjectRoot),
    filesWritten: complete?.filesWritten ?? [],
    zips,
    otherArtifacts: artifacts.filter((a) => a.category !== 'zip').map((a) => a.filePath),
    approvals,
    tools,
    statuses,
  };
  return { sid, evidence };
}

console.log(`\n=== ${scenario.name} (mode=${scenario.mode || 'agent'}, model=${scenario.model || 'auto'}) ===`);
let sid = scenario.sessionId;
const turns = [];
for (const t of scenario.turns) {
  console.log(`\n>> ${typeof t === 'string' ? t : t.prompt}`);
  const { sid: next, evidence } = await runTurn(sid, t);
  sid = next;
  turns.push(evidence);
  console.log(
    `<< ${evidence.seconds}s intent=${evidence.intent} status=${evidence.taskStatus ?? '-'} verified=${evidence.verified} level=${evidence.verificationLevel ?? '-'}\n` +
      `   project=${evidence.activeProjectRoot ? path.basename(evidence.activeProjectRoot) : null} files=[${evidence.projectFiles.map((f) => f.path).join(', ')}]\n` +
      `   zips=${JSON.stringify(evidence.zips.map((z) => z.entries))}${evidence.error ? `\n   ERROR ${evidence.error}` : ''}\n` +
      `   reply: ${(evidence.finalReply || evidence.reply).replace(/\s+/g, ' ').slice(0, 260)}`,
  );
}
await fs.mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
await fs.writeFile(
  outPath,
  JSON.stringify({ scenario, sessionId: sid, ranAt: new Date().toISOString(), server: API, turns }, null, 2),
);
console.log(`\nEvidence: ${outPath}\nSession: ${sid}`);
