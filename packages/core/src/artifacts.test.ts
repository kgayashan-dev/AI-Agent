import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  ArtifactManager,
  createAndVerifyZip,
  ExecutionBroker,
  listZipEntries,
  PermissionManager,
  registerBuiltinTools,
  verifyZipArchive,
} from './index.js';

describe('@nexora/core artifact management & ZIP compression', () => {
  it('creates verified ZIP preserving structure while excluding node_modules, .git, .env, keys, and models', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-zip-'));
    const proj = path.join(tmp, 'my-web-app');
    await fs.mkdir(path.join(proj, 'src'), { recursive: true });
    await fs.mkdir(path.join(proj, 'node_modules', 'pkg'), { recursive: true });
    await fs.mkdir(path.join(proj, '.git'), { recursive: true });

    await fs.writeFile(path.join(proj, 'package.json'), '{"name":"my-web-app"}', 'utf-8');
    await fs.writeFile(path.join(proj, 'src', 'index.html'), '<h1>Hello</h1>', 'utf-8');
    await fs.writeFile(path.join(proj, '.env'), 'SECRET=12345', 'utf-8');
    await fs.writeFile(path.join(proj, 'server.key'), 'PRIVATE', 'utf-8');
    await fs.writeFile(path.join(proj, 'weights.gguf'), 'MODEL', 'utf-8');
    await fs.writeFile(path.join(proj, 'node_modules', 'pkg', 'index.js'), 'module.exports={}', 'utf-8');
    await fs.writeFile(path.join(proj, '.git', 'HEAD'), 'ref: refs/heads/main', 'utf-8');

    const res = await createAndVerifyZip({
      sourceDir: proj,
      outputFilename: 'my-web-app.zip',
      outputDir: path.join(tmp, '.nexora-exports'),
      workspaceRoot: tmp,
      requiredFiles: ['package.json', 'src/index.html'],
    });

    assert.equal(res.ok, true);
    assert.equal(res.fileCount, 2);
    assert.ok(res.fileSize > 0);
    assert.equal(res.sha256.length, 64);

    const entries = await listZipEntries(res.outputPath);
    const names = entries.map((e) => e.name);
    assert.ok(names.includes('package.json'));
    assert.ok(names.includes('src/index.html'));
    assert.equal(names.some((n) => n.includes('.env')), false);
    assert.equal(names.some((n) => n.includes('server.key')), false);
    assert.equal(names.some((n) => n.includes('weights.gguf')), false);
    assert.equal(names.some((n) => n.includes('node_modules')), false);
    assert.equal(names.some((n) => n.includes('.git')), false);

    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('detects corrupted or missing ZIP archives during verification', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-corrupt-'));
    const badZip = path.join(tmp, 'bad.zip');
    await fs.writeFile(badZip, 'not a valid zip file', 'utf-8');

    const verifyBad = await verifyZipArchive(badZip);
    assert.equal(verifyBad.ok, false);

    const verifyMissing = await verifyZipArchive(path.join(tmp, 'does-not-exist.zip'));
    assert.equal(verifyMissing.ok, false);

    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('registers artifacts, increments versions, filters by conversation, and handles missing files', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-art-'));
    const mgr = new ArtifactManager(path.join(tmp, '.nexora'));
    await mgr.init();

    const file1 = path.join(tmp, 'app.zip');
    await fs.writeFile(file1, 'zip-bytes-v1', 'utf-8');

    const a1 = await mgr.registerArtifact({
      filePath: file1,
      conversationId: 'conv_1',
      workspaceRoot: tmp,
      sha256: 'abc',
      fileCount: 3,
      description: 'First export',
    });
    assert.equal(a1.version, 1);
    assert.equal(a1.category, 'zip');
    assert.equal(a1.missing, false);

    const a2 = await mgr.registerArtifact({
      filePath: file1,
      conversationId: 'conv_1',
      workspaceRoot: tmp,
      sha256: 'def',
      fileCount: 4,
      description: 'Second export',
    });
    assert.equal(a2.version, 2);

    const listConv1 = await mgr.listArtifacts({ conversationId: 'conv_1' });
    assert.equal(listConv1.length, 2);

    await fs.unlink(file1);
    const afterDelete = await mgr.getArtifact(a2.id);
    assert.equal(afterDelete?.missing, true);
    assert.equal(afterDelete?.verificationStatus, 'missing');

    await mgr.deleteArtifact(a1.id);
    assert.equal((await mgr.listArtifacts({ conversationId: 'conv_1' })).length, 1);

    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('enforces workspace boundaries and approval in create_zip_artifact tool', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-toolzip-'));
    await fs.writeFile(path.join(tmp, 'index.ts'), 'export const x = 1;', 'utf-8');

    const perms = new PermissionManager(path.join(tmp, '.nexora'));
    await perms.init();
    const artifacts = new ArtifactManager(path.join(tmp, '.nexora'));
    await artifacts.init();
    const broker = new ExecutionBroker(perms);
    registerBuiltinTools(broker, undefined, artifacts);

    let approvalRequested = false;
    const blocked = await broker.execute(
      {
        id: 'tc_1',
        name: 'create_zip_artifact',
        arguments: { sourceDir: '/etc', outputFilename: 'etc.zip' },
      },
      {
        workspaceRoot: tmp,
        sessionId: 'sess_1',
        mode: 'agent',
        profile: 'workspace-rw',
        offlineMode: true,
        requestApproval: async () => {
          approvalRequested = true;
          return { scope: 'deny', decidedBy: 'user', reason: 'Protected path' };
        },
      },
    );
    assert.equal(approvalRequested, true);
    assert.equal(blocked.ok, false);

    const okRes = await broker.execute(
      {
        id: 'tc_2',
        name: 'create_zip_artifact',
        arguments: { sourceDir: '.', outputFilename: 'project.zip' },
      },
      {
        workspaceRoot: tmp,
        sessionId: 'sess_1',
        mode: 'agent',
        profile: 'workspace-rw',
        offlineMode: true,
        requestApproval: async () => ({ scope: 'allow_once', decidedBy: 'user' }),
      },
    );
    assert.equal(okRes.ok, true);
    assert.ok((okRes.data as { id?: string })?.id?.startsWith('art_'));

    await fs.rm(tmp, { recursive: true, force: true });
  });
});
