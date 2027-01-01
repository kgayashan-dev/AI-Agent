import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { arrangePages, onlyNewDesign, wantsNewDesign } from './agent/site/redesign.js';
import { splitStylesheet } from './agent/site/stylesheet.js';
import { Harness, harness, para, read, siteModel } from './testing/harness.js';

const words = (html: string) => html.replace(/<head[\s\S]*?<\/head>/i, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').split(/\s+/).filter(Boolean).sort();

const OLD_CSS = `:root { --primary-color: #0b1f3a; --secondary-color: #1565c0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: Arial, sans-serif; color: #333; background-color: var(--primary-color); text-align: center; max-width: 1100px; margin: 0 auto; padding: 2rem; }
h1, h2, h3 { color: #fff; }
main p { color: #fff; }
.site-footer { color: #fff; }
.btn { display: inline-block; padding: 1rem 2rem; }
img { max-width: 100%; }

/* Navigation: a row on wide screens, a menu button on phones */
#menu-toggle { display: none; }
#site-nav { display: flex; gap: 1rem; background: #1565c0; }
@media (max-width: 640px) { #menu-toggle { display: inline-block; } #site-nav { display: none; } #site-nav.open { display: flex; } }
`;
const OLD_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="560" viewBox="0 0 480 560" role="img">\n  <title>Our story</title>\n  <defs>\n    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">\n      <stop offset="0%" stop-color="#800000"/>\n    </linearGradient>\n  </defs>\n  <rect width="100%" height="100%" fill="url(#bg)"/>\n</svg>\n';
const OLD_MAIN = `<main>
  <section class="hero"><h1>Welcome</h1><p>${para}</p><a class="btn" href="contact.html">Write to us</a></section>
  <section id="story"><h2>Our story</h2><p>${para}</p><img src="assets/images/story.svg" alt="Our story"></section>
  <section id="work"><h2>What we do</h2>
    <div class="service-item"><h3>Planning &amp; advice</h3><p>${para}</p><img src="assets/images/one.svg" alt="Planning"></div>
    <div class="service-item"><h3>Repairs</h3><p>${para}</p><img src="assets/images/two.svg" alt="Repairs"></div>
  </section>
</main>`;

/** A site as an earlier version left it: its own stylesheet, maroon pictures, items below each other. */
async function olderSite(css = OLD_CSS, svg = OLD_SVG): Promise<Harness> {
  const h = await harness(siteModel());
  await h.say('Create a business website in navy and white with Home, About, Services and Contact pages and a contact form, as a ZIP.');
  const root = h.session.activeProjectRoot!;
  await fs.writeFile(path.join(root, 'style.css'), css);
  await fs.writeFile(path.join(root, 'index.html'), (await read(h, 'index.html')).replace(/<main\b[\s\S]*<\/main>/, () => OLD_MAIN));
  await fs.mkdir(path.join(root, 'assets', 'images'), { recursive: true });
  for (const f of ['story', 'one', 'two']) await fs.writeFile(path.join(root, 'assets', 'images', `${f}.svg`), svg);
  h.prompts.length = 0;
  return h;
}

describe('moving an older site to the present design', () => {
  it('knows a request about the look of the whole site', () => {
    for (const yes of ['Redesign this website so it looks modern and professional. Keep the navy blue colour and all the text.', 'Make it look better', 'improve the UI', 'Improve the overall design of the website', 'I want a new look', 'Please modernise the site']) assert.ok(onlyNewDesign(yes), yes);
    for (const no of ['Make the button look better', 'Add a testimonials section', 'Change the primary colour to navy blue', 'Redesign the contact form', 'Fix the menu', 'We design new kitchens']) assert.ok(!wantsNewDesign(no), no);
    assert.ok(wantsNewDesign('Redesign the website and add a price list'));
    assert.ok(!onlyNewDesign('Redesign the website and add a price list'));
  });

  it('arranges pages into blocks without losing a word, and leaves forms and lists alone', async () => {
    const page = (main: string) => `<!DOCTYPE html><html><head><title>T</title></head><body>${main}</body></html>`;
    const form = page('<main><section><h2>Write</h2><form><div><h3>A</h3><p>One</p></div><div><h3>B</h3><p>Two</p></div></form></section></main>');
    const out = await arrangePages(new Map([['index.html', page(OLD_MAIN)], ['form.html', form], ['none.html', page('<p>No main part</p>')]]));
    const html = out.get('index.html')!;
    assert.deepEqual(words(html), words(page(OLD_MAIN)));
    assert.match(html, /<div class="grid"><div class="service-item card"><img [^>]*one\.svg[^>]*><h3>Planning &amp; advice/);
    assert.match(html, /<section id="story" class="split"><div><h2>Our story/);
    assert.doesNotMatch(out.get('form.html') ?? form, /card|grid/);
    assert.ok(!out.has('none.html'));
  });

  it('gives an older site the present stylesheet, blocks and colours without a model', async () => {
    const h = await olderSite();
    const before = words(await read(h, 'index.html'));
    const r = await h.say('Redesign this website so it looks modern and professional. Keep the navy blue colour and all the text.');
    assert.equal(r.verified, true, r.reply);
    assert.deepEqual(h.prompts, [], 'nothing for a model to do');
    assert.ok(splitStylesheet(await read(h, 'style.css')));
    assert.deepEqual(words(await read(h, 'index.html')), before);
    const svg = await read(h, 'assets/images/story.svg');
    assert.match(svg, /data-artwork=/);
    assert.doesNotMatch(svg, /#800000/);
    assert.match(r.reply, /New design applied to: .*index\.html, .*style\.css/);
    assert.match(r.reply, /Nothing stood out/);
  });

  it('tells the user about it when an older site looks wrong, and otherwise keeps its stylesheet', async () => {
    const h = await olderSite();
    const r = await h.say('Change the phone number on the contact page to 555 0100.');
    assert.match(r.reply, /Say “redesign this website”/);
    assert.equal(splitStylesheet(await read(h, 'style.css')), null);
  });
});
