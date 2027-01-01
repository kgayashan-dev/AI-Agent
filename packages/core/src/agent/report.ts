import { ArtifactMetadata, ProjectSpecification } from '../types.js';
import { AppearanceFinding, describeFinding } from '../browser/appearance.js';
import type { RequirementMatrix } from './requirements.js';
import type { SitePipelineResult } from './site/pipeline.js';
import type { ToolLoopResult } from './toolLoop.js';
import { pageTitle } from './spec.js';
import { planSite } from './site/contract.js';

/**
 * Final replies are written by the application from recorded evidence. A model describing its own
 * work is how unfinished projects used to be announced as verified.
 */
const bullets = (items: string[]) => items.map((i) => `- ${i}`).join('\n');
const kb = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1)} KB`);

export interface SiteReplyInput {
  spec: ProjectSpecification;
  result: SitePipelineResult;
  matrix: RequirementMatrix;
  artifact?: ArtifactMetadata;
  packagingError?: string;
  projectDir: string;
  change?: string;
}

export function buildSiteReply(i: SiteReplyInput): string {
  const { spec, result, matrix } = i;
  const name = spec.projectName ? `**${spec.projectName}**` : spec.purpose ? `the ${spec.purpose} website` : 'the website';
  if (!result.verified || i.packagingError) return buildIncompleteReply(i, name);

  const tested = matrix.items.filter((r) => r.status === 'verified' && r.verificationMethod === 'browser_qa' && !r.id.startsWith('REQ-PAGE-')).map((r) => r.description);
  const chosen = spec.userApprovedDecisions.filter((d) => d.startsWith('Default chosen')).map((d) => d.replace(/^Default chosen by NEXORA:\s*/, ''));
  const app = spec.features.includes('todo_list') && spec.requiredPages.length === 1;
  const demo = spec.features.filter((f) => f === 'contact_form' || f === 'checkout');
  return [
    i.change ? `${result.filesWritten.length > 0 ? `I updated ${name}.` : `${name.replace(/^the/, 'The')} is up to date.`} ${result.changeEvidence?.detail ?? ''}`.trim().replace(/([^.])$/, '$1.') : app ? `I built ${spec.projectName ? name : 'the task list app'}.` : `I built ${name}: ${spec.requiredPages.map(pageTitle).join(', ')}.`,
    spec.design && !i.change ? `It follows your picture: the same ${spec.design.sections.length} sections in the same order, its colours, and ${spec.design.serif ? 'headings with serifs' : 'plain headings'}. It is similar, not an exact copy.${spec.pictures?.length ? '' : ' The pictures are patterns. Send me your own, and I will put them in.'}` : '',
    `Tested in a real browser at desktop and phone size, all passing:\n${bullets([...(spec.requiredPages.length > 1 ? [`All ${spec.requiredPages.length} pages load without errors`] : ['The page loads without errors']), ...tested])}`,
    i.change && result.changeEvidence?.status === 'implemented' ? 'The existing features still pass their tests. Please look at the change itself: I can confirm that it was made, but not that it looks the way you pictured it.' : '',
    !spec.design && spec.features.every((f) => f === 'interactive_elements') && result.browserQa?.checks.some((c) => c.id === 'buttons' && /^[1-9]/.test(c.detail)) ? 'The buttons react, but I did not check whether the results they give are correct. Please try that with your own values.' : '',
    demo.length > 0 ? `${demo.length === 2 ? 'The contact form and checkout are demonstrations' : demo[0] === 'checkout' ? 'The checkout is a demonstration' : 'The contact form is a demonstration'}: nothing is sent or charged.` : '',
    chosen.length > 0 && !i.change ? `You had not specified everything, so I chose: ${chosen.join('; ')}.` : '',
    lookNote(result.browserQa?.appearance, spec.requiredPages.length),
    result.olderDesign ? 'This site was made before NEXORA had its present design. Say “redesign this website” and I will move it over. Your text stays as it is.' : '',
    pictureNote(result.pictures),
    result.existingFiller.length > 0 ? `The site still has filler text from before that you should replace:\n${bullets(result.existingFiller)}` : '',
    result.standardFiles.length > 0 ? `The model could not get ${result.standardFiles.map((f) => `\`${f}\``).join(' and ')} right in two attempts, so I used NEXORA’s standard version.` : '',
    app ? '' : !i.change ? `${spec.projectName ? '' : `You did not give a name, so the site is called “${planSite(spec).siteName}”. `}Contact details and facts on the pages are made-up examples; please replace them with your own.` : result.filesWritten.some((f) => /\.html?$/i.test(f)) ? 'Any names, quotes or figures I added that did not come from you are made-up examples. Please replace them before you publish the site.' : '',
    i.artifact ? `Download: **${i.artifact.filename}** (${i.artifact.fileCount ? `${count(i.artifact.fileCount)}, ` : ''}${kb(i.artifact.fileSize)}).` : '',
    `Project folder: \`${i.projectDir}\``,
  ].filter(Boolean).join('\n\n');
}

function lookNote(findings: AppearanceFinding[] | undefined, pages: number): string {
  if (!findings) return '';
  if (findings.length === 0) return 'I also measured the look: contrast, text size, overlaps, page edges, buttons and stretched pictures. Nothing stood out. Whether you like it is for you to judge.';
  return `The site works, but these things may look wrong:\n${bullets(findings.slice(0, 5).map((f) => describeFinding(f, pages)))}`;
}

function pictureNote({ shown, unused }: SitePipelineResult['pictures']): string {
  const list = (names: string[]) => names.join(', ');
  return [
    shown.length > 0 ? `Your pictures on the site: ${list(shown)}.` : '',
    unused.length > 0 ? `Not used, because I found no fitting place: ${list(unused)}. Tell me where you want ${unused.length === 1 ? 'it' : 'them'}.` : '',
  ].filter(Boolean).join(' ');
}

const count = (files: number) => `${files} file${files === 1 ? '' : 's'}`;

function buildIncompleteReply(i: SiteReplyInput, name: string): string {
  const { spec, result } = i;
  const untested = result.browserQa && !result.browserQa.available;
  const problems = Array.from(new Set(result.defects.map((d) => d.message))).slice(0, 8);
  const lead = i.packagingError
    ? `${name.replace(/^the/, 'The')} passed its tests, but the ZIP could not be verified, so there is no download: ${i.packagingError}`
    : untested
      ? `The files for ${name} are written, but I could not test them, so I am not calling this finished. ${result.browserQa!.notes}`
      : i.change
        ? `I could not complete this change to ${name}.`
        : `${name.replace(/^the/, 'The')} is **not finished**.`;
  return [
    lead,
    problems.length > 0 ? `Still failing:\n${bullets(problems)}` : '',
    result.restored ? 'I put the last working version back, so your site is as it was before this request.' : '',
    i.packagingError ? '' : `No download was created. Files so far are in \`${i.projectDir}\`${spec.requiredFiles.length > 0 ? ` (${result.scheduler.progress().done} of ${result.scheduler.progress().total} required files done)` : ''}.`,
    'Say **continue** to try again from here.',
  ].filter(Boolean).join('\n\n');
}

export function buildSoftwareReply(i: { result: ToolLoopResult; status: 'completed' | 'incomplete'; artifact?: ArtifactMetadata; packagingError?: string; projectDir: string }): string {
  const { result } = i;
  const current = result.commands.filter((c) => c.current);
  const passed = current.filter((c) => c.ok).map((c) => `\`${c.command}\` succeeded`);
  const failed = current.filter((c) => !c.ok).map((c) => `\`${c.command}\` failed`);
  const facts = [
    result.filesWritten.length > 0 ? `Files changed: ${result.filesWritten.map((f) => `\`${f}\``).join(', ')}` : 'No files were changed.',
    passed.length + failed.length > 0 ? `Run after the last edit: ${[...passed, ...failed].join('; ')}` : 'Nothing was built or run after the last edit, so the behaviour is untested.',
    i.artifact ? `Download: **${i.artifact.filename}** (${count(i.artifact.fileCount ?? 0)}, ${kb(i.artifact.fileSize)})` : '',
    i.packagingError ? `No download was created: ${i.packagingError}` : '',
    `Folder: \`${i.projectDir}\``,
  ].filter(Boolean);
  if (i.status === 'incomplete') {
    return [
      'This task is **not finished**.',
      result.outstanding.length > 0 || failed.length > 0 ? `Outstanding:\n${bullets([...result.outstanding.slice(0, 8), ...failed])}` : result.stoppedBecause === 'step_limit' ? 'It reached its step limit.' : '',
      bullets(facts),
      'Say **continue** to go on from here.',
    ].filter(Boolean).join('\n\n');
  }
  return [result.text, bullets(facts)].filter(Boolean).join('\n\n');
}
