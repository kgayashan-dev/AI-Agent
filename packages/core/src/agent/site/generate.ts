import { InferenceSettings, ProjectPicture, ProjectSpecification, SiteFeature } from '../../types.js';
import type { ModelProvider } from '../../models/provider.js';
import { redactSecrets, wrapUntrustedContent } from '../../security/redactor.js';
import { buildSpecContextSummary, pageTitle } from '../spec.js';
import { FEATURE_CONTRACTS, featuresOn, referenceScript, SitePlan } from './contract.js';
import { classNames } from './markup.js';

export interface Generation {
  text: string;
  truncated: boolean;
}

/** One bounded, tool-free model call that produces a single file. */
export async function generateText(
  provider: ModelProvider,
  settings: InferenceSettings,
  prompt: string,
  signal?: AbortSignal,
): Promise<Generation> {
  let text = '';
  let truncated = false;
  for await (const chunk of provider.chatStream(
    [
      { role: 'system', content: 'You write production-quality website files. Reply with the requested code only, in one code block, with no explanation.' },
      { role: 'user', content: prompt },
    ],
    [],
    settings,
    signal,
  )) {
    if (chunk.type === 'text' && chunk.text) text += chunk.text;
    else if (chunk.type === 'error') throw new Error(chunk.error || 'Model inference error');
    else if (chunk.type === 'done' && chunk.truncated) truncated = true;
  }
  return { text, truncated };
}

/** Existing files are data. They may contain text that looks like instructions. */
const quoteFile = (name: string, body: string) => wrapUntrustedContent(`file:${name}`, redactSecrets(body));

const CONTENT_RULES = [
  'Write specific, realistic copy for this exact purpose. No lorem ipsum, no TODO, no "content goes here", no "Service 1" or "Description of Service 1", no comments standing in for content.',
  'Use only local images: <img src="assets/images/NAME.svg" alt="..."> with short lower-case names. The image files are created for you.',
  'No external URLs, fonts, libraries or icon packs. The site must work offline.',
  'Every button must do something: use <a class="btn" href="PAGE.html"> for links and <button> only where a behaviour is described below.',
];

/** The building blocks the base stylesheet covers. */
const LAYOUT_RULES = [
  'Opening: <section class="hero"><div class="hero-text"><h1>…</h1><p>…</p><a class="btn" href="…">…</a></div><img …></section>',
  'Several items of one kind: <section><h2>…</h2><p class="lead">…</p><div class="grid"><article class="card"><img …><h3>…</h3><p>…</p></article>…</div></section>. Leave out the images unless they show something.',
  'Text beside a picture: <section class="split"><div><h2>…</h2><p>…</p></div><img …></section>',
  'A process: <section><h2>…</h2><ol class="steps"><li><h3>…</h3><p>…</p></li>…</ol></section>',
  'Questions and answers: <section><h2>…</h2><details><summary>…</summary><p>…</p></details>…</section>',
  'Closing invitation: <section class="cta"><h2>…</h2><p>…</p><a class="btn" href="…">…</a></section>',
];
const layoutRules = (inner: boolean) =>
  `The stylesheet already exists. Build the page from these blocks, use at least three different ones, and fill every "…":\n${LAYOUT_RULES.slice(inner ? 1 : 0).map((r) => `- ${r}`).join('\n')}\nEach section is a direct child of <main>. Write no CSS.`;

function featureRules(features: SiteFeature[], spec: ProjectSpecification): string {
  const rules = features.map((f) => FEATURE_CONTRACTS[f]?.html).filter(Boolean) as string[];
  if (features.includes('product_catalogue')) rules.push(`Show at least ${Math.max(spec.minProducts ?? 6, 2)} products.`);
  return rules.length > 0 ? `Required elements, with exactly these ids, classes and attributes:\n${rules.map((r) => `- ${r}`).join('\n')}` : '';
}

/** The user's own pictures go before generated ones. */
function pictureRule(pictures: ProjectPicture[], spec: ProjectSpecification, more = false): string {
  if (pictures.length === 0) return '';
  return [
    `The user supplied ${pictures.length === 1 ? 'this picture' : 'these pictures'}. Use each one that fits this page once, with exactly this address:`,
    ...pictures.map((p) => `- ${p.file}${p.description ? ` shows: ${p.description.slice(0, 160)}` : ''}`),
    spec.features.includes('product_catalogue') ? 'A product shown in a picture is one of the products on the page.' : '',
    more ? 'Other pages can use the rest.' : '',
  ].filter(Boolean).join('\n');
}

const pageList = (plan: SitePlan) => plan.pages.map((p) => `${pageTitle(p)} = ${p}`).join(', ');

export function homePrompt(spec: ProjectSpecification, plan: SitePlan, page: string, pictures: ProjectPicture[] = []): string {
  return [
    `Write the complete file ${page} for this website.`,
    buildSpecContextSummary(spec),
    `Site name: ${plan.siteName}`,
    plan.pages.length > 1 ? `Pages and file names: ${pageList(plan)}. Link to them by file name.` : '',
    `Structure: <!DOCTYPE html>, <head> with a title, then <body> with <header class="site-header"> (logo text and <nav>), <main> with the opening section (heading, one sentence, a call-to-action link) and at least three further sections with real content, then <footer class="site-footer">.`,
    layoutRules(false),
    `Link ${plan.css} in the head and load ${plan.js} with defer. No inline styles and no inline scripts.`,
    featureRules(featuresOn(plan, page), spec),
    `Rules:\n${CONTENT_RULES.map((r) => `- ${r}`).join('\n')}`,
    pictureRule(pictures, spec, plan.pages.length > 1),
    'Finish the file with </body></html>.',
  ].filter(Boolean).join('\n\n');
}

export function innerPagePrompt(spec: ProjectSpecification, plan: SitePlan, page: string, pictures: ProjectPicture[] = []): string {
  return [
    `Write the main content of the "${pageTitle(page)}" page (${page}) of an existing website.`,
    buildSpecContextSummary(spec),
    `Site name: ${plan.siteName}. Pages: ${pageList(plan)}.`,
    'Reply with exactly one <main>...</main> element. The header, navigation and footer already exist, so do not write them.',
    `Start with <section class="page-hero"> containing an <h1> and one sentence, followed by at least two sections of content that belongs on a "${pageTitle(page)}" page. Do not repeat the home page.`,
    layoutRules(true),
    featureRules(featuresOn(plan, page), spec),
    `Rules:\n${CONTENT_RULES.map((r) => `- ${r}`).join('\n')}`,
    pictureRule(pictures, spec, page !== plan.pages.at(-1)),
  ].filter(Boolean).join('\n\n');
}

export function singleFilePrompt(spec: ProjectSpecification, plan: SitePlan, page: string, pictures: ProjectPicture[] = []): string {
  const js = referenceScript(plan, spec.features);
  return [
    `Write the complete self-contained file ${page}: HTML with its content in <main> and all JavaScript in one <script> element before </body>.`,
    buildSpecContextSummary(spec),
    'Styles for text, buttons, forms, lists, tables and the classes "grid", "card", "split", "steps", "btn" and "hero" are added for you, in the right colours. Write a <style> element only for classes of your own, such as a board or a keypad, and use var(--primary), var(--on-primary), var(--card), var(--text) and var(--line) as colours in it. No inline styles.',
    featureRules(featuresOn(plan, page), spec),
    js ? `Working reference code for the required behaviour. Include it and extend it where the requirements ask for more:\n\`\`\`js\n${js}\n\`\`\`` : '',
    `Rules:\n${CONTENT_RULES.map((r) => `- ${r}`).join('\n')}\n- The layout must fit a 390px wide phone without horizontal scrolling.`,
    pictureRule(pictures, spec),
    'Finish the file with </body></html>.',
  ].filter(Boolean).join('\n\n');
}

function paletteRule(plan: SitePlan): string {
  if (plan.palette.length === 0) return 'Choose a restrained palette that suits the purpose, with readable contrast.';
  const strong = plan.palette.find((c) => luminance(c.hex) < 0.6) ?? plan.palette[0];
  return `Required colours: ${plan.palette.map((c) => `${c.name} ${c.hex}`).join(', ')}. Declare them as variables in :root and use them for large visible areas: ${strong.name} for the header, hero, footer and buttons. Text on a dark colour must be light and text on a light colour must be dark.`;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

const STYLE_REPLY = `Reply with CSS rules only. Use var(--primary), var(--on-primary), var(--accent), var(--surface-alt), var(--card), var(--text), var(--muted), var(--line) and var(--radius) instead of fixed colours. Do not write :root, body, @import or url(), and no width above 360px.`;

/** Parts of the pages that use a class, so the model can see what it is styling. */
function excerpts(html: string, classes: string[]): string {
  return classes.slice(0, 12).map((c) => html.slice(Math.max(0, html.search(new RegExp(`<[^<>]*class=["'][^"']*(?<![\\w-])${c}(?![\\w-])`)))).slice(0, 260).replace(/\s+/g, ' ')).join('\n');
}

export function addStylesPrompt(plan: SitePlan, html: string, classes: string[], wishes: string[]): string {
  return [
    `Write extra CSS rules for ${plan.css}. The site already has a complete base stylesheet with colours, type, grid, cards, buttons and forms.`,
    classes.length > 0 ? `These classes have no style yet: ${classes.map((c) => `.${c}`).join(' ')}\nWrite one short rule for each that needs one. Where they are used:\n${quoteFile('html', excerpts(html, classes))}` : '',
    wishes.length > 0 ? `The user also asked for this look:\n${wishes.map((w) => `- ${w.slice(0, 400)}`).join('\n')}` : '',
    STYLE_REPLY,
  ].filter(Boolean).join('\n\n');
}

export function fixStylesPrompt(plan: SitePlan, html: string, own: string, defects: string[]): string {
  return [
    `Fix ${plan.css}. It has these verified problems:\n${defects.slice(0, 8).map((d) => `- ${d.slice(0, 400)}`).join('\n')}`,
    'The base stylesheet is fixed and not shown. Rules you add take priority over it. Reply with all rules below, corrected, plus any rule needed to solve the problems.',
    `Classes in the HTML: ${classNames(html).map((c) => `.${c}`).join(' ')}`,
    STYLE_REPLY,
    `Current added rules:\n${quoteFile(plan.css, own || '(none)')}`,
  ].join('\n\n');
}

export function changeStylesPrompt(plan: SitePlan, html: string, own: string, request: string, unstyled: string[], recoloured: boolean, problems: string[]): string {
  return [
    `Update ${plan.css} of an existing website. The requested change is:\n"${request.slice(0, 1500)}"`,
    'Write only the new CSS rules this change needs. They are added after the existing styles and take priority over them, so repeat nothing.',
    recoloured ? 'The new colours are already in place. Do not set colours again.' : '',
    unstyled.length > 0 ? `Classes without a style yet: ${unstyled.map((c) => `.${c}`).join(' ')}` : '',
    problems.length > 0 ? `Your previous attempt was rejected:\n${problems.slice(0, 6).map((p) => `- ${p.slice(0, 300)}`).join('\n')}` : '',
    `Classes in the HTML: ${classNames(html).map((c) => `.${c}`).join(' ')}`,
    STYLE_REPLY,
    own ? `Rules added earlier:\n${quoteFile(plan.css, own)}` : '',
  ].filter(Boolean).join('\n\n');
}

export function jsPrompt(spec: ProjectSpecification, plan: SitePlan, pages: Map<string, string>): string {
  const own = spec.features.filter((f) => !FEATURE_CONTRACTS[f]);
  const ids = [...pages].map(([p, html]) => `${p}: ${Array.from(html.matchAll(/\bid=["']([^"']+)["']/g)).map((m) => `#${m[1]}`).join(' ') || '(no ids)'}`).join('\n');
  return [
    `Write the complete script ${plan.js}. One file is loaded with "defer" by every page, so check that an element exists before using it.`,
    `Purpose: ${spec.objective}`,
    `Required behaviour:\n${spec.functionalRequirements.map((r) => `- ${r}`).join('\n')}`,
    `Element ids per page:\n${ids}`,
    `Working reference code. Keep it and adapt it only where the requirements ask for more:\n\`\`\`js\n${referenceScript(plan, spec.features)}\n\`\`\``,
    own.includes('interactive_elements') && spec.features.length === 1 ? 'Also add one small interaction using elements that exist in the HTML.' : '',
    spec.statements.length > 0 ? `The user's own words:\n${spec.statements.slice(-8).map((s) => `- ${s.slice(0, 600)}`).join('\n')}` : '',
    'Plain JavaScript only. No libraries, no network requests, no alert(), no eval, no placeholders.',
  ].filter(Boolean).join('\n\n');
}

export function otherFilePrompt(spec: ProjectSpecification, plan: SitePlan, file: string): string {
  return [`Write the complete file ${file} for this project.`, buildSpecContextSummary(spec), `Project files: ${[...plan.pages, plan.css, plan.js].join(', ')}`, 'State only facts that follow from the information above.'].join('\n\n');
}

export function repairPrompt(file: string, current: string, defects: string[], spec: ProjectSpecification, plan: SitePlan, related: Map<string, string>): string {
  const isPage = /\.html?$/i.test(file);
  const context = isPage ? '' : /\.js$/i.test(file)
    ? [...related].filter(([f]) => /\.html?$/i.test(f)).map(([f, html]) => `${f} ids: ${Array.from(html.matchAll(/\bid=["']([^"']+)["']/g)).map((m) => `#${m[1]}`).join(' ')}`).join('\n')
    : '';
  return [
    `Fix ${file}. It has these verified problems:\n${defects.slice(0, 8).map((d) => `- ${d.slice(0, 400)}`).join('\n')}`,
    'Correct every problem, keep everything else unchanged, and reply with the complete corrected file.',
    isPage ? featureRules(featuresOn(plan, file), spec) : '',
    /\.js$/i.test(file) ? `Known-good code for the required behaviour:\n\`\`\`js\n${referenceScript(plan, spec.features)}\n\`\`\`` : '',
    /\.css$/i.test(file) ? paletteRule(plan) : '',
    context,
    `Current ${file}:\n${quoteFile(file, current)}`,
  ].filter(Boolean).join('\n\n');
}

export function modifyPrompt(file: string, current: string, request: string, spec: ProjectSpecification, plan: SitePlan, problems: string[], related: Map<string, string>, pictures: ProjectPicture[] = []): string {
  const isPage = /\.html?$/i.test(file);
  const html = [...related].filter(([f]) => /\.html?$/i.test(f)).map(([, b]) => b).join('\n');
  return [
    `Update ${file} of an existing website. The requested change is:\n"${request.slice(0, 1500)}"`,
    `Apply the part of this change that belongs in ${file}. Keep all other content, ids, classes and behaviour exactly as they are. Reply with the complete updated file, not a fragment and not a diff.`,
    problems.length > 0 ? `Your previous attempt was rejected:\n${problems.slice(0, 6).map((p) => `- ${p.slice(0, 300)}`).join('\n')}` : '',
    isPage ? `${featureRules(featuresOn(plan, file), spec)}\nRules:\n${CONTENT_RULES.map((r) => `- ${r}`).join('\n')}\nFor a new section use these blocks where they fit:\n${LAYOUT_RULES.slice(1).map((r) => `- ${r}`).join('\n')}` : '',
    pictureRule(pictures, spec),
    /\.css$/i.test(file) ? `${paletteRule(plan)}\nClasses in the HTML: ${classNames(html).map((c) => `.${c}`).join(' ')}` : '',
    /\.js$/i.test(file) ? `Reference code for the required behaviour:\n\`\`\`js\n${referenceScript(plan, spec.features)}\n\`\`\`` : '',
    `Current ${file}:\n${quoteFile(file, current)}`,
  ].filter(Boolean).join('\n\n');
}

export function selectFilesPrompt(request: string, files: string[]): string {
  return [
    `A website has these files: ${files.join(', ')}.`,
    `Requested change: ${JSON.stringify(request.slice(0, 800))}`,
    'Which of these files must be edited? Reply with JSON only: {"files":["..."]}. Name as few files as possible.',
  ].join('\n');
}
