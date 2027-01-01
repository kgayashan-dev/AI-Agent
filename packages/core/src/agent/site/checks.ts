import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { ProjectSpecification } from '../../types.js';
import { detectIncompleteImplementations } from '../requirements.js';
import { checkDesignPage } from './designPage.js';
import { FEATURE_CONTRACTS, featuresOn, planSite, requiredIds, SitePlan } from './contract.js';

export type DefectCode =
  | 'missing_file'
  | 'empty_file'
  | 'incomplete'
  | 'structure'
  | 'reference'
  | 'syntax'
  | 'contract'
  | 'requirement'
  | 'behaviour';

/** A specific, attributable problem. `file` is the file that has to change to fix it. */
export interface Defect {
  file: string;
  code: DefectCode;
  message: string;
}

/** Compiles without running. Generated code only ever executes inside the QA browser. */
export function checkJsSyntax(code: string, filename: string): string | null {
  try {
    new vm.Script(code, { filename });
    return null;
  } catch (err) {
    const line = String((err as Error).stack || '').match(/:(\d+)\n/)?.[1];
    return `JavaScript syntax error in ${filename}${line ? ` line ${line}` : ''}: ${(err as Error).message}`;
  }
}

function checkHtml(file: string, html: string, all: ReadonlySet<string>, plan: SitePlan, spec: ProjectSpecification): Defect[] {
  const out: Defect[] = [];
  const add = (code: DefectCode, message: string, target = file) => out.push({ file: target, code, message });
  if (!/<html[\s>]/i.test(html) || !/<body[\s>]/i.test(html)) add('structure', `${file} is not a complete HTML document`);
  else if (!/<\/body>\s*<\/html>\s*$/i.test(html)) add('structure', `${file} is cut off before </body></html>`);
  if ((html.match(/<main\b/gi) || []).length !== (html.match(/<\/main>/gi) || []).length) add('structure', `${file} has an unclosed <main>`);

  const ids = Array.from(html.matchAll(/\bid=["']([^"']+)["']/g)).map((m) => m[1]);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length > 0) add('structure', `${file} repeats id(s): ${Array.from(new Set(dupes)).join(', ')}`);

  for (const m of html.matchAll(/<(a|link|script|img|source|iframe|video|audio|embed)\b[^>]*?\b(?:href|src)=["']([^"']*)["'][^>]*>/gi)) {
    const [, tag, ref] = m;
    if (/^(?:mailto:|tel:|data:|javascript:)/i.test(ref)) continue;
    if (/^(?:https?:)?\/\//i.test(ref)) {
      if (tag.toLowerCase() !== 'a') add('reference', `${file} loads "${ref}" from the internet; the project must work offline`);
      continue;
    }
    const [target, hash] = ref.split('#');
    if (!target) {
      if (hash && !ids.includes(hash) && !/^top$/i.test(hash)) add('reference', `${file} links to #${hash}, which does not exist on that page`);
      continue;
    }
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), target.split('?')[0].replace(/^\//, '')));
    if (!all.has(resolved)) add('reference', tag.toLowerCase() === 'img' ? `Missing local image referenced in ${file}: "${ref}"` : `Broken local reference in ${file}: "${ref}" does not exist`);
  }

  if (!spec.singleFile) {
    if (!html.includes(plan.css)) add('reference', `${file} does not link ${plan.css}`);
    if (!html.includes(plan.js)) add('reference', `${file} does not load ${plan.js}`);
  }
  const missingIds = requiredIds(plan, file).filter((id) => !ids.includes(id));
  if (missingIds.length > 0) {
    const owners = featuresOn(plan, file).filter((f) => FEATURE_CONTRACTS[f]?.ids.some((id) => missingIds.includes(id)));
    add('contract', `${file} lacks element(s) ${missingIds.map((i) => `#${i}`).join(', ')} needed for: ${owners.join(', ').replace(/_/g, ' ')}`);
  }
  for (const id of ['contact-form', 'todo-form']) {
    if (ids.includes(id) && !new RegExp(`<form\\b[^>]*\\bid=["']${id}["']`, 'i').test(html)) add('contract', `${file} has #${id} on an element that is not a <form>`);
  }
  if (plan.owner.product_catalogue === file) {
    const cards = (html.match(/class=["'][^"']*\bproduct-card\b/g) || []).length;
    const want = spec.minProducts ?? 2;
    if (cards < want) add('requirement', `${file} shows ${cards} product(s); at least ${want} are required`);
  }
  // Until the first version is finished, the home page has to match the design that was agreed.
  if (spec.design && !spec.design.built && file === plan.pages[0]) for (const message of checkDesignPage(html, spec.design)) add('requirement', `${file}: ${message}`);
  return out;
}

/** Listeners chained straight onto a lookup throw when the element is absent. */
function checkScriptReferences(file: string, js: string, htmlByPage: Map<string, string>): Defect[] {
  const pages = [...htmlByPage.values()].join('\n');
  const out: Defect[] = [];
  const seen = new Set<string>();
  for (const m of js.matchAll(/(?:getElementById\(\s*['"]([\w-]+)['"]\s*\)|querySelector\(\s*['"]#([\w-]+)['"]\s*\))\s*(\??\.)?/g)) {
    const id = m[1] || m[2];
    if (m[3] !== '.' || seen.has(id)) continue;
    seen.add(id);
    const made = new RegExp(`\\bid\\s*=\\s*\\\\?["'\`]${id}\\\\?["'\`]`);
    if (!made.test(pages) && !made.test(js)) out.push({ file, code: 'contract', message: `JavaScript (${file}) uses #${id}, which exists on no page` });
  }
  return out;
}

export async function listProjectFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    if (depth > 6) return;
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path.join(dir, e.name), rel, depth + 1);
      else if (e.isFile()) out.push(rel);
    }
  };
  await walk(root, '', 0);
  return out.sort();
}

/**
 * Structural verification of what is physically on disk. It takes no list of "files written this
 * run", so an unchanged file of an existing project counts, and a claimed but absent one does not.
 */
export async function checkSite(root: string, spec: ProjectSpecification, only?: string[]): Promise<Defect[]> {
  const plan = planSite(spec);
  const files = new Set(await listProjectFiles(root));
  const defects: Defect[] = [];
  const text = new Map<string, string>();
  for (const f of spec.requiredFiles) {
    if (!files.has(f)) {
      defects.push({ file: f, code: 'missing_file', message: `Requested file "${f}" has not been created` });
      continue;
    }
    const body = await fs.readFile(path.join(root, f), 'utf-8').catch(() => '');
    if (!body.trim()) defects.push({ file: f, code: 'empty_file', message: `File "${f}" is empty` });
    else text.set(f, body);
  }

  const htmlByPage = new Map([...text].filter(([f]) => /\.html?$/i.test(f)));
  for (const [file, body] of text) {
    for (const issue of detectIncompleteImplementations(file, body)) defects.push({ file, code: 'incomplete', message: issue });
    if (htmlByPage.has(file)) {
      defects.push(...checkHtml(file, body, files, plan, spec));
      for (const m of body.matchAll(/<script\b(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)) {
        if (/type=["'](?!text\/javascript|module)/i.test(m[1])) continue;
        const err = checkJsSyntax(m[2], file);
        if (err) defects.push({ file, code: 'syntax', message: err });
      }
    } else if (/\.css$/i.test(file)) {
      const bare = body.replace(/\/\*[\s\S]*?\*\//g, '');
      const open = (bare.match(/\{/g) || []).length;
      if (open !== (bare.match(/\}/g) || []).length) defects.push({ file, code: 'syntax', message: `${file} has unbalanced braces, so it is cut off or malformed` });
      else if (open < 5) defects.push({ file, code: 'incomplete', message: `${file} has only ${open} rule(s), which is not a usable stylesheet` });
    } else if (/\.js$/i.test(file)) {
      const err = checkJsSyntax(body, file);
      if (err) defects.push({ file, code: 'syntax', message: err });
      else defects.push(...checkScriptReferences(file, body, htmlByPage));
    }
  }
  return only ? defects.filter((d) => only.includes(d.file)) : defects;
}
