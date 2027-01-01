import fs from 'node:fs/promises';
import path from 'node:path';
import { InferenceSettings, ProjectPicture, ProjectSpecification, TaskStatus, ToolCall, ToolExecutionContext, ToolResult } from '../../types.js';
import type { ModelProvider } from '../../models/provider.js';
import type { ExecutionBroker } from '../../tools/registry.js';
import { BrowserQaReport, QaCheck, runWebsiteBrowserQa } from '../../browser/qa.js';
import { describeFinding, isSerious } from '../../browser/appearance.js';
import { DeliverableScheduler, DeliverableTask, extractCode } from '../deliverableScheduler.js';
import { extractColors, extractFeatures, extractPagesFromPrompt } from '../spec.js';
import { checkSite, Defect, listProjectFiles } from './checks.js';
import { FEATURE_CONTRACTS, planSite, referenceScript, SitePlan, ensureMenuScript } from './contract.js';
import {
  addStylesPrompt, changeStylesPrompt, fixStylesPrompt, generateText, homePrompt, innerPagePrompt, jsPrompt, modifyPrompt, otherFilePrompt, repairPrompt, selectFilesPrompt, singleFilePrompt,
} from './generate.js';
import { inCurrency, renderDesignPage, writeContent } from './designPage.js';
import { composePage, ensureNavigation, ImageNeed, localizeImages, normalizeCss, normalizeHtml, linkCallToAction } from './normalize.js';
import { onlyPictures, pictureName, placePictures, usesPicture } from './pictures.js';
import { arrangePages, isArtwork, onlyNewDesign, wantsNewDesign } from './redesign.js';
import { acceptRules, applyTokens, artPalette, buildStylesheet, freeIds, joinStylesheet, putBaseStyle, splitStylesheet, takeBaseStyle, trimPageStyles, uncoveredClasses, wishedProperties } from './stylesheet.js';

export interface SitePipelineOptions {
  spec: ProjectSpecification;
  root: string;
  /** Specification before this change, used to tell whether the site was in working order. */
  previousSpec?: ProjectSpecification;
  /** Verbatim change request when an existing site is modified; absent when building or resuming. */
  change?: string;
  provider: ModelProvider;
  settings: InferenceSettings;
  broker: ExecutionBroker;
  toolContext: ToolExecutionContext;
  screenshotDir: string;
  signal?: AbortSignal;
  onStatus: (phase: string, message: string) => void;
  onTaskStatus: (status: TaskStatus) => void;
  onTool: (event: 'start' | 'result', call: ToolCall, label: string, result?: ToolResult) => void;
  /** Replaceable in tests that must not start Chromium. */
  browserQa?: typeof runWebsiteBrowserQa;
}

export interface SitePipelineResult {
  /** Written from known-good code after the model had failed twice. The user is told. */
  standardFiles: string[];
  /** Filler text that a changed project already contained. */
  existingFiller: string[];
  /** The site still has its stylesheet from before the application had its own, and it shows. */
  olderDesign: boolean;
  /** The user's pictures: what the pages show, and what found no place. */
  pictures: { shown: string[]; unused: string[] };
  verified: boolean;
  defects: Defect[];
  browserQa?: BrowserQaReport;
  filesWritten: string[];
  scheduler: DeliverableScheduler;
  /** The change could not be verified, so the previous working files were put back. */
  restored: boolean;
  /** For a change request: whether its effect could be confirmed, not merely that files changed. */
  changeEvidence?: { status: 'verified' | 'implemented' | 'failed'; detail: string };
}

const isHtml = (f: string) => /\.html?$/i.test(f);
const isCss = (f: string) => /\.css$/i.test(f);
const isJs = (f: string) => /\.js$/i.test(f);
const STYLE_REQUEST = /\b(colou?rs?|font|style|css|spacing|margin|padding|background|theme|bigger|smaller|larger|width|height|align|cent(?:er|re)|rounded|shadow|layout|responsive|mobile|dark\s+mode|hover|gradient|size)\b/i;
/** Wishes about the look that the design settings cannot express. */
const STYLE_DETAIL = /\b(uppercase|capital letters|italic|underlin\w+|sticky|shadows?|gradients?|glassmorphism|rounded|square corners|animat\w+|hover|transparent|bigger|larger|smaller|cent(?:er|re)d|full[- ]width|fonts?)\b/i;
const REDACTED = /\[REDACTED(?:_[A-Z_]+)?\]|<\/?untrusted_data/;

/**
 * Builds or changes a website. The application owns the order of work, every check and the verdict;
 * the model only ever writes one file at a time.
 */
export class SitePipeline {
  private readonly plan: SitePlan;
  private readonly written = new Set<string>();
  private readonly scheduler: DeliverableScheduler;
  private callSeq = 0;
  /** Files for which the application's own known-good code was used. */
  private readonly standard = new Set<string>();
  private readonly recoloured = new Set<string>();
  /** The requested colours are in place, without a model call. */
  private recolouredSite = false;
  private readonly knownFiller = new Set<string>();
  /** Pictures that are still in the library, and those added with this request. */
  private pictures: ProjectPicture[] = [];
  private fresh: ProjectPicture[] = [];

  constructor(private readonly o: SitePipelineOptions) {
    this.plan = planSite(o.spec);
    this.scheduler = new DeliverableScheduler(o.spec.requiredFiles, o.spec.objective);
  }

  /** Runs the same checks without generating anything. Used before exporting an existing site. */
  async verifyOnly(): Promise<SitePipelineResult> {
    const existing = await listProjectFiles(this.o.root);
    this.scheduler.syncCompletedFiles(existing);
    for (const t of this.scheduler.getAllTasks()) t.attempts = 3;
    const result = await this.verifyAndRepair();
    return { ...result, filesWritten: [], scheduler: this.scheduler, restored: false, standardFiles: [], existingFiller: [], olderDesign: false, pictures: { shown: [], unused: [] } };
  }

  async run(): Promise<SitePipelineResult> {
    const before = await this.snapshot();
    this.o.onTaskStatus('implementing');
    await this.findPictures();
    // Filler text that was there before is the user's to replace. It is mentioned, not rewritten.
    if (this.o.change) for (const d of await checkSite(this.o.root, this.o.spec)) if (/filler text/.test(d.message)) this.knownFiller.add(d.message);
    const wasWorking = this.o.change && this.o.previousSpec ? (await checkSite(this.o.root, this.o.previousSpec)).every((d) => this.knownFiller.has(d.message)) : false;

    // Work already on disk is kept only if it passes the same checks as new work. References to
    // files that do not exist yet are no fault of the page that contains them.
    const initial = await this.defects();
    const absent = new Set(initial.filter((d) => d.code === 'missing_file').map((d) => d.file));
    const preexisting = this.o.spec.requiredFiles.filter((f) => before.has(f));
    const broken = (d: Defect) => !(d.code === 'reference' && [...absent].some((a) => d.message.includes(`"${a}"`)));
    const usable = preexisting.filter((f) => !initial.some((d) => d.file === f && broken(d)));
    this.scheduler.syncCompletedFiles(this.o.change ? preexisting : usable);

    let changeFiles: string[] = [];
    let satisfied: string | undefined;
    let redesigned = false;
    if (this.o.change) {
      redesigned = await this.redesign(this.o.change);
      if (!redesigned) satisfied = await this.alreadyPresent(this.o.change);
      const placed = await this.placePictures(this.o.change);
      const done = (redesigned && onlyNewDesign(this.o.change)) || placed.length > 0 && onlyPictures(this.o.change, this.fresh, this.plan.pages) && (await this.pictureUse(this.fresh)).unused.length === 0;
      if (done && placed.length > 0) this.o.onStatus('planning', `Pictures go into: ${placed.join(', ')}`);
      if (!satisfied && !done) changeFiles = await this.selectChangeFiles(this.o.change, preexisting, [...absent]);
      if (!done) this.o.onStatus('planning', changeFiles.length > 0 ? `Files to change: ${changeFiles.join(', ')}` : 'No existing file needs to change');
    }

    await this.generatePending();
    if (this.o.change) {
      if (!redesigned) await this.restyle(this.o.change);
      for (const f of changeFiles) await this.modify(f, this.o.change);
    }
    await this.placePictures(this.o.change ?? this.o.spec.statements.join('\n'));
    await this.refreshNavigation();

    let result = await this.verifyAndRepair();
    if ((!this.o.change || redesigned) && result.verified && result.browserQa) result.browserQa = await this.improveLooks(result.browserQa);
    const newLook = redesigned && onlyNewDesign(this.o.change!) ? { status: 'verified' as const, detail: `New design applied to: ${[...this.written].filter((f) => isHtml(f) || isCss(f)).sort().join(', ')}` } : undefined;
    let changeEvidence = newLook ?? (satisfied
      ? { status: 'verified' as const, detail: satisfied }
      : this.o.change ? await this.confirmChange(this.o.change, before) : undefined);
    if (changeEvidence?.status === 'failed' && result.verified) {
      this.o.onStatus('correcting', changeEvidence.detail);
      this.o.onTaskStatus('correcting');
      for (const f of changeFiles) await this.modify(f, this.o.change!, [changeEvidence.detail]);
      result = await this.verifyAndRepair();
      changeEvidence = await this.confirmChange(this.o.change!, before);
    }

    const verified = result.verified && changeEvidence?.status !== 'failed';
    let restored = false;
    if (!verified && wasWorking) {
      restored = await this.restore(before);
    }
    if (changeEvidence?.status === 'failed') result.defects.push({ file: changeFiles[0] ?? this.plan.pages[0], code: 'requirement', message: changeEvidence.detail });
    return { ...result, verified, filesWritten: [...this.written], scheduler: this.scheduler, restored, changeEvidence, standardFiles: [...this.standard], existingFiller: [...this.knownFiller], olderDesign: Boolean(result.browserQa?.appearance?.some(isSerious)) && (await this.hasOlderDesign()), pictures: await this.pictureUse(this.fresh) };
  }

  // ---- older sites ---------------------------------------------------------------------------

  /** A site made here before there was a base stylesheet. Sites from elsewhere keep their own. */
  private async hasOlderDesign(): Promise<boolean> {
    if (this.o.spec.singleFile) return false;
    const css = await this.read(this.plan.css);
    return css !== null && !splitStylesheet(css) && (/\/\* Navigation: a row on wide screens/.test(css) || (await this.artwork()).length > 0);
  }

  private async artwork(): Promise<Array<{ file: string; svg: string }>> {
    const out: Array<{ file: string; svg: string }> = [];
    for (const file of (await listProjectFiles(this.o.root)).filter((f) => /\.svg$/i.test(f))) {
      const svg = (await this.read(file)) ?? '';
      if (isArtwork(svg)) out.push({ file, svg });
    }
    return out;
  }

  /** Gives an older site the present design: stylesheet, blocks and pictures. No model is involved. */
  private async redesign(request: string): Promise<boolean> {
    if (!wantsNewDesign(request) || !(await this.hasOlderDesign())) return false;
    this.o.onStatus('generating', `Moving the site to the present design: ${this.plan.pages.length} pages and ${this.plan.css}`);
    const arranged = await arrangePages(htmlOnly(await this.readRequired()));
    if (!(await this.write(this.plan.css, buildStylesheet(this.plan.design)))) return false;
    for (const [file, html] of arranged) await this.write(file, html);
    for (const { file, svg } of await this.artwork()) {
      await this.writeImage({ file, title: svg.match(/<title>([^<]*)<\/title>/)?.[1] ?? '', variant: /hero|banner|cover/i.test(file) ? 'hero' : 'category' });
    }
    return true;
  }

  // ---- pictures of the user -------------------------------------------------------------------

  private async findPictures(): Promise<void> {
    const there = await Promise.all((this.o.spec.pictures ?? []).map((p) => fs.access(p.source).then(() => true, () => false)));
    this.pictures = (this.o.spec.pictures ?? []).filter((_p, i) => there[i]);
    const earlier = new Set(this.o.previousSpec?.pictures?.map((p) => p.source));
    this.fresh = this.pictures.filter((p) => !earlier.has(p.source));
  }

  /** Replaces generated patterns by the new pictures that belong there. Returns the changed pages. */
  private async placePictures(request: string): Promise<string[]> {
    if (this.fresh.length === 0) return [];
    const artwork = new Set<string>();
    for (const f of await listProjectFiles(this.o.root)) if (/\.svg$/i.test(f) && /<svg[^>]*\bdata-artwork=/.test((await this.read(f)) ?? '')) artwork.add(f);
    const changed = placePictures(htmlOnly(await this.readRequired()), this.fresh, (f) => artwork.has(f), request);
    for (const [page, html] of changed) await this.write(page, html);
    return [...changed.keys()];
  }

  private async pictureUse(pictures: ProjectPicture[]): Promise<{ shown: string[]; unused: string[] }> {
    const pages = [...htmlOnly(await this.readRequired()).values()];
    const shown = pictures.filter((p) => pages.some((html) => usesPicture(html, p)));
    return { shown: shown.map(pictureName), unused: pictures.filter((p) => !shown.includes(p)).map(pictureName) };
  }

  /** Pictures a page may use, those without a place first. */
  private async offered(nameless = false): Promise<ProjectPicture[]> {
    const pages = [...htmlOnly(await this.readRequired()).values()];
    return this.pictures.filter((p) => (p.description || nameless) && !pages.some((html) => usesPicture(html, p))).slice(0, 12);
  }

  // ---- generation ----------------------------------------------------------------------------

  private async generatePending(): Promise<void> {
    for (let task = this.scheduler.getNextPendingTask(); task; task = this.scheduler.getNextPendingTask()) {
      this.throwIfAborted();
      await this.produce(task);
    }
  }

  private async produce(task: DeliverableTask): Promise<void> {
    task.status = 'running';
    task.attempts++;
    const { done, total } = this.scheduler.progress();
    const fixing = task.defects.length > 0;
    this.o.onStatus(fixing ? 'correcting' : 'generating', `${fixing ? 'Correcting' : 'Creating'} ${task.filePath} (${Math.min(done + 1, total)} of ${total}${task.attempts > 1 ? `, attempt ${task.attempts}` : ''})${fixing ? `: ${task.defects[0].slice(0, 220)}` : ''}`);
    const defects = task.defects;
    task.defects = [];

    if (task.kind === 'svg') {
      const ok = await this.writeImage({ file: task.filePath, title: '', variant: /hero|banner|cover/i.test(task.filePath) ? 'hero' : 'category' });
      task.status = ok ? 'completed' : 'failed';
      return;
    }

    const content = await this.compose(task, defects);
    if (content === null) {
      // Nothing was written, so the checks below will report the file and may queue it again.
      task.status = 'failed';
      task.verificationResult = `The model did not return a complete ${task.filePath}`;
      if (task.attempts < 3) task.status = 'pending';
      return;
    }
    task.status = (await this.write(task.filePath, content)) ? 'completed' : 'failed';
  }

  /** First a full generation, then a targeted repair, then a fresh start or known-good code. */
  private async compose(task: DeliverableTask, defects: string[]): Promise<string | null> {
    const { spec } = this.o;
    const file = task.filePath;
    const lastTry = task.attempts >= 3;
    this.standard.delete(file);
    // A new stylesheet has none of the earlier corrections.
    if (isCss(file) || spec.singleFile) this.recoloured.clear();
    if (lastTry && isCss(file)) {
      this.standard.add(file);
      return buildStylesheet(this.plan.design);
    }
    // Features without known-good code (a site-specific button, say) still need the model.
    const reference = lastTry && isJs(file) ? referenceScript(this.plan, spec.features).trim() : '';
    if (reference) {
      this.standard.add(file);
      return reference + '\n';
    }
    const current = await this.read(file);
    const texts = await this.readRequired();
    const followed = this.followed();
    if (followed && file === this.plan.pages[0]) return this.composeDesign(defects);
    // Every behaviour of such a site has known-good code, so there is nothing left for a model to write.
    if (followed && isJs(file) && spec.features.every((f) => FEATURE_CONTRACTS[f])) return this.designScript();
    const repairing = defects.length > 0 && current !== null && !lastTry;
    const home = texts.get(this.plan.pages[0]);
    const inner = isHtml(file) && file !== this.plan.pages[0] && Boolean(home) && !repairing;

    const sheet = isCss(file) && current !== null ? splitStylesheet(current) : null;
    // A stylesheet the user brought along is repaired as a whole, as before.
    if (isCss(file) && (sheet || !repairing)) return this.composeStyles(sheet, defects, [...htmlOnly(texts).values()].join('\n'));

    const page = spec.singleFile && isHtml(file);
    const kept = page && current !== null ? takeBaseStyle(current) : { html: current ?? '', css: null };
    let prompt: string;
    if (repairing) prompt = repairPrompt(file, kept.html, defects, spec, this.plan, texts);
    else if (isHtml(file)) {
      const pictures = await this.offered();
      prompt = spec.singleFile ? singleFilePrompt(spec, this.plan, file, pictures) : inner ? innerPagePrompt(spec, this.plan, file, pictures) : homePrompt(spec, this.plan, file, pictures);
    }
    else if (isJs(file)) prompt = jsPrompt(spec, this.plan, htmlOnly(texts));
    else prompt = otherFilePrompt(spec, this.plan, file);
    if (defects.length > 0 && !repairing) prompt += `\n\nEarlier attempts had these problems; avoid them:\n${defects.slice(0, 6).map((d) => `- ${d}`).join('\n')}`;

    const reply = await generateText(this.o.provider, this.o.settings, prompt, this.o.signal);
    const { code, incomplete } = extractCode(reply.text, path.extname(file).toLowerCase(), reply.truncated);
    if (!code || incomplete || REDACTED.test(code)) return null;
    if (inner) return composePage(home!, code, file, this.plan);
    if (page && repairing) return kept.css ? putBaseStyle(code, kept.css) : code;
    if (page) return putBaseStyle(this.wishes().length > 0 ? code : trimPageStyles(code), buildStylesheet(this.plan.design));
    return code;
  }

  /** The first version of a site that follows a design. Later changes treat it like any other site. */
  private followed(): boolean {
    return Boolean(this.o.spec.design && !this.o.spec.design.built && !this.o.change);
  }

  private async composeDesign(defects: string[]): Promise<string | null> {
    const { spec } = this.o;
    const content = await writeContent(this.o.provider, this.o.settings, spec, this.plan, await this.offered(), defects, this.o.signal);
    if ('problems' in content) {
      this.o.onStatus('correcting', `Texts are missing: ${content.problems[0]}`);
      return null;
    }
    const html = renderDesignPage(spec, this.plan, content.texts);
    if (REDACTED.test(html)) return null;
    if (!spec.singleFile) return html;
    return putBaseStyle(html.replace('</body>', () => `<script>\n${this.designScript()}</script>\n</body>`), buildStylesheet(this.plan.design));
  }

  private designScript(): string {
    const { features, design } = this.o.spec;
    const forms = design!.sections.some((s) => s.layout === 'newsletter') && !features.includes('contact_form') ? ['contact_form' as const] : [];
    return `${inCurrency(referenceScript(this.plan, [...features, ...forms]).trim(), design!)}\n`;
  }

  private wishes(): string[] {
    return this.o.spec.statements.filter((s) => STYLE_DETAIL.test(s));
  }

  /** The base stylesheet, plus the model's rules for what it does not cover. Often that is nothing. */
  private async composeStyles(sheet: ReturnType<typeof splitStylesheet>, defects: string[], html: string): Promise<string | null> {
    const base = sheet ?? splitStylesheet(buildStylesheet(this.plan.design))!;
    const fixing = sheet !== null && defects.length > 0;
    const classes = uncoveredClasses(html, fixing ? '' : base.own);
    const wishes = this.wishes();
    if (!fixing && classes.length === 0 && wishes.length === 0) return joinStylesheet(base.base, base.own);
    const prompt = fixing ? fixStylesPrompt(this.plan, html, base.own, defects) : addStylesPrompt(this.plan, html, classes, wishes);
    const rules = await this.styleRules(prompt, [...classes, ...freeIds(html)], fixing || (wishes.length > 0 && wishedProperties(wishes)));
    if (rules === null) return null;
    return joinStylesheet(base.base, fixing ? rules : `${base.own}\n${rules}`);
  }

  private async styleRules(prompt: string, names: string[], any: Parameters<typeof acceptRules>[2]): Promise<string | null> {
    const reply = await generateText(this.o.provider, this.o.settings, prompt, this.o.signal);
    const { code, incomplete } = extractCode(reply.text, '.css', reply.truncated);
    return !code || incomplete || REDACTED.test(code) ? null : acceptRules(code, names, any);
  }

  /** New colours or a new style are design settings, so they need no model and cannot damage the rest. */
  private async restyle(request: string): Promise<void> {
    const { spec, previousSpec } = this.o;
    if (!previousSpec) return;
    const coloursChanged = spec.colors.join() !== previousSpec.colors.join();
    const styleChanged = spec.visualDesignPreferences.join() !== previousSpec.visualDesignPreferences.join() && /\b(?:styles?|design|look|feel|theme|mode)\b/i.test(request);
    if (!coloursChanged && !styleChanged) return;
    const file = spec.singleFile ? this.plan.pages[0] : this.plan.css;
    const current = await this.read(file);
    const page = spec.singleFile && current !== null ? takeBaseStyle(current) : null;
    const sheet = splitStylesheet((page ? page.css : current) ?? '');
    if (!sheet) return;
    this.o.onStatus('generating', `Applying the new ${coloursChanged ? 'colours' : 'style'} to ${file}`);
    const css = applyTokens(sheet, this.plan.design, styleChanged);
    if (!(await this.write(file, page ? putBaseStyle(page.html, css) : css))) return;
    this.recolouredSite = coloursChanged;
    if (!coloursChanged) return;
    for (const f of (await listProjectFiles(this.o.root)).filter((f) => /\.svg$/i.test(f))) {
      const svg = await this.read(f);
      const variant = svg?.match(/<svg[^>]*\bdata-artwork="(hero|product|category)"/)?.[1] as ImageNeed['variant'] | undefined;
      if (variant) await this.writeImage({ file: f, title: svg!.match(/<title>([^<]*)<\/title>/)?.[1] ?? '', variant });
    }
  }

  /** Adds rules to a stylesheet made here. The base is never sent to the model or rewritten by it. */
  private async modifyStyles(file: string, sheet: { base: string; own: string }, request: string, problems: string[]): Promise<void> {
    const html = [...htmlOnly(await this.readRequired()).values()].join('\n');
    const classes = uncoveredClasses(html, sheet.own);
    // Colours are design settings. What is left of the request decides whether the base may be restyled.
    const styling = STYLE_REQUEST.test(this.recolouredSite ? request.replace(/\b(?:colou?rs?|theme|background)\b/gi, '') : request);
    if (classes.length === 0 && (!styling || (this.recolouredSite && onlyColours(request)))) return;
    for (let attempt = 1; attempt <= 2; attempt++) {
      this.throwIfAborted();
      this.o.onStatus('generating', `Adding styles to ${file}${attempt > 1 ? ' (second attempt)' : ''}`);
      const rules = await this.styleRules(changeStylesPrompt(this.plan, html, sheet.own, request, classes, this.recolouredSite, problems), [...classes, ...freeIds(html)], styling);
      if (rules) {
        await this.write(file, joinStylesheet(sheet.base, `${sheet.own}\n${rules}`));
        return;
      }
      problems = ['The reply contained no complete CSS rule for this change'];
    }
    this.o.onStatus('correcting', `Kept ${file} unchanged: ${problems[0]}`);
  }

  private async modify(file: string, request: string, problems: string[] = []): Promise<void> {
    const stored = await this.read(file);
    if (stored === null) return;
    const sheet = isCss(file) ? splitStylesheet(stored) : null;
    if (sheet) return this.modifyStyles(file, sheet, request, problems);
    const { html: original, css: baseStyle } = this.o.spec.singleFile && isHtml(file) ? takeBaseStyle(stored) : { html: stored, css: null };
    if (baseStyle && this.recolouredSite && onlyColours(request)) return;
    const texts = await this.readRequired();
    for (let attempt = 1; attempt <= 2; attempt++) {
      this.throwIfAborted();
      this.o.onStatus('generating', `Updating ${file}${attempt > 1 ? ' (second attempt)' : ''}`);
      const reply = await generateText(this.o.provider, this.o.settings, modifyPrompt(file, original, request, this.o.spec, this.plan, problems, texts, isHtml(file) ? await this.offered(true) : []), this.o.signal);
      const { code, incomplete } = extractCode(reply.text, path.extname(file).toLowerCase(), reply.truncated);
      problems = incomplete || !code ? ['The reply was cut off before the end of the file'] : lostContent(file, original, code, request);
      if (problems.length === 0) {
        await this.write(file, baseStyle ? putBaseStyle(code, baseStyle) : code);
        return;
      }
    }
    this.o.onStatus('correcting', `Kept ${file} unchanged: ${problems[0]}`);
  }

  /**
   * A later message may repeat a requirement that is already built and tested, or only ask for the
   * ZIP. Rewriting files for that would risk working code for nothing.
   */
  private async alreadyPresent(request: string): Promise<string | undefined> {
    const previous = this.o.previousSpec;
    const latest = this.o.spec.changes.at(-1);
    if (!previous || !latest || latest.message !== request.trim()) return undefined;
    if (latest.summary.some((s) => s !== 'deliver as ZIP')) return undefined;
    // "Another form", "on the home page", "make it bigger" ask for something new even if every word is known.
    if (/\b(another|second|extra|more|different|change|make|fix|move|update|improve|redesign|replace|remove|(?:to|on|in|at|for)\s+(?:the|every|each|all|my|our)\b)/i.test(request)) return undefined;
    const { add } = extractFeatures(request);
    const pages = extractPagesFromPrompt(request);
    const zipOnly = /\b(zip|archive|download)/i.test(request);
    if (add.length + pages.length === 0 && !zipOnly) return undefined;
    // Any detail that is not on the site yet ("... with a phone field") makes it a real change.
    const site = [...(await this.readRequired()).values()].join('\n').toLowerCase();
    const words = (request.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !FILLER.has(w) && !/^(?:zip|archiv|download|packag|provid|deliver|complet|finish|interactiv|project|final)/.test(w));
    if (words.some((w) => !site.includes(w.replace(/(?:ies|s)$/, '')))) return undefined;
    const had = [...add.map((f) => f.replace(/_/g, ' ')), ...pages];
    return had.length > 0 ? `Already part of the site: ${had.join(', ')}. No files needed to change` : 'No files needed to change';
  }

  private async selectChangeFiles(request: string, existing: string[], absent: string[]): Promise<string[]> {
    const { spec } = this.o;
    if (spec.singleFile) return existing.filter(isHtml).slice(0, 1);
    const named = existing.filter((f) => request.toLowerCase().includes(f.toLowerCase()));
    const picked = new Set(named);
    const text = request.toLowerCase();
    const pages = existing.filter(isHtml);
    const mentioned = pages.filter((p) => p !== 'index.html' && new RegExp(`\\b${p.replace(/\.html?$/i, '').replace(/-/g, '[ -]')}\\b`, 'i').test(text));
    const { add } = extractFeatures(request);
    const behaviour = /\b(click|toggle|filter|search|validat|calculat|slider|carousel|modal|accordion|tabs?|menu|cart|checkout|form|button|script|function|sort|dark\s+mode|counter|animate)/i.test(text) || add.length > 0;
    const style = STYLE_REQUEST.test(text) || spec.changes.at(-1)?.summary.some((s) => /^colours|^style/.test(s));
    const content = /\b(add|include|insert|section|text|heading|title|image|remove|delete|replace|rename|write|content|paragraph|testimonials?|faq|pricing|team|footer|header|hero|link|phone|address|email|products?)\b/i.test(text);
    const visualOnly = style && !/\b(add|include|insert|section|text|image|testimonials?|toggle|button)\b/i.test(text);
    // A request that is fully satisfied by a new page needs no edits beyond navigation.
    const onlyNewPages = absent.some(isHtml) && !style && !mentioned.length && add.length === 0;
    if (onlyNewPages) return [...picked];

    if (picked.size === 0) {
      if (visualOnly && !behaviour) picked.add(this.plan.css);
      else if (content || behaviour || style) {
        const owners = add.map((f) => this.plan.owner[f]).filter((p): p is string => Boolean(p) && existing.includes(p!));
        const targets = mentioned.length > 0 ? mentioned : owners.length > 0 ? owners : /\b(home|hero|landing|main)\b/i.test(text) ? [this.plan.pages[0]] : [];
        if (targets.length > 0) {
          targets.forEach((t) => picked.add(t));
          picked.add(this.plan.css);
          if (behaviour) picked.add(this.plan.js);
        }
      }
    }
    if (picked.size === 0) {
      const reply = await generateText(this.o.provider, { ...this.o.settings, maxTokens: 200 }, selectFilesPrompt(request, existing), this.o.signal);
      for (const f of existing) if (reply.text.includes(`"${f}"`)) picked.add(f);
      if (picked.size === 0) [this.plan.pages[0], this.plan.css].forEach((f) => picked.add(f));
      if ([...picked].some(isHtml)) picked.add(this.plan.css);
    }
    // Markup first: styles and scripts are then written against the updated pages.
    const rank = (f: string) => (isHtml(f) ? 0 : isCss(f) ? 1 : 2);
    return [...picked].filter((f) => existing.includes(f)).sort((a, b) => rank(a) - rank(b));
  }

  // ---- verification --------------------------------------------------------------------------

  private testInBrowser(patience: number, screenshots = this.o.screenshotDir): Promise<BrowserQaReport> {
    return (this.o.browserQa ?? runWebsiteBrowserQa)(this.o.root, screenshots, {
      patience,
      pages: this.plan.pages,
      features: this.o.spec.features,
      minProducts: this.o.spec.minProducts,
      palette: this.plan.palette,
      signal: this.o.signal,
    });
  }

  /**
   * One attempt to correct what looks wrong on a new site that works. The result is kept only if the
   * site still passes every test and looks better by the same measurements.
   */
  private async improveLooks(report: BrowserQaReport): Promise<BrowserQaReport> {
    const wrong = (report.appearance ?? []).filter(isSerious);
    const stored = wrong.length > 0 && !this.o.spec.singleFile ? await this.read(this.plan.css) : null;
    const sheet = splitStylesheet(stored ?? '');
    if (!stored || !sheet) return report;
    this.o.onTaskStatus('correcting');
    this.o.onStatus('correcting', `Improving the look: ${describeFinding(wrong[0], this.plan.pages.length)}`);
    const html = [...htmlOnly(await this.readRequired()).values()].join('\n');
    const rules = await this.styleRules(fixStylesPrompt(this.plan, html, sheet.own, wrong.map((f) => describeFinding(f, this.plan.pages.length))), [], true);
    if (rules && (await this.write(this.plan.css, joinStylesheet(sheet.base, rules))) && (await this.defects()).length === 0) {
      this.o.onTaskStatus('testing');
      this.o.onStatus('testing', 'Testing the improved look');
      // Pictures of a rejected attempt must not replace those of the version that is kept.
      const trial = `${this.o.screenshotDir}-trial`;
      try {
        const next = await this.testInBrowser(1, trial);
        if (next.passed && next.appearance && next.appearance.filter(isSerious).length < wrong.length) {
          await fs.cp(trial, this.o.screenshotDir, { recursive: true }).catch(() => {});
          return { ...next, screenshots: next.screenshots.map((f) => path.join(this.o.screenshotDir, path.basename(f))) };
        }
      } finally {
        await fs.rm(trial, { recursive: true, force: true });
      }
    }
    this.o.onStatus('correcting', 'The correction did not help; keeping the tested version');
    await this.call('write_file', { path: this.plan.css, content: stored }, `Restoring ${this.plan.css}`, this.plan.css);
    return report;
  }

  private async verifyAndRepair(): Promise<{ verified: boolean; defects: Defect[]; browserQa?: BrowserQaReport }> {
    let browserQa: BrowserQaReport | undefined;
    let defects: Defect[] = [];
    let previous = '';
    let repeats = 0;
    let ownFixes = 0;
    // Each file has its own attempt limit; this bounds the loop as a whole. A fix made by the application
    // itself does not use up a round, so its result is always tested.
    for (let round = 0; round < 8 + ownFixes; round++) {
      this.throwIfAborted();
      this.o.onTaskStatus('testing');
      this.o.onStatus('validating', 'Checking files, links and syntax');
      defects = await this.defects();
      if (defects.length === 0) {
        this.o.onStatus('testing', 'Testing in a real browser at desktop and mobile size');
        browserQa = await this.testInBrowser(1);
        this.throwIfAborted();
        if (browserQa.available && !browserQa.passed && !browserQa.checks.some((c) => c.status === 'failed')) {
          // Cut short by a time limit. That says more about a busy computer than about the site.
          this.o.onStatus('testing', 'The browser test ran out of time; testing again with more');
          browserQa = await this.testInBrowser(3);
          this.throwIfAborted();
        }
        if (browserQa.passed) return { verified: true, defects: [], browserQa };
        // An untested site is not a tested one, but regenerating files cannot fix a missing browser.
        if (!browserQa.available) return { verified: false, defects: [], browserQa };
        const recoloured = ownFixes < 8 && (await this.fixContrast(browserQa));
        if ((ownFixes < 8 && (await this.fixDeadButtons(browserQa))) || recoloured) {
          ownFixes++;
          continue;
        }
        defects = this.defectsFromQa(browserQa);
      }
      const key = defects.map((d) => `${d.file}:${d.message}`).sort().join('|');
      repeats = key === previous ? repeats + 1 : 0;
      previous = key;
      if (repeats >= 2) break;
      this.o.onTaskStatus('correcting');
      if (this.scheduler.requeue(defects).length === 0) break;
      await this.generatePending();
      await this.refreshNavigation();
    }
    return { verified: false, defects, browserQa };
  }

  /**
   * Maroon headings on a maroon header are the most common flaw of a generated stylesheet. The browser
   * knows the element and its background, so the colour is corrected here and tested again, which
   * keeps the rest of the design. Anything that still fails goes to the model as usual.
   */
  private async fixContrast(report: BrowserQaReport): Promise<boolean> {
    const fresh = (report.contrastFixes ?? []).filter((f) => !this.recoloured.has(f.selector));
    const file = this.o.spec.singleFile ? this.plan.pages[0] : this.plan.css;
    const current = fresh.length > 0 ? await this.read(file) : undefined;
    if (!current) return false;
    for (const f of fresh) this.recoloured.add(f.selector);
    const rules = `/* Text colours corrected after the browser test */\n${fresh.map((f) => `body ${f.selector.replace(/^body /, '')} { color: ${f.color}; }`).join('\n')}\n`;
    const at = isCss(file) ? current.length : current.lastIndexOf('</style>');
    if (at < 0) return false;
    this.o.onStatus('correcting', `Correcting ${fresh.length} text colour(s) in ${file}`);
    return this.write(file, `${current.slice(0, at).trimEnd()}\n\n${rules}${current.slice(at)}`);
  }

  /** A "Get started" button that does nothing becomes a link to the page it is about. */
  private async fixDeadButtons(report: BrowserQaReport): Promise<boolean> {
    let fixed = false;
    for (const page of new Set((report.deadButtons ?? []).map((d) => d.page))) {
      const html = this.o.spec.singleFile ? undefined : await this.read(page);
      if (!html) continue;
      const out = linkCallToAction(html, page, this.plan, report.deadButtons!.filter((d) => d.page === page).map((d) => d.label));
      if (out === html) continue;
      this.o.onStatus('correcting', `Turning a button without a function into a link in ${page}`);
      fixed = (await this.write(page, out)) || fixed;
    }
    return fixed;
  }

  private defectsFromQa(report: BrowserQaReport): Defect[] {
    const exhausted = (f: string) => (this.scheduler.get(f)?.attempts ?? 3) >= 3;
    const single = this.o.spec.singleFile;
    const target = (c: QaCheck): string => {
      if (single) return this.plan.pages[0];
      const page = this.plan.pages.includes(c.page) ? c.page : this.plan.pages[0];
      switch (c.id) {
        case 'responsive':
        case 'palette':
        case 'readable_text':
          return exhausted(this.plan.css) ? page : this.plan.css;
        case 'mobile_navigation':
          // The application writes the menu's markup and script, so what hides it is nearly always a style.
          return exhausted(this.plan.css) ? this.plan.js : this.plan.css;
        case 'runtime_errors':
        case 'buttons':
        case 'interactive_elements':
        case 'contact_form':
        case 'category_filter':
        case 'cart_add':
        case 'cart_quantity':
        case 'cart_remove':
        case 'checkout':
        case 'todo_list':
          return exhausted(this.plan.js) ? page : this.plan.js;
        default:
          return page;
      }
    };
    const failed = report.checks.filter((c) => c.status === 'failed');
    // Even with time to spare it never finished, and only a script can loop forever.
    if (failed.length === 0) return [{ file: single || exhausted(this.plan.js) ? this.plan.pages[0] : this.plan.js, code: 'behaviour', message: report.notes || 'Browser test failed' }];
    return failed.map((c) => ({ file: target(c), code: 'behaviour', message: `Browser test on ${c.page}: ${c.detail}` }));
  }

  /** Looks for the requested thing in what was actually added, not in what the model said. */
  private async confirmChange(request: string, before: Map<string, string>): Promise<SitePipelineResult['changeEvidence']> {
    const changed: string[] = [];
    let added = '';
    for (const f of await listProjectFiles(this.o.root)) {
      if (!isHtml(f) && !isCss(f) && !isJs(f)) continue;
      const now = (await this.read(f)) ?? '';
      const old = before.get(f) ?? '';
      if (now === old) continue;
      changed.push(f);
      const known = new Set(old.split('\n').map((l) => l.trim()));
      added += now.split('\n').filter((l) => !known.has(l.trim())).join('\n') + '\n';
    }
    const pictures = await this.pictureUse(this.fresh);
    if (this.fresh.length > 0 && pictures.shown.length === 0) return { status: 'failed', detail: `None of the new pictures is on the site: ${pictures.unused.join(', ')}` };
    if (changed.length > 0 && this.fresh.length > 0 && onlyPictures(request, this.fresh, this.plan.pages)) {
      return { status: 'verified', detail: `Changed: ${changed.join(', ')}` };
    }
    if (changed.length === 0) return { status: 'failed', detail: `No file changed for the request "${request.slice(0, 120)}"` };

    const latest = this.o.spec.changes.at(-1);
    const measured = latest?.summary.filter((s) => /^(?:pages|features|colours):/.test(s)) ?? [];
    const subjects = requestedSubjects(request);
    const haystack = `${added} ${changed.join(' ')}`.toLowerCase();
    const absent = subjects.filter((s) => !haystack.includes(s));
    if (subjects.length > 0 && absent.length === subjects.length && measured.length === 0) {
      return { status: 'failed', detail: `The changed files do not contain the requested ${subjects.join(', ')}` };
    }
    if (measured.length > 0) return { status: 'verified', detail: `Confirmed by the checks for ${measured.join('; ')}. Changed: ${changed.join(', ')}` };
    return { status: 'implemented', detail: `Changed: ${changed.join(', ')}` };
  }

  // ---- files ---------------------------------------------------------------------------------

  private async write(file: string, content: string): Promise<boolean> {
    let body = content;
    const existing = new Set(await listProjectFiles(this.o.root));
    if (isHtml(file)) {
      const local = localizeImages(normalizeHtml(body, file, this.plan, this.o.spec.singleFile), existing, this.pictures, !this.o.change);
      for (const p of local.copies) {
        if (!(await this.call('copy_asset', { sourcePath: p.source, destPath: p.file }, `Adding the picture ${p.file}`, p.file))) return false;
      }
      body = ensureNavigation(local.html, file, this.plan, (file !== this.plan.pages[0] && (await this.read(this.plan.pages[0]))) || undefined);
      for (const need of local.needs) await this.writeImage(need);
    } else if (isCss(file)) body = normalizeCss(body, existing, this.plan.pages.length > 1);
    else if (file === this.plan.js) body = ensureMenuScript(body.trimEnd() + '\n', this.plan);
    else body = body.trimEnd() + '\n';
    return this.call('write_file', { path: file, content: body }, `Writing ${file}`, file);
  }

  private writeImage(need: ImageNeed): Promise<boolean> {
    return this.call('generate_svg', { path: need.file, title: need.title, variant: need.variant, palette: artPalette(this.plan.design) }, `Drawing ${need.file}`, need.file);
  }

  private async call(name: string, args: Record<string, unknown>, label: string, file: string): Promise<boolean> {
    this.throwIfAborted();
    const call: ToolCall = { id: `site_${Date.now()}_${++this.callSeq}`, name, arguments: args };
    this.o.onTool('start', call, label);
    const result = await this.o.broker.execute(call, this.o.toolContext);
    this.o.onTool('result', call, label, result);
    if (result.ok) this.written.add(file);
    else if (/cancelled by user/i.test(result.error ?? '')) throw new DOMException('Task cancelled', 'AbortError');
    return result.ok;
  }

  private async refreshNavigation(): Promise<void> {
    for (const page of this.plan.pages) {
      const html = await this.read(page);
      if (html === null) continue;
      const home = page === this.plan.pages[0] ? html : await this.read(this.plan.pages[0]);
      const next = ensureNavigation(html, page, this.plan, home ?? undefined);
      if (next !== html) await this.write(page, next);
    }
  }

  private read(file: string): Promise<string | null> {
    return fs.readFile(path.join(this.o.root, file), 'utf-8').catch(() => null);
  }

  private async readRequired(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const f of this.o.spec.requiredFiles) {
      const body = await this.read(f);
      if (body !== null) out.set(f, body);
    }
    return out;
  }

  private async snapshot(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const f of await listProjectFiles(this.o.root)) {
      if (/\.(?:html?|css|js|json|md|svg|txt)$/i.test(f)) out.set(f, (await this.read(f)) ?? '');
    }
    return out;
  }

  private async restore(before: Map<string, string>): Promise<boolean> {
    this.o.onStatus('correcting', 'The change did not pass its checks; restoring the last working version');
    let ok = true;
    for (const [file, body] of before) {
      if ((await this.read(file)) !== body) ok = (await this.call('write_file', { path: file, content: body }, `Restoring ${file}`, file)) && ok;
    }
    // Only files this run created itself; everything the user had is untouched.
    for (const file of this.written) {
      if (!before.has(file)) await fs.rm(path.join(this.o.root, file), { force: true });
    }
    return ok;
  }

  private async defects(): Promise<Defect[]> {
    return (await checkSite(this.o.root, this.o.spec)).filter((d) => !this.knownFiller.has(d.message));
  }

  private throwIfAborted(): void {
    if (this.o.signal?.aborted) throw new DOMException('Task cancelled', 'AbortError');
  }
}

function htmlOnly(files: Map<string, string>): Map<string, string> {
  return new Map([...files].filter(([f]) => isHtml(f)));
}

/** Whether a request is about nothing but colours, such as "Make the background navy instead of white". */
export function onlyColours(request: string): boolean {
  let rest = request.toLowerCase();
  for (const c of extractColors(request)) rest = rest.replaceAll(c, ' ').replaceAll(c.replace('grey', 'gray'), ' ');
  const words = rest.match(/[a-z]{2,}/g) ?? [];
  return words.every((w) => /^(?:make|change|use|switch|set|turn|replace|please|can|could|you|want|like|would|the|my|our|its|it|to|with|of|for|in|on|and|from|instead|into|be|is|now|new|only|site|website|page|pages|whole|entire|all|colou?rs?|scheme|palette|theme|background|main|primary|accent)$/.test(w));
}

/** A small model rewriting a file may silently drop parts of it. */
export function lostContent(file: string, before: string, after: string, request: string): string[] {
  const out: string[] = [];
  const removing = /\b(remove|delete|drop|shorten|simplify|replace|rename|get\s+rid)\b/i.test(request);
  if (REDACTED.test(after) && !REDACTED.test(before)) out.push('The reply contains redaction markers instead of the original content');
  if (after.length < before.length * (removing ? 0.3 : 0.7)) out.push(`The reply is much shorter than the original ${file}; keep all existing content`);
  if (isHtml(file)) {
    const ids = (s: string) => Array.from(s.matchAll(/\bid=["']([^"']+)["']/g)).map((m) => m[1]);
    const kept = new Set(ids(after));
    const gone = ids(before).filter((id) => !kept.has(id));
    if (gone.length > 0 && !removing) out.push(`Existing element(s) disappeared: ${gone.map((g) => `#${g}`).join(', ')}`);
  }
  return out;
}

const FILLER = new Set(
  'all any can get let put set use one two you has was are but not new see give add include insert create make change update please also with that this there their these those section sections page pages site website home about more some three four five six each into from under above below between after before header footer main your have should would could want need like very nice good better best improve improved improvement real new a an the and for our its his her they them using where which show shows display displays list'.split(' '),
);

/** Nouns the user asked to add, which must then be found in the added code. */
export function requestedSubjects(request: string): string[] {
  const m = request.match(/\b(?:add|include|insert|create)\s+(?:me\s+)?([^.;\n]{3,80})/i);
  if (!m) return [];
  return Array.from(new Set(m[1].toLowerCase().split(/\b(?:to|on|in|at|with|under|below|above|that|which|for)\b/)[0].match(/[a-z]{3,}/g) ?? []))
    .filter((w) => !FILLER.has(w))
    .map((w) => w.replace(/(?:ies|s)$/, ''))
    .slice(0, 4);
}

