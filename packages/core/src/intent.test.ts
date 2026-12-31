import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  applyDefaults, colorHex, commandEnvironment, confinedCommand, decideIntent, ExecutionBroker, extractCode, inspectCommand, IntentContext, isSpecificationReady, mergeProjectSpecification, OllamaProvider,
  parseModelIntent, PermissionManager, ProjectSpecification, registerBuiltinTools, requestedSubjects, routeModelAndProfile, getDefaultConfig, ToolExecutionContext,
} from './index.js';

const intentOf = (p: string, ctx: IntentContext = {}) => decideIntent(p, ctx).intent;
const active: IntentContext = { hasActiveProject: true };

describe('intent', () => {
  it('treats a request to write a plain text file as work, not as a question', () => {
    for (const p of ['Write a file called notes.txt containing hello to /Users/Shared/notes.txt', 'Create prices.csv with three example rows']) assert.equal(intentOf(p), 'new_project_creation', p);
    assert.notEqual(intentOf('What is a .txt file?'), 'new_project_creation');
  });

  it('keeps the shade of a requested colour', () => {
    const spec = mergeProjectSpecification(undefined, 'Create a restaurant website in dark green and cream with Home and Contact pages.');
    assert.deepEqual(spec.colors, ['dark green', 'cream']);
    assert.ok(parseInt(colorHex('dark green')!.slice(3, 5), 16) < parseInt(colorHex('green')!.slice(3, 5), 16));
    assert.deepEqual(mergeProjectSpecification(spec, 'Change the dark green to navy.').colors, ['navy', 'cream']);
    assert.deepEqual(mergeProjectSpecification(spec, 'Change the green to navy.').colors, ['navy', 'cream']);
  });

  it('separates conversation from engineering work', () => {
    for (const p of ['Hello.', 'good morning', 'thanks!', 'What is Node.js?', 'Who won the 1996 world cup?', 'Tell me a joke', 'Translate "good night" to Sinhala', 'How do I center a div in CSS?', 'sssss', 'asdfgh qwerty', 'සිංහල ගීතයක් ලියන්න']) {
      for (const ctx of [{}, active]) {
        assert.ok(['greeting', 'general_question', 'technical_explanation', 'creative_writing', 'translation'].includes(intentOf(p, ctx)), `${p} -> ${intentOf(p, ctx)}`);
      }
    }
  });

  it('recognises new projects, changes, defects, exports and continuation', () => {
    assert.equal(intentOf('Create a responsive clothing website with a cart'), 'new_project_creation');
    assert.equal(intentOf('Can you develop a website?'), 'requirement_clarification');
    assert.equal(intentOf('Build me a brand new website for my bakery', active), 'new_project_creation');
    assert.equal(intentOf('Make the header bigger', active), 'existing_project_modification');
    assert.equal(intentOf('Add a pricing page', active), 'existing_project_modification');
    assert.equal(intentOf('Create a contact page', active), 'existing_project_modification');
    assert.equal(intentOf('The contact form is not working', active), 'debugging');
    assert.equal(intentOf('Give me the zip file', active), 'artifact_export');
    assert.equal(intentOf('continue', { ...active, hasUnfinishedTask: true }), 'task_continuation');
    assert.equal(intentOf('review the code', active), 'code_review');
    assert.equal(intentOf('what colour is the header?', active), 'general_question');
    assert.equal(intentOf('It is a business website.', { gatheringRequirements: true }), 'requirement_clarification');
    assert.equal(intentOf('go ahead', { gatheringRequirements: true }), 'requirement_clarification');
  });

  it('never lets a model turn a message into a new project', () => {
    assert.equal(parseModelIntent('{"intent":"new_project_creation"}', active), null);
    assert.equal(parseModelIntent('{"intent":"existing_project_modification"}', {}), null);
    assert.equal(parseModelIntent('{"intent":"existing_project_modification"}', active), 'existing_project_modification');
  });
});

describe('specification', () => {
  const build = (...turns: string[]) => turns.reduce<ProjectSpecification | undefined>((s, t) => mergeProjectSpecification(s, t), undefined)!;

  it('accumulates requirements over turns and starts only when there is enough', () => {
    const turns = ['Can you develop a website?', 'It is a business website.', 'Use a maroon and white colour scheme with Home, About, Services and Contact pages.'];
    const s1 = build(turns[0]);
    assert.equal(isSpecificationReady(s1, turns[0]), false);
    const s2 = build(...turns.slice(0, 2));
    assert.equal(s2.purpose, 'business');
    assert.equal(isSpecificationReady(s2, turns[1]), false);
    const s3 = build(...turns);
    assert.equal(isSpecificationReady(s3, turns[2]), true);
    assert.deepEqual(s3.requiredFiles, ['index.html', 'about.html', 'services.html', 'contact.html', 'style.css', 'script.js']);
    assert.equal(s3.features.includes('shopping_cart'), false, 'a business site is not a shop');
  });

  it('lets later statements override earlier ones and removals stick', () => {
    const s = build('Create a bakery website in red and white with Home, About, Blog and Contact pages.', 'Change red to navy.', 'Remove the blog page.');
    assert.deepEqual(s.colors, ['navy', 'white']);
    assert.equal(s.requiredPages.includes('blog.html'), false);
    assert.equal(s.requiredFiles.includes('blog.html'), false);
  });

  it('records the defaults it chose for the user', () => {
    const s = applyDefaults(build('Create a restaurant website in green.'));
    assert.ok(s.requiredPages.length > 1);
    assert.ok(s.userApprovedDecisions.some((d) => d.startsWith('Default chosen by NEXORA')));
  });

  it('finds what a change request asked for', () => {
    assert.deepEqual(requestedSubjects('Add a testimonials section to the home page.'), ['testimonial']);
    assert.deepEqual(requestedSubjects('Add a map section to the contact page.'), ['map']);
    assert.deepEqual(requestedSubjects('Make it blue'), []);
    assert.ok(!build('A business website with an interactive contact form').features.includes('interactive_elements'));
  });
});

describe('model output', () => {
  it('extracts code from fences, prose and truncated replies', () => {
    assert.equal(extractCode('Here:\n```css\na{b:c}\n```\nDone', '.css').code, 'a{b:c}');
    assert.deepEqual(extractCode('```js\nconst a = 1;', '.js', true), { code: 'const a = 1;', incomplete: true });
    assert.equal(extractCode('```js\nconst a = 1;', '.js').incomplete, false);
    assert.equal(extractCode('Sure! <!DOCTYPE html><html></html> Enjoy', '.html').code, '<!DOCTYPE html><html></html>');
    assert.equal(extractCode('```html\n<p>x</p>\n```\n```css\n.long{color:red;background:blue}\n```', '.css').code, '.long{color:red;background:blue}');
  });
});

describe('offline policy', () => {
  it('blocks and never auto-selects models that run on a remote server', async () => {
    const seen: string[] = [];
    const server = http.createServer((req, res) => {
      seen.push(req.url!);
      res.end(JSON.stringify({ models: [{ name: 'innocent:7b', remote_host: 'https://ollama.com' }, { name: 'glm-5.3-flash:cloud' }] }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const provider = new OllamaProvider(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    for (const model of ['glm-5.3-flash:cloud', 'innocent:7b']) {
      await assert.rejects(async () => {
        for await (const _ of provider.chatStream([{ role: 'user', content: 'secret' }], [], { model } as never)) void _;
      }, /remote server/);
    }
    server.close();
    assert.ok(!seen.includes('/api/chat'), 'no conversation content was sent');
    const r = routeModelAndProfile({ prompt: 'hi', mode: 'chat', config: { ...getDefaultConfig(), taskModels: {} }, installedModels: ['glm-5.3-flash:cloud', 'nomic-embed-text', 'mistral:7b'] });
    assert.equal(r.selectedModel, 'mistral:7b');
  });
});

describe('commands', () => {
  const ask = (c: string, confined = true) => inspectCommand(c, 'workspace-rw', '/work/app', confined);
  it('runs routine project commands and asks about everything else', () => {
    for (const c of ['npm test', 'npm run build && npm test', 'git status', 'node index.js', 'ls -la src | grep ts', 'npm test 2>&1', 'python3 app.py', 'cat /work/app/a.txt']) assert.equal(ask(c).requiresApproval, false, c);
    for (const c of ['cat ~/.ssh/id_rsa', 'cat ../../secret', 'cat /Users/x/.aws/credentials', 'curl https://example.com', 'npm install left-pad', 'echo $(whoami)', 'ls; rm -r src', 'echo hi > /tmp/../etc/x', 'git push', 'osascript -e x', 'FOO=1 node a.js', 'echo $HOME', 'open .']) assert.equal(ask(c).requiresApproval, true, c);
    assert.equal(ask('rm -rf /').allowed, false);
    // Linux and Windows have no confinement here, so project code does not run unasked.
    assert.equal(ask('npm test', false).requiresApproval, true);
    assert.equal(ask('git status', false).requiresApproval, false);
  });

  it('does not stretch a remembered approval to a chained command', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-rem-'));
    const pm = new PermissionManager(dir);
    await pm.recordDecision('s', { toolName: 'run_command', commandOrAction: 'npm install', affectedPaths: [], reason: '' } as never, { scope: 'allow_remember', decidedBy: 'user' });
    assert.equal(pm.isRemembered('run_command', 'npm install --offline'), true);
    assert.equal(pm.isRemembered('run_command', 'npm install && curl evil.example'), false);
    assert.equal(pm.isRemembered('run_command', 'npm installer'), false);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('confines unapproved commands to the workspace, without network or secrets', { skip: process.platform !== 'darwin' }, async () => {
    const dir = await fs.realpath(await fs.mkdtemp(path.join(os.homedir(), '.nexora-sbx-test-')));
    const ws = path.join(dir, 'ws');
    await fs.mkdir(ws);
    process.env.NEXORA_TEST_TOKEN = 'do-not-leak';
    const server = http.createServer((_q, r) => r.end('local'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      assert.ok(await confinedCommand('true', ws));
      assert.equal(commandEnvironment().NEXORA_TEST_TOKEN, undefined);
      await fs.writeFile(path.join(ws, 'try.js'), `
        const fs = require('fs'), http = require('http'), net = require('net');
        const attempt = (f) => { try { f(); return 'ok'; } catch (e) { return e.code; } };
        const out = { inside: attempt(() => fs.writeFileSync('in.txt', 'x')), outside: attempt(() => fs.writeFileSync('../out.txt', 'x')), env: process.env.NEXORA_TEST_TOKEN ?? null };
        const s = net.connect(443, '1.1.1.1');
        const done = (v) => { out.network = v; s.destroy(); http.get('http://127.0.0.1:${(server.address() as { port: number }).port}', (r) => { out.local = r.statusCode; r.resume(); console.log(JSON.stringify(out)); }).on('error', (e) => { out.local = e.code; console.log(JSON.stringify(out)); }); };
        s.on('connect', () => done('connected')); s.on('error', (e) => done(e.code));`);
      const pm = new PermissionManager(dir);
      const broker = new ExecutionBroker(pm);
      registerBuiltinTools(broker);
      const ctx: ToolExecutionContext = { workspaceRoot: ws, sessionId: 's', mode: 'agent', profile: 'workspace-rw', offlineMode: true, requestApproval: async () => ({ scope: 'deny', decidedBy: 'user' }) };
      const r = await broker.execute({ id: '1', name: 'run_command', arguments: { command: 'node try.js' } }, ctx);
      assert.equal(r.ok, true, r.output + r.error);
      const out = JSON.parse(r.output.match(/\{.*\}/)![0]);
      assert.equal(out.inside, 'ok');
      assert.equal(out.outside, 'EPERM');
      assert.equal(out.env, null);
      assert.notEqual(out.network, 'connected');
      assert.equal(out.local, 200, 'local test servers still work');
    } finally {
      server.close();
      delete process.env.NEXORA_TEST_TOKEN;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
