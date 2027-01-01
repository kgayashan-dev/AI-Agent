import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { harness, ownBox, read, siteModel } from './testing/harness.js';
import { normalizeCss, normalizeHtml } from './agent/site/normalize.js';
import { planSite } from './agent/site/contract.js';
import { onlyColours } from './agent/site/pipeline.js';
import {
  acceptRules, applyTokens, buildStylesheet, contrast, DesignInput, designTokens, putBaseStyle, splitStylesheet, takeBaseStyle, trimPageStyles, uncoveredClasses, wishedProperties,
} from './agent/site/stylesheet.js';
import { colorHex, mergeProjectSpecification } from './agent/spec.js';
import { chromium } from 'playwright';

const design = (colours: string[], more: Partial<DesignInput> = {}) =>
  new Map(designTokens({ palette: colours.map((name) => ({ name, hex: colorHex(name)! })), purpose: 'business', siteName: 'Site', requested: '', preferences: [], ...more }));

describe('site design settings', () => {
  it('gives readable text for every pair of colours a user can name', () => {
    const names = ['maroon', 'red', 'pink', 'coral', 'orange', 'gold', 'yellow', 'beige', 'cream', 'brown', 'olive', 'lime', 'green', 'teal', 'turquoise', 'cyan', 'blue', 'navy', 'purple', 'magenta', 'black', 'white', 'grey', 'light grey', 'silver', 'light blue', 'dark green'];
    const pairs: Array<[text: string, ground: string, ratio: number]> = [
      ['--text', '--surface', 7], ['--text', '--surface-alt', 7], ['--text', '--card', 7], ['--muted', '--surface', 4.5], ['--muted', '--surface-alt', 4.5], ['--muted', '--card', 4.5],
      ['--heading', '--surface', 4.5], ['--heading', '--surface-alt', 4.5], ['--heading', '--card', 4.5], ['--link', '--surface', 4.5], ['--link', '--surface-alt', 4.5],
      ['--on-primary', '--primary', 4.5], ['--on-control', '--control', 4.5], ['--on-hero', '--hero-background', 4.5], ['--on-hero-button', '--hero-button', 4.5], ['--on-footer', '--footer-background', 4.5],
      ['--hero-button', '--hero-background', 3], ['--field-line', '--card', 3], ['--success', '--surface', 4.5], ['--error', '--surface', 4.5],
    ];
    const weak: string[] = [];
    for (const a of [undefined, ...names]) {
      for (const b of names) {
        for (const more of [{}, { requested: 'with a dark theme' }, { preferences: ['minimal'] }, { preferences: ['luxury'] }]) {
          const t = design(a ? [a, b] : [b], more);
          for (const [fg, bg, ratio] of pairs) if (contrast(t.get(fg)!, t.get(bg)!) < ratio) weak.push(`${a ?? '-'} + ${b} ${JSON.stringify(more)}: ${fg} on ${bg} is ${contrast(t.get(fg)!, t.get(bg)!).toFixed(2)}`);
        }
      }
    }
    assert.deepEqual(weak.slice(0, 12), [], `${weak.length} weak pairs`);
  });

  it('puts the requested colours to use and follows the requested style', () => {
    const t = design(['maroon', 'white']);
    assert.equal(t.get('--primary'), '#800000');
    assert.equal(t.get('--surface'), '#ffffff');
    assert.equal(design(['light grey', 'teal']).get('--surface'), colorHex('light grey'));
    assert.equal(design(['black', 'gold']).get('--accent'), colorHex('gold'));
    assert.equal(design(['blue'], { requested: 'a dark theme please' }).get('color-scheme'), 'dark');
    assert.equal(design(['blue'], { requested: 'add a dark mode toggle' }).get('color-scheme'), 'light', 'a switch is a feature, not a look');
    assert.match(design([], { purpose: 'restaurant' }).get('--font-heading')!, /serif/);
    assert.notEqual(design([], { purpose: 'restaurant' }).get('--primary'), design([], { purpose: 'dental clinic' }).get('--primary'));
  });

  it('does not take a colour from the name of the business', () => {
    const named = mergeProjectSpecification(undefined, 'Create a website for a family restaurant called Olive Court with Home and Menu pages.');
    assert.equal(named.projectName, 'Olive Court');
    assert.deepEqual(named.colors, []);
    assert.deepEqual(mergeProjectSpecification(undefined, 'Create a website for a cafe called Olive Court in navy and white with Home and Menu pages.').colors, ['navy', 'white']);
  });

  it('keeps every page and the whole name the user gives (the lost "Tours" page)', () => {
    const pages = (text: string) => mergeProjectSpecification(undefined, text).requiredPages;
    const tours = mergeProjectSpecification(undefined, 'Create a website for a walking tour company called Ridge and Shore with Home, Tours and Contact pages and a contact form.');
    assert.equal(tours.projectName, 'Ridge and Shore');
    assert.deepEqual(tours.requiredPages, ['index.html', 'tours.html', 'contact.html']);
    assert.deepEqual(pages('Build a website for a stable. Pages: Home, Our Horses, Riding Lessons and Contact.'), ['index.html', 'our-horses.html', 'riding-lessons.html', 'contact.html']);
    assert.deepEqual(pages('I need a site with home, tours and contact pages'), ['index.html', 'tours.html', 'contact.html']);
    assert.deepEqual(mergeProjectSpecification(tours, 'Remove the tours page.', 'p1').requiredPages, ['index.html', 'contact.html']);
    // What is not a page name must not become a page.
    assert.deepEqual(pages('Create a responsive, modern website in navy and white with a contact form, Home and Contact pages.'), ['index.html', 'contact.html']);
    assert.deepEqual(pages('Create a website. Use a maroon and white colour scheme with Home, About, Services and Contact pages.'), ['index.html', 'about.html', 'services.html', 'contact.html']);
    assert.deepEqual(pages('Bakery website, Warm Tones, Home, Our Breads and Contact pages.'), ['index.html', 'our-breads.html', 'contact.html']);
    assert.deepEqual(pages('Travel website, About, Tours and Contact pages.').filter((p) => /website/.test(p)), []);
    assert.deepEqual(pages('Create a website with responsive, clean Home and About pages with Maroon and White colours'), ['index.html', 'about.html']);
  });

  it('changes colours without touching type, corners or added rules', () => {
    const before = buildStylesheet([...design(['maroon', 'white'])], '.promise { color: #800000; padding: 1rem; }').replace(/--radius: [^;]+/, '--radius: 2px');
    const after = applyTokens(splitStylesheet(before)!, [...design(['navy', 'white'])], false);
    assert.match(after, /--primary: #0b1f3a;/);
    assert.match(after, /--radius: 2px;/);
    assert.match(after, /\.promise \{ color: #0b1f3a; padding: 1rem; \}/);
    assert.equal(after.length, before.length);
    assert.equal(splitStylesheet('body { margin: 0; }'), null, 'a stylesheet from elsewhere is left alone');
    assert.equal(normalizeCss(after, new Set()), after, 'the usual corrections find nothing to do');
  });

  it('knows a request that is only about colours', () => {
    for (const r of ['Change the colour scheme to navy and white.', 'Make the background light grey instead of white.', 'Use dark green please']) assert.ok(onlyColours(r), r);
    for (const r of ['Make the background navy and the headings bigger', 'Change the button text to "Go"', 'Use navy for the footer links']) assert.ok(!onlyColours(r), r);
  });
});

describe('rules added by the model', () => {
  it('accepts only rules for classes the base does not cover', () => {
    assert.deepEqual(uncoveredClasses('<section class="about"><button class="menu-toggle btn add-to-cart"></button><div class="hero container board product-card open"><i class="tile"></i></div></section>', '.tile{}'), ['board']);
    const reply = ':root{--primary:red} body{font-family:Arial} .hero, .board{color:red} .board{display:grid;gap:1rem} @media (max-width:600px){.hero{padding:0}.board{gap:0}} @import url(x.css);';
    const kept = acceptRules(reply, ['board'])!;
    assert.match(kept, /^\.board \{ display:grid;gap:1rem; \}\n@media \(max-width:600px\) \{\n {2}\.board \{ gap:0; \}\n\}$/);
    assert.match(acceptRules('.hero{color:red} #site-nav{display:none}', [], true)!, /^\.hero \{ color:red; \}$/, 'a styling request may restyle the base, but not hide the menu');
    assert.equal(acceptRules('.board { color: red; } .tile { col', ['board', 'tile']), null, 'a cut-off reply is not used');
  });

  it('leaves spacing and sizes alone when the user wishes for animations', () => {
    const reply = '.site-main { padding: 2rem; } .hero-text { text-align: center; transition: transform 0.3s; } .hero-text h1 { font-size: 2rem; } .tile { padding: 1rem; } @keyframes rise { from { transform: translateY(1rem); } }';
    const kept = acceptRules(reply, ['tile'], wishedProperties(['Responsive navigation and modern animations']))!;
    assert.match(kept, /^\.hero-text \{ transition: transform 0\.3s; \}$/m);
    assert.match(kept, /^\.tile \{ padding: 1rem; \}$/m);
    assert.match(kept, /@keyframes rise/);
    assert.doesNotMatch(kept, /site-main|h1|center/);
    assert.match(acceptRules('.hero h1 { font-size: 5rem; padding: 0; }', [], wishedProperties(['larger headings']))!, /\{ font-size: 5rem; \}/);
    assert.deepEqual(uncoveredClasses('<body class="page"><header class="top"></header><main class="site-main"><div class="board"></div></main></body>'), ['board']);
  });

  it('knows charcoal', () => {
    const spec = mergeProjectSpecification(undefined, 'I need a professional website for a company. Use a premium maroon, white and charcoal colour theme.')!;
    assert.deepEqual(spec.colors, ['maroon', 'white', 'charcoal']);
    assert.equal(design(['maroon', 'white', 'charcoal']).get('--accent'), colorHex('charcoal'));
  });

  it('puts the name of the site beside the menu when the header is wrapped once more', async () => {
    const nav = '<nav id="site-nav" class="site-nav"><a href="a.html">Home</a><a href="b.html">About</a></nav>';
    const browser = await chromium.launch();
    try {
      const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      for (const header of [`<div class="container"><span>Site name</span>${nav}</div>`, `<span>Site name</span>${nav}`, `<div class="container"><a href="/">Site name</a>${nav}</div>`, `<div class="logo">Site name</div>${nav}`]) {
        await tab.setContent(`<!DOCTYPE html><html><head><style>${buildStylesheet([...design(['navy'])])}</style></head><body><header class="site-header">${header}</header></body></html>`);
        const [name, menu, size] = (await tab.evaluate(`(() => {
          const el = [...document.querySelectorAll('header *')].find((e) => e.children.length === 0 && e.textContent === 'Site name');
          const middle = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
          return [middle(el), middle(document.querySelector('nav')), parseFloat(getComputedStyle(el).fontSize)];
        })()`)) as [number, number, number];
        assert.ok(Math.abs(name - menu) < 4 && size > 20, `${header}: ${name} and ${menu}, ${size}px`);
      }
    } finally {
      await browser.close();
    }
  });

  it('keeps the base styles of a single page apart from the page', () => {
    const css = buildStylesheet([...design(['blue'])]);
    const raw = '<html><head><title>x</title><style>body{color:red} .key{padding:1rem} #display{font-size:2rem}</style></head><body><main><div class="key" id="display"></div></main></body></html>';
    const html = putBaseStyle(trimPageStyles(raw), css);
    assert.doesNotMatch(html, /color:red/);
    assert.ok(html.indexOf('@layer base') < html.indexOf('.key {'));
    const taken = takeBaseStyle(html);
    assert.equal(taken.css!.trim(), css.trim());
    assert.doesNotMatch(taken.html, /@layer/);
    assert.equal(putBaseStyle(taken.html, taken.css!), html);
  });
});

describe('sites built on the base stylesheet', () => {
  // Markup the local model really produced: a form in the closing band, filters in the header, a section as grid.
  it('shows every button and lines up products wherever the model puts them', async () => {
    const card = (n: number) => `<article class="product-card"><h3>Shirt ${n}</h3><p class="price">$20.00</p><button class="btn add-to-cart">Add to Cart</button></article>`;
    const body = `<header class="site-header"><div class="logo">Shop</div><nav><button class="filter-btn active">All</button><button class="filter-btn">Tops</button></nav></header><main><section class="hero"><div class="hero-text"><h1>Shop</h1><button>Look</button></div></section><section id="products" class="product-grid">${[1, 2, 3, 4, 5, 6].map(card).join('')}</section><section class="cta"><h2>News</h2><form><input type="email"><button type="submit">Subscribe</button></form></section></main><footer class="site-footer"><button>Top</button></footer>`;
    const browser = await chromium.launch();
    try {
      const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      for (const colours of [['maroon', 'white'], ['black', 'gold'], ['yellow'], ['olive', 'cream']]) {
        await tab.setContent(`<!DOCTYPE html><html><head><style>${buildStylesheet([...design(colours)])}</style></head><body>${body}</body></html>`);
        const seen = await tab.evaluate(`(() => {
          const solid = (c) => !/^rgba\\(.*, 0\\)$/.test(c);
          const behind = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (solid(c)) return c; } };
          return {
            hidden: [...document.querySelectorAll('button')].filter((b) => { const s = getComputedStyle(b); return s.backgroundColor === behind(b) && s.borderTopColor.endsWith(', 0)') || s.color === s.backgroundColor; }).map((b) => b.textContent),
            small: [...document.querySelectorAll('button')].filter((b) => b.offsetHeight < 40).map((b) => b.textContent),
            columns: getComputedStyle(document.querySelector('#products')).gridTemplateColumns.split(' ').length,
          };
        })()`);
        assert.deepEqual(seen, { hidden: [], small: [], columns: 3 }, colours.join(' and '));
      }
    } finally {
      await browser.close();
    }
  });

  it('keeps a form that stands between sections away from both of them', async () => {
    const body = '<main><section class="cta"><h2>Ready?</h2></section><form id="contact-form"><label for="n">Name</label><input id="n"><button>Send</button></form></main><footer>Site</footer>';
    const browser = await chromium.launch();
    try {
      const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await tab.setContent(`<!DOCTYPE html><html><head><style>${buildStylesheet([...design(['navy'])])}</style></head><body>${body}</body></html>`);
      const [above, below] = (await tab.evaluate(`(() => {
        const box = (s) => document.querySelector(s).getBoundingClientRect();
        return [box('label').top - box('.cta').bottom, box('footer').top - box('button').bottom];
      })()`)) as [number, number];
      assert.ok(above >= 40 && below >= 40, `${above} above, ${below} below`);
    } finally {
      await browser.close();
    }
  });

  it('gives the product grid its id when the model leaves it out', () => {
    const spec = mergeProjectSpecification(undefined, 'Create an e-commerce clothing website with a product catalogue and shopping cart.')!;
    const html = (grid: string) => normalizeHtml(`<!DOCTYPE html><html><head><title>S</title></head><body><main><a href="#products">Shop</a>${grid}<article class="product-card" data-id="p1"><h3>Shirt</h3></article></div></main></body></html>`, 'index.html', planSite(spec), false);
    assert.match(html('<div class="grid">\n  '), /<div id="products" class="grid">/);
    assert.equal(html('<div id="products" class="product-grid">').match(/id="products"/g)!.length, 1);
    assert.doesNotMatch(html('<div id="shop" class="grid">'), /id="products"/, 'an id the page already uses is kept');
  });

  it('moves a cart placed after the footer into the content, but no overlay', () => {
    const spec = mergeProjectSpecification(undefined, 'Create an e-commerce clothing website with a product catalogue and shopping cart.')!;
    const page = (after: string) => normalizeHtml(`<!DOCTYPE html><html><head><title>S</title></head><body><main><section><h1>Shop</h1></section></main><footer>Shop</footer>${after}</body></html>`, 'index.html', planSite(spec), false);
    const cart = page('<section id="cart" class="cart"><h2>Your Cart</h2></section>');
    assert.ok(cart.indexOf('id="cart"') < cart.indexOf('</main>'));
    assert.equal(cart.match(/id="cart"/g)!.length, 1);
    assert.equal(normalizeHtml(cart, 'index.html', planSite(spec), false), cart, 'a second pass changes nothing');
    const overlay = page('<section id="cart" class="cart-drawer"><h2>Your Cart</h2></section>');
    assert.ok(overlay.indexOf('id="cart"') > overlay.indexOf('</footer>'));
  });

  it('needs no model call for the stylesheet when the base covers the pages', async () => {
    const h = await harness(siteModel());
    const r = await h.say('Build a business website in maroon and white with Home and About pages.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.ok(!h.prompts.some((p) => /^(?:Write extra CSS|Update style|Fix )/.test(p)));
    assert.doesNotMatch(r.reply, /standard version/);
    assert.match(await read(h, 'style.css'), /--primary: #800000;/);
  });

  it('adds a styling change to the end and never sends or rewrites the base', async () => {
    const h = await harness(siteModel((p) => (p.startsWith('Write the main content of the "About"') ? ownBox() : p.startsWith('Write extra CSS') ? '```css\n.promise-box { padding: 2rem; }\n```' : p.startsWith('Update style.css') ? '```css\nh1 { text-transform: uppercase; }\n```' : undefined)));
    await h.say('Build a business website in maroon and white with Home and About pages.');
    const before = await read(h, 'style.css');
    const r = await h.say('Make the font of the main headings uppercase.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    assert.equal(await read(h, 'style.css'), `${before.trimEnd()}\nh1 { text-transform: uppercase; }\n`);
    const prompt = h.prompts.find((p) => p.startsWith('Update style.css'))!;
    assert.match(prompt, /promise-box \{ padding: 2rem/);
    assert.doesNotMatch(prompt, /@layer/);
  });

  it('recolours a single page without a model call', async () => {
    const tool = '```html\n<!DOCTYPE html><html lang="en"><head><title>Tip</title></head><body><main><h1>Tip calculator</h1><label for="bill">Bill</label><input id="bill" type="number"><button id="go" type="button">Work out tip</button><p id="out"></p></main><script>document.getElementById("go").addEventListener("click",()=>{document.getElementById("out").textContent="Tip: "+(Number(document.getElementById("bill").value)*0.1).toFixed(2);});</script></body></html>\n```';
    const h = await harness(siteModel((p) => (p.startsWith('Write the complete self-contained file') ? tool : undefined)));
    await h.say('Create a small tip calculator page in teal and white in one HTML file called tip.html.');
    const before = await read(h, 'tip.html');
    assert.match(before, /--primary: #00796b;/);
    const calls = h.prompts.length;
    const r = await h.say('Change the colours to purple and white.');
    assert.equal(r.taskStatus, 'completed', r.reply);
    const after = await read(h, 'tip.html');
    assert.match(after, /--primary: #6a1b9a;/);
    assert.equal(after.slice(after.indexOf('<body>')), before.slice(before.indexOf('<body>')));
    assert.ok(!h.prompts.slice(calls).some((p) => p.startsWith('Update ')));
  });
});
