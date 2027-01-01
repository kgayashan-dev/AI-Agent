import { ProjectSpecification, SiteFeature } from '../types.js';
import type { BrowserQaReport, QaCheckId } from '../browser/qa.js';
import type { Defect } from './site/checks.js';
import { planSite } from './site/contract.js';
import { colourName } from './colours.js';
import { pageTitle } from './spec.js';

export type VerificationLevel =
  | 'files_created'
  | 'syntax_validated'
  | 'structure_validated'
  | 'requirements_implemented'
  | 'functional_tests_passed'
  | 'browser_tests_passed'
  | 'archive_verified'
  | 'fully_verified';

export interface RequirementItem {
  id: string;
  description: string;
  priority: 'high' | 'medium' | 'low';
  acceptanceCriteria: string;
  associatedFiles: string[];
  status: RequirementStatus;
  verificationMethod: 'file_check' | 'dom_check' | 'js_check' | 'browser_qa' | 'archive_check';
  testResult?: string;
  defects: string[];
}

export interface RequirementMatrix {
  id: string;
  objective: string;
  items: RequirementItem[];
  verificationLevel: VerificationLevel;
}

const PLACEHOLDER_COMMENT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  // Only in comments, and case-sensitive: "todo-list" is a legitimate id in a to-do app.
  { pattern: /(?:\/\/|\/\*|<!--|^\s*[*#]|--)\s*(?:@)?TODO\b/m, label: 'TODO comment' },
  { pattern: /(?:\/\/|\/\*|<!--|^\s*[*#]|--)\s*FIXME\b/m, label: 'FIXME comment' },
  { pattern: /(?:\/\/|\/\*|<!--)\s*(?:\.\.\.|…)\s*(?:rest|existing|other|more|remaining|same)?/i, label: 'elided code comment' },
  { pattern: /(?:\/\/|\/\*|<!--)[^\n]{0,40}\b(?:rest\s+of\s+(?:the|your)|existing\s+(?:code|content)|same\s+as\s+(?:before|above)|(?:your|more)\s+(?:code|content|items|services)\s+(?:here|goes))\b/i, label: 'elided code comment' },
  { pattern: /lorem\s+ipsum/i, label: 'Lorem ipsum filler text' },
  { pattern: /implementation\s+pending/i, label: 'Implementation pending' },
  { pattern: /add\s+content\s+here/i, label: 'Add content here placeholder' },
  { pattern: /add\s+more\s+products?\s+here/i, label: 'Add more products placeholder' },
  { pattern: /additional\s+products?\s+go\s+here/i, label: 'Additional products placeholder' },
  { pattern: /implement\s+remaining\s+functionality/i, label: 'Unimplemented remaining functionality' },
  { pattern: /will\s+be\s+(?:added|implemented)\s+(?:here|later)/i, label: 'Deferred implementation comment' },
  { pattern: /placeholder\s+for\b/i, label: 'Placeholder comment' },
];

const EMPTY_CONTAINER_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /<nav\b[^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<\/nav>/i, label: 'Empty <nav> container' },
  { pattern: /<footer\b[^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<\/footer>/i, label: 'Empty <footer> container' },
  { pattern: /<(?:section|div)\b[^>]*class=["'][^"']*hero[^"']*["'][^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<\/(?:section|div)>/i, label: 'Empty hero section' },
];

const THING = '(?:service|product|feature|item|testimonial|team member|member|client|project|category|section|article|heading|company)';
/** Text a visitor would read: "Service 1", "Description of Service 1.", "Your Company Name". */
const FILLER_TEXT = [
  new RegExp(`>\\s*(?:our\\s+)?${THING}\\s+(?:\\d{1,2}|one|two|three|[A-C])\\s*[.:]?\\s*<`, 'i'),
  new RegExp(`>\\s*(?:a\\s+)?(?:short\\s+|brief\\s+|detailed\\s+)?(?:descriptions?|details?|information)\\s+(?:of|for|about)\\s+(?:the\\s+|this\\s+|your\\s+|our\\s+)?${THING}s?(?:\\s+(?:\\d{1,2}|one|two|three|[A-C]))?\\s*\\.?\\s*<`, 'i'),
  new RegExp(`>\\s*(?:${THING}\\s+(?:name|title|description)|(?:company|business|site|shop|restaurant|brand)\\s+logo|your\\s+(?:company|business|name|text|logo)(?:\\s+(?:name|here))*)\\s*\\.?\\s*<\\/(?:h[1-6]|p|li|strong|span|div|a)`, 'i'),
];

export function detectIncompleteImplementations(
  filePath: string,
  content: string,
  userRequestedPlaceholder = false,
): string[] {
  const issues: string[] = [];
  const lower = filePath.toLowerCase();

  if (!userRequestedPlaceholder) {
    for (const rule of PLACEHOLDER_COMMENT_PATTERNS) {
      if (rule.pattern.test(content)) {
        issues.push(`${filePath}: contains unfinished ${rule.label}`);
      }
    }
  }

  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    const filler = userRequestedPlaceholder ? [] : FILLER_TEXT.map((re) => content.match(re)?.[0].replace(/^>|<.*$/gs, '').trim()).filter(Boolean);
    if (filler.length > 0) issues.push(`${filePath}: contains filler text instead of real content: ${filler.map((t) => `"${t}"`).join(', ')}`);
    for (const rule of EMPTY_CONTAINER_PATTERNS) {
      if (rule.pattern.test(content)) {
        issues.push(`${filePath}: ${rule.label}`);
      }
    }
  }

  if (lower.endsWith('.js') || lower.endsWith('.ts')) {
    const emptyFn = content.match(/function\s+([A-Za-z0-9_]+)\s*\([^)]*\)\s*\{\s*(?:\/\/[^\n]*)?\s*\}/);
    if (emptyFn) {
      issues.push(`${filePath}: placeholder-only empty function "${emptyFn[1]}()"`);
    }
  }

  return issues;
}

export type RequirementStatus = 'pending' | 'implemented' | 'verified' | 'failed' | 'not_executed' | 'blocked';

/** Evidence gathered by the application, never by the model. */
export interface RequirementEvidence {
  defects: Defect[];
  filesPresent: ReadonlySet<string>;
  browserQa?: BrowserQaReport;
  zip?: { ok: boolean; detail: string } | null;
}

interface RequirementSource extends Omit<RequirementItem, 'status' | 'defects' | 'testResult'> {
  /** Browser checks that must pass; every one of them is needed. */
  checks: QaCheckId[];
}

function requirementSources(spec: ProjectSpecification): RequirementSource[] {
  const plan = planSite(spec);
  const out: RequirementSource[] = [];
  const add = (
    id: string,
    description: string,
    associatedFiles: string[],
    verificationMethod: RequirementItem['verificationMethod'],
    acceptanceCriteria: string,
    checks: QaCheckId[] = [],
    priority: RequirementItem['priority'] = 'high',
  ) => out.push({ id, description, priority, acceptanceCriteria, associatedFiles, verificationMethod, checks });

  if (spec.kind !== 'website') {
    add('REQ-FILES', 'Requested files are complete', spec.requiredFiles, 'file_check', 'Files exist, are complete and pass a syntax check');
    return out;
  }
  for (const page of plan.pages) {
    add(`REQ-PAGE-${page.replace(/\.html?$/i, '').toUpperCase()}`, `${pageTitle(page)} page`, [page], 'browser_qa', 'Loads with real content and no script errors', ['page_loads', 'page_content', 'runtime_errors', 'buttons']);
  }
  if (plan.pages.length > 1) add('REQ-NAV', 'Navigation between all pages', plan.pages, 'browser_qa', 'Every page links to every other page, the links can be clicked, and the menu opens on a phone', ['navigation', 'mobile_navigation']);
  add('REQ-RESPONSIVE', 'Desktop and mobile layout', spec.singleFile ? plan.pages : [plan.css], 'browser_qa', 'No horizontal overflow at 390px and all text readable against its background', ['responsive', 'readable_text']);
  if (plan.palette.length > 0) add('REQ-COLOURS', `Colour scheme: ${spec.colors.map(colourName).join(spec.colors.length > 2 ? ', ' : ' and ')}`, spec.singleFile ? plan.pages : [plan.css], 'browser_qa', 'Requested colours are visible in the rendered pages', ['palette']);
  if (spec.design && !spec.design.built) add('REQ-DESIGN', `The ${spec.design.sections.length} sections of the design, in the same order`, [plan.pages[0]], 'dom_check', 'Every agreed section is on the page, in its place and with its number of items');
  if (!spec.features.includes('todo_list')) add('REQ-IMAGES', 'Local images', plan.pages, 'browser_qa', 'Every image loads without internet access', ['images'], 'medium');
  const featureChecks: Partial<Record<SiteFeature, [string, string, QaCheckId[]]>> = {
    contact_form: ['REQ-FORM', 'Contact form', ['contact_form']],
    interactive_elements: ['REQ-INTERACTIVE', 'Interactive elements', ['interactive_elements']],
    product_catalogue: ['REQ-CATALOGUE', 'Product catalogue', ['product_catalogue']],
    category_filter: ['REQ-CAT-FILTER', 'Category filter', ['category_filter']],
    shopping_cart: ['REQ-SHOP-CART', 'Shopping cart', ['cart_add', 'cart_quantity', 'cart_remove']],
    checkout: ['REQ-CHECKOUT', 'Simulated checkout', ['checkout']],
    todo_list: ['REQ-TODO', 'Task list', ['todo_list']],
  };
  for (const f of spec.features) {
    const def = featureChecks[f];
    if (def) add(def[0], def[1], [plan.owner[f] ?? plan.pages[0], ...(spec.singleFile ? [] : [plan.js])], 'browser_qa', 'Behaves correctly when used in a real browser', def[2]);
  }
  add('REQ-ZIP-EXPORT', spec.singleFile ? 'Downloadable file' : 'Verified ZIP archive', ['*.zip'], 'archive_check', 'Contains exactly the project files and passes an integrity check');
  return out;
}

/**
 * Each requirement gets its own verdict from its own evidence. A failing check only affects the
 * requirements that depend on it, and a check that did not run is reported as not executed.
 */
export function evaluateRequirements(spec: ProjectSpecification, evidence: RequirementEvidence): RequirementMatrix {
  const items = requirementSources(spec).map(({ checks, ...src }): RequirementItem => {
    const item: RequirementItem = { ...src, status: 'pending', defects: [] };
    const files = src.associatedFiles.filter((f) => f !== '*.zip');
    if (src.verificationMethod === 'archive_check') {
      if (evidence.zip === undefined) return { ...item, testResult: 'Not packaged yet' };
      if (evidence.zip === null) return { ...item, status: 'blocked', testResult: 'Packaging was blocked because other requirements are not met' };
      return { ...item, status: evidence.zip.ok ? 'verified' : 'failed', testResult: evidence.zip.detail, defects: evidence.zip.ok ? [] : [evidence.zip.detail] };
    }
    const absent = files.filter((f) => !evidence.filesPresent.has(f));
    if (absent.length > 0) return { ...item, status: absent.length === files.length ? 'pending' : 'failed', testResult: `Missing: ${absent.join(', ')}`, defects: absent.map((f) => `Missing file ${f}`) };
    // Page requirements own the static defects of their page; shared behaviour is judged by its checks.
    const own = src.id.startsWith('REQ-PAGE-') || checks.length === 0 ? evidence.defects.filter((d) => files.includes(d.file)) : [];
    if (own.length > 0) return { ...item, status: 'failed', testResult: own.map((d) => d.message).join('; '), defects: own.map((d) => d.message) };
    if (checks.length === 0) return { ...item, status: 'verified', testResult: src.id === 'REQ-DESIGN' ? 'Every section is present, in order and with its items' : 'Present, complete, syntax checked' };
    const qa = evidence.browserQa;
    if (!qa || !qa.available) return { ...item, status: qa ? 'not_executed' : 'implemented', testResult: qa ? qa.notes : 'Written, not tested yet' };
    const relevant = qa.checks.filter((c) => checks.includes(c.id) && (!src.id.startsWith('REQ-PAGE-') || c.page === files[0]));
    const failed = relevant.filter((c) => c.status === 'failed');
    if (failed.length > 0) return { ...item, status: 'failed', testResult: failed.map((c) => c.detail).join('; '), defects: failed.map((c) => `[${c.page}] ${c.detail}`) };
    const ran = relevant.filter((c) => c.status === 'passed');
    const complete = checks.every((id) => ran.some((c) => c.id === id));
    // A form satisfies "interactive elements"; QA drops the separate check in that case.
    if (!complete && src.id === 'REQ-INTERACTIVE' && qa.checks.some((c) => c.id === 'contact_form' && c.status === 'passed')) return { ...item, status: 'verified', testResult: 'Satisfied by the working form' };
    if (!complete) return { ...item, status: 'not_executed', testResult: 'A required browser check did not run' };
    return { ...item, status: 'verified', testResult: Array.from(new Set(ran.map((c) => c.detail))).join('; ').slice(0, 400) };
  });

  const structural = evidence.defects.length === 0 && spec.requiredFiles.every((f) => evidence.filesPresent.has(f));
  const allVerified = items.every((i) => i.status === 'verified');
  const verificationLevel: VerificationLevel = allVerified
    ? 'fully_verified'
    : structural && evidence.browserQa?.passed
      ? 'browser_tests_passed'
      : structural
        ? 'structure_validated'
        : 'files_created';
  return { id: `rtm_${spec.id}`, objective: spec.objective, items, verificationLevel };
}
