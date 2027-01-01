import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BrowserQaReport, hashZipEntries, OrchestratorResult } from './index.js';
import { harness, Harness, ownBox, projectsIn, read, siteModel, TEST_B, toolsUsed } from './testing/harness.js';

describe('B, D, G: one website through its whole life', () => {
  let h: Harness;
  let root: string;
  let firstZip: { id: string; filePath: string };
  before(async () => {
    h = await harness(siteModel());
  });

  it('B: four turns become one specification, one project and one verified archive', async () => {
    const statuses: Array<string | undefined> = [];
    let last!: OrchestratorResult;
    for (const p of TEST_B) {
      last = await h.say(p);
      statuses.push(last.taskStatus);
      if (last.taskStatus === 'awaiting_clarification') assert.deepEqual(await projectsIn(h), [], 'no folder while requirements are open');
    }
    assert.equal(statuses[0], 'awaiting_clarification');
    assert.equal(last.taskStatus, 'completed', last.reply);
    assert.equal((await projectsIn(h)).length, 1);
    root = h.session.activeProjectRoot!;
    const spec = h.session.projectSpec!;
    assert.deepEqual(spec.requiredPages, ['index.html', 'about.html', 'services.html', 'contact.html']);
    assert.deepEqual(spec.colors, ['maroon', 'white']);
    assert.ok(spec.features.includes('contact_form'));
    for (const p of TEST_B) assert.ok(spec.statements.includes(p), `requirement kept verbatim: ${p}`);

    const zip = last.artifactsCreated[0];
    firstZip = zip;
    assert.equal(zip.artifactState, 'current');
    const packed = await hashZipEntries(zip.filePath);
    for (const f of [...spec.requiredFiles]) {
      assert.equal(packed.get(f), crypto.createHash('sha256').update(await fs.readFile(path.join(root, f))).digest('hex'), f);
    }
    assert.ok(![...packed.keys()].some((f) => f.endsWith('.zip') || f.startsWith('.')));
    assert.ok(last.requirementMatrix!.items.every((i) => i.status === 'verified'), JSON.stringify(last.requirementMatrix!.items.filter((i) => i.status !== 'verified')));
    assert.doesNotMatch(last.reply, /Great! The website/);
  });

  it('does not attach the old archive to an unrelated message', async () => {
    const r = await h.say('sssss');
    assert.equal(r.taskStatus, undefined);
    assert.deepEqual(r.artifactsCreated, []);
    assert.deepEqual(toolsUsed(h), []);
    assert.ok(!h.events.some((e) => e.type === 'artifact'));
  });

  it('G: conversation, specification, project and artifacts survive a restart', async () => {
    const again = await h.restart();
    assert.equal(again.session.messages.length, h.session.messages.length);
    assert.equal(again.session.activeProjectRoot, root);
    assert.deepEqual(again.session.projectSpec, h.session.projectSpec);
    const arts = await again.artifacts.listArtifacts({ conversationId: again.session.id });
    assert.equal(arts.filter((a) => a.artifactState === 'current').length, 1);
    assert.ok(arts.every((a) => a.missing === false));
    h = again;
  });

  it('D: a later request edits the same project, keeps what worked and ships a new archive', async () => {
    const before = { about: await read(h, 'about.html'), contact: await read(h, 'contact.html') };
    const change = 'Add a testimonials section to the home page.';
    const next = await h.restart(siteModel((prompt) => {
      if (!prompt.startsWith('Update ')) return undefined;
      const current = prompt.slice(prompt.lastIndexOf('<untrusted_data')).replace(/^<untrusted_data[^>]*>\n/, '').replace(/\n<\/untrusted_data>[\s\S]*$/, '');
      if (prompt.startsWith('Update index.html')) return '```html\n' + current.replace('</main>', `<section class="testimonials"><h2>Testimonials</h2><p>"They doubled our revenue in a year." Nimal, Lake Tea</p></section></main>`) + '\n```';
      return '```css\n.testimonials { background: #f7eeee; }\n```';
    }));
    const r = await next.say(change);
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.equal(next.session.activeProjectRoot, root);
    assert.equal((await projectsIn(next)).length, 1);
    assert.match(await read(next, 'index.html'), /testimonials/);
    assert.match(r.reply, /quotes or figures .* made-up examples/);
    assert.equal(await read(next, 'about.html'), before.about);
    assert.equal(await read(next, 'contact.html'), before.contact);
    const zip = r.artifactsCreated[0];
    assert.notEqual(zip.id, firstZip.id);
    assert.equal((await hashZipEntries(zip.filePath)).get('index.html'), crypto.createHash('sha256').update(await read(next, 'index.html')).digest('hex'));
    const all = await next.artifacts.listArtifacts({ conversationId: next.session.id });
    assert.deepEqual(all.filter((a) => a.artifactState === 'current').map((a) => a.id), [zip.id]);
    h = next;
  });

  it('D: the project is recognised when its folder is opened in a new conversation', async () => {
    const other = await h.memory.createSession(root, 'New Chat');
    const r = await h.say('Change the colour scheme to navy and white.', { session: other });
    assert.equal(other.activeProjectRoot, root, r.reply);
    assert.deepEqual(other.projectSpec?.colors, ['navy', 'white']);
    assert.equal(r.taskStatus, 'completed', r.reply);
    const css = await fs.readFile(path.join(root, 'style.css'), 'utf-8');
    assert.match(css, /--primary: #0b1f3a;/);
    assert.doesNotMatch(css, /#800000/);
    assert.ok(!h.prompts.some((p) => /navy/.test(p) && p.startsWith('Update ')), 'colours are design settings and need no model call');
    const pictures = await fs.readdir(path.join(root, 'assets', 'images'));
    assert.ok(pictures.length > 0);
    for (const f of pictures) assert.doesNotMatch(await fs.readFile(path.join(root, 'assets', 'images', f), 'utf-8'), /#800000/, `${f} follows the new colours`);
    assert.equal((await projectsIn(h)).length, 1);
  });

  it('D: "another form on the home page" is a new request although the site already has a form', async () => {
    const lazy = await h.restart(siteModel((p) => (p.startsWith('Update ') ? 'I have added it.' : undefined)));
    const r = await lazy.say('Add another contact form to the home page.');
    assert.equal(r.taskStatus, 'incomplete', r.reply);
    assert.deepEqual(r.artifactsCreated, []);
  });

  it('D: filler text from an older version is mentioned, not rewritten', async () => {
    const file = path.join(root, 'about.html');
    await fs.writeFile(file, (await fs.readFile(file, 'utf-8')).replace('</main>', '<section><h2>Service 1</h2><p>Kept as it was.</p></section></main>'));
    const old = await fs.readFile(file, 'utf-8');
    const next = await h.restart(siteModel((prompt) => {
      if (!prompt.startsWith('Update ')) return undefined;
      const current = prompt.slice(prompt.lastIndexOf('<untrusted_data')).replace(/^<untrusted_data[^>]*>\n/, '').replace(/\n<\/untrusted_data>[\s\S]*$/, '');
      return prompt.startsWith('Update services.html') ? '```html\n' + current.replace('</main>', '<section class="pricing"><h2>Pricing</h2><p class="price-note">Plans start at 90 dollars a month.</p></section></main>') + '\n```' : '```css\n.price-note { padding: 32px; }\n```';
    }));
    const home = await fs.readFile(path.join(root, 'index.html'), 'utf-8');
    const r = await next.say('Add a pricing section to the services page.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.equal(await fs.readFile(file, 'utf-8'), old);
    assert.match(await fs.readFile(path.join(root, 'services.html'), 'utf-8'), /class="pricing"/, 'the page named in the request changes');
    assert.equal(await fs.readFile(path.join(root, 'index.html'), 'utf-8'), home, 'the home page does not');
    assert.match(await fs.readFile(path.join(root, 'style.css'), 'utf-8'), /\.price-note \{ padding: 32px; \}/);
    assert.match(r.reply, /filler text from before[\s\S]*about\.html[\s\S]*"Service 1"/);
  });

  it('D: a change that destroys content is refused and the working site is restored', async () => {
    const intact = await read(h, 'contact.html');
    const bad = await h.restart(siteModel((prompt) => (prompt.startsWith('Update ') || prompt.startsWith('Fix ') ? '```html\n<!DOCTYPE html><html><body><main><h1>Contact</h1></main></body></html>\n```' : undefined)));
    const r = await bad.say('Add a map section to the contact page.');
    assert.equal(r.taskStatus, 'incomplete');
    assert.equal(r.verified, false);
    assert.deepEqual(r.artifactsCreated, []);
    assert.equal(await read(bad, 'contact.html'), intact);
    assert.match(r.reply, /could not complete/);
  });
});

describe('repairs', () => {
  const REQUEST = 'Create a business website in maroon and white with Home, About, Services and Contact pages and a contact form.';

  it('says that results of a calculator were not checked', async () => {
    const calculator = '```html\n<!DOCTYPE html><html lang="en"><head><title>Tip</title><style>body{font-family:sans-serif;color:#222;background:#fff}</style></head><body><main><h1>Tip calculator</h1><label for="bill">Bill</label><input id="bill" type="number"><button id="go" type="button">Work out tip</button><p id="out"></p></main><script>document.getElementById("go").addEventListener("click",()=>{document.getElementById("out").textContent="Tip: "+(Number(document.getElementById("bill").value)*0.1).toFixed(2);});</script></body></html>\n```';
    const h = await harness(siteModel((prompt) => (prompt.startsWith('Write the complete self-contained file') ? calculator : undefined)));
    const r = await h.say('Create a small tip calculator page in one HTML file called tip.html.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.match(r.reply, /did not check whether the results they give are correct/);
    assert.match(r.reply, /\(1 file, /);
  });

  it('shows the phone menu although the stylesheet hides its button', async () => {
    const h = await harness(siteModel((prompt) => (prompt.startsWith('Write extra CSS rules') ? '```css\n.menu-toggle{visibility:hidden}\n.site-nav:not(.open){opacity:0}\n.hero h1{text-transform:uppercase}\n```' : undefined)));
    const r = await h.say(`${REQUEST} The main heading should be uppercase.`);
    assert.match(await read(h, 'style.css'), /visibility: ?hidden[\s\S]*uppercase/, 'the harmful rule is really in the file');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.equal(h.prompts.filter((p) => /^(?:Fix|Repair|Correct)/.test(p)).length, 0, 'no model call was needed');
  });

  it('sends a menu that cannot be seen to the stylesheet, and tests its own last fix', async () => {
    let call = 0;
    const failures: Array<[string, string]> = [
      ['mobile_navigation', 'index.html'], ['buttons', 'index.html'],
      ['page_content', 'index.html'], ['page_content', 'about.html'], ['page_content', 'services.html'], ['page_content', 'contact.html'],
    ];
    const qa = async (): Promise<BrowserQaReport> => {
      const fail = failures[call++];
      const base = { status: 'failed', available: true, passed: false, executed: true, consoleErrors: [], failures: [], brokenImages: [], emptySections: [], screenshots: [], notes: '', mobileOverflow: false, durationMs: 1 };
      if (fail) return { ...base, checks: [{ id: fail[0], page: fail[1], status: 'failed', detail: `problem ${call}` }] } as unknown as BrowserQaReport;
      if (call <= failures.length + 2) return { ...base, checks: [{ id: 'readable_text', page: 'index.html', status: 'failed', detail: 'hero' }], contrastFixes: [{ selector: `section.hero h${call}`, color: '#ffffff' }] } as unknown as BrowserQaReport;
      return { ...base, status: 'passed', passed: true, checks: [] } as unknown as BrowserQaReport;
    };
    // A repair that returns the file as it is: valid, but no help.
    const same = (prompt: string) => {
      const file = prompt.match(/^(?:Fix|Repair|Correct)\S* .*?([\w-]+\.(html|css|js))/);
      if (file?.[2] === 'css') return '```css\n.hero { letter-spacing: 0; }\n```';
      const body = file && prompt.match(new RegExp(`<untrusted_data[^>]*file:${file[1]}[^>]*>\\n([\\s\\S]*?)\\n</untrusted_data>`));
      return body ? `\`\`\`${file[2]}\n${body[1]}\n\`\`\`` : undefined;
    };
    const h = await harness(siteModel(same), undefined, qa);
    await h.say(REQUEST);
    const corrections = h.events.map((e) => JSON.stringify(e)).filter((e) => /"correcting"/.test(e));
    assert.match(corrections.find((e) => /problem 1/.test(e)) ?? '', /Correcting style\.css/);
    assert.equal(call, failures.length + 3, 'the colour fix in the last round is followed by a test');
  });
});
