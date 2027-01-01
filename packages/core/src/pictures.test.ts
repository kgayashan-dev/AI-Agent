import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AssetManager, listZipEntries, OrchestratorResult, pictureFit, ProjectPicture } from './index.js';
import { addPictures, onlyPictures, placePictures } from './agent/site/pictures.js';
import { mergeProjectSpecification } from './agent/spec.js';
import { Harness, harness, page, png, projectsIn, read, roots, siteModel } from './testing/harness.js';

async function library(h: Harness, ...descriptions: string[]) {
  const assets = new AssetManager(path.join(h.root, 'ws'));
  const out = [];
  for (const description of descriptions) {
    const { id, filePath } = await assets.addPicture('image.png', png(), description);
    out.push({ id, source: filePath, description });
  }
  return out;
}
const picture = (description: string, file = `assets/images/${description.replace(/ /g, '-') || 'picture'}.webp`): ProjectPicture => ({ file, source: `/lib/${file}`, description });
const BUILD = 'Create a business website in maroon and white with Home, About, Services and Contact pages and a contact form, as a ZIP.';
const contents = async (r: OrchestratorResult) => (await listZipEntries(r.artifactsCreated.at(-1)!.filePath)).map((e) => e.name).join('\n');

describe('where a picture belongs', () => {
  it('needs every word of the shorter name', () => {
    assert.ok(pictureFit('Linen Shirt', 'white linen shirts') > 0);
    assert.ok(pictureFit('The terrace', 'our terrace') > 0);
    assert.equal(pictureFit('Cotton Shirt', 'linen shirt'), 0);
    assert.equal(pictureFit('Our picture', 'photo'), 0);
  });

  it('gives each picture its own file, once', () => {
    const spec = mergeProjectSpecification(undefined, BUILD)!;
    addPictures(spec, [{ source: '/lib/a.webp', description: 'our terrace' }, { source: '/lib/b.webp', description: 'our terrace' }, { source: '/lib/c.webp', description: '' }], ['assets/images/picture.webp']);
    addPictures(spec, [{ source: '/lib/a.webp', description: 'the terrace' }]);
    assert.deepEqual(spec.pictures!.map((p) => p.file), ['assets/images/our-terrace.webp', 'assets/images/our-terrace-2.webp', 'assets/images/picture-2.webp']);
    assert.equal(spec.pictures![0].description, 'the terrace');
  });

  it('replaces patterns, and another photo only when the user names the place', () => {
    const html = '<main><section class="hero"><h1>A</h1><img src="assets/images/hero.svg" alt="Welcome"></section><section><img src="assets/images/team.svg" alt="Our team"><img src="assets/images/map.svg" alt="Map"></section></main>';
    const pages = new Map([['index.html', html]]);
    const art = (f: string) => f.endsWith('.svg');
    const first = placePictures(pages, [picture('the team'), picture('')], art, 'Use these pictures').get('index.html')!;
    assert.match(first, /src="assets\/images\/the-team\.webp" alt="the team"/);
    assert.match(first, /class="hero"><h1>A<\/h1><img src="assets\/images\/picture\.webp"/, 'a picture without a description opens the page');
    assert.match(first, /map\.svg/);
    const again = new Map([['index.html', first]]);
    assert.equal(placePictures(again, [picture('the garden')], art, 'Use this picture').size, 0, 'no other photo is pushed aside');
    assert.match(placePictures(again, [picture('the garden')], art, 'Use this as the main picture').get('index.html')!, /class="hero"><h1>A<\/h1><img src="assets\/images\/the-garden\.webp" alt="the garden"/);
  });

  it('knows a request that is only about its pictures', () => {
    const team = [picture('the team')];
    assert.ok(onlyPictures('Please use this picture of the team on the about page.', team, ['index.html', 'about.html']));
    assert.ok(!onlyPictures('Use this picture and add a price list', team, ['index.html']));
  });
});

describe('sites with the pictures of the user', () => {
  it('shows fitting pictures, packs only those, and names the others', async () => {
    const h = await harness(siteModel((p) => (p.startsWith('Write the main content of the "About"') ? page('About', `<img src="assets/images/office-building.svg" alt="Office building">`) : undefined)));
    const r = await h.say(BUILD, { pictures: await library(h, 'our office building', 'a parking lot') });
    assert.equal(r.verified, true, r.reply);
    assert.match(await read(h, 'about.html'), /<img src="assets\/images\/our-office-building\.png" alt="our office building">/);
    const prompt = h.prompts.find((p) => p.startsWith('Write the complete file index.html'))!;
    assert.match(prompt, /assets\/images\/our-office-building\.png shows: our office building/);
    const packed = await contents(r);
    assert.match(packed, /our-office-building\.png/);
    assert.doesNotMatch(packed, /parking/);
    assert.match(r.reply, /Your pictures on the site: our office building\./);
    assert.match(r.reply, /Not used, because I found no fitting place: a parking lot\./);
  });

  it('shows a photo once per page when it builds a site', async () => {
    const twice = '<img src="assets/images/terrace.png" alt="Terrace"><p>And again:</p><img src="assets/images/terrace.png" alt="Terrace at night">';
    const h = await harness(siteModel((p) => (p.startsWith('Write the main content of the "About"') ? page('About', twice) : undefined)));
    const r = await h.say(BUILD, { pictures: await library(h, 'terrace') });
    assert.equal(r.verified, true, r.reply);
    const about = await read(h, 'about.html');
    assert.equal(about.match(/terrace\.png/g)!.length, 1);
    assert.match(about, /<img src="assets\/images\/pattern-\d\.svg" alt="">/);
  });

  it('puts later pictures into an existing site without a model call, and into no other site', async () => {
    const h = await harness(siteModel());
    await h.say(BUILD);
    const calls = h.prompts.length;
    const r = await h.say('Here is a photo, use it as the main picture.', { pictures: await library(h, '') });
    assert.equal(r.verified, true, r.reply);
    assert.equal(h.prompts.length, calls, 'nothing for a model to do');
    assert.match(await read(h, 'index.html'), /<img src="assets\/images\/picture\.png"/);
    assert.match(r.reply, /I updated/);

    const question = await h.say('What is in this photo?', { pictures: await library(h, '') });
    assert.match(question.reply, /I cannot look at them/);

    const first = h.session.activeProjectRoot;
    await h.say('Create a new website for a bakery in green and white with Home and Contact pages.');
    assert.notEqual(h.session.activeProjectRoot, first);
    assert.equal((await projectsIn(h)).length, 2);
    assert.doesNotMatch(await read(h, 'index.html'), /picture\.png/);
    assert.ok(!h.session.projectSpec!.pictures?.length);
  });

  it('says so when a picture finds no place, and keeps the site as it was', async () => {
    const h = await harness(siteModel());
    await h.say(BUILD);
    const before = await read(h, 'index.html');
    const r = await h.say('Use this picture.', { pictures: await library(h, 'a red bicycle') });
    assert.equal(r.verified, false);
    assert.match(r.reply, /None of the new pictures is on the site: a red bicycle/);
    assert.equal(await read(h, 'index.html'), before);
  });

  it('does not pretend to see a picture when there is no website', async () => {
    const h = await harness(siteModel());
    const r = await h.say('What is in this photo?', { pictures: await library(h, '') });
    assert.match(r.reply, /I cannot look at them/);
    assert.equal(h.prompts.length, 0);
  });

  it('accepts pictures by content, not by name', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-pic-'));
    roots.push(root);
    const assets = new AssetManager(root);
    await assert.rejects(assets.addPicture('evil.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')), /not a PNG/);
    await assert.rejects(assets.addPicture('a.png', Buffer.from('#!/bin/sh')), /not a PNG/);
    const [a, b] = [await assets.addPicture('../../x.png', png(10, 10)), await assets.addPicture('../../x.png', png(10, 10))];
    assert.notEqual(a.filePath, b.filePath);
    assert.ok(a.filePath.startsWith(path.join(root, 'Asset-Library', 'photos')));
  });
});
