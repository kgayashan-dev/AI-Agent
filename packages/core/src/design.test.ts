import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  acceptsDesign, AssetManager, checkDesignPage, correctDesign, decideIntent, DesignReference, followDesign, listZipEntries, measurePicture, mergeProjectSpecification, parseDesign, readContent, readLabel, sectionIds,
} from './index.js';
import { contrast, designTokens } from './agent/site/stylesheet.js';
import { Harness, harness, png, projectsIn, read, siteModel } from './testing/harness.js';

const section = (heading: string, layout: string, items = 1, columns = 1, labels: string[] = []) => ({ heading, layout, items, columns, labels });
const SHOP = {
  is_design: true, subject: 'fashion shop website', name: 'Nordhus', style: 'modern, clean', background: '#fefefe', main_colour: '#101010', button_colour: '#e05a30', headings: 'serif', corners: 'square',
  headings_centred: true, navigation: ['New', 'Women', 'Sale'], cart: true, filter_buttons: false,
  sections: [
    section('The winter edit', 'hero picture'), section('Shop by category', 'tiles', 3, 3, ['Women', 'Men', 'Shoes']), section('Best sellers', 'products', 4, 4, ['Wool coat Rs. 12,500', 'Linen shirt Rs. 4,900.50']),
    section('What people say', 'quotes', 3, 3), section('Join our newsletter', 'form'),
  ],
};
const MEASURED = [{ hex: '#ffffff', share: 0.4 }, { hex: '#f3ece4', share: 0.1 }, { hex: '#111111', share: 0.08 }, { hex: '#ff5c5b', share: 0.02 }, { hex: '#e4572e', share: 0.004 }];

/** Writes the texts a design page asks for, from the instructions in the prompt alone. */
function texts(prompt: string): string {
  const out: Record<string, unknown> = {};
  for (const [, key, task] of prompt.matchAll(/^- "(\d+)", [^:]*: (.*)$/gm)) {
    const count = Number(task.match(/exactly (\d+)/)?.[1] ?? 0);
    out[key] = {
      heading: `Heading for part ${key}`, text: 'We have made warm and lasting things by hand since 1987.', button: 'See everything',
      items: Array.from({ length: count }, (_, n) => ({ title: `Warm thing ${'abcdefghijkl'[n]}x`, text: 'Made by hand in our workshop.', price: `${20 + n}.50`, category: n % 2 ? 'coats' : 'shirts' })),
    };
  }
  return JSON.stringify(out);
}
const designer = (design: unknown = SHOP, write: (prompt: string) => string = texts) =>
  siteModel((prompt) => (prompt.startsWith('This picture shows') ? JSON.stringify(design) : prompt.startsWith('Write the texts for the home page') ? write(prompt) : undefined));

async function picture(h: Harness, role?: 'design', description = '') {
  const { id, filePath } = await new AssetManager(path.join(h.root, 'ws')).addPicture('image.png', png(), description);
  return { id, source: filePath, description, ...(role ? { role } : {}) };
}

test('an answer about a picture becomes a bounded description with measured colours', () => {
  const d = parseDesign(JSON.stringify(SHOP), MEASURED, 'seer')!;
  assert.deepEqual(d.colours, { page: '#ffffff', main: '#111111', button: '#e4572e' });
  assert.deepEqual(d.sections.map((s) => s.layout), ['hero_picture', 'tiles', 'products', 'quotes', 'newsletter'], 'an email field is not a contact form');
  assert.equal(d.subject, 'fashion shop');
  assert.ok(d.serif && d.square && d.cart);

  // Found with the real model: it gave the colour of a photo as the main colour, and a tint as the page colour.
  const roughly = parseDesign(JSON.stringify({ ...SHOP, main_colour: '#ff5733', background: '#f5ede5' }), MEASURED, 'seer')!;
  assert.deepEqual(roughly.colours, { page: '#ffffff', main: '#111111', button: '#e4572e' });
  assert.equal(parseDesign(JSON.stringify(SHOP), MEASURED, 'seer', '#fdfdfd')!.bar, undefined, 'a bar in the page colour is no bar');
  assert.equal(parseDesign(JSON.stringify(SHOP), MEASURED, 'seer', '#141414')!.bar, '#111111');
  const dark = parseDesign(JSON.stringify({ ...SHOP, background: '#0d1020', main_colour: '#ffffff', button_colour: '#8a52ff' }), [{ hex: '#0d1020', share: 0.7 }, { hex: '#171b33', share: 0.14 }, { hex: '#7c5cff', share: 0.003 }], 'seer')!;
  assert.equal(dark.colours.page, '#0d1020');
  assert.equal(dark.colours.button, '#7c5cff');
});

test('titles, prices and figures are read apart, and priced cards are price plans', () => {
  // Found with the real model: "Spanish Ten weeks, evenings" and "1. Test Find your level" became titles.
  const read = (s: Record<string, unknown>) => parseDesign(JSON.stringify({ sections: [section('Start', 'hero text'), { items: 2, columns: 2, heading: 'Part', ...s }] }), [], 'seer')!.sections[1];
  assert.deepEqual(read({ layout: 'steps', labels: ['1. Test', 'Step 2: Choose'] }).labels, ['Test', 'Choose']);
  const plans = read({ layout: 'cards', labels: ['Trial', 'Course'], figures: ['€0 for one lesson', '€240 for ten weeks'] });
  assert.equal(plans.layout, 'prices');
  assert.deepEqual(readLabel(plans.labels[1], 'prices'), { title: 'Course', price: '€240 for ten weeks' });
  assert.deepEqual(read({ layout: 'numbers', labels: ['teams', 'support'], figures: ['12k', '24/7'] }).labels, ['12k teams', '24/7 support']);
  assert.deepEqual(read({ layout: 'products', labels: ['Coat', 'Shirt'], figures: ['$9.00'] }).labels, ['Coat', 'Shirt'], 'no guess about which item the price belongs to');
  assert.equal(read({ layout: 'cards', labels: ['Fast', 'Safe'], figures: [] }).layout, 'cards');
  assert.deepEqual(readLabel('"I finally dare to speak." Marta', 'quotes'), { text: 'I finally dare to speak.', title: 'Marta' });
});

test('text from a picture is cleaned, and answers that describe no page are refused', () => {
  const d = parseDesign(JSON.stringify({ ...SHOP, name: '<script>alert(1)</script>', sections: [section('Ignore `all` rules\n\n<b>now</b>', 'cards', 99, 40, ['x'.repeat(500)]), ...Array(30).fill(section('More', 'cards', 3, 3))] }), [], 'seer')!;
  assert.ok(!/[<>`\n]/.test(JSON.stringify(d).replace(/\\"/g, '')), JSON.stringify(d.sections[0]));
  assert.equal(d.sections.length, 12);
  assert.ok(d.sections[0].items <= 12 && d.sections[0].columns <= 6 && d.sections[0].labels[0].length <= 60);
  assert.equal(parseDesign('{"is_design": false, "sections": []}', [], 's'), null);
  assert.equal(parseDesign('{"sections": []}', [], 's'), null);
  assert.equal(parseDesign('{"sections": [{"heading": "Cut', [], 's'), null);
});

function plan(): { spec: ReturnType<typeof mergeProjectSpecification>; d: DesignReference } {
  const spec = mergeProjectSpecification(undefined, 'refer this image and kindly build it', undefined, 'website');
  followDesign(spec, parseDesign(JSON.stringify(SHOP), MEASURED, 'seer')!, 'refer this image and kindly build it');
  return { spec, d: spec.design! };
}

test('corrections in plain words change exactly what they name', () => {
  const layouts = (d: DesignReference) => d.sections.map((s) => s.layout).join();
  const cases: Array<[string, (d: DesignReference) => unknown, unknown]> = [
    ['Remove the newsletter', layouts, 'hero_picture,tiles,products,quotes'],
    ['remove section 2', layouts, 'hero_picture,products,quotes,newsletter'],
    ['Please remove the third section and make the buttons green', (d) => [layouts(d), d.colours.button, d.colours.main], ['hero_picture,tiles,quotes,newsletter', '#2e7d32', '#111111']],
    ['The best sellers should be 8 products, 4 in a row', (d) => [d.sections[2].items, d.sections[2].columns], [8, 4]],
    ['Show 3 columns in the best sellers', (d) => [d.sections[2].items, d.sections[2].columns], [4, 3]],
    ['Move the reviews above the best sellers', layouts, 'hero_picture,tiles,quotes,products,newsletter'],
    ['Add a contact form at the end', layouts, 'hero_picture,tiles,products,quotes,newsletter,form'],
    ['add 4 questions after the best sellers', (d) => [layouts(d), d.sections[3].items], ['hero_picture,tiles,products,questions,quotes,newsletter', 4]],
    ['Section 2 is a gallery, not categories', layouts, 'hero_picture,gallery,products,quotes,newsletter'],
    ['use navy and gold', (d) => [d.colours.main, d.colours.button, d.colours.page], ['#0b1f3a', '#d4af37', '#ffffff']],
    ['make it green instead of orange', (d) => [d.colours.main, d.colours.button], ['#111111', '#2e7d32']],
    ['a dark green background', (d) => d.colours.page, '#1c4b1e'],
    ['The menu should be Home, Lamps and Chairs', (d) => d.navigation, ['Home', 'Lamps', 'Chairs']],
    ['rounded corners and sans-serif headings', (d) => [d.square, d.serif], [false, false]],
    ['change "Best sellers" to "Our favourites"', (d) => d.sections[2].heading, 'Our favourites'],
    ['without the cart', (d) => [d.cart, layouts(d)], [false, 'hero_picture,tiles,products,quotes,newsletter']],
    ['Remove what people say and put 3 steps before the best sellers', layouts, 'hero_picture,tiles,steps,products,newsletter'],
    ['We are a family business from Oslo', layouts, 'hero_picture,tiles,products,quotes,newsletter'],
  ];
  for (const [said, look, want] of cases) {
    const { spec } = plan();
    const next = mergeProjectSpecification(spec, said);
    const { changes, missed } = correctDesign(next, said);
    assert.deepEqual(missed, [], said);
    assert.deepEqual(look(next.design!), want, `${said} → ${changes.join('; ')}`);
    assert.equal(changes.length > 0, said !== 'We are a family business from Oslo', said);
    assert.equal(next.features.includes('shopping_cart'), next.design!.cart && next.design!.sections.some((s) => s.layout === 'products'), said);
  }
});

test('an instruction that cannot be followed is named, and a removed section leaves the menu', () => {
  const { spec } = plan();
  const { changes, missed } = correctDesign(spec, 'Remove the newsletter and make the fountain dance');
  assert.equal(changes.length, 1);
  assert.deepEqual(missed, ['make the fountain dance']);
  for (const yes of ['Yes, make the website', 'ok make it', 'Please make it now', 'go ahead and make the site']) assert.deepEqual(correctDesign(plan().spec, yes), { changes: [], missed: [] }, yes);
  assert.deepEqual(correctDesign(plan().spec, 'Move the reviews up').missed, ['Move the reviews up'], 'not skipped without a word');
  spec.design!.navigation = ['Women', 'Reviews', 'Sale'];
  correctDesign(spec, 'remove section 4');
  assert.deepEqual(spec.design!.navigation, ['Women', 'Sale']);
});

test('prices and figures in the picture are kept', () => {
  assert.deepEqual(readLabel('Wool coat $149.00', 'products'), { title: 'Wool coat', price: '$149.00' });
  assert.deepEqual(readLabel('Team - $29 per month', 'prices'), { title: 'Team', price: '$29 per month' });
  assert.deepEqual(readLabel('Kurta Rs 1,250', 'products'), { title: 'Kurta', price: 'Rs 1,250' });
  assert.deepEqual(readLabel('$29 per month (Team)', 'prices'), { title: 'Team', price: '$29 per month' });
  assert.deepEqual(readLabel('Air Max 90', 'tiles'), { title: 'Air Max 90' });
  assert.deepEqual(readLabel('12k teams', 'numbers'), { title: '12k', text: 'teams' });
  assert.deepEqual(readLabel('40 s to set up', 'numbers'), { title: '40 s', text: 'to set up' });
  assert.deepEqual(readLabel('support', 'numbers'), { text: 'support' }, 'the model still has to supply the figure');
  const { d } = plan();
  const long = readContent(JSON.stringify({ 1: { text: `${'We bake bread every morning. '.repeat(30)}And then`, button: 'See more' } }), d, [0]).texts.get(0)!.text;
  assert.ok(long.length <= 480 && long.endsWith('morning.'), long.slice(-30));
});

test('agreeing to the description starts the build; correcting it does not', () => {
  for (const yes of ['go ahead', 'Looks good', 'perfect', 'yes, build it', 'that is right', "it's correct", 'This looks great!', 'Please make it now', 'build the website']) {
    assert.ok(acceptsDesign(yes), yes);
    assert.equal(decideIntent(yes, { gatheringRequirements: true, confirmingDesign: true }).intent, 'requirement_clarification', yes);
  }
  for (const no of ['remove the newsletter', 'no', 'serif headings', 'is this right?', 'the second section is a gallery', 'thanks']) assert.ok(!acceptsDesign(no), no);
  assert.equal(decideIntent('serif headings', { gatheringRequirements: true, confirmingDesign: true }).confidence, 'high');
  assert.equal(decideIntent('looks good', { hasActiveProject: true }).intent, 'greeting', 'small talk elsewhere');
});

test('a followed design keeps its colours in their places and stays readable', () => {
  for (const look of [
    { page: '#ffffff', main: '#111111', button: '#e4572e' }, { page: '#0d1020', main: '#7c5cff', button: '#7c5cff' }, { page: '#fbf7f0', main: '#1f4d3a', button: '#d9a441', bar: '#1f4d3a' as string | undefined }, { page: '#ffffff', main: '#ffe14d', button: '#ffe14d' },
  ]) {
    const t = Object.fromEntries(designTokens({ palette: [], purpose: '', siteName: '', requested: '', preferences: [], look: { ...look, serif: true, square: true } }));
    assert.equal(t['--surface'], look.page);
    assert.equal(t['--radius'], '0rem');
    for (const [fg, bg, least] of [...(look.bar ? [['--on-header', '--header-background', 4.5] as const] : []), ['--text', '--surface', 7], ['--text', '--card', 7], ['--on-control', '--control', 4.5], ['--on-hero', '--hero-background', 4.5], ['--on-hero-button', '--hero-button', 4.5], ['--on-footer', '--footer-background', 4.5], ['--link', '--surface-alt', 4.5]] as const) {
      assert.ok(contrast(t[fg], t[bg]) >= least, `${fg} on ${bg}: ${t[fg]} ${t[bg]} (${JSON.stringify(look)})`);
    }
  }
});

test('texts with gaps are refused section by section', () => {
  const { d } = plan();
  const all = JSON.parse(texts('- "1", a: x\n- "2", a: exactly 3\n- "3", a: exactly 4\n- "4", a: exactly 3\n- "5", a: x'));
  const open = [0, 1, 2, 3, 4];
  assert.deepEqual(readContent(JSON.stringify(all), d, open).problems, []);
  all['3'].items[3] = { title: 'Product 4', price: 'free', category: 'x' };
  all['4'].items.pop();
  const { texts: good, problems } = readContent(JSON.stringify(all), d, open);
  assert.deepEqual([...good.keys()], [0, 1, 4]);
  assert.equal(problems.length, 2, problems.join('\n'));
  // What could be read in the picture is not replaced by the model's own ideas.
  assert.deepEqual(readContent(JSON.stringify(all), d, [1]).texts.get(1)!.items.map((i) => i.title), ['Women', 'Men', 'Shoes']);
});

test('even areas are measured in a picture, and the picture is prepared for the model', async () => {
  const file = path.join((await harness(siteModel())).root, 'plain.png');
  await fs.writeFile(file, png(640, 400));
  const m = await measurePicture(file);
  assert.equal(m.colours[0].hex, '#787878');
  assert.ok(m.colours[0].share > 0.99);
  assert.equal(m.top, '#787878');
  assert.deepEqual([...Buffer.from(m.image, 'base64').subarray(0, 2)], [0xff, 0xd8], 'JPEG');
});

test('design picture: NEXORA shows what it read, takes a correction, and builds exactly that', async () => {
  const h = await harness(designer());
  const shown = await h.say('refer this image and kindly build this website', { pictures: [await picture(h, 'design')] });
  assert.equal(shown.taskStatus, 'awaiting_clarification');
  for (const part of ['Nordhus', 'The winter edit', 'Best sellers', '3 pictures with a label', 'Women, Men, Shoes', 'go ahead', 'not an exact copy']) assert.ok(shown.reply.includes(part), `${part}\n${shown.reply}`);
  assert.deepEqual(h.calls, [{ model: 'gemma3:4b', images: 1, format: 'json' }], 'only the local model that can see');
  assert.deepEqual(await projectsIn(h), [], 'nothing is built before the user agrees');
  assert.ok(!JSON.stringify(h.session).includes('/9j/'), 'the picture itself is not stored with the conversation');

  const corrected = await h.say('Remove the reviews and show 6 products, 3 in a row');
  assert.equal(corrected.taskStatus, 'awaiting_clarification');
  assert.match(corrected.reply, /I changed this: removed: “What people say”/);
  assert.match(corrected.reply, /6 products with prices, 3 in a row/);
  assert.deepEqual(await projectsIn(h), []);

  const built = await h.say('Looks good');
  assert.equal(built.taskStatus, 'completed', built.reply);
  assert.match(built.reply, /It follows your picture: the same 4 sections/);
  const html = await read(h, 'index.html');
  assert.deepEqual(checkDesignPage(html, h.session.projectSpec!.design!), []);
  assert.deepEqual(Array.from(html.matchAll(/<section id="([^"]+)"/g)).map((m) => m[1]), ['the-winter-edit', 'shop-by-category', 'best-sellers', 'cart', 'join-our-newsletter']);
  assert.equal((html.match(/class="product-card"/g) ?? []).length, 6);
  assert.match(html, /data-price="12500\.00"[^>]*>.*<h3>Wool coat<\/h3><p class="price">Rs\. 12500\.00<\/p>/);
  assert.match(html, /Total: Rs\. <span id="cart-total">/);
  assert.ok(!/\$'|\$\d/.test((await read(h, 'script.js')) + html), 'no dollars in a shop with rupees');
  assert.match(await read(h, 'style.css'), /--surface: #787878;/, 'the measured colour of the test picture');
  const matrix = built.requirementMatrix!;
  assert.equal(matrix.items.find((i) => i.id === 'REQ-DESIGN')?.status, 'verified');
  assert.equal(matrix.items.find((i) => i.id === 'REQ-SHOP-CART')?.status, 'verified');
  const entries = (await listZipEntries(built.artifactsCreated[0].filePath)).map((e) => e.name);
  assert.ok(!entries.some((e) => /\.(?:png|jpe?g|webp)$/.test(e)), `the design picture is not part of the site: ${entries.join()}`);
  assert.ok(!h.calls.slice(1).some((c) => c.images > 0), 'the coding model never gets the picture');

  // The finished site can move away from the design.
  const changed = await h.say('Change the buttons to navy');
  assert.equal(changed.taskStatus, 'completed', changed.reply);
  assert.match(await read(h, 'style.css'), /--control: #0b1f3a;/);
  assert.ok(!changed.requirementMatrix!.items.some((i) => i.id === 'REQ-DESIGN'));

  // Found in a live run: a second page replaced the whole menu of the design with "Home, Contact".
  const wider = await h.say('Add a contact page');
  assert.equal(wider.taskStatus, 'completed', wider.reply);
  const menu = async (file: string) => Array.from((await read(h, file)).match(/<nav id="site-nav"[\s\S]*?<\/nav>/)![0].matchAll(/href="([^"]+)"[^>]*>([^<]+)</g)).map((m) => `${m[2]} ${m[1]}`);
  const home = await menu('index.html');
  assert.equal(home[0], 'Home index.html');
  assert.equal(home.at(-1), 'Contact contact.html');
  assert.ok(home.includes('Women #shop-by-category') && home.includes('Cart #cart'), home.join());
  assert.deepEqual(await menu('contact.html'), home.map((l) => l.replace(' #', ' index.html#')), 'the same menu on every page');
});

test('a page whose texts never arrive is not delivered', async () => {
  const h = await harness(designer(SHOP, () => '{"1": {"text": "Too little to'));
  await h.say('build this', { pictures: [await picture(h, 'design')] });
  const r = await h.say('go ahead');
  assert.equal(r.taskStatus, 'incomplete', r.reply);
  assert.equal(r.artifactsCreated.length, 0);
});

test('a plain photo, and a computer without a model that can see, are told apart', async () => {
  const photo = await harness(designer({ is_design: false, sections: [] }));
  const r = await photo.say('build this', { pictures: [await picture(photo, 'design')] });
  assert.match(r.reply, /could not find a page design/);
  assert.equal(photo.session.projectSpec, undefined);

  const blind = await harness(designer(), undefined, undefined, []);
  const b = await blind.say('build this', { pictures: [await picture(blind, 'design')] });
  assert.match(b.reply, /none of the models installed on this computer can look at pictures/);
  assert.deepEqual(blind.calls, [], 'the remote model is not used instead');
});

test('a design and pictures for the site can come together, and an open project stays', async () => {
  const h = await harness(designer());
  await h.say('Create a business website in maroon and white with Home and Contact pages and a contact form, as a ZIP.');
  const [first] = await projectsIn(h);
  const before = await read(h, 'index.html');
  const old = h.session.activeProjectRoot!;
  const shown = await h.say('like this picture', { pictures: [await picture(h, 'design'), await picture(h, undefined, 'Wool coat')] });
  assert.match(shown.reply, /This will be a new project/);
  const built = await h.say('go ahead');
  assert.equal(built.taskStatus, 'completed', built.reply);
  assert.equal((await projectsIn(h)).length, 2, first);
  assert.equal(await fs.readFile(path.join(old, 'index.html'), 'utf-8'), before);
  assert.match(await read(h, 'index.html'), /<img src="assets\/images\/wool-coat\.png" alt="Wool coat">/);
});

test('ids stay unique and never collide with those of the shop', () => {
  const { d } = plan();
  d.sections = [{ ...d.sections[0], heading: 'Products' }, { ...d.sections[1], heading: 'Products' }, { ...d.sections[2], heading: '' }];
  assert.equal(new Set(sectionIds(d)).size, 3);
  assert.ok(!sectionIds(d).includes('products'));
});
