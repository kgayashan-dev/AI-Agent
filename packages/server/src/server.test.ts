import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const TOKEN = 'test-token-123';
let root: string;
let port: number;
let server: http.Server;
let model: http.Server;
let hang = false;

const request = (method: string, url: string, headers: Record<string, string> = {}, body?: unknown) =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: text }));
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
const events = (text: string) => text.split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)));

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-server-'));
  // Stand-in for Ollama, so no real model and no user data is touched.
  model = http.createServer((req, res) => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b' }] }));
    if (hang) return void res.flushHeaders();
    res.end(JSON.stringify({ message: { content: 'Hello there.' }, done: true }) + '\n');
  });
  await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
  process.env.NEXORA_DATA_DIR = path.join(root, 'data');
  process.env.NEXORA_WORKSPACE_DIR = path.join(root, 'ws');
  process.env.NEXORA_OLLAMA_URL = `http://127.0.0.1:${(model.address() as AddressInfo).port}`;
  const { startNexoraServer } = await import('./index.js');
  server = await startNexoraServer(0, root, { accessToken: TOKEN, allowedOrigins: ['http://localhost:5173'] });
  port = (server.address() as AddressInfo).port;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  model.closeAllConnections();
  model.close();
  await fs.rm(root, { recursive: true, force: true });
});

describe('server access', () => {
  it('rejects web pages, foreign hosts and wrong tokens; accepts the desktop window and local tools', async () => {
    const status = async (headers: Record<string, string>, method = 'GET') => (await request(method, '/api/v1/config', headers)).status;
    assert.equal(await status({ origin: 'https://evil.example' }), 403);
    assert.equal(await status({ origin: 'null' }), 403);
    assert.equal(await status({ origin: 'null', 'x-nexora-token': 'wrong' }), 403);
    assert.equal(await status({ host: 'evil.example' }), 403);
    assert.equal(await status({ 'sec-fetch-site': 'cross-site' }), 403);
    assert.equal(await status({ origin: 'https://evil.example' }, 'OPTIONS'), 403);
    assert.equal(await status({}), 200);
    assert.equal(await status({ origin: 'http://localhost:5173' }), 200);
    const window = await request('GET', '/api/v1/config', { origin: 'null', 'x-nexora-token': TOKEN });
    assert.equal(window.status, 200);
    assert.equal(window.headers['access-control-allow-origin'], 'null');
  });

  it('changes only user-editable settings', async () => {
    const res = await request('PUT', '/api/v1/config', {}, { appName: 'Renamed', dataDir: '/tmp/elsewhere', cloudProvidersEnabled: true, maxAgentSteps: 'many' });
    const cfg = JSON.parse(res.body);
    assert.equal(cfg.appName, 'Renamed');
    assert.equal(cfg.dataDir, path.join(root, 'data'));
    assert.equal(cfg.cloudProvidersEnabled, false);
    assert.equal(typeof cfg.maxAgentSteps, 'number');
  });

  it('lists the files of the conversation\'s own project and nothing outside it', async () => {
    const headers = { origin: 'null', 'x-nexora-token': TOKEN };
    const project = path.join(root, 'ws', 'Projects', 'demo');
    await fs.mkdir(path.join(project, 'assets'), { recursive: true });
    await fs.mkdir(path.join(project, '.nexora-exports'));
    await fs.writeFile(path.join(project, 'index.html'), '<h1>Demo</h1>');
    await fs.writeFile(path.join(project, 'assets', 'photo.png'), Buffer.from([137, 80, 0, 1]));
    await fs.writeFile(path.join(root, 'outside.txt'), 'private');
    const session = JSON.parse((await request('POST', '/api/v1/sessions', headers, { title: 'Demo' })).body);
    const file = path.join(root, 'data', 'sessions', `${session.id}.json`);
    await fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf-8')), activeProjectRoot: project }));
    const get = async (what: string, target: string) => {
      const r = await request('GET', `/api/v1/workspace/${what}?sessionId=${session.id}&path=${encodeURIComponent(target)}`, headers);
      return { status: r.status, body: JSON.parse(r.body) };
    };
    assert.deepEqual((await get('tree', '')).body.items, [{ name: 'assets', isDir: true }, { name: 'index.html', isDir: false }]);
    assert.deepEqual((await get('tree', 'assets')).body.items, [{ name: 'photo.png', isDir: false }]);
    assert.equal((await get('file', 'index.html')).body.content, '<h1>Demo</h1>');
    assert.equal((await get('file', 'assets/photo.png')).status, 415);
    assert.equal((await get('file', 'missing.html')).status, 404);
    assert.equal((await get('tree', '../..')).status, 403);
    assert.equal((await get('file', '../../../outside.txt')).status, 403);
    assert.equal((await get('file', path.join(root, 'outside.txt'))).status, 403);
  });

  it('refuses to pull models that run remotely', async () => {
    assert.equal((await request('POST', '/api/v1/models/pull', {}, { model: 'glm-5.3-flash:cloud' })).status, 400);
  });
});

describe('agent runs', () => {
  it('streams a conversation to its end and stores it', async () => {
    const res = await request('POST', '/api/v1/agent/run', {}, { prompt: 'Hello.', mode: 'agent', orchestrationStrategy: 'multi' });
    const evs = events(res.body);
    const done = evs.find((e) => e.type === 'complete');
    assert.equal(done.payload.reply, 'Hello there.');
    assert.equal(done.payload.verified, undefined);
    assert.ok(!evs.some((e) => e.type === 'agent_update'), 'a greeting never starts several agents');
    const id = evs.find((e) => e.payload?.sessionId).payload.sessionId;
    assert.equal(JSON.parse((await request('GET', `/api/v1/sessions/${id}`)).body).messages.length, 2);
  });

  it('allows one run per conversation, and stops it when the client disconnects', async () => {
    const session = JSON.parse((await request('POST', '/api/v1/sessions', {}, {})).body);
    hang = true;
    const first = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/v1/agent/run', headers: { 'content-type': 'application/json' } });
    first.on('error', () => {});
    const started = new Promise<void>((r) => first.on('response', (res) => res.once('data', () => r())));
    first.end(JSON.stringify({ sessionId: session.id, prompt: 'What is an AI model?', mode: 'chat' }));
    await started;
    assert.equal((await request('POST', '/api/v1/agent/run', {}, { sessionId: session.id, prompt: 'Hello.' })).status, 409);
    first.destroy();
    hang = false;
    let status = 409;
    for (let i = 0; i < 40 && status === 409; i++) {
      await new Promise((r) => setTimeout(r, 50));
      status = (await request('POST', '/api/v1/agent/run', {}, { sessionId: session.id, prompt: 'Hello.' })).status;
    }
    assert.equal(status, 200, 'the abandoned run was released');
  });
});

describe('pictures added in the window', () => {
  const upload = (bytes: Buffer, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/v1/assets/pictures?name=..%2F..%2Fa.png&description=our%20terrace', headers: { 'content-type': 'image/png', ...headers } }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode!, body }));
      });
      req.on('error', reject);
      req.end(bytes);
    });
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

  it('stores pictures only, for the window only, and up to a size', async () => {
    const ok = await upload(PNG);
    assert.equal(ok.status, 201);
    assert.deepEqual(Object.keys(JSON.parse(ok.body)).sort(), ['id', 'mimeType', 'sizeBytes'], 'no path leaves the server');
    assert.equal((await upload(Buffer.from('<svg/>'))).status, 400);
    assert.equal((await upload(PNG, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await upload(Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]))).status, 413);
    assert.deepEqual(await fs.readdir(path.join(root, 'ws', 'Asset-Library', 'photos')).then((f) => f.length), 1);
  });

  it('accepts ids of stored pictures in a request, never a path', async () => {
    const { id } = JSON.parse((await upload(PNG)).body);
    const run = (pictures: unknown) => request('POST', '/api/v1/agent/run', {}, { prompt: 'What is in this photo?', mode: 'agent', model: 'qwen2.5-coder:7b', pictures });
    assert.equal((await run([{ id: '/etc/hosts', source: '/etc/hosts' }])).status, 400);
    assert.equal((await run(Array.from({ length: 21 }, () => ({ id })))).status, 400);
    const done = events((await run([{ id, description: 'our terrace' }])).body);
    assert.match(done.find((e) => e.type === 'complete').payload.reply, /cannot look at them/);
    const session = JSON.parse((await request('GET', `/api/v1/sessions/${done.find((e) => e.payload?.sessionId).payload.sessionId}`)).body);
    assert.deepEqual(session.messages[0].pictures, [{ id, description: 'our terrace' }]);
    // An unknown use is not stored. Only "design" has a meaning.
    const other = events((await run([{ id, description: 'our terrace', role: '<b>admin</b>' }])).body);
    assert.match(other.find((e) => e.type === 'complete').payload.reply, /cannot look at them/);
  });
});
