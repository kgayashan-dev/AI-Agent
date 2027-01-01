import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runWebsiteBrowserQa } from './index.js';
import { harness, ownBox, para, png, read, roots, siteModel } from './testing/harness.js';

const BUILD = 'Create a business website in maroon and white with Home, About, Services and Contact pages and a contact form, as a ZIP.';

describe('how pages look', () => {
  const site = async (body: string, css = '', header = '') => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-look-'));
    roots.push(root);
    await fs.writeFile(path.join(root, 'photo.png'), png(200, 100));
    await fs.writeFile(path.join(root, 'index.html'), `<!DOCTYPE html><html><head><title>T</title><style>body{margin:0;font:16px/1.5 sans-serif;color:#222}main{padding:20px}button{font:inherit;padding:10px 20px;background:#036;color:#fff;border:0}h1{font-size:40px}${css}</style></head><body>${header}<main><h1>Title</h1><p>${para}</p>${body}</main></body></html>`);
    const report = await runWebsiteBrowserQa(root, undefined, { pages: ['index.html'] });
    return { kinds: [...new Set(report.appearance?.map((f) => f.kind))].sort(), report };
  };

  it('finds what a visitor would notice, and nothing on a sound page', async () => {
    const cases: Array<[string, string, string[]]> = [
      ['<form><input type="email" aria-label="Email" style="height:30px"></form><details><summary>Question</summary><p>An answer that is closed.</p></details><p>After it.</p><img src="photo.png" alt="Photo" width="200" height="100">', '', []],
      ['<p style="margin-left:-20px">At the very edge</p>', '', ['edge']],
      ['<p style="color:#999">Pale grey words</p>', '', ['faint_text']],
      ['<p style="font-size:10px">Tiny words here</p>', '', ['small_text']],
      ['<p style="margin-bottom:-34px">First of two lines</p><p>Second of two lines</p>', '', ['overlap']],
      ['<button onclick="this.textContent=\'Done\'" style="padding:0;font-size:13px;line-height:1">Low</button>', '', ['small_control']],
      ['<button onclick="this.textContent=\'Done\'" style="background:none;color:#222">Subscribe</button>', '', ['plain_button']],
      ['<img src="photo.png" alt="Photo" style="width:200px;height:200px">', '', ['distorted_picture']],
      ['<img src="photo.png" alt="Photo" style="width:360px;height:180px">', '', ['blurred_picture']],
      ['<p><a href="index.html">A plain link</a></p>', '', ['unstyled_links']],
      ['', 'h1{font-size:18px}', ['flat_heading']],
    ];
    const seen = await Promise.all(cases.map(([body, css]) => site(body, css)));
    cases.forEach(([body, css, expected], i) => assert.deepEqual(seen[i].kinds, expected, body || css));
    const named = await site('', '', '<header><h1 style="font-size:20px">Site name</h1><nav><a href="index.html">Home</a></nav></header>');
    assert.ok(!named.kinds.includes('flat_heading'), 'a site name in the header is not the heading of the page');
    assert.equal(seen[2].report.checks.find((c) => c.id === 'readable_text')?.status, 'passed', 'a remark about the look is no failed test');
  });

  const ugly = '.promise-box { font-size: 9px; }';
  const build = (fix: string) => harness(siteModel((p) => {
    if (p.startsWith('Write the main content of the "About"')) return ownBox();
    if (p.startsWith('Write extra CSS rules')) return `\`\`\`css\n${ugly}\n\`\`\``;
    if (p.startsWith('Fix style.css')) return `\`\`\`css\n${fix}\n\`\`\``;
    return undefined;
  }));

  it('corrects a new site once and keeps the correction when it helps', async () => {
    const h = await build('.promise-box { font-size: 16px; }');
    const r = await h.say(BUILD);
    assert.equal(r.verified, true, r.reply);
    assert.match(h.prompts.find((p) => p.startsWith('Fix style.css'))!, /about\.html: text is smaller than 12 pixels/);
    assert.match(await read(h, 'style.css'), /\.promise-box \{ font-size: 16px; \}/);
    assert.match(r.reply, /Nothing stood out/);
  });

  it('puts the tested version back when the correction does not help, and says what is left', async () => {
    const h = await build('.promise-box { font-size: 8px; }');
    const r = await h.say(BUILD);
    assert.equal(r.verified, true, r.reply);
    assert.equal(h.prompts.filter((p) => p.startsWith('Fix style.css')).length, 1);
    assert.match(await read(h, 'style.css'), /font-size: 9px/);
    assert.match(r.reply, /may look wrong:\n- about\.html: text is smaller than 12 pixels/);
    // The stored picture shows the version that was kept, not the rejected attempt.
    const project = h.session.activeProjectRoot!;
    const qa = path.join(project, '.nexora-exports', 'qa');
    const [run, ...others] = await fs.readdir(qa);
    assert.deepEqual(others, []);
    const again = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-shot-'));
    roots.push(again);
    await runWebsiteBrowserQa(project, again, { pages: ['about.html'] });
    assert.ok((await fs.readFile(path.join(qa, run, 'about-desktop.png'))).equals(await fs.readFile(path.join(again, 'about-desktop.png'))));
  });
});
