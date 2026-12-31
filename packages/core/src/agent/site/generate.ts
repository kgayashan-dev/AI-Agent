import { InferenceSettings, ProjectSpecification, SiteFeature } from '../../types.js';
import type { ModelProvider } from '../../models/provider.js';
import { redactSecrets, wrapUntrustedContent } from '../../security/redactor.js';
import { buildSpecContextSummary, pageTitle } from '../spec.js';
import { FEATURE_CONTRACTS, featuresOn, referenceScript, SitePlan } from './contract.js';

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

function featureRules(features: SiteFeature[], spec: ProjectSpecification): string {
  const rules = features.map((f) => FEATURE_CONTRACTS[f]?.html).filter(Boolean) as string[];
  if (features.includes('product_catalogue')) rules.push(`Show at least ${Math.max(spec.minProducts ?? 6, 2)} products.`);
  return rules.length > 0 ? `Required elements, with exactly these ids, classes and attributes:\n${rules.map((r) => `- ${r}`).join('\n')}` : '';
}

const pageList = (plan: SitePlan) => plan.pages.map((p) => `${pageTitle(p)} = ${p}`).join(', ');

export function homePrompt(spec: ProjectSpecification, plan: SitePlan, page: string): string {
  return [
    `Write the complete file ${page} for this website.`,
    buildSpecContextSummary(spec),
    `Site name: ${plan.siteName}`,
    plan.pages.length > 1 ? `Pages and file names: ${pageList(plan)}. Link to them by file name.` : '',
    `Structure: <!DOCTYPE html>, <head> with a title, then <body> with <header class="site-header"> (logo text and <nav>), <main> with a hero section (class "hero": heading, one sentence, a call-to-action link) and at least three further sections with real content, then <footer class="site-footer">.`,
    `Link ${plan.css} in the head and load ${plan.js} with defer. No inline styles and no inline scripts.`,
    featureRules(featuresOn(plan, page), spec),
    `Rules:\n${CONTENT_RULES.map((r) => `- ${r}`).join('\n')}`,
    'Finish the file with </body></html>.',
  ].filter(Boolean).join('\n\n');
}

export function innerPagePrompt(spec: ProjectSpecification, plan: SitePlan, page: string, home: string): string {
  const classes = classNames(home).filter((c) => !/^(?:site-|menu-|logo|nav)/.test(c)).slice(0, 40);
  return [
    `Write the main content of the "${pageTitle(page)}" page (${page}) of an existing website.`,
    buildSpecContextSummary(spec),
    `Site name: ${plan.siteName}. Pages: ${pageList(plan)}.`,
    'Reply with exactly one <main>...</main> element. The header, navigation and footer already exist, so do not write them.',
    `Start with <section class="page-hero"> containing an <h1> and one sentence, followed by at least two sections of content that belongs on a "${pageTitle(page)}" page. Do not repeat the home page.`,
    classes.length > 0 ? `Reuse these existing CSS classes where they fit: ${classes.join(', ')}.` : '',
    featureRules(featuresOn(plan, page), spec),
    `Rules:\n${CONTENT_RULES.map((r) => `- ${r}`).join('\n')}`,
  ].filter(Boolean).join('\n\n');
}

export function singleFilePrompt(spec: ProjectSpecification, plan: SitePlan, page: string): string {
  const js = referenceScript(plan, spec.features);
  return [
    `Write the complete self-contained file ${page}: HTML with all CSS in one <style> element in the head and all JavaScript in one <script> element before </body>.`,
    buildSpecContextSummary(spec),
    paletteRule(plan),
    featureRules(featuresOn(plan, page), spec),
    js ? `Working reference code for the required behaviour. Include it and extend it where the requirements ask for more:\n\`\`\`js\n${js}\n\`\`\`` : '',
    `Rules:\n${CONTENT_RULES.map((r) => `- ${r}`).join('\n')}\n- The layout must fit a 390px wide phone without horizontal scrolling.`,
    'Finish the file with </body></html>.',
  ].filter(Boolean).join('\n\n');
}

export function classNames(html: string): string[] {
  return Array.from(new Set(Array.from(html.matchAll(/\bclass=["']([^"']+)["']/g)).flatMap((m) => m[1].split(/\s+/)))).filter(Boolean);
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

export function cssPrompt(spec: ProjectSpecification, plan: SitePlan, pages: Map<string, string>): string {
  const html = [...pages.values()].join('\n');
  const generated = spec.features.includes('shopping_cart') ? ['cart-item', 'qty-minus', 'qty-plus', 'remove-item'] : [];
  if (spec.features.includes('todo_list')) generated.push('todo-item', 'done', 'delete-btn');
  if (spec.features.includes('contact_form')) generated.push('form-success', 'form-error');
  return [
    `Write the complete stylesheet ${plan.css} for this website.`,
    `Purpose: ${spec.objective}`,
    spec.visualDesignPreferences.length > 0 ? `Style: ${spec.visualDesignPreferences.join(', ')}` : '',
    paletteRule(plan),
    `Classes used in the HTML: ${[...classNames(html), ...generated].map((c) => `.${c}`).join(' ')}`,
    `Elements to style: body, headings, links, sections, header, nav, footer${/<form/i.test(html) ? ', form, label, input, textarea, button' : ''}.`,
    'Requirements: box-sizing border-box; comfortable spacing; a centred content width of at most 1100px; grids that use repeat(auto-fit, minmax(240px, 1fr)); images with max-width 100%; visible :hover and :focus-visible states; at max-width 640px a single column, .menu-toggle visible, .site-nav hidden until it also has class .open. Above that width .menu-toggle is hidden and .site-nav is a horizontal row.',
    'Do not use url(), @import or fixed widths larger than 360px.',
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

export function modifyPrompt(file: string, current: string, request: string, spec: ProjectSpecification, plan: SitePlan, problems: string[], related: Map<string, string>): string {
  const isPage = /\.html?$/i.test(file);
  const html = [...related].filter(([f]) => /\.html?$/i.test(f)).map(([, b]) => b).join('\n');
  return [
    `Update ${file} of an existing website. The requested change is:\n"${request.slice(0, 1500)}"`,
    `Apply the part of this change that belongs in ${file}. Keep all other content, ids, classes and behaviour exactly as they are. Reply with the complete updated file, not a fragment and not a diff.`,
    problems.length > 0 ? `Your previous attempt was rejected:\n${problems.slice(0, 6).map((p) => `- ${p.slice(0, 300)}`).join('\n')}` : '',
    isPage ? `${featureRules(featuresOn(plan, file), spec)}\nRules:\n${CONTENT_RULES.map((r) => `- ${r}`).join('\n')}` : '',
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

/**
 * Plain stylesheet used when the model repeatedly fails to produce a usable one, so a finished
 * site is not lost to a broken CSS file.
 */
export function fallbackCss(plan: SitePlan): string {
  const dark = plan.palette.filter((c) => luminance(c.hex) < 0.6);
  const light = plan.palette.filter((c) => luminance(c.hex) >= 0.6);
  const primary = dark[0]?.hex ?? '#1f3a5f';
  const accent = dark[1]?.hex ?? light.find((c) => c.hex !== '#ffffff')?.hex ?? primary;
  const surface = light[0]?.hex ?? '#ffffff';
  return `:root { --primary: ${primary}; --accent: ${accent}; --surface: ${surface}; --text: #222222; --on-primary: #ffffff; }
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; line-height: 1.6; color: var(--text); background: var(--surface); }
img, svg { max-width: 100%; height: auto; display: block; border-radius: 8px; }
h1, h2, h3 { line-height: 1.2; color: var(--primary); }
a { color: var(--primary); }
.site-header, header { background: var(--primary); color: var(--on-primary); }
.site-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 1rem; padding: 1rem 1.5rem; }
.site-header a, .site-header h1, .logo { color: var(--on-primary); text-decoration: none; margin: 0; }
.logo { font-size: 1.25rem; font-weight: 700; }
.site-nav { display: flex; flex-wrap: wrap; gap: 1.25rem; }
.site-nav a[aria-current="page"], .site-nav a:hover { text-decoration: underline; text-underline-offset: 4px; }
.menu-toggle { display: none; background: none; border: 0; color: inherit; font-size: 1.5rem; cursor: pointer; }
main > * { max-width: 1100px; margin: 0 auto; padding: 2rem 1.5rem; }
main > img { padding: 0; }
main section img:not([width]) { width: 100%; max-width: 420px; max-height: 260px; object-fit: cover; }
main > .hero, main > .page-hero { max-width: none; background: var(--primary); color: var(--on-primary); text-align: center; padding: 4rem 1.5rem; }
.hero h1, .hero h2, .page-hero h1, .hero a, .page-hero a { color: var(--on-primary); }
.hero img { margin: 1.5rem auto 0; }
.btn, main button:not(.filter-btn) { display: inline-block; padding: 0.7rem 1.4rem; border: 1px solid var(--on-primary); border-radius: 6px; background: var(--primary); color: var(--on-primary); font: inherit; text-decoration: none; cursor: pointer; }
.btn:hover, button:hover { opacity: 0.88; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.product-grid, [class*="grid"], .services, .cards, .features { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1.5rem; }
.card, .product-card, [class*="-card"] { padding: 1.25rem; border: 1px solid rgba(0, 0, 0, 0.12); border-radius: 8px; background: #ffffff; color: #222222; }
.filters { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.5rem; }
.filter-btn { padding: 0.4rem 1rem; border: 1px solid var(--primary); border-radius: 999px; background: #ffffff; color: var(--primary); cursor: pointer; }
.filter-btn.active { background: var(--primary); color: var(--on-primary); }
.cart-items { list-style: none; padding: 0; }
.cart-item, .todo-item { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding: 0.5rem 0; border-bottom: 1px solid rgba(0, 0, 0, 0.12); }
.todo-item.done span { text-decoration: line-through; opacity: 0.6; }
form { display: grid; gap: 0.75rem; max-width: 560px; }
main > form { max-width: 1100px; }
main > form > * { max-width: 560px; }
form br { display: none; }
label { font-weight: 600; }
input:not([type="checkbox"]), textarea, select { width: 100%; padding: 0.6rem; border: 1px solid #8a8a8a; border-radius: 6px; font: inherit; }
textarea { min-height: 140px; }
.form-success { color: #1b6e2c; font-weight: 600; }
.form-error { color: #b00020; font-weight: 600; }
.site-footer, footer { background: var(--primary); color: var(--on-primary); text-align: center; padding: 2rem 1.5rem; }
.site-footer a, footer a, .site-footer h2, .site-footer h3 { color: var(--on-primary); }
@media (max-width: 640px) {
  .menu-toggle { display: inline-block; }
  .site-nav { display: none; width: 100%; flex-direction: column; }
  .site-nav.open { display: flex; }
}
`;
}
