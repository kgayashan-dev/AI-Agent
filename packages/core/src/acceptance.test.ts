import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { detectIncompleteImplementations, FEATURE_CONTRACTS, mergeProjectSpecification, normalizeHtml, planSite, runWebsiteBrowserQa } from './index.js';
import { FORM, harness, ownBox, page, para, projectsIn, roots, siteModel, toolsUsed } from './testing/harness.js';

describe('A: ordinary conversation', () => {
  it('answers without tools, projects, plans or completion claims', async () => {
    const h = await harness('Happy to help.');
    for (const p of ['Hello.', 'What is an AI model?', 'What does Opus mean?', 'Write a short poem about rain.', 'Explain Node.js.', 'thanks', 'What is the capital of France?']) {
      const r = await h.say(p);
      assert.equal(r.reply, 'Happy to help.', p);
      assert.equal(r.taskStatus, undefined, p);
      assert.equal(r.verified, undefined, `${p}: conversation is not "verified"`);
      assert.deepEqual(toolsUsed(h), [], p);
      assert.ok(!h.events.some((e) => e.type === 'plan' || e.type === 'artifact'), p);
    }
    assert.deepEqual(await projectsIn(h), []);
    assert.equal(h.session.projectSpec, undefined);
  });
});

describe('C: small self-contained app', () => {
  it('delivers one working, browser-tested HTML file', async () => {
    const js = FEATURE_CONTRACTS.todo_list!.js;
    const html = `\`\`\`html\n<!DOCTYPE html><html lang="en"><head><title>Tasks</title><style>body{font-family:sans-serif;margin:0;padding:16px;color:#222}main{max-width:480px;margin:auto}</style></head><body><main><h1>My tasks</h1><p>Write down what you need to do today and tick it off.</p><form id="todo-form"><input id="todo-input" type="text" aria-label="New task"><button type="submit" id="add-btn">Add</button></form><ul id="todo-list"></ul></main><script>${js}</script></body></html>\n\`\`\``;
    const h = await harness((p) => (p.startsWith('Write the complete self-contained file') ? html : 'ok'));
    const r = await h.say('Create a single self-contained to-do list app in one HTML file called todo.html.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.deepEqual((await fs.readdir(h.session.activeProjectRoot!)).filter((f) => !f.startsWith('.')), ['todo.html']);
    assert.equal(r.artifactsCreated[0].filename, 'todo.html');
    assert.ok(r.requirementMatrix!.items.some((i) => i.id === 'REQ-TODO' && i.status === 'verified'));
  });
});

describe('E: a model that only draws pictures', () => {
  it('is never reported as a finished website and gets no archive', async () => {
    const h = await harness('Great! The website is now complete and verified. <nexora_action>{"tool":"create_zip_artifact","arguments":{"outputFilename":"website.zip"}}</nexora_action>');
    const r = await h.say('Build a business website with Home and About pages in maroon and white, delivered as a ZIP.');
    assert.equal(r.taskStatus, 'incomplete');
    assert.equal(r.verified, false);
    assert.deepEqual(r.artifactsCreated, []);
    assert.deepEqual(await h.artifacts.listArtifacts(), []);
    assert.match(r.reply, /not finished/);
    assert.doesNotMatch(r.reply, /complete and verified/);
    const record = await h.projects.load(h.session.activeProjectId!);
    assert.equal(record!.tasks!.at(-1)!.status, 'incomplete');
    assert.ok(record!.tasks!.at(-1)!.remaining.length > 0);
  });
});

describe('cancellation and recovery', { concurrency: true }, () => {
  it('keeps finished files, records the task as cancelled and resumes without redoing them', async () => {
    const abort = new AbortController();
    const h = await harness(siteModel((p) => {
      if (p.startsWith('Write the main content of the "About"')) abort.abort();
      return undefined;
    }));
    const r = await h.say('Build a business website in maroon and white with Home, About and Contact pages.', { signal: abort.signal });
    assert.equal(r.taskStatus, 'cancelled');
    assert.deepEqual(r.artifactsCreated, []);
    const home = await fs.stat(path.join(h.session.activeProjectRoot!, 'index.html'));

    const next = await h.restart(siteModel());
    const done = await next.say('continue');
    assert.equal(done.taskStatus, 'completed', done.reply);
    assert.ok(!next.prompts.some((p) => p.startsWith('Write the complete file index.html')), 'the finished home page is not generated twice');
    assert.equal((await projectsIn(next)).length, 1);
    assert.ok(home.size > 0);
  });

  it('retries a file whose output was cut off instead of saving half of it', async () => {
    let cut = 0;
    const h = await harness(siteModel((p) => {
      if (p.startsWith('Write the main content of the "About"')) return ownBox();
      if (!p.startsWith('Write extra CSS rules')) return undefined;
      return cut++ === 0 ? () => [{ type: 'text', text: '```css\n.promise-box { padding: 1rem; } .promise-box h3 { col' }, { type: 'done', truncated: true }] : '```css\n.promise-box { padding: 2rem; }\n```';
    }));
    const r = await h.say('Build a business website in maroon and white with Home and About pages.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.equal(cut, 2);
    const css = await fs.readFile(path.join(h.session.activeProjectRoot!, 'style.css'), 'utf-8');
    assert.match(css, /\.promise-box \{ padding: 2rem; \}\s*$/);
  });

  it('tests again instead of rewriting a page when the browser test ran out of time', async () => {
    const limits: Array<number | undefined> = [];
    const h = await harness(siteModel(), undefined, (dir, shots, o) => {
      limits.push(o?.patience);
      return runWebsiteBrowserQa(dir, shots, limits.length === 1 ? { ...o, timeoutMs: 1 } : o);
    });
    const r = await h.say('Build a business website in maroon and white with Home and About pages.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.deepEqual(limits, [1, 3]);
    assert.equal(h.prompts.filter((p) => /index\.html/.test(p.slice(0, 60))).length, 1, 'the home page is written once');
  });

  it('turns a button that proved dead into a link without asking the model again', async () => {
    const h = await harness(siteModel((p) => (p.startsWith('Write the main content of the "About"') ? page('About', '<button id="go" class="btn">Contact us</button>') : undefined)));
    const r = await h.say('Build a business website in maroon and white with Home, About and Contact pages.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.match(await fs.readFile(path.join(h.session.activeProjectRoot!, 'about.html'), 'utf-8'), /<a href="contact.html" id="go" class="btn">Contact us<\/a>/);
    assert.ok(!h.prompts.some((p) => p.startsWith('Fix ')));
  });

  it('corrects invisible headings itself and keeps the rest of the stylesheet', async () => {
    let stylesheets = 0;
    const maroonOnMaroon = '```css\n.promise-box { background: #800000; padding: 2rem; }\n.promise-box h3 { color: #800000; letter-spacing: 0.5px; }\n.promise-box p { color: #fff; }\n```';
    const h = await harness(siteModel((p) => (/extra CSS|Fix style\.css/.test(p.slice(0, 80)) ? (stylesheets++, maroonOnMaroon) : p.startsWith('Write the main content of the "About"') ? ownBox() : undefined)));
    const r = await h.say('Build a business website in maroon and white with Home and About pages.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.equal(stylesheets, 1, 'no second model call');
    const css = await fs.readFile(path.join(h.session.activeProjectRoot!, 'style.css'), 'utf-8');
    assert.match(css, /letter-spacing/);
    assert.match(css, /body div\.promise-box h3 \{ color: #ffffff; \}/);
    assert.doesNotMatch(r.reply, /standard version/);
  });
});

describe('H: scope and permissions', () => {
  it('does not edit NEXORA itself when no project is open', async () => {
    const h = await harness('I changed it.');
    const r = await h.say('Fix the bug in packages/core/src/agent/orchestrator.ts');
    assert.match(r.reply, /NEXORA.s own source/);
    assert.deepEqual(toolsUsed(h), []);
    assert.deepEqual(await projectsIn(h), []);
  });

  it('says so when the user names a place outside every project', async () => {
    const h = await harness('Done.');
    const r = await h.say('Write a file called notes.txt containing hello to /Users/Shared/notes.txt');
    assert.match(r.reply, /not written anything.*\/Users\/Shared\/notes\.txt.* outside/);
    assert.deepEqual(toolsUsed(h), []);
    assert.deepEqual(await projectsIn(h), []);
    assert.equal(r.taskStatus, undefined);
  });

  it('sends writes outside the project to the user and blocks them when refused', async () => {
    const outside = path.join(os.tmpdir(), `nexora-outside-${process.pid}.txt`);
    let turn = 0;
    const h = await harness(() => (turn++ === 0 ? `<nexora_action>{"tool":"write_file","arguments":{"path":"${outside}","content":"x"}}</nexora_action>` : 'Done, all verified.'));
    const r = await h.say('Write a python script called report.py that prints the date.');
    assert.equal(h.approvals.length, 1);
    await assert.rejects(fs.access(outside));
    assert.equal(r.taskStatus, 'incomplete');
    assert.match(r.reply, /report\.py" does not exist/);
  });

  it('reports software work from disk and says when nothing was run', async () => {
    let turn = 0;
    const h = await harness(() => (turn++ === 0 ? '<nexora_action>{"tool":"write_file","arguments":{"path":"report.py","content":"import datetime\\nprint(datetime.date.today())\\n"}}</nexora_action>' : 'The script is ready.'));
    const r = await h.say('Write a python script called report.py that prints the date.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.equal(r.verified, false, 'nothing was executed, so nothing is verified');
    assert.match(r.reply, /untested/);
  });

  it('keeps read-only modes read-only', async () => {
    const h = await harness('Here is a plan.');
    const r = await h.say('Build a business website in maroon with Home and About pages.', { mode: 'plan' });
    assert.deepEqual(toolsUsed(h), []);
    assert.deepEqual(await projectsIn(h), []);
    assert.equal(r.taskStatus, undefined);
    assert.ok(h.session.projectSpec, 'the requirements are kept for agent mode');
  });
});

describe('F: browser checks for features other than the shop', () => {
  const site = async (form: string, js: string, intro = `<h1>Contact us</h1><p>${para}</p>`) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-form-'));
    roots.push(dir);
    await fs.writeFile(path.join(dir, 'index.html'), `<!doctype html><html><head><title>Contact</title></head><body><main>${intro}${form}</main><script>${js}</script></body></html>`);
    return runWebsiteBrowserQa(dir, undefined, { pages: ['index.html'], features: ['contact_form'] });
  };
  const status = (r: Awaited<ReturnType<typeof site>>) => r.checks.find((c) => c.id === 'contact_form')?.status;

  it('passes a working form and rejects dead, always-successful and unfinished ones', async () => {
    const [good, dead, blind, unfinished] = await Promise.all([
      site(FORM, FEATURE_CONTRACTS.contact_form!.js),
      site(FORM, ''),
      site(FORM, `document.getElementById('contact-form').addEventListener('submit', (e) => { e.preventDefault(); document.getElementById('form-status').textContent = 'Thank you!'; });`),
      site(FORM, `document.getElementById('contact-form').addEventListener('submit', (e) => { e.preventDefault(); document.getElementById('form-status').textContent = 'Not implemented yet'; });`),
    ]);
    assert.equal(status(good), 'passed', JSON.stringify(good.checks.filter((c) => c.status !== 'passed')));
    assert.equal(good.passed, true);
    for (const r of [dead, blind, unfinished]) {
      assert.equal(status(r), 'failed');
      assert.equal(r.passed, false);
    }
  });

  // Both defects below came from a live qwen2.5-coder run and passed the checks of that time.
  const twoPages = async (css: string, js = '') => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-look-'));
    roots.push(dir);
    const html = (title: string) => `<!doctype html><html><head><title>${title}</title><meta name="viewport" content="width=device-width"><style>${css}</style></head><body><header><button id="menu-toggle">Menu</button><nav id="site-nav"><a href="index.html">Home</a> <a href="about.html">About</a></nav></header><main><section class="hero"><h1>${title}</h1><p>${para}</p><p>${para}</p></section></main><script>${js}</script></body></html>`;
    await Promise.all([fs.writeFile(path.join(dir, 'index.html'), html('Welcome')), fs.writeFile(path.join(dir, 'about.html'), html('About us'))]);
    return runWebsiteBrowserQa(dir, undefined, { pages: ['index.html', 'about.html'] });
  };
  const failed = (r: Awaited<ReturnType<typeof site>>) => Array.from(new Set(r.checks.filter((c) => c.status === 'failed').map((c) => c.id))).sort();

  it('rejects invisible text and a phone menu that does not open', async () => {
    const hide = '@media (max-width:640px){#site-nav{display:none} #site-nav.open{display:block}} @media (min-width:641px){#menu-toggle{display:none}}';
    const toggle = "document.getElementById('menu-toggle').addEventListener('click', () => document.getElementById('site-nav').classList.toggle('open'));";
    const [good, invisible, deadMenu] = await Promise.all([twoPages(hide, toggle), twoPages(`${hide} .hero{background:#fff;color:#800000} h1{color:#fff}`, toggle), twoPages(hide)]);
    assert.deepEqual(failed(good), []);
    assert.deepEqual(failed(invisible), ['readable_text']);
    assert.deepEqual(failed(deadMenu), ['mobile_navigation']);
  });

  it('does not accept a pop-up that only says the button was clicked', async () => {
    const button = '<button id="start">Get Started Now</button>';
    const [empty, useful] = await Promise.all([
      twoPages('', "document.querySelector('.hero').insertAdjacentHTML('beforeend', '" + button + "'); document.getElementById('start').onclick = () => alert('Get Started Now button clicked!');"),
      twoPages('', "document.querySelector('.hero').insertAdjacentHTML('beforeend', '" + button + "'); document.getElementById('start').onclick = () => alert('We are open from 9:00 to 17:00.');"),
    ]);
    const buttons = (r: typeof empty) => r.checks.filter((c) => c.id === 'buttons').map((c) => c.detail);
    assert.ok(buttons(empty).every((d) => /do nothing when clicked: .*"Get Started Now"/.test(d)), buttons(empty).join());
    assert.ok(buttons(useful).every((d) => !/Get Started/.test(d)), buttons(useful).join());
  });

  it('rejects a menu cut off at the edge of a desktop window', async () => {
    const r = await twoPages('body{overflow-x:hidden;margin:0} #menu-toggle{display:none} #site-nav{display:flex;justify-content:space-between;margin:0 -16px} @media (max-width:640px){#site-nav{margin:0}}');
    assert.deepEqual(failed(r), ['responsive']);
    assert.match(r.failures.join(), /cut off at the edge of a desktop window \(1280px\): "Home"/);
  });

  it('accepts a calculator although it has few words', async () => {
    const r = await site('<label for="a">Bill</label><input id="a" type="number"><button id="go">Work out tip</button><p id="out"></p>', "document.getElementById('go').onclick = () => { document.getElementById('out').textContent = 'Tip: ' + (Number(document.getElementById('a').value) * 0.1).toFixed(2); };", '<h1>Tip calculator</h1>');
    assert.ok(!r.checks.some((c) => c.id === 'page_content' && c.status === 'failed'), r.failures.join());
  });

  it('says which colour makes unreadable text readable', async () => {
    const css = '.hero{background:#800000;color:#fff} h1{color:#800000}';
    const before = await twoPages(css);
    assert.deepEqual(before.contrastFixes, [{ selector: 'section.hero h1', color: '#ffffff' }]);
    const after = await twoPages(`${css} body ${before.contrastFixes![0].selector}{color:${before.contrastFixes![0].color}}`);
    assert.ok(!failed(after).includes('readable_text'));
  });

  it('tests every form on the site, not only the best one', async () => {
    const second = '<form id="quick"><label for="e2">Email</label><input id="e2" type="email" name="email"><button type="submit">Send</button></form>';
    const onlyFirst = FEATURE_CONTRACTS.contact_form!.js.replace("querySelectorAll('form')", "querySelectorAll('#contact-form')");
    const [all, one] = await Promise.all([site(FORM + second, FEATURE_CONTRACTS.contact_form!.js), site(FORM + second, onlyFirst)]);
    assert.deepEqual(all.checks.filter((c) => c.id === 'contact_form').map((c) => c.status), ['passed', 'passed'], JSON.stringify(all.failures));
    assert.deepEqual(one.checks.filter((c) => c.id === 'contact_form').map((c) => c.status).sort(), ['failed', 'passed']);
    assert.equal(one.passed, false);
  });

  it('recognises filler text a visitor would read', () => {
    const found = (body: string) => detectIncompleteImplementations('index.html', `<main>${body}</main>`).join();
    assert.match(found('<h3>Service 1</h3><p>Description of Service 1.</p>'), /"Service 1", "Description of Service 1\."/);
    assert.match(found('<h2>Your Company Name</h2>'), /Your Company Name/);
    assert.match(found('<div class="logo">Business Logo</div><p>Detailed descriptions of our services.</p>'), /"Detailed descriptions of our services\.", "Business Logo"/);
    assert.equal(found('<h3>Step 1</h3><p>Our service desk opens at 9.</p><label>Product name</label><h3>Services</h3><p>A description of the service we gave Lake Tea in 2024.</p><a href="x">Project Nile</a>'), '');
  });

  it('does not hide a missing ordering feature behind a link', () => {
    const order = (request: string) => {
      const plan = planSite(mergeProjectSpecification(undefined, request));
      return normalizeHtml('<!DOCTYPE html><html><head><title>C</title></head><body><main><button class="btn">Order Now</button></main></body></html>', 'menu.html', plan, false);
    };
    assert.match(order('Restaurant website with Home, Menu and Contact pages'), /<a href="contact.html" class="btn">Order Now<\/a>/);
    assert.match(order('Restaurant website with Home, Menu and Contact pages where guests can order food'), /<button class="btn">Order Now<\/button>/);
  });

  it('adds missing closing tags to a finished page but not to one that stops halfway', () => {
    const plan = planSite(mergeProjectSpecification(undefined, 'Create a business website with Home and About pages.'));
    const page = (rest: string) => normalizeHtml(`<!DOCTYPE html><html><head><title>C</title></head><body><main><p>Hello</p></main>${rest}`, 'index.html', plan, false);
    for (const rest of ['<footer><p>C</p></footer>', '<footer><p>C</p></footer></body>', '<footer><p>C</p></footer></html>']) {
      assert.match(page(rest), /<\/footer>\s*<\/body>\s*<\/html>\s*$/);
      assert.equal(page(rest).match(/<\/body>/g)?.length, 1);
    }
    for (const rest of ['<footer><p>C</p>', '<footer><p>C', '<section><div></div>']) assert.doesNotMatch(page(rest), /<\/html>/);
  });

  it('replaces an embedded online map, which could not load offline', () => {
    const plan = planSite(mergeProjectSpecification(undefined, 'Restaurant website in dark green with Home and Contact pages'));
    const out = normalizeHtml('<!DOCTYPE html><html><head><title>C</title></head><body><main><iframe src="https://www.google.com/maps/embed?pb=1" width="600"></iframe></main></body></html>', 'index.html', plan, false);
    assert.doesNotMatch(out, /iframe|google/);
    assert.match(out, /<img src="assets\/images\/map\.svg" alt="Map \(illustration\)">/);
    assert.match(normalizeHtml('<!DOCTYPE html><html><head><title>C</title></head><body><main><iframe src="assets/images/office.svg" alt="Our office"></iframe></main></body></html>', 'index.html', plan, false), /<img src="assets\/images\/office\.svg" alt="Our office \(illustration\)">/);
  });

  it('turns a dead "Get Started" button into a link, and leaves working buttons alone', () => {
    const plan = planSite(mergeProjectSpecification(undefined, 'Business website in maroon with Home, Services and Contact pages'));
    const inside = '<button class="btn">Get Started Now</button><button type="button" class="b">View our services</button><button id="more">Learn more</button><button data-tab="1">See prices</button><button>Change colour</button><form><button>Request a call</button></form>';
    const out = normalizeHtml(`<!DOCTYPE html><html><head><title>C</title></head><body><main>${inside}</main></body></html>`, 'index.html', plan, false);
    assert.match(out, /<a href="contact.html" class="btn">Get Started Now<\/a><a href="services.html" class="b">View our services<\/a><button id="more">Learn more<\/button><button data-tab="1">See prices<\/button><button>Change colour<\/button><form><button>Request a call<\/button><\/form>/);
  });

  it('moves a form id from the surrounding section onto the form', () => {
    const plan = planSite(mergeProjectSpecification(undefined, 'Business website in maroon with Home and Contact pages and a contact form'));
    const html = '<!DOCTYPE html><html><head><title>C</title></head><body><main><section id="contact-form" class="x"><form class="f" novalidate><input type="email"></form></section></main></body></html>';
    const out = normalizeHtml(html, 'contact.html', plan, false);
    assert.match(out, /<section class="x"><form id="contact-form" class="f" novalidate>/);
    assert.equal(normalizeHtml(out, 'contact.html', plan, false), out, 'stable when applied again');
  });
});
